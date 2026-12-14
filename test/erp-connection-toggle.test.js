'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createTestService } = require('./erp-test-utils');
const { registerErpIpc } = require('../src/erp/ipc');

const modalSource = fs.readFileSync(path.join(__dirname, '../src/settings-modal.js'), 'utf8');

test('config fixa: saveConnection salva apenas o token e mantem config do codigo-fonte', async (t) => {
  const fixedBaseUrl = 'https://api.forjaerp.com.br';
  const ctx = await createTestService({
    configLocked: true,
    integrationConfig: {
      connection: { erpName: 'ERP Fixo', baseUrl: fixedBaseUrl, intervalMinutes: 0, confirmBehavior: 'perguntar', connected: true },
      apiTasks: { version: 1, tasks: {} },
    },
  });
  const { service, repository } = ctx;
  t.after(async () => { service.stopTimers(); await ctx.mock.stop(); });

  const result = await service.saveConnection({
    baseUrl: 'https://outro.example.com',
    token: 'token-secreto',
    erpName: 'Outro',
    intervalMinutes: 60,
    confirmBehavior: 'auto',
    active: false,
  });

  assert.equal(result.ok, true);
  const connection = await service.getConnection();
  assert.equal(connection.baseUrl, fixedBaseUrl);
  assert.equal(connection.erpName, 'ERP Fixo');
  assert.equal(connection.intervalMinutes, 0);
  assert.equal(connection.confirmBehavior, 'perguntar');
  assert.equal(connection.connected, true);
  assert.equal(connection.tokenConfigured, true);
  assert.equal(connection.configLocked, true);
  assert.equal(repository.getSettings().token_configured, '1');
});

test('config fixa: setActive e bloqueado', async (t) => {
  const ctx = await createTestService({
    configLocked: true,
    integrationConfig: {
      connection: { erpName: 'ERP', baseUrl: 'https://api.forjaerp.com.br', intervalMinutes: 0, confirmBehavior: 'perguntar', connected: true },
      apiTasks: { version: 1, tasks: {} },
    },
  });
  const { service } = ctx;
  t.after(async () => { service.stopTimers(); await ctx.mock.stop(); });
  await assert.rejects(() => service.setActive(false), /fixa no c/i);
});

test('config fixa: sem token configurado a conexao fica inativa mesmo se fixada como ativa', async (t) => {
  const ctx = await createTestService({
    configLocked: true,
    integrationConfig: {
      connection: { erpName: 'ERP', baseUrl: 'https://api.forjaerp.com.br', intervalMinutes: 0, confirmBehavior: 'perguntar', connected: true },
      apiTasks: { version: 1, tasks: {} },
    },
  });
  const { service, repository } = ctx;
  t.after(async () => { service.stopTimers(); await ctx.mock.stop(); });
  repository.setSetting('token_configured', '0');
  const connection = await service.getConnection();
  assert.equal(connection.connected, false);
  assert.equal(connection.tokenConfigured, false);
  assert.equal(connection.configLocked, true);
});

test('a acao connection:set-active so aceita true ou false', async () => {
  let handler;
  const calls = [];
  const service = new Proxy({}, {
    get: (_target, action) => (payload) => {
      calls.push({ action, payload });
      return { action, payload };
    },
  });
  registerErpIpc({
    ipcMain: { handle: (_channel, fn) => { handler = fn; } },
    service,
    assertSender: () => {},
  });
  const result = await handler({}, 'connection:set-active', { active: true });
  assert.equal(result.action, 'setActive');
  assert.equal(result.payload, true);
  assert.deepEqual(calls[0], { action: 'setActive', payload: true });
  await handler({}, 'connection:set-active', { active: false });
  assert.deepEqual(calls[1], { action: 'setActive', payload: false });
  await handler({}, 'connection:set-active', {});
  assert.deepEqual(calls[2], { action: 'setActive', payload: false });
});

test('a tela de conexao mostra status fixo e apenas token editavel', () => {
  assert.match(modalSource, /data-action=\"erp-save-token\"/, 'botao salvar token ausente');
  assert.match(modalSource, /data-erp-field=\"token\"/, 'campo token ausente');
  assert.match(modalSource, /data-erp-field=\"baseUrl\"[\s\S]*?disabled/, 'baseUrl deveria estar desabilitado');
  assert.ok(modalSource.includes('fixa no c'), 'aviso de config fixa ausente');
  assert.doesNotMatch(modalSource, /data-action=\"erp-connect\"/, 'botao Conectar nao deveria existir');
  assert.doesNotMatch(modalSource, /data-action=\"erp-disconnect\"/, 'botao Desconectar nao deveria existir');
});
