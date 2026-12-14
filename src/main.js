const { app, BrowserWindow, clipboard, ClipboardItem, dialog, ipcMain, Menu, nativeImage, safeStorage, session, shell } = require('electron');
const { autoUpdater } = require('electron-updater');
const path = require('node:path');
const fsSync = require('node:fs');
const fs = require('node:fs/promises');
const { createHash, randomUUID } = require('node:crypto');
const AdmZip = require('adm-zip');
const os = require('node:os');
const initSqlJs = require('sql.js');
const { aggregateAppUsage } = require('./app-usage');
const { derivePinHash, isValidPin, matchesPin } = require('./security');
const {
  DEFAULT_SESSION_TIMEOUT_MINUTES,
  createInactivityTimer,
  validateSessionTimeoutMinutes,
} = require('./session-timeout');
const { getWhatsAppUserAgent } = require('./user-agent');
const { buildContextMenuTemplate } = require('./context-menu');
const {
  createNavigationHandler,
  createWindowOpenHandler,
  isSameSiteUrl,
  openExternalUrl,
} = require('./external-links');
const { requestChatCompletion, validateChatMessages, validateProvider } = require('./ai-chat');
const { getConversationTitle, validateConversationMessages } = require('./ai-conversations');
const { validateAgent } = require('./ai-agents');
const { validatePrompt } = require('./ai-prompts');
const { formatConversationContext } = require('./ai-context');
const { extractOrderData } = require('./ai-order-extract');
const {
  MAX_QUICK_MESSAGE_FILE_BYTES,
  validateQuickMessage,
  validateQuickMessageFile,
} = require('./quick-messages');
const {
  QUICK_MESSAGE_MANIFEST_NAME,
  buildQuickMessageZipBackup,
  parseQuickMessageZipBackup,
} = require('./quick-message-backup');
const { decodeAudioInput, requestTranscription } = require('./speech-to-text');
const {
  BUILTIN_COLOR_KEYS,
  validateCustomColor,
  validateGeneralFlags,
  validateItemEnabled,
} = require('./ui-settings');
const {
  finishLegacyQuickMessageMigration,
  finishLegacyTranscriptionMigration,
  migrateLegacyQuickMessages,
  migrateLegacyTranscriptions,
} = require('./database-migrations');
// Módulo ERP (novo): tudo roda no main process; o renderer só usa erp:invoke.
const { createErpSchema } = require('./erp/migrations');
const { createRepository: createErpRepository } = require('./erp/repository');
const { createHttpClient } = require('./erp/http-client');
const { createSecureTokenStore } = require('./erp/secure-store');
const { createErpService } = require('./erp/service');
const { registerErpIpc } = require('./erp/ipc');
const { decodeCode128FromDataUrl } = require('./erp/barcode');
const { CARD_SIZE, CARD_HEIGHT, createCardRenderer, createCardService } = require('./erp/cards');
const erpMap = JSON.parse(fsSync.readFileSync(path.join(__dirname, 'erp', 'field-map.json'), 'utf8'));

const dataRoot = path.join(app.getPath('documents'), 'WhatsApp Desktop');
const quickMessagesRoot = path.join(dataRoot, 'QuickMessages');
const tempRoot = path.join(dataRoot, 'Temp');
const databasePath = path.join(dataRoot, 'app.sqlite3');
app.setPath('userData', dataRoot);
app.setPath('sessionData', path.join(dataRoot, 'SessionData'));
app.setPath('temp', tempRoot);
app.setPath('crashDumps', path.join(dataRoot, 'CrashDumps'));
app.setPath('logs', path.join(dataRoot, 'Logs'));
process.env.TEMP = tempRoot;
process.env.TMP = tempRoot;
process.env.TMPDIR = tempRoot;

fsSync.mkdirSync(dataRoot, { recursive: true });

// Diagnósticos são gravados em arquivo para sobreviverem a um crash que fecha
// a janela. O log é apenas informativo e nunca deve afetar o funcionamento.
function writeDiagnosticLog(scope, payload) {
  const text = typeof payload === 'string' ? payload : JSON.stringify(payload);
  const line = `[${new Date().toISOString()}] [${scope}] ${text}`;
  try {
    fsSync.appendFileSync(path.join(dataRoot, 'diagnostics.log'), `${line}\n`, 'utf8');
  } catch {
    // Sem log não há diagnóstico, mas o app continua funcionando.
  }
  console.error(line);
}

const hasSingleInstanceLock = app.requestSingleInstanceLock();
if (!hasSingleInstanceLock) app.quit();
let db;
let mainWindow;
let erpRuntime;
let activeAccountId;
let authorizedAccountId;
let accountWebContents;
let sessionLockDeadline;
const pendingQuickMessageDispatches = new Map();
const pendingMediaDispatches = new Map();
const pendingMediaStatusRequests = new Map();
const transcriptionRequests = new Map();
const aiChatControllers = new Map();
const inactivityTimer = createInactivityTimer(() => {
  lockActiveSession();
});

function queryAll(sql, params = []) {
  const statement = db.prepare(sql);
  try {
    statement.bind(params);
    const results = [];
    while (statement.step()) results.push(statement.getAsObject());
    return results;
  } finally {
    statement.free();
  }
}

function queryOne(sql, params = []) {
  return queryAll(sql, params)[0];
}

function execute(sql, params = []) {
  db.run(sql, params);
}

let saveDatabaseTimer = null;
let saveDatabaseInFlight = null;
let saveDatabaseDirty = false;

function saveDatabaseNowSync() {
  if (!db) return;
  if (saveDatabaseTimer) {
    clearTimeout(saveDatabaseTimer);
    saveDatabaseTimer = null;
  }
  saveDatabaseDirty = false;
  const temporaryPath = `${databasePath}.tmp`;
  fsSync.writeFileSync(temporaryPath, Buffer.from(db.export()));
  fsSync.renameSync(temporaryPath, databasePath);
}

async function saveDatabaseNowAsync() {
  if (!db) return;
  if (saveDatabaseInFlight) {
    saveDatabaseDirty = true;
    return saveDatabaseInFlight;
  }
  if (saveDatabaseTimer) {
    clearTimeout(saveDatabaseTimer);
    saveDatabaseTimer = null;
  }
  saveDatabaseDirty = false;
  const temporaryPath = `${databasePath}.tmp`;
  const bytes = Buffer.from(db.export());
  saveDatabaseInFlight = fs.writeFile(temporaryPath, bytes)
    .then(() => fs.rename(temporaryPath, databasePath))
    .catch((error) => {
      saveDatabaseDirty = true;
      console.error('Falha ao salvar banco de dados:', error);
    })
    .finally(() => {
      saveDatabaseInFlight = null;
      if (saveDatabaseDirty && !saveDatabaseTimer && db) {
        saveDatabaseTimer = setTimeout(() => {
          saveDatabaseTimer = null;
          void saveDatabaseNowAsync();
        }, 250);
      }
    });
  return saveDatabaseInFlight;
}

function saveDatabase(options = {}) {
  if (!db) return;
  if (options === true || options?.immediate === true || options?.flushSync === true) {
    saveDatabaseNowSync();
    return;
  }
  if (options?.flush === true) {
    return saveDatabaseNowAsync();
  }
  saveDatabaseDirty = true;
  if (saveDatabaseTimer || saveDatabaseInFlight) return;
  saveDatabaseTimer = setTimeout(() => {
    saveDatabaseTimer = null;
    void saveDatabaseNowAsync();
  }, 1500);
}

saveDatabase.flushSync = saveDatabaseNowSync;
saveDatabase.flush = saveDatabaseNowAsync;

function migrateQuickMessageBlocksToFiles() {
  const blocks = queryAll(
    'SELECT id, quick_message_id AS quickMessageId, stored_file AS storedFile, '
    + 'file_name AS fileName, mime_type AS mimeType, file_size AS fileSize '
    + 'FROM quick_message_blocks WHERE stored_file IS NOT NULL AND stored_file != ""',
  );
  for (const block of blocks) {
    const existing = queryOne(
      'SELECT 1 AS present FROM quick_message_block_files WHERE block_id = ? LIMIT 1',
      [block.id],
    );
    if (existing) continue;
    execute(
      'INSERT INTO quick_message_block_files '
      + '(id, quick_message_id, block_id, position, stored_file, file_name, mime_type, file_size) '
      + 'VALUES (?, ?, ?, 0, ?, ?, ?, ?)',
      [
        randomUUID(),
        block.quickMessageId,
        block.id,
        block.storedFile,
        block.fileName,
        block.mimeType,
        block.fileSize,
      ],
    );
  }
}

function enforceSingleQuickMessageBlock() {
  const extras = queryAll('SELECT id FROM quick_message_blocks WHERE position > 0');
  if (!extras.length) return;
  const blockIds = extras.map((block) => block.id);
  const placeholders = blockIds.map(() => '?').join(', ');
  const files = queryAll(
    `SELECT stored_file AS storedFile FROM quick_message_block_files WHERE block_id IN (${placeholders})`,
    blockIds,
  );
  for (const file of files) {
    if (!file.storedFile) continue;
    try {
      fsSync.rmSync(path.join(quickMessagesRoot, path.basename(file.storedFile)), { force: true });
    } catch (error) {
      console.error('Não foi possível remover o arquivo de um bloco antigo:', error);
    }
  }
  execute(`DELETE FROM quick_message_block_files WHERE block_id IN (${placeholders})`, blockIds);
  execute('DELETE FROM quick_message_blocks WHERE position > 0');
}

async function initializeDatabase() {
  const SQL = await initSqlJs({
    locateFile: (filename) => path.join(path.dirname(require.resolve('sql.js')), filename),
  });
  db = fsSync.existsSync(databasePath)
    ? new SQL.Database(fsSync.readFileSync(databasePath))
    : new SQL.Database();
  const legacyTranscriptions = migrateLegacyTranscriptions({ queryOne, queryAll, execute });
  const legacyQuickMessages = migrateLegacyQuickMessages({
    queryOne,
    queryAll,
    execute,
    createId: randomUUID,
  });
  db.exec(`
    CREATE TABLE IF NOT EXISTS accounts (
      id TEXT PRIMARY KEY,
      created_at TEXT NOT NULL,
      name TEXT,
      pin_salt TEXT,
      pin_hash TEXT
    );
  `);
  const accountColumns = queryAll('PRAGMA table_info(accounts)').map(({ name }) => name);
  if (!accountColumns.includes('name')) execute('ALTER TABLE accounts ADD COLUMN name TEXT');
  if (!accountColumns.includes('pin_salt')) execute('ALTER TABLE accounts ADD COLUMN pin_salt TEXT');
  if (!accountColumns.includes('pin_hash')) execute('ALTER TABLE accounts ADD COLUMN pin_hash TEXT');
  db.exec(`
    CREATE TABLE IF NOT EXISTS app_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS general_notes (
      account_id TEXT PRIMARY KEY,
      notes TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS general_note_items (
      id TEXT PRIMARY KEY,
      account_id TEXT NOT NULL,
      title TEXT NOT NULL DEFAULT '',
      content TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS general_note_items_account
      ON general_note_items (account_id, created_at);
    CREATE TABLE IF NOT EXISTS conversation_notes (
      account_id TEXT NOT NULL,
      conversation_key TEXT NOT NULL,
      contact_name TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL,
      PRIMARY KEY (account_id, conversation_key)
    );
    CREATE TABLE IF NOT EXISTS ai_providers (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      base_url TEXT NOT NULL,
      models_json TEXT NOT NULL,
      selected_model TEXT NOT NULL,
      encrypted_api_key TEXT NOT NULL,
      is_default INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS ai_conversations (
      id TEXT PRIMARY KEY,
      account_id TEXT NOT NULL,
      title TEXT NOT NULL,
      contact_name TEXT NOT NULL DEFAULT '',
      messages_json TEXT NOT NULL,
      selected_agent_id TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS ai_agents (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      instructions TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS ai_prompts (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      content TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS quick_messages (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS quick_messages_category
      ON quick_messages (category, name);
    CREATE TABLE IF NOT EXISTS quick_message_blocks (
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
    CREATE INDEX IF NOT EXISTS quick_message_blocks_message
      ON quick_message_blocks (quick_message_id, position);
    CREATE TABLE IF NOT EXISTS quick_message_block_files (
      id TEXT PRIMARY KEY,
      quick_message_id TEXT NOT NULL,
      block_id TEXT NOT NULL,
      position INTEGER NOT NULL,
      stored_file TEXT NOT NULL,
      file_name TEXT NOT NULL DEFAULT '',
      mime_type TEXT NOT NULL DEFAULT '',
      file_size INTEGER NOT NULL DEFAULT 0,
      UNIQUE (block_id, position)
    );
    CREATE INDEX IF NOT EXISTS quick_message_block_files_message
      ON quick_message_block_files (quick_message_id, block_id, position);
    CREATE TABLE IF NOT EXISTS transcriptions (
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
    CREATE INDEX IF NOT EXISTS transcriptions_account_hash
      ON transcriptions (account_id, audio_sha256);
    CREATE INDEX IF NOT EXISTS transcriptions_account_conversation
      ON transcriptions (account_id, conversation_key);
  `);
  finishLegacyTranscriptionMigration({ execute, createId: randomUUID }, legacyTranscriptions);
  finishLegacyQuickMessageMigration({ execute }, legacyQuickMessages);
  createErpSchema({
    exec: (sql) => db.exec(sql), queryAll, queryOne, execute,
    cardLayout: `${CARD_SIZE}x${CARD_HEIGHT}-v4`,
  });
  migrateQuickMessageBlocksToFiles();
  enforceSingleQuickMessageBlock();
  const providerColumns = queryAll('PRAGMA table_info(ai_providers)').map(({ name }) => name);
  if (!providerColumns.includes('transcription_model')) {
    execute('ALTER TABLE ai_providers ADD COLUMN transcription_model TEXT NOT NULL DEFAULT ""');
    if (providerColumns.includes('selected_transcription_model')) {
      execute('UPDATE ai_providers SET transcription_model = selected_transcription_model');
    }
  }
  if (!providerColumns.includes('is_transcription_default')) {
    execute('ALTER TABLE ai_providers ADD COLUMN is_transcription_default INTEGER NOT NULL DEFAULT 0');
  }
  const legacyGeneralNotes = queryAll(
    'SELECT account_id, notes, updated_at AS updatedAt FROM general_notes',
  );
  for (const { account_id: ownerId, notes, updatedAt } of legacyGeneralNotes) {
    if (notes.trim() && !queryOne('SELECT 1 AS present FROM general_note_items WHERE account_id = ? LIMIT 1', [ownerId])) {
      execute(
        'INSERT INTO general_note_items (id, account_id, content, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
        [randomUUID(), ownerId, notes, updatedAt, updatedAt],
      );
    }
    execute('DELETE FROM general_notes WHERE account_id = ?', [ownerId]);
  }
  const conversationColumns = queryAll('PRAGMA table_info(ai_conversations)').map(({ name }) => name);
  if (!conversationColumns.includes('selected_agent_id')) {
    execute('ALTER TABLE ai_conversations ADD COLUMN selected_agent_id TEXT');
  }
  if (!conversationColumns.includes('contact_name')) {
    execute('ALTER TABLE ai_conversations ADD COLUMN contact_name TEXT NOT NULL DEFAULT ""');
  }
  const generalNoteColumns = queryAll('PRAGMA table_info(general_note_items)').map(({ name }) => name);
  if (!generalNoteColumns.includes('title')) {
    execute('ALTER TABLE general_note_items ADD COLUMN title TEXT NOT NULL DEFAULT ""');
  }
  for (const table of ['ai_agents', 'ai_prompts', 'quick_messages']) {
    const columns = queryAll(`PRAGMA table_info(${table})`).map(({ name }) => name);
    if (!columns.includes('enabled')) {
      execute(`ALTER TABLE ${table} ADD COLUMN enabled INTEGER NOT NULL DEFAULT 1`);
    }
  }
  db.exec(`
    CREATE TABLE IF NOT EXISTS ui_custom_colors (
      key TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      accent TEXT NOT NULL,
      app_bg TEXT NOT NULL,
      surface TEXT NOT NULL,
      text_color TEXT NOT NULL
    );
  `);
  const customColorColumns = queryAll('PRAGMA table_info(ui_custom_colors)').map(({ name }) => name);
  if (!customColorColumns.includes('muted_color')) {
    execute('ALTER TABLE ui_custom_colors ADD COLUMN muted_color TEXT NOT NULL DEFAULT ""');
  }
  if (!customColorColumns.includes('border_color')) {
    execute('ALTER TABLE ui_custom_colors ADD COLUMN border_color TEXT NOT NULL DEFAULT ""');
  }
  for (const [key, value] of [
    ['lock_on_away', '0'],
    ['warn_before_expiry', '0'],
    ['color_theme', 'default'],
  ]) {
    execute(
      'INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO NOTHING',
      [key, value],
    );
  }
  if (!queryOne('SELECT value FROM app_settings WHERE key = ?', ['session_timeout_minutes'])) {
    execute(
      'INSERT INTO app_settings (key, value) VALUES (?, ?)',
      ['session_timeout_minutes', String(DEFAULT_SESSION_TIMEOUT_MINUTES)],
    );
  }
  saveDatabase();
}

function getSessionTimeoutMinutes() {
  const setting = queryOne('SELECT value FROM app_settings WHERE key = ?', ['session_timeout_minutes']);
  return setting
    ? validateSessionTimeoutMinutes(Number(setting.value))
    : DEFAULT_SESSION_TIMEOUT_MINUTES;
}

function resetSessionInactivityTimer() {
  if (!activeAccountId) return;
  sessionLockDeadline = inactivityTimer.start(getSessionTimeoutMinutes() * 60 * 1000);
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('app:session-deadline', sessionLockDeadline);
  }
}

function recordSessionActivity() {
  resetSessionInactivityTimer();
}

function cancelSessionInactivityTimer() {
  inactivityTimer.cancel();
  sessionLockDeadline = undefined;
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('app:session-deadline', null);
  }
}

function setSessionTimeoutMinutes(value) {
  const minutes = validateSessionTimeoutMinutes(value);
  execute(
    'INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
    ['session_timeout_minutes', String(minutes)],
  );
  saveDatabase();
  resetSessionInactivityTimer();
  sendState();
}

function getAppResourceUsage() {
  return aggregateAppUsage(app.getAppMetrics(), os.totalmem(), os.availableParallelism());
}

function getAccounts() {
  return queryAll('SELECT id, created_at, name, pin_hash FROM accounts ORDER BY created_at ASC')
    .map(({ pin_hash, name, ...account }, index) => ({
      ...account,
      label: name || `WhatsApp ${index + 1}`,
      hasPin: Boolean(pin_hash),
    }));
}

function getGeneralFlag(key) {
  const setting = queryOne('SELECT value FROM app_settings WHERE key = ?', [key]);
  return setting?.value === '1';
}

function setAppSetting(key, value) {
  execute(
    'INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
    [key, value],
  );
}

function getColorTheme() {
  const setting = queryOne('SELECT value FROM app_settings WHERE key = ?', ['color_theme']);
  return setting?.value || 'default';
}

function listCustomColors() {
  return queryAll(
    'SELECT key, name, accent, app_bg AS appBg, surface, text_color AS text, '
    + 'muted_color AS muted, border_color AS border '
    + 'FROM ui_custom_colors ORDER BY name, key',
  );
}

function sendState() {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('app:state', {
      accounts: getAccounts(),
      sessionTimeoutMinutes: getSessionTimeoutMinutes(),
      lockOnAway: getGeneralFlag('lock_on_away'),
      warnBeforeExpiry: getGeneralFlag('warn_before_expiry'),
      colorTheme: getColorTheme(),
      customColors: listCustomColors(),
      aiProviders: getAIProviders(),
      aiAgents: listAIAgents(),
      aiPrompts: listAIPrompts(),
      quickMessages: listQuickMessages(),
    });
  }
}

function getAIProviders() {
  return queryAll(
    "SELECT id, name, base_url, models_json, selected_model, encrypted_api_key, is_default, "
    + "transcription_model, is_transcription_default "
    + "FROM ai_providers WHERE selected_model != '' OR transcription_model != '' ORDER BY name",
  )
    .map((provider) => ({
      id: provider.id,
      name: provider.name,
      baseUrl: provider.base_url,
      models: JSON.parse(provider.models_json),
      selectedModel: provider.selected_model,
      transcriptionModel: provider.transcription_model || '',
      apiKeyConfigured: Boolean(provider.encrypted_api_key),
      isDefault: Boolean(provider.is_default),
      isTranscriptionDefault: Boolean(provider.is_transcription_default),
    }));
}

async function saveAIProvider(input) {
  if (!input || typeof input !== 'object') throw new Error('Configuração de provedor inválida.');
  const provider = validateProvider(input);
  const existing = typeof input.id === 'string'
    ? queryOne(
      'SELECT id, encrypted_api_key, is_default, is_transcription_default FROM ai_providers WHERE id = ?',
      [input.id],
    )
    : undefined;
  if (input.id && !existing) throw new Error('Este provedor não existe mais.');

  let encryptedApiKey = existing?.encrypted_api_key || '';
  if (typeof input.apiKey === 'string' && input.apiKey.trim()) {
    if (input.apiKey.trim().length < 10 || input.apiKey.trim().length > 4096) {
      throw new Error('A chave de API deve conter de 10 a 4096 caracteres.');
    }
    if (!await safeStorage.isAsyncEncryptionAvailable()) {
      throw new Error('O armazenamento seguro do Windows não está disponível.');
    }
    encryptedApiKey = (await safeStorage.encryptStringAsync(input.apiKey.trim())).toString('base64');
  }
  if (!encryptedApiKey) throw new Error('Informe uma chave de API para este provedor.');

  const id = existing?.id || randomUUID();
  const otherChatDefault = queryOne(
    "SELECT id FROM ai_providers WHERE is_default = 1 AND selected_model != '' AND id != ?",
    [id],
  );
  const otherTranscriptionDefault = queryOne(
    "SELECT id FROM ai_providers WHERE is_transcription_default = 1 AND transcription_model != '' AND id != ?",
    [id],
  );
  const isDefault = provider.selectedModel && (existing?.is_default || !otherChatDefault) ? 1 : 0;
  const isTranscriptionDefault = provider.transcriptionModel
    && (existing?.is_transcription_default || !otherTranscriptionDefault)
    ? 1
    : 0;

  execute(
    'INSERT INTO ai_providers '
    + '(id, name, base_url, models_json, selected_model, encrypted_api_key, is_default, '
    + 'transcription_model, is_transcription_default) '
    + 'VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET name = excluded.name, '
    + 'base_url = excluded.base_url, models_json = excluded.models_json, selected_model = excluded.selected_model, '
    + 'encrypted_api_key = excluded.encrypted_api_key, is_default = excluded.is_default, '
    + 'transcription_model = excluded.transcription_model, '
    + 'is_transcription_default = excluded.is_transcription_default',
    [
      id,
      provider.name,
      provider.baseUrl,
      JSON.stringify(provider.models),
      provider.selectedModel,
      encryptedApiKey,
      isDefault,
      provider.transcriptionModel,
      isTranscriptionDefault,
    ],
  );
  if (isDefault) {
    execute('UPDATE ai_providers SET is_default = 0 WHERE id != ?', [id]);
    execute('UPDATE ai_providers SET is_default = 1 WHERE id = ?', [id]);
  } else if (existing?.is_default) {
    const remaining = queryOne(
      "SELECT id FROM ai_providers WHERE selected_model != '' AND id != ? ORDER BY name LIMIT 1",
      [id],
    );
    if (remaining) execute('UPDATE ai_providers SET is_default = 1 WHERE id = ?', [remaining.id]);
  }
  if (isTranscriptionDefault) {
    execute('UPDATE ai_providers SET is_transcription_default = 0 WHERE id != ?', [id]);
    execute('UPDATE ai_providers SET is_transcription_default = 1 WHERE id = ?', [id]);
  } else if (existing?.is_transcription_default) {
    const remaining = queryOne(
      "SELECT id FROM ai_providers WHERE transcription_model != '' AND id != ? ORDER BY name LIMIT 1",
      [id],
    );
    if (remaining) execute('UPDATE ai_providers SET is_transcription_default = 1 WHERE id = ?', [remaining.id]);
  }
  saveDatabase();
  sendState();
  return { id };
}

function setDefaultAIProvider(id) {
  const provider = queryOne("SELECT id FROM ai_providers WHERE id = ? AND selected_model != ''", [id]);
  if (!provider) throw new Error('Este provedor não tem um modelo de chat configurado.');
  execute('UPDATE ai_providers SET is_default = 0');
  execute('UPDATE ai_providers SET is_default = 1 WHERE id = ?', [id]);
  saveDatabase();
  sendState();
}

function setDefaultTranscriptionProvider(id) {
  const provider = queryOne(
    "SELECT id FROM ai_providers WHERE id = ? AND transcription_model != ''",
    [id],
  );
  if (!provider) throw new Error('Este provedor não tem um modelo de transcrição configurado.');
  execute('UPDATE ai_providers SET is_transcription_default = 0');
  execute('UPDATE ai_providers SET is_transcription_default = 1 WHERE id = ?', [id]);
  saveDatabase();
  sendState();
}

function removeAIProvider(id) {
  const existing = queryOne(
    'SELECT is_default, is_transcription_default FROM ai_providers WHERE id = ?',
    [id],
  );
  execute('DELETE FROM ai_providers WHERE id = ?', [id]);
  if (existing?.is_default) {
    const remaining = queryOne("SELECT id FROM ai_providers WHERE selected_model != '' ORDER BY name LIMIT 1");
    if (remaining) execute('UPDATE ai_providers SET is_default = 1 WHERE id = ?', [remaining.id]);
  }
  if (existing?.is_transcription_default) {
    const remaining = queryOne(
      "SELECT id FROM ai_providers WHERE transcription_model != '' ORDER BY name LIMIT 1",
    );
    if (remaining) execute('UPDATE ai_providers SET is_transcription_default = 1 WHERE id = ?', [remaining.id]);
  }
  saveDatabase();
  sendState();
}

function listAIAgents() {
  return queryAll(
    'SELECT id, name, instructions, enabled, created_at AS createdAt, updated_at AS updatedAt '
    + 'FROM ai_agents ORDER BY name',
  ).map((agent) => ({ ...agent, enabled: agent.enabled !== 0 }));
}

function saveAIAgent(input) {
  const agent = validateAgent(input);
  const id = typeof input.id === 'string' && input.id ? input.id : randomUUID();
  const existing = queryOne('SELECT id FROM ai_agents WHERE id = ?', [id]);
  if (input.id && !existing) throw new Error('Este agente não existe mais.');
  const timestamp = new Date().toISOString();
  if (existing) {
    execute(
      'UPDATE ai_agents SET name = ?, instructions = ?, updated_at = ? WHERE id = ?',
      [agent.name, agent.instructions, timestamp, id],
    );
  } else {
    execute(
      'INSERT INTO ai_agents (id, name, instructions, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
      [id, agent.name, agent.instructions, timestamp, timestamp],
    );
  }
  saveDatabase();
  sendState();
  return { id };
}

function removeAIAgent(id) {
  execute('UPDATE ai_conversations SET selected_agent_id = NULL WHERE selected_agent_id = ?', [id]);
  execute('DELETE FROM ai_agents WHERE id = ?', [id]);
  saveDatabase();
  sendState();
}

function listAIPrompts() {
  return queryAll(
    'SELECT id, name, content, enabled, created_at AS createdAt, updated_at AS updatedAt '
    + 'FROM ai_prompts ORDER BY name',
  ).map((prompt) => ({ ...prompt, enabled: prompt.enabled !== 0 }));
}

function saveAIPrompt(input) {
  const prompt = validatePrompt(input);
  const id = typeof input.id === 'string' && input.id ? input.id : randomUUID();
  const existing = queryOne('SELECT id FROM ai_prompts WHERE id = ?', [id]);
  if (input.id && !existing) throw new Error('Este prompt não existe mais.');
  const timestamp = new Date().toISOString();
  if (existing) {
    execute(
      'UPDATE ai_prompts SET name = ?, content = ?, updated_at = ? WHERE id = ?',
      [prompt.name, prompt.content, timestamp, id],
    );
  } else {
    execute(
      'INSERT INTO ai_prompts (id, name, content, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
      [id, prompt.name, prompt.content, timestamp, timestamp],
    );
  }
  saveDatabase();
  sendState();
  return { id };
}

function removeAIPrompt(id) {
  execute('DELETE FROM ai_prompts WHERE id = ?', [id]);
  saveDatabase();
  sendState();
}

function isValidQuickMessageId(id) {
  return typeof id === 'string'
    && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
}

function queryQuickMessageFiles(quickMessageIds) {
  const filesByBlock = new Map();
  if (!quickMessageIds.length) return filesByBlock;
  const placeholders = quickMessageIds.map(() => '?').join(', ');
  for (const file of queryAll(
    'SELECT id, block_id AS blockId, position, stored_file AS storedFile, '
    + 'file_name AS fileName, mime_type AS mimeType, file_size AS fileSize '
    + `FROM quick_message_block_files WHERE quick_message_id IN (${placeholders}) `
    + 'ORDER BY quick_message_id, block_id, position',
    quickMessageIds,
  )) {
    const list = filesByBlock.get(file.blockId) || [];
    list.push({
      id: file.id,
      position: file.position,
      storedFile: file.storedFile,
      fileName: file.fileName,
      mimeType: file.mimeType,
      fileSize: file.fileSize,
    });
    filesByBlock.set(file.blockId, list);
  }
  return filesByBlock;
}

function legacyBlockFiles(block) {
  if (!block.storedFile) return [];
  return [{
    id: '',
    position: 0,
    storedFile: block.storedFile,
    fileName: block.fileName,
    mimeType: block.mimeType,
    fileSize: block.fileSize,
  }];
}

function publicBlockFiles(files) {
  return files.map((file) => ({
    id: file.id,
    fileName: file.fileName,
    mimeType: file.mimeType,
    fileSize: file.fileSize,
  }));
}

function listQuickMessages() {
  const messages = queryAll(
    'SELECT id, name, category, enabled, created_at AS createdAt, updated_at AS updatedAt '
    + 'FROM quick_messages ORDER BY category, name',
  );
  if (!messages.length) return [];
  const filesByBlock = queryQuickMessageFiles(messages.map((message) => message.id));
  const blocksByMessage = new Map();
  for (const block of queryAll(
    'SELECT id, quick_message_id AS quickMessageId, position, media_type AS mediaType, content, '
    + 'stored_file AS storedFile, file_name AS fileName, mime_type AS mimeType, file_size AS fileSize '
    + 'FROM quick_message_blocks WHERE position = 0 ORDER BY quick_message_id, position',
  )) {
    const files = filesByBlock.get(block.id) || legacyBlockFiles(block);
    const list = blocksByMessage.get(block.quickMessageId) || [];
    list.push({
      id: block.id,
      position: block.position,
      mediaType: block.mediaType,
      content: block.content,
      fileName: files[0]?.fileName || '',
      mimeType: files[0]?.mimeType || '',
      fileSize: files[0]?.fileSize || 0,
      files: publicBlockFiles(files),
    });
    blocksByMessage.set(block.quickMessageId, list);
  }
  return messages.map((message) => ({
    ...message,
    enabled: message.enabled !== 0,
    blocks: blocksByMessage.get(message.id) || [],
  }));
}

function getQuickMessageRow(id) {
  if (!isValidQuickMessageId(id)) throw new Error('Mensagem rápida inválida.');
  return queryOne('SELECT * FROM quick_messages WHERE id = ?', [id]);
}

function listQuickMessageBlocks(id) {
  const blocks = queryAll(
    'SELECT id, position, media_type AS mediaType, content, stored_file AS storedFile, '
    + 'file_name AS fileName, mime_type AS mimeType, file_size AS fileSize '
    + 'FROM quick_message_blocks WHERE quick_message_id = ? AND position = 0 ORDER BY position',
    [id],
  );
  if (!blocks.length) return [];
  const filesByBlock = queryQuickMessageFiles([id]);
  return blocks.map((block) => ({
    id: block.id,
    position: block.position,
    mediaType: block.mediaType,
    content: block.content,
    files: filesByBlock.get(block.id) || legacyBlockFiles(block),
  }));
}

function removeStoredQuickMessageFile(storedFile) {
  if (!storedFile) return;
  try {
    fsSync.rmSync(path.join(quickMessagesRoot, path.basename(storedFile)), { force: true });
  } catch (error) {
    console.error('Não foi possível remover o arquivo da mensagem rápida:', error);
  }
}

function saveQuickMessage(input) {
  const message = validateQuickMessage(input);
  const id = typeof input.id === 'string' && input.id ? input.id : randomUUID();
  if (!isValidQuickMessageId(id)) throw new Error('Mensagem rápida inválida.');
  const existing = getQuickMessageRow(id);
  if (input.id && !existing) throw new Error('Esta mensagem rápida não existe mais.');

  const existingBlocks = existing ? listQuickMessageBlocks(id) : [];
  const existingById = new Map(existingBlocks.map((block) => [block.id, block]));
  const timestamp = new Date().toISOString();
  const newFilePaths = [];
  const reusedFiles = new Set();
  const preparedBlocks = [];
  const usedBlockIds = new Set();
  const batch = `${id}-${Date.now()}`;

  try {
    fsSync.mkdirSync(quickMessagesRoot, { recursive: true });
    message.blocks.forEach((block, index) => {
      const blockId = existingById.has(block.id) && !usedBlockIds.has(block.id)
        ? block.id
        : randomUUID();
      usedBlockIds.add(blockId);
      const previousBlock = existingById.get(blockId);
      const previousFiles = new Map(
        (previousBlock?.mediaType === block.mediaType ? previousBlock.files : [])
          .map((file) => [file.id, file]),
      );
      const files = block.files.map((entry, fileIndex) => {
        if (entry.id) {
          const previousFile = previousFiles.get(entry.id);
          if (!previousFile) {
            throw new Error(
              `Bloco ${index + 1}: um dos arquivos não está mais disponível. Atualize a lista e tente novamente.`,
            );
          }
          reusedFiles.add(previousFile.storedFile);
          return {
            id: previousFile.id,
            position: fileIndex,
            storedFile: previousFile.storedFile,
            fileName: previousFile.fileName,
            mimeType: previousFile.mimeType,
            fileSize: previousFile.fileSize,
          };
        }
        const file = validateQuickMessageFile(block.mediaType, entry);
        const storedFile = `${batch}-${index}-${fileIndex}${file.extension}`;
        const storedPath = path.join(quickMessagesRoot, storedFile);
        fsSync.writeFileSync(storedPath, file.buffer, { mode: 0o600 });
        newFilePaths.push(storedPath);
        return {
          id: randomUUID(),
          position: fileIndex,
          storedFile,
          fileName: file.fileName,
          mimeType: file.mimeType,
          fileSize: file.size,
        };
      });
      const firstFile = files[0] || null;
      preparedBlocks.push({
        id: blockId,
        mediaType: block.mediaType,
        content: block.content,
        storedFile: firstFile?.storedFile || null,
        fileName: firstFile?.fileName || '',
        mimeType: firstFile?.mimeType || '',
        fileSize: firstFile?.fileSize || 0,
        files,
      });
    });
  } catch (error) {
    for (const filePath of newFilePaths) {
      try {
        fsSync.rmSync(filePath, { force: true });
      } catch {
        // Nada foi gravado no banco; os arquivos novos são descartáveis.
      }
    }
    throw error;
  }

  let transactionOpen = false;
  try {
    execute('BEGIN TRANSACTION');
    transactionOpen = true;
    if (existing) {
      execute(
        'UPDATE quick_messages SET name = ?, category = ?, updated_at = ? WHERE id = ?',
        [message.name, message.category, timestamp, id],
      );
    } else {
      execute(
        'INSERT INTO quick_messages (id, name, category, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
        [id, message.name, message.category, timestamp, timestamp],
      );
    }
    execute('DELETE FROM quick_message_block_files WHERE quick_message_id = ?', [id]);
    execute('DELETE FROM quick_message_blocks WHERE quick_message_id = ?', [id]);
    preparedBlocks.forEach((block, position) => {
      execute(
        'INSERT INTO quick_message_blocks '
        + '(id, quick_message_id, position, media_type, content, stored_file, file_name, '
        + 'mime_type, file_size, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        [
          block.id,
          id,
          position,
          block.mediaType,
          block.content,
          block.storedFile,
          block.fileName,
          block.mimeType,
          block.fileSize,
          timestamp,
          timestamp,
        ],
      );
      for (const file of block.files) {
        execute(
          'INSERT INTO quick_message_block_files '
          + '(id, quick_message_id, block_id, position, stored_file, file_name, mime_type, file_size) '
          + 'VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
          [
            file.id,
            id,
            block.id,
            file.position,
            file.storedFile,
            file.fileName,
            file.mimeType,
            file.fileSize,
          ],
        );
      }
    });
    execute('COMMIT');
    transactionOpen = false;
    saveDatabase();
  } catch (error) {
    if (transactionOpen) {
      try {
        execute('ROLLBACK');
      } catch {
        // A transação já pode ter sido encerrada pelo próprio SQLite.
      }
      for (const filePath of newFilePaths) {
        try {
          fsSync.rmSync(filePath, { force: true });
        } catch {
          // O banco não foi alterado; os arquivos novos são descartáveis.
        }
      }
    }
    throw error;
  }

  const previousStoredFiles = new Set();
  for (const block of existingBlocks) {
    for (const file of block.files) {
      if (file.storedFile) previousStoredFiles.add(file.storedFile);
    }
  }
  for (const storedFile of previousStoredFiles) {
    if (!reusedFiles.has(storedFile)) removeStoredQuickMessageFile(storedFile);
  }
  sendState();
  return { id };
}

function removeQuickMessage(id) {
  const existing = getQuickMessageRow(id);
  if (!existing) return { id };
  const blocks = listQuickMessageBlocks(id);
  execute('DELETE FROM quick_message_block_files WHERE quick_message_id = ?', [id]);
  execute('DELETE FROM quick_message_blocks WHERE quick_message_id = ?', [id]);
  execute('DELETE FROM quick_messages WHERE id = ?', [id]);
  saveDatabase();
  for (const block of blocks) {
    for (const file of block.files) removeStoredQuickMessageFile(file.storedFile);
  }
  sendState();
  return { id };
}

function getQuickMessageFilePreview(blockId, fileId) {
  if (!isValidQuickMessageId(blockId)) throw new Error('Bloco da mensagem rápida inválido.');
  const block = queryOne(
    'SELECT id, media_type AS mediaType, stored_file AS storedFile, mime_type AS mimeType '
    + 'FROM quick_message_blocks WHERE id = ?',
    [blockId],
  );
  if (!block) throw new Error('Este bloco da mensagem rápida não existe mais.');
  if (block.mediaType !== 'image') throw new Error('Este bloco não contém imagens.');

  let storedFile = block.storedFile;
  let mimeType = block.mimeType;
  if (typeof fileId === 'string' && fileId) {
    if (!isValidQuickMessageId(fileId)) throw new Error('Arquivo da mensagem rápida inválido.');
    const file = queryOne(
      'SELECT stored_file AS storedFile, mime_type AS mimeType '
      + 'FROM quick_message_block_files WHERE id = ? AND block_id = ?',
      [fileId, blockId],
    );
    if (!file) throw new Error('Este arquivo da mensagem rápida não existe mais.');
    storedFile = file.storedFile;
    mimeType = file.mimeType;
  } else {
    const file = queryOne(
      'SELECT stored_file AS storedFile, mime_type AS mimeType '
      + 'FROM quick_message_block_files WHERE block_id = ? ORDER BY position LIMIT 1',
      [blockId],
    );
    if (file) {
      storedFile = file.storedFile;
      mimeType = file.mimeType;
    }
  }
  if (!storedFile) throw new Error('Este arquivo da mensagem rápida não está disponível.');

  const contents = fsSync.readFileSync(path.join(quickMessagesRoot, path.basename(storedFile)));
  if (contents.length > MAX_QUICK_MESSAGE_FILE_BYTES) {
    throw new Error('Este arquivo excede o limite permitido.');
  }
  const image = nativeImage.createFromBuffer(contents);
  if (!image.isEmpty()) {
    const { width, height } = image.getSize();
    const maxDimension = 320;
    if (width > maxDimension || height > maxDimension) {
      return width >= height
        ? image.resize({ width: maxDimension }).toDataURL()
        : image.resize({ height: maxDimension }).toDataURL();
    }
    return image.toDataURL();
  }
  if (!String(mimeType || '').startsWith('image/')) {
    throw new Error('Este arquivo não pode ser exibido como imagem.');
  }
  return `data:${mimeType};base64,${contents.toString('base64')}`;
}

function getQuickMessagePayload(id) {
  const row = getQuickMessageRow(id);
  if (!row) throw new Error('Esta mensagem rápida não existe mais.');
  const sourceBlocks = listQuickMessageBlocks(id);
  if (!sourceBlocks.length) throw new Error('Esta mensagem rápida não tem conteúdo para inserir.');
  const blocks = sourceBlocks.map((block) => {
    const files = block.files.map((file) => {
      if (!file.storedFile) {
        throw new Error('Um dos arquivos desta mensagem rápida não está disponível.');
      }
      const filePath = path.join(quickMessagesRoot, path.basename(file.storedFile));
      const contents = fsSync.readFileSync(filePath);
      if (contents.length > MAX_QUICK_MESSAGE_FILE_BYTES) {
        throw new Error('Um dos arquivos desta mensagem rápida excede o limite permitido.');
      }
      return {
        fileName: file.fileName,
        mimeType: file.mimeType,
        fileSize: file.fileSize,
        fileBase64: contents.toString('base64'),
      };
    });
    return {
      id: block.id,
      mediaType: block.mediaType,
      content: block.content,
      files,
    };
  });
  return { id: row.id, blocks };
}

function exportQuickMessages() {
  if (!mainWindow) throw new Error('A janela principal não está disponível.');
  // listQuickMessages() expõe apenas metadados públicos; os blocos abaixo
  // mantêm storedFile, necessário para localizar a mídia em disco.
  const messages = listQuickMessages().map((message) => {
    const blocks = listQuickMessageBlocks(message.id);
    return blocks.length ? { ...message, blocks } : message;
  });
  const warnings = [];
  const backup = buildQuickMessageZipBackup(messages, {
    readFile: (storedFile) => {
      try {
        return fsSync.readFileSync(path.join(quickMessagesRoot, path.basename(storedFile)));
      } catch (error) {
        console.error('Não foi possível ler o arquivo da mensagem rápida para exportação:', error);
        return null;
      }
    },
    onMessageError: (warning) => warnings.push(warning),
  });
  const destination = dialog.showSaveDialogSync(mainWindow, {
    title: 'Exportar mensagens rápidas',
    defaultPath: path.join(app.getPath('documents'), 'mensagens-rapidas.zip'),
    filters: [{ name: 'Pacote de mensagens rápidas', extensions: ['zip'] }],
  });
  if (!destination) return { canceled: true };

  const zip = new AdmZip();
  zip.addFile(QUICK_MESSAGE_MANIFEST_NAME, Buffer.from(JSON.stringify(backup.manifest, null, 2), 'utf8'));
  for (const file of backup.files) zip.addFile(file.path, file.buffer);
  fsSync.writeFileSync(destination, zip.toBuffer(), { mode: 0o600 });
  return {
    canceled: false,
    filePath: destination,
    count: backup.manifest.messages.length,
    fileCount: backup.files.length,
    skipped: warnings.length,
    warnings,
  };
}

function importQuickMessages() {
  if (!mainWindow) throw new Error('A janela principal não está disponível.');
  const selection = dialog.showOpenDialogSync(mainWindow, {
    title: 'Importar mensagens rápidas',
    properties: ['openFile'],
    filters: [{ name: 'Pacote de mensagens rápidas', extensions: ['zip', 'json'] }],
  });
  if (!selection || !selection.length) return { canceled: true };
  const source = selection[0];

  let payload;
  let readEntry = null;
  try {
    if (path.extname(source).toLowerCase() === '.zip') {
      const zip = new AdmZip(source);
      const manifestEntry = zip.getEntry(QUICK_MESSAGE_MANIFEST_NAME);
      if (!manifestEntry) throw new Error('O pacote não contém o arquivo de mensagens rápidas.');
      payload = JSON.parse(manifestEntry.getData().toString('utf8'));
      readEntry = (entryPath) => zip.getEntry(entryPath)?.getData() || null;
    } else {
      // Compatibilidade com Exportação em JSON das versões anteriores.
      payload = JSON.parse(fsSync.readFileSync(source, 'utf8'));
    }
  } catch (error) {
    throw new Error(`Não foi possível ler o arquivo selecionado: ${error.message}`);
  }

  const messages = parseQuickMessageZipBackup(payload, readEntry);
  const errors = [];
  let imported = 0;
  for (const message of messages) {
    try {
      saveQuickMessage(message);
      imported += 1;
    } catch (error) {
      errors.push(`"${message.name}": ${error.message}`);
    }
  }
  return { canceled: false, imported, total: messages.length, errors };
}

function assertMainWindowSender(event) {
  if (!mainWindow || event.sender !== mainWindow.webContents || event.senderFrame !== mainWindow.webContents.mainFrame) {
    throw new Error('Esta operação só pode ser solicitada pela janela principal.');
  }
}

function getActiveChatAccountId() {
  if (!activeAccountId) {
    throw new Error('Abra uma sessão do WhatsApp para acessar as conversas do chat IA.');
  }
  return activeAccountId;
}

async function getCurrentConversationContactName() {
  const guest = accountWebContents;
  if (!guest || guest.isDestroyed() || !activeAccountId) return '';

  try {
    const pageUrl = new URL(guest.getURL());
    if (pageUrl.origin !== 'https://web.whatsapp.com') return '';
  } catch {
    return '';
  }

  try {
    const contactName = await guest.executeJavaScript(`(() => {
      const conversation = document.querySelector('#main');
      if (!conversation) return '';
      const titleNode = conversation.querySelector('header span[dir="auto"]')
        || conversation.querySelector('header [dir="auto"]');
      const title = titleNode?.getAttribute('title') || titleNode?.innerText || '';
      return title.trim();
    })()`);
    return typeof contactName === 'string' ? contactName.slice(0, 255).trim() : '';
  } catch {
    return '';
  }
}

async function listAIConversations() {
  const accountId = getActiveChatAccountId();
  const contactName = await getCurrentConversationContactName();
  if (!contactName) {
    return queryAll(
      'SELECT id, title, contact_name AS contactName, created_at AS createdAt, updated_at AS updatedAt '
      + 'FROM ai_conversations WHERE account_id = ? AND (contact_name IS NULL OR contact_name = "") ORDER BY updated_at DESC',
      [accountId],
    );
  }
  return queryAll(
    'SELECT id, title, contact_name AS contactName, created_at AS createdAt, updated_at AS updatedAt '
    + 'FROM ai_conversations WHERE account_id = ? AND (contact_name = ? OR contact_name = "" OR contact_name IS NULL) ORDER BY updated_at DESC',
    [accountId, contactName],
  );
}

function getAIConversation(id) {
  const accountId = getActiveChatAccountId();
  if (typeof id !== 'string') throw new Error('Conversa inválida.');
  const conversation = queryOne(
    'SELECT id, title, contact_name AS contactName, messages_json, selected_agent_id AS agentId, created_at AS createdAt, updated_at AS updatedAt '
    + 'FROM ai_conversations WHERE id = ? AND account_id = ?',
    [id, accountId],
  );
  if (!conversation) throw new Error('Esta conversa não existe mais.');
  return {
    id: conversation.id,
    title: conversation.title,
    contactName: conversation.contactName || '',
    agentId: conversation.agentId || '',
    createdAt: conversation.createdAt,
    updatedAt: conversation.updatedAt,
    messages: validateConversationMessages(JSON.parse(conversation.messages_json)),
  };
}

async function createAIConversation() {
  const accountId = getActiveChatAccountId();
  const contactName = await getCurrentConversationContactName();
  const id = randomUUID();
  const timestamp = new Date().toISOString();
  execute(
    'INSERT INTO ai_conversations (id, account_id, title, contact_name, messages_json, created_at, updated_at) '
    + 'VALUES (?, ?, ?, ?, ?, ?, ?)',
    [id, accountId, 'Nova conversa', contactName, '[]', timestamp, timestamp],
  );
  saveDatabase();
  return getAIConversation(id);
}

async function saveAIConversation(input) {
  const accountId = getActiveChatAccountId();
  if (!input || typeof input.id !== 'string') throw new Error('Conversa inválida.');
  const messages = validateConversationMessages(input.messages);
  const agentId = typeof input.agentId === 'string' && input.agentId ? input.agentId : null;
  if (agentId && !queryOne('SELECT id FROM ai_agents WHERE id = ?', [agentId])) {
    throw new Error('O agente selecionado não existe mais.');
  }
  const conversation = queryOne(
    'SELECT id, title, contact_name AS contactName FROM ai_conversations WHERE id = ? AND account_id = ?',
    [input.id, accountId],
  );
  if (!conversation) throw new Error('Esta conversa não existe mais.');
  const contactName = await getCurrentConversationContactName();
  const title = getConversationTitle(messages);
  execute(
    'UPDATE ai_conversations SET title = ?, contact_name = ?, messages_json = ?, selected_agent_id = ?, updated_at = ? '
    + 'WHERE id = ? AND account_id = ?',
    [
      conversation.title === 'Nova conversa' ? title : conversation.title,
      conversation.contactName || contactName || '',
      JSON.stringify(messages),
      agentId,
      new Date().toISOString(),
      input.id,
      accountId,
    ],
  );
  saveDatabase();
  return listAIConversations();
}

async function requestOpenConversationContext() {
  const guest = accountWebContents;
  if (!guest || guest.isDestroyed() || !activeAccountId) {
    throw new Error('Abra uma sessão do WhatsApp para usar o chat IA.');
  }
  let pageUrl;
  try {
    pageUrl = new URL(guest.getURL());
  } catch {
    throw new Error('A página do WhatsApp ainda está carregando. Tente novamente.');
  }
  if (pageUrl.origin !== 'https://web.whatsapp.com') {
    throw new Error('A página do WhatsApp ainda está carregando. Tente novamente.');
  }

  const contextPromise = guest.executeJavaScript(`(() => {
    const conversation = document.querySelector('#main');
    if (!conversation) return null;

    const titleNode = conversation.querySelector('header span[dir="auto"]')
      || conversation.querySelector('header [dir="auto"]');
    const title = titleNode?.getAttribute('title') || titleNode?.innerText || '';
    const messages = [...conversation.querySelectorAll('[data-pre-plain-text]')]
      .map((node) => {
        const text = node.querySelector('[data-testid="selectable-text"], .selectable-text, .copyable-text')?.innerText
          || node.innerText
          || '';
        const messageContainer = node.closest('.message-out, .message-in');
        return {
          metadata: node.getAttribute('data-pre-plain-text') || '',
          text: text.trim(),
          isOutgoing: Boolean(messageContainer?.classList.contains('message-out')),
        };
      })
      .filter((message) => message.text)
      .slice(-60);
    return messages.length ? { title, messages } : null;
  })()`);
  let timeout;
  const timeoutPromise = new Promise((_, reject) => {
    timeout = setTimeout(
      () => reject(new Error('A página do WhatsApp demorou demais para responder. Tente novamente.')),
      10000,
    );
  });
  let context;
  try {
    context = await Promise.race([contextPromise, timeoutPromise]);
  } finally {
    clearTimeout(timeout);
  }
  if (accountWebContents !== guest || activeAccountId === undefined) {
    throw new Error('A sessão do WhatsApp foi encerrada. Abra-a novamente para usar o chat.');
  }
  if (!context || !Array.isArray(context.messages)) return '';
  const account = queryOne('SELECT name FROM accounts WHERE id = ?', [activeAccountId]);
  return formatConversationContext({
    accountName: account?.name || '',
    contactName: context.title,
    messages: context.messages,
  }).slice(0, 18000);
}

async function handleAIChat(requestId, messages, conversationContext = '', agentId = '') {
  const controller = new AbortController();
  aiChatControllers.set(requestId, controller);
  try {
    const providerRow = queryOne("SELECT * FROM ai_providers WHERE is_default = 1 AND selected_model != ''");
    if (!providerRow) throw new Error('Configure um provedor de IA em Configurações antes de conversar.');
    if (typeof conversationContext !== 'string' || conversationContext.length > 18000) {
      throw new Error('O contexto da conversa é inválido ou excede o limite permitido.');
    }
    if (typeof agentId !== 'string') throw new Error('O agente selecionado é inválido.');
    const agent = agentId
      ? queryOne('SELECT id, name, instructions FROM ai_agents WHERE id = ?', [agentId])
      : undefined;
    if (agentId && !agent) throw new Error('O agente selecionado não existe mais.');
    const provider = {
      baseUrl: providerRow.base_url,
      selectedModel: providerRow.selected_model,
    };
    const apiKey = await decryptProviderApiKey(providerRow);
    return requestChatCompletion({
      provider,
      apiKey,
      messages: validateChatMessages(messages),
      conversationContext,
      agent,
      signal: controller.signal,
    });
  } finally {
    aiChatControllers.delete(requestId);
  }
}

async function decryptProviderApiKey(providerRow) {
  if (!await safeStorage.isAsyncEncryptionAvailable()) {
    throw new Error('O armazenamento seguro do Windows não está disponível.');
  }
  const encrypted = Buffer.from(providerRow.encrypted_api_key, 'base64');
  let decrypted = await safeStorage.decryptStringAsync(encrypted);
  if (decrypted.shouldReEncrypt) {
    decrypted = await safeStorage.decryptStringAsync(encrypted);
    const reEncrypted = await safeStorage.encryptStringAsync(decrypted.result);
    execute('UPDATE ai_providers SET encrypted_api_key = ? WHERE id = ?', [
      reEncrypted.toString('base64'),
      providerRow.id,
    ]);
    saveDatabase();
  }
  return decrypted.result;
}

// Lê as últimas mensagens da conversa aberta e pede à IA os dados do pedido.
// O contexto vem do processo principal (não do renderer), então a tela não pode
// inventar mensagens nem acessar conversas de outros contatos.
async function handleExtractOrderFromConversation(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new Error('Dados do pedido inválidos.');
  }
  const providerRow = queryOne("SELECT * FROM ai_providers WHERE is_default = 1 AND selected_model != ''");
  if (!providerRow) throw new Error('Configure um provedor de IA em Configurações antes de usar este recurso.');
  const conversationContext = await requestOpenConversationContext();
  if (!conversationContext) {
    throw new Error('Nenhuma mensagem encontrada na conversa aberta. Abra a conversa do cliente e tente novamente.');
  }
  const apiKey = await decryptProviderApiKey(providerRow);
  const draft = payload.draft && typeof payload.draft === 'object' && !Array.isArray(payload.draft)
    ? payload.draft
    : {};
  return extractOrderData({
    provider: {
      baseUrl: providerRow.base_url,
      selectedModel: providerRow.selected_model,
    },
    apiKey,
    conversationContext,
    currentDraft: {
      fulfillment: draft.fulfillment,
      delivery: draft.delivery,
      cardMessageEnabled: draft.cardMessageEnabled,
      cardMessage: draft.cardMessage,
      notes: draft.notes,
      customer: draft.customer,
    },
  });
}

function assertActiveGuestSender(event) {
  const guest = accountWebContents;
  if (!guest || guest.isDestroyed() || event.sender !== guest || !activeAccountId) {
    throw new Error('Abra uma sessão do WhatsApp para usar este recurso.');
  }
  if (event.senderFrame && event.senderFrame !== guest.mainFrame) {
    throw new Error('Esta operação só pode ser solicitada pela janela do WhatsApp.');
  }
}

function getMessageConversationKey(messageId) {
  const firstSeparator = messageId.indexOf('_');
  const lastSeparator = messageId.lastIndexOf('_');
  if (firstSeparator < 0 || lastSeparator <= firstSeparator) return '';
  return `jid:${messageId.slice(firstSeparator + 1, lastSeparator).slice(0, 500)}`;
}

function assertAudioMessageId(messageId) {
  if (
    typeof messageId !== 'string'
    || messageId.length > 300
    || !/^[A-Za-z0-9_@.:+-]+$/.test(messageId)
    || !messageId.includes('_')
  ) {
    throw new Error('A mensagem de áudio é inválida.');
  }
  return messageId;
}

function getCachedTranscription(messageId) {
  assertAudioMessageId(messageId);
  const accountId = activeAccountId;
  if (!accountId) throw new Error('Abra uma sessão do WhatsApp para usar a transcrição.');
  const cached = queryOne(
    'SELECT transcript FROM transcriptions WHERE account_id = ? AND message_id = ?',
    [accountId, messageId],
  );
  return { transcript: cached?.transcript || '' };
}

async function handleTranscriptionRequest(input) {
  const accountId = activeAccountId;
  if (!accountId) throw new Error('Abra uma sessão do WhatsApp para usar a transcrição.');
  if (!input || typeof input !== 'object') throw new Error('Pedido de transcrição inválido.');
  const messageId = assertAudioMessageId(input.messageId);
  const cached = queryOne(
    'SELECT transcript FROM transcriptions WHERE account_id = ? AND message_id = ?',
    [accountId, messageId],
  );
  if (cached?.transcript) return { transcript: cached.transcript, cached: true };

  const requestKey = `${accountId}\n${messageId}`;
  if (transcriptionRequests.has(requestKey)) return transcriptionRequests.get(requestKey);

  const request = (async () => {
    const audio = decodeAudioInput({
      dataBase64: input.audioBase64,
      mimeType: input.mimeType,
      fileName: input.fileName,
    });
    const providerRow = queryOne(
      "SELECT * FROM ai_providers WHERE is_transcription_default = 1 AND transcription_model != ''",
    );
    if (!providerRow) {
      throw new Error('Configure um provedor de transcrição em Configurações.');
    }
    const apiKey = await decryptProviderApiKey(providerRow);
    const language = typeof input.language === 'string' && /^[a-z]{2,3}(?:-[a-z]{2,4})?$/i.test(input.language)
      ? input.language
      : '';
    const transcript = await requestTranscription({
      provider: { baseUrl: providerRow.base_url, model: providerRow.transcription_model },
      apiKey,
      audio,
      language,
    });
    if (activeAccountId !== accountId) {
      throw new Error('A sessão do WhatsApp foi encerrada antes de concluir a transcrição.');
    }
    const conversationTitle = typeof input.conversationTitle === 'string'
      ? input.conversationTitle.normalize('NFKC').trim().slice(0, 255)
      : '';
    const conversationKey = getMessageConversationKey(messageId)
      || (conversationTitle
        ? `title:${conversationTitle.toLocaleLowerCase().replace(/\s+/g, ' ')}`.slice(0, 512)
        : '');
    const timestamp = new Date().toISOString();
    execute(
      'INSERT INTO transcriptions '
      + '(id, account_id, message_id, conversation_key, audio_sha256, transcript, language, '
      + 'provider_model, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) '
      + 'ON CONFLICT(account_id, message_id) DO UPDATE SET conversation_key = excluded.conversation_key, '
      + 'audio_sha256 = excluded.audio_sha256, transcript = excluded.transcript, '
      + 'language = excluded.language, provider_model = excluded.provider_model, updated_at = excluded.updated_at',
      [
        randomUUID(),
        accountId,
        messageId,
        conversationKey,
        createHash('sha256').update(audio.buffer).digest('hex'),
        transcript,
        language,
        providerRow.transcription_model,
        timestamp,
        timestamp,
      ],
    );
    saveDatabase();
    return { transcript, cached: false };
  })();

  transcriptionRequests.set(requestKey, request);
  try {
    return await request;
  } finally {
    transcriptionRequests.delete(requestKey);
  }
}

function rejectPendingDispatches(message) {
  for (const pending of [
    ...pendingQuickMessageDispatches.values(),
    ...pendingMediaDispatches.values(),
    ...pendingMediaStatusRequests.values(),
  ]) {
    clearTimeout(pending.timeout);
    pending.reject(new Error(message));
  }
  pendingQuickMessageDispatches.clear();
  pendingMediaDispatches.clear();
  pendingMediaStatusRequests.clear();
}

function sendQuickMessageToActiveAccount(templateId) {
  const quickMessage = getQuickMessageRow(templateId);
  if (!quickMessage) throw new Error('Esta mensagem rápida não existe mais.');
  const guest = accountWebContents;
  if (!guest || guest.isDestroyed() || !activeAccountId) {
    throw new Error('Abra uma sessão do WhatsApp para inserir a mensagem rápida.');
  }

  const token = randomUUID();
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      pendingQuickMessageDispatches.delete(token);
      reject(new Error('O WhatsApp demorou demais para inserir a mensagem rápida.'));
    }, 60000);
    pendingQuickMessageDispatches.set(token, { resolve, reject, timeout, templateId });
    try {
      guest.send('quick-message:dispatch', { token, templateId });
    } catch (error) {
      clearTimeout(timeout);
      pendingQuickMessageDispatches.delete(token);
      reject(error);
    }
  });
}

// Entrega arquivos diretamente ao compositor do WhatsApp, sem passar por uma
// mensagem rápida cadastrada. É o mesmo fluxo usado pelos blocos de imagem das
// mensagens rápidas (o guest apenas anexa; o envio continua manual).
function sendMediaToActiveAccount(media) {
  const guest = accountWebContents;
  if (!guest || guest.isDestroyed() || !activeAccountId) {
    throw new Error('Abra uma sessão do WhatsApp para inserir a imagem na mensagem.');
  }

  const token = randomUUID();
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      pendingMediaDispatches.delete(token);
      reject(new Error('O WhatsApp demorou demais para inserir a imagem.'));
    }, 60000);
    pendingMediaDispatches.set(token, { resolve, reject, timeout });
    try {
      guest.send('media:dispatch', { token, media });
    } catch (error) {
      clearTimeout(timeout);
      pendingMediaDispatches.delete(token);
      reject(error);
    }
  });
}

function getMediaComposerStatus(method = 'auto') {
  const guest = accountWebContents;
  if (!guest || guest.isDestroyed() || !activeAccountId) {
    throw new Error('Abra uma sessão do WhatsApp para consultar os anexos.');
  }

  const token = randomUUID();
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      pendingMediaStatusRequests.delete(token);
      reject(new Error('O WhatsApp não respondeu à leitura dos anexos.'));
    }, 2500);
    pendingMediaStatusRequests.set(token, { resolve, reject, timeout });
    try {
      guest.send('media:status-request', { token, method });
    } catch (error) {
      clearTimeout(timeout);
      pendingMediaStatusRequests.delete(token);
      reject(error);
    }
  });
}

function enableF12DevTools(window) {
  window.webContents.on('before-input-event', (event, input) => {
    if (input.type === 'keyDown') recordSessionActivity();
    if (input.type === 'keyDown' && input.key === 'F12') {
      event.preventDefault();
      window.webContents.toggleDevTools();
    }
  });
  window.webContents.on('before-mouse-event', recordSessionActivity);
}

function attachContextMenu(webContents, window) {
  webContents.on('context-menu', (_event, params) => {
    const template = buildContextMenuTemplate(params, {
      undo: () => webContents.undo(),
      redo: () => webContents.redo(),
      cut: () => webContents.cut(),
      copy: () => webContents.copy(),
      paste: () => webContents.paste(),
      delete: () => webContents.delete(),
      selectAll: () => webContents.selectAll(),
      copyImage: () => webContents.copyImageAt(params.x, params.y),
      copyLink: () => {
        // clipboard.writeText é assíncrono no Electron 45.
        void clipboard.writeText(params.linkURL).catch(() => {});
      },
      openLink: () => {
        openExternalUrl(params.linkURL, (url) => shell.openExternal(url));
      },
      inspectElement: () => webContents.inspectElement(params.x, params.y),
      reload: () => webContents.reload(),
    });
    if (!template.length) return;
    if (!window || window.isDestroyed()) return;
    Menu.buildFromTemplate(template).popup({ window });
  });
}

function createMainWindow() {
  mainWindow = new BrowserWindow({
    width: 1200,
    height: 680,
    minWidth: 900,
    minHeight: 560,
    title: 'WhatsApp Desktop',
    icon: path.join(__dirname, 'assets', 'app-icon.png'),
    backgroundColor: '#f5f7f6',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webviewTag: true,
    },
  });

  enableF12DevTools(mainWindow);
  attachContextMenu(mainWindow.webContents, mainWindow);
  // Se o renderer da janela principal morrer, a interface some inteira. Logar
  // aqui diferencia crash do processo de um erro de JavaScript no renderer.
  mainWindow.webContents.on('render-process-gone', (_event, details) => {
    writeDiagnosticLog('main-render-process-gone', details || {});
  });
  mainWindow.webContents.on('crashed', () => {
    writeDiagnosticLog('main-renderer-crashed', 'renderer da janela principal travou');
  });
  mainWindow.loadFile(path.join(__dirname, 'index.html'));
  const openExternal = (url) => shell.openExternal(url);
  mainWindow.webContents.setWindowOpenHandler(createWindowOpenHandler(openExternal));
  mainWindow.webContents.on('will-navigate', createNavigationHandler({
    isInternalUrl: (url) => url.startsWith('file://'),
    openExternal,
  }));
  mainWindow.webContents.on('will-attach-webview', (event, webPreferences, params) => {
    if (
      !authorizedAccountId
      || params.src !== 'https://web.whatsapp.com/'
      || webPreferences.partition !== `persist:wa-${authorizedAccountId}`
    ) {
      // Sem esse log, uma webview bloqueada aqui aparece como tela preta e
      // nenhum evento de load dispara no renderer, dificultando o diagnóstico.
      writeDiagnosticLog('webview-attach-blocked', {
        autorizada: Boolean(authorizedAccountId),
        src: params.src,
        partiçãoRecebida: webPreferences.partition,
        partiçãoEsperada: authorizedAccountId ? `persist:wa-${authorizedAccountId}` : null,
      });
      event.preventDefault();
      return;
    }
    writeDiagnosticLog('webview-attach-allowed', { accountId: authorizedAccountId });

    webPreferences.contextIsolation = true;
    webPreferences.nodeIntegration = false;
    webPreferences.sandbox = true;
    webPreferences.webSecurity = true;
    webPreferences.preload = path.join(__dirname, 'whatsapp-preload.js');
  });
  mainWindow.webContents.on('did-attach-webview', (_event, guest) => {
    const accountId = authorizedAccountId;
    if (!accountId || accountWebContents) {
      guest.destroy();
      return;
    }

    authorizedAccountId = undefined;
    accountWebContents = guest;
    guest.on('before-input-event', (event, input) => {
      if (input.type === 'keyDown') recordSessionActivity();
      if (input.type === 'keyDown' && input.key === 'F12') {
        event.preventDefault();
        guest.toggleDevTools();
      }
    });
    guest.on('before-mouse-event', recordSessionActivity);
    attachContextMenu(guest, mainWindow);
    guest.setUserAgent(getWhatsAppUserAgent(guest.getUserAgent()));
    guest.setWindowOpenHandler(createWindowOpenHandler(openExternal));
    const allowWhatsAppNavigation = createNavigationHandler({
      isInternalUrl: (url) => isSameSiteUrl(url, ['web.whatsapp.com']),
      openExternal,
    });
    const blockWhatsAppRedirect = createNavigationHandler({
      isInternalUrl: (url) => isSameSiteUrl(url, ['web.whatsapp.com']),
    });
    guest.on('will-navigate', allowWhatsAppNavigation);
    guest.on('will-redirect', blockWhatsAppRedirect);
    guest.once('destroyed', () => {
      if (accountWebContents === guest) {
        cancelSessionInactivityTimer();
        accountWebContents = undefined;
        activeAccountId = undefined;
        rejectPendingDispatches('A sessão do WhatsApp foi encerrada antes do envio.');
      }
    });
    // O renderer do WhatsApp pode morrer (crash, kill ou queda de GPU). Sem este
    // tratamento a <webview> fica preta e o app continua achando que a sessão
    // está aberta. Aqui encerramos a sessão e pedimos ao renderer voltar ao menu.
    guest.on('render-process-gone', (_event, details) => {
      const reason = details?.reason || 'desconhecido';
      writeDiagnosticLog('guest-render-process-gone', details || { reason });
      if (guest.isDestroyed() || accountWebContents !== guest) return;
      const accountId = activeAccountId;
      closeActiveAccount();
      sendState();
      if (accountId && mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('app:session-crashed', { accountId, reason });
      }
    });
  });
  mainWindow.webContents.on('did-finish-load', sendState);
  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

function openAccount(id, pin) {
  const account = queryOne('SELECT id, name, pin_salt, pin_hash FROM accounts WHERE id = ?', [id]);
  if (!account) throw new Error('Esta conta não existe mais.');
  if (!account.pin_hash) throw new Error('Defina um PIN para esta conta antes de acessá-la.');
  if (!isValidPin(pin) || !matchesPin(pin, account.pin_salt, Buffer.from(account.pin_hash, 'hex'))) {
    throw new Error('PIN incorreto para esta conta.');
  }

  // Se o estado indica uma sessão aberta, mas não há webview ativo, limpe o órfão
  // (ex.: tela preta ou falha de carregamento anterior) para permitir novo acesso.
  if (activeAccountId && (!accountWebContents || accountWebContents.isDestroyed())) {
    cancelSessionInactivityTimer();
    activeAccountId = undefined;
    authorizedAccountId = undefined;
    accountWebContents = undefined;
  }

  if (activeAccountId) throw new Error('Feche a sessão aberta antes de acessar outra conta.');
  activeAccountId = id;
  authorizedAccountId = id;
  resetSessionInactivityTimer();
  return { id, lockDeadline: sessionLockDeadline };
}

function closeActiveAccount() {
  const guest = accountWebContents;
  cancelSessionInactivityTimer();
  activeAccountId = undefined;
  authorizedAccountId = undefined;
  accountWebContents = undefined;
  if (guest && !guest.isDestroyed()) guest.destroy();
}

async function removeAccount(id) {
  const account = queryOne('SELECT id FROM accounts WHERE id = ?', [id]);
  if (!account) return;

  if (activeAccountId === id) closeActiveAccount();

  const accountSession = session.fromPartition(`persist:wa-${id}`);
  const storagePath = accountSession.getStoragePath();
  await accountSession.clearStorageData();
  await accountSession.clearCache();
  await accountSession.flushStorageData();

  if (storagePath) await fs.rm(storagePath, { recursive: true, force: true });
  for (const tableName of [
    'transcriptions',
    'transcription_message_links',
    'transcription_uploads',
    'conversation_notes',
  ]) {
    if (queryOne("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?", [tableName])) {
      execute(`DELETE FROM ${tableName} WHERE account_id = ?`, [id]);
    }
  }
  execute('DELETE FROM general_notes WHERE account_id = ?', [id]);
  execute('DELETE FROM general_note_items WHERE account_id = ?', [id]);
  execute('DELETE FROM ai_conversations WHERE account_id = ?', [id]);
  execute('DELETE FROM accounts WHERE id = ?', [id]);
  saveDatabase();
  sendState();
}

async function lockApp() {
  closeActiveAccount();
  sendState();
}

function lockActiveSession() {
  const accountId = activeAccountId;
  if (!accountId) return;

  closeActiveAccount();
  sendState();
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('app:locked', { accountId });
  }
}

ipcMain.handle('app:get-state', () => ({
  accounts: getAccounts(),
  sessionTimeoutMinutes: getSessionTimeoutMinutes(),
  lockOnAway: getGeneralFlag('lock_on_away'),
  warnBeforeExpiry: getGeneralFlag('warn_before_expiry'),
  colorTheme: getColorTheme(),
  customColors: listCustomColors(),
  aiProviders: getAIProviders(),
  aiAgents: listAIAgents(),
  aiPrompts: listAIPrompts(),
  quickMessages: listQuickMessages(),
}));
ipcMain.handle('app:get-resource-usage', getAppResourceUsage);

let appUpdateStatus = { status: 'idle', version: null, message: null, percent: 0, availableVersion: null };

function sendUpdateStatus(patch) {
  appUpdateStatus = { ...appUpdateStatus, ...patch };
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('app:update-status', appUpdateStatus);
  }
}

function setupAutoUpdater() {
  // Em desenvolvimento o auto-update não é confiável; só ativa no app empacotado.
  if (!app.isPackaged) {
    sendUpdateStatus({ status: 'dev', message: 'Atualizações automáticas só funcionam na versão instalada.' });
    return;
  }

  // Repo GitHub privado: o cliente precisa de token com permissão de leitura (Contents: Read).
  // Configure WHATSAPP_DESKTOP_UPDATE_TOKEN (ou GH_TOKEN) no ambiente da máquina do usuário.
  const token = process.env.WHATSAPP_DESKTOP_UPDATE_TOKEN || process.env.GH_TOKEN || '';
  if (token) {
    autoUpdater.requestHeaders = { ...(autoUpdater.requestHeaders || {}), authorization: `token ${token}` };
  }

  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.allowPrerelease = false;

  autoUpdater.on('checking-for-update', () => sendUpdateStatus({ status: 'checking', message: null }));
  autoUpdater.on('update-available', (info) => sendUpdateStatus({
    status: 'available',
    availableVersion: info?.version || null,
    percent: 0,
    message: `Nova versão ${info?.version || ''} disponível. Baixando...`,
  }));
  autoUpdater.on('update-not-available', (info) => sendUpdateStatus({
    status: 'up-to-date',
    availableVersion: null,
    version: info?.version || app.getVersion(),
    percent: 0,
    message: null,
  }));
  autoUpdater.on('download-progress', (progress) => sendUpdateStatus({
    status: 'downloading',
    percent: Math.round(progress?.percent || 0),
    message: `Baixando atualização (${Math.round(progress?.percent || 0)}%)...`,
  }));
  autoUpdater.on('update-downloaded', (info) => sendUpdateStatus({
    status: 'downloaded',
    availableVersion: info?.version || null,
    percent: 100,
    message: `Versão ${info?.version || ''} pronta para instalar.`,
  }));
  autoUpdater.on('error', (err) => {
    const message = err?.message || String(err);
    writeDiagnosticLog('auto-updater', { message });
    sendUpdateStatus({ status: 'error', message });
  });

  const check = async () => {
    try {
      await autoUpdater.checkForUpdates();
    } catch (err) {
      const message = err?.message || String(err);
      writeDiagnosticLog('auto-updater-check', { message });
      sendUpdateStatus({ status: 'error', message });
    }
  };

  // Primeira verificação após abrir; depois a cada 4 horas.
  setTimeout(check, 5000);
  setInterval(check, 4 * 60 * 60 * 1000);
}

ipcMain.handle('app:update-get-status', () => ({ ...appUpdateStatus, currentVersion: app.getVersion() }));
ipcMain.handle('app:update-check', async () => {
  if (!app.isPackaged) return { ...appUpdateStatus, currentVersion: app.getVersion() };
  try {
    await autoUpdater.checkForUpdates();
  } catch (err) {
    sendUpdateStatus({ status: 'error', message: err?.message || String(err) });
  }
  return { ...appUpdateStatus, currentVersion: app.getVersion() };
});
ipcMain.handle('app:update-install', () => {
  if (!app.isPackaged) return false;
  autoUpdater.quitAndInstall();
  return true;
});

ipcMain.on('app:renderer-error', (_event, payload) => {
  writeDiagnosticLog('renderer', payload);
});

function createPinCredentials(pin, confirmation) {
  if (!isValidPin(pin)) throw new Error('O PIN deve conter de 4 a 12 números.');
  if (pin !== confirmation) throw new Error('Os PINs não coincidem.');
  const salt = randomUUID();
  const hash = derivePinHash(pin, salt).toString('hex');
  return { salt, hash };
}

function setAccountPin(id, pin, confirmation) {
  const account = queryOne('SELECT id FROM accounts WHERE id = ?', [id]);
  if (!account) throw new Error('Esta conta não existe mais.');
  const { salt, hash } = createPinCredentials(pin, confirmation);
  db.run('BEGIN TRANSACTION');
  try {
    execute('UPDATE accounts SET pin_salt = ?, pin_hash = ? WHERE id = ?', [salt, hash, id]);
    db.run('COMMIT');
    saveDatabase();
  } catch (error) {
    db.run('ROLLBACK');
    throw error;
  }
  sendState();
}

function setAccountName(id, name) {
  if (typeof name !== 'string' || !name.trim() || name.trim().length > 40) {
    throw new Error('O nome da conta deve conter de 1 a 40 caracteres.');
  }
  const account = queryOne('SELECT id FROM accounts WHERE id = ?', [id]);
  if (!account) throw new Error('Esta conta não existe mais.');
  const trimmedName = name.trim();
  execute('UPDATE accounts SET name = ? WHERE id = ?', [trimmedName, id]);
  saveDatabase();
  sendState();
}

ipcMain.handle('account:add', (_event, name, pin, confirmation) => {
  if (typeof name !== 'string' || !name.trim() || name.trim().length > 40) {
    throw new Error('O nome da conta deve conter de 1 a 40 caracteres.');
  }
  const { salt, hash } = createPinCredentials(pin, confirmation);
  const id = randomUUID();
  execute(
    'INSERT INTO accounts (id, created_at, name, pin_salt, pin_hash) VALUES (?, ?, ?, ?, ?)',
    [id, new Date().toISOString(), name.trim(), salt, hash],
  );
  saveDatabase();
  sendState();
  return { id };
});

ipcMain.handle('account:set-name', (_event, id, name) => setAccountName(id, name));
ipcMain.handle('account:set-pin', (_event, id, pin, confirmation) => setAccountPin(id, pin, confirmation));
ipcMain.handle('account:open', (_event, id, pin) => {
  writeDiagnosticLog('account-open-chamado', { id });
  try {
    const result = openAccount(id, pin);
    writeDiagnosticLog('account-open-ok', { id });
    return result;
  } catch (error) {
    writeDiagnosticLog('account-open-erro', { id, message: error.message });
    throw error;
  }
});
ipcMain.handle('app:set-session-timeout', (_event, minutes) => setSessionTimeoutMinutes(minutes));
ipcMain.handle('app:set-general-flags', (event, flags) => {
  assertMainWindowSender(event);
  const { lockOnAway, warnBeforeExpiry } = validateGeneralFlags(flags);
  setAppSetting('lock_on_away', lockOnAway ? '1' : '0');
  setAppSetting('warn_before_expiry', warnBeforeExpiry ? '1' : '0');
  saveDatabase();
  sendState();
});
ipcMain.handle('app:set-item-enabled', (event, kind, id, enabled) => {
  assertMainWindowSender(event);
  const item = validateItemEnabled(kind, id, enabled);
  execute(`UPDATE ${item.table} SET enabled = ? WHERE id = ?`, [item.enabled, item.id]);
  saveDatabase();
  sendState();
});
ipcMain.handle('ui:color-theme:get', (event) => {
  assertMainWindowSender(event);
  return getColorTheme();
});
ipcMain.handle('ui:color-theme:set', (event, key) => {
  assertMainWindowSender(event);
  const isCustom = typeof key === 'string' && Boolean(
    queryOne('SELECT key FROM ui_custom_colors WHERE key = ?', [key]),
  );
  if (!BUILTIN_COLOR_KEYS.includes(key) && !isCustom) {
    throw new Error('Tema de cores inválido.');
  }
  setAppSetting('color_theme', key);
  saveDatabase();
  sendState();
});
ipcMain.handle('ui:custom-colors:list', (event) => {
  assertMainWindowSender(event);
  return listCustomColors();
});
ipcMain.handle('ui:custom-colors:save', (event, color) => {
  assertMainWindowSender(event);
  const value = validateCustomColor(color);
  const key = typeof color.key === 'string' && color.key
    ? color.key
    : `custom-${randomUUID()}`;
  execute(
    'INSERT INTO ui_custom_colors (key, name, accent, app_bg, surface, text_color, muted_color, border_color) '
    + 'VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(key) DO UPDATE SET '
    + 'name = excluded.name, accent = excluded.accent, app_bg = excluded.app_bg, '
    + 'surface = excluded.surface, text_color = excluded.text_color, '
    + 'muted_color = excluded.muted_color, border_color = excluded.border_color',
    [key, value.name, value.accent, value.appBg, value.surface, value.text, value.muted, value.border],
  );
  saveDatabase();
  sendState();
  return { key };
});
ipcMain.handle('ui:custom-colors:remove', (event, key) => {
  assertMainWindowSender(event);
  if (typeof key !== 'string' || !key) throw new Error('Chave de cor inválida.');
  execute('DELETE FROM ui_custom_colors WHERE key = ?', [key]);
  if (getColorTheme() === key) setAppSetting('color_theme', 'default');
  saveDatabase();
  sendState();
});
ipcMain.handle('ai:provider:save', (event, provider) => {
  assertMainWindowSender(event);
  return saveAIProvider(provider);
});
ipcMain.handle('ai:provider:set-default', (event, id) => {
  assertMainWindowSender(event);
  return setDefaultAIProvider(id);
});
ipcMain.handle('ai:provider:remove', (event, id) => {
  assertMainWindowSender(event);
  return removeAIProvider(id);
});
ipcMain.handle('ai:provider:set-transcription-default', (event, id) => {
  assertMainWindowSender(event);
  return setDefaultTranscriptionProvider(id);
});
ipcMain.handle('quick-message:list', (event) => {
  assertMainWindowSender(event);
  return listQuickMessages();
});
ipcMain.handle('quick-message:export', (event) => {
  assertMainWindowSender(event);
  return exportQuickMessages();
});
ipcMain.handle('quick-message:import', (event) => {
  assertMainWindowSender(event);
  return importQuickMessages();
});
ipcMain.handle('quick-message:file-preview', (event, blockId, fileId) => {
  assertMainWindowSender(event);
  return getQuickMessageFilePreview(blockId, fileId);
});
ipcMain.handle('quick-message:save', (event, input) => {
  assertMainWindowSender(event);
  return saveQuickMessage(input);
});
ipcMain.handle('quick-message:remove', (event, id) => {
  assertMainWindowSender(event);
  return removeQuickMessage(id);
});
ipcMain.handle('quick-message:trigger', (event, id) => {
  assertMainWindowSender(event);
  return sendQuickMessageToActiveAccount(id);
});
ipcMain.handle('quick-message:guest-list', (event) => {
  assertActiveGuestSender(event);
  return listQuickMessages();
});
ipcMain.handle('quick-message:guest-file-preview', (event, blockId, fileId) => {
  assertActiveGuestSender(event);
  return getQuickMessageFilePreview(blockId, fileId);
});
ipcMain.handle('quick-message:guest-payload', (event, id) => {
  assertActiveGuestSender(event);
  return getQuickMessagePayload(id);
});
ipcMain.handle('transcription:guest-cache', (event, messageId) => {
  assertActiveGuestSender(event);
  return getCachedTranscription(messageId);
});
ipcMain.handle('transcription:guest-request', (event, input) => {
  assertActiveGuestSender(event);
  return handleTranscriptionRequest(input);
});
ipcMain.on('quick-message:dispatch-result', (event, result) => {
  if (!accountWebContents || event.sender !== accountWebContents) return;
  if (!result || typeof result.token !== 'string') return;
  const pending = pendingQuickMessageDispatches.get(result.token);
  if (!pending) return;
  clearTimeout(pending.timeout);
  pendingQuickMessageDispatches.delete(result.token);
  if (result.ok) {
    pending.resolve({ id: pending.templateId, ok: true });
    return;
  }
  pending.reject(new Error(
    typeof result.error === 'string' && result.error.trim()
      ? result.error.trim().slice(0, 300)
      : 'Não foi possível inserir a mensagem rápida pelo WhatsApp.',
  ));
});
ipcMain.on('media:dispatch-result', (event, result) => {
  if (!accountWebContents || event.sender !== accountWebContents) return;
  if (!result || typeof result.token !== 'string') return;
  const pending = pendingMediaDispatches.get(result.token);
  if (!pending) return;
  clearTimeout(pending.timeout);
  pendingMediaDispatches.delete(result.token);
  if (result.ok) {
    pending.resolve({ ok: true });
    return;
  }
  pending.reject(new Error(
    typeof result.error === 'string' && result.error.trim()
      ? result.error.trim().slice(0, 300)
      : 'Não foi possível inserir a imagem pelo WhatsApp.',
  ));
});
ipcMain.on('media:status-result', (event, result) => {
  const guest = accountWebContents;
  if (
    !guest
    || event.sender !== guest
    || (event.senderFrame && event.senderFrame !== guest.mainFrame)
    || !result
    || typeof result.token !== 'string'
  ) {
    return;
  }
  const pending = pendingMediaStatusRequests.get(result.token);
  if (!pending) return;
  clearTimeout(pending.timeout);
  pendingMediaStatusRequests.delete(result.token);
  if (
    result.ok
    && result.status
    && typeof result.status.known === 'boolean'
    && (
      result.status.count === null
      || (Number.isInteger(result.status.count) && result.status.count >= 0)
    )
  ) {
    pending.resolve(result.status);
    return;
  }
  pending.reject(new Error(
    typeof result.error === 'string' && result.error.trim()
      ? result.error.trim().slice(0, 300)
      : 'Não foi possível identificar os anexos do WhatsApp.',
  ));
});
// Com uma imagem já anexada, o guest pede um Ctrl+V real: o Chromium não cola
// com eventos sintéticos, então o main escreve o PNG na área de transferência
// e dispara webContents.paste() com o campo de mensagem já focado.
ipcMain.on('media:clipboard-paste-request', async (event, request) => {
  if (!accountWebContents || event.sender !== accountWebContents) return;
  const guest = accountWebContents;
  if (!request || typeof request.token !== 'string' || !request.file) return;
  const reply = (payload) => {
    if (!guest.isDestroyed()) guest.send('media:clipboard-paste-done', payload);
  };
  try {
    if (event.senderFrame && event.senderFrame !== guest.mainFrame) {
      throw new Error('Esta operação só pode ser solicitada pela janela do WhatsApp.');
    }
    const file = request.file;
    const base64 = typeof file.fileBase64 === 'string'
      ? file.fileBase64.replace(/^data:[^;]+;base64,/, '')
      : '';
    const mimeType = typeof file.mimeType === 'string' && /^image\//i.test(file.mimeType)
      ? file.mimeType
      : 'image/png';
    const buffer = Buffer.from(base64, 'base64');
    if (!buffer.length) throw new Error('A imagem do card está vazia.');
    if (typeof clipboard.write === 'function' && ClipboardItem) {
      const BlobClass = globalThis.Blob || require('node:buffer').Blob;
      const blob = new BlobClass([buffer], { type: mimeType });
      await clipboard.write([new ClipboardItem({ [mimeType]: blob })]);
    } else if (typeof clipboard.writeImage === 'function' && nativeImage) {
      clipboard.writeImage(nativeImage.createFromBuffer(buffer));
    } else {
      throw new Error('Não foi possível copiar a imagem neste ambiente.');
    }
    guest.focus();
    await new Promise((resolve) => setTimeout(resolve, 50));
    guest.paste();
    reply({ token: request.token, ok: true });
  } catch (error) {
    console.error('Não foi possível colar a imagem do card no WhatsApp:', error);
    reply({
      token: request.token,
      ok: false,
      error: error instanceof Error && error.message
        ? error.message.slice(0, 300)
        : 'Não foi possível colar a imagem na mensagem.',
    });
  }
});
// Leitura do Code128 do card aberto no visualizador do WhatsApp. O guest só
// entrega o PNG; a decodificação acontece no main. No modo "copy" o SKU vai
// apenas para a área de transferência; no modo "order" ele entra no pedido.
function sendBarcodeResult(guest, result) {
  try {
    if (guest && !guest.isDestroyed()) guest.send('barcode:read-result', result);
  } catch {
    // A sessão pode ter sido encerrada enquanto a imagem era processada.
  }
}

ipcMain.on('barcode:read', async (event, payload) => {
  const guest = accountWebContents;
  if (
    !guest
    || guest.isDestroyed()
    || event.sender !== guest
    || event.senderFrame !== guest.mainFrame
    || !isSameSiteUrl(event.senderFrame.url, ['web.whatsapp.com'])
  ) {
    return;
  }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return;
  const token = typeof payload.token === 'string' && payload.token.length <= 100 ? payload.token : '';
  const dataUrl = typeof payload.dataUrl === 'string' && payload.dataUrl.length <= 24 * 1024 * 1024
    ? payload.dataUrl : '';
  if (!token || !dataUrl) return;
  const mode = payload.mode === 'copy' ? 'copy' : 'order';
  try {
    const sku = decodeCode128FromDataUrl(dataUrl);
    if (!sku) throw new Error('Não foi possível ler o código de barras. Abra o card e tente novamente.');
    if (mode === 'copy') {
      await clipboard.writeText(sku);
      sendBarcodeResult(guest, { token, ok: true, mode, sku });
      return;
    }
    const service = erpRuntime?.service;
    if (!service) throw new Error('O módulo de pedidos ainda não está disponível.');
    const result = await service.addProductBySkuToOrder(sku);
    sendBarcodeResult(guest, { token, ok: true, ...result, mode });
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('erp:barcode', result);
    }
  } catch (error) {
    const message = error instanceof Error && error.message
      ? error.message.slice(0, 300)
      : 'Não foi possível ler o código de barras.';
    sendBarcodeResult(guest, { token, ok: false, error: message });
  }
});

ipcMain.on('quick-message:debug', (event, payload) => {
  if (!accountWebContents || event.sender !== accountWebContents) return;
  try {
    fsSync.appendFileSync(
      path.join(dataRoot, 'quick-debug.log'),
      `${JSON.stringify(payload)}\n`,
      'utf8',
    );
  } catch {
    // O log de diagnóstico não deve afetar o envio.
  }
});
ipcMain.on('notification:clicked', (event) => {
  const guest = accountWebContents;
  if (
    !activeAccountId
    || !guest
    || guest.isDestroyed()
    || event.sender !== guest
    || event.senderFrame !== guest.mainFrame
    || !isSameSiteUrl(event.senderFrame.url, ['web.whatsapp.com'])
    || !mainWindow
    || mainWindow.isDestroyed()
  ) {
    return;
  }

  recordSessionActivity();
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
  guest.focus();
});

ipcMain.on('conversation:changed', (event, contactName) => {
  if (
    !accountWebContents
    || event.sender !== accountWebContents
    || typeof contactName !== 'string'
    || contactName.length > 255
    || !mainWindow
    || mainWindow.isDestroyed()
  ) {
    return;
  }
  mainWindow.webContents.send('app:conversation-changed', contactName);
});
ipcMain.handle('ai:agent:list', (event) => {
  assertMainWindowSender(event);
  return listAIAgents();
});
ipcMain.handle('ai:agent:save', (event, input) => {
  assertMainWindowSender(event);
  return saveAIAgent(input);
});
ipcMain.handle('ai:agent:remove', (event, id) => {
  assertMainWindowSender(event);
  return removeAIAgent(id);
});
ipcMain.handle('ai:prompt:list', (event) => {
  assertMainWindowSender(event);
  return listAIPrompts();
});
ipcMain.handle('ai:prompt:save', (event, input) => {
  assertMainWindowSender(event);
  return saveAIPrompt(input);
});
ipcMain.handle('ai:prompt:remove', (event, id) => {
  assertMainWindowSender(event);
  return removeAIPrompt(id);
});
ipcMain.handle('ai:conversation:list', (event) => {
  assertMainWindowSender(event);
  return listAIConversations();
});
ipcMain.handle('ai:conversation:get', (event, id) => {
  assertMainWindowSender(event);
  return getAIConversation(id);
});
ipcMain.handle('ai:conversation:create', (event) => {
  assertMainWindowSender(event);
  return createAIConversation();
});
ipcMain.handle('ai:conversation:save', (event, input) => {
  assertMainWindowSender(event);
  return saveAIConversation(input);
});
ipcMain.handle('ai:context:get', (event) => {
  assertMainWindowSender(event);
  return requestOpenConversationContext();
});
ipcMain.handle('general-notes:list', (event, accountId) => {
  assertMainWindowSender(event);
  return listGeneralNotes(accountId);
});
ipcMain.handle('general-notes:create', (event, accountId) => {
  assertMainWindowSender(event);
  return createGeneralNote(accountId);
});
ipcMain.handle('general-notes:save', (event, accountId, noteId, title, content) => {
  assertMainWindowSender(event);
  return saveGeneralNoteItem(accountId, noteId, title, content);
});
ipcMain.handle('general-notes:remove', (event, accountId, noteId) => {
  assertMainWindowSender(event);
  return removeGeneralNoteItem(accountId, noteId);
});
ipcMain.handle('conversation-note:get', (event, accountId) => {
  assertMainWindowSender(event);
  return getCurrentConversationNote(accountId);
});
ipcMain.handle('conversation-note:save', (event, accountId, conversationKey, notes) => {
  assertMainWindowSender(event);
  return saveCurrentConversationNote(accountId, conversationKey, notes);
});
ipcMain.handle('ai:chat', (event, requestId, messages, conversationContext, agentId) => {
  assertMainWindowSender(event);
  return handleAIChat(requestId, messages, conversationContext, agentId);
});
ipcMain.handle('ai:chat:abort', (event, requestId) => {
  assertMainWindowSender(event);
  const controller = aiChatControllers.get(requestId);
  if (controller) controller.abort();
});
ipcMain.handle('account:close', lockApp);
ipcMain.handle('account:remove', (_event, id) => removeAccount(id));

ipcMain.handle('app:lock', lockActiveSession);

async function getCurrentConversationIdentity(guest, { required = true } = {}) {
  const identity = await guest.executeJavaScript(`(() => {
    const conversation = document.querySelector('#main');
    if (!conversation) return null;
    const titleNode = conversation.querySelector('header span[dir="auto"]')
      || conversation.querySelector('header [dir="auto"]');
    const title = (titleNode?.getAttribute('title') || titleNode?.innerText || '').trim().slice(0, 255);
    const message = conversation.querySelector('.message-in[data-id], .message-out[data-id], [data-id]');
    const messageId = message?.getAttribute('data-id') || '';
    const match = messageId.match(/^(?:true|false)_([^_]+)_[^_]+$/);
    const normalizedTitle = title.normalize('NFKC').toLocaleLowerCase().replace(/\\s+/g, ' ').trim();
    const key = match ? 'jid:' + match[1] : normalizedTitle ? 'title:' + normalizedTitle : '';
    return key ? { key, title } : null;
  })()`);
  if (!identity || typeof identity.key !== 'string' || !/^(?:jid|title):.{1,512}$/.test(identity.key)) {
    if (!required) return null;
    throw new Error('Abra uma conversa no WhatsApp para acessar as anotações da conversa.');
  }
  return {
    key: identity.key,
    title: typeof identity.title === 'string' ? identity.title.slice(0, 255) : '',
  };
}

function getWhatsAppGuest() {
  const guest = accountWebContents;
  if (!guest || guest.isDestroyed() || !activeAccountId) {
    throw new Error('Abra uma sessão do WhatsApp para acessar as anotações da conversa.');
  }
  let pageUrl;
  try {
    pageUrl = new URL(guest.getURL());
  } catch {
    throw new Error('A página do WhatsApp ainda está carregando. Tente novamente.');
  }
  if (pageUrl.origin !== 'https://web.whatsapp.com') {
    throw new Error('A página do WhatsApp ainda está carregando. Tente novamente.');
  }
  return guest;
}

async function getCurrentConversationNote(accountId) {
  if (typeof accountId !== 'string' || accountId !== activeAccountId) {
    throw new Error('A conta mudou. Abra-a novamente para acessar as anotações da conversa.');
  }
  const guest = getWhatsAppGuest();
  const identity = await getCurrentConversationIdentity(guest, { required: false });
  if (accountWebContents !== guest || activeAccountId !== accountId) {
    throw new Error('A sessão do WhatsApp foi encerrada. Abra-a novamente para acessar as anotações.');
  }
  if (!identity) {
    return { key: '', title: '', notes: '', updatedAt: '' };
  }
  const saved = queryOne(
    'SELECT notes, updated_at AS updatedAt FROM conversation_notes '
    + 'WHERE account_id = ? AND conversation_key = ?',
    [accountId, identity.key],
  );
  return {
    key: identity.key,
    title: identity.title,
    notes: saved?.notes || '',
    updatedAt: saved?.updatedAt || '',
  };
}

async function saveCurrentConversationNote(accountId, conversationKey, notes) {
  if (
    typeof accountId !== 'string'
    || accountId !== activeAccountId
    || typeof conversationKey !== 'string'
    || !/^(?:jid|title):.{1,512}$/.test(conversationKey)
    || typeof notes !== 'string'
    || notes.length > 20000
  ) {
    throw new Error('A anotação é inválida ou excede o limite de 20000 caracteres.');
  }
  const guest = getWhatsAppGuest();
  const identity = await getCurrentConversationIdentity(guest);
  if (identity.key !== conversationKey) {
    throw new Error('A conversa mudou. Atualize as anotações antes de salvar.');
  }
  if (accountWebContents !== guest || activeAccountId !== accountId) {
    throw new Error('A sessão do WhatsApp foi encerrada antes de salvar as anotações.');
  }
  const updatedAt = new Date().toISOString();
  execute(
    'INSERT INTO conversation_notes (account_id, conversation_key, contact_name, notes, updated_at) '
    + 'VALUES (?, ?, ?, ?, ?) ON CONFLICT(account_id, conversation_key) DO UPDATE SET '
    + 'contact_name = excluded.contact_name, notes = excluded.notes, updated_at = excluded.updated_at',
    [accountId, identity.key, identity.title, notes, updatedAt],
  );
  saveDatabase();
  return { key: identity.key, updatedAt };
}

function assertActiveAccount(accountId, action) {
  if (typeof accountId !== 'string' || accountId !== activeAccountId) {
    throw new Error(`A conta mudou. Abra-a novamente para ${action}.`);
  }
}

function isValidGeneralNoteId(noteId) {
  return typeof noteId === 'string'
    && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(noteId);
}

function listGeneralNotes(accountId) {
  assertActiveAccount(accountId, 'acessar as anotações');
  return queryAll(
    'SELECT id, title, content, created_at AS createdAt, updated_at AS updatedAt '
    + 'FROM general_note_items WHERE account_id = ? ORDER BY updated_at DESC, created_at DESC',
    [accountId],
  );
}

function createGeneralNote(accountId) {
  assertActiveAccount(accountId, 'criar anotações');
  const id = randomUUID();
  const timestamp = new Date().toISOString();
  execute(
    'INSERT INTO general_note_items (id, account_id, title, content, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
    [id, accountId, '', '', timestamp, timestamp],
  );
  saveDatabase();
  return { id, title: '', content: '', createdAt: timestamp, updatedAt: timestamp };
}

function saveGeneralNoteItem(accountId, noteId, title, content) {
  if (typeof title !== 'string' || title.length > 200) {
    throw new Error('O título da anotação é inválido ou excede o limite de 200 caracteres.');
  }
  if (typeof content !== 'string' || content.length > 20000) {
    throw new Error('A anotação é inválida ou excede o limite de 20000 caracteres.');
  }
  if (!isValidGeneralNoteId(noteId)) throw new Error('A anotação é inválida.');
  assertActiveAccount(accountId, 'salvar as anotações');
  if (!queryOne('SELECT id FROM general_note_items WHERE id = ? AND account_id = ?', [noteId, accountId])) {
    throw new Error('Esta anotação não existe mais. Atualize a lista e tente novamente.');
  }
  const updatedAt = new Date().toISOString();
  execute(
    'UPDATE general_note_items SET title = ?, content = ?, updated_at = ? WHERE id = ? AND account_id = ?',
    [title, content, updatedAt, noteId, accountId],
  );
  saveDatabase();
  return { id: noteId, title, updatedAt };
}

function removeGeneralNoteItem(accountId, noteId) {
  if (!isValidGeneralNoteId(noteId)) throw new Error('A anotação é inválida.');
  assertActiveAccount(accountId, 'remover as anotações');
  execute('DELETE FROM general_note_items WHERE id = ? AND account_id = ?', [noteId, accountId]);
  saveDatabase();
  return { id: noteId };
}

async function initializeErp() {
  const erpMediaRoot = path.join(dataRoot, 'erp-media');
  await fs.mkdir(path.join(erpMediaRoot, 'photos'), { recursive: true });
  await fs.mkdir(path.join(erpMediaRoot, 'cards'), { recursive: true });
  const repository = createErpRepository({ queryAll, queryOne, execute, mediaRoot: erpMediaRoot });
  const secureStore = await createSecureTokenStore({
    safeStorage,
    tokenPath: path.join(dataRoot, 'erp-token.bin'),
  });
  let service;
  const cardRenderer = createCardRenderer({ BrowserWindow, tempRoot });
  const cardService = createCardService({
    repository,
    renderer: cardRenderer,
    getProduct: (id) => service.getProduct(id),
    getProductImage: (id) => service.getProductImage(id),
    saveDatabase,
    log: (level, message) => repository.addLog(level, message),
  });
  const getConversationForErp = async () => {
    try {
      return (await getCurrentConversationIdentity(getWhatsAppGuest(), { required: false }))
        || { key: '', title: '' };
    } catch {
      return { key: '', title: '' };
    }
  };
  const httpClient = createHttpClient({
    map: erpMap,
    getBaseUrl: () => service.getBaseUrl(),
    getToken: () => service.getToken(),
    getVars: async () => {
      const conversation = await getConversationForErp();
      return {
        conversation: { key: conversation?.key || '', title: conversation?.title || '' },
        contact: { name: conversation?.title || '' },
      };
    },
  });
  service = createErpService({
    map: erpMap,
    repository,
    httpClient,
    secureStore,
    cardService,
    nativeImage,
    saveDatabase,
    dataRoot,
    databasePath,
    getActiveAccountId: () => activeAccountId || '',
    getConversation: getConversationForErp,
    sendStatus: (status) => {
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('erp:status', status);
    },
    sendCardsProgress: (progress) => {
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('erp:cards-progress', progress);
    },
  });
  registerErpIpc({
    ipcMain, service, assertSender: assertMainWindowSender, clipboard, nativeImage, ClipboardItem,
    dispatchMedia: sendMediaToActiveAccount,
    getMediaComposerStatus,
    extractOrderFromConversation: handleExtractOrderFromConversation,
  });
  erpRuntime = { service, cardRenderer };
  await service.start();

  // Migração em background: move fotos/cards base64 antigos do SQLite para arquivos em disco.
  void (async () => {
    try {
      let total = 0;
      for (let i = 0; i < 500; i++) {
        const migrated = typeof repository.migrateLegacyMediaBatch === 'function'
          ? repository.migrateLegacyMediaBatch(10)
          : 0;
        if (!migrated) break;
        total += migrated;
        if (total % 50 === 0) saveDatabase();
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      if (total > 0) {
        saveDatabase();
        repository.addLog('info', `Migração de mídia ERP para disco: ${total} arquivo(s).`);
        saveDatabase();
      }
    } catch (error) {
      console.error('Falha na migração de mídia ERP:', error);
    }
  })();
}

app.whenReady().then(async () => {
  writeDiagnosticLog('app-ready', { electron: process.versions.electron, chrome: process.versions.chrome });
  if (!hasSingleInstanceLock) return;
  Menu.setApplicationMenu(null);
  await initializeDatabase();
  await fs.mkdir(path.join(dataRoot, 'SessionData'), { recursive: true });
  await fs.mkdir(tempRoot, { recursive: true });
  await fs.mkdir(quickMessagesRoot, { recursive: true });
  await initializeErp();
  createMainWindow();
  setupAutoUpdater();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createMainWindow();
  });
});

app.on('second-instance', () => {
  if (mainWindow && !mainWindow.isDestroyed()) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  }
});

app.on('before-quit', () => {
  if (erpRuntime) {
    erpRuntime.service.stopTimers();
    erpRuntime.cardRenderer?.dispose?.();
  }
  if (db) {
    saveDatabase.flushSync();
    db.close();
  }
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
