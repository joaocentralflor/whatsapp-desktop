'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { registerErpIpc } = require('../src/erp/ipc');

function setup() {
  let handler;
  const calls = [];
  const service = new Proxy({}, {
    get: (_target, action) => (payload) => {
      calls.push({ action, payload });
      return { action, payload };
    },
  });
  let senderChecked = 0;
  registerErpIpc({
    ipcMain: { handle: (channel, fn) => { handler = fn; } },
    service,
    clipboard: {
      writeText: (text) => { calls.push({ action: 'clipboard', text }); return Promise.resolve(); },
      write: async (items) => { calls.push({ action: 'clipboard-image', items }); },
    },
    ClipboardItem: class { constructor(items) { this.items = items; } },
    assertSender: () => { senderChecked += 1; },
  });
  return { handler, calls, getChecked: () => senderChecked };
}

test('expõe apenas um canal e valida a ação', async () => {
  const { handler, getChecked } = setup();
  await assert.rejects(() => handler({}, 'administrador:deletar', {}), /não reconhecida/);
  assert.equal(getChecked(), 1);
  await assert.rejects(() => handler({}, undefined, {}), /não reconhecida/);
});

test('valida e encaminha as ações de configuração da API por tarefa', async () => {
  const { handler, calls } = setup();
  const result = await handler({}, 'api:task:save', {
    id: 'products',
    config: { method: 'GET', path: '/v2/produtos' },
  });
  assert.equal(result.action, 'saveApiTask');
  assert.equal(result.payload, 'products');
  assert.deepEqual(calls[0].action, 'saveApiTask');

  await handler({}, 'api:tasks:list', {});
  await handler({}, 'api:task:reset', { id: 'orders' });
  await handler({}, 'api:task:test', { id: 'products', execute: true });
  assert.deepEqual(calls.slice(1).map((call) => call.action), [
    'getApiTasks', 'resetApiTask', 'testApiTask',
  ]);

  await assert.rejects(() => handler({}, 'api:task:save', { id: 'x', config: null }), /inválida/);
  await assert.rejects(() => handler({}, 'api:task:reset', {}), /inválido/);
  await assert.rejects(
    () => handler({}, 'api:task:save', { id: 'x', config: { dados: 'a'.repeat(21000) } }),
    /muito grande/,
  );
});

test('copia o card com a API assíncrona de clipboard do Electron 45', async () => {
  let handler;
  const written = [];
  let card = { dataUrl: 'data:image/png;base64,aGVsbG8=' };
  registerErpIpc({
    ipcMain: { handle: (_channel, fn) => { handler = fn; } },
    service: { getCard: () => card },
    assertSender: () => {},
    clipboard: {
      writeText: () => Promise.resolve(),
      write: async (items) => { written.push(items); },
    },
    ClipboardItem: class { constructor(items) { this.items = items; } },
  });

  assert.deepEqual(await handler({}, 'clipboard:write-image', { id: 'p1' }), { ok: true });
  assert.equal(written.length, 1);
  assert.deepEqual(Object.keys(written[0][0].items), ['image/png']);

  card = {};
  await assert.rejects(
    () => handler({}, 'clipboard:write-image', { id: 'p1' }),
    /Gere o card do produto/,
  );
  assert.equal(written.length, 1);
});

test('card:insert anexa o PNG do card com o método de inserção escolhido', async () => {
  let handler;
  let card = { dataUrl: 'data:image/png;base64,aGVsbG8=', aspect: 1 };
  let generated = 0;
  const dispatches = [];
  registerErpIpc({
    ipcMain: { handle: (_channel, fn) => { handler = fn; } },
    service: {
      getCard: () => card,
      generateCard: async () => { generated += 1; card = { dataUrl: 'data:image/png;base64,bmV3', aspect: 1 }; },
    },
    assertSender: () => {},
    dispatchMedia: async (media) => { dispatches.push(media); return { ok: true }; },
  });

  assert.deepEqual(await handler({}, 'card:insert', { id: 'p1' }), { ok: true });
  assert.equal(generated, 0);
  assert.deepEqual(dispatches, [{
    mediaType: 'image',
    files: [{ fileName: 'card-p1.png', mimeType: 'image/png', fileBase64: 'aGVsbG8=' }],
    content: '',
    insertionMethod: 'auto',
  }]);

  card = null;
  assert.deepEqual(await handler({}, 'card:insert', { id: 'p1', method: 'file-input' }), { ok: true });
  assert.equal(generated, 1);
  assert.equal(dispatches[1].files[0].fileBase64, 'bmV3');
  assert.equal(dispatches[1].insertionMethod, 'file-input');
  await assert.rejects(() => handler({}, 'card:insert', { id: 'p1', method: 'drag-drop' }), /Método de inserção inválido/);

  await assert.rejects(() => handler({}, 'card:insert', { id: '../p1' }), /Identificador inválido/);
  await assert.rejects(() => handler({}, 'card:insert', { id: 'p1', method: 'open-url' }), /Método de inserção inválido/);
  assert.equal(dispatches.length, 2);
});

test('media:composer-status valida e encaminha o método de detecção', async () => {
  let handler;
  const status = { known: true, count: 2, source: 'album-grid' };
  const methods = [];
  registerErpIpc({
    ipcMain: { handle: (_channel, fn) => { handler = fn; } },
    service: {},
    assertSender: () => {},
    getMediaComposerStatus: async (method) => {
      methods.push(method);
      return status;
    },
  });

  assert.deepEqual(await handler({}, 'media:composer-status'), status);
  assert.deepEqual(await handler({}, 'media:composer-status', { method: 'blob-image' }), status);
  assert.deepEqual(methods, ['auto', 'blob-image']);
  await assert.rejects(
    () => handler({}, 'media:composer-status', { method: 'drag-drop' }),
    /Método de identificação de imagens inválido/,
  );
});

test('card:insert exige uma sessão do WhatsApp disponível', async () => {
  let handler;
  registerErpIpc({
    ipcMain: { handle: (_channel, fn) => { handler = fn; } },
    service: { getCard: () => ({ dataUrl: 'data:image/png;base64,aGVsbG8=', aspect: 1 }) },
    assertSender: () => {},
  });
  await assert.rejects(() => handler({}, 'card:insert', { id: 'p1' }), / WhatsApp/);
});

test('valida identificadores e textos antes de chamar o serviço', async () => {
  const { handler, calls } = setup();
  await assert.rejects(() => handler({}, 'order:send', { id: '../../segredo' }), /Identificador inválido/);
  await assert.rejects(() => handler({}, 'products:list', { search: 'x'.repeat(121) }), /inválido/);
  await assert.rejects(() => handler({}, 'clipboard:write', { text: 'x'.repeat(4001) }), /inválido/);
  assert.equal(calls.length, 0);
  const result = await handler({}, 'order:send', { id: 'L-0008' });
  assert.equal(result.action, 'sendOrder');
  assert.equal(result.payload, 'L-0008');
});

test('order:pull-from-conversation valida o pedido e delega a leitura da conversa', async () => {
  let handler;
  const calls = [];
  const extraction = { fulfillment: 'entrega', delivery: { street: 'Rua A' } };
  registerErpIpc({
    ipcMain: { handle: (_channel, fn) => { handler = fn; } },
    service: {},
    assertSender: () => {},
    clipboard: {},
    extractOrderFromConversation: async (payload) => {
      calls.push(payload);
      return extraction;
    },
  });

  await assert.rejects(
    () => handler({}, 'order:pull-from-conversation', { id: '../ruim' }),
    /Identificador inválido/,
  );
  await assert.rejects(
    () => handler({}, 'order:pull-from-conversation', { id: 'L-1', draft: 'ruim' }),
    /Rascunho do pedido inválido/,
  );
  assert.equal(calls.length, 0);

  assert.deepEqual(
    await handler({}, 'order:pull-from-conversation', { id: 'L-1', draft: { fulfillment: 'retirada' } }),
    extraction,
  );
  assert.deepEqual(calls, [{ id: 'L-1', draft: { fulfillment: 'retirada' } }]);
});

test('order:pull-from-conversation avisa quando a leitura não está disponível', async () => {
  let handler;
  registerErpIpc({
    ipcMain: { handle: (_channel, fn) => { handler = fn; } },
    service: {},
    assertSender: () => {},
    clipboard: {},
  });
  await assert.rejects(
    () => handler({}, 'order:pull-from-conversation', { id: 'L-1' }),
    /não está disponível/,
  );
});
