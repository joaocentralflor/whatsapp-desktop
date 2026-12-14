const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const initSqlJs = require('sql.js');

test('SQLite export can be reopened with independent account PIN records', async () => {
  const SQL = await initSqlJs({
    locateFile: (filename) => path.join(path.dirname(require.resolve('sql.js')), filename),
  });
  const db = new SQL.Database();
  db.exec('CREATE TABLE accounts (id TEXT PRIMARY KEY, created_at TEXT NOT NULL, name TEXT, pin_salt TEXT, pin_hash TEXT)');
  db.run('INSERT INTO accounts VALUES (?, ?, ?, ?, ?)', ['account-one', '2026-11-03T00:00:00.000Z', 'Pessoal', 'salt-one', 'hash-one']);
  db.run('INSERT INTO accounts VALUES (?, ?, ?, ?, ?)', ['account-two', '2026-11-03T00:01:00.000Z', 'Trabalho', 'salt-two', 'hash-two']);

  const reopened = new SQL.Database(db.export());
  const rows = reopened.exec('SELECT id, name, pin_salt, pin_hash FROM accounts ORDER BY id');

  assert.deepEqual(rows[0].values, [
    ['account-one', 'Pessoal', 'salt-one', 'hash-one'],
    ['account-two', 'Trabalho', 'salt-two', 'hash-two'],
  ]);
  db.close();
  reopened.close();
});

test('existing account databases can add the name column without losing records', async () => {
  const SQL = await initSqlJs({
    locateFile: (filename) => path.join(path.dirname(require.resolve('sql.js')), filename),
  });
  const db = new SQL.Database();
  db.exec('CREATE TABLE accounts (id TEXT PRIMARY KEY, created_at TEXT NOT NULL, pin_salt TEXT, pin_hash TEXT)');
  db.run('INSERT INTO accounts VALUES (?, ?, ?, ?)', ['legacy-account', '2026-11-03T00:00:00.000Z', 'salt', 'hash']);

  db.exec('ALTER TABLE accounts ADD COLUMN name TEXT');
  const rows = db.exec('SELECT id, name, pin_salt, pin_hash FROM accounts');

  assert.deepEqual(rows[0].values, [['legacy-account', null, 'salt', 'hash']]);
  db.close();
});

test('account names can be updated without changing their independent PINs', async () => {
  const SQL = await initSqlJs({
    locateFile: (filename) => path.join(path.dirname(require.resolve('sql.js')), filename),
  });
  const db = new SQL.Database();
  db.exec('CREATE TABLE accounts (id TEXT PRIMARY KEY, created_at TEXT NOT NULL, name TEXT, pin_salt TEXT, pin_hash TEXT)');
  db.run('INSERT INTO accounts VALUES (?, ?, ?, ?, ?)', ['account-one', '2026-11-03T00:00:00.000Z', 'Pessoal', 'salt-one', 'hash-one']);
  db.run('UPDATE accounts SET name = ? WHERE id = ?', ['Família', 'account-one']);
  const rows = db.exec('SELECT name, pin_salt, pin_hash FROM accounts WHERE id = ?', ['account-one']);

  assert.deepEqual(rows[0].values, [['Família', 'salt-one', 'hash-one']]);
  db.close();
});

test('general notes persist independently per account when the database is reopened', async () => {
  const SQL = await initSqlJs({
    locateFile: (filename) => path.join(path.dirname(require.resolve('sql.js')), filename),
  });
  const db = new SQL.Database();
  db.exec('CREATE TABLE general_notes (account_id TEXT PRIMARY KEY, notes TEXT NOT NULL DEFAULT \'\', updated_at TEXT NOT NULL)');
  db.run('INSERT INTO general_notes VALUES (?, ?, ?)', ['account-one', 'Anotações sem vínculo com conversa', '2026-11-06T00:00:00.000Z']);
  db.run('INSERT INTO general_notes VALUES (?, ?, ?)', ['account-two', 'Nota de outra conta', '2026-11-06T00:01:00.000Z']);

  const reopened = new SQL.Database(db.export());
  const rows = reopened.exec(
    'SELECT notes FROM general_notes WHERE account_id = ?',
    ['account-one'],
  );

  assert.deepEqual(rows[0].values, [['Anotações sem vínculo com conversa']]);
  db.close();
  reopened.close();
});

test('multiple general notes persist independently per account', async () => {
  const SQL = await initSqlJs({
    locateFile: (filename) => path.join(path.dirname(require.resolve('sql.js')), filename),
  });
  const db = new SQL.Database();
  db.exec('CREATE TABLE general_note_items (id TEXT PRIMARY KEY, account_id TEXT NOT NULL, title TEXT NOT NULL DEFAULT \'\', content TEXT NOT NULL DEFAULT \'\', created_at TEXT NOT NULL, updated_at TEXT NOT NULL)');
  db.run('INSERT INTO general_note_items VALUES (?, ?, ?, ?, ?, ?)', ['note-one', 'account-one', 'Compras', 'Primeira nota', '2026-11-09T10:00:00.000Z', '2026-11-09T10:00:00.000Z']);
  db.run('INSERT INTO general_note_items VALUES (?, ?, ?, ?, ?, ?)', ['note-two', 'account-one', 'Ideias', 'Segunda nota', '2026-11-09T10:05:00.000Z', '2026-11-09T10:05:00.000Z']);
  db.run('INSERT INTO general_note_items VALUES (?, ?, ?, ?, ?, ?)', ['note-three', 'account-two', 'Outra conta', 'Nota de outra conta', '2026-11-09T10:10:00.000Z', '2026-11-09T10:10:00.000Z']);

  const reopened = new SQL.Database(db.export());
  const rows = reopened.exec(
    'SELECT id, title, content FROM general_note_items WHERE account_id = ? ORDER BY updated_at DESC',
    ['account-one'],
  );

  assert.deepEqual(rows[0].values, [
    ['note-two', 'Ideias', 'Segunda nota'],
    ['note-one', 'Compras', 'Primeira nota'],
  ]);
  db.close();
  reopened.close();
});

test('existing general notes gain a title column without losing content', async () => {
  const SQL = await initSqlJs({
    locateFile: (filename) => path.join(path.dirname(require.resolve('sql.js')), filename),
  });
  const db = new SQL.Database();
  db.exec('CREATE TABLE general_note_items (id TEXT PRIMARY KEY, account_id TEXT NOT NULL, content TEXT NOT NULL DEFAULT \'\', created_at TEXT NOT NULL, updated_at TEXT NOT NULL)');
  db.run('INSERT INTO general_note_items VALUES (?, ?, ?, ?, ?)', ['legacy-note', 'account-one', 'Conteúdo preservado', '2026-11-09T10:00:00.000Z', '2026-11-09T10:00:00.000Z']);

  db.exec('ALTER TABLE general_note_items ADD COLUMN title TEXT NOT NULL DEFAULT ""');
  const rows = db.exec('SELECT id, title, content FROM general_note_items');

  assert.deepEqual(rows[0].values, [['legacy-note', '', 'Conteúdo preservado']]);
  db.close();
});

test('conversation notes remain separate per conversation and account', async () => {
  const SQL = await initSqlJs({
    locateFile: (filename) => path.join(path.dirname(require.resolve('sql.js')), filename),
  });
  const db = new SQL.Database();
  db.exec('CREATE TABLE conversation_notes (account_id TEXT NOT NULL, conversation_key TEXT NOT NULL, contact_name TEXT NOT NULL DEFAULT \'\', notes TEXT NOT NULL DEFAULT \'\', updated_at TEXT NOT NULL, PRIMARY KEY (account_id, conversation_key))');
  db.run('INSERT INTO conversation_notes VALUES (?, ?, ?, ?, ?)', ['account-one', 'jid:123@c.us', 'Alice', 'Ligar amanhã', '2026-11-06T00:00:00.000Z']);
  db.run('INSERT INTO conversation_notes VALUES (?, ?, ?, ?, ?)', ['account-one', 'jid:456@c.us', 'Grupo', 'Enviar arquivo', '2026-11-06T00:01:00.000Z']);
  db.run('INSERT INTO conversation_notes VALUES (?, ?, ?, ?, ?)', ['account-two', 'jid:123@c.us', 'Alice', 'Outra conta', '2026-11-06T00:02:00.000Z']);

  const reopened = new SQL.Database(db.export());
  const rows = reopened.exec(
    'SELECT conversation_key, notes FROM conversation_notes WHERE account_id = ? ORDER BY conversation_key',
    ['account-one'],
  );

  assert.deepEqual(rows[0].values, [
    ['jid:123@c.us', 'Ligar amanhã'],
    ['jid:456@c.us', 'Enviar arquivo'],
  ]);
  db.close();
  reopened.close();
});

test('all AI conversations persist per account when the Documents database is reopened', async () => {
  const SQL = await initSqlJs({
    locateFile: (filename) => path.join(path.dirname(require.resolve('sql.js')), filename),
  });
  const db = new SQL.Database();
  db.exec('CREATE TABLE ai_conversations (id TEXT PRIMARY KEY, account_id TEXT NOT NULL, title TEXT NOT NULL, messages_json TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)');
  db.run(
    'INSERT INTO ai_conversations VALUES (?, ?, ?, ?, ?, ?)',
    [
      'conversation-one',
      'account-one',
      'Sugestão de resposta',
      JSON.stringify([{ role: 'user', content: 'O que respondo?' }, { role: 'assistant', content: 'Responda com cordialidade.' }]),
      '2026-11-05T00:00:00.000Z',
      '2026-11-05T00:01:00.000Z',
    ],
  );
  db.run(
    'INSERT INTO ai_conversations VALUES (?, ?, ?, ?, ?, ?)',
    ['conversation-two', 'account-one', 'Nova conversa', '[]', '2026-11-05T00:02:00.000Z', '2026-11-05T00:02:00.000Z'],
  );

  const reopened = new SQL.Database(db.export());
  const rows = reopened.exec('SELECT id, account_id, title, messages_json FROM ai_conversations ORDER BY id');

  assert.deepEqual(rows[0].values, [
    [
      'conversation-one',
      'account-one',
      'Sugestão de resposta',
      '[{"role":"user","content":"O que respondo?"},{"role":"assistant","content":"Responda com cordialidade."}]',
    ],
    ['conversation-two', 'account-one', 'Nova conversa', '[]'],
  ]);
  db.close();
  reopened.close();
});

test('conversation database supports agent selection and upgrades legacy conversations', async () => {
  const SQL = await initSqlJs({
    locateFile: (filename) => path.join(path.dirname(require.resolve('sql.js')), filename),
  });
  const db = new SQL.Database();
  db.exec('CREATE TABLE ai_conversations (id TEXT PRIMARY KEY, account_id TEXT NOT NULL, title TEXT NOT NULL, messages_json TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)');
  db.run(
    'INSERT INTO ai_conversations VALUES (?, ?, ?, ?, ?, ?)',
    ['legacy', 'account-one', 'Old chat', '[]', '2026-11-05', '2026-11-05'],
  );
  db.exec('ALTER TABLE ai_conversations ADD COLUMN selected_agent_id TEXT');
  db.exec('CREATE TABLE ai_agents (id TEXT PRIMARY KEY, name TEXT NOT NULL, instructions TEXT NOT NULL)');
  db.run('INSERT INTO ai_agents VALUES (?, ?, ?)', ['agent-one', 'Revisor', 'Revise textos.']);
  db.run('UPDATE ai_conversations SET selected_agent_id = ? WHERE id = ?', ['agent-one', 'legacy']);
  const rows = db.exec(
    'SELECT ai_conversations.selected_agent_id, ai_agents.name, ai_agents.instructions '
    + 'FROM ai_conversations JOIN ai_agents ON ai_agents.id = ai_conversations.selected_agent_id',
  );

  assert.deepEqual(rows[0].values, [['agent-one', 'Revisor', 'Revise textos.']]);
  db.close();
});

test('AI prompts persist across database reopen', async () => {
  const SQL = await initSqlJs({
    locateFile: (filename) => path.join(path.dirname(require.resolve('sql.js')), filename),
  });
  const db = new SQL.Database();
  db.exec('CREATE TABLE ai_prompts (id TEXT PRIMARY KEY, name TEXT NOT NULL, content TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)');
  db.run(
    'INSERT INTO ai_prompts VALUES (?, ?, ?, ?, ?)',
    ['prompt-one', 'Resposta profissional', 'Responda com clareza.', '2026-11-06', '2026-11-06'],
  );

  const reopened = new SQL.Database(db.export());
  const rows = reopened.exec('SELECT id, name, content FROM ai_prompts ORDER BY name');

  assert.deepEqual(rows[0].values, [['prompt-one', 'Resposta profissional', 'Responda com clareza.']]);
  db.close();
  reopened.close();
});

test('quick messages persist an ordered queue of blocks across database reopen', async () => {
  const SQL = await initSqlJs({
    locateFile: (filename) => path.join(path.dirname(require.resolve('sql.js')), filename),
  });
  const db = new SQL.Database();
  db.exec(`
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
  db.run(
    'INSERT INTO quick_messages VALUES (?, ?, ?, ?, ?)',
    ['quick-one', 'Foto do produto', 'Vendas', '2026-11-09', '2026-11-09'],
  );
  db.run(
    'INSERT INTO quick_message_blocks VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    ['block-one', 'quick-one', 0, 'text', 'Olá, veja esta foto:', null, '', '', 0, '2026-11-09', '2026-11-09'],
  );
  db.run(
    'INSERT INTO quick_message_blocks VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    ['block-two', 'quick-one', 1, 'image', '', 'quick-one-1.png', 'produto.png', 'image/png', 2048, '2026-11-09', '2026-11-09'],
  );

  const reopened = new SQL.Database(db.export());
  const rows = reopened.exec(
    'SELECT position, media_type, content, stored_file, file_name FROM quick_message_blocks '
    + 'WHERE quick_message_id = ? ORDER BY position',
    ['quick-one'],
  );

  assert.deepEqual(rows[0].values, [
    [0, 'text', 'Olá, veja esta foto:', null, ''],
    [1, 'image', '', 'quick-one-1.png', 'produto.png'],
  ]);
  db.close();
  reopened.close();
});

test('transcriptions are cached per account and message with upsert support', async () => {
  const SQL = await initSqlJs({
    locateFile: (filename) => path.join(path.dirname(require.resolve('sql.js')), filename),
  });
  const db = new SQL.Database();
  db.exec(
    'CREATE TABLE transcriptions (id TEXT PRIMARY KEY, account_id TEXT NOT NULL, message_id TEXT NOT NULL, conversation_key TEXT NOT NULL DEFAULT \'\', transcript TEXT NOT NULL, audio_sha256 TEXT NOT NULL, created_at TEXT NOT NULL, UNIQUE (account_id, message_id))',
  );
  db.run(
    'INSERT INTO transcriptions VALUES (?, ?, ?, ?, ?, ?, ?)',
    ['t-one', 'account-one', 'false_123_ABC', 'jid:123@c.us', 'Primeira versão', 'hash-one', '2026-11-09'],
  );
  db.run(
    'INSERT INTO transcriptions VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(account_id, message_id) DO UPDATE SET transcript = excluded.transcript',
    ['t-two', 'account-one', 'false_123_ABC', 'jid:123@c.us', 'Versão atualizada', 'hash-one', '2026-11-09'],
  );
  db.run(
    'INSERT INTO transcriptions VALUES (?, ?, ?, ?, ?, ?, ?)',
    ['t-three', 'account-two', 'false_123_ABC', 'jid:123@c.us', 'Outra conta', 'hash-two', '2026-11-09'],
  );

  const reopened = new SQL.Database(db.export());
  const rows = reopened.exec(
    'SELECT account_id, transcript FROM transcriptions ORDER BY account_id, message_id',
  );

  assert.deepEqual(rows[0].values, [
    ['account-one', 'Versão atualizada'],
    ['account-two', 'Outra conta'],
  ]);
  db.close();
  reopened.close();
});
