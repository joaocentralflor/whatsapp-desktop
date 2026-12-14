const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');

const preloadSource = fs.readFileSync(path.join(__dirname, '../src/whatsapp-preload.js'), 'utf8');
const mainPath = path.join(__dirname, '../src/main.js');
const mainSource = fs.readFileSync(mainPath, 'utf8');
const mainRequire = createRequire(mainPath);

function loadNotificationPreload({ isMainFrame = true, origin = 'https://web.whatsapp.com' } = {}) {
  class NativeNotification extends EventTarget {
    static permission = 'granted';
    static async requestPermission() { return this.permission; }
    constructor(title, options) {
      super();
      this.title = title;
      this.options = options;
    }
    set onclick(handler) {
      if (this.clickHandler) this.removeEventListener('click', this.clickHandler);
      this.clickHandler = handler;
      if (handler) this.addEventListener('click', handler);
    }
    get onclick() { return this.clickHandler; }
    close() { this.dispatchEvent(new Event('close')); }
  }
  const messages = [];
  const page = vm.createContext({ window: { Notification: NativeNotification } });
  const contextBridge = {
    executeInMainWorld({ func, args }) {
      page.args = args.map((callback) => (...received) => {
        assert.equal(received.length, 0);
        return callback();
      });
      vm.runInContext(`(${func.toString()})(...args)`, page);
    },
  };
  vm.runInNewContext(preloadSource, {
    require: () => ({
      contextBridge,
      ipcRenderer: { send: (...args) => messages.push(args), on() {} },
    }),
    process: { isMainFrame },
    location: { origin },
    window: { addEventListener() {} },
    document: { readyState: 'loading' },
  });
  return { Notification: page.window.Notification, NativeNotification, messages };
}

function loadNotificationHandler() {
  const handlers = new Map();
  const calls = [];
  const guest = {
    mainFrame: { url: 'https://web.whatsapp.com/' },
    isDestroyed: () => false,
    focus: () => calls.push('guest:focus'),
  };
  const window = {
    isDestroyed: () => false,
    isMinimized: () => true,
    restore: () => calls.push('restore'),
    show: () => calls.push('show'),
    focus: () => calls.push('focus'),
  };
  const electron = {
    app: {
      getPath: () => __dirname,
      setPath() {},
      requestSingleInstanceLock: () => true,
      whenReady: () => ({ then() {} }),
      on() {},
    },
    ipcMain: { handle() {}, on: (channel, handler) => handlers.set(channel, handler) },
  };
  const context = vm.createContext({
    require: (name) => {
      if (name === 'electron') return electron;
      if (name === 'node:fs') return { ...fs, mkdirSync() {} };
      return mainRequire(name);
    },
    process: { env: {}, platform: 'win32' },
    __dirname: path.dirname(mainPath),
    testGuest: guest,
    testWindow: window,
    recordActivity: () => calls.push('activity'),
  });
  vm.runInContext(mainSource, context);
  vm.runInContext(`
    accountWebContents = testGuest;
    activeAccountId = 'conta-teste';
    mainWindow = testWindow;
    recordSessionActivity = recordActivity;
  `, context);
  return {
    handler: handlers.get('notification:clicked'),
    guest,
    window,
    calls,
    context,
    event: { sender: guest, senderFrame: guest.mainFrame },
  };
}

test('clique da notificação preserva a conversa e os ouvintes originais do WhatsApp', () => {
  const { Notification, messages } = loadNotificationPreload();
  const opened = [];
  const first = new Notification('Ana', { tag: 'conversa-ana' });
  const second = new Notification('Grupo da família', { tag: 'grupo-familia' });
  const originalClick = function (event) {
    assert.equal(this, first);
    assert.equal(event.target, first);
    opened.push(this.options.tag);
  };
  first.onclick = originalClick;
  second.addEventListener('click', () => opened.push(second.options.tag));

  second.dispatchEvent(new Event('click'));
  first.dispatchEvent(new Event('click'));

  assert.deepEqual(opened, ['grupo-familia', 'conversa-ana']);
  assert.equal(first.onclick, originalClick);
  assert.deepEqual(messages, [['notification:clicked'], ['notification:clicked']]);
});

test('integração preserva construtor, protótipo, opções e permissão de Notification', async () => {
  const { Notification, NativeNotification, messages } = loadNotificationPreload();
  const options = { body: 'Oi, tudo bem?', silent: true };
  const notification = new Notification('Ana', options);
  assert.ok(notification instanceof Notification);
  assert.ok(notification instanceof NativeNotification);
  assert.equal(Notification.prototype, NativeNotification.prototype);
  assert.equal(notification.options, options);
  assert.equal(Notification.permission, 'granted');
  assert.equal(await Notification.requestPermission(), 'granted');
  class CustomNotification extends Notification {}
  assert.ok(new CustomNotification('Teste') instanceof CustomNotification);
  assert.throws(() => Notification('Sem new'), /constructor/i);
  notification.close();
  assert.deepEqual(messages, []);
});

test('preload não altera notificações fora do quadro principal do WhatsApp', () => {
  for (const options of [{ isMainFrame: false }, { origin: 'https://example.com' }]) {
    const { Notification, NativeNotification } = loadNotificationPreload(options);
    assert.equal(Notification, NativeNotification);
  }
});

test('clique restaura e foca a janela e a sessão ativa, renovando a atividade', () => {
  const { handler, event, calls } = loadNotificationHandler();
  handler(event);
  assert.deepEqual(calls, ['activity', 'restore', 'show', 'focus', 'guest:focus']);
});

test('janela não minimizada recebe foco sem restauração desnecessária', () => {
  const { handler, event, window, calls } = loadNotificationHandler();
  window.isMinimized = () => false;
  handler(event);
  assert.deepEqual(calls, ['activity', 'show', 'focus', 'guest:focus']);
});

test('cliques de outra conta, janela ou subquadro não ativam a sessão', () => {
  const { handler, guest, calls } = loadNotificationHandler();
  handler({ sender: {}, senderFrame: guest.mainFrame });
  handler({ sender: guest, senderFrame: {} });
  handler({ sender: guest });
  guest.mainFrame.url = 'https://example.com/';
  handler({ sender: guest, senderFrame: guest.mainFrame });
  assert.deepEqual(calls, []);
});

test('notificações não reabrem sessões bloqueadas ou janelas destruídas', () => {
  for (const change of [
    'activeAccountId = undefined',
    'accountWebContents = undefined',
    'accountWebContents.isDestroyed = () => true',
    'mainWindow = null',
    'mainWindow.isDestroyed = () => true',
  ]) {
    const { handler, event, calls, context } = loadNotificationHandler();
    vm.runInContext(change, context);
    handler(event);
    assert.deepEqual(calls, [], change);
  }
});
