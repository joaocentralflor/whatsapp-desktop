'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createSecureTokenStore } = require('../src/erp/secure-store');
const { fakeSafeStorage } = require('./erp-test-utils');

test('token é salvo criptografado e nunca em texto puro', async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'wpp-token-test-'));
  const tokenPath = path.join(directory, 'erp-token.bin');
  const store = await createSecureTokenStore({ safeStorage: fakeSafeStorage, tokenPath });
  const token = 'token-super-secreto-123';
  assert.equal(await store.save(token), true);
  const contents = fs.readFileSync(tokenPath, 'utf8');
  assert.equal(contents.includes(token), false);
  assert.equal(store.hasToken(), true);
  assert.equal(await store.read(), token);
  assert.equal(await store.clear(), true);
  assert.equal(store.hasToken(), false);
});

test('sem criptografia disponível, o token não é salvo', async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'wpp-token-test-'));
  const store = await createSecureTokenStore({
    safeStorage: {
      isAsyncEncryptionAvailable: async () => false,
      encryptStringAsync: async () => Buffer.from('x'),
    },
    tokenPath: path.join(directory, 'token.bin'),
  });
  assert.equal(store.isAvailable(), false);
  await assert.rejects(() => store.save('abc'), /criptografia/);
});
