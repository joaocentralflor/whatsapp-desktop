const test = require('node:test');
const assert = require('node:assert/strict');
const {
  DEFAULT_SESSION_TIMEOUT_MINUTES,
  MAX_SESSION_TIMEOUT_MINUTES,
  MIN_SESSION_TIMEOUT_MINUTES,
  createInactivityTimer,
  validateSessionTimeoutMinutes,
} = require('../src/session-timeout');

test('session timeout defaults to 30 minutes and accepts the configured range', () => {
  assert.equal(DEFAULT_SESSION_TIMEOUT_MINUTES, 30);
  assert.equal(validateSessionTimeoutMinutes(MIN_SESSION_TIMEOUT_MINUTES), MIN_SESSION_TIMEOUT_MINUTES);
  assert.equal(validateSessionTimeoutMinutes(MAX_SESSION_TIMEOUT_MINUTES), MAX_SESSION_TIMEOUT_MINUTES);
});

test('session timeout rejects values outside the supported integer range', () => {
  for (const value of [0, 1441, 1.5, '30', Number.NaN]) {
    assert.throws(() => validateSessionTimeoutMinutes(value));
  }
});

test('inactivity timer restarts and can be cancelled', async () => {
  let expirations = 0;
  const timer = createInactivityTimer(() => {
    expirations += 1;
  });

  test('inactivity timer returns the deadline used to schedule its timeout', () => {
    const timer = createInactivityTimer(() => {});
    const startedAt = Date.now();
    const deadline = timer.start(1000);

    assert.ok(deadline >= startedAt + 1000);
    assert.ok(deadline <= Date.now() + 1000);
    timer.cancel();
  });

  timer.start(30);
  await new Promise((resolve) => setTimeout(resolve, 15));
  timer.start(30);
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(expirations, 0);

  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(expirations, 1);

  timer.start(20);
  timer.cancel();
  await new Promise((resolve) => setTimeout(resolve, 25));
  assert.equal(expirations, 1);
});
