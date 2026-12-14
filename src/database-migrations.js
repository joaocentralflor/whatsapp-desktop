function migrateLegacyTranscriptions({ queryOne, queryAll, execute }) {
  const exists = queryOne(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'transcriptions'",
  );
  if (!exists) return null;
  const columns = queryAll('PRAGMA table_info(transcriptions)').map(({ name }) => name);
  if (columns.includes('audio_sha256') && columns.includes('message_id')) return null;

  const hasLinks = queryOne(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'transcription_message_links'",
  );
  const rows = hasLinks && columns.includes('audio_hash')
    ? queryAll(
      'SELECT links.account_id AS accountId, links.message_id AS messageId, '
      + 'transcriptions.audio_hash AS audioHash, transcriptions.transcript AS transcript, '
      + 'transcriptions.created_at AS createdAt '
      + 'FROM transcriptions JOIN transcription_message_links AS links '
      + 'ON links.account_id = transcriptions.account_id '
      + 'AND links.audio_hash = transcriptions.audio_hash',
    )
    : [];
  const legacyTable = `transcriptions_legacy_${Date.now()}`;
  execute(`ALTER TABLE transcriptions RENAME TO ${legacyTable}`);
  return { legacyTable, rows };
}

function finishLegacyTranscriptionMigration({ execute, createId }, migration) {
  if (!migration) return;
  for (const row of migration.rows) {
    execute(
      'INSERT OR IGNORE INTO transcriptions '
      + '(id, account_id, message_id, conversation_key, audio_sha256, transcript, language, '
      + 'provider_model, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [
        createId(),
        row.accountId,
        row.messageId,
        '',
        row.audioHash || '',
        row.transcript,
        '',
        '',
        row.createdAt,
        row.createdAt,
      ],
    );
  }
  execute(`DROP TABLE IF EXISTS ${migration.legacyTable}`);
}

function migrateLegacyQuickMessages({ queryOne, queryAll, execute, createId }) {
  const exists = queryOne(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'quick_messages'",
  );
  if (!exists) return null;
  const columns = queryAll('PRAGMA table_info(quick_messages)').map(({ name }) => name);
  if (!columns.includes('media_type')) return null;

  const legacyRows = queryAll(
    'SELECT id, name, category, media_type AS mediaType, content, stored_file AS storedFile, '
    + 'file_name AS fileName, mime_type AS mimeType, file_size AS fileSize, '
    + 'created_at AS createdAt, updated_at AS updatedAt FROM quick_messages',
  );
  const messages = legacyRows.map((row) => ({
    id: row.id,
    name: row.name,
    category: row.category || '',
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }));
  const blocks = legacyRows.map((row) => ({
    id: createId(),
    quickMessageId: row.id,
    position: 0,
    mediaType: row.mediaType,
    content: row.content || '',
    storedFile: row.storedFile || null,
    fileName: row.fileName || '',
    mimeType: row.mimeType || '',
    fileSize: row.fileSize || 0,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }));

  execute('DROP INDEX IF EXISTS quick_messages_category');
  const legacyTable = `quick_messages_legacy_${Date.now()}`;
  execute(`ALTER TABLE quick_messages RENAME TO ${legacyTable}`);
  return { blocks, legacyTable, messages };
}

function finishLegacyQuickMessageMigration({ execute }, migration) {
  if (!migration) return;
  for (const message of migration.messages) {
    execute(
      'INSERT INTO quick_messages (id, name, category, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
      [message.id, message.name, message.category, message.createdAt, message.updatedAt],
    );
  }
  for (const block of migration.blocks) {
    execute(
      'INSERT INTO quick_message_blocks '
      + '(id, quick_message_id, position, media_type, content, stored_file, file_name, '
      + 'mime_type, file_size, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [
        block.id,
        block.quickMessageId,
        block.position,
        block.mediaType,
        block.content,
        block.storedFile,
        block.fileName,
        block.mimeType,
        block.fileSize,
        block.createdAt,
        block.updatedAt,
      ],
    );
  }
  execute(`DROP TABLE IF EXISTS ${migration.legacyTable}`);
  execute('CREATE INDEX IF NOT EXISTS quick_messages_category ON quick_messages (category, name)');
}

module.exports = {
  finishLegacyQuickMessageMigration,
  finishLegacyTranscriptionMigration,
  migrateLegacyQuickMessages,
  migrateLegacyTranscriptions,
};
