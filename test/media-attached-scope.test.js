'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const preloadSource = fs.readFileSync(
  path.join(__dirname, '../src/whatsapp-preload.js'),
  'utf8',
);

function mediaElement(tagName, attributes = {}, textContent = '') {
  return {
    tagName,
    parentElement: null,
    textContent,
    getAttribute: (name) => attributes[name] || null,
    querySelectorAll: () => [],
  };
}

function mediaItem(testId, child, textContent = '') {
  const item = mediaElement('DIV', { 'data-testid': testId }, textContent);
  child.parentElement = item;
  item.querySelectorAll = (selector) => (
    selector === 'img, video' ? [child] : []
  );
  item.closest = () => null;
  return item;
}

// O WhatsApp Web mantém um auxiliar `data-testid="media-url-provider"` no #main
// mesmo quando não há nenhuma imagem anexada. O teste simula esse cenário com
// um seletor genérico antigo, que não deve mais ser usado para detectar prévia.
function createHarness() {
  const state = { preview: null, addFileButton: null, externalAddFileButton: null };
  const calls = [];
  const sent = [];
  const provider = {
    tagName: 'DIV',
    getAttribute: (name) => (name === 'data-testid' ? 'media-url-provider' : null),
  };
  const footer = {
    querySelector: (selector) => (selector.includes('[data-testid*="media"]') ? provider : null),
  };
  const root = {
    querySelector: (selector) => (selector === 'footer' ? footer : null),
    closest: () => null,
    querySelectorAll: (selector) => {
      if (selector.includes('aria-label') && state.addFileButton) return [state.addFileButton];
      return [];
    },
  };
  const payload = {
    mediaType: 'image',
    files: [{ fileName: 'card-p1.png', mimeType: 'image/png', fileBase64: 'aGVsbG8=' }],
    content: '',
  };

  const context = vm.createContext({
    require: () => ({
      contextBridge: { executeInMainWorld() {} },
      ipcRenderer: {
        on() {},
        removeListener() {},
        send: (channel, request) => sent.push({ channel, request }),
      },
      webFrame: { executeJavaScript: async () => undefined },
    }),
    process: { isMainFrame: false },
    location: { origin: 'https://web.whatsapp.com' },
    window: { addEventListener() {} },
    document: {
      readyState: 'loading',
      querySelector: (selector) => (selector === '#main' ? root : null),
      querySelectorAll: (selector) => (
        selector.includes('aria-label') && state.externalAddFileButton
          ? [state.externalAddFileButton]
          : []
      ),
    },
    console: { error() {}, log() {} },
    setTimeout,
    clearTimeout,
    testState: state,
    testCalls: calls,
    testRoot: root,
    testPayload: payload,
  });

  vm.runInNewContext(preloadSource, context);
  vm.runInContext(`
    logQuickDebug = () => {};
    delay = async () => {};
    findMediaPreview = () => testState.preview;
    findComposer = () => null;
    waitForElement = async (getElement) => getElement();
    describeMediaEditor = () => ({});
    findSendButton = () => ({});
    attachFileThroughMenu = () => {
      testCalls.push('composer');
      testState.preview = { tagName: 'DIV', closest: () => null };
      return Promise.resolve({ clicked: true, handed: true });
    };
  `, context);

  return { context, state, calls, sent, root };
}

test('media-url-provider não é tratado como mídia anexada', () => {
  const { context } = createHarness();
  assert.equal(vm.runInContext('findAttachedMediaScope(testRoot)', context), null);
});

test('sem prévia real, o card entra pelo menu de anexar e nunca pelo Ctrl+V', async () => {
  const { context, calls, sent } = createHarness();
  await vm.runInContext('insertMediaInComposer(testPayload)', context);
  assert.deepEqual(calls, ['composer']);
  assert.equal(sent.some(({ channel }) => channel === 'media:clipboard-paste-request'), false);
});

test('com prévia real, a colagem no campo de legenda continua disponível', () => {
  const { context, state } = createHarness();
  const preview = { tagName: 'DIV', closest: () => preview };
  state.preview = preview;
  assert.equal(vm.runInContext('findAttachedMediaScope(testRoot)', context), preview);
});

test('sensor informa quantas imagens há no álbum anexado', () => {
  const { context, state } = createHarness();
  const cells = [
    mediaItem('media-album-grid-cell-1', mediaElement('IMG')),
    mediaItem('media-album-grid-cell-2', mediaElement('IMG')),
    mediaItem('media-album-grid-cell-3', mediaElement('IMG')),
  ];
  state.preview = {
    tagName: 'DIV',
    closest: () => null,
    querySelectorAll: (selector) => (
      selector.includes('media-album-grid-cell') ? cells : []
    ),
  };

  assert.deepEqual(
    JSON.parse(JSON.stringify(vm.runInContext('getMediaAttachmentStatus(testRoot)', context))),
    {
      known: true,
      attached: true,
      count: 3,
      imageCount: 3,
      videoCount: 0,
      source: 'album-grid',
    },
  );
});

test('método por marcadores conta imagens e vídeos e ignora documentos', () => {
  const { context, state } = createHarness();
  const cells = [
    mediaItem('media-album-grid-cell-1', mediaElement('IMG')),
    mediaItem('media-album-grid-cell-2', mediaElement('VIDEO')),
    mediaItem('media-album-grid-cell-3', mediaElement('IMG'), 'contrato.pdf'),
  ];
  state.preview = {
    tagName: 'DIV',
    closest: () => null,
    querySelectorAll: (selector) => (
      selector.includes('media-album-grid-cell') ? cells : []
    ),
  };

  assert.deepEqual(
    JSON.parse(JSON.stringify(vm.runInContext(
      'getMediaAttachmentStatus(testRoot, "media-testid")',
      context,
    ))),
    {
      known: true,
      attached: true,
      count: 2,
      imageCount: 1,
      videoCount: 1,
      source: 'media-testid',
    },
  );
});

test('método por blob conta imagens e vídeos, ignorando imagens de documentos', () => {
  const { context, state } = createHarness();
  const video = mediaElement('VIDEO');
  const videoSource = mediaElement('SOURCE', { src: 'blob:video-1' });
  video.querySelectorAll = (selector) => (selector === 'source' ? [videoSource] : []);
  const images = [
    mediaElement('IMG', { src: 'blob:imagem-1' }),
    video,
    mediaElement('IMG', { src: 'blob:icone-pdf.pdf' }),
  ];
  state.preview = {
    tagName: 'DIV',
    closest: () => null,
    querySelectorAll: (selector) => (
      selector.includes('img[src^="blob:"]') ? images : []
    ),
  };

  assert.deepEqual(
    JSON.parse(JSON.stringify(vm.runInContext(
      'getMediaAttachmentStatus(testRoot, "blob-image")',
      context,
    ))),
    {
      known: true,
      attached: true,
      count: 2,
      imageCount: 1,
      videoCount: 1,
      source: 'blob-image',
    },
  );
});

test('prévia identificada como documento não entra na contagem de mídia', () => {
  const { context, state } = createHarness();
  const documentPreview = mediaElement(
    'DIV',
    { 'data-testid': 'document-preview' },
    'Contrato',
  );
  const documentImage = mediaElement('IMG', { src: 'blob:preview-documento' });
  documentImage.parentElement = documentPreview;
  documentImage.closest = (selector) => (
    selector.includes('document') ? documentPreview : null
  );
  state.preview = {
    tagName: 'DIV',
    closest: () => null,
    querySelectorAll: (selector) => (
      selector.includes('img[src^="blob:"]') ? [documentImage] : []
    ),
  };

  assert.deepEqual(
    JSON.parse(JSON.stringify(vm.runInContext(
      'getMediaAttachmentStatus(testRoot, "blob-image")',
      context,
    ))),
    {
      known: false,
      attached: true,
      count: null,
      imageCount: null,
      videoCount: null,
      source: 'blob-image',
      reason: 'image-video-elements-not-found',
    },
  );
});

test('método por blob reconhece prévia de mídia em background-image', () => {
  const { context, state } = createHarness();
  const previewImage = mediaElement(
    'DIV',
    { style: 'background-image: url("blob:https://web.whatsapp.com/id")' },
  );
  state.preview = {
    tagName: 'DIV',
    closest: () => null,
    querySelectorAll: (selector) => (
      selector.includes('[style*="blob:"]') ? [previewImage] : []
    ),
  };

  assert.deepEqual(
    JSON.parse(JSON.stringify(vm.runInContext(
      'getMediaAttachmentStatus(testRoot, "blob-image")',
      context,
    ))),
    {
      known: true,
      attached: true,
      count: 1,
      imageCount: 1,
      videoCount: 0,
      source: 'blob-image',
    },
  );
  assert.deepEqual(
    JSON.parse(JSON.stringify(vm.runInContext('getMediaAttachmentStatus(testRoot)', context))),
    {
      known: true,
      attached: true,
      count: 1,
      imageCount: 1,
      videoCount: 0,
      source: 'media-elements',
    },
  );
});

test('sensor informa quando a contagem não pode ser identificada', () => {
  const { context } = createHarness();
  assert.deepEqual(
    JSON.parse(JSON.stringify(vm.runInContext('getMediaAttachmentStatus(testRoot)', context))),
    {
      known: false,
      attached: false,
      count: null,
      imageCount: null,
      videoCount: null,
      source: 'auto',
      reason: 'attachment-editor-not-detected',
    },
  );
});

test('botão Adicionar arquivo encontra a área de mídia sem assumir quantidade', () => {
  const { context, state, root } = createHarness();
  state.addFileButton = {
    disabled: false,
    parentElement: null,
    getAttribute: (name) => {
      if (name === 'aria-label') return 'Adicionar arquivo';
      if (name === 'aria-disabled') return 'false';
      return null;
    },
    getClientRects: () => [1],
    closest: () => null,
  };

  assert.ok(vm.runInContext('findAttachedMediaScope(testRoot)', context));
  assert.deepEqual(
    JSON.parse(JSON.stringify(vm.runInContext('getMediaAttachmentStatus(testRoot)', context))),
    {
      known: false,
      attached: true,
      count: null,
      imageCount: null,
      videoCount: null,
      source: 'auto',
      reason: 'image-video-elements-not-found',
    },
  );
});

test('método pelo botão Adicionar arquivo conta imagens e vídeos no editor ativo', () => {
  const { context, state, root } = createHarness();
  const photo = mediaElement('IMG');
  const video = mediaElement('VIDEO');
  const mediaArea = mediaElement('DIV');
  mediaArea.querySelectorAll = (selector) => (
    selector.includes('img, video') ? [photo, video] : []
  );
  state.addFileButton = {
    disabled: false,
    parentElement: mediaArea,
    getAttribute: (name) => {
      if (name === 'aria-label') return 'Adicionar arquivo';
      if (name === 'aria-disabled') return 'false';
      return null;
    },
    getClientRects: () => [1],
    closest: () => null,
  };
  mediaArea.parentElement = root;
  root.querySelectorAll = (selector) => (
    selector.includes('aria-label') ? [state.addFileButton] : []
  );

  assert.deepEqual(
    JSON.parse(JSON.stringify(vm.runInContext(
      'getMediaAttachmentStatus(testRoot, "add-file-button")',
      context,
    ))),
    {
      known: true,
      attached: true,
      count: 2,
      imageCount: 1,
      videoCount: 1,
      source: 'add-file-button',
    },
  );
});

test('encontra o botão e a mídia quando a prévia está fora de #main', () => {
  const { context, state, root } = createHarness();
  const photo = mediaElement('IMG', { src: 'blob:imagem' });
  const video = mediaElement('VIDEO', { src: 'blob:video' });
  const mediaArea = mediaElement('DIV');
  mediaArea.querySelectorAll = (selector) => (
    selector.includes('img[src^="blob:"]') || selector.includes('img, video')
      ? [photo, video]
      : []
  );
  mediaArea.parentElement = root;
  state.externalAddFileButton = {
    disabled: false,
    parentElement: mediaArea,
    getAttribute: (name) => {
      if (name === 'aria-label') return 'Adicionar arquivo';
      if (name === 'aria-disabled') return 'false';
      return null;
    },
    getClientRects: () => [1],
    closest: () => null,
  };

  assert.equal(vm.runInContext('findAttachedMediaScope(testRoot)', context), mediaArea);
  assert.deepEqual(
    JSON.parse(JSON.stringify(vm.runInContext(
      'getMediaAttachmentStatus(testRoot, "blob-image")',
      context,
    ))),
    {
      known: true,
      attached: true,
      count: 2,
      imageCount: 1,
      videoCount: 1,
      source: 'blob-image',
    },
  );
});

test('com imagem já anexada, o card entra pelo input de arquivo como nas mensagens rápidas', async () => {
  const { context, calls, sent } = createHarness();
  vm.runInContext(`
    testState.cells = [];
    testState.scope = {
      tagName: 'DIV',
      closest: () => null,
      querySelectorAll: () => testState.cells,
    };
    testState.preview = testState.scope;
    attachFileThroughMenu = (mediaType, files, options) => {
      testCalls.push('attach:' + String(options.hasAttachedMedia));
      testState.cells = [{ getAttribute: () => 'media-album-grid-cell-novo' }];
      return Promise.resolve({ clicked: true, handed: true });
    };
  `, context);

  await vm.runInContext('insertMediaInComposer(testPayload)', context);

  assert.deepEqual(calls, ['attach:true']);
  assert.equal(sent.some(({ channel }) => channel === 'media:clipboard-paste-request'), false);
});
