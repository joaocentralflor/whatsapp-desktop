const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const initSqlJs = require('sql.js');
const {
  finishLegacyQuickMessageMigration,
  finishLegacyTranscriptionMigration,
  migrateLegacyQuickMessages,
  migrateLegacyTranscriptions,
} = require('../src/database-migrations');

async function createDatabaseApi() {
  const SQL = await initSqlJs({
    locateFile: (filename) => path.join(path.dirname(require.resolve('sql.js')), filename),
  });
  const db = new SQL.Database();
  const queryAll = (sql, params = []) => {
    const [result] = db.exec(sql, params);
    if (!result) return [];
    return result.values.map((values) => Object.fromEntries(
      result.columns.map((column, index) => [column, values[index]]),
    ));
  };
  return {
    db,
    queryAll,
    queryOne: (sql, params) => queryAll(sql, params)[0],
    execute: (sql, params) => db.run(sql, params),
  };
}

test('legacy transcriptions are rebuilt with message ids and cached text preserved', async () => {
  const api = await createDatabaseApi();
  api.db.exec(`
    CREATE TABLE transcriptions (
      account_id TEXT NOT NULL,
      audio_hash TEXT NOT NULL,
      transcript TEXT NOT NULL,
      created_at TEXT NOT NULL,
      PRIMARY KEY (account_id, audio_hash)
    );
    CREATE TABLE transcription_message_links (
      account_id TEXT NOT NULL,
      message_id TEXT NOT NULL,
      audio_hash TEXT NOT NULL,
      PRIMARY KEY (account_id, message_id)
    );
  `);
  api.execute(
    'INSERT INTO transcriptions VALUES (?, ?, ?, ?)',
    ['account-one', 'hash-one', 'Texto transcrito', '2026-11-09T10:00:00.000Z'],
  );
  api.execute(
    'INSERT INTO transcription_message_links VALUES (?, ?, ?)',
    ['account-one', 'false_123_ABC', 'hash-one'],
  );

  const migration = migrateLegacyTranscriptions(api);
  assert.ok(migration);
  assert.equal(api.queryAll('PRAGMA table_info(transcriptions)').length, 0);

  api.db.exec(`
    CREATE TABLE transcriptions (
      id TEXT PRIMARY KEY,
      account_id TEXT NOT NULL,
      message_id TEXT NOT NULL,
      conversation_key TEXT NOT NULL DEFAULT '',
      audio_sha256 TEXT NOT NULL DEFAULT '',
      transcript TEXT NOT NULL,
      language TEXT NOT NULL DEFAULT '',
      provider_model TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE (account_id, message_id)
    );
  `);
  finishLegacyTranscriptionMigration({ execute: api.execute, createId: () => 'migrated-id' }, migration);

  const rows = api.queryAll(
    'SELECT id, account_id, message_id, audio_sha256, transcript, created_at FROM transcriptions',
  );
  assert.deepEqual(rows, [{
    id: 'migrated-id',
    account_id: 'account-one',
    message_id: 'false_123_ABC',
    audio_sha256: 'hash-one',
    transcript: 'Texto transcrito',
    created_at: '2026-11-09T10:00:00.000Z',
  }]);
  const legacyTables = api.queryAll(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'transcriptions_legacy_%'",
  );
  assert.deepEqual(legacyTables, []);
  api.db.close();
});

test('current transcription schema is left untouched by the legacy migration', async () => {
  const api = await createDatabaseApi();
  api.db.exec('CREATE TABLE transcriptions (id TEXT PRIMARY KEY, account_id TEXT, message_id TEXT, audio_sha256 TEXT)');

  assert.equal(migrateLegacyTranscriptions(api), null);
  assert.deepEqual(
    api.queryAll('PRAGMA table_info(transcriptions)').map(({ name }) => name),
    ['id', 'account_id', 'message_id', 'audio_sha256'],
  );
  api.db.close();
});

test('legacy quick messages become ordered blocks without losing their content or file', async () => {
  const api = await createDatabaseApi();
  api.db.exec(`
    CREATE TABLE quick_messages (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT '',
      media_type TEXT NOT NULL,
      content TEXT NOT NULL DEFAULT '',
      stored_file TEXT,
      file_name TEXT NOT NULL DEFAULT '',
      mime_type TEXT NOT NULL DEFAULT '',
      file_size INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX quick_messages_category ON quick_messages (category, name);
  `);
  api.execute(
    'INSERT INTO quick_messages VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    ['message-one', 'Boas-vindas', 'Atendimento', 'text', 'Olá!', null, '', '', 0, '2026-11-09', '2026-11-09'],
  );
  api.execute(
    'INSERT INTO quick_messages VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    ['message-two', 'Comprovante', 'Vendas', 'image', 'Veja a foto', 'file-one.png', 'foto.png', 'image/png', 2048, '2026-11-09', '2026-11-09'],
  );

  let blockIndex = 0;
  const migration = migrateLegacyQuickMessages({
    ...api,
    createId: () => `block-${++blockIndex}`,
  });
  assert.ok(migration);
  assert.equal(api.queryAll('PRAGMA table_info(quick_messages)').length, 0);

  api.db.exec(`
    CREATE TABLE quick_messages (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE quick_message_blocks (
      id TEXT PRIMARY KEY,
      quick_message_id TEXT NOT NULL,
      position INTEGER NOT NULL,
      media_type TEXT NOT NULL,
      content TEXT NOT NULL DEFAULT '',
      stored_file TEXT,
      file_name TEXT NOT NULL DEFAULT '',
      mime_type TEXT NOT NULL DEFAULT '',
      file_size INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE (quick_message_id, position)
    );
  `);
  finishLegacyQuickMessageMigration({ execute: api.execute }, migration);

  assert.deepEqual(
    api.queryAll('SELECT id, name, category FROM quick_messages ORDER BY id'),
    [
      { id: 'message-one', name: 'Boas-vindas', category: 'Atendimento' },
      { id: 'message-two', name: 'Comprovante', category: 'Vendas' },
    ],
  );
  assert.deepEqual(
    api.queryAll(
      'SELECT id, quick_message_id, position, media_type, content, stored_file, file_name '
      + 'FROM quick_message_blocks ORDER BY quick_message_id',
    ),
    [
      {
        id: 'block-1',
        quick_message_id: 'message-one',
        position: 0,
        media_type: 'text',
        content: 'Olá!',
        stored_file: null,
        file_name: '',
      },
      {
        id: 'block-2',
        quick_message_id: 'message-two',
        position: 0,
        media_type: 'image',
        content: 'Veja a foto',
        stored_file: 'file-one.png',
        file_name: 'foto.png',
      },
    ],
  );
  const legacyTables = api.queryAll(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'quick_messages_legacy_%'",
  );
  assert.deepEqual(legacyTables, []);
  const indexes = api.queryAll(
    "SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'quick_messages'",
  );
  assert.ok(indexes.some(({ name }) => name === 'quick_messages_category'));
  api.db.close();
});
