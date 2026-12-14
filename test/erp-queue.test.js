'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  MAX_DELAY_MS,
  canRetry,
  classifyError,
  idempotencyKey,
  nextAttemptAt,
  retryDelayMs,
} = require('../src/erp/queue');

test('chave de idempotência é estável e única por pedido', () => {
  assert.equal(idempotencyKey('L-0008'), 'wpp-L-0008-v1');
  assert.notEqual(idempotencyKey('L-0008'), idempotencyKey('L-0009'));
  assert.equal(idempotencyKey('L-0008'), idempotencyKey('L-0008'));
});

test('espera cresce até o limite', () => {
  assert.equal(retryDelayMs(1), 30000);
  assert.equal(retryDelayMs(2), 60000);
  assert.equal(retryDelayMs(3), 120000);
  assert.equal(retryDelayMs(20), MAX_DELAY_MS);
  const at = new Date(nextAttemptAt(1, 0)).toISOString();
  assert.equal(at, '1970-01-01T00:00:30.000Z');
});

test('classifica erros permanentes, de rede e de servidor', () => {
  assert.equal(classifyError({ status: 422, message: 'Estoque insuficiente.' }).retryable, false);
  assert.equal(classifyError({ status: 500, message: 'Erro interno' }).retryable, true);
  assert.equal(classifyError({ status: 0, message: 'fetch failed' }).retryable, true);
  assert.equal(classifyError({}, true).kind, 'idempotente');
  assert.equal(canRetry(6, { status: 500 }), false);
  assert.equal(canRetry(1, { status: 422 }), false);
  assert.equal(canRetry(2, { status: 503 }), true);
});
