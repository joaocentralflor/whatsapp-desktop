const test = require('node:test');
const assert = require('node:assert/strict');
const { getWhatsAppUserAgent } = require('../src/user-agent');

test('WhatsApp user-agent uses standard Chrome format and omits Electron', () => {
  const userAgent = getWhatsAppUserAgent(
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Electron/45.2.1 Safari/537.36',
  );

  assert.equal(
    userAgent,
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36',
  );
  assert.doesNotMatch(userAgent, /Electron\//);
});

test('user-agent conversion reports an unexpected Electron user-agent format', () => {
  assert.throws(
    () => getWhatsAppUserAgent('Electron/45.2.1'),
    /não foi possível gerar o user-agent compatível com Chrome/i,
  );
});
