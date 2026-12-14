'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createTestService } = require('./erp-test-utils');

test('busca de clientes aceita termos com menos de 2 caracteres (inclusive vazio)', async (t) => {
  const ctx = await createTestService();
  const { service, mock } = ctx;
  t.after(async () => {
    service.stopTimers();
    await mock.stop();
  });

  const oneChar = await service.searchCustomers('A');
  assert.ok(oneChar.items.some((item) => item.externalId === 'c1'));
  assert.match(oneChar.message, /cliente\(s\) encontrado\(s\)/);

  const empty = await service.searchCustomers('');
  assert.equal(empty.items.length, 3);
  assert.match(empty.message, /cliente\(s\) encontrado\(s\)/);

  const none = await service.searchCustomers('Z');
  assert.deepEqual(none.items, []);
  assert.match(none.message, /Nenhum cliente encontrado/);
});

test('permite remover a associação do contato a um cliente no rascunho', async (t) => {
  const ctx = await createTestService();
  const { service, mock } = ctx;
  t.after(async () => {
    service.stopTimers();
    await mock.stop();
  });

  const customers = await service.searchCustomers('Adrielli');
  const customer = customers.items.find((item) => item.externalId === 'c1');
  const order = await service.createOrder();

  await service.saveOrder({ id: order.id, customer, items: [] });
  assert.equal(service.getOrder(order.id).customer.externalId, 'c1');

  const updated = await service.saveOrder({ id: order.id, customer: null, items: [] });
  assert.equal(updated.customer, null);
  assert.equal(service.getOrder(order.id).customer, null);
  await assert.rejects(
    () => service.confirmOrder(order.id, { sendNow: false }),
    /Vincule um cliente do ERP antes de confirmar o pedido/,
  );
});
