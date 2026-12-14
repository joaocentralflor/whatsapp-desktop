'use strict';

const { roundCents } = require('./adapter');

const MAX_ITEMS = 200;
const MAX_QUANTITY = 9999;
const MAX_NOTES = 2000;

function itemTotal(item) {
  const quantity = Math.max(0, Math.trunc(Number(item?.quantity) || 0));
  const price = Math.max(0, Number(item?.unitPrice) || 0);
  const discount = Math.min(100, Math.max(0, Number(item?.discount) || 0));
  return roundCents(quantity * price * (1 - discount / 100));
}

function orderTotal(items) {
  if (!Array.isArray(items)) return 0;
  return roundCents(items.reduce((sum, item) => sum + itemTotal(item), 0));
}

function validateOrderInput(input = {}) {
  if (!input.customer || !input.customer.externalId) {
    throw new Error('Vincule um cliente do ERP antes de confirmar o pedido.');
  }
  if (!Array.isArray(input.items) || input.items.length === 0) {
    throw new Error('Adicione ao menos um item ao pedido.');
  }
  if (input.items.length > MAX_ITEMS) {
    throw new Error(`O pedido pode ter no máximo ${MAX_ITEMS} itens.`);
  }
  for (const item of input.items) {
    const quantity = Math.trunc(Number(item.quantity));
    if (!Number.isFinite(quantity) || quantity < 1 || quantity > MAX_QUANTITY) {
      throw new Error('A quantidade de cada item deve estar entre 1 e 9999.');
    }
    const price = Number(item.unitPrice);
    if (!Number.isFinite(price) || price < 0) throw new Error('Preço de item inválido.');
    const discount = Number(item.discount);
    if (!Number.isFinite(discount) || discount < 0 || discount > 100) {
      throw new Error('O desconto deve estar entre 0% e 100%.');
    }
    if (!item.sku) throw new Error('Item sem código SKU. Atualize os produtos e tente novamente.');
  }
  if (typeof (input.notes || '') !== 'string' || String(input.notes).length > MAX_NOTES) {
    throw new Error(`As observações podem ter até ${MAX_NOTES} caracteres.`);
  }
  return true;
}

module.exports = { MAX_ITEMS, itemTotal, orderTotal, validateOrderInput };
