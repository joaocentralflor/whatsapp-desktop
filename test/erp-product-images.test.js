'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createTestService } = require('./erp-test-utils');
const { registerErpIpc } = require('../src/erp/ipc');

test('busca as fotos do cadastro em lote para a lista de produtos', async (t) => {
  const ctx = await createTestService();
  const { service, mock } = ctx;
  t.after(async () => {
    service.stopTimers();
    await mock.stop();
  });

  await service.syncProducts();

  const images = await service.getProductImages(['p1', 'p2', 'inexistente']);
  assert.match(images.p1, /^data:image\/(png|svg\+xml);base64,/);
  assert.match(images.p2, /^data:image\/(png|svg\+xml);base64,/);
  assert.equal(images.inexistente, undefined);

  // Depois de em cache, a busca não precisa baixar novamente.
  const cached = await service.getProductImages(['p1']);
  assert.equal(cached.p1, images.p1);
});

test('products:images valida os identificadores antes de chamar o serviço', async () => {
  let handler;
  let received;
  registerErpIpc({
    ipcMain: { handle: (_channel, fn) => { handler = fn; } },
    service: {
      getProductImages: (ids) => { received = ids; return { ok: true }; },
    },
    clipboard: {
      writeText: () => Promise.resolve(),
      write: async () => {},
    },
    ClipboardItem: class {},
    assertSender: () => {},
  });

  assert.deepEqual(
    await handler({}, 'products:images', { ids: ['p1', '../invalido', 42] }),
    { ok: true },
  );
  assert.deepEqual(received, ['p1']);
});
