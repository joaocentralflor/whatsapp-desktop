'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const initSqlJs = require('sql.js');
const { createErpSchema } = require('../src/erp/migrations');
const { createRepository } = require('../src/erp/repository');
const { createMockErp } = require('./fake-erp-server');
const { createHttpClient } = require('../src/erp/http-client');
const { createSecureTokenStore } = require('../src/erp/secure-store');
const { createErpService } = require('../src/erp/service');

const map = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'src', 'erp', 'field-map.json'), 'utf8'));

async function createTestDatabase() {
  const SQL = await initSqlJs({
    locateFile: (filename) => path.join(path.dirname(require.resolve('sql.js')), filename),
  });
  const db = new SQL.Database();
  const queryAll = (sql, params = []) => {
    const statement = db.prepare(sql);
    try {
      statement.bind(params);
      const rows = [];
      while (statement.step()) rows.push(statement.getAsObject());
      return rows;
    } finally {
      statement.free();
    }
  };
  const queryOne = (sql, params = []) => queryAll(sql, params)[0];
  const execute = (sql, params = []) => db.run(sql, params);
  createErpSchema({ exec: (sql) => db.exec(sql), queryAll, queryOne, execute });
  const repository = createRepository({ queryAll, queryOne, execute });
  return { db, execute, queryAll, queryOne, repository };
}

// Falso "safeStorage" apenas para testes: transforma o texto para garantir
// que o token nunca apareça em claro no arquivo.
const fakeSafeStorage = {
  isAsyncEncryptionAvailable: async () => true,
  encryptStringAsync: async (text) => Buffer.from(Buffer.from(text, 'utf8').toString('base64'), 'utf8'),
  decryptStringAsync: async (buffer) => ({
    result: Buffer.from(Buffer.from(buffer).toString('utf8'), 'base64').toString('utf8'),
    shouldReEncrypt: false,
  }),
};

async function createTestService(options = {}) {
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'wpp-erp-test-'));
  const database = await createTestDatabase();
  const mock = createMockErp({ port: 0 });
  const address = await mock.start();
  const secureStore = await createSecureTokenStore({
    safeStorage: fakeSafeStorage,
    tokenPath: path.join(temporary, 'token.bin'),
  });
  let service;
  // Cada serviço recebe sua própria cópia do mapa: o service muta o objeto
  // para aplicar as configurações salvas (o main faz o mesmo com erpMap).
  const serviceMap = JSON.parse(JSON.stringify(map));
  const httpClient = createHttpClient({
    map: serviceMap,
    getBaseUrl: () => (service ? service.getBaseUrl() : address.baseUrl),
    getToken: () => (service ? service.getToken() : ''),
  });
  const statuses = [];
  const conversation = { key: 'title:adrielli', title: 'Adrielli Dos Santos' };
  service = createErpService({
    map: serviceMap,
    repository: database.repository,
    httpClient,
    secureStore,
    cardService: options.cardService || null,
    saveDatabase: () => {},
    sendStatus: (value) => statuses.push(value),
    getConversation: async () => ({ ...conversation }),
    getActiveAccountId: () => 'conta-teste',
    dataRoot: temporary,
    databasePath: path.join(temporary, 'app.sqlite3'),
    configLocked: options.configLocked ?? false,
    integrationConfig: options.integrationConfig,
  });
  database.repository.setSetting('connected', '1');
  database.repository.setSetting('token_configured', '1');
  database.repository.setSetting('erp_mode', 'real');
  database.repository.setSetting('base_url', address.baseUrl);
  fs.writeFileSync(path.join(temporary, 'app.sqlite3'), Buffer.from(database.db.export()));
  return { ...database, address, mock, secureStore, service, statuses, temporary, conversation };
}

module.exports = { createTestDatabase, createTestService, fakeSafeStorage, map };
