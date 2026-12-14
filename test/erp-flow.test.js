'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { createTestService } = require('./erp-test-utils');

test('fluxo completo: sincronizar, criar, enviar com idempotência, cancelar e exportar', async (t) => {
  const ctx = await createTestService();
  const { service, repository, mock } = ctx;
  t.after(async () => {
    service.stopTimers();
    await mock.stop();
  });

  const sync = await service.syncProducts();
  assert.equal(sync.count, 6);
  assert.equal(repository.countProducts({ status: 'all' }), 6);
  assert.equal(repository.listProducts({ search: 'carrinho', status: 'all' }).length, 1);
  assert.equal(repository.listProducts({ filter: 'zero', status: 'all' })[0].sku, 'CP-ARR-01');

  const photo = await service.getProductImage('p1');
  assert.match(photo.dataUrl, /^data:image\/(png|svg\+xml);base64,/);

  const customers = await service.searchCustomers('Adrielli');
  assert.ok(customers.items.length >= 1);
  const customer = customers.items.find((item) => item.externalId === 'c1');

  const order = await service.createOrder();
  assert.equal(order.id, 'L-0008');
  assert.equal(order.contactName, 'Adrielli Dos Santos');
  assert.match(order.externalKey, /^wpp-L-0008-v1$/);

  const saved = await service.saveOrder({
    id: order.id,
    customer,
    notes: 'Entregar no endereço',
    fulfillment: 'entrega',
    delivery: {
      street: 'Rua das Flores', number: '123', neighborhood: 'Centro',
      complement: 'Apto 4', recipientName: 'Maria Souza', anonymous: true,
    },
    cardMessageEnabled: true,
    cardMessage: 'Feliz aniversário!',
    items: [{
      productId: 'p2', sku: 'SP-RN-ROS', name: 'Sapatinho de crochê rosa RN',
      quantity: 2, unitPrice: 54, discount: 0,
    }],
  });
  assert.equal(saved.total, 108);
  assert.equal(saved.fulfillment, 'entrega');
  assert.equal(saved.delivery.recipientName, 'Maria Souza');
  assert.equal(saved.delivery.anonymous, true);
  assert.equal(saved.cardMessage, 'Feliz aniversário!');
  await service.confirmOrder(order.id, { sendNow: false });
  assert.equal(service.getOrder(order.id).syncStatus, 'nao_enviado');
  const sent = await service.sendOrder(order.id);
  assert.equal(sent.ok, true);
  assert.match(sent.order.externalId, /^ERP-/);
  assert.equal(sent.order.syncStatus, 'sincronizado');
  assert.equal(mock.data.orders.length, 2);
  const erpOrder = mock.data.orders.find((item) => item.id === sent.order.externalId);
  assert.equal(erpOrder.fulfillment, 'entrega');
  assert.equal(erpOrder.delivery.street, 'Rua das Flores');
  assert.equal(erpOrder.delivery.recipient_name, 'Maria Souza');
  assert.equal(erpOrder.delivery.anonymous, true);
  assert.equal(erpOrder.card_message, 'Feliz aniversário!');

  const replay = await service.sendOrder(order.id);
  assert.ok(replay.replay || replay.alreadySent, 'reenvio não deve criar outro pedido no ERP');
  assert.equal(mock.data.orders.length, 2, 'reenvio não deve duplicar pedido no ERP');

  await assert.rejects(() => service.saveOrder({ id: order.id, items: [] }), /não pode mais ser editado/);

  const stock = await service.refreshProductStock('p2');
  assert.equal(stock.stock, 1);

  const failing = await service.createOrder();
  await service.saveOrder({
    id: failing.id,
    customer,
    items: [{ productId: 'p2', sku: 'SP-RN-ROS', name: 'Sapatinho', quantity: 5, unitPrice: 54, discount: 0 }],
  });
  await service.confirmOrder(failing.id, { sendNow: false });
  await assert.rejects(() => service.sendOrder(failing.id), /Estoque insuficiente/);
  const failedOrder = service.getOrder(failing.id);
  assert.equal(failedOrder.syncStatus, 'erro');
  assert.match(failedOrder.error, /Estoque insuficiente/);

  const exported = service.exportOrders();
  assert.ok(fs.existsSync(exported.path));
  const backup = service.backupNow();
  assert.ok(fs.existsSync(backup.path));

  const cancelled = await service.cancelOrder(order.id);
  assert.equal(cancelled.order.status, 'cancelado');
  const mockOrder = mock.data.orders.find((item) => item.id === sent.order.externalId);
  assert.equal(mockOrder.status, 'cancelado');

  const dashboard = await service.getDashboard();
  assert.ok(dashboard.productsCount >= 6);
  assert.equal(dashboard.webhook.implemented, false);
  assert.ok(dashboard.logs.length > 0);
});

test('valida endereço de entrega e mensagem do cartão antes de confirmar', async (t) => {
  const ctx = await createTestService();
  const { service, mock } = ctx;
  t.after(async () => {
    service.stopTimers();
    await mock.stop();
  });
  const order = await service.createOrder();
  const item = {
    productId: 'p1', sku: 'CV-001', name: 'Carrinho', quantity: 1, unitPrice: 89.9, discount: 0,
  };
  await service.saveOrder({
    id: order.id, customer: { externalId: 'c1', name: 'Ana' }, items: [item],
    fulfillment: 'entrega', delivery: { street: '', number: '', neighborhood: '', recipientName: '' },
  });
  await assert.rejects(() => service.confirmOrder(order.id), /rua, número, bairro/);

  await service.saveOrder({
    id: order.id,
    delivery: {
      street: 'Rua A', number: '1', neighborhood: 'Centro', recipientName: 'João', anonymous: false,
    },
    cardMessageEnabled: true,
    cardMessage: '',
  });
  await assert.rejects(() => service.confirmOrder(order.id), /mensagem para o cartão/);

  await service.saveOrder({ id: order.id, cardMessage: 'Parabéns!' });
  const confirmed = await service.confirmOrder(order.id);
  assert.equal(confirmed.status, 'confirmado');
  assert.equal(confirmed.fulfillment, 'entrega');
  assert.equal(confirmed.cardMessage, 'Parabéns!');
});
