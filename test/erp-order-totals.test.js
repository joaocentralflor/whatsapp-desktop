'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { itemTotal, orderTotal, validateOrderInput } = require('../src/erp/order-totals');

const validOrder = {
  customer: { externalId: 'c1' },
  items: [{ sku: 'A', quantity: 2, unitPrice: 10, discount: 0 }],
  notes: '',
};

test('calcula total por item e do pedido com desconto', () => {
  assert.equal(itemTotal({ quantity: 3, unitPrice: 19.9, discount: 10 }), 53.73);
  assert.equal(orderTotal([
    { quantity: 1, unitPrice: 10, discount: 0 },
    { quantity: 2, unitPrice: 5, discount: 50 },
  ]), 15);
  assert.equal(orderTotal(undefined), 0);
});

test('valida cliente, itens, quantidade e desconto', () => {
  assert.equal(validateOrderInput(validOrder), true);
  assert.throws(() => validateOrderInput({ ...validOrder, customer: null }), /cliente do ERP/);
  assert.throws(() => validateOrderInput({ ...validOrder, items: [] }), /ao menos um item/);
  assert.throws(() => validateOrderInput({
    ...validOrder, items: [{ sku: 'A', quantity: 0, unitPrice: 10, discount: 0 }],
  }), /quantidade/);
  assert.throws(() => validateOrderInput({
    ...validOrder, items: [{ sku: 'A', quantity: 1, unitPrice: 10, discount: 101 }],
  }), /desconto/);
});
