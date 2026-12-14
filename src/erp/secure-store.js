'use strict';

const fs = require('node:fs');
const path = require('node:path');

// O token vive somente no main process, criptografado pelo safeStorage do Electron.
// Usamos as APIs assíncronas (as síncronas foram descontinuadas no Electron 45).
// Nunca é gravado no SQLite, em log nem devolvido ao renderer.
async function createSecureTokenStore({
  safeStorage,
  tokenPath,
  fsImpl = fs,
  pathImpl = path,
} = {}) {
  if (!safeStorage || typeof tokenPath !== 'string') {
    throw new Error('Armazenamento seguro do token não configurado.');
  }
  const directory = pathImpl.dirname(tokenPath);
  let available = false;

  async function init() {
    if (typeof safeStorage.isAsyncEncryptionAvailable === 'function') {
      available = Boolean(await safeStorage.isAsyncEncryptionAvailable());
    } else if (typeof safeStorage.isEncryptionAvailable === 'function') {
      available = Boolean(safeStorage.isEncryptionAvailable());
    }
    return available;
  }

  function isAvailable() {
    return available;
  }

  function hasToken() {
    try {
      return fsImpl.existsSync(tokenPath) && fsImpl.statSync(tokenPath).size > 0;
    } catch {
      return false;
    }
  }

  function writeEncrypted(encrypted) {
    fsImpl.mkdirSync(directory, { recursive: true });
    const temporary = `${tokenPath}.tmp`;
    fsImpl.writeFileSync(temporary, encrypted, { mode: 0o600 });
    fsImpl.renameSync(temporary, tokenPath);
  }

  async function read() {
    if (!hasToken()) return null;
    if (!available) await init();
    if (!available) {
      throw new Error('A criptografia do Windows não está disponível. Não foi possível ler o token do ERP.');
    }
    const encrypted = fsImpl.readFileSync(tokenPath);
    let plain;
    if (typeof safeStorage.decryptStringAsync === 'function') {
      const decrypted = await safeStorage.decryptStringAsync(encrypted);
      plain = decrypted?.result;
      if (decrypted?.shouldReEncrypt && plain) {
        // O SO trocou a chave: regrava com a nova chave sem expor o token.
        writeEncrypted(await safeStorage.encryptStringAsync(plain));
      }
    } else {
      plain = safeStorage.decryptString(encrypted);
    }
    if (typeof plain !== 'string' || !plain) throw new Error('O token salvo está inválido. Salve a conexão novamente.');
    return plain;
  }

  async function save(token) {
    if (typeof token !== 'string' || !token.trim() || token.length > 8192) {
      throw new Error('Informe um token válido (até 8192 caracteres).');
    }
    if (!available) await init();
    if (!available) {
      throw new Error('A criptografia do Windows não está disponível neste computador. O token não foi salvo.');
    }
    const encrypted = typeof safeStorage.encryptStringAsync === 'function'
      ? await safeStorage.encryptStringAsync(token.trim())
      : safeStorage.encryptString(token.trim());
    writeEncrypted(encrypted);
    return true;
  }

  async function clear() {
    try {
      fsImpl.unlinkSync(tokenPath);
    } catch (error) {
      if (error?.code !== 'ENOENT') throw error;
    }
    return true;
  }

  await init();
  return { clear, hasToken, init, isAvailable, read, save };
}

module.exports = { createSecureTokenStore };
