const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');

const mainPath = path.join(__dirname, '../src/main.js');
const mainSource = fs.readFileSync(mainPath, 'utf8');
const mainRequire = createRequire(mainPath);

const pngBase64 = Buffer.from('card-png').toString('base64');

function loadMainHandler({ writeFails = false } = {}) {
  const handlers = new Map();
  const sent = [];
  const calls = [];
  const written = [];
  const guest = {
    mainFrame: { url: 'https://web.whatsapp.com/' },
    isDestroyed: () => false,
    focus: () => calls.push('focus'),
    paste: () => calls.push('paste'),
    send: (channel, payload) => sent.push({ channel, payload }),
  };
  class FakeClipboardItem {
    constructor(items) {
      this.items = items;
    }
  }
  const electron = {
    app: {
      getPath: () => __dirname,
      setPath() {},
      requestSingleInstanceLock: () => true,
      whenReady: () => ({ then() {} }),
      on() {},
    },
    ipcMain: { handle() {}, on: (channel, handler) => handlers.set(channel, handler) },
    clipboard: {
      write: async (items) => {
        if (writeFails) throw new Error('Falha ao escrever na área de transferência.');
        calls.push('clipboard:write');
        written.push(items);
      },
    },
    ClipboardItem: FakeClipboardItem,
    nativeImage: { createFromBuffer: () => ({}) },
  };
  const context = vm.createContext({
    require: (name) => {
      if (name === 'electron') return electron;
      if (name === 'node:fs') return { ...fs, mkdirSync() {} };
      return mainRequire(name);
    },
    process: { env: {}, platform: 'win32' },
    __dirname: path.dirname(mainPath),
    console: { error() {}, log() {} },
    Buffer,
    Blob,
    setTimeout,
    clearTimeout,
    testGuest: guest,
  });
  vm.runInContext(mainSource, context);
  vm.runInContext(`
    accountWebContents = testGuest;
    activeAccountId = 'conta-teste';
  `, context);
  return {
    handler: handlers.get('media:clipboard-paste-request'),
    event: { sender: guest, senderFrame: guest.mainFrame },
    calls,
    sent,
    written,
    guest,
  };
}

const request = {
  token: 'tok-1',
  file: { fileName: 'card-p1.png', mimeType: 'image/png', fileBase64: pngBase64 },
};

test('o main escreve o card na área de transferência, foca e cola no guest', async () => {
  const { handler, event, calls, sent, written } = loadMainHandler();

  await handler(event, request);

  assert.deepEqual(calls, ['clipboard:write', 'focus', 'paste']);
  assert.equal(written.length, 1);
  assert.equal(written[0][0].items['image/png'].type, 'image/png');
  assert.equal(sent.length, 1);
  assert.equal(sent[0].channel, 'media:clipboard-paste-done');
  assert.equal(sent[0].payload.token, 'tok-1');
  assert.equal(sent[0].payload.ok, true);
});

test('o main ignora pedidos de outro webContents', async () => {
  const { handler, calls, sent } = loadMainHandler();

  await handler({ sender: {}, senderFrame: {} }, request);

  assert.deepEqual(calls, []);
  assert.deepEqual(sent, []);
});

test('falha ao escrever na área de transferência é devolvida ao guest', async () => {
  const { handler, event, calls, sent } = loadMainHandler({ writeFails: true });

  await handler(event, request);

  assert.deepEqual(calls, []);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].payload.ok, false);
  assert.ok(sent[0].payload.error.length > 0);
});
