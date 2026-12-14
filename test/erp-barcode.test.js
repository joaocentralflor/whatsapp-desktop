'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const bwip = require('bwip-js');
const { decodeCode128FromDataUrl } = require('../src/erp/barcode');
const { createTestService } = require('./erp-test-utils');

async function barcodeDataUrl(sku) {
  const png = await bwip.toBuffer({
    bcid: 'code128',
    text: sku,
    scale: 3,
    height: 42,
    includetext: false,
    padding: 2,
    backgroundcolor: 'FFFFFF',
    barcolor: '000000',
  });
  return `data:image/png;base64,${Buffer.from(png).toString('base64')}`;
}

test('lê o SKU de um Code128 como o estampado no card', async () => {
  assert.equal(decodeCode128FromDataUrl(await barcodeDataUrl('CV-001')), 'CV-001');
  assert.equal(decodeCode128FromDataUrl(await barcodeDataUrl('SP-RN-ROS')), 'SP-RN-ROS');
});

test('lê o código dentro de uma imagem do tamanho do card (1500x1500)', async () => {
  const { PNG } = require('pngjs');
  const barcode = PNG.sync.read(Buffer.from(
    (await barcodeDataUrl('MB-LIR-P15')).replace(/^data:image\/png;base64,/, ''),
    'base64',
  ));
  const card = new PNG({ width: 1500, height: 1500 });
  card.data.fill(255);
  for (let y = 0; y < barcode.height; y += 1) {
    for (let x = 0; x < barcode.width; x += 1) {
      const from = (y * barcode.width + x) * 4;
      const to = ((1000 + y) * 1500 + 900 + x) * 4;
      card.data[to] = barcode.data[from];
      card.data[to + 1] = barcode.data[from + 1];
      card.data[to + 2] = barcode.data[from + 2];
      card.data[to + 3] = 255;
    }
  }
  const dataUrl = `data:image/png;base64,${PNG.sync.write(card).toString('base64')}`;
  assert.equal(decodeCode128FromDataUrl(dataUrl), 'MB-LIR-P15');
});

test('imagem inválida ou sem código não é decodificada', () => {
  assert.throws(() => decodeCode128FromDataUrl('data:text/plain;base64,aGVsbG8='), /preparada/);
  assert.throws(() => decodeCode128FromDataUrl(''), /preparada/);
  const { PNG } = require('pngjs');
  const blank = new PNG({ width: 200, height: 200 });
  blank.data.fill(255);
  const dataUrl = `data:image/png;base64,${PNG.sync.write(blank).toString('base64')}`;
  assert.equal(decodeCode128FromDataUrl(dataUrl), '');
});

test('produto lido entra no rascunho da conversa e soma quantidade', async (t) => {
  const ctx = await createTestService();
  t.after(async () => {
    ctx.service.stopTimers();
    await ctx.mock.stop();
  });
  const at = new Date().toISOString();
  ctx.repository.upsertProduct({
    externalId: 'p1', sku: 'CV-001', name: 'Carrinho de vime', description: '',
    price: 89.9, stock: 5, imageUrl: '', variations: [], updatedAt: at,
  }, at);

  const first = await ctx.service.addProductBySkuToOrder('CV-001');
  assert.equal(first.sku, 'CV-001');
  assert.equal(first.quantity, 1);
  assert.equal(first.unitPrice, 89.9);
  const order = ctx.repository.getOrder(first.orderId);
  assert.equal(order.status, 'rascunho');
  assert.equal(order.conversationKey, 'title:adrielli');
  assert.equal(order.items.length, 1);
  assert.deepEqual(
    { id: order.items[0].productId, sku: order.items[0].sku, qtd: order.items[0].quantity },
    { id: 'p1', sku: 'CV-001', qtd: 1 },
  );

  const second = await ctx.service.addProductBySkuToOrder('cv-001');
  assert.equal(second.orderId, first.orderId);
  assert.equal(second.quantity, 2);
  assert.equal(ctx.repository.getOrder(first.orderId).items[0].quantity, 2);
});

test('código desconhecido não cria pedido', async (t) => {
  const ctx = await createTestService();
  t.after(async () => {
    ctx.service.stopTimers();
    await ctx.mock.stop();
  });
  await assert.rejects(
    () => ctx.service.addProductBySkuToOrder('NAO-EXISTE'),
    /não encontrado/,
  );
  assert.equal(ctx.repository.listOrders({ limit: 100 }).length, 0);
});
