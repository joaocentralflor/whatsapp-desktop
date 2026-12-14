const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const preloadSource = fs.readFileSync(
  path.join(__dirname, '../src/whatsapp-preload.js'),
  'utf8',
);

const payload = {
  mediaType: 'image',
  files: [{ fileName: 'card-p1.png', mimeType: 'image/png', fileBase64: 'aGVsbG8=' }],
  content: '',
};

function loadInsertHarness({ mediaAttached }) {
  const state = {
    attached: mediaAttached,
    signature: 'midia-inicial',
    preview: null,
    changeSignatureOnPaste: true,
    pasteSucceeds: true,
    doneResult: null,
    waitTimeouts: [],
    dragEvents: [],
  };
  const listeners = {};
  const sent = [];
  const focusCalls = [];
  const calls = [];
  const consoleEntries = [];
  const scope = { id: 'scope', closest: () => null, querySelectorAll: () => [] };
  const target = { focus: () => focusCalls.push('mensagem') };
  const root = {
    querySelector: () => null,
    closest: () => null,
    dispatchEvent: (event) => state.dragEvents.push(event),
  };
  const documentStub = {
    readyState: 'loading',
    querySelector: (selector) => (selector === '#main' ? root : null),
    querySelectorAll: () => [],
  };

  const context = vm.createContext({
    require: () => ({
      contextBridge: { executeInMainWorld() {} },
      ipcRenderer: {
        on: (channel, fn) => {
          listeners[channel] = [...(listeners[channel] || []), fn];
        },
        removeListener: (channel, fn) => {
          listeners[channel] = (listeners[channel] || []).filter((item) => item !== fn);
        },
        send: (channel, request) => {
          sent.push({ channel, request });
          if (channel !== 'media:clipboard-paste-request') return;
          if (state.changeSignatureOnPaste) state.signature = 'midia-nova';
          const result = state.doneResult || {
            token: request.token,
            ok: state.pasteSucceeds,
            error: state.pasteSucceeds ? undefined : 'Falha simulada ao colar.',
          };
          for (const fn of [...(listeners['media:clipboard-paste-done'] || [])]) fn({}, result);
        },
      },
      webFrame: { executeJavaScript: async () => undefined },
    }),
    process: { isMainFrame: false },
    location: { origin: 'https://web.whatsapp.com' },
    window: { addEventListener() {} },
    document: documentStub,
    console: {
      error: (...args) => consoleEntries.push(['error', ...args]),
      warn: (...args) => consoleEntries.push(['warn', ...args]),
      info: (...args) => consoleEntries.push(['info', ...args]),
      log: (...args) => consoleEntries.push(['log', ...args]),
    },
    setTimeout,
    clearTimeout,
    DataTransfer: class {
      constructor() {
        this.files = [];
        this.items = { add: (file) => this.files.push(file) };
      }
    },
    DragEvent: class {
      constructor(type, options) {
        this.type = type;
        this.dataTransfer = options.dataTransfer;
      }
    },
    __payload: payload,
    testScope: scope,
    testTarget: target,
    testCalls: calls,
    testState: state,
  });

  vm.runInNewContext(preloadSource, context);
  vm.runInContext(`
    findAttachedMediaScope = () => (testState.attached ? testScope : null);
    findMediaPreview = () => testState.preview;
    mediaEditorSignature = (node) => (node ? testState.signature : '');
    findCaptionEditor = () => testTarget;
    findExistingMediaCaptionEditor = () => testTarget;
    findComposer = () => null;
    waitForElement = async (getElement, timeout) => {
      testState.waitTimeouts.push(timeout);
      return getElement();
    };
    describeMediaEditor = () => ({});
    delay = async () => {};
    findSendButton = () => ({});
    base64ToFile = () => ({ name: 'card-p1.png', type: 'image/png' });
    attachFileThroughMenu = () => {
      testCalls.push('composer');
      testState.preview = testScope;
      return Promise.resolve({ clicked: true, handed: true });
    };
  `, context);

  return { context, calls, sent, focusCalls, state, consoleEntries };
}

test('sem imagem anexada, o card entra pelo menu de anexar do rodapé', async () => {
  const { context, calls, sent } = loadInsertHarness({ mediaAttached: false });

  await vm.runInContext('insertMediaInComposer(__payload)', context);

  assert.deepEqual(calls, ['composer']);
  assert.equal(sent.some(({ channel }) => channel === 'media:clipboard-paste-request'), false);
});

test('com imagem anexada, o card conclui rápido quando o input recebeu o arquivo', async () => {
  const { context, sent, focusCalls, state, consoleEntries } = loadInsertHarness({ mediaAttached: true });

  await vm.runInContext('insertMediaInComposer(__payload)', context);

  assert.equal(sent.some(({ channel }) => channel === 'media:clipboard-paste-request'), false);
  assert.deepEqual(focusCalls, [], 'não deve iniciar uma segunda tentativa de colagem');
  assert.ok(state.waitTimeouts.includes(1600), 'a confirmação visual deve ter timeout curto');
  assert.ok(
    consoleEntries.some(([, message]) => String(message).includes('Não será feita nova tentativa')),
    'o console deve registrar que o handoff foi aceito sem confirmação visual',
  );
});

test('se o input do anexo existente não recebe o arquivo, usa a colagem alternativa', async () => {
  const { context, sent, focusCalls } = loadInsertHarness({ mediaAttached: true });
  vm.runInContext(`
    attachFileThroughMenu = () => Promise.resolve({ clicked: false, handed: false });
  `, context);

  await vm.runInContext('insertMediaInComposer(__payload)', context);

  const pasteRequest = sent.find(({ channel }) => channel === 'media:clipboard-paste-request');
  assert.ok(pasteRequest, 'deve usar a colagem quando não houve handoff');
  assert.equal(pasteRequest.request.file.fileName, 'card-p1.png');
  assert.deepEqual(focusCalls, ['mensagem']);
});

test('falha reportada pelo main é propagada como erro da inserção', async () => {
  const { context, state } = loadInsertHarness({ mediaAttached: true });
  state.pasteSucceeds = false;
  vm.runInContext(`
    attachFileThroughMenu = () => Promise.resolve({ clicked: false, handed: false });
  `, context);

  await assert.rejects(
    vm.runInContext('insertMediaInComposer(__payload)', context),
    /Falha simulada ao colar/,
  );
});

test('colagem sem confirmação visual termina sem bloquear nem repetir o anexo', async () => {
  const { context, state, sent, consoleEntries } = loadInsertHarness({ mediaAttached: true });
  state.changeSignatureOnPaste = false;
  vm.runInContext(`
    attachFileThroughMenu = () => Promise.resolve({ clicked: false, handed: false });
  `, context);

  await vm.runInContext('insertMediaInComposer(__payload)', context);
  assert.ok(sent.some(({ channel }) => channel === 'media:clipboard-paste-request'));
  assert.ok(
    consoleEntries.some(([, message]) => String(message).includes('não confirmou a alteração')),
    'o console deve avisar quando não há confirmação visual da colagem',
  );
});

function loadAttachInputHarness(accept, addButtonLabel = '') {
  class HTMLInputElement {
    constructor() {
      this.type = 'file';
      this.accept = accept;
      this.multiple = true;
      this.isConnected = true;
    }

    getAttribute(name) {
      return name === 'accept' ? accept : null;
    }

    click() {}

    dispatchEvent() {}
  }
  const input = new HTMLInputElement();
  const addButton = addButtonLabel ? {
    isConnected: true,
    disabled: false,
    textContent: '',
    getAttribute: (name) => (name === 'aria-label' ? addButtonLabel : null),
    getClientRects: () => [1],
    closest: () => null,
    click: () => input.click(),
  } : null;
  class File {
    constructor(_parts, name, options) {
      this.name = name;
      this.type = options.type;
    }
  }
  class DataTransfer {
    constructor() {
      const files = [];
      this.items = { add: (file) => files.push(file) };
      this.files = files;
    }
  }
  const context = vm.createContext({
    require: () => ({
      contextBridge: { executeInMainWorld() {} },
      ipcRenderer: { on() {}, removeListener() {}, send() {} },
      webFrame: { executeJavaScript: async () => undefined },
    }),
    process: { isMainFrame: false },
    location: { origin: 'https://web.whatsapp.com' },
    window: { addEventListener() {} },
    document: {
      readyState: 'loading',
      querySelector: () => null,
      querySelectorAll: (selector) => (
        selector === 'input[type="file"]'
          ? [input]
          : addButton && selector.includes('aria-label') && selector.includes(addButtonLabel)
            ? [addButton]
            : []
      ),
    },
    console: { error() {}, log() {}, warn() {}, info() {} },
    HTMLInputElement,
    File,
    DataTransfer,
    Event: class Event {},
    atob: () => 'x',
    setTimeout,
    clearTimeout,
  });
  vm.runInNewContext(preloadSource, context);
  return context;
}

test('fallback de anexo ignora input incompatível e devolve diagnóstico', async () => {
  const context = loadAttachInputHarness('application/pdf');
  const outcome = await vm.runInContext(`attachInMainWorld({
    hasAttachedMedia: true,
    patterns: ['fotos?'],
    files: [{ fileName: 'card-p1.png', mimeType: 'image/png', base64: 'eA==' }],
  })`, context);

  assert.equal(outcome.handed, false);
  assert.deepEqual(JSON.parse(JSON.stringify(outcome.inputDiagnostic)), {
    connectedFileInputs: 1,
    accepts: ['application/pdf'],
    fileTypes: ['image/png'],
  });
});

test('fallback de anexo usa input que aceita a imagem', async () => {
  const context = loadAttachInputHarness('image/*');
  const outcome = await vm.runInContext(`attachInMainWorld({
    hasAttachedMedia: true,
    patterns: ['fotos?'],
    files: [{ fileName: 'card-p1.png', mimeType: 'image/png', base64: 'eA==' }],
  })`, context);

  assert.equal(outcome.handed, true);
  assert.equal(outcome.inputAccept, 'image/*');
  assert.equal(outcome.inputSource, 'compatible-input-fallback');
});

test('teste file-input encontra o botão aria-label Adicionar arquivo', async () => {
  const context = loadAttachInputHarness('image/*', 'Adicionar arquivo');
  const outcome = await vm.runInContext(`attachInMainWorld({
    hasAttachedMedia: true,
    onlyAddFileButton: true,
    patterns: ['fotos?'],
    files: [{ fileName: 'card-p1.png', mimeType: 'image/png', base64: 'eA==' }],
  })`, context);

  assert.equal(outcome.handed, true);
  assert.equal(outcome.inputSource, 'intercepted-click');
});

test('arquivo entregue sem confirmação visual não dispara uma segunda tentativa duplicada', async () => {
  const { context, sent } = loadInsertHarness({ mediaAttached: false });
  vm.runInContext(`
    globalThis.__dispatched = [];
    document.querySelector('#main').dispatchEvent = (event) => {
      globalThis.__dispatched.push(event.constructor.name);
    };
    globalThis.atob = () => 'x';
    globalThis.File = class {};
    globalThis.DataTransfer = class { constructor() { this.items = { add() {} }; } };
    globalThis.ClipboardEvent = class ClipboardEvent {};
    globalThis.DragEvent = class DragEvent {};
    testCalls.push('menu-sem-previa');
    attachFileThroughMenu = () => {
      testCalls.push('composer');
      return Promise.resolve({ clicked: true, handed: true });
    };
    let previewChecks = 0;
    findMediaPreview = () => {
      previewChecks += 1;
      return previewChecks > 1 ? testScope : null;
    };
  `, context);

  await vm.runInContext('insertMediaInComposer(__payload)', context);

  assert.equal(
    vm.runInContext('__dispatched.length', context),
    0,
    'não deve disparar paste/drop se o arquivo já foi entregue ao input do WhatsApp',
  );
});

test('confirma mídia adicionada ao editor existente pela mudança da assinatura do compositor', async () => {
  const { context, state, consoleEntries, sent } = loadInsertHarness({ mediaAttached: false });
  vm.runInContext(`
    findMediaPreview = () => null;
    findAttachedMediaScope = () => null;
    attachFileThroughMenu = () => {
      testState.signature = 'midia-inicial|card-novo';
      return Promise.resolve({ clicked: true, handed: true });
    };
  `, context);

  await vm.runInContext('insertMediaInComposer(__payload)', context);

  assert.equal(state.signature, 'midia-inicial|card-novo');
  assert.equal(sent.some(({ channel }) => channel === 'media:clipboard-paste-request'), false);
  assert.ok(
    consoleEntries.some(([, message]) => String(message).includes('Alteração na mídia detectada')),
    'deve registrar que a alteração do editor confirmou a inserção sem testid de prévia',
  );
});

test('teste file-input usa o botão Adicionar arquivo da prévia', async () => {
  const { context, calls, state } = loadInsertHarness({ mediaAttached: true });
  vm.runInContext(`
    attachFileThroughMenu = (_type, _files, options) => {
      testCalls.push('file-button:' + String(options.onlyAddFileButton));
      testState.signature = 'midia-inicial|card-novo';
      return Promise.resolve({ handed: true, clicked: true });
    };
  `, context);

  await vm.runInContext(
    'insertMediaInComposer({ ...__payload, insertionMethod: "file-input" })',
    context,
  );

  assert.deepEqual(calls, ['file-button:true']);
  assert.equal(state.signature, 'midia-inicial|card-novo');
});

