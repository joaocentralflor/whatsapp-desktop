const test = require('node:test');
const assert = require('node:assert/strict');
const {
  createNavigationHandler,
  createWindowOpenHandler,
  isExternalWebUrl,
  isSameSiteUrl,
  openExternalUrl,
} = require('../src/external-links');

function createEventSpy() {
  const calls = { prevented: 0 };
  return {
    calls,
    preventDefault() {
      calls.prevented += 1;
    },
  };
}

test('links http e https são reconhecidos como externos', () => {
  assert.equal(isExternalWebUrl('https://example.com/path'), true);
  assert.equal(isExternalWebUrl('http://example.com'), true);
  assert.equal(isExternalWebUrl('javascript:alert(1)'), false);
  assert.equal(isExternalWebUrl('file:///C:/Windows/System32/calc.exe'), false);
  assert.equal(isExternalWebUrl('inválido'), false);
});

test('openExternalUrl abre apenas URLs web e ignora os demais protocolos', () => {
  const opened = [];
  const open = (url) => opened.push(url);

  assert.equal(openExternalUrl('https://example.com/a b', open), true);
  assert.equal(openExternalUrl('javascript:alert(1)', open), false);
  assert.equal(openExternalUrl('file:///C:/temp.txt', open), false);
  assert.deepEqual(opened, ['https://example.com/a%20b']);
});

test('isSameSiteUrl aceita apenas o host do WhatsApp em https', () => {
  assert.equal(isSameSiteUrl('https://web.whatsapp.com/', ['web.whatsapp.com']), true);
  assert.equal(isSameSiteUrl('http://web.whatsapp.com/', ['web.whatsapp.com']), false);
  assert.equal(isSameSiteUrl('https://example.com/', ['web.whatsapp.com']), false);
});

test('janelas abertas pelo WhatsApp são negadas e abertas no navegador padrão', () => {
  const opened = [];
  const handler = createWindowOpenHandler((url) => opened.push(url));

  assert.deepEqual(handler({ url: 'https://example.com/doc' }), { action: 'deny' });
  assert.deepEqual(opened, ['https://example.com/doc']);

  handler({ url: 'javascript:alert(1)' });
  assert.deepEqual(opened, ['https://example.com/doc']);
});

test('navegação externa é bloqueada dentro do app e enviada ao navegador padrão', () => {
  const opened = [];
  const event = createEventSpy();
  const handler = createNavigationHandler({
    isInternalUrl: (url) => isSameSiteUrl(url, ['web.whatsapp.com']),
    openExternal: (url) => opened.push(url),
  });

  handler(event, 'https://web.whatsapp.com/');
  assert.equal(event.calls.prevented, 0);
  assert.deepEqual(opened, []);

  handler(event, 'https://example.com/link');
  assert.equal(event.calls.prevented, 1);
  assert.deepEqual(opened, ['https://example.com/link']);
});

test('sem openExternal a navegação externa é apenas bloqueada', () => {
  const event = createEventSpy();
  const handler = createNavigationHandler({
    isInternalUrl: (url) => isSameSiteUrl(url, ['web.whatsapp.com']),
  });

  handler(event, 'https://example.com/link');
  assert.equal(event.calls.prevented, 1);
});
