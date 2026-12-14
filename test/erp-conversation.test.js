'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createTestService } = require('./erp-test-utils');

test('pedidos são salvos como rascunho e filtrados pela conversa atual', async (t) => {
  const ctx = await createTestService();
  const { service, repository, conversation, mock } = ctx;
  t.after(async () => {
    service.stopTimers();
    await mock.stop();
  });

  // Criar sem confirmar já persiste o rascunho.
  const first = await service.createOrder();
  assert.equal(first.status, 'rascunho');
  assert.equal(first.conversationKey, 'title:adrielli');
  assert.equal(repository.getOrder(first.id).status, 'rascunho');
  assert.deepEqual((await service.listOrders()).map((order) => order.id), [first.id]);

  // Outra conversa: apenas os pedidos do novo contato aparecem.
  conversation.key = 'title:maria';
  conversation.title = 'Maria';
  const second = await service.createOrder();
  assert.equal(second.conversationKey, 'title:maria');
  assert.deepEqual((await service.listOrders()).map((order) => order.id), [second.id]);
  assert.equal(repository.listOrders({ limit: 100 }).length, 2);

  // Não é possível editar o rascunho de outro contato.
  conversation.key = 'title:adrielli';
  await assert.rejects(() => service.saveOrder({ id: second.id, notes: 'x' }), /conversa mudou/);
  assert.deepEqual((await service.listOrders()).map((order) => order.id), [first.id]);

  // Sem conversa aberta, nenhum pedido de outro contato é exibido.
  conversation.key = '';
  assert.deepEqual(await service.listOrders(), []);
});
