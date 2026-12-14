const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const preloadSource = fs.readFileSync(
  path.join(__dirname, '../src/whatsapp-preload.js'),
  'utf8',
);

function loadQuickMessageMenu() {
  const pendingInsertions = [];
  const pendingMedia = [];
  const listeners = {};
  const sent = [];
  const menuItem = { disabled: false };
  const quickList = {
    querySelector() {
      return menuItem;
    },
  };
  const quickStatus = {
    textContent: '',
    classList: { toggle() {} },
  };

  const context = vm.createContext({
    require: () => ({
      contextBridge: { executeInMainWorld() {} },
      ipcRenderer: {
        on: (channel, fn) => { listeners[channel] = fn; },
        send: (channel, payload) => { sent.push({ channel, payload }); },
      },
      webFrame: { executeJavaScript: async () => undefined },
    }),
    process: { isMainFrame: false },
    location: { origin: 'https://example.com' },
    window: { addEventListener() {} },
    document: { readyState: 'loading' },
    console: { error() {} },
    setTimeout,
    clearTimeout,
    testPendingInsertions: pendingInsertions,
    testPendingMedia: pendingMedia,
    testQuickList: quickList,
    testQuickStatus: quickStatus,
  });

  vm.runInNewContext(preloadSource, context);
  vm.runInContext(`
    quickList = testQuickList;
    quickStatus = testQuickStatus;
    showToast = () => {};
    insertQuickMessage = (id) => new Promise((resolve, reject) => {
      testPendingInsertions.push({ id, resolve, reject });
    });
    insertMediaInComposer = (media) => new Promise((resolve, reject) => {
      testPendingMedia.push({ media, resolve, reject });
    });
  `, context);

  return { context, pendingInsertions, pendingMedia, listeners, sent, menuItem };
}

function nextTask() {
  return new Promise((resolve) => setImmediate(resolve));
}

test('seleções de mensagens rápidas não ficam presas nem descartam o próximo modelo', async () => {
  const { context, pendingInsertions, menuItem } = loadQuickMessageMenu();

  vm.runInContext(`
    insertQuickMessageFromMenu({ id: 'modelo-a', name: 'Modelo A' });
    insertQuickMessageFromMenu({ id: 'modelo-b', name: 'Modelo B' });
  `, context);
  await nextTask();

  assert.deepEqual(pendingInsertions.map(({ id }) => id), ['modelo-a']);
  assert.equal(menuItem.disabled, false, 'o item do menu não deve permanecer bloqueado');

  pendingInsertions[0].resolve({});
  await nextTask();

  assert.deepEqual(pendingInsertions.map(({ id }) => id), ['modelo-a', 'modelo-b']);
  assert.equal(menuItem.disabled, false);

  pendingInsertions[1].resolve({});
  await nextTask();
});

test('uma falha ao inserir um modelo não bloqueia os próximos modelos', async () => {
  const { context, pendingInsertions } = loadQuickMessageMenu();

  vm.runInContext(`
    insertQuickMessageFromMenu({ id: 'modelo-a', name: 'Modelo A' });
    insertQuickMessageFromMenu({ id: 'modelo-b', name: 'Modelo B' });
  `, context);
  await nextTask();

  pendingInsertions[0].reject(new Error('Falha simulada'));
  await nextTask();

  assert.deepEqual(pendingInsertions.map(({ id }) => id), ['modelo-a', 'modelo-b']);

  pendingInsertions[1].resolve({});
  await nextTask();
});

test('media:dispatch anexa o card ao compositor e devolve o resultado ao main', async () => {
  const { listeners, pendingMedia, sent } = loadQuickMessageMenu();
  const media = {
    mediaType: 'image',
    files: [{ fileName: 'card-p1.png', mimeType: 'image/png', fileBase64: 'aGVsbG8=' }],
    content: '',
  };

  const dispatch = listeners['media:dispatch']({}, { token: 't1', media });
  await nextTask();
  assert.equal(pendingMedia.length, 1);
  assert.deepEqual(pendingMedia[0].media, media);

  pendingMedia[0].resolve();
  await dispatch;
  assert.equal(sent.length, 1);
  assert.equal(sent[0].channel, 'media:dispatch-result');
  assert.equal(sent[0].payload.token, 't1');
  assert.equal(sent[0].payload.ok, true);
});

test('media:dispatch sem arquivos responde com erro sem tocar no compositor', async () => {
  const { listeners, pendingMedia, sent } = loadQuickMessageMenu();

  await listeners['media:dispatch']({}, { token: 't2', media: { files: [] } });

  assert.equal(pendingMedia.length, 0);
  const result = sent.find(({ channel }) => channel === 'media:dispatch-result');
  assert.ok(result, 'deve responder ao processo principal mesmo quando a mídia é inválida');
  assert.equal(result.payload.ok, false);
  assert.equal(result.payload.token, 't2');
  assert.match(result.payload.error, /arquivo/);
  assert.ok(sent.some(({ channel }) => channel === 'quick-message:debug'));
});
