formats))
        .join('');
      // Uma citação vazia não deve virar conteúdo apenas por causa do "> ".
      if (line.quote) return body.trim() ? `> ${body}` : '';
      return body;
    }).join('\n');
  }

  const api = {
    applyMarkers,
    parseInline,
    parseText,
    sameFormats,
    serializeLines,
  };

  root.WhatsAppFormat = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
}(typeof globalThis !== 'undefined' ? globalThis : this));
const { contextBridge, ipcRenderer, webFrame } = require('electron');

if (process.isMainFrame && location.origin === 'https://web.whatsapp.com') {
  contextBridge.executeInMainWorld({
    func: (activate) => {
      const NativeNotification = window.Notification;
      window.Notification = new Proxy(NativeNotification, {
        construct(target, args, newTarget) {
          const notification = Reflect.construct(target, args, newTarget);
          notification.addEventListener('click', () => activate(), { capture: true });
          return notification;
        },
      });
    },
    args: [() => ipcRenderer.send('notification:clicked')],
  });
}

const STYLE_ID = 'wa-desktop-tools-style';
const CONTEXT_STYLE_ID = 'wa-desktop-tools-context-style';
const QUICK_MENU_ID = 'wa-desktop-quick-menu';
const QUICK_TOGGLE_ID = 'wa-desktop-quick-toggle';
const TRANSCRIBE_ATTRIBUTE = 'data-wa-transcribe';
const TRANSCRIPT_CARD_ATTRIBUTE = 'data-wa-transcript-card';
const BARCODE_TOOLBAR_ID = 'wa-desktop-barcode-toolbar';
const BARCODE_BUTTON_ID = 'wa-desktop-barcode-button';
const BARCODE_COPY_BUTTON_ID = 'wa-desktop-barcode-copy-button';
const BARCODE_LABEL = 'Ler e Inserir no pedido';
const BARCODE_COPY_LABEL = 'Ler código de barras';
const TOAST_ID = 'wa-desktop-quick-toast';
const TRANSCRIBE_ERROR_MESSAGE = 'Não foi possível transcrever este áudio.';
const MAX_AUDIO_BYTES = 16 * 1024 * 1024;
const TYPE_LABELS = {
  text: 'TXT',
  audio: 'AUD',
  image: 'IMG',
  video: 'VID',
  document: 'PDF',
};
const TYPE_NAMES = {
  text: 'Texto',
  audio: 'Áudio',
  image: 'Imagem',
  video: 'Vídeo',
  document: 'Documento',
};

let started = false;
let scanTimer;
let conversationTitleTimer;
let activeConversationIdentity;
let pendingConversationIdentity;
let ignoredConversationMessageKey;
let quickToggle;
let quickMenu;
let quickSearch;
let quickCategory;
let quickList;
let quickStatus;
let quickMessages = [];
let quickInsertQueue = Promise.resolve();
const quickThumbCache = new Map();
let toastTimer;
let barcodeToken = '';
let barcodeTimer;
let barcodeMode = 'order';

function logQuickDebug(event, details) {
  try {
    ipcRenderer.send('quick-message:debug', { event, at: new Date().toISOString(), ...details });
  } catch {
    // Diagnóstico nunca deve interromper o envio.
  }
}

const STYLES = `
  #${QUICK_TOGGLE_ID}, #${QUICK_MENU_ID}, #${TOAST_ID}, #${BARCODE_TOOLBAR_ID}, #${BARCODE_BUTTON_ID}, #${BARCODE_COPY_BUTTON_ID}, [${TRANSCRIBE_ATTRIBUTE}], [${TRANSCRIPT_CARD_ATTRIBUTE}] {
    font-family: "Segoe UI", system-ui, -apple-system, Arial, sans-serif;
  }
  #${QUICK_TOGGLE_ID} {
    display: grid;
    align-self: center;
    flex: 0 0 auto;
    place-items: center;
    width: 40px;
    height: 40px;
    padding: 0;
    margin: 0;
    border: 0;
    border-radius: 50%;
    color: #128c7e;
    background: transparent;
    cursor: pointer;
  }
  #${QUICK_TOGGLE_ID}:hover {
    background: rgb(0 0 0 / 6%);
  }
  #${QUICK_TOGGLE_ID}.wa-quick-floating {
    position: fixed;
    left: 18px;
    bottom: 88px;
    z-index: 2147483000;
    border: 1px solid rgb(0 0 0 / 12%);
    background: #fff;
    box-shadow: 0 4px 16px rgb(0 0 0 / 18%);
  }
  #${QUICK_TOGGLE_ID}.wa-quick-floating:hover {
    background: #e8f5f1;
  }
  #${QUICK_TOGGLE_ID} svg {
    width: 21px;
    height: 21px;
    fill: currentColor;
  }
  #${QUICK_MENU_ID} {
    position: fixed;
    z-index: 2147483001;
    display: flex;
    flex-direction: column;
    width: min(390px, calc(100vw - 36px));
    max-height: min(70vh, 560px);
    overflow: hidden;
    border: 1px solid rgb(18 140 126 / 22%);
    border-radius: 12px;
    color: #122b23;
    background: #f5fbf8;
    box-shadow: 0 18px 48px rgb(16 90 76 / 22%);
  }
  #${QUICK_MENU_ID}[hidden],
  #${QUICK_TOGGLE_ID}[hidden] {
    display: none;
  }
  .wa-quick-head {
    display: flex;
    flex: 0 0 auto;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding: 13px 14px 10px;
    font-size: 14px;
    font-weight: 600;
  }
  .wa-quick-close {
    display: grid;
    place-items: center;
    width: 28px;
    height: 28px;
    padding: 0;
    border: 0;
    border-radius: 50%;
    color: #5f766f;
    background: transparent;
    cursor: pointer;
    font-size: 18px;
    line-height: 1;
  }
  .wa-quick-close:hover {
    background: rgb(18 140 126 / 12%);
  }
  .wa-quick-controls {
    display: grid;
    flex: 0 0 auto;
    gap: 7px;
    padding: 0 12px 9px;
  }
  .wa-quick-search,
  .wa-quick-category {
    width: 100%;
    height: 36px;
    padding: 0 10px;
    border: 1px solid rgb(18 140 126 / 22%);
    border-radius: 8px;
    outline: none;
    color: #122b23;
    background: #fff;
    font: inherit;
    font-size: 13px;
  }
  .wa-quick-search:focus,
  .wa-quick-category:focus {
    border-color: #128c7e;
    box-shadow: 0 0 0 3px rgb(18 140 126 / 12%);
  }
  .wa-quick-list {
    display: grid;
    flex: 1;
    align-content: start;
    gap: 2px;
    min-height: 60px;
    padding: 0 8px 8px;
    overflow: auto;
  }
  .wa-quick-item {
    display: flex;
    align-items: center;
    gap: 10px;
    width: 100%;
    padding: 8px 9px;
    border: 0;
    border-radius: 9px;
    color: #122b23;
    background: transparent;
    cursor: pointer;
    font: inherit;
    text-align: left;
  }
  .wa-quick-item:hover,
  .wa-quick-item:focus-visible {
    background: rgb(18 140 126 / 10%);
    outline: none;
  }
  .wa-quick-item:disabled {
    cursor: progress;
    opacity: .6;
  }
  .wa-quick-type {
    display: grid;
    flex: 0 0 auto;
    place-items: center;
    width: 34px;
    height: 34px;
    border-radius: 9px;
    color: #128c7e;
    background: rgb(18 140 126 / 12%);
    font-size: 9px;
    font-weight: 700;
    letter-spacing: .3px;
  }
  .wa-quick-type.is-image {
    overflow: hidden;
    background: rgb(18 140 126 / 10%);
  }
  .wa-quick-type.is-image img {
    display: block;
    width: 100%;
    height: 100%;
    object-fit: cover;
  }
  .wa-quick-item-text {
    display: grid;
    flex: 1;
    gap: 2px;
    min-width: 0;
  }
  .wa-quick-item-text strong {
    overflow: hidden;
    font-size: 13px;
    font-weight: 600;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .wa-quick-item-text span {
    overflow: hidden;
    color: #5f766f;
    font-size: 11px;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .wa-quick-empty {
    margin: 0;
    padding: 22px 12px;
    color: #5f766f;
    font-size: 12px;
    line-height: 1.45;
    text-align: center;
  }
  .wa-quick-status {
    flex: 0 0 auto;
    min-height: 16px;
    margin: 0;
    padding: 0 14px 11px;
    color: #5f766f;
    font-size: 11px;
    line-height: 1.35;
    overflow-wrap: anywhere;
  }
  .wa-quick-status.error {
    color: #c0392b;
  }
  #${TOAST_ID} {
    position: fixed;
    left: 50%;
    bottom: 24px;
    z-index: 2147483002;
    padding: 9px 14px;
    transform: translateX(-50%);
    border-radius: 8px;
    color: #fff;
    background: rgb(17 27 33 / 92%);
    box-shadow: 0 6px 20px rgb(0 0 0 / 24%);
    font-size: 12px;
    pointer-events: none;
  }
  #${BARCODE_TOOLBAR_ID} {
    position: fixed;
    top: 16px;
    left: 50%;
    z-index: 2147483003;
    transform: translateX(-50%);
    display: flex;
    align-items: center;
    gap: 8px;
  }
  #${BARCODE_BUTTON_ID}, #${BARCODE_COPY_BUTTON_ID} {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 10px 15px;
    border: 1px solid rgb(255 255 255 / 22%);
    border-radius: 999px;
    color: #fff;
    box-shadow: 0 6px 20px rgb(0 0 0 / 30%);
    cursor: pointer;
    white-space: nowrap;
    font-size: 13px;
    font-weight: 600;
  }
  #${BARCODE_BUTTON_ID} { background: #128c7e; }
  #${BARCODE_BUTTON_ID}:hover { background: #0e6e63; }
  #${BARCODE_COPY_BUTTON_ID} { background: #37474f; }
  #${BARCODE_COPY_BUTTON_ID}:hover { background: #263238; }
  #${BARCODE_BUTTON_ID}:disabled, #${BARCODE_COPY_BUTTON_ID}:disabled { cursor: progress; opacity: .75; }
  [${TRANSCRIBE_ATTRIBUTE}] {
    display: flex;
    flex-direction: column;
    gap: 6px;
    margin-top: 6px;
  }
  .wa-transcribe-button {
    display: inline-flex;
    align-self: flex-start;
    align-items: center;
    gap: 6px;
    padding: 2px 0;
    border: 0;
    color: #027eb5;
    background: transparent;
    cursor: pointer;
    font: inherit;
    font-size: 12.5px;
    font-weight: 500;
  }
  .wa-transcribe-button:hover {
    text-decoration: underline;
  }
  .wa-transcribe-button:disabled {
    cursor: progress;
    opacity: .75;
  }
  .wa-transcribe-spinner {
    width: 12px;
    height: 12px;
    border: 2px solid currentColor;
    border-right-color: transparent;
    border-radius: 50%;
    animation: wa-tools-spin .8s linear infinite;
  }
  .wa-transcribe-error {
    margin: 0;
    color: #c0392b;
    font-size: 12px;
    line-height: 1.4;
  }
  [${TRANSCRIPT_CARD_ATTRIBUTE}] {
    padding: 8px 10px;
    border-radius: 8px;
    background: rgb(0 0 0 / 5%);
  }
  .wa-transcript-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    margin-bottom: 4px;
  }
  .wa-transcript-head strong {
    color: #667781;
    font-size: 10px;
    font-weight: 700;
    letter-spacing: .4px;
    text-transform: uppercase;
  }
  .wa-transcript-copy {
    padding: 0;
    border: 0;
    color: #027eb5;
    background: transparent;
    cursor: pointer;
    font: inherit;
    font-size: 11px;
    font-weight: 600;
  }
  .wa-transcript-copy:hover {
    text-decoration: underline;
  }
  .wa-transcript-text {
    margin: 0;
    color: inherit;
    font-size: 13px;
    line-height: 1.45;
    overflow-wrap: anywhere;
    white-space: pre-wrap;
  }
  @keyframes wa-tools-spin {
    to { transform: rotate(360deg); }
  }
  body.dark #${QUICK_MENU_ID},
  body.dark .wa-quick-search,
  body.dark .wa-quick-category {
    border-color: rgb(37 211 102 / 22%);
    color: #e6f2ed;
    background: #14251f;
  }
  body.dark #${QUICK_TOGGLE_ID} {
    color: #25d366;
  }
  body.dark #${QUICK_TOGGLE_ID}.wa-quick-floating {
    border-color: rgb(37 211 102 / 22%);
    background: #14251f;
  }
  body.dark #${QUICK_TOGGLE_ID}:hover,
  body.dark .wa-quick-item:hover,
  body.dark .wa-quick-item:focus-visible,
  body.dark .wa-quick-close:hover {
    background: rgb(37 211 102 / 12%);
  }
  body.dark .wa-quick-item {
    color: #e6f2ed;
  }
  body.dark .wa-quick-item-text span,
  body.dark .wa-quick-empty,
  body.dark .wa-quick-status,
  body.dark .wa-transcript-head strong {
    color: #8aa79c;
  }
  body.dark .wa-quick-type {
    color: #25d366;
    background: rgb(37 211 102 / 15%);
  }
  body.dark .wa-quick-type.is-image {
    background: rgb(37 211 102 / 10%);
  }
  body.dark .wa-transcribe-button,
  body.dark .wa-transcript-copy {
    color: #53bdeb;
  }
  body.dark [${TRANSCRIPT_CARD_ATTRIBUTE}] {
    background: rgb(255 255 255 / 7%);
  }
  @media (max-width: 640px) {
    #${QUICK_TOGGLE_ID}.wa-quick-floating {
      left: 12px;
      bottom: 78px;
    }
    #${QUICK_MENU_ID} {
      max-height: 72vh;
    }
  }
`;

const CONTEXT_STYLE = `
  img, canvas, video, [role="img"], picture, svg {
    user-select: auto !important;
    -webkit-user-select: auto !important;
    -moz-user-select: auto !important;
    -webkit-user-drag: auto !important;
    -khtml-user-drag: auto !important;
    pointer-events: auto !important;
  }
  body {
    user-select: auto !important;
    -webkit-user-select: auto !important;
    -moz-user-select: auto !important;
  }
`;

function delay(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

function injectStyles() {
  if (document.getElementById(STYLE_ID)) {
    injectContextStyle();
    return;
  }
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = STYLES;
  (document.head || document.documentElement).append(style);
  injectContextStyle();
}

function injectContextStyle() {
  if (document.getElementById(CONTEXT_STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = CONTEXT_STYLE_ID;
  style.textContent = CONTEXT_STYLE;
  (document.head || document.documentElement).append(style);
}

function enableContextMenu() {
  injectContextStyle();
}

function findConversationRoot() {
  return document.querySelector('#main');
}

function getConversationTitle() {
  const root = findConversationRoot();
  if (!root) return '';
  const titleNode = root.querySelector('header span[dir="auto"]')
    || root.querySelector('header [dir="auto"]');
  return (titleNode?.getAttribute('title') || titleNode?.textContent || '').trim().slice(0, 255);
}

function getConversationIdentity() {
  const root = findConversationRoot();
  if (!root) return { title: '', messageKey: '' };
  const titleNode = root.querySelector('header span[dir="auto"]')
    || root.querySelector('header [dir="auto"]');
  const title = (titleNode?.getAttribute('title') || titleNode?.textContent || '').trim().slice(0, 255);
  const message = root.querySelector('.message-in[data-id], .message-out[data-id], [data-id]');
  const match = (message?.getAttribute('data-id') || '').match(/^(?:true|false)_([^_]+)_[^_]+$/);
  return { title, messageKey: match ? match[1] : '' };
}

function scanConversationTitle() {
  const identity = getConversationIdentity();
  if (!activeConversationIdentity) {
    activeConversationIdentity = identity;
    return;
  }
  if (identity.title === activeConversationIdentity.title) {
    if (!activeConversationIdentity.messageKey && identity.messageKey) {
      if (identity.messageKey === ignoredConversationMessageKey) {
        clearTimeout(conversationTitleTimer);
        pendingConversationIdentity = undefined;
        return;
      }
      activeConversationIdentity.messageKey = identity.messageKey;
    }
    if (
      !identity.messageKey
      || identity.messageKey === activeConversationIdentity.messageKey
    ) {
      clearTimeout(conversationTitleTimer);
      pendingConversationIdentity = undefined;
      return;
    }
  }
  if (
    identity.title === pendingConversationIdentity?.title
    && identity.messageKey === pendingConversationIdentity?.messageKey
  ) {
    return;
  }

  pendingConversationIdentity = identity;
  clearTimeout(conversationTitleTimer);
  conversationTitleTimer = setTimeout(() => {
    const currentIdentity = getConversationIdentity();
    const titleChanged = currentIdentity.title !== activeConversationIdentity.title;
    const hasSameTitleIdentityChange = currentIdentity.title === activeConversationIdentity.title
      && currentIdentity.messageKey
      && activeConversationIdentity.messageKey
      && currentIdentity.messageKey !== activeConversationIdentity.messageKey;
    if (!titleChanged && !hasSameTitleIdentityChange) {
      activeConversationIdentity = currentIdentity;
      pendingConversationIdentity = undefined;
      return;
    }
    if (titleChanged) {
      ignoredConversationMessageKey = activeConversationIdentity.messageKey
        || ignoredConversationMessageKey;
    } else {
      ignoredConversationMessageKey = undefined;
    }
    activeConversationIdentity = {
      title: currentIdentity.title,
      messageKey: titleChanged ? '' : currentIdentity.messageKey,
    };
    pendingConversationIdentity = undefined;
    ipcRenderer.send('conversation:changed', currentIdentity.title);
    scanConversationTitle();
  }, 350);
}

function findComposer(root = findConversationRoot()) {
  if (!root) return null;
  return root.querySelector('footer div[contenteditable="true"][role="textbox"]')
    || root.querySelector('footer div[contenteditable="true"]')
    || root.querySelector('div[contenteditable="true"][data-tab="10"]')
    || root.querySelector('footer [contenteditable="true"]');
}

function findAttachButton(root = findConversationRoot()) {
  const footer = root?.querySelector('footer');
  if (!footer) return null;
  const candidates = [
    footer.querySelector('button[aria-label="Anexar"]'),
    footer.querySelector('button[title="Anexar"]'),
    footer.querySelector('button[aria-label="Attach"]'),
    footer.querySelector('button[title="Attach"]'),
    footer.querySelector('[data-testid="attach-menu-plus"]'),
    footer.querySelector('[data-testid="clip"]'),
    footer.querySelector('[data-testid="plus"]'),
    footer.querySelector('span[data-icon="plus"]'),
    footer.querySelector('span[data-icon="attach-menu-plus"]'),
    footer.querySelector('span[data-icon="clip"]'),
    footer.querySelector('span[data-icon="attachment"]'),
  ];
  for (const candidate of candidates) {
    if (!candidate) continue;
    const button = candidate.closest('button, div[role="button"]') || candidate;
    if (button !== quickToggle && footer.contains(button)) return button;
  }
  return null;
}

function findEmojiButton(root = findConversationRoot()) {
  const footer = root?.querySelector('footer');
  if (!footer) return null;
  const candidates = [
    footer.querySelector('button[aria-label="Emojis"]'),
    footer.querySelector('button[aria-label="Emoji"]'),
    footer.querySelector('button[title="Emojis"]'),
    footer.querySelector('button[title="Emoji"]'),
    footer.querySelector('button[aria-label*="moji" i]'),
    footer.querySelector('button[title*="moji" i]'),
    footer.querySelector('[data-testid="emoji-input"]'),
    footer.querySelector('[data-testid="emoji"]'),
    footer.querySelector('[data-testid="sticker"]'),
    footer.querySelector('span[data-icon="emoji"]'),
    footer.querySelector('span[data-icon="smiley"]'),
    footer.querySelector('span[data-icon="sticker"]'),
  ];
  for (const candidate of candidates) {
    if (!candidate) continue;
    const button = candidate.closest('button, div[role="button"]') || candidate;
    if (button !== quickToggle && footer.contains(button)) return button;
  }
  return null;
}

function findAttachSlot(root = findConversationRoot()) {
  const footer = root?.querySelector('footer');
  const attachButton = findAttachButton(root);
  if (!footer || !attachButton) return null;

  // O primeiro flex-row acima do anexar costuma ser o wrapper interno do próprio
  // botão; inserir ali faz o novo botão transbordar sob o emoji. Subimos até a
  // linha que também contém o emoji (ou o composer) para entrar no fluxo flex.
  const anchor = findEmojiButton(root) || findComposer(root);
  let container = attachButton.parentElement;
  let fallback = null;
  while (container && (container === footer || footer.contains(container))) {
    const style = getComputedStyle(container);
    if (style.display.includes('flex') && style.flexDirection.startsWith('row')) {
      let branch = attachButton;
      while (branch.parentElement && branch.parentElement !== container) {
        branch = branch.parentElement;
      }
      const slot = { container, branch };
      if (!anchor || container.contains(anchor)) return slot;
      if (!fallback) fallback = slot;
    }
    if (container === footer) break;
    container = container.parentElement;
  }
  return fallback;
}

function isElementDisabled(node) {
  return Boolean(node) && (
    node.disabled === true
    || node.getAttribute('aria-disabled') === 'true'
    || node.hasAttribute('disabled')
  );
}

function findSendButton(root = document) {
  if (!root) return null;
  const candidates = [
    root.querySelector('button[data-testid="send"]'),
    root.querySelector('[data-testid="send"]'),
    root.querySelector('span[data-icon="send"]')?.closest('button, div[role="button"]'),
    root.querySelector('[data-icon="send"]')?.closest('button, div[role="button"]'),
    [...root.querySelectorAll('button, div[role="button"]')].find((node) => (
      /^(send|enviar)$/i.test((node.getAttribute('aria-label') || '').trim())
    )),
  ];
  return candidates.find((node) => node && !isElementDisabled(node)) || null;
}

async function waitFor(predicate, timeout = 8000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (predicate()) return true;
    await delay(120);
  }
  return predicate();
}

async function waitForElement(getElement, timeout = 8000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const element = getElement();
    if (element) return element;
    await delay(120);
  }
  return getElement();
}

const COMPOSER_BLOCK_TAGS = new Set([
  'P', 'DIV', 'LI', 'BLOCKQUOTE', 'PRE', 'UL', 'OL', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6',
]);

function normalizeComposerText(value) {
  return String(value || '')
    .replace(/\u200b/g, '')
    .replace(/\r\n?/g, '\n')
    .trim();
}

// Reconstrói o texto do composer preservando as quebras de linha. O Lexical
// do WhatsApp Web representa cada linha como um bloco (normalmente <p>), e
// usar textContent concatenava as linhas e escondia perdas de Enter.
function composerPlainText(composer) {
  let text = '';
  const walk = (node) => {
    if (node.nodeType === 3) {
      text += node.nodeValue || '';
      return;
    }
    if (node.nodeType !== 1) return;
    if (node.tagName === 'BR') {
      text += '\n';
      return;
    }
    const block = COMPOSER_BLOCK_TAGS.has(node.tagName);
    if (block && text && !text.endsWith('\n')) text += '\n';
    for (const child of node.childNodes) walk(child);
    if (block && !text.endsWith('\n')) text += '\n';
  };
  for (const child of composer.childNodes) walk(child);
  return text.replace(/\u200b/g, '').replace(/\r\n?/g, '\n');
}

function comparableComposerText(value) {
  const normalized = String(value || '')
    .replace(/\u200b/g, '')
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.replace(/[ \t]+$/, ''))
    .join('\n');
  return normalized.replace(/^\n+|\n+$/g, '');
}

function composerText(composer) {
  return normalizeComposerText(composerPlainText(composer));
}

async function composerMatches(composer, text) {
  const expected = comparableComposerText(text);
  const current = () => comparableComposerText(composerPlainText(composer));
  if (!(await waitFor(() => current() === expected, 1500))) return false;
  // O editor pinta o DOM antes de estabilizar o estado interno; a checagem
  // final evita continuar com uma cópia parcialmente aplicada.
  await delay(120);
  return current() === expected;
}

async function clearComposer(composer) {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const selection = window.getSelection();
      const range = document.createRange();
      range.selectNodeContents(composer);
      selection.removeAllRanges();
      selection.addRange(range);
      document.execCommand('delete');
    } catch {
      // A seleção do editor pode não estar disponível; a limpeza direta abaixo cobre esse caso.
    }
    if (composerText(composer)) {
      composer.textContent = '';
      composer.dispatchEvent(new InputEvent('input', { bubbles: true }));
    }
    await delay(60);
    if (!composerText(composer)) return true;
  }
  return false;
}

// A colagem é o caminho que o Lexical (editor do WhatsApp) processa melhor:
// ele recebe text/plain e transforma cada Enter em um novo parágrafo.
async function pasteComposerText(composer, text) {
  try {
    const dataTransfer = new DataTransfer();
    dataTransfer.setData('text/plain', text);
    let event;
    try {
      event = new ClipboardEvent('paste', {
        bubbles: true,
        cancelable: true,
        clipboardData: dataTransfer,
      });
    } catch {
      event = new Event('paste', { bubbles: true, cancelable: true });
      Object.defineProperty(event, 'clipboardData', { value: dataTransfer });
    }
    composer.dispatchEvent(event);
    return true;
  } catch {
    return false;
  }
}

async function setComposerText(composer, text) {
  const expected = comparableComposerText(text);
  composer.focus();
  if (!(await clearComposer(composer))) {
    throw new Error('Não foi possível limpar o campo de texto do WhatsApp.');
  }
  if (!expected) return;

  if (await pasteComposerText(composer, text)) {
    if (await composerMatches(composer, text)) {
      composer.focus();
      return;
    }
  }

  if (composerText(composer) && !(await clearComposer(composer))) {
    throw new Error('Não foi possível limpar o campo de texto do WhatsApp.');
  }
  composer.focus();
  try {
    document.execCommand('insertText', false, text);
  } catch {
    // O editor pode recusar o comando; a inserção linha a linha abaixo cobre.
  }
  if (await composerMatches(composer, text)) {
    composer.focus();
    return;
  }

  if (composerText(composer) && !(await clearComposer(composer))) {
    throw new Error('Não foi possível limpar o campo de texto do WhatsApp.');
  }
  composer.focus();
  const lines = String(text).replace(/\r\n?/g, '\n').split('\n');
  for (let index = 0; index < lines.length; index += 1) {
    if (index) {
      try {
        document.execCommand('insertParagraph');
      } catch {
        composer.appendChild(document.createElement('br'));
      }
    }
    if (lines[index]) {
      try {
        document.execCommand('insertText', false, lines[index]);
      } catch {
        composer.appendChild(document.createTextNode(lines[index]));
      }
    }
  }
  composer.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }));
  if (!(await composerMatches(composer, text))) {
    throw new Error('Não foi possível preparar o texto no WhatsApp.');
  }
  composer.focus();
}

async function insertTextInComposer(text) {
  const root = findConversationRoot();
  const composer = findComposer(root);
  if (!root || !composer) throw new Error('Abra uma conversa no WhatsApp para inserir a mensagem.');
  const current = composerPlainText(composer).replace(/[ \t]+$/gm, '').replace(/\n+$/, '');
  const combined = current.trim()
    ? `${current}\n${text}`
    : text;
  await setComposerText(composer, combined);
  composer.focus();
}

function base64ToFile(base64, fileName, mimeType) {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return new File([bytes], fileName || 'arquivo', { type: mimeType || 'application/octet-stream' });
}

function findMediaPreview() {
  const editor = document.querySelector(
    '[data-testid="media-editor"], [data-testid="media-preview"], [data-testid="media-editor-modal"]',
  );
  if (editor) return editor;
  return [...document.querySelectorAll('[role="dialog"]')].find((dialog) => (
    dialog.querySelector('span[data-icon="send"], [data-testid="send"], [contenteditable="true"]')
  )) || null;
}

// Com uma imagem já anexada, a prévia aparece na tela junto do campo de
// mensagem (não é um modal que substitui o composer). Nesse estado o "+" do
// rodapé não funciona e o card precisa entrar por um Ctrl+V real no campo.
function findAttachedMediaScope(root = findConversationRoot()) {
  const editor = findMediaPreview();
  if (editor) return editor.closest('[role="dialog"]') || editor;
  if (!root) return null;
  const footer = root.querySelector('footer');
  if (!footer) return null;
  const attached = footer.querySelector(
    'img[src^="blob:"], img[src^="data:"], canvas, [data-testid*="media"], [data-testid*="preview"]',
  );
  return attached ? footer : null;
}

// Identifica a mídia atualmente montada no editor. Comparar essa assinatura
// antes/depois evita confundir um editor antigo com a confirmação de que o
// arquivo novo foi realmente aceito pelo WhatsApp.
function mediaEditorSignature(editor) {
  if (!editor) return '';
  const scope = editor.closest('[role="dialog"]') || editor;
  const sources = [...scope.querySelectorAll('img[src^="blob:"], img[src^="data:"]')]
    .map((node) => node.getAttribute('src'));
  const items = [...scope.querySelectorAll('[data-testid*="media-item"], [data-testid*="media-thumb"]')]
    .map((node) => `${node.getAttribute('data-testid')}:${node.getAttribute('data-id') || ''}`);
  const canvases = scope.querySelectorAll('canvas').length;
  return `${[...new Set([...sources, ...items])].sort().join('|')}|canvas:${canvases}`;
}

function findCaptionEditor(preview) {
  const captionSelector = '[data-testid="media-caption-input-container"]';
  const contentSelector = '[contenteditable="true"][role="textbox"], [contenteditable="true"]';
  const scopes = [];
  const dialog = preview?.closest('[role="dialog"]');
  if (dialog) scopes.push(dialog);
  if (preview) scopes.push(preview);
  for (const scope of scopes) {
    const exact = scope.querySelector(`${captionSelector} ${contentSelector}`)
      || scope.querySelector(captionSelector);
    if (exact) return exact;
  }
  for (const scope of scopes) {
    const editor = scope.querySelector(contentSelector);
    if (editor) return editor;
  }
  return document.querySelector(`${captionSelector} ${contentSelector}`)
    || document.querySelector(captionSelector)
    || null;
}

// A legenda do editor de mídia é um editor Lexical. Escrever em textContent
// não atualiza o estado interno (e o envio sai sem legenda). Eventos de teclado
// e de colagem sintéticos são o caminho que o Lexical realmente processa.
function dispatchEditorKey(editor, key, extra) {
  const options = {
    key,
    code: key,
    bubbles: true,
    cancelable: true,
    ...extra,
  };
  editor.dispatchEvent(new KeyboardEvent('keydown', options));
  editor.dispatchEvent(new KeyboardEvent('keyup', options));
}

async function clearCaptionEditor(editor) {
  editor.focus();
  dispatchEditorKey(editor, 'a', { code: 'KeyA', ctrlKey: true, keyCode: 65, which: 65 });
  await delay(40);
  dispatchEditorKey(editor, 'Backspace', { keyCode: 8, which: 8 });
  await waitFor(() => !composerText(editor), 800);
  return !composerText(editor);
}

// O Lexical concatena as linhas no DOM sem separador, então a conferência da
// legenda ignora espaços/quebras para não falhar em textos de várias linhas.
function captionText(value) {
  return String(value || '').replace(/\u200b/g, '').replace(/\s+/g, '');
}

async function captionMatches(editor, expected) {
  const wanted = captionText(expected);
  if (!(await waitFor(() => captionText(editor.textContent) === wanted, 1500))) return false;
  // O Lexical pinta o DOM antes de propagar o estado; a estabilidade evita
  // enviar o arquivo com a legenda ainda vazia no objeto de mídia.
  await delay(150);
  return captionText(editor.textContent) === wanted;
}

async function setCaptionText(editor, text) {
  const expected = normalizeComposerText(text);
  if (!expected) return true;
  if (captionText(editor.textContent) === captionText(expected)) return true;
  if (composerText(editor) && !(await clearCaptionEditor(editor))) return false;

  editor.focus();
  try {
    const dataTransfer = new DataTransfer();
    dataTransfer.setData('text/plain', text);
    editor.dispatchEvent(new ClipboardEvent('paste', {
      bubbles: true,
      cancelable: true,
      clipboardData: dataTransfer,
    }));
  } catch {
    // Alguns Chromium não permitem construir ClipboardEvent; o execCommand cobre.
  }
  if (await captionMatches(editor, expected)) return true;

  if (composerText(editor) && !(await clearCaptionEditor(editor))) return false;
  editor.focus();
  try {
    document.execCommand('insertText', false, text);
  } catch {
    return false;
  }
  return captionMatches(editor, expected);
}

// Os itens do menu de anexar são <button role="menuitem" aria-label="..."> no
// WhatsApp Web atual (o data-testid do WDSMenuItem sai como undefined). O
// rótulo define qual fluxo abre: "Fotos e vídeos" entrega a imagem ao editor
// de mídia; "Documento" marca o anexo como FILETYPE.DOCUMENT.
const ATTACH_MENU_ITEMS = {
  audio: {
    labels: [/^[áa]udio$/i, /^audio$/i],
  },
  image: {
    labels: [
      /fotos?\s*(?:e|&|and)\s*v[ií]deos?/i,
      /^fotos?$/i,
      /^v[ií]deos?$/i,
      /^photos?$/i,
      /^videos?$/i,
    ],
  },
  video: {
    labels: [
      /fotos?\s*(?:e|&|and)\s*v[ií]deos?/i,
      /^v[ií]deos?$/i,
      /^fotos?$/i,
      /^videos?$/i,
      /^photos?$/i,
    ],
  },
  document: {
    labels: [/^documento$/i, /^document$/i],
  },
};

// O WhatsApp roda scripts no mundo principal da página. Um patch de protótipo
// feito no mundo isolado do preload não alcança o input criado por
// createFilePicker, e o seletor nativo de arquivos acaba abrindo. Esta função
// é enviada via webFrame.executeJavaScript para rodar no mundo principal,
// interceptar o clique do input e entregar o arquivo ao onchange do WhatsApp.
async function attachInMainWorld({ patterns, files }) {
  const delay = (milliseconds) => new Promise((resolve) => {
    setTimeout(resolve, milliseconds);
  });
  async function waitFor(predicate, timeout) {
    const deadline = Date.now() + timeout;
    while (Date.now() < deadline) {
      if (predicate()) return true;
      await delay(120);
    }
    return predicate();
  }
  const matchers = (patterns || []).map((source) => new RegExp(source, 'i'));
  const itemSelector = 'button, [role="menuitem"], [role="button"]';
  const itemLabel = (node) => (node.getAttribute('aria-label') || node.textContent || '')
    .replace(/\s+/g, ' ')
    .trim();
  const matches = (node) => matchers.some((matcher) => matcher.test(itemLabel(node)));
  function findItem() {
    for (const scope of document.querySelectorAll('[role="menu"], [role="dialog"]')) {
      const item = [...scope.querySelectorAll(itemSelector)].find(matches);
      if (item) return item;
    }
    return [...document.querySelectorAll('[role="menuitem"]')].find(matches) || null;
  }
  function findAttachButton() {
    const footer = document.querySelector('#main footer') || document.querySelector('footer');
    if (!footer) return null;
    const candidates = [
      'button[aria-label="Anexar"]',
      'button[title="Anexar"]',
      'button[aria-label="Attach"]',
      'button[title="Attach"]',
      '[data-testid="attach-menu-plus"]',
      '[data-testid="clip"]',
      '[data-testid="plus"]',
      'span[data-icon="plus"]',
      'span[data-icon="attach-menu-plus"]',
      'span[data-icon="clip"]',
      'span[data-icon="attachment"]',
    ];
    for (const candidate of candidates) {
      const node = footer.querySelector(candidate);
      const button = node?.closest('button, div[role="button"]') || node;
      if (button) return button;
    }
    return null;
  }

  const builtFiles = (Array.isArray(files) ? files : []).map((entry) => {
    const binary = atob(entry.base64 || '');
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) {
      bytes[index] = binary.charCodeAt(index);
    }
    return new File([bytes], entry.fileName || 'arquivo', {
      type: entry.mimeType || 'application/octet-stream',
    });
  });
  if (!builtFiles.length) return { clicked: false, handed: false, label: null, multiple: null };

  // O patch precisa estar ativo antes de qualquer clique: no editor de mídia o
  // próprio botão de adicionar abre o seletor de arquivos diretamente.
  const proto = HTMLInputElement.prototype;
  const originalClick = proto.click;
  let handed = false;
  let inputMultiple = null;
  let label = null;
  function restore() {
    if (proto.click === interceptClick) proto.click = originalClick;
  }
  function interceptClick() {
    if (this instanceof HTMLInputElement && this.type === 'file' && this.isConnected) {
      handed = true;
      inputMultiple = this.multiple;
      restore();
      const dataTransfer = new DataTransfer();
      for (const file of builtFiles) dataTransfer.items.add(file);
      this.files = dataTransfer.files;
      this.dispatchEvent(new Event('change', { bubbles: true }));
      return undefined;
    }
    return originalClick.call(this);
  }
  proto.click = interceptClick;
  const clicked = new Set();
  try {
    if (!findItem()) {
      const openButton = findAttachButton();
      if (!openButton) return { clicked: false, handed: false, label: null, multiple: null };
      clicked.add(openButton);
      openButton.click();
      await waitFor(() => Boolean(findItem()) || handed, 2000);
    }
    // O botão pode abrir direto o seletor (handed) ou um menu com "Fotos e
    // vídeos"; cobre os dois caminhos sem clicar duas vezes no mesmo nó.
    for (let attempt = 0; attempt < 3 && !handed; attempt += 1) {
      const item = findItem();
      if (!item || clicked.has(item)) break;
      clicked.add(item);
      label = itemLabel(item);
      item.click();
      await waitFor(() => handed || Boolean(findItem() && !clicked.has(findItem())), 1500);
    }
    if (!handed) {
      const fallback = findAttachButton();
      if (fallback && !clicked.has(fallback)) {
        clicked.add(fallback);
        fallback.click();
        await waitFor(() => handed, 1500);
      }
    }
    await waitFor(() => handed, 2000);
  } finally {
    restore();
  }
  return { clicked: true, handed, label, multiple: inputMultiple };
}

function attachFileThroughMenu(mediaType, files) {
  const rule = ATTACH_MENU_ITEMS[mediaType];
  if (!rule) return Promise.resolve({ clicked: false, handed: false });
  const args = {
    patterns: rule.labels.map((pattern) => pattern.source),
    files: files.map((file) => ({
      fileName: file.fileName,
      mimeType: file.mimeType,
      base64: file.fileBase64,
    })),
  };
  if (!args.files.length) return Promise.resolve({ clicked: false, handed: false });
  const script = `(${attachInMainWorld.toString()})(${JSON.stringify(args)})`;
  return webFrame.executeJavaScript(script, true);
}

function describeMediaEditor(scope) {
  const root = scope || document;
  return {
    editorTestId: ['media-editor', 'media-preview', 'media-editor-modal']
      .find((id) => document.querySelector(`[data-testid="${id}"]`)) || null,
    scopedBlobImages: root.querySelectorAll('img[src^="blob:"]').length,
    documentBlobImages: document.querySelectorAll('img[src^="blob:"]').length,
    testIds: [...root.querySelectorAll('[data-testid]')]
      .map((node) => node.getAttribute('data-testid'))
      .filter((value) => /media|send|caption|attach/.test(value || ''))
      .slice(0, 24),
    toasts: [...document.querySelectorAll('[role="alert"], [data-testid*="toast"]')]
      .map((node) => (node.textContent || '').replace(/\s+/g, ' ').trim())
      .filter(Boolean)
      .slice(0, 3),
  };
}

// Um KeyboardEvent sintético com ctrlKey não dispara uma colagem de verdade no
// Chromium. O main escreve o PNG na área de transferência e chama
// webContents.paste(); aqui apenas focamos o campo e aguardamos o resultado.
async function pasteCardFromClipboard({ token, scope, initialSignature, files }) {
  for (const [index, file] of files.entries()) {
    const fileToken = `${token}:${index}`;
    // A prévia pode ser recriada a cada colagem; refoca o campo corrente.
    const target = findCaptionEditor(scope) || findComposer(findConversationRoot());
    if (!target) throw new Error('Não foi possível localizar o campo de mensagem com a imagem anexada.');
    target.focus();

    const result = await new Promise((resolve) => {
      function onDone(_event, payload) {
        if (!payload || payload.token !== fileToken) return;
        ipcRenderer.removeListener('media:clipboard-paste-done', onDone);
        resolve(payload);
      }
      ipcRenderer.on('media:clipboard-paste-done', onDone);
      ipcRenderer.send('media:clipboard-paste-request', {
        token: fileToken,
        file: {
          fileName: file.fileName,
          mimeType: file.mimeType,
          fileBase64: file.fileBase64,
        },
      });
    });

    if (!result.ok) {
      throw new Error(result.error || 'Não foi possível colar o card na mensagem.');
    }
  }
  const updated = await waitForElement(() => {
    const current = findAttachedMediaScope();
    if (!current) return null;
    return mediaEditorSignature(current) !== initialSignature ? current : null;
  }, 12000);
  if (!updated) throw new Error('O WhatsApp não adicionou o card às imagens já anexadas.');
}

async function insertMediaInComposer(payload, token) {
  const root = findConversationRoot();
  if (!root) throw new Error('Abra uma conversa no WhatsApp para inserir os arquivos.');
  const files = Array.isArray(payload.files) ? payload.files : [];
  if (!files.length) throw new Error('Não há arquivo para inserir nesta mensagem.');
  if (files.length > 1 && payload.mediaType !== 'image' && payload.mediaType !== 'video') {
    throw new Error('Este tipo de mídia não aceita vários arquivos.');
  }
  logQuickDebug('media-start', {
    mediaType: payload.mediaType,
    count: files.length,
    names: files.map((file) => file.fileName),
  });
  const isAlbum = files.length > 1;
  const previewTimeout = isAlbum ? 25000 : 12000;
  const readyTimeout = isAlbum ? 20000 : 6000;
  const composer = findComposer(root);

  // Já existe uma imagem anexada ao lado do campo de mensagem: o card entra
  // pela área de transferência com um Ctrl+V real no campo de legenda.
  const attachedScope = findAttachedMediaScope(root);
  if (attachedScope) {
    logQuickDebug('media-mode', { mode: 'clipboard-paste', hasAttachedMedia: true });
    await pasteCardFromClipboard({
      token: token || `local:${Date.now()}:${Math.random().toString(16).slice(2)}`,
      scope: attachedScope,
      initialSignature: mediaEditorSignature(attachedScope),
      files,
    });
    logQuickDebug('media-ready', {
      mediaType: payload.mediaType,
      expectedFiles: files.length,
      mode: 'clipboard-paste',
    });
    return;
  }
  logQuickDebug('media-mode', { mode: 'attach-menu', hasAttachedMedia: false });

  let preview = null;
  let attachOutcome = { clicked: false, handed: false };
  try {
    attachOutcome = await attachFileThroughMenu(payload.mediaType, files) || attachOutcome;
  } catch {
    attachOutcome = { clicked: false, handed: false };
  }
  logQuickDebug('attach', attachOutcome);
  if (attachOutcome.handed) {
    preview = await waitForElement(findMediaPreview, previewTimeout);
    if (!preview) throw new Error('O WhatsApp não abriu a pré-visualização do arquivo.');
  } else if (attachOutcome.clicked) {
    throw new Error('O WhatsApp não aceitou o arquivo pelo menu de anexar.');
  }
  if (!preview) {
    const dataTransfer = new DataTransfer();
    for (const filePayload of files) {
      dataTransfer.items.add(base64ToFile(
        filePayload.fileBase64,
        filePayload.fileName,
        filePayload.mimeType,
      ));
    }
    try {
      (composer || root).dispatchEvent(new ClipboardEvent('paste', {
        bubbles: true,
        cancelable: true,
        clipboardData: dataTransfer,
      }));
    } catch {
      // Alguns Chromium não permitem construir ClipboardEvent; o drop abaixo cobre esse caso.
    }
    preview = await waitForElement(findMediaPreview, 2500);
    if (!preview) {
      root.dispatchEvent(new DragEvent('drop', {
        bubbles: true,
        cancelable: true,
        dataTransfer,
      }));
      preview = await waitForElement(findMediaPreview, 7000);
    }
  }
  if (!preview) throw new Error('O WhatsApp não abriu a pré-visualização do arquivo.');
  logQuickDebug('preview', describeMediaEditor(preview?.closest('[role="dialog"]') || preview));
  await delay(600);

  // O editor de mídia pode não estar em um [role="dialog"]; nele o botão de
  // envio fica dentro do próprio contêiner da pré-visualização.
  const previewRoot = preview.closest('[role="dialog"]') || preview;
  // O botão só fica habilitado quando o WhatsApp termina de preparar o arquivo;
  // esperar aqui garante que o editor de legenda já montou. O clique de envio,
  // porém, nunca é disparado: o usuário revisa e envia manualmente.
  const readySendButton = await waitForElement(
    () => findSendButton(previewRoot) || findSendButton(document),
    readyTimeout,
  );
  if (!readySendButton) throw new Error('O WhatsApp não terminou de preparar o arquivo.');

  if (payload.content) {
    const caption = findCaptionEditor(preview);
    if (caption && !(await setCaptionText(caption, payload.content))) {
      throw new Error('Não foi possível preparar a legenda do arquivo no WhatsApp.');
    }
  }
  logQuickDebug('media-ready', {
    mediaType: payload.mediaType,
    expectedFiles: files.length,
  });
}

async function insertQuickMessage(templateId, onProgress) {
  const payload = await ipcRenderer.invoke('quick-message:guest-payload', templateId);
  const blocks = Array.isArray(payload?.blocks) ? payload.blocks.slice(0, 1) : [];
  if (!blocks.length) throw new Error('Esta mensagem rápida não tem conteúdo para inserir.');

  const block = blocks[0];
  onProgress?.(0, 1);
  logQuickDebug('insert-start', {
    mediaType: block.mediaType,
    fileCount: Array.isArray(block.files) ? block.files.length : 0,
  });
  try {
    if (block.mediaType === 'text') {
      if (typeof block.content !== 'string' || !block.content.trim()) {
        throw new Error('não há texto para inserir.');
      }
      await insertTextInComposer(block.content);
    } else {
      await insertMediaInComposer({
        mediaType: block.mediaType,
        files: Array.isArray(block.files) ? block.files : [],
        content: typeof block.content === 'string' ? block.content : '',
      });
    }
  } catch (error) {
    const detail = error instanceof Error && error.message ? error.message : 'falha desconhecida.';
    throw new Error(`Não foi possível inserir a mensagem: ${detail}`);
  }
  return payload;
}

function showToast(message) {
  clearTimeout(toastTimer);
  let toast = document.getElementById(TOAST_ID);
  if (!toast) {
    toast = document.createElement('div');
    toast.id = TOAST_ID;
    toast.setAttribute('role', 'status');
    document.body.append(toast);
  }
  toast.textContent = message;
  toast.hidden = false;
  toastTimer = setTimeout(() => {
    toast.hidden = true;
  }, 2800);
}

function normalizeSearch(value) {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLocaleLowerCase()
    .trim();
}

function filteredQuickMessages() {
  const search = normalizeSearch(quickSearch?.value);
  const category = quickCategory?.value || '';
  return quickMessages.filter((message) => {
    if (category && message.category !== category) return false;
    if (!search) return true;
    return normalizeSearch(message.name).includes(search)
      || normalizeSearch(message.category).includes(search);
  });
}

function renderQuickCategories() {
  if (!quickCategory) return;
  const selected = quickCategory.value;
  const categories = [...new Set(quickMessages.map((message) => message.category).filter(Boolean))]
    .sort((a, b) => a.localeCompare(b, 'pt-BR'));
  quickCategory.replaceChildren(
    new Option('Todas as categorias', ''),
    ...categories.map((category) => new Option(category, category)),
  );
  quickCategory.value = categories.includes(selected) ? selected : '';
}

function setQuickStatus(message, isError = false) {
  if (!quickStatus) return;
  quickStatus.textContent = message;
  quickStatus.classList.toggle('error', isError);
}

function loadQuickThumb(image, block, file) {
  const key = `${block.id}:${file.id || ''}`;
  const badge = image.parentElement;
  const cached = quickThumbCache.get(key);
  if (cached) {
    image.src = cached;
    return;
  }
  ipcRenderer.invoke('quick-message:guest-file-preview', block.id, file.id || '')
    .then((url) => {
      if (typeof url !== 'string' || !url) throw new Error('Prévia indisponível.');
      quickThumbCache.set(key, url);
      image.src = url;
    })
    .catch((error) => {
      console.error('Não foi possível carregar a prévia da mensagem rápida:', error);
      image.remove();
      badge.classList.remove('is-image');
      badge.textContent = TYPE_LABELS.image;
    });
}

function renderQuickList() {
  if (!quickList) return;
  const messages = filteredQuickMessages();
  quickList.replaceChildren();
  if (!messages.length) {
    const empty = document.createElement('p');
    empty.className = 'wa-quick-empty';
    empty.textContent = quickMessages.length
      ? 'Nenhuma mensagem encontrada.'
      : 'Nenhuma mensagem rápida cadastrada. Adicione em Configurações.';
    quickList.append(empty);
    return;
  }

  for (const message of messages) {
    const item = document.createElement('button');
    item.type = 'button';
    item.className = 'wa-quick-item';
    item.dataset.quickMessageId = message.id;

    const blocks = Array.isArray(message.blocks) ? message.blocks : [];
    const firstBlock = blocks[0];
    const firstType = firstBlock?.mediaType;
    const firstFile = Array.isArray(firstBlock?.files) ? firstBlock.files[0] : null;
    const thumbFile = firstType === 'image' ? firstFile : null;
    const badge = document.createElement('span');
    badge.className = 'wa-quick-type';
    badge.title = TYPE_NAMES[firstType] || firstType || 'Mensagem';
    if (thumbFile) {
      badge.classList.add('is-image');
      const thumb = document.createElement('img');
      thumb.alt = '';
      thumb.loading = 'lazy';
      badge.append(thumb);
      loadQuickThumb(thumb, firstBlock, thumbFile);
    } else {
      badge.textContent = TYPE_LABELS[firstType] || 'MSG';
    }

    const text = document.createElement('span');
    text.className = 'wa-quick-item-text';
    const name = document.createElement('strong');
    name.textContent = message.name;
    const meta = document.createElement('span');
    meta.textContent = [TYPE_NAMES[firstType], message.category].filter(Boolean).join(' · ');
    text.append(name, meta);
    item.append(badge, text);
    item.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      void insertQuickMessageFromMenu(message);
    });
    quickList.append(item);
  }
}

async function loadQuickMessages() {
  setQuickStatus('Carregando mensagens…');
  try {
    quickMessages = await ipcRenderer.invoke('quick-message:guest-list');
    quickThumbCache.clear();
    renderQuickCategories();
    renderQuickList();
    setQuickStatus(quickMessages.length ? '' : 'Nenhuma mensagem rápida cadastrada.');
  } catch (error) {
    console.error('Não foi possível carregar as mensagens rápidas:', error);
    setQuickStatus('Não foi possível carregar as mensagens rápidas.', true);
  }
}

// Fila única para tudo que preenche o compositor (mensagens rápidas, cards do
// ERP etc.). Uma falha nunca interrompe as próximas inserções.
function queueInsertion(task, onStart) {
  const insertion = quickInsertQueue.then(async () => {
    onStart?.();
    return task();
  });
  quickInsertQueue = insertion.catch(() => undefined);
  return insertion;
}

function queueQuickMessageInsertion(templateId, onStart) {
  return queueInsertion(() => insertQuickMessage(templateId), onStart);
}

function queueMediaInsertion(media, token, onStart) {
  return queueInsertion(() => insertMediaInComposer(media, token), onStart);
}

function insertQuickMessageFromMenu(message) {
  // Não bloqueia o menu globalmente: todas as seleções são aceitas e executadas
  // em ordem. Assim, outro modelo pode ser escolhido imediatamente após o
  // envio anterior, sem exigir cooldown ou recarregar o menu.
  setQuickStatus(`Preparando “${message.name}”…`);
  queueQuickMessageInsertion(message.id, () => {
    setQuickStatus(`Inserindo “${message.name}”…`);
  })
    .then(() => {
      setQuickStatus('');
      showToast(`“${message.name}” inserida no chat. Revise e envie.`);
    })
    .catch((error) => {
      console.error('Não foi possível inserir a mensagem rápida:', error);
      setQuickStatus(
        error instanceof Error && error.message
          ? error.message
          : 'Não foi possível inserir esta mensagem. Tente novamente.',
        true,
      );
    });
}

function closeQuickMenu() {
  if (quickMenu) quickMenu.hidden = true;
}

function createQuickMenu() {
  quickMenu = document.createElement('section');
  quickMenu.id = QUICK_MENU_ID;
  quickMenu.hidden = true;
  quickMenu.setAttribute('role', 'dialog');
  quickMenu.setAttribute('aria-label', 'Mensagens rápidas');
  for (const eventName of ['keydown', 'keyup', 'keypress', 'input']) {
    quickMenu.addEventListener(eventName, (event) => event.stopPropagation());
  }
  quickMenu.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      closeQuickMenu();
    }
  });

  const head = document.createElement('header');
  head.className = 'wa-quick-head';
  const title = document.createElement('span');
  title.textContent = 'Mensagens rápidas';
  const closeButton = document.createElement('button');
  closeButton.type = 'button';
  closeButton.className = 'wa-quick-close';
  closeButton.setAttribute('aria-label', 'Fechar mensagens rápidas');
  closeButton.textContent = '×';
  closeButton.addEventListener('click', closeQuickMenu);
  head.append(title, closeButton);

  const controls = document.createElement('div');
  controls.className = 'wa-quick-controls';
  quickSearch = document.createElement('input');
  quickSearch.type = 'search';
  quickSearch.className = 'wa-quick-search';
  quickSearch.placeholder = 'Buscar por nome ou categoria…';
  quickSearch.setAttribute('aria-label', 'Buscar mensagens rápidas');
  quickCategory = document.createElement('select');
  quickCategory.className = 'wa-quick-category';
  quickCategory.setAttribute('aria-label', 'Filtrar por categoria');
  controls.append(quickSearch, quickCategory);

  quickList = document.createElement('div');
  quickList.className = 'wa-quick-list';
  quickStatus = document.createElement('p');
  quickStatus.className = 'wa-quick-status';
  quickStatus.setAttribute('aria-live', 'polite');

  quickSearch.addEventListener('input', renderQuickList);
  quickSearch.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      closeQuickMenu();
    } else if (event.key === 'Enter') {
      const first = filteredQuickMessages()[0];
      if (first) {
        event.preventDefault();
        void insertQuickMessageFromMenu(first);
      }
    }
  });
  quickCategory.addEventListener('change', renderQuickList);
  quickMenu.append(head, controls, quickList, quickStatus);
  document.body.append(quickMenu);

  document.addEventListener('mousedown', (event) => {
    if (!quickMenu || quickMenu.hidden) return;
    if (quickMenu.contains(event.target) || quickToggle?.contains(event.target)) return;
    closeQuickMenu();
  });
  window.addEventListener('resize', () => {
    if (quickMenu && !quickMenu.hidden) positionQuickMenu();
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && quickMenu && !quickMenu.hidden) closeQuickMenu();
  });
}

function positionQuickMenu() {
  if (!quickMenu || !quickToggle) return;
  const rect = quickToggle.getBoundingClientRect();
  const margin = 8;
  const width = Math.min(390, window.innerWidth - margin * 2);
  const left = Math.min(Math.max(margin, rect.left), window.innerWidth - width - margin);
  const spaceAbove = rect.top - margin * 2;
  quickMenu.style.width = `${width}px`;
  quickMenu.style.left = `${left}px`;
  quickMenu.style.bottom = `${Math.max(margin, window.innerHeight - rect.top + margin)}px`;
  quickMenu.style.maxHeight = `${Math.max(200, Math.min(spaceAbove, window.innerHeight * 0.7, 560))}px`;
}

function openQuickMenu() {
  if (!quickMenu) createQuickMenu();
  quickMenu.hidden = false;
  positionQuickMenu();
  quickSearch.value = '';
  quickCategory.value = '';
  renderQuickList();
  setQuickStatus('');
  quickSearch.focus();
  void loadQuickMessages();
}

function createQuickToggle() {
  const button = document.createElement('button');
  button.id = QUICK_TOGGLE_ID;
  button.type = 'button';
  button.title = 'Mensagens rápidas';
  button.setAttribute('aria-label', 'Mensagens rápidas');
  button.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M13 2 4 14h6l-1 8 9-12h-6l1-8z"/></svg>';
  button.addEventListener('mousedown', (event) => event.stopPropagation());
  button.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    if (quickMenu && !quickMenu.hidden) closeQuickMenu();
    else openQuickMenu();
  });
  return button;
}

function ensureQuickLauncher() {
  const root = findConversationRoot();
  const composer = findComposer(root);
  if (!root || !composer) {
    if (quickToggle) quickToggle.hidden = true;
    if (quickMenu) quickMenu.hidden = true;
    return;
  }
  if (!quickToggle) quickToggle = createQuickToggle();

  const slot = findAttachSlot(root);
  if (slot) {
    quickToggle.classList.remove('wa-quick-floating');
    if (quickToggle.parentElement !== slot.container || quickToggle.previousElementSibling !== slot.branch) {
      slot.branch.insertAdjacentElement('afterend', quickToggle);
    }
  } else {
    quickToggle.classList.add('wa-quick-floating');
    if (quickToggle.parentElement !== document.body) {
      document.body.append(quickToggle);
    }
  }

  quickToggle.hidden = false;
  if (quickMenu && !quickMenu.hidden) positionQuickMenu();
}

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result);
      const separator = result.indexOf(',');
      resolve(separator >= 0 ? result.slice(separator + 1) : '');
    };
    reader.onerror = () => reject(reader.error || new Error('Falha ao ler o áudio.'));
    reader.readAsDataURL(blob);
  });
}

async function readAudioForTranscription(audio) {
  let source = audio.currentSrc || audio.src || audio.querySelector('source')?.src || '';
  if (!source) {
    try {
      await audio.play();
      audio.pause();
    } catch {
      // O player pode exigir outro gesto; seguimos aguardando o src.
    }
    const deadline = Date.now() + 3000;
    while (!source && Date.now() < deadline) {
      await delay(150);
      source = audio.currentSrc || audio.src || audio.querySelector('source')?.src || '';
    }
  }
  if (!source) throw new Error('O áudio ainda não foi carregado.');

  const response = await fetch(source, { credentials: 'include' });
  if (!response.ok) throw new Error('Não foi possível baixar o áudio.');
  const blob = await response.blob();
  if (!blob.size) throw new Error('O áudio está vazio.');
  if (blob.size > MAX_AUDIO_BYTES) throw new Error('O áudio excede o limite de 16 MB.');
  return {
    audioBase64: await blobToBase64(blob),
    mimeType: blob.type || '',
    fileName: '',
  };
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.append(textarea);
    textarea.select();
    const copied = document.execCommand('copy');
    textarea.remove();
    return copied;
  }
}

function renderTranscriptCard(container, transcript, button) {
  let card = container.querySelector(`[${TRANSCRIPT_CARD_ATTRIBUTE}]`);
  if (!card) {
    card = document.createElement('div');
    card.setAttribute(TRANSCRIPT_CARD_ATTRIBUTE, '');
    const head = document.createElement('div');
    head.className = 'wa-transcript-head';
    const label = document.createElement('strong');
    label.textContent = 'Transcrição';
    const copyButton = document.createElement('button');
    copyButton.type = 'button';
    copyButton.className = 'wa-transcript-copy';
    copyButton.textContent = 'Copiar';
    copyButton.addEventListener('click', async (event) => {
      event.preventDefault();
      event.stopPropagation();
      const copied = await copyText(transcript);
      copyButton.textContent = copied ? 'Copiado' : 'Copiar';
      setTimeout(() => {
        copyButton.textContent = 'Copiar';
      }, 1800);
    });
    head.append(label, copyButton);
    const textNode = document.createElement('p');
    textNode.className = 'wa-transcript-text';
    card.append(head, textNode);
    container.append(card);
  }
  card.querySelector('.wa-transcript-text').textContent = transcript;
  container.removeAttribute('aria-invalid');
  if (button) button.hidden = true;
}

async function hydrateCachedTranscription(container, messageId) {
  if (!messageId) return;
  try {
    const cached = await ipcRenderer.invoke('transcription:guest-cache', messageId);
    const button = container.querySelector('.wa-transcribe-button');
    if (cached?.transcript?.trim() && container.isConnected && !button?.disabled) {
      renderTranscriptCard(container, cached.transcript, button);
    }
  } catch {
    // O botão Transcrever continua disponível para solicitar a transcrição.
  }
}

function setTranscribeLoading(button) {
  const spinner = document.createElement('span');
  spinner.className = 'wa-transcribe-spinner';
  button.replaceChildren(spinner, document.createTextNode('Transcrevendo…'));
  button.disabled = true;
  button.setAttribute('aria-busy', 'true');
}

function resetTranscribeButton(button) {
  button.textContent = 'Tentar novamente';
  button.disabled = false;
  button.removeAttribute('aria-busy');
  button.hidden = false;
}

function showTranscribeError(container, errorNode) {
  errorNode.textContent = TRANSCRIBE_ERROR_MESSAGE;
  errorNode.hidden = false;
  container.setAttribute('aria-invalid', 'true');
}

function createTranscribeAction(audio, messageId) {
  const container = document.createElement('div');
  container.setAttribute(TRANSCRIBE_ATTRIBUTE, '');
  container.dataset.messageId = messageId;
  container.addEventListener('click', (event) => event.stopPropagation());
  container.addEventListener('mousedown', (event) => event.stopPropagation());

  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'wa-transcribe-button';
  button.textContent = 'Transcrever';
  button.setAttribute('aria-label', 'Transcrever mensagem de voz');

  const errorNode = document.createElement('p');
  errorNode.className = 'wa-transcribe-error';
  errorNode.hidden = true;

  button.addEventListener('click', async (event) => {
    event.preventDefault();
    event.stopPropagation();
    if (button.disabled) return;
    if (!messageId) {
      errorNode.textContent = 'Não foi possível identificar esta mensagem de áudio.';
      errorNode.hidden = false;
      return;
    }
    errorNode.hidden = true;
    setTranscribeLoading(button);
    try {
      const audioPayload = await readAudioForTranscription(audio);
      const result = await ipcRenderer.invoke('transcription:guest-request', {
        messageId,
        conversationTitle: getConversationTitle(),
        ...audioPayload,
      });
      if (!result || typeof result.transcript !== 'string' || !result.transcript.trim()) {
        throw new Error('Transcrição vazia.');
      }
      renderTranscriptCard(container, result.transcript, button);
    } catch (error) {
      console.error('Não foi possível transcrever o áudio:', error);
      resetTranscribeButton(button);
      showTranscribeError(container, errorNode);
    }
  });

  container.append(button, errorNode);
  return container;
}

function scanAudioMessages() {
  const root = findConversationRoot();
  if (!root) return;
  for (const audio of root.querySelectorAll('audio')) {
    const bubble = audio.closest('.message-in');
    if (!bubble) continue;
    if (bubble.querySelector(`[${TRANSCRIBE_ATTRIBUTE}]`)) continue;
    const messageNode = audio.closest('[data-id]') || bubble.closest('[data-id]');
    const messageId = messageNode?.getAttribute('data-id') || '';
    const target = audio.closest('[data-pre-plain-text]') || audio.parentElement;
    if (!target) continue;
    const container = createTranscribeAction(audio, messageId);
    target.append(container);
    void hydrateCachedTranscription(container, messageId);
  }
}

function findMediaModal() {
  return document.querySelector('[data-testid="media-viewer-modal"]')
    || document.querySelector('.media-viewer-container')
    || document.querySelector('[class*="media-viewer"]');
}

function findViewerImage(modal) {
  if (!modal) return null;
  const candidates = [
    ...modal.querySelectorAll('[data-testid="media-image"] img'),
    ...modal.querySelectorAll('img[src^="blob:"], img[src^="data:"]'),
  ];
  let best = null;
  let bestArea = 0;
  for (const image of candidates) {
    const rect = image.getBoundingClientRect();
    const area = rect.width * rect.height;
    if (area > bestArea) {
      best = image;
      bestArea = area;
    }
  }
  // Algumas versões do WhatsApp desenham a imagem em canvas em vez de <img>.
  if (!best) {
    for (const canvas of modal.querySelectorAll('canvas')) {
      const rect = canvas.getBoundingClientRect();
      const area = rect.width * rect.height;
      if (area > bestArea) {
        best = canvas;
        bestArea = area;
      }
    }
  }
  return bestArea >= 200 * 200 ? best : null;
}

function viewerImageToPng(image) {
  if (typeof HTMLCanvasElement !== 'undefined' && image instanceof HTMLCanvasElement) {
    return image.toDataURL('image/png');
  }
  const width = image.naturalWidth || image.width;
  const height = image.naturalHeight || image.height;
  if (!width || !height) throw new Error('A imagem ainda não foi carregada.');
  const scale = Math.min(1, 2000 / Math.max(width, height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Não foi possível preparar a imagem para leitura.');
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/png');
}

function resetBarcodeButton() {
  clearTimeout(barcodeTimer);
  barcodeTimer = undefined;
  barcodeToken = '';
  barcodeMode = 'order';
  const orderButton = document.getElementById(BARCODE_BUTTON_ID);
  if (orderButton) {
    orderButton.disabled = false;
    orderButton.textContent = BARCODE_LABEL;
  }
  const copyButton = document.getElementById(BARCODE_COPY_BUTTON_ID);
  if (copyButton) {
    copyButton.disabled = false;
    copyButton.textContent = BARCODE_COPY_LABEL;
  }
}

function ensureBarcodeButton() {
  const modal = findMediaModal();
  let toolbar = document.getElementById(BARCODE_TOOLBAR_ID);
  if (!modal || !findViewerImage(modal)) {
    if (toolbar) toolbar.remove();
    return;
  }
  if (toolbar) return;
  toolbar = document.createElement('div');
  toolbar.id = BARCODE_TOOLBAR_ID;

  const orderButton = document.createElement('button');
  orderButton.id = BARCODE_BUTTON_ID;
  orderButton.type = 'button';
  orderButton.textContent = BARCODE_LABEL;
  orderButton.addEventListener('click', () => void readBarcode('order'));

  const copyButton = document.createElement('button');
  copyButton.id = BARCODE_COPY_BUTTON_ID;
  copyButton.type = 'button';
  copyButton.textContent = BARCODE_COPY_LABEL;
  copyButton.addEventListener('click', () => void readBarcode('copy'));

  toolbar.append(orderButton, copyButton);
  document.body.append(toolbar);
}

async function readBarcode(mode) {
  if (barcodeToken) return;
  const orderButton = document.getElementById(BARCODE_BUTTON_ID);
  const copyButton = document.getElementById(BARCODE_COPY_BUTTON_ID);
  const activeButton = mode === 'copy' ? copyButton : orderButton;
  const image = findViewerImage(findMediaModal());
  if (!image) {
    showToast('Abra a imagem do card para ler o código.');
    return;
  }
  try {
    const dataUrl = viewerImageToPng(image);
    barcodeToken = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    barcodeMode = mode === 'copy' ? 'copy' : 'order';
    if (orderButton) orderButton.disabled = true;
    if (copyButton) copyButton.disabled = true;
    if (activeButton) activeButton.textContent = 'Lendo…';
    barcodeTimer = setTimeout(() => {
      if (!barcodeToken) return;
      showToast('A leitura demorou demais. Tente novamente.');
      resetBarcodeButton();
    }, 20000);
    ipcRenderer.send('barcode:read', { token: barcodeToken, dataUrl, mode: barcodeMode });
  } catch (error) {
    showToast(error instanceof Error && error.message ? error.message : 'Não foi possível preparar a imagem.');
    resetBarcodeButton();
  }
}

function scan() {
  scanConversationTitle();
  try {
    injectStyles();
  } catch (error) {
    console.error('Falha ao injetar os estilos do WhatsApp:', error);
  }
  try {
    scanAudioMessages();
  } catch (error) {
    console.error('Falha ao atualizar a transcrição de áudio:', error);
  }
  try {
    ensureBarcodeButton();
  } catch (error) {
    console.error('Falha ao atualizar o botão de leitura de código:', error);
  }
  try {
    ensureQuickLauncher();
  } catch (error) {
    console.error('Falha ao atualizar o botão de mensagens rápidas:', error);
  }
}

function scheduleScan() {
  if (scanTimer) return;
  scanTimer = setTimeout(() => {
    scanTimer = undefined;
    scan();
  }, 250);
}

function start() {
  if (started) return;
  started = true;
  enableContextMenu();
  scan();
  const observer = new MutationObserver(scheduleScan);
  observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
  setInterval(() => {
    if (document.visibilityState === 'visible') scan();
  }, 5000);
}

ipcRenderer.on('quick-message:dispatch', async (_event, request) => {
  if (
    !request
    || typeof request.token !== 'string'
    || typeof request.templateId !== 'string'
  ) {
    return;
  }
  try {
    await queueQuickMessageInsertion(request.templateId);
    ipcRenderer.send('quick-message:dispatch-result', {
      token: request.token,
      ok: true,
    });
  } catch (error) {
    console.error('Não foi possível inserir a mensagem rápida solicitada:', error);
    ipcRenderer.send('quick-message:dispatch-result', {
      token: request.token,
      ok: false,
      error: error instanceof Error ? error.message : '',
    });
  }
});

// Mesmo fluxo das mensagens rápidas com bloco de imagem: o main entrega os
// arquivos (por exemplo, o card de um produto) e o guest apenas os anexa ao
// compositor, sem enviar a mensagem.
ipcRenderer.on('media:dispatch', async (_event, request) => {
  if (!request || typeof request.token !== 'string') return;
  try {
    const media = request.media;
    if (!media || typeof media !== 'object' || !Array.isArray(media.files) || !media.files.length) {
      throw new Error('Não há arquivo para inserir nesta mensagem.');
    }
    await queueMediaInsertion(media, request.token);
    ipcRenderer.send('media:dispatch-result', { token: request.token, ok: true });
  } catch (error) {
    console.error('Não foi possível inserir a mídia solicitada:', error);
    ipcRenderer.send('media:dispatch-result', {
      token: request.token,
      ok: false,
      error: error instanceof Error ? error.message : '',
    });
  }
});

ipcRenderer.on('barcode:read-result', (_event, result) => {
  if (!result || typeof result.token !== 'string' || result.token !== barcodeToken) return;
  const mode = result.mode === 'copy' ? 'copy' : 'order';
  if (result.ok) {
    if (mode === 'copy') {
      showToast(
        typeof result.sku === 'string' && result.sku
          ? `Código ${result.sku} copiado para a área de transferência.`
  