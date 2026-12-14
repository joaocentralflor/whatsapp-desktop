'use strict';

const BASE_DELAY_MS = 30 * 1000;
const MAX_DELAY_MS = 30 * 60 * 1000;
const MAX_ATTEMPTS = 6;

// Chave estável por pedido: nunca muda, mesmo se o usuário renomear/recriar o rascunho.
function idempotencyKey(orderId) {
  const safe = String(orderId).replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 80);
  return `wpp-${safe}-v1`;
}

function retryDelayMs(attempt) {
  const exponent = Math.max(0, Math.trunc(Number(attempt) || 0) - 1);
  return Math.min(MAX_DELAY_MS, BASE_DELAY_MS * (2 ** exponent));
}

function nextAttemptAt(attempt, now = Date.now()) {
  return new Date(now + retryDelayMs(attempt)).toISOString();
}

function isPermanentError(status) {
  return Number(status) >= 400 && Number(status) < 500 && Number(status) !== 408 && Number(status) !== 429;
}

function classifyError(error = {}, alreadyExists = false) {
  const status = Number(error.status || 0);
  const message = String(error.message || 'Falha desconhecida ao enviar ao ERP.');
  if (alreadyExists) {
    return { retryable: false, kind: 'idempotente', message: 'Pedido já existe no ERP. Nenhum duplicado foi criado.' };
  }
  if (status === 409) {
    return { retryable: false, kind: 'conflito', message: 'O ERP informou conflito. Consulte o pedido no ERP antes de reenviar.' };
  }
  if (isPermanentError(status)) {
    return { retryable: false, kind: 'validacao', message };
  }
  if (status === 0 || /rede|conex|timeout|enotfound|econn|socket|fetch failed/i.test(message)) {
    return { retryable: true, kind: 'rede', message: `Sem conexão com o ERP. ${message}` };
  }
  return { retryable: status >= 500 || status === 429 || status === 408, kind: 'servidor', message };
}

function canRetry(attempt, error) {
  const classified = classifyError(error);
  return classified.retryable && Number(attempt) < MAX_ATTEMPTS;
}

module.exports = {
  BASE_DELAY_MS,
  MAX_ATTEMPTS,
  MAX_DELAY_MS,
  canRetry,
  classifyError,
  idempotencyKey,
  isPermanentError,
  nextAttemptAt,
  retryDelayMs,
};
