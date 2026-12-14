'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  buildOrderPayload,
  normalizeCustomers,
  normalizeOrderStatuses,
  normalizeProducts,
  resolveEndpoint,
} = require('../src/erp/adapter');
const { map } = require('./erp-test-utils');

test('normaliza produtos do formato configurável do ERP', () => {
  const body = {
    data: {
      rows: [{
        codigo: 'A-1', descricao: 'Produto A', valor: '10,50', qtd: 7,
        foto: '/f/a', tags: 'Azul; Rosa', atualizado: '2026-11-18T10:00:00Z',
      }],
    },
  };
  const customMap = JSON.parse(JSON.stringify(map));
  customMap.fields.products = {
    list: 'data.rows', id: 'codigo', sku: 'codigo', name: 'descricao', price: 'valor',
    stock: 'qtd', imageUrl: 'foto', variations: 'tags', updatedAt: 'atualizado',
  };
  const [product] = normalizeProducts(body, customMap);
  assert.equal(product.externalId, 'A-1');
  assert.equal(product.price, 10.5);
  assert.equal(product.stock, 7);
  assert.deepEqual(product.variations, ['Azul', 'Rosa']);
});

test('normaliza clientes e status usando o mapa', () => {
  const customers = normalizeCustomers({ items: [{ id: 'c9', name: 'Maria', phone: '4999999', document: '000' }] }, map);
  assert.equal(customers[0].externalId, 'c9');
  const statuses = normalizeOrderStatuses({ items: [{ id: 'ERP-1', status: 'em_transito', updated_at: '2026-11-18' }] }, map);
  assert.equal(statuses[0].status, 'Em trânsito');
  assert.equal(statuses[0].externalId, 'ERP-1');
});

test('monta payload do pedido com total e desconto', () => {
  const payload = buildOrderPayload({
    order: { externalKey: 'wpp-L-0008-v1', notes: 'Retirar na loja', conversationKey: 'jid:1', contactName: 'Ana' },
    customer: { externalId: 'c1', name: 'Ana', document: '123', phone: '499999' },
    items: [{ sku: 'A', name: 'Item A', quantity: 2, unitPrice: 10, discount: 10 }],
    map,
  });
  assert.equal(payload.external_key, 'wpp-L-0008-v1');
  assert.equal(payload.total, 18);
  assert.equal(payload.items[0].total, 18);
  assert.equal(payload.customer.id, 'c1');
});

test('resolve endpoints com parâmetros codificados', () => {
  const endpoint = resolveEndpoint(map, 'product', { id: 'a/b' });
  assert.equal(endpoint.path, '/products/a%2Fb');
  assert.equal(endpoint.method, 'GET');
  assert.throws(() => resolveEndpoint(map, 'inexistente'), /mapa de campos/);
});
