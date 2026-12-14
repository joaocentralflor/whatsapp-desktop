const root = document.querySelector('#app');

// Qualquer erro do renderer é enviado ao processo principal para aparecer no
// terminal. Sem isso, quando a interface some não há pista do que aconteceu.
window.addEventListener('error', (event) => {
  window.whatsAppApp?.reportError({
    message: event.message,
    source: event.filename,
    line: event.lineno,
    column: event.colno,
    stack: event.error?.stack || '',
  });
});
window.addEventListener('unhandledrejection', (event) => {
  const reason = event.reason;
  window.whatsAppApp?.reportError({
    message: `Promise rejeitada: ${reason?.message || String(reason)}`,
    stack: reason?.stack || '',
  });
});

const diag = (...args) => console.log('[DIAG]', ...args);
// Envia logs de performance ao main process para aparecerem no terminal.
const perfLog = (label, data) => {
  window.whatsAppApp?.reportError({ message: `[PERF] ${label} ${JSON.stringify(data || {})}` });
};
diag('renderer carregado', new Date().toISOString());

let appState;
let busy = false;
let aiChatMessages = [];
let aiConversationId;
let aiConversationContext = '';
let aiConversationGeneration = 0;
let removeConversationChangedListener;
let aiSelectedAgentId = '';
let aiPrompts = [];
let aiPromptMenuUpdate = () => {};
let aiChatBusy = false;
let aiChatPhase = '';
let aiChatError = '';
let aiChatRequestId = '';
let aiChatAborting = false;
let aiChatOpen = false;
let aiSidebarTab = 'chat';
let aiConversationsPanelOpen = false;
let generalNoteSaveTimers = new Map();
let conversationNoteSaveTimer;
let conversationNoteRefreshTimer;
let sessionLockDeadline;
let sessionAccountId;
let sessionLoadTimeout;
const quickMessageTypeNames = {
  text: 'Texto',
  audio: 'Áudio',
  image: 'Imagem',
  video: 'Vídeo',
  document: 'Documento (PDF)',
};
const quickMessageFileAccept = {
  audio: '.ogg,.oga,.opus,.mp3,.wav,.m4a',
  image: '.jpg,.jpeg,.png,.webp',
  video: '.mp4,.webm',
  document: '.pdf',
};
const maxQuickMessageFileBytes = 16 * 1024 * 1024;
const maxQuickMessageBlockFiles = 99;
const themeStorageKey = 'whatsapp-desktop-theme';
const sidebarWidthStorageKey = 'whatsapp-desktop-ai-sidebar-width';
const aiSidebarDefaultWidth = 360; // 22.5rem
const aiSidebarMinWidth = 320; // 20rem (mesmo min-width do CSS)
const aiSidebarWebViewMinWidth = 360; // 22.5rem (min-width do .session-webview)
const systemTheme = window.matchMedia('(prefers-color-scheme: dark)');
const savedTheme = localStorage.getItem(themeStorageKey);
let theme = savedTheme === 'dark' || savedTheme === 'light'
  ? savedTheme
  : systemTheme.matches ? 'dark' : 'light';

document.documentElement.dataset.theme = theme;

systemTheme.addEventListener('change', (event) => {
  const saved = localStorage.getItem(themeStorageKey);
  if (saved === 'dark' || saved === 'light') return;
  theme = event.matches ? 'dark' : 'light';
  applyAppTheme();
  updateThemeControls();
});

function makeThemeToggle() {
  const button = element('button', {
    className: 'button subtle theme-toggle',
    type: 'button',
    onclick: () => {
      theme = theme === 'dark' ? 'light' : 'dark';
      localStorage.setItem(themeStorageKey, theme);
      applyAppTheme();
      updateThemeToggle(button);
    },
  });
  updateThemeToggle(button);
  return button;
}

function updateThemeToggle(button) {
  if (!button) return;
  const isDark = theme === 'dark';
  button.textContent = isDark ? 'Modo claro' : 'Modo escuro';
  button.setAttribute('aria-label', isDark ? 'Ativar modo claro' : 'Ativar modo escuro');
  button.setAttribute('aria-pressed', String(isDark));
}

// O tema agora é escolhido em Configurações > Aparência, não na barra superior.
function updateThemeControls() {
  document.querySelectorAll('.theme-toggle').forEach(updateThemeToggle);
  const saved = localStorage.getItem(themeStorageKey);
  for (const radio of document.querySelectorAll('[data-theme-option]')) {
    radio.checked = radio.dataset.themeOption === 'auto' ? !saved : theme === radio.dataset.themeOption;
  }
}

function applyAppTheme() {
  window.Theme.applyTheme({
    theme,
    colorTheme: appState && appState.colorTheme,
    customColors: appState && appState.customColors,
  });
}

function setThemePreference(value) {
  if (value === 'auto') {
    localStorage.removeItem(themeStorageKey);
    theme = systemTheme.matches ? 'dark' : 'light';
  } else {
    theme = value === 'light' ? 'light' : 'dark';
    localStorage.setItem(themeStorageKey, theme);
  }
  applyAppTheme();
  updateThemeControls();
}

function makeThemeSetting() {
  const options = [
    ['light', 'Claro'],
    ['dark', 'Escuro'],
    ['auto', 'Automático (seguir o sistema)'],
  ];
  const container = element('div', { id: 'theme-setting', className: 'theme-options', role: 'radiogroup', 'aria-label': 'Aparência' });
  const saved = localStorage.getItem(themeStorageKey);
  for (const [value, label] of options) {
    const checked = value === 'auto' ? !saved : theme === value;
    container.append(element('label', { className: 'theme-option' }, [
      element('input', {
        type: 'radio',
        name: 'theme',
        value,
        'data-theme-option': value,
        ...(checked ? { checked: '' } : {}),
        onchange: () => setThemePreference(value),
      }),
      element('span', { text: label }),
    ]));
  }
  updateThemeControls();
  return container;
}

function element(tag, attributes = {}, children = []) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attributes)) {
    if (key === 'className') node.className = value;
    else if (key === 'text') node.textContent = value;
    else if (key.startsWith('on') && typeof value === 'function') node.addEventListener(key.slice(2).toLowerCase(), value);
    else node.setAttribute(key, value);
  }
  for (const child of children) node.append(child);
  return node;
}

function formatFileSize(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} KB`;
  return `${(bytes / (1024 * 1024)).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} MB`;
}

function imageMimeType(file) {
  if (file.type && file.type.startsWith('image/')) return file.type;
  const extension = String(file.name || '').split('.').pop().toLowerCase();
  if (extension === 'png') return 'image/png';
  if (extension === 'webp') return 'image/webp';
  return 'image/jpeg';
}

function readFileAsBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      const separator = result.indexOf(',');
      if (separator < 0) {
        reject(new Error('Não foi possível ler o arquivo selecionado.'));
        return;
      }
      resolve(result.slice(separator + 1));
    };
    reader.onerror = () => reject(new Error('Não foi possível ler o arquivo selecionado.'));
    reader.readAsDataURL(file);
  });
}

function clearGeneralNoteSaveTimers() {
  for (const timer of generalNoteSaveTimers.values()) clearTimeout(timer);
  generalNoteSaveTimers = new Map();
}

function scheduleGeneralNoteSave(noteId, callback, delay = 800) {
  clearTimeout(generalNoteSaveTimers.get(noteId));
  const timer = setTimeout(() => {
    generalNoteSaveTimers.delete(noteId);
    callback();
  }, delay);
  generalNoteSaveTimers.set(noteId, timer);
}

function cancelGeneralNoteSave(noteId) {
  clearTimeout(generalNoteSaveTimers.get(noteId));
  generalNoteSaveTimers.delete(noteId);
}

function setMessage(container, message, isError = true) {
  const node = container.querySelector('[data-message]');
  node.textContent = message;
  node.classList.toggle('error', isError);
  node.classList.toggle('success', !isError);
}

function makeHeader(title, subtitle) {
  return element('header', { id: 'app-header', className: 'topbar' }, [
    element('div', { id: 'header-brand' }, [
      element('div', { className: 'brand-mark', text: 'W' }),
      element('div', { id: 'header-title-group' }, [
        element('h1', { text: title }),
        element('p', { text: subtitle }),
      ]),
    ]),
    makeResourceUsage(),
  ]);
}

function makeResourceUsage() {
  return element('span', {
    className: 'resource-usage',
    text: 'CPU — | RAM —',
    title: 'Uso agregado dos processos do aplicativo',
  });
}

function updateResourceUsage() {
  window.whatsAppApp.getResourceUsage().then((usage) => {
    const cpu = usage.cpuPercent.toLocaleString('pt-BR', { maximumFractionDigits: 1 });
    const memoryMb = (usage.memoryBytes / (1024 * 1024)).toLocaleString('pt-BR', { maximumFractionDigits: 0 });
    const memoryPercent = usage.memoryPercent.toLocaleString('pt-BR', { maximumFractionDigits: 1 });
    const text = `CPU ${cpu}% · RAM ${memoryMb} MB (${memoryPercent}%)`;
    document.querySelectorAll('.resource-usage').forEach((node) => {
      node.textContent = text;
    });
  }).catch((error) => {
    console.error('Não foi possível obter o uso de recursos do aplicativo:', error);
    document.querySelectorAll('.resource-usage').forEach((node) => {
      node.textContent = 'Uso indisponível';
    });
  });
}

function formatCountdown(remainingSeconds) {
  const hours = Math.floor(remainingSeconds / 3600);
  const minutes = Math.floor((remainingSeconds % 3600) / 60);
  const seconds = remainingSeconds % 60;
  const time = [minutes, seconds];
  if (hours > 0) time.unshift(hours);
  return time.map((part) => String(part).padStart(2, '0')).join(':');
}

function updateSessionCountdown() {
  const countdown = document.querySelector('[data-lock-countdown]');
  if (!countdown) return;
  if (sessionLockDeadline === undefined || sessionLockDeadline === null) {
    countdown.textContent = 'Bloqueio em --:--';
    return;
  }

  const remainingSeconds = Math.max(0, Math.ceil((sessionLockDeadline - Date.now()) / 1000));
  countdown.textContent = `Bloqueio em ${formatCountdown(remainingSeconds)}`;
}

function render() {
  if (!appState) return;
  root.classList.remove('session-mode');
  root.replaceChildren();
  const toolbar = element('div', { id: 'main-toolbar', className: 'toolbar' }, [
    element('div', { id: 'account-count', className: 'account-count', text: `${appState.accounts.length} ${appState.accounts.length === 1 ? 'conta' : 'contas'}` }),
    element('div', { id: 'toolbar-actions', className: 'toolbar-actions' }, [
      makeSettingsButton(),
      element('button', {
        id: 'add-account-button',
        className: 'button primary',
        type: 'button',
        text: '+ Adicionar WhatsApp',
        onclick: () => showPinForm('add'),
      }),
    ]),
  ]);
  root.append(makeHeader('Seus WhatsApps', 'Cada conta tem seu próprio PIN de acesso.'), toolbar);

  if (!appState.accounts.length) {
    root.append(element('section', { id: 'empty-state', className: 'empty-state' }, [
      element('div', { id: 'empty-icon', className: 'empty-icon', text: '+' }),
      element('h2', { text: 'Nenhuma conta adicionada' }),
      element('p', { className: 'muted', text: 'Adicione uma conta e crie um PIN exclusivo para ela.' }),
    ]));
  } else {
    const list = element('section', { id: 'account-list', className: 'account-list' });
    for (const account of appState.accounts) list.append(makeAccountCard(account));
    root.append(list);
  }

  root.append(makeStorageNote());
}

function makeSettingsButton(compact = false) {
  return element('button', {
    className: 'button subtle settings-button',
    type: 'button',
    text: compact ? '⚙' : 'Configurações',
    title: 'Configurações',
    'aria-label': 'Configurações',
    onclick: () => showSettingsForm(),
  });
}

function showAIProviderForm(provider = {}) {
  const form = element('form', { id: 'ai-provider-form', className: 'pin-form provider-form' }, [
    element('h2', { id: 'ai-provider-form-title', text: provider.id ? 'Editar provedor de IA' : 'Adicionar provedor de IA' }),
    element('p', {
      className: 'muted',
      text: 'Configure o endpoint, a chave e os modelos para chat. O endpoint deve ser compatível com OpenAI Chat Completions.',
    }),
  ]);
  const nameInput = element('input', {
    id: 'ai-provider-name-input',
    className: 'name-input',
    type: 'text',
    maxlength: '60',
    required: '',
    placeholder: 'Nome (ex.: OpenAI)',
    'aria-label': 'Nome do provedor',
  });
  nameInput.value = provider.name || '';
  const urlInput = element('input', {
    id: 'ai-provider-url-input',
    className: 'name-input',
    type: 'url',
    required: '',
    placeholder: 'https://api.exemplo.com/v1',
    'aria-label': 'URL base da API',
  });
  urlInput.value = provider.baseUrl || '';
  const keyInput = element('input', {
    id: 'ai-provider-key-input',
    className: 'name-input',
    type: 'password',
    autocomplete: 'new-password',
    placeholder: provider.apiKeyConfigured ? 'Deixe em branco para manter a chave atual' : 'Chave de API',
    'aria-label': 'Chave de API',
  });
  const modelsInput = element('textarea', {
    id: 'ai-provider-models-input',
    className: 'name-input provider-models',
    placeholder: 'gpt-4o-mini\nmodelo-2',
    'aria-label': 'Modelos de chat disponíveis, um por linha',
  });
  modelsInput.value = (provider.models || []).join('\n');
  const modelSelect = element('select', {
    id: 'ai-provider-model-select',
    className: 'name-input',
    'aria-label': 'Modelo selecionado',
  });
  let modelOptionsInitialized = false;
  const updateModelOptions = () => {
    const models = [...new Set(modelsInput.value.split(/[\n,]+/).map((model) => model.trim()).filter(Boolean))];
    const selectedModel = modelOptionsInitialized ? modelSelect.value : provider.selectedModel || '';
    const makeOptions = () => [
      element('option', { value: '', text: 'Não configurado' }),
      ...models.map((model) => element('option', { value: model, text: model })),
    ];
    modelSelect.replaceChildren(...makeOptions());
    modelSelect.value = models.includes(selectedModel) ? selectedModel : '';
    modelOptionsInitialized = true;
  };
  modelsInput.addEventListener('input', updateModelOptions);
  updateModelOptions();
  const transcriptionModelInput = element('input', {
    id: 'ai-provider-transcription-model-input',
    className: 'name-input',
    type: 'text',
    maxlength: '120',
    placeholder: 'Ex.: whisper-1 (opcional)',
    'aria-label': 'Modelo de transcrição de áudio',
  });
  transcriptionModelInput.value = provider.transcriptionModel || '';
  form.append(
    element('label', { id: 'ai-provider-name-field', className: 'provider-field' }, [element('span', { text: 'Nome do provedor' }), nameInput]),
    element('label', { id: 'ai-provider-url-field', className: 'provider-field' }, [element('span', { text: 'URL base da API (ex.: https://api.openai.com/v1)' }), urlInput]),
    element('label', { id: 'ai-provider-key-field', className: 'provider-field' }, [element('span', { text: 'Chave de API' }), keyInput]),
    element('label', { id: 'ai-provider-models-field', className: 'provider-field' }, [element('span', { text: 'Modelos de chat disponíveis (um por linha ou separados por vírgula)' }), modelsInput]),
    element('label', { id: 'ai-provider-model-field', className: 'provider-field' }, [element('span', { text: 'Modelo para o chat' }), modelSelect]),
    element('label', { id: 'ai-provider-transcription-field', className: 'provider-field' }, [
      element('span', { text: 'Modelo de transcrição de áudio (opcional)' }),
      transcriptionModelInput,
    ]),
    element('p', {
      className: 'muted',
      text: 'Para transcrever áudios, informe um modelo compatível com /audio/transcriptions, como whisper-1, e escolha este provedor como padrão de transcrição. A chave é criptografada pelo Windows neste computador. HTTP só é aceito para serviços locais.',
    }),
  );

  const message = element('p', { id: 'ai-provider-form-message', className: 'form-message', 'data-message': '' });
  form.append(message, element('div', { id: 'ai-provider-form-actions', className: 'toolbar-actions form-actions' }, [
    element('button', { id: 'ai-provider-cancel-button', className: 'button subtle', type: 'button', text: 'Cancelar', onclick: () => {
      closePinForm();
      showSettingsForm();
    } }),
    element('button', { id: 'ai-provider-submit-button', className: 'button primary', type: 'submit', text: 'Salvar provedor' }),
  ]));
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (busy) return;
    busy = true;
    const submit = form.querySelector('button[type="submit"]');
    submit.disabled = true;
    try {
      await window.whatsAppApp.saveAIProvider({
        id: provider.id,
        name: nameInput.value,
        baseUrl: urlInput.value,
        apiKey: keyInput.value,
        models: modelsInput.value.split(/[\n,]+/).map((model) => model.trim()).filter(Boolean),
        selectedModel: modelSelect.value,
        transcriptionModel: transcriptionModelInput.value,
      });
      appState = await window.whatsAppApp.getState();
      closePinForm();
      showSettingsForm();
    } catch (error) {
      setMessage(form, error.message);
    } finally {
      busy = false;
      submit.disabled = false;
    }
  });

  const backdrop = element('div', { id: 'ai-provider-dialog-backdrop', className: 'dialog-backdrop', onclick: (event) => {
    if (event.target === backdrop) {
      closePinForm();
      showSettingsForm();
    }
  } }, [
    element('section', { id: 'ai-provider-dialog-panel', className: 'panel pin-panel settings-panel', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'ai-provider-form-title' }, [form]),
  ]);
  root.append(backdrop);
  nameInput.focus();
}

function showAIAgentForm(agent = {}) {
  const form = element('form', { id: 'ai-agent-form', className: 'pin-form provider-form' }, [
    element('h2', { id: 'ai-agent-form-title', text: agent.id ? 'Editar agente' : 'Cadastrar agente' }),
    element('p', {
      className: 'muted',
      text: 'As instruções serão incluídas no contexto de sistema quando este agente estiver selecionado no chat.',
    }),
  ]);
  const nameInput = element('input', {
    id: 'ai-agent-name-input',
    className: 'name-input',
    type: 'text',
    maxlength: '60',
    required: '',
    placeholder: 'Ex.: Revisor de mensagens',
    'aria-label': 'Nome do agente',
  });
  nameInput.value = agent.name || '';
  const instructionsInput = element('textarea', {
    id: 'ai-agent-instructions-input',
    className: 'name-input provider-models',
    maxlength: '8000',
    required: '',
    placeholder: 'Descreva como o agente deve responder…',
    'aria-label': 'Instruções do agente',
  });
  instructionsInput.value = agent.instructions || '';
  form.append(
    element('label', { id: 'ai-agent-name-field', className: 'provider-field' }, [element('span', { text: 'Nome' }), nameInput]),
    element('label', { id: 'ai-agent-instructions-field', className: 'provider-field' }, [element('span', { text: 'Instruções' }), instructionsInput]),
  );
  const message = element('p', { id: 'ai-agent-form-message', className: 'form-message', 'data-message': '' });
  form.append(message, element('div', { id: 'ai-agent-form-actions', className: 'toolbar-actions form-actions' }, [
    element('button', {
      id: 'ai-agent-cancel-button',
      className: 'button subtle',
      type: 'button',
      text: 'Cancelar',
      onclick: () => {
        closePinForm();
        showSettingsForm('agents');
      },
    }),
    element('button', { id: 'ai-agent-submit-button', className: 'button primary', type: 'submit', text: 'Salvar agente' }),
  ]));
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (busy) return;
    busy = true;
    const submit = form.querySelector('button[type="submit"]');
    submit.disabled = true;
    try {
      await window.whatsAppApp.saveAIAgent({
        id: agent.id,
        name: nameInput.value,
        instructions: instructionsInput.value,
      });
      appState = await window.whatsAppApp.getState();
      closePinForm();
      showSettingsForm('agents');
    } catch (error) {
      setMessage(form, error.message);
    } finally {
      busy = false;
      submit.disabled = false;
    }
  });
  const backdrop = element('div', {
    id: 'ai-agent-dialog-backdrop',
    className: 'dialog-backdrop',
    onclick: (event) => {
      if (event.target === backdrop) {
        closePinForm();
        showSettingsForm('agents');
      }
    },
  }, [
    element('section', {
      id: 'ai-agent-dialog-panel',
      className: 'panel pin-panel settings-panel',
      role: 'dialog',
      'aria-modal': 'true',
      'aria-labelledby': 'ai-agent-form-title',
    }, [form]),
  ]);
  root.append(backdrop);
  nameInput.focus();
}

function showAIPromptForm(prompt = {}) {
  const form = element('form', { id: 'ai-prompt-form', className: 'pin-form provider-form' }, [
    element('h2', { id: 'ai-prompt-form-title', text: prompt.id ? 'Editar prompt' : 'Cadastrar prompt' }),
    element('p', {
      className: 'muted',
      text: 'Digite / no chat IA para localizar este prompt e inserir o texto na mensagem.',
    }),
  ]);
  const nameInput = element('input', {
    id: 'ai-prompt-name-input',
    className: 'name-input',
    type: 'text',
    maxlength: '60',
    required: '',
    placeholder: 'Ex.: Resposta profissional',
    'aria-label': 'Nome do prompt',
  });
  nameInput.value = prompt.name || '';
  const contentInput = element('textarea', {
    id: 'ai-prompt-content-input',
    className: 'name-input provider-models',
    maxlength: '8000',
    required: '',
    placeholder: 'Escreva o texto que será inserido no chat…',
    'aria-label': 'Texto do prompt',
  });
  contentInput.value = prompt.content || '';
  form.append(
    element('label', { id: 'ai-prompt-name-field', className: 'provider-field' }, [element('span', { text: 'Nome' }), nameInput]),
    element('label', { id: 'ai-prompt-content-field', className: 'provider-field' }, [element('span', { text: 'Texto inserido no chat' }), contentInput]),
  );
  const message = element('p', { id: 'ai-prompt-form-message', className: 'form-message', 'data-message': '' });
  form.append(message, element('div', { id: 'ai-prompt-form-actions', className: 'toolbar-actions form-actions' }, [
    element('button', {
      id: 'ai-prompt-cancel-button',
      className: 'button subtle',
      type: 'button',
      text: 'Cancelar',
      onclick: () => {
        closePinForm();
        showSettingsForm('prompts');
      },
    }),
    element('button', { id: 'ai-prompt-submit-button', className: 'button primary', type: 'submit', text: 'Salvar prompt' }),
  ]));
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (busy) return;
    busy = true;
    const submit = form.querySelector('button[type="submit"]');
    submit.disabled = true;
    try {
      await window.whatsAppApp.saveAIPrompt({
        id: prompt.id,
        name: nameInput.value,
        content: contentInput.value,
      });
      appState = await window.whatsAppApp.getState();
      aiPrompts = appState.aiPrompts || [];
      aiPromptMenuUpdate();
      closePinForm();
      showSettingsForm('prompts');
    } catch (error) {
      setMessage(form, error.message);
    } finally {
      busy = false;
      submit.disabled = false;
    }
  });
  const backdrop = element('div', {
    id: 'ai-prompt-dialog-backdrop',
    className: 'dialog-backdrop',
    onclick: (event) => {
      if (event.target === backdrop) {
        closePinForm();
        showSettingsForm('prompts');
      }
    },
  }, [
    element('section', {
      id: 'ai-prompt-dialog-panel',
      className: 'panel pin-panel settings-panel',
      role: 'dialog',
      'aria-modal': 'true',
      'aria-labelledby': 'ai-prompt-form-title',
    }, [form]),
  ]);
  root.append(backdrop);
  nameInput.focus();
}

const whatsAppFormat = window.WhatsAppFormat;
const waEditorBlockTags = new Set([
  'P', 'DIV', 'LI', 'BLOCKQUOTE', 'PRE', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'UL', 'OL',
]);
const waEditorTagByFormat = { bold: 'strong', italic: 'em', strike: 's', mono: 'code' };
const waEditorFormats = [
  {
    key: 'bold',
    tag: 'strong',
    tags: ['strong', 'b'],
    label: 'Negrito',
    title: 'Negrito (Ctrl+B)',
    glyph: 'B',
    className: 'is-bold',
  },
  {
    key: 'italic',
    tag: 'em',
    tags: ['em', 'i'],
    label: 'Itálico',
    title: 'Itálico (Ctrl+I)',
    glyph: 'I',
    className: 'is-italic',
  },
  {
    key: 'strike',
    tag: 's',
    tags: ['s', 'strike', 'del'],
    label: 'Tachado',
    title: 'Tachado (Ctrl+Shift+X)',
    glyph: 'S',
    className: 'is-strike',
  },
  {
    key: 'mono',
    tag: 'code',
    tags: ['code', 'pre', 'kbd', 'samp'],
    label: 'Monoespaçado',
    title: 'Monoespaçado (Ctrl+Shift+M)',
    glyph: '</>',
    className: 'is-mono',
  },
];

function isWaBlockNode(node) {
  return Boolean(node) && node.nodeType === Node.ELEMENT_NODE
    && waEditorBlockTags.has(node.tagName.toUpperCase());
}

function appendWhatsAppRuns(container, runs) {
  for (const run of runs) {
    if (!run.text) continue;
    let node = document.createTextNode(run.text);
    for (const key of ['bold', 'italic', 'strike', 'mono']) {
      if (!run.formats?.[key]) continue;
      const wrapper = document.createElement(waEditorTagByFormat[key]);
      wrapper.append(node);
      node = wrapper;
    }
    container.append(node);
  }
}

function renderWhatsAppPreview(container, text) {
  const lines = whatsAppFormat.parseText(text);
  lines.forEach((line, index) => {
    if (index) container.append(document.createElement('br'));
    if (line.quote) {
      const quote = element('span', { className: 'wa-preview-quote' });
      appendWhatsAppRuns(quote, line.runs);
      container.append(quote);
      return;
    }
    appendWhatsAppRuns(container, line.runs);
  });
}

function extendWhatsAppFormats(node, formats) {
  const next = { ...formats };
  const tag = node.tagName.toLowerCase();
  if (tag === 'strong' || tag === 'b') next.bold = true;
  else if (tag === 'em' || tag === 'i') next.italic = true;
  else if (tag === 's' || tag === 'strike' || tag === 'del') next.strike = true;
  else if (tag === 'code' || tag === 'pre' || tag === 'kbd' || tag === 'samp') next.mono = true;
  if (node.style) {
    const weight = Number.parseInt(node.style.fontWeight, 10);
    if (node.style.fontWeight === 'bold' || weight >= 600) next.bold = true;
    if (node.style.fontStyle === 'italic') next.italic = true;
    const decoration = `${node.style.textDecorationLine || ''} ${node.style.textDecoration || ''}`;
    if (decoration.includes('line-through')) next.strike = true;
  }
  return next;
}

// Reconstrói as linhas e os trechos formatados a partir do DOM do editor.
// O DOM do contenteditable varia conforme a tecla usada, então quebras <br>,
// blocos e marcadores de citação são normalizados aqui.
function collectWhatsAppLines(editor) {
  const lines = [];
  let pending = [];
  let pendingQuote = false;

  const flush = () => {
    lines.push({ quote: pendingQuote, runs: pending });
    pending = [];
    pendingQuote = false;
  };
  const addRun = (text, formats) => {
    const clean = String(text || '').replace(/\u200b/g, '');
    if (!clean) return;
    const last = pending[pending.length - 1];
    if (last && whatsAppFormat.sameFormats(last.formats, formats)) {
      last.text += clean;
      return;
    }
    pending.push({ text: clean, formats: { ...formats } });
  };
  const walk = (node, formats, quote) => {
    if (node.nodeType === Node.TEXT_NODE) {
      addRun(node.nodeValue, formats);
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const tag = node.tagName.toLowerCase();
    if (tag === 'br') {
      // O Chromium costuma deixar um <br> final em blocos vazios ou no fim
      // da última linha; ele é estrutural e não representa uma quebra real.
      if (node.parentElement && isWaBlockNode(node.parentElement) && node === node.parentElement.lastChild) {
        return;
      }
      flush();
      return;
    }
    const block = isWaBlockNode(node);
    if (block && pending.length) flush();
    const isQuote = quote || node.dataset?.quote === 'true' || tag === 'blockquote';
    const nextFormats = extendWhatsAppFormats(node, formats);
    if (block) pendingQuote = isQuote;
    let hadBlockChild = false;
    for (const child of node.childNodes) {
      if (isWaBlockNode(child)) hadBlockChild = true;
      walk(child, nextFormats, isQuote);
    }
    if (block) {
      if (pending.length || pendingQuote) flush();
      // Blocos vazios (como <div><br></div>) representam uma linha em branco.
      // Blocos que terminaram em um bloco filho já tiveram suas linhas fechadas.
      else if (!hadBlockChild) flush();
    }
  };

  for (const child of editor.childNodes) walk(child, {}, false);
  if (pending.length || pendingQuote) flush();
  return lines;
}

function renderWhatsAppEditorValue(editor, text) {
  const lines = whatsAppFormat.parseText(text);
  const source = lines.length ? lines : [{ quote: false, runs: [] }];
  const fragment = document.createDocumentFragment();
  for (const line of source) {
    const lineNode = document.createElement('div');
    lineNode.className = 'wa-editor-line';
    if (line.quote) lineNode.dataset.quote = 'true';
    if (line.runs.length) appendWhatsAppRuns(lineNode, line.runs);
    else lineNode.append(document.createElement('br'));
    fragment.append(lineNode);
  }
  editor.replaceChildren(fragment);
}

function findWhatsAppFormatAncestor(node, editor, tags) {
  let current = node?.nodeType === Node.ELEMENT_NODE ? node : node?.parentElement;
  while (current && current !== editor) {
    if (tags.includes(current.tagName.toLowerCase())) return current;
    current = current.parentElement;
  }
  return null;
}

function unwrapWhatsAppElement(node) {
  const parent = node.parentNode;
  if (!parent) return;
  while (node.firstChild) parent.insertBefore(node.firstChild, node);
  parent.removeChild(node);
  parent.normalize();
}

function createWhatsAppEditor({ value = '', placeholder = '', maxLength = 4096, onChange = () => {} } = {}) {
  const toolbar = element('div', {
    className: 'wa-editor-toolbar',
    role: 'toolbar',
    'aria-label': 'Formatação do WhatsApp',
  });
  const body = element('div', { className: 'wa-editor-body' });
  const placeholderNode = element('div', {
    className: 'wa-editor-placeholder',
    'aria-hidden': 'true',
    text: placeholder,
  });
  const editor = element('div', {
    className: 'wa-editor-input',
    contenteditable: 'true',
    role: 'textbox',
    'aria-multiline': 'true',
    'aria-label': 'Conteúdo formatado da mensagem',
    spellcheck: 'true',
  });
  const counter = element('span', { className: 'wa-editor-counter' });
  const footer = element('div', { className: 'wa-editor-footer' }, [
    element('span', {
      className: 'wa-editor-hint',
      text: 'Enter quebra linha · Selecione o texto e aplique a formatação',
    }),
    counter,
  ]);
  const rootNode = element('div', { className: 'wa-editor' }, [toolbar, body, footer]);
  body.append(placeholderNode, editor);

  const keepSelection = (button) => button.addEventListener('mousedown', (event) => event.preventDefault());
  const formatButtons = new Map();
  for (const format of waEditorFormats) {
    const button = element('button', {
      className: `wa-editor-button ${format.className}`,
      type: 'button',
      title: format.title,
      'aria-label': format.label,
      'aria-pressed': 'false',
      text: format.glyph,
    });
    keepSelection(button);
    button.addEventListener('click', () => applyInlineFormat(format));
    formatButtons.set(format.key, button);
    toolbar.append(button);
  }
  toolbar.append(element('span', { className: 'wa-editor-separator', 'aria-hidden': 'true' }));

  const quoteButton = element('button', {
    className: 'wa-editor-button is-quote',
    type: 'button',
    title: 'Citação (Ctrl+Shift+Q)',
    'aria-label': 'Citação',
    'aria-pressed': 'false',
    text: 'â',
  });
  keepSelection(quoteButton);
  quoteButton.addEventListener('click', toggleQuote);
  const clearButton = element('button', {
    className: 'wa-editor-button is-clear',
    type: 'button',
    title: 'Limpar formatação da seleção',
    'aria-label': 'Limpar formatação',
    text: 'Limpar',
  });
  keepSelection(clearButton);
  clearButton.addEventListener('click', clearFormatting);
  toolbar.append(quoteButton, clearButton);

  function closestLine(node) {
    let current = node?.nodeType === Node.ELEMENT_NODE ? node : node?.parentElement;
    while (current && current !== editor) {
      if (current.parentElement === editor) return current;
      current = current.parentElement;
    }
    return null;
  }

  function ensureLine() {
    const last = editor.lastElementChild;
    if (last) return last;
    const line = element('div', { className: 'wa-editor-line' }, [document.createElement('br')]);
    editor.append(line);
    return line;
  }

  function currentValue() {
    return whatsAppFormat.serializeLines(collectWhatsAppLines(editor));
  }

  function updateToolbarState() {
    const selection = window.getSelection();
    const range = selection && selection.rangeCount ? selection.getRangeAt(0) : null;
    const inside = Boolean(range && editor.contains(range.commonAncestorContainer));
    for (const format of waEditorFormats) {
      const active = inside
        ? Boolean(findWhatsAppFormatAncestor(range.startContainer, editor, format.tags))
        : false;
      formatButtons.get(format.key).setAttribute('aria-pressed', String(active));
    }
    const line = inside ? closestLine(range.startContainer) : null;
    quoteButton.setAttribute('aria-pressed', String(Boolean(line?.dataset.quote === 'true')));
  }

  function sync() {
    const nextValue = currentValue();
    placeholderNode.hidden = Boolean(nextValue);
    const count = nextValue.length;
    counter.textContent = `${count.toLocaleString('pt-BR')} / ${maxLength.toLocaleString('pt-BR')}`;
    counter.classList.toggle('is-limit', count >= maxLength);
    onChange(nextValue);
    updateToolbarState();
  }

  function getSelectedLines() {
    const selection = window.getSelection();
    if (!selection || !selection.rangeCount) return [];
    const range = selection.getRangeAt(0);
    if (!editor.contains(range.commonAncestorContainer)) return [];
    if (range.collapsed) {
      const line = closestLine(range.startContainer);
      return line ? [line] : [ensureLine()];
    }
    let lines = Array.from(editor.children).filter((child) => range.intersectsNode(child));
    if (!lines.length) lines = [ensureLine()];
    return lines;
  }

  function wrapRange(range, tagName) {
    const wrapper = document.createElement(tagName);
    try {
      range.surroundContents(wrapper);
    } catch {
      wrapper.append(range.extractContents());
      range.insertNode(wrapper);
    }
    return wrapper;
  }

  function applyInlineFormat(format) {
    editor.focus();
    const selection = window.getSelection();
    if (!selection || !selection.rangeCount) return;
    const range = selection.getRangeAt(0);
    if (!editor.contains(range.commonAncestorContainer)) return;
    const existing = findWhatsAppFormatAncestor(range.startContainer, editor, format.tags);

    if (range.collapsed) {
      if (existing) {
        // Sai da formatação: o próximo texto digitado volta a ser simples.
        const after = document.createRange();
        after.setStartAfter(existing);
        after.collapse(true);
        selection.removeAllRanges();
        selection.addRange(after);
        updateToolbarState();
        return;
      }
      const wrapper = document.createElement(format.tag);
      const marker = document.createTextNode('\u200b');
      wrapper.append(marker);
      range.insertNode(wrapper);
      const caret = document.createRange();
      caret.setStart(marker, 1);
      caret.collapse(true);
      selection.removeAllRanges();
      selection.addRange(caret);
      sync();
      return;
    }

    if (existing && existing.contains(range.startContainer) && existing.contains(range.endContainer)) {
      unwrapWhatsAppElement(existing);
      sync();
      return;
    }

    const lines = Array.from(editor.children).filter((child) => range.intersectsNode(child));
    if (lines.length > 1) {
      // Formatação não atravessa linhas no WhatsApp. Aplicamos por linha,
      // de baixo para cima para não invalidar os intervalos anteriores.
      for (let index = lines.length - 1; index >= 0; index -= 1) {
        const line = lines[index];
        const lineRange = document.createRange();
        if (line.contains(range.startContainer)) lineRange.setStart(range.startContainer, range.startOffset);
        else lineRange.setStart(line, 0);
        if (line.contains(range.endContainer)) lineRange.setEnd(range.endContainer, range.endOffset);
        else lineRange.setEnd(line, line.childNodes.length);
        if (!lineRange.collapsed) wrapRange(lineRange, format.tag);
      }
      sync();
      return;
    }

    const wrapper = wrapRange(range, format.tag);
    const nextRange = document.createRange();
    nextRange.selectNodeContents(wrapper);
    selection.removeAllRanges();
    selection.addRange(nextRange);
    sync();
  }

  function toggleQuote() {
    const lines = getSelectedLines();
    if (!lines.length) return;
    const allQuoted = lines.every((line) => line.dataset.quote === 'true');
    for (const line of lines) {
      if (allQuoted) delete line.dataset.quote;
      else line.dataset.quote = 'true';
    }
    sync();
    editor.focus();
  }

  function clearFormatting() {
    const selection = window.getSelection();
    if (!selection || !selection.rangeCount) return;
    const range = selection.getRangeAt(0);
    if (!editor.contains(range.commonAncestorContainer)) return;
    for (const line of getSelectedLines()) delete line.dataset.quote;
    if (!range.collapsed) {
      const fragment = range.extractContents();
      const clean = document.createDocumentFragment();
      const copyPlain = (node, target) => {
        if (node.nodeType === Node.TEXT_NODE) {
          target.append(document.createTextNode(node.nodeValue));
          return;
        }
        if (node.nodeType !== Node.ELEMENT_NODE) return;
        if (node.tagName === 'BR') {
          target.append(document.createElement('br'));
          return;
        }
        for (const child of node.childNodes) copyPlain(child, target);
      };
      for (const child of fragment.childNodes) copyPlain(child, clean);
      range.insertNode(clean);
    }
    sync();
  }

  function insertPlainText(text) {
    const selection = window.getSelection();
    const selectedLength = selection && selection.rangeCount ? selection.toString().length : 0;
    const room = Math.max(0, maxLength - (currentValue().length - selectedLength));
    const clipped = String(text || '').slice(0, room);
    if (!clipped) return;
    if (document.execCommand('insertText', false, clipped)) {
      sync();
      return;
    }
    if (!selection || !selection.rangeCount) return;
    const range = selection.getRangeAt(0);
    range.deleteContents();
    const fragment = document.createDocumentFragment();
    clipped.split('\n').forEach((line, index) => {
      if (index) fragment.append(document.createElement('br'));
      if (line) fragment.append(document.createTextNode(line));
    });
    range.insertNode(fragment);
    range.collapse(false);
    selection.removeAllRanges();
    selection.addRange(range);
    sync();
  }

  editor.addEventListener('paste', (event) => {
    event.preventDefault();
    insertPlainText(event.clipboardData?.getData('text/plain') || '');
  });
  editor.addEventListener('drop', (event) => {
    const text = event.dataTransfer?.getData('text/plain');
    if (!text) return;
    event.preventDefault();
    insertPlainText(text);
  });
  editor.addEventListener('input', sync);
  editor.addEventListener('keyup', updateToolbarState);
  editor.addEventListener('mouseup', updateToolbarState);
  editor.addEventListener('focus', updateToolbarState);
  editor.addEventListener('keydown', (event) => {
    if (!(event.ctrlKey || event.metaKey)) return;
    const key = event.key.toLowerCase();
    if (key === 'b' && !event.shiftKey) {
      event.preventDefault();
      applyInlineFormat(waEditorFormats[0]);
    } else if (key === 'i' && !event.shiftKey) {
      event.preventDefault();
      applyInlineFormat(waEditorFormats[1]);
    } else if (event.shiftKey && key === 'x') {
      event.preventDefault();
      applyInlineFormat(waEditorFormats[2]);
    } else if (event.shiftKey && key === 'm') {
      event.preventDefault();
      applyInlineFormat(waEditorFormats[3]);
    } else if (event.shiftKey && key === 'q') {
      event.preventDefault();
      toggleQuote();
    }
  });
  editor.addEventListener('beforeinput', (event) => {
    const type = event.inputType || '';
    if (!type.startsWith('insert')) return;
    const selection = window.getSelection();
    const selectedLength = selection && selection.rangeCount ? selection.toString().length : 0;
    if (currentValue().length - selectedLength >= maxLength) event.preventDefault();
  });

  renderWhatsAppEditorValue(editor, value);
  sync();

  return {
    element: rootNode,
    focus: () => editor.focus(),
    getValue: currentValue,
    setPlaceholder: (text) => {
      placeholderNode.textContent = text || '';
      placeholderNode.hidden = Boolean(currentValue());
    },
    setValue: (text) => {
      renderWhatsAppEditorValue(editor, text || '');
      sync();
    },
  };
}

function createQuickMessageBlockDraft(block = {}) {
  const files = Array.isArray(block.files) ? block.files : [];
  return {
    id: block.id || '',
    mediaType: block.mediaType || 'text',
    content: block.content || '',
    files: files.map((file) => ({
      id: file.id || '',
      name: file.fileName || '',
      mimeType: file.mimeType || '',
      size: file.fileSize || 0,
      previewUrl: '',
      previewPromise: null,
    })),
    fileRequest: 0,
    filePromises: [],
  };
}

function showQuickMessageForm(message = {}, mountForm) {
  const blocks = Array.isArray(message.blocks) ? message.blocks : [];
  const draft = createQuickMessageBlockDraft(blocks[0] || {});
  const form = element('form', { id: 'quick-message-form', className: 'pin-form provider-form quick-message-form' }, [
    element('h2', { id: 'quick-message-form-title', text: message.id ? 'Editar mensagem rápida' : 'Nova mensagem rápida' }),
    element('p', {
      className: 'muted',
      text: 'Cada mensagem rápida tem um único bloco. Ao acionar, nada é enviado automaticamente: textos são inseridos no campo de mensagem e imagens ficam anexadas aguardando o envio.',
    }),
  ]);
  const nameInput = element('input', {
    id: 'quick-message-name-input',
    className: 'name-input',
    type: 'text',
    maxlength: '60',
    required: '',
    placeholder: 'Ex.: Saudação inicial',
    'aria-label': 'Nome interno da mensagem rápida',
  });
  nameInput.value = message.name || '';
  const categoryInput = element('input', {
    id: 'quick-message-category-input',
    className: 'name-input',
    type: 'text',
    maxlength: '40',
    placeholder: 'Ex.: Atendimento',
    'aria-label': 'Categoria da mensagem rápida',
  });
  categoryInput.value = message.category || '';
  if (blocks.length > 1) {
    form.append(element('p', {
      className: 'muted',
      text: 'Esta mensagem tinha vários blocos. Ao salvar, somente o primeiro bloco será mantido.',
    }));
  }

  const typeField = element('label', { id: 'quick-message-type-field', className: 'provider-field' });
  const typeSelect = element('select', {
    id: 'quick-message-type-select',
    className: 'name-input',
    'aria-label': 'Tipo do bloco',
  });
  for (const [value, label] of [
    ['text', 'Texto'],
    ['audio', 'Áudio'],
    ['image', 'Imagem'],
    ['video', 'Vídeo'],
    ['document', 'Documento (PDF)'],
  ]) {
    typeSelect.append(element('option', { value, text: label }));
  }
  typeSelect.value = draft.mediaType;
  typeField.append(element('span', { text: 'Tipo' }), typeSelect);

  const contentField = element('div', { id: 'quick-message-content-field', className: 'provider-field' });
  const contentLabel = element('span', { id: 'quick-message-content-label', text: 'Texto' });
  const contentEditor = createWhatsAppEditor({
    value: draft.content,
    placeholder: 'Texto que será inserido no chat… (Enter quebra linha)',
    maxLength: 4096,
    onChange: (value) => {
      draft.content = value;
    },
  });
  contentField.append(contentLabel, contentEditor.element);

  const fileInput = element('input', {
    id: 'quick-message-file-input',
    className: 'file-input',
    type: 'file',
    'aria-label': 'Arquivos da mensagem rápida',
  });
  const fileInfo = element('p', { id: 'quick-message-file-info', className: 'quick-message-file-info' });
  const fileList = element('div', { id: 'quick-message-file-list', className: 'quick-message-file-list' });
  const fileField = element('div', { id: 'quick-message-file-field', className: 'provider-field' }, [
    element('span', { text: 'Arquivo' }),
    fileInput,
    fileInfo,
    fileList,
  ]);

  const allowsMultiple = () => draft.mediaType === 'image' || draft.mediaType === 'video';
  const fileLimit = () => (allowsMultiple() ? maxQuickMessageBlockFiles : 1);
  let draggedFileIndex = null;

  const syncFileField = () => {
    const isText = draft.mediaType === 'text';
    const isImage = draft.mediaType === 'image';
    fileField.hidden = isText;
    contentField.hidden = isImage;
    fileInput.accept = quickMessageFileAccept[draft.mediaType] || '';
    fileInput.multiple = allowsMultiple();
    contentLabel.textContent = isText ? 'Texto' : 'Legenda (opcional)';
    contentEditor.setPlaceholder(isText
      ? 'Texto que será inserido no chat… (Enter quebra linha)'
      : 'Legenda do arquivo (opcional)…');
  };

  const renderFiles = () => {
    const isImage = draft.mediaType === 'image';
    const limit = fileLimit();
    fileList.className = `quick-message-file-list${isImage ? ' is-image' : ''}`;
    fileList.replaceChildren();
    draft.files.forEach((entry, fileIndex) => {
      const fileLabel = `${entry.name} (${formatFileSize(entry.size)})`;
      const removeButton = element('button', {
        className: 'button subtle quick-block-action',
        type: 'button',
        text: '×',
        title: 'Remover arquivo',
        'aria-label': `Remover arquivo ${fileIndex + 1}`,
        onclick: () => {
          draft.files.splice(fileIndex, 1);
          renderFiles();
        },
      });
      if (!isImage) {
        fileList.append(element('div', { className: 'quick-message-file-row' }, [
          element('span', { className: 'quick-message-file-name', text: fileLabel }),
          removeButton,
        ]));
        return;
      }
      const thumb = element('div', { className: 'quick-message-file-thumb' });
      const preview = element('img', {
        alt: entry.name ? `Prévia de ${entry.name}` : 'Prévia da imagem',
        loading: 'lazy',
      });
      if (entry.previewUrl) {
        preview.src = entry.previewUrl;
      } else if (draft.id) {
        if (!entry.previewPromise) {
          entry.previewPromise = window.whatsAppApp.getQuickMessageFilePreview(draft.id, entry.id || '')
            .then((url) => {
              entry.previewUrl = url;
              return url;
            });
        }
        thumb.classList.add('is-loading');
        entry.previewPromise.then((url) => {
          preview.src = url;
          thumb.classList.remove('is-loading');
        }).catch(() => {
          thumb.classList.remove('is-loading');
          thumb.classList.add('is-error');
        });
      } else {
        thumb.classList.add('is-loading');
      }
      thumb.append(preview);
      const moveFile = (from, to) => {
        if (to < 0 || to >= draft.files.length || from === to) return;
        const [moved] = draft.files.splice(from, 1);
        draft.files.splice(to, 0, moved);
        renderFiles();
      };
      const card = element('div', {
        className: 'quick-message-file-card',
        draggable: 'true',
        'data-file-index': String(fileIndex),
        title: 'Arraste para ordenar',
      }, [
        element('span', {
          className: 'quick-message-file-order',
          text: String(fileIndex + 1),
          title: `Ordem de inserção: ${fileIndex + 1}`,
        }),
        thumb,
        element('span', { className: 'quick-message-file-name', text: fileLabel, title: fileLabel }),
        removeButton,
      ]);
      card.addEventListener('dragstart', (event) => {
        if (event.target.closest('button')) {
          event.preventDefault();
          return;
        }
        draggedFileIndex = fileIndex;
        card.classList.add('is-dragging');
        if (event.dataTransfer) {
          event.dataTransfer.effectAllowed = 'move';
          event.dataTransfer.setData('text/plain', String(fileIndex));
        }
      });
      card.addEventListener('dragend', () => {
        draggedFileIndex = null;
        card.classList.remove('is-dragging');
        fileList.querySelectorAll('.is-drop-target').forEach((node) => {
          node.classList.remove('is-drop-target');
        });
      });
      card.addEventListener('dragover', (event) => {
        if (draggedFileIndex === null) return;
        event.preventDefault();
        card.classList.add('is-drop-target');
      });
      card.addEventListener('dragleave', () => {
        card.classList.remove('is-drop-target');
      });
      card.addEventListener('drop', (event) => {
        event.preventDefault();
        card.classList.remove('is-drop-target');
        if (draggedFileIndex === null) return;
        moveFile(draggedFileIndex, fileIndex);
        draggedFileIndex = null;
      });
      fileList.append(card);
    });
    fileInfo.textContent = draft.files.length
      ? `${draft.files.length} de ${limit} ${limit === 1 ? 'arquivo' : 'arquivos'} selecionado(s).`
      : allowsMultiple()
        ? `Selecione até ${limit} imagens ou vídeos.`
        : 'Selecione um arquivo.';
  };

  typeSelect.addEventListener('change', () => {
    draft.mediaType = typeSelect.value;
    draft.files = [];
    draft.fileRequest += 1;
    draft.filePromises = [];
    syncFileField();
    renderFiles();
  });
  fileInput.addEventListener('change', async () => {
    const selected = Array.from(fileInput.files || []);
    fileInput.value = '';
    if (!selected.length) return;
    const limit = fileLimit();
    const room = limit - draft.files.length;
    if (room <= 0) {
      setMessage(form, `Esta mensagem já tem o máximo de ${limit} arquivo(s).`);
      return;
    }
    if (selected.length > room) {
      setMessage(form, `Esta mensagem aceita no máximo ${limit} arquivo(s).`);
    }
    const usable = selected.slice(0, room);
    if (usable.some((file) => file.size > maxQuickMessageFileBytes)) {
      setMessage(form, 'Cada arquivo deve ter no máximo 16 MB.');
    }
    const accepted = usable.filter((file) => file.size <= maxQuickMessageFileBytes);
    if (!accepted.length) return;
    const requestId = draft.fileRequest + 1;
    draft.fileRequest = requestId;
    const readPromise = Promise.all(accepted.map(async (file) => {
      const dataBase64 = await readFileAsBase64(file);
      const mimeType = draft.mediaType === 'image' ? imageMimeType(file) : (file.type || '');
      return {
        name: file.name,
        mimeType,
        size: file.size,
        dataBase64,
        previewUrl: draft.mediaType === 'image' && mimeType.startsWith('image/')
          ? `data:${mimeType};base64,${dataBase64}`
          : '',
        previewPromise: null,
      };
    })).then((loaded) => {
      if (draft.fileRequest !== requestId) return;
      draft.files.push(...loaded.map((file) => ({ id: '', ...file })));
      setMessage(form, '', false);
      renderFiles();
    }).catch((error) => {
      if (draft.fileRequest !== requestId) return;
      setMessage(form, error.message);
    });
    draft.filePromises.push(readPromise);
    await readPromise;
    draft.filePromises = draft.filePromises.filter((promise) => promise !== readPromise);
  });

  syncFileField();
  renderFiles();
  const nameCategoryGroup = element('div', { id: 'quick-message-name-category-group', className: 'quick-message-name-category-group' }, [
    element('label', { id: 'quick-message-name-field', className: 'provider-field' }, [element('span', { text: 'Nome interno' }), nameInput]),
    element('label', { id: 'quick-message-category-field', className: 'provider-field' }, [element('span', { text: 'Categoria' }), categoryInput]),
  ]);

  form.append(
    nameCategoryGroup,
    typeField,
    contentField,
    fileField,
  );

  const messageNode = element('p', { id: 'quick-message-form-message', className: 'form-message', 'data-message': '' });
  form.append(messageNode, element('div', { id: 'quick-message-form-actions', className: 'toolbar-actions form-actions' }, [
    element('button', {
      id: 'quick-message-cancel-button',
      className: 'button subtle',
      type: 'button',
      text: 'Cancelar',
      onclick: () => {
        closePinForm();
        showSettingsForm('quick-messages');
      },
    }),
    element('button', { id: 'quick-message-submit-button', className: 'button primary', type: 'submit', text: 'Salvar mensagem' }),
  ]));
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (busy) return;
    draft.content = draft.mediaType === 'image' ? '' : contentEditor.getValue();
    busy = true;
    const submit = form.querySelector('button[type="submit"]');
    submit.disabled = true;
    try {
      await Promise.all(draft.filePromises);
      const content = draft.mediaType === 'image' ? '' : draft.content.trim();
      if (draft.mediaType === 'text' && !content) {
        throw new Error('Escreva o texto da mensagem.');
      }
      if (draft.mediaType !== 'text' && !draft.files.length) {
        throw new Error('Selecione ao menos um arquivo.');
      }
      const limit = fileLimit();
      if (draft.files.length > limit) {
        throw new Error(`Selecione no máximo ${limit} arquivo(s).`);
      }
      const block = {
        id: draft.id || undefined,
        mediaType: draft.mediaType,
        content,
        files: draft.files.map((file) => (file.id
          ? { id: file.id }
          : {
            name: file.name,
            mimeType: file.mimeType,
            dataBase64: file.dataBase64,
          })),
      };
      await window.whatsAppApp.saveQuickMessage({
        id: message.id,
        name: nameInput.value,
        category: categoryInput.value,
        blocks: [block],
      });
      appState = await window.whatsAppApp.getState();
      closePinForm();
      showSettingsForm('quick-messages');
    } catch (error) {
      setMessage(form, error.message);
    } finally {
      busy = false;
      submit.disabled = false;
    }
  });

  // O modal novo monta este mesmo formulário dentro do próprio editor, sem
  // criar um segundo backdrop (que ficaria atrás das configurações).
  if (typeof mountForm === 'function') {
    mountForm(form, () => nameInput.focus());
    return;
  }
  const backdrop = element('div', {
    id: 'quick-message-dialog-backdrop',
    className: 'dialog-backdrop',
    onclick: (event) => {
      if (event.target === backdrop) {
        closePinForm();
        showSettingsForm('quick-messages');
      }
    },
  }, [
    element('section', {
      id: 'quick-message-dialog-panel',
      className: 'panel pin-panel settings-panel',
      role: 'dialog',
      'aria-modal': 'true',
      'aria-labelledby': 'quick-message-form-title',
    }, [form]),
  ]);
  root.append(backdrop);
  nameInput.focus();
}

function showSettingsForm(selectedTab = 'general') {
  // Novo modal: delegar sempre que o módulo estiver disponível.
  if (window.settingsModal?.open) {
    const tabMap = {
      general: 'general', providers: 'providers', agents: 'agents', prompts: 'prompts',
      'quick-messages': 'quick', quick: 'quick', appearance: 'appearance', erp: 'erp',
    };
    void window.settingsModal.open(tabMap[selectedTab] || 'general');
    return;
  }
  const sessionMode = root.classList.contains('session-mode');
  const form = element('form', { id: 'settings-form', className: 'pin-form' });
  const settingsHeader = element('div', { id: 'settings-header', className: 'settings-header' }, [
    element('h2', { id: 'settings-title', text: 'Configurações' }),
    element('p', {
      className: 'muted',
      text: 'Gerencie a sessão, o chat IA e a conexão com o ERP.',
    }),
  ]);
  const settingsBody = element('div', { id: 'settings-body', className: 'settings-body' });
  const settingsFooter = element('div', { id: 'settings-footer', className: 'settings-footer' });
  const tabs = element('div', { id: 'settings-tabs', className: 'settings-tabs', role: 'tablist', 'aria-label': 'Configurações' });
  const generalSection = element('section', { id: 'settings-general-panel', className: 'settings-tab-panel', 'data-settings-tab-panel': 'general' });
  const providersSection = element('section', { id: 'settings-providers-panel', className: 'settings-tab-panel', 'data-settings-tab-panel': 'providers', hidden: '' });
  const agentsSection = element('section', { id: 'settings-agents-panel', className: 'settings-tab-panel', 'data-settings-tab-panel': 'agents', hidden: '' });
  const promptsSection = element('section', { id: 'settings-prompts-panel', className: 'settings-tab-panel', 'data-settings-tab-panel': 'prompts', hidden: '' });
  const quickMessagesSection = element('section', { id: 'settings-quick-messages-panel', className: 'settings-tab-panel', 'data-settings-tab-panel': 'quick-messages', hidden: '' });
  const appearanceSection = element('section', { id: 'settings-appearance-panel', className: 'settings-tab-panel', 'data-settings-tab-panel': 'appearance', hidden: '' });
  const erpSection = element('section', { id: 'settings-erp-panel', className: 'settings-tab-panel', 'data-settings-tab-panel': 'erp', hidden: '' });
  const saveSettingsActions = element('div', { id: 'save-settings-actions', className: 'toolbar-actions form-actions' });
  const setSelectedTab = (requestedTab) => {
    const sections = [generalSection, providersSection, agentsSection, promptsSection, quickMessagesSection, appearanceSection, erpSection];
    const tab = sections.some((section) => section.dataset.settingsTabPanel === requestedTab)
      ? requestedTab
      : 'general';
    for (const section of sections) {
      section.hidden = section.dataset.settingsTabPanel !== tab;
    }
    for (const button of tabs.querySelectorAll('[role="tab"]')) {
      const selected = button.dataset.settingsTab === tab;
      button.setAttribute('aria-selected', String(selected));
      button.tabIndex = selected ? 0 : -1;
    }
    saveSettingsActions.hidden = tab !== 'general';
  };
  for (const [tab, title] of [
    ['general', 'Geral'],
    ['providers', 'Provedores'],
    ['agents', 'Agentes'],
    ['prompts', 'Prompts'],
    ['quick-messages', 'Mensagens rápidas'],
    ['appearance', 'Aparência'],
    ['erp', 'ERP'],
  ]) {
    tabs.append(element('button', {
      id: `settings-tab-${tab}`,
      className: 'settings-tab',
      type: 'button',
      role: 'tab',
      text: title,
      'aria-selected': String(tab === selectedTab),
      'data-settings-tab': tab,
      onclick: () => setSelectedTab(tab),
    }));
  }
  tabs.addEventListener('keydown', (event) => {
    if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
    event.preventDefault();
    const buttons = [...tabs.querySelectorAll('[role="tab"]')];
    const currentIndex = buttons.indexOf(event.target);
    const offset = event.key === 'ArrowRight' ? 1 : -1;
    const next = buttons[(currentIndex + offset + buttons.length) % buttons.length];
    setSelectedTab(next.dataset.settingsTab);
    next.focus();
  });
  settingsHeader.append(tabs);
  const timeoutInput = element('input', {
    className: 'name-input',
    type: 'number',
    min: '1',
    max: '1440',
    step: '1',
    required: '',
    'aria-label': 'Tempo para solicitar o PIN novamente, em minutos',
  });
  timeoutInput.value = String(appState.sessionTimeoutMinutes);
  generalSection.append(timeoutInput, element('p', { className: 'muted', text: 'Informe um valor inteiro entre 1 e 1440 minutos.' }));
  generalSection.append(
    element('h3', { className: 'settings-section-title', text: 'Provedores de IA' }),
  );
  providersSection.append(
    element('p', {
      className: 'muted',
      text: 'Configure os provedores e escolha um modelo e provedor padrão para o chat.',
    }),
  );
  const providersList = element('div', { id: 'providers-list', className: 'provider-list' });
  for (const provider of appState.aiProviders || []) {
    const providerCard = element('div', { id: `provider-card-${provider.id}`, className: 'provider-card' }, [
      element('div', { id: `provider-info-${provider.id}`, className: 'provider-card-info' }, [
        element('strong', { text: provider.name }),
        element('span', {
          className: 'muted',
          text: `Chat: ${provider.selectedModel || 'não configurado'}${provider.apiKeyConfigured ? '' : ' · chave ausente'}`,
        }),
        element('span', {
          className: 'muted',
          text: `Transcrição: ${provider.transcriptionModel || 'não configurada'}`,
        }),
      ]),
      element('div', { id: `provider-actions-${provider.id}`, className: 'provider-card-actions' }, [
        element('button', {
          id: `provider-set-default-${provider.id}`,
          className: `button ${provider.isDefault ? 'primary' : 'subtle'}`,
          disabled: !provider.selectedModel,
          type: 'button',
          text: provider.isDefault ? 'Chat padrão' : 'Usar no chat',
          onclick: async () => {
            try {
              await window.whatsAppApp.setDefaultAIProvider(provider.id);
              appState = await window.whatsAppApp.getState();
              closePinForm();
              showSettingsForm();
            } catch (error) {
              setMessage(form, error.message);
            }
          },
        }),
        element('button', {
          id: `provider-set-transcription-${provider.id}`,
          className: `button ${provider.isTranscriptionDefault ? 'primary' : 'subtle'}`,
          disabled: !provider.transcriptionModel || provider.isTranscriptionDefault,
          type: 'button',
          text: provider.isTranscriptionDefault ? 'Transcrição padrão' : 'Usar na transcrição',
          onclick: async () => {
            try {
              await window.whatsAppApp.setDefaultTranscriptionProvider(provider.id);
              appState = await window.whatsAppApp.getState();
              closePinForm();
              showSettingsForm();
            } catch (error) {
              setMessage(form, error.message);
            }
          },
        }),
        element('button', {
          id: `provider-edit-${provider.id}`,
          className: 'button subtle',
          type: 'button',
          text: 'Editar',
          onclick: () => {
            closePinForm();
            showAIProviderForm(provider);
          },
        }),
        element('button', {
          id: `provider-remove-${provider.id}`,
          className: 'button danger',
          type: 'button',
          text: 'Remover',
          onclick: async () => {
            if (!window.confirm(`Remover o provedor ${provider.name}?`)) return;
            try {
              await window.whatsAppApp.removeAIProvider(provider.id);
              appState = await window.whatsAppApp.getState();
              closePinForm();
              showSettingsForm();
            } catch (error) {
              setMessage(form, error.message);
            }
          },
        }),
      ]),
    ]);
    providersList.append(providerCard);
  }
  providersList.append(element('button', {
    className: 'button subtle',
    type: 'button',
    text: '+ Adicionar provedor',
    onclick: () => {
      closePinForm();
      showAIProviderForm();
    },
  }));
  providersSection.append(providersList);

  agentsSection.append(
    element('h3', { className: 'settings-section-title', text: 'Agentes do chat' }),
    element('p', {
      className: 'muted',
      text: 'Crie perfis com instruções próprias e selecione um deles diretamente no chat.',
    }),
  );
  const agentsList = element('div', { id: 'agents-list', className: 'provider-list' });
  for (const agent of appState.aiAgents || []) {
    agentsList.append(element('article', { id: `agent-card-${agent.id}`, className: 'provider-card' }, [
      element('div', { id: `agent-info-${agent.id}`, className: 'provider-card-info' }, [
        element('strong', { text: agent.name }),
        element('span', { className: 'muted', text: agent.instructions }),
      ]),
      element('div', { id: `agent-actions-${agent.id}`, className: 'provider-card-actions' }, [
        element('button', {
          id: `agent-edit-${agent.id}`,
          className: 'button subtle',
          type: 'button',
          text: 'Editar',
          onclick: () => {
            closePinForm();
            showAIAgentForm(agent);
          },
        }),
        element('button', {
          id: `agent-remove-${agent.id}`,
          className: 'button danger',
          type: 'button',
          text: 'Remover',
          onclick: async () => {
            if (!window.confirm(`Remover o agente ${agent.name}?`)) return;
            try {
              await window.whatsAppApp.removeAIAgent(agent.id);
              closePinForm();
              appState = await window.whatsAppApp.getState();
              appState.aiAgents = await window.whatsAppApp.listAIAgents();
              showSettingsForm('agents');
            } catch (error) {
              setMessage(form, error.message);
            }
          },
        }),
      ]),
    ]));
  }
  agentsList.append(element('button', {
    id: 'add-agent-button',
    className: 'button subtle',
    type: 'button',
    text: '+ Cadastrar agente',
    onclick: () => {
      closePinForm();
      showAIAgentForm();
    },
  }));
  agentsSection.append(agentsList);
  promptsSection.append(
    element('h3', { className: 'settings-section-title', text: 'Prompts do chat' }),
    element('p', {
      className: 'muted',
      text: 'Salve textos reutilizáveis. No chat IA, digite / e escolha um prompt para inserir o texto na mensagem.',
    }),
  );
  const promptsList = element('div', { id: 'prompts-list', className: 'provider-list' });
  for (const prompt of appState.aiPrompts || []) {
    promptsList.append(element('article', { id: `prompt-card-${prompt.id}`, className: 'provider-card' }, [
      element('div', { id: `prompt-info-${prompt.id}`, className: 'provider-card-info' }, [
        element('strong', { text: prompt.name }),
        element('span', { className: 'muted', text: prompt.content }),
      ]),
      element('div', { id: `prompt-actions-${prompt.id}`, className: 'provider-card-actions' }, [
        element('button', {
          id: `prompt-edit-${prompt.id}`,
          className: 'button subtle',
          type: 'button',
          text: 'Editar',
          onclick: () => {
            closePinForm();
            showAIPromptForm(prompt);
          },
        }),
        element('button', {
          id: `prompt-remove-${prompt.id}`,
          className: 'button danger',
          type: 'button',
          text: 'Remover',
          onclick: async () => {
            if (!window.confirm(`Remover o prompt ${prompt.name}?`)) return;
            try {
              await window.whatsAppApp.removeAIPrompt(prompt.id);
              appState = await window.whatsAppApp.getState();
              aiPrompts = appState.aiPrompts || [];
              aiPromptMenuUpdate();
              closePinForm();
              showSettingsForm('prompts');
            } catch (error) {
              setMessage(form, error.message);
            }
          },
        }),
      ]),
    ]));
  }
  promptsList.append(element('button', {
    id: 'add-prompt-button',
    className: 'button subtle',
    type: 'button',
    text: '+ Cadastrar prompt',
    onclick: () => {
      closePinForm();
      showAIPromptForm();
    },
  }));
  promptsSection.append(promptsList);
  quickMessagesSection.append(
    element('h3', { className: 'settings-section-title', text: 'Mensagens rápidas' }),
    element('p', {
      className: 'muted',
      text: 'Crie respostas prontas de texto, áudio, imagem, vídeo ou PDF. Elas ficam disponíveis no botão de raio na conversa do WhatsApp e apenas preenchem o chat, sem enviar automaticamente.',
    }),
  );

  const backupStatus = element('p', {
    id: 'quick-messages-backup-status',
    className: 'muted quick-messages-backup-status',
    role: 'status',
  });
  const exportQuickMessagesButton = element('button', {
    id: 'export-quick-messages-button',
    className: 'button subtle',
    type: 'button',
    text: 'Exportar mensagens rápidas (.zip)',
    onclick: async () => {
      if (busy) return;
      busy = true;
      backupStatus.textContent = '';
      importQuickMessagesButton.disabled = true;
      exportQuickMessagesButton.disabled = true;
      try {
        const result = await window.whatsAppApp.exportQuickMessages();
        if (!result.canceled) {
          const warnings = Array.isArray(result.warnings) ? result.warnings : [];
          const details = [`${result.count} mensagem(ns) e ${result.fileCount} arquivo(s) exportados para ${result.filePath}.`];
          if (warnings.length) {
            details.push(`${warnings.length} mensagem(ns) não pôde ser exportada:`, ...warnings);
          }
          backupStatus.textContent = details.join(' ');
        }
      } catch (error) {
        backupStatus.textContent = error.message;
      } finally {
        busy = false;
        importQuickMessagesButton.disabled = false;
        exportQuickMessagesButton.disabled = false;
      }
    },
  });
  const importQuickMessagesButton = element('button', {
    id: 'import-quick-messages-button',
    className: 'button subtle',
    type: 'button',
    text: 'Importar mensagens rápidas',
    onclick: async () => {
      if (busy) return;
      busy = true;
      backupStatus.textContent = '';
      importQuickMessagesButton.disabled = true;
      exportQuickMessagesButton.disabled = true;
      try {
        const result = await window.whatsAppApp.importQuickMessages();
        if (result.canceled) return;
        appState = await window.whatsAppApp.getState();
        closePinForm();
        showSettingsForm('quick-messages');
        const errors = Array.isArray(result.errors) ? result.errors : [];
        const summary = [`${result.imported} de ${result.total} mensagem(ns) importada(s).`];
        if (errors.length) {
          summary.push('', 'Falhas:', ...errors);
        }
        window.alert(summary.join('\n'));
      } catch (error) {
        backupStatus.textContent = error.message;
      } finally {
        busy = false;
        importQuickMessagesButton.disabled = false;
        exportQuickMessagesButton.disabled = false;
      }
    },
  });
  quickMessagesSection.append(element('div', {
    id: 'quick-messages-backup-actions',
    className: 'quick-messages-backup-actions',
  }, [exportQuickMessagesButton, importQuickMessagesButton, backupStatus]));

  const quickMessagesList = element('div', { id: 'quick-messages-list', className: 'provider-list' });
  for (const quickMessage of appState.quickMessages || []) {
    const blocks = Array.isArray(quickMessage.blocks) ? quickMessage.blocks : [];
    const block = blocks[0];
    const typeName = block ? (quickMessageTypeNames[block.mediaType] || block.mediaType) : '';
    let preview = 'Sem bloco';
    if (block?.mediaType === 'text' && block.content.trim()) {
      preview = block.content;
    } else if (block && block.mediaType !== 'text' && block.files?.length) {
      preview = block.files.length > 1
        ? `${typeName} · ${block.files.length} arquivos`
        : `${typeName} · ${block.files[0].fileName}`;
    }
    const previewNode = element('span', { className: 'muted quick-message-preview' });
    if (block?.mediaType === 'text' && block.content.trim()) {
      renderWhatsAppPreview(previewNode, block.content);
    } else {
      previewNode.textContent = preview;
    }
    quickMessagesList.append(element('article', { id: `quick-message-card-${quickMessage.id}`, className: 'provider-card quick-message-card' }, [
      element('div', { id: `quick-message-info-${quickMessage.id}`, className: 'provider-card-info' }, [
        element('strong', { text: quickMessage.name }),
        element('span', {
          className: 'muted',
          text: [typeName, quickMessage.category].filter(Boolean).join(' · '),
        }),
        previewNode,
      ]),
      element('div', { id: `quick-message-actions-${quickMessage.id}`, className: 'provider-card-actions' }, [
        element('button', {
          id: `quick-message-edit-${quickMessage.id}`,
          className: 'button subtle',
          type: 'button',
          text: 'Editar',
          onclick: () => {
            closePinForm();
            showQuickMessageForm(quickMessage);
          },
        }),
        element('button', {
          id: `quick-message-remove-${quickMessage.id}`,
          className: 'button danger',
          type: 'button',
          text: 'Remover',
          onclick: async () => {
            if (!window.confirm(`Remover a mensagem rápida ${quickMessage.name}?`)) return;
            try {
              await window.whatsAppApp.removeQuickMessage(quickMessage.id);
              appState = await window.whatsAppApp.getState();
              closePinForm();
              showSettingsForm('quick-messages');
            } catch (error) {
              setMessage(form, error.message);
            }
          },
        }),
      ]),
    ]));
  }
  quickMessagesList.append(element('button', {
    id: 'add-quick-message-button',
    className: 'button subtle',
    type: 'button',
    text: '+ Nova mensagem rápida',
    onclick: () => {
      closePinForm();
      showQuickMessageForm();
    },
  }));
  quickMessagesSection.append(quickMessagesList);
  appearanceSection.append(
    element('h3', { className: 'settings-section-title', text: 'Aparência' }),
    element('p', { className: 'muted', text: 'Escolha o tema do aplicativo. A opção automática acompanha o tema do Windows.' }),
    makeThemeSetting(),
  );
  erpSection.append(
    element('h3', { className: 'settings-section-title', text: 'Conexão com o ERP' }),
    element('p', {
      className: 'muted',
      text: 'Configure a integração, a sincronização e o histórico do ERP.',
    }),
  );
  settingsBody.append(generalSection, providersSection, agentsSection, promptsSection, quickMessagesSection, appearanceSection, erpSection);
  setSelectedTab(selectedTab);
  // O módulo ERP injeta aqui os nós da conexão (um único conjunto reaproveitado
  // a cada abertura do modal).
  if (typeof window.erpSettings?.mount === 'function') window.erpSettings.mount(erpSection);

  const message = element('p', { className: 'form-message', 'data-message': '' });
  const actionButtons = [
    element('button', {
      className: 'button subtle',
      type: 'button',
      text: 'Cancelar',
      onclick: closePinForm,
    }),
  ];
  actionButtons.push(element('button', {
    className: 'button primary',
    type: 'submit',
    text: 'Salvar',
  }));
  saveSettingsActions.append(...actionButtons);
  settingsFooter.append(message, saveSettingsActions);
  form.append(settingsHeader, settingsBody, settingsFooter);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (busy) return;
    busy = true;
    const submit = form.querySelector('button[type="submit"]');
    submit.disabled = true;
    try {
      await window.whatsAppApp.setSessionTimeout(timeoutInput.valueAsNumber);
      appState = await window.whatsAppApp.getState();
      closePinForm();
      if (!sessionMode) render();
    } catch (error) {
      setMessage(form, error.message);
    } finally {
      busy = false;
      submit.disabled = false;
    }
  });

  const backdrop = element('div', { className: 'dialog-backdrop', onclick: (event) => {
    if (event.target === backdrop) closePinForm();
  } }, [
    element('section', { className: 'panel pin-panel settings-panel', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'settings-title' }, [form]),
  ]);
  form.querySelector('h2').id = 'settings-title';
  root.append(backdrop);
  updateThemeControls();
  timeoutInput.focus();
  timeoutInput.select();
}

function makeAccountCard(account) {
  const card = element('article', { id: `account-card-${account.id}`, className: 'account-card' }, [
    element('div', { id: `account-icon-${account.id}`, className: 'account-icon', text: 'W' }),
    element('div', { id: `account-info-${account.id}`, className: 'account-info' }, [
      element('h3', { text: account.label }),
      element('p', { text: account.hasPin ? 'PIN individual configurado' : 'Precisa configurar um PIN individual' }),
    ]),
  ]);

  const actions = element('div', { id: `account-actions-${account.id}`, className: 'card-actions' });
  actions.append(element('button', {
    id: `account-access-${account.id}`,
    className: 'button primary',
    type: 'button',
    text: account.hasPin ? 'Acessar' : 'Configurar PIN',
    onclick: () => showPinForm(account.hasPin ? 'open' : 'configure', account),
  }));
  actions.append(element('button', {
    id: `account-edit-${account.id}`,
    className: 'button subtle',
    type: 'button',
    text: 'Editar',
    onclick: () => showEditNameForm(account),
  }));
  actions.append(element('button', {
    id: `account-remove-${account.id}`,
    className: 'button danger',
    type: 'button',
    text: 'Remover',
    onclick: async () => {
      if (!window.confirm(`Remover ${account.label}? Isso apagará os dados locais dessa sessão e não pode ser desfeito.`)) return;
      try {
        await window.whatsAppApp.removeAccount(account.id);
        appState = await window.whatsAppApp.getState();
        render();
      } catch (error) {
        window.alert(`Não foi possível remover a conta: ${error.message}`);
      }
    },
  }));
  card.append(actions);
  return card;
}

function showEditNameForm(account) {
  const form = element('form', { id: 'edit-name-form', className: 'pin-form' }, [
    element('h2', { id: 'edit-name-form-title', text: 'Editar nome da conta' }),
    element('p', { className: 'muted', text: 'Escolha um nome para identificar este WhatsApp.' }),
  ]);
  const nameInput = element('input', {
    id: 'edit-name-input',
    className: 'name-input',
    type: 'text',
    maxlength: '40',
    autocomplete: 'off',
    placeholder: 'Nome da conta',
    required: '',
    'aria-label': 'Nome da conta',
  });
  nameInput.value = account.label;
  form.append(nameInput);
  const message = element('p', { id: 'edit-name-form-message', className: 'form-message', 'data-message': '' });
  form.append(message, element('div', { id: 'edit-name-form-actions', className: 'toolbar-actions form-actions' }, [
    element('button', {
      id: 'edit-name-cancel-button',
      className: 'button subtle',
      type: 'button',
      text: 'Cancelar',
      onclick: closePinForm,
    }),
    element('button', {
      id: 'edit-name-submit-button',
      className: 'button primary',
      type: 'submit',
      text: 'Salvar nome',
    }),
  ]));
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (busy) return;
    busy = true;
    const submit = form.querySelector('button[type="submit"]');
    submit.disabled = true;
    try {
      await window.whatsAppApp.setAccountName(account.id, nameInput.value);
      appState = await window.whatsAppApp.getState();
      closePinForm();
      render();
    } catch (error) {
      setMessage(form, error.message);
    } finally {
      busy = false;
      submit.disabled = false;
    }
  });

  const backdrop = element('div', { id: 'edit-name-dialog-backdrop', className: 'dialog-backdrop', onclick: (event) => {
    if (event.target === backdrop) closePinForm();
  } }, [
    element('section', { id: 'edit-name-dialog-panel', className: 'panel pin-panel', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'edit-name-form-title' }, [form]),
  ]);
  root.append(backdrop);
  nameInput.focus();
  nameInput.select();
}

function showPinForm(mode, account, wasLockedForInactivity = false) {
  const isSetup = mode !== 'open';
  const title = mode === 'add'
    ? 'Adicionar WhatsApp'
    : mode === 'configure'
      ? `Criar PIN para ${account.label}`
      : `Acessar ${account.label}`;
  const description = mode === 'open'
    ? wasLockedForInactivity
      ? `A sessão foi bloqueada após ${appState.sessionTimeoutMinutes} minutos sem interação. Digite o PIN para continuar.`
      : 'Digite o PIN exclusivo desta conta.'
    : 'Crie um PIN numérico de 4 a 12 dígitos para esta conta.';
  const form = element('form', { id: 'pin-form', className: 'pin-form' });
  form.append(
    element('div', { id: 'pin-shield', className: 'shield', text: 'â—' }),
    element('h2', { id: 'pin-form-title', text: title }),
    element('p', { className: 'muted', text: description }),
  );

  let nameInput;
  if (mode === 'add') {
    nameInput = element('input', {
      id: 'pin-name-input',
      className: 'name-input',
      type: 'text',
      maxlength: '40',
      autocomplete: 'off',
      placeholder: 'Nome da conta (ex.: Pessoal)',
      required: '',
      'aria-label': 'Nome da conta',
    });
    form.append(nameInput);
  }

  const pin = element('input', {
    id: 'pin-input',
    className: 'pin-input',
    type: 'password',
    inputmode: 'numeric',
    pattern: '[0-9]*',
    minlength: '4',
    maxlength: '12',
    autocomplete: isSetup ? 'new-password' : 'current-password',
    placeholder: isSetup ? 'Crie um PIN' : 'PIN desta conta',
    required: '',
    'aria-label': isSetup ? 'Crie um PIN' : 'PIN desta conta',
  });
  form.append(pin);
  let confirmation;
  if (isSetup) {
    confirmation = element('input', {
      id: 'pin-confirmation-input',
      className: 'pin-input',
      type: 'password',
      inputmode: 'numeric',
      pattern: '[0-9]*',
      minlength: '4',
      maxlength: '12',
      autocomplete: 'new-password',
      placeholder: 'Confirme o PIN',
      required: '',
      'aria-label': 'Confirme o PIN',
    });
    form.append(confirmation);
  }

  const message = element('p', { id: 'pin-form-message', className: 'form-message', 'data-message': '' });
  const actions = element('div', { id: 'pin-form-actions', className: 'toolbar-actions form-actions' }, [
    element('button', {
      id: 'pin-cancel-button',
      className: 'button subtle',
      type: 'button',
      text: 'Cancelar',
      onclick: closePinForm,
    }),
    element('button', {
      id: 'pin-submit-button',
      className: 'button primary',
      type: 'submit',
      text: isSetup ? (mode === 'add' ? 'Adicionar e abrir' : 'Salvar e abrir') : 'Acessar WhatsApp',
    }),
  ]);
  form.append(message, actions);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (busy) return;
    const tPinSubmit = performance.now();
    busy = true;
    diag('submit do PIN iniciado', { mode, accountId: account?.id });
    const submit = form.querySelector('button[type="submit"]');
    submit.disabled = true;
    try {
      let accountId = account && account.id;
      if (mode === 'add') {
        ({ id: accountId } = await window.whatsAppApp.addAccount(nameInput.value, pin.value, confirmation.value));
      } else if (mode === 'configure') {
        await window.whatsAppApp.setAccountPin(accountId, pin.value, confirmation.value);
      }
      diag('chamando openAccount', accountId);
      const { lockDeadline } = await window.whatsAppApp.openAccount(accountId, pin.value);
      diag('openAccount concluído', { accountId, lockDeadline, durationMs: Math.round(performance.now() - tPinSubmit) });
      closePinForm();
      diag('chamando showAccountSession', accountId);
      showAccountSession(account || {
        id: accountId,
        label: nameInput.value.trim(),
      }, lockDeadline);
      diag('showAccountSession retornou', { accountId, totalDurationMs: Math.round(performance.now() - tPinSubmit) });
    } catch (error) {
      diag('ERRO no submit do PIN', { message: error.message, stack: error.stack, durationMs: Math.round(performance.now() - tPinSubmit) });
      setMessage(form, error.message);
      pin.select();
      if (mode === 'add') {
        appState = await window.whatsAppApp.getState();
        render();
      }
    } finally {
      busy = false;
      submit.disabled = false;
    }
  });

  const backdrop = element('div', { id: 'pin-dialog-backdrop', className: 'dialog-backdrop', onclick: (event) => {
    if (event.target === backdrop) closePinForm();
  } }, [
    element('section', { id: 'pin-dialog-panel', className: 'panel pin-panel', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'pin-form-title' }, [form]),
  ]);
  root.append(backdrop);
  (nameInput || pin).focus();
}

let aiChatPanelCache = null;
let aiChatPanelAccountId = null;

function buildAIChatPanel(accountId) {
  if (aiChatPanelCache && aiChatPanelAccountId === accountId) {
    return aiChatPanelCache;
  }
  aiChatPanelAccountId = accountId;
  aiChatPanelCache = makeAIChatPanel(accountId);
  return aiChatPanelCache;
}

function showAccountSession(account, lockDeadline) {
  const t0 = performance.now();
  diag('showAccountSession INÍCIO', account.id);
  removeConversationChangedListener?.();
  removeConversationChangedListener = undefined;
  clearGeneralNoteSaveTimers();
  clearTimeout(conversationNoteSaveTimer);
  clearInterval(conversationNoteRefreshTimer);
  conversationNoteSaveTimer = undefined;
  conversationNoteRefreshTimer = undefined;
  sessionLockDeadline = lockDeadline;
  aiChatMessages = [];
  aiConversationId = undefined;
  aiConversationContext = '';
  aiConversationGeneration += 1;
  aiSelectedAgentId = '';
  aiChatBusy = false;
  aiChatPhase = '';
  aiChatError = '';
  aiSidebarTab = 'chat';
  aiChatOpen = false;
  sessionAccountId = account.id;
  root.classList.add('session-mode');
  root.replaceChildren();
  perfLog('showAccountSession setup DOM', { durationMs: Math.round(performance.now() - t0) });

  const webview = element('webview', {
    id: `session-webview-${account.id}`,
    className: 'session-webview',
    src: 'https://web.whatsapp.com/',
    partition: `persist:wa-${account.id}`,
    title: `WhatsApp Web — ${account.label}`,
    // Permite que setWindowOpenHandler encaminhe os links sem criar janelas no app.
    allowpopups: '',
  });
  diag('webview criada', { id: webview.id, src: webview.getAttribute('src'), partition: webview.getAttribute('partition') });
  const message = element('p', {
    id: 'session-message',
    className: 'session-message is-loading',
    text: 'Carregando WhatsApp Web…',
  });
  let sessionLoadFailed = false;
  const showSessionMessage = (text) => {
    message.textContent = text;
    message.classList.remove('is-loading');
    message.hidden = false;
    sessionLoadFailed = true;
  };
  clearTimeout(sessionLoadTimeout);
  // O WhatsApp Web é pesado e a rede pode ser lenta, então o aviso de demora
  // só aparece depois de um tempo generoso. O aviso de carregamento já cobre
  // os primeiros segundos para a área nunca ficar preta sem explicação.
  sessionLoadTimeout = setTimeout(() => {
    if (!root.classList.contains('session-mode')) return;
    if (root.querySelector('.session-webview') !== webview) return;
    if (sessionLoadFailed) return;
    showSessionMessage('O WhatsApp Web está demorando para carregar. Se a tela continuar preta, volte ao menu e acesse a conta novamente.');
  }, 60000);
  webview.addEventListener('dom-ready', () => {
    diag('webview dom-ready');
    clearTimeout(sessionLoadTimeout);
    if (sessionLoadFailed) return;
    message.hidden = true;
  });
  webview.addEventListener('did-start-loading', () => diag('webview did-start-loading'));
  webview.addEventListener('did-finish-load', () => diag('webview did-finish-load'));
  webview.addEventListener('did-attach', () => diag('webview did-attach'));
  webview.addEventListener('destroyed', () => {
    diag('webview destroyed');
    clearTimeout(sessionLoadTimeout);
  });
  webview.addEventListener('did-fail-load', (event) => {
    diag('webview did-fail-load', { code: event.errorCode, description: event.errorDescription, mainFrame: event.isMainFrame });
    // -3 (ERR_ABORTED) costuma ser um cancelamento intencional; subframes não afetam a tela principal.
    if (event.errorCode === -3 || !event.isMainFrame) return;
    showSessionMessage(`Não foi possível carregar o WhatsApp Web (código ${event.errorCode}): ${event.errorDescription || 'erro desconhecido'}`);
    console.error('[webview] falha ao carregar:', event.errorCode, event.errorDescription, event.validatedURL);
  });
  // A tela preta sem erro de load costuma ser a queda do processo de GPU ou do
  // renderer do guest. Nesses eventos a <webview> fica morta e silenciosa;
  // avisar é melhor do que deixar o usuário olhando para uma tela vazia.
  webview.addEventListener('gpu-crashed', () => {
    diag('webview gpu-crashed');
    showSessionMessage('O processamento gráfico do WhatsApp falhou e a tela pode ficar preta. Volte ao menu e acesse a conta novamente.');
    console.error('[webview] GPU do guest falhou.');
  });
  webview.addEventListener('crashed', () => {
    diag('webview crashed');
    showSessionMessage('A sessão do WhatsApp parou de responder. Volte ao menu e acesse a conta novamente.');
    console.error('[webview] processo do guest falhou.');
  });

  webview.addEventListener('console-message', (event) => {
    if (event.level === 'error' || event.level === 'warning') {
      console[event.level === 'error' ? 'error' : 'warn'](
        `[webview ${event.level}] ${event.message}`,
        event.source ? `${event.source}:${event.lineNumber}:${event.columnNumber}` : '',
      );
    }
  });

  const toolbar = element('header', { id: 'session-toolbar', className: 'session-toolbar' }, [
    element('div', { id: 'session-heading', className: 'session-heading' }, [
      element('h1', { text: account.label }),
      element('p', { text: 'WhatsApp Web' }),
    ]),
    element('div', { id: 'session-toolbar-actions', className: 'toolbar-actions' }, [
      element('div', { id: 'session-status', className: 'session-status' }, [
        makeResourceUsage(),
        element('span', {
          id: 'session-countdown',
          className: 'session-countdown',
          'data-lock-countdown': '',
          'aria-live': 'off',
        }),
      ]),
      element('button', {
        id: 'ai-chat-toggle',
        className: 'button subtle',
        type: 'button',
        text: 'Abrir menu lateral',
        'aria-pressed': 'false',
        'data-ai-chat-toggle': '',
        onclick: () => toggleAIChatPanel(account.id),
      }),
      makeSettingsButton(true),
      element('button', {
        id: 'return-to-menu-button',
        className: 'button primary',
        type: 'button',
        text: 'Voltar ao menu',
        onclick: () => returnToMenu(webview),
      }),
    ]),
  ]);

  const workspace = element('div', { id: 'session-workspace', className: 'session-workspace' }, [
    webview,
  ]);

  root.append(element('section', { id: 'account-session', className: 'account-session chat-collapsed' }, [
    toolbar,
    message,
    workspace,
    // Painel IA será inserido sob demanda (lazy) como coluna lateral da sessão.
    element('div', { id: 'ai-chat-panel-placeholder' }),
  ]));

  diag('UI da sessão inserida no DOM (webview only)');
  updateSessionCountdown();
  diag('showAccountSession FIM', account.id);
}

function toggleAIChatPanel(accountId) {
  const session = root.querySelector('.account-session');
  const toggleButton = root.querySelector('[data-ai-chat-toggle]');
  const placeholder = root.querySelector('#ai-chat-panel-placeholder');

  if (!session || !toggleButton || !placeholder) return;

  aiChatOpen = !aiChatOpen;
  perfLog('toggle inicio', { aiChatOpen });

  if (aiChatOpen) {
    toggleButton.textContent = 'Fechar menu lateral';
    toggleButton.setAttribute('aria-pressed', 'true');
    // Abre o menu imediatamente e carrega o conteÇ§do em seguida para nÇœo travar a UI.
    if (!placeholder.hasChildNodes()) {
      const loading = element('aside', {
        id: 'ai-chat-sidebar',
        className: 'ai-chat-sidebar ai-chat-sidebar-loading',
        'aria-label': 'Chat e anotações',
        'aria-busy': 'true',
      }, [
        element('div', { className: 'ai-chat-loading-state' }, [
          element('p', { className: 'ai-chat-loading-title', text: 'Carregando menu lateral...' }),
          element('p', { className: 'ai-chat-loading-hint', text: 'Abrindo ferramentas e dados em segundo plano.' }),
        ]),
      ]);
      placeholder.append(loading);
      session.classList.remove('chat-collapsed');
      perfLog('sidebar shell aberto (loading)', {});

      const mountPanel = () => {
        if (!aiChatOpen || !placeholder.isConnected) return;
        // Se outra renderização já montou o painel real, não substitui.
        if (placeholder.querySelector('#ai-chat-header')) return;
        const t0 = performance.now();
        diag('construindo painel IA (lazy)');
        const panel = buildAIChatPanel(accountId);
        placeholder.replaceChildren(panel);
        perfLog('painel IA inserido no DOM', { durationMs: Math.round(performance.now() - t0) });
      };

      if (typeof requestAnimationFrame === 'function') {
        requestAnimationFrame(() => setTimeout(mountPanel, 0));
      } else {
        setTimeout(mountPanel, 0);
      }
      return;
    }
    session.classList.remove('chat-collapsed');
    perfLog('chat-collapsed removido', {});
  } else {
    session.classList.add('chat-collapsed');
    toggleButton.textContent = 'Abrir menu lateral';
    toggleButton.setAttribute('aria-pressed', 'false');
  }
}


function makeAIChatTypingIndicator() {
  return element('div', {
    className: 'ai-chat-typing',
    'data-ai-chat-typing': '',
  }, [
    element('span', {
      className: 'ai-chat-typing-label',
      text: aiChatPhase || 'A IA está processando sua pergunta…',
    }),
    element('span', { className: 'ai-chat-typing-dots', 'aria-hidden': 'true' }, [
      element('span'),
      element('span'),
      element('span'),
    ]),
  ]);
}

function renderAIChatMessages(container) {
  container.replaceChildren();
  if (!aiChatMessages.length && !aiChatBusy && !aiChatError) {
    container.append(element('p', {
      className: 'ai-chat-empty',
      text: 'Pergunte sobre a conversa aberta, peça insights ou ajuda para formular uma resposta.',
    }));
    return;
  }
  for (const message of aiChatMessages) {
    container.append(element('div', {
      className: `ai-chat-message ${message.role === 'user' ? 'user' : 'assistant'}`,
      text: message.content,
    }));
  }
  if (aiChatBusy) {
    container.append(makeAIChatTypingIndicator());
  } else if (aiChatError) {
    container.append(element('div', {
      className: 'ai-chat-message assistant ai-chat-error',
      text: aiChatError,
    }));
  }
  container.scrollTop = container.scrollHeight;
}

function makeAIChatPanel(accountId) {
  const t0 = performance.now();
  perfLog('makeAIChatPanel INICIO', { accountId });
  const messages = element('div', { id: 'ai-chat-messages', className: 'ai-chat-messages', 'aria-live': 'polite' });
  const status = element('p', { id: 'ai-chat-status', className: 'ai-chat-status', 'data-ai-chat-status': '' });
  const conversationSelect = element('select', {
    id: 'ai-chat-conversation-select',
    className: 'name-input ai-chat-conversation-select',
    'aria-label': 'Conversas salvas do chat IA',
    disabled: '',
  });
  const newConversationButton = element('button', {
    id: 'ai-chat-new-conversation-button',
    className: 'button subtle ai-chat-new-conversation',
    type: 'button',
    text: 'Nova conversa',
    'aria-label': 'Iniciar nova conversa',
    title: 'Iniciar nova conversa',
    disabled: '',
    onclick: () => void startNewConversation(),
  });
  const agentSelect = element('select', {
    id: 'ai-chat-agent-select',
    className: 'name-input ai-chat-agent-select',
    'aria-label': 'Agente para esta conversa',
    'data-chat-agent': '',
  });
  const input = element('textarea', {
    id: 'ai-chat-input',
    className: 'ai-chat-input',
    rows: '3',
    maxlength: '8000',
    placeholder: 'Carregando conversas…',
    'aria-label': 'Mensagem para o chat IA',
    role: 'combobox',
    'aria-autocomplete': 'list',
    'aria-expanded': 'false',
    'aria-controls': 'ai-prompt-suggestions',
    disabled: '',
  });
  perfLog('makeAIChatPanel elements created', { durationMs: Math.round(performance.now() - t0) });
  const promptSuggestions = element('div', {
    id: 'ai-prompt-suggestions',
    className: 'ai-prompt-suggestions',
    role: 'listbox',
    hidden: '',
  });
  let promptMatches = [];
  let selectedPromptIndex = 0;
  let activePromptToken;
  const hidePromptSuggestions = () => {
    promptSuggestions.hidden = true;
    input.setAttribute('aria-expanded', 'false');
    activePromptToken = undefined;
    promptMatches = [];
  };
  const updatePromptSuggestions = () => {
    const cursor = input.selectionStart;
    const prefix = input.value.slice(0, cursor);
    const match = prefix.match(/(^|\s)\/([^\s/]*)$/);
    if (!match) {
      hidePromptSuggestions();
      return;
    }
    activePromptToken = {
      start: prefix.length - match[0].length + match[1].length,
      end: cursor,
    };
    const search = match[2].toLocaleLowerCase();
    promptMatches = aiPrompts.filter(({ name }) => name.toLocaleLowerCase().includes(search));
    selectedPromptIndex = Math.min(selectedPromptIndex, Math.max(0, promptMatches.length - 1));
    promptSuggestions.replaceChildren();
    if (!promptMatches.length) {
      promptSuggestions.append(element('p', {
        className: 'ai-prompt-empty',
        text: aiPrompts.length ? 'Nenhum prompt encontrado.' : 'Nenhum prompt cadastrado. Adicione em Configurações.',
      }));
    } else {
      promptMatches.forEach((prompt, index) => {
        const option = element('button', {
          id: `ai-prompt-option-${index}`,
          className: 'ai-prompt-option',
          type: 'button',
          role: 'option',
          'aria-selected': String(index === selectedPromptIndex),
          onmousedown: (event) => event.preventDefault(),
          onclick: () => insertPrompt(prompt),
        }, [
          element('strong', { text: prompt.name }),
          element('span', { text: prompt.content }),
        ]);
        promptSuggestions.append(option);
      });
    }
    promptSuggestions.hidden = false;
    input.setAttribute('aria-expanded', 'true');
  };
  const insertPrompt = (prompt) => {
    if (!activePromptToken) return;
    const before = input.value.slice(0, activePromptToken.start);
    const after = input.value.slice(activePromptToken.end);
    if (before.length + prompt.content.length + after.length > 8000) {
      status.textContent = 'O prompt excede o limite de 8000 caracteres da mensagem.';
      status.classList.add('error');
      return;
    }
    input.value = `${before}${prompt.content}${after}`;
    const cursor = before.length + prompt.content.length;
    input.setSelectionRange(cursor, cursor);
    hidePromptSuggestions();
    status.textContent = '';
    status.classList.remove('error');
    input.focus();
  };
  input.addEventListener('input', () => {
    selectedPromptIndex = 0;
    updatePromptSuggestions();
  });
  input.addEventListener('click', updatePromptSuggestions);
  input.addEventListener('keyup', updatePromptSuggestions);
  input.addEventListener('keydown', (event) => {
    if (promptSuggestions.hidden || event.isComposing) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      hidePromptSuggestions();
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      if (!promptMatches.length) return;
      event.preventDefault();
      const direction = event.key === 'ArrowDown' ? 1 : -1;
      selectedPromptIndex = (selectedPromptIndex + direction + promptMatches.length) % promptMatches.length;
      promptSuggestions.querySelectorAll('[role="option"]').forEach((option, index) => {
        option.setAttribute('aria-selected', String(index === selectedPromptIndex));
      });
    } else if (
      event.key === 'Enter'
      && !event.ctrlKey
      && !event.metaKey
      && !event.shiftKey
      && !event.altKey
      && promptMatches.length
    ) {
      event.preventDefault();
      insertPrompt(promptMatches[selectedPromptIndex]);
    }
  });
  aiPromptMenuUpdate = updatePromptSuggestions;
  perfLog('makeAIChatPanel input/handlers done', { durationMs: Math.round(performance.now() - t0) });
  const sendButton = element('button', {
    id: 'ai-chat-send-button',
    className: 'button primary',
    type: 'submit',
    text: 'Enviar',
    disabled: '',
  });
  const interruptButton = element('button', {
    id: 'ai-chat-interrupt-button',
    className: 'button danger',
    type: 'button',
    hidden: '',
    text: 'Interromper',
    'aria-label': 'Interromper a resposta da IA',
    title: 'Interromper a resposta da IA',
    onclick: () => {
      aiChatAborting = true;
      const requestId = aiChatRequestId;
      aiChatRequestId = '';
      window.whatsAppApp.abortAIChat(requestId);
      setChatPhase('Interrompendo…');
    },
  });
  const contextButton = element('button', {
    id: 'ai-chat-context-button',
    className: 'button subtle',
    type: 'button',
    text: 'Contexto',
    'aria-label': 'Ver e editar o contexto enviado à IA',
    onclick: openAIContextModal,
  });
  let savedConversationCount = 0;
  let chatInitialized = false;
  const updateChatControls = () => {
    input.disabled = aiChatBusy;
    input.placeholder = aiConversationId
      ? 'Escreva sua pergunta…'
      : 'Escreva sua pergunta… (uma nova conversa será criada)';
    sendButton.disabled = aiChatBusy;
    sendButton.hidden = aiChatBusy;
    interruptButton.hidden = !aiChatBusy;
    agentSelect.disabled = aiChatBusy;
    conversationSelect.disabled = aiChatBusy || !savedConversationCount;
    newConversationButton.disabled = aiChatBusy || !chatInitialized;
    const panelNewButton = document.querySelector('#ai-conversations-new-button');
    if (panelNewButton) panelNewButton.disabled = aiChatBusy || !chatInitialized;
    const initialStateButton = messages.querySelector('.ai-chat-initial .ai-chat-new-conversation');
    if (initialStateButton) initialStateButton.disabled = aiChatBusy;
  };
  const setChatPhase = (phase) => {
    aiChatPhase = phase;
    status.textContent = phase;
    status.classList.remove('error');
    const label = messages.querySelector('.ai-chat-typing-label');
    if (label) {
      label.textContent = phase || 'A IA está processando sua pergunta…';
      messages.scrollTop = messages.scrollHeight;
    }
  };
  const renderChatInitialState = () => {
    messages.replaceChildren(element('div', { id: 'ai-chat-initial-state', className: 'ai-chat-initial' }, [
      element('p', { className: 'ai-chat-initial-title', text: 'Chat IA' }),
      element('p', {
        className: 'ai-chat-initial-hint',
        text: 'Nenhuma conversa é aberta automaticamente. Envie sua mensagem para iniciar uma nova conversa ou selecione uma conversa salva acima.',
      }),
      element('button', {
        id: 'ai-chat-initial-new-conversation',
        className: 'button primary ai-chat-new-conversation',
        type: 'button',
        text: 'Nova conversa',
        onclick: () => void startNewConversation(),
      }),
    ]));
  };
  async function startNewConversation() {
    closeConversationsPanel();
    if (aiChatBusy || !chatInitialized) return;
    const generation = ++aiConversationGeneration;
    aiConversationId = undefined;
    aiChatMessages = [];
    aiChatBusy = true;
    aiChatPhase = '';
    aiChatError = '';
    status.textContent = 'Criando nova conversa…';
    status.classList.remove('error');
    conversationSelect.value = '';
    renderChatInitialState();
    updateChatControls();
    try {
      const conversation = await window.whatsAppApp.createAIConversation();
      if (generation !== aiConversationGeneration) return;
      aiConversationId = conversation.id;
      await window.whatsAppApp.saveAIConversation({
        id: aiConversationId,
        messages: aiChatMessages,
        agentId: aiSelectedAgentId,
      });
      if (generation !== aiConversationGeneration) return;
      await refreshConversations();
      if (generation !== aiConversationGeneration) return;
      agentSelect.value = aiSelectedAgentId;
      status.textContent = '';
      status.classList.remove('error');
      renderAIChatMessages(messages);
      input.focus();
    } catch (error) {
      if (generation !== aiConversationGeneration) return;
      status.textContent = error.message;
      status.classList.add('error');
      renderChatInitialState();
    } finally {
      aiChatBusy = false;
      updateChatControls();
    }
  }
  async function refreshConversations() {
    const generation = aiConversationGeneration;
    const conversations = await window.whatsAppApp.listAIConversations();
    if (generation !== aiConversationGeneration) return;
    savedConversationCount = conversations.length;
    const options = [
      element('option', {
        value: '',
        text: conversations.length ? 'Selecione uma conversa salva…' : 'Nenhuma conversa salva',
      }),
      ...conversations.map((conversation) => element('option', {
        value: conversation.id,
        text: `${conversation.title} · ${new Date(conversation.updatedAt).toLocaleString()}`,
      })),
    ];
    conversationSelect.replaceChildren(...options);
    conversationSelect.value = aiConversationId && conversations.some(({ id }) => id === aiConversationId)
      ? aiConversationId
      : '';
    conversationSelect.disabled = aiChatBusy || !savedConversationCount;
    if (aiConversationsPanelOpen && conversationsPanel.isConnected) {
      void renderConversationsList();
    }
  }
  async function openConversation(id) {
    const generation = aiConversationGeneration;
    const conversation = await window.whatsAppApp.getAIConversation(id);
    if (generation !== aiConversationGeneration) return;
    aiConversationId = conversation.id;
    aiSelectedAgentId = conversation.agentId || '';
    aiChatMessages = conversation.messages;
    aiChatPhase = '';
    aiChatError = '';
    conversationSelect.value = conversation.id;
    agentSelect.value = aiSelectedAgentId;
    status.textContent = '';
    status.classList.remove('error');
    updateChatControls();
    renderAIChatMessages(messages);
  }
  conversationSelect.addEventListener('change', async () => {
    closeConversationsPanel();
    if (!conversationSelect.value || aiChatBusy) return;
    const generation = ++aiConversationGeneration;
    try {
      await openConversation(conversationSelect.value);
    } catch (error) {
      if (generation !== aiConversationGeneration) return;
      conversationSelect.value = aiConversationId || '';
      status.textContent = error.message;
      status.classList.add('error');
    }
  });
  removeConversationChangedListener = window.whatsAppApp.onConversationChanged(() => {
    const generation = ++aiConversationGeneration;
    aiConversationId = undefined;
    aiConversationContext = '';
    aiChatMessages = [];
    aiChatPhase = '';
    aiChatError = '';
    status.textContent = '';
    status.classList.remove('error');
    conversationSelect.value = '';
    root.querySelector('.ai-context-modal')?.closest('.dialog-backdrop')?.remove();
    renderChatInitialState();
    updateChatControls();
    void refreshConversations().catch((error) => {
      if (generation !== aiConversationGeneration) return;
      status.textContent = error.message;
      status.classList.add('error');
    });
  });
  agentSelect.addEventListener('change', async () => {
    aiSelectedAgentId = agentSelect.value;
    if (!aiConversationId) return;
    agentSelect.disabled = true;
    try {
      await window.whatsAppApp.saveAIConversation({
        id: aiConversationId,
        messages: aiChatMessages,
        agentId: aiSelectedAgentId,
      });
      status.textContent = '';
      status.classList.remove('error');
    } catch (error) {
      status.textContent = error.message;
      status.classList.add('error');
    } finally {
      agentSelect.disabled = aiChatBusy;
    }
  });
  void (async () => {
    try {
      const [agents, savedPrompts] = await Promise.all([
        window.whatsAppApp.listAIAgents(),
        window.whatsAppApp.listAIPrompts(),
      ]);
      aiPrompts = savedPrompts;
      chatInitialized = true;
      agentSelect.replaceChildren(
        element('option', { value: '', text: 'Sem agente' }),
        ...agents.map((agent) => element('option', { value: agent.id, text: agent.name })),
      );
      aiConversationId = undefined;
      aiSelectedAgentId = '';
      aiChatMessages = [];
      agentSelect.value = '';
      await refreshConversations();
      renderChatInitialState();
      updateChatControls();
    } catch (error) {
      chatInitialized = true;
      status.textContent = error.message;
      status.classList.add('error');
      renderChatInitialState();
      updateChatControls();
    }
  })();
  const onConversationSaved = async () => {
    await refreshConversations();
    conversationSelect.value = aiConversationId;
    if (aiConversationsPanelOpen && conversationsPanel.isConnected) {
      void renderConversationsList();
    }
  };
  const form = element('form', { className: 'ai-chat-composer' }, [
    promptSuggestions,
    input,
    element('div', { className: 'ai-chat-controls' }, [
      agentSelect,
      contextButton,
      sendButton,
      interruptButton,
    ]),
    status,
  ]);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!promptSuggestions.hidden && promptMatches.length) {
      insertPrompt(promptMatches[selectedPromptIndex]);
      return;
    }
    const text = input.value.trim();
    if (!text || aiChatBusy) return;
    if (aiChatMessages.length + 2 > 40) {
      status.textContent = 'Esta conversa atingiu o limite. Inicie uma nova conversa para continuar.';
      status.classList.add('error');
      return;
    }
    const needsNewConversation = !aiConversationId;
    const previousMessages = aiChatMessages;
    const requestMessages = [...previousMessages];
    const requestGeneration = aiConversationGeneration;
    const requestContext = aiConversationContext;
    const requestAgentId = aiSelectedAgentId;
    let requestConversationId = aiConversationId;
    let messagesPersisted = false;
    aiChatBusy = true;
    aiChatAborting = false;
    aiChatError = '';
    aiChatRequestId = `ai-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    aiChatPhase = needsNewConversation ? 'Criando nova conversa…' : 'Enviando sua pergunta…';
    sendButton.disabled = true;
    conversationSelect.disabled = true;
    agentSelect.disabled = true;
    status.classList.remove('error');
    status.textContent = aiChatPhase;
    renderAIChatMessages(messages);
    try {
      if (needsNewConversation) {
        const conversation = await window.whatsAppApp.createAIConversation();
        if (requestGeneration !== aiConversationGeneration) return;
        requestConversationId = conversation.id;
      }
      requestMessages.push({ role: 'user', content: text });
      if (requestGeneration === aiConversationGeneration) {
        aiConversationId = requestConversationId;
        aiChatMessages = requestMessages;
      }
      input.value = '';
      hidePromptSuggestions();
      renderAIChatMessages(messages);
      await window.whatsAppApp.saveAIConversation({
        id: requestConversationId,
        messages: requestMessages,
        agentId: requestAgentId,
      });
      messagesPersisted = true;
      if (requestGeneration !== aiConversationGeneration) return;
      await onConversationSaved();
      // Busca o contexto automaticamente se estiver vazio
      let currentContext = requestContext;
      if (!currentContext) {
        setChatPhase('Carregando contexto da conversa…');
        try {
          currentContext = await window.whatsAppApp.getAIChatContext();
          aiConversationContext = currentContext;
        } catch (contextError) {
          console.warn('Não foi possível obter contexto automático:', contextError);
          currentContext = '';
        }
      }
      setChatPhase('A IA está analisando a conversa…');
      const reply = await window.whatsAppApp.sendAIChat(
        aiChatRequestId,
        requestMessages,
        currentContext,
        requestAgentId,
      );
      if (requestGeneration !== aiConversationGeneration) return;
      requestMessages.push({ role: 'assistant', content: reply });
      aiChatMessages = requestMessages;
      await window.whatsAppApp.saveAIConversation({
        id: requestConversationId,
        messages: requestMessages,
        agentId: requestAgentId,
      });
      if (requestGeneration !== aiConversationGeneration) return;
      await onConversationSaved();
      setChatPhase('');
    } catch (error) {
      if (requestGeneration !== aiConversationGeneration) return;
      if (aiChatAborting) {
        // Interrompido pelo usuário: não exibe como erro.
        aiChatError = '';
        status.textContent = '';
        status.classList.remove('error');
      } else {
        aiChatError = error.message;
        status.textContent = error.message;
        status.classList.add('error');
      }
      if (!messagesPersisted) {
        aiChatMessages = previousMessages;
        input.value = text;
        try {
          await onConversationSaved();
        } catch {
          // mantém a lista de conversas como está
        }
      }
    } finally {
      aiChatBusy = false;
      aiChatAborting = false;
      aiChatPhase = '';
      updateChatControls();
      if (aiConversationId) renderAIChatMessages(messages);
      else renderChatInitialState();
      input.focus();
    }
  });
  input.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' || event.isComposing) return;
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    if (!promptSuggestions.hidden && promptMatches.length) return;
    event.preventDefault();
    form.requestSubmit();
  });
  const generalNotesStatus = element('p', {
    id: 'general-notes-status',
    className: 'general-note-status',
    'aria-live': 'polite',
  });
  const generalNotesList = element('div', { id: 'general-notes-list', className: 'general-notes-list' });
  const generalNotesEmpty = element('p', {
    id: 'general-notes-empty',
    className: 'general-notes-empty',
    text: 'Nenhuma anotação ainda. Use "Adicionar nota" para criar a primeira.',
    hidden: '',
  });
  const addGeneralNoteButton = element('button', {
    id: 'add-general-note-button',
    className: 'button primary general-note-add',
    type: 'button',
    text: '+ Adicionar nota',
    disabled: '',
  });
  const generalNotesListView = element('div', { id: 'general-notes-list-view', className: 'general-notes-view' }, [
    element('div', { id: 'general-notes-header', className: 'general-notes-header' }, [
      element('p', {
        className: 'general-notes-description',
        text: 'Estas anotações são gerais desta conta e não dependem da conversa aberta.',
      }),
      addGeneralNoteButton,
    ]),
    generalNotesList,
    generalNotesEmpty,
    generalNotesStatus,
  ]);
  const backToNotesButton = element('button', {
    id: 'back-to-notes-button',
    className: 'button subtle general-note-back',
    type: 'button',
    text: 'â† Voltar',
    'aria-label': 'Voltar para a lista de anotações',
  });
  const noteEditorTitle = element('input', {
    id: 'note-editor-title',
    className: 'general-note-title-input',
    type: 'text',
    maxlength: '200',
    placeholder: 'Título da nota',
    'aria-label': 'Título da nota',
  });
  const noteEditorContent = element('textarea', {
    id: 'note-editor-content',
    className: 'general-note-input general-note-editor-content',
    maxlength: '20000',
    placeholder: 'Escreva sua anotação…',
    'aria-label': 'Conteúdo da anotação',
  });
  const noteEditorStatus = element('p', {
    id: 'note-editor-status',
    className: 'general-note-status',
    'aria-live': 'polite',
  });
  const removeNoteButton = element('button', {
    id: 'remove-note-button',
    className: 'button danger general-note-remove',
    type: 'button',
    text: 'Remover',
  });
  const generalNoteEditorView = element('div', {
    id: 'general-note-editor-view',
    className: 'general-note-editor',
    hidden: '',
  }, [
    element('div', { id: 'general-note-editor-header', className: 'general-note-editor-header' }, [
      backToNotesButton,
      removeNoteButton,
    ]),
    noteEditorTitle,
    noteEditorContent,
    noteEditorStatus,
  ]);
  let generalNotesBusy = false;
  let generalNotesLoaded = false;
  let activeNoteId = '';
  let noteSavedTitle = '';
  let noteSavedContent = '';
  let noteSaving = false;
  let noteSavePromise;
  const formatNoteTimestamp = (isoDate) => {
    const date = new Date(isoDate);
    return Number.isNaN(date.getTime())
      ? ''
      : date.toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
  };
  const getNoteTitle = (note) => {
    const title = (note.title || '').trim();
    if (title) return title;
    const firstLine = (note.content || '').split('\n').find((line) => line.trim());
    return firstLine ? firstLine.trim().slice(0, 80) : 'Sem título';
  };
  const setGeneralNotesStatus = (message, isError = false) => {
    generalNotesStatus.textContent = message;
    generalNotesStatus.classList.toggle('error', isError);
  };
  const setNoteEditorStatus = (message, isError = false) => {
    noteEditorStatus.textContent = message;
    noteEditorStatus.classList.toggle('error', isError);
  };
  const updateNotesEmptyState = () => {
    generalNotesEmpty.hidden = !generalNotesLoaded || generalNotesList.childElementCount > 0;
  };
  const showGeneralNotesList = () => {
    generalNoteEditorView.hidden = true;
    generalNotesListView.hidden = false;
  };
  const showGeneralNoteEditor = () => {
    generalNotesListView.hidden = true;
    generalNoteEditorView.hidden = false;
  };
  const noteHasChanges = () => Boolean(activeNoteId)
    && (noteEditorTitle.value !== noteSavedTitle || noteEditorContent.value !== noteSavedContent);
  const saveActiveNote = async () => {
    cancelGeneralNoteSave(activeNoteId);
    const noteId = activeNoteId;
    if (!noteId) return true;
    if (noteSaving) {
      await noteSavePromise;
      return !noteHasChanges();
    }
    if (!noteHasChanges()) return true;
    const title = noteEditorTitle.value;
    const content = noteEditorContent.value;
    let saved = false;
    noteSaving = true;
    removeNoteButton.disabled = true;
    setNoteEditorStatus('Salvando…');
    noteSavePromise = window.whatsAppApp.saveGeneralNoteItem(accountId, noteId, title, content)
      .then((result) => {
        saved = true;
        if (activeNoteId !== noteId) return;
        noteSavedTitle = title;
        noteSavedContent = content;
        const label = formatNoteTimestamp(result.updatedAt);
        if (noteEditorTitle.value === title && noteEditorContent.value === content) {
          setNoteEditorStatus(label ? `Salva em ${label}` : '');
        } else {
          setNoteEditorStatus('Alterações não salvas.');
        }
      })
      .catch((error) => {
        if (activeNoteId === noteId) setNoteEditorStatus(error.message, true);
      })
      .finally(() => {
        noteSaving = false;
        noteSavePromise = undefined;
        removeNoteButton.disabled = false;
        if (activeNoteId === noteId && saved && noteHasChanges()) {
          scheduleGeneralNoteSave(noteId, () => void saveActiveNote());
        }
      });
    await noteSavePromise;
    return saved;
  };
  const flushGeneralNoteEditor = async () => {
    while (noteHasChanges()) {
      if (!(await saveActiveNote())) return false;
    }
    return true;
  };
  const openGeneralNote = (note) => {
    cancelGeneralNoteSave(activeNoteId);
    activeNoteId = note.id;
    noteSavedTitle = note.title || '';
    noteSavedContent = note.content || '';
    noteEditorTitle.value = noteSavedTitle;
    noteEditorContent.value = noteSavedContent;
    const label = formatNoteTimestamp(note.updatedAt);
    setNoteEditorStatus(label ? `Salva em ${label}` : '');
    removeNoteButton.disabled = false;
    showGeneralNoteEditor();
    if (noteSavedTitle) noteEditorContent.focus();
    else noteEditorTitle.focus();
  };
  const closeGeneralNote = async () => {
    if (!(await flushGeneralNoteEditor())) return;
    activeNoteId = '';
    showGeneralNotesList();
    await refreshGeneralNotes();
  };
  const removeActiveNote = async () => {
    const noteId = activeNoteId;
    if (!noteId) return;
    cancelGeneralNoteSave(noteId);
    if (
      (noteEditorTitle.value.trim() || noteEditorContent.value.trim())
      && !window.confirm('Remover esta anotação? Esta ação não pode ser desfeita.')
    ) {
      return;
    }
    removeNoteButton.disabled = true;
    backToNotesButton.disabled = true;
    setNoteEditorStatus('Removendo…');
    try {
      await window.whatsAppApp.removeGeneralNote(accountId, noteId);
      if (activeNoteId === noteId) {
        activeNoteId = '';
        showGeneralNotesList();
      }
      await refreshGeneralNotes();
    } catch (error) {
      if (activeNoteId === noteId) {
        setNoteEditorStatus(error.message, true);
        removeNoteButton.disabled = false;
      }
    } finally {
      backToNotesButton.disabled = false;
    }
  };
  const addGeneralNote = async () => {
    if (generalNotesBusy) return;
    generalNotesBusy = true;
    addGeneralNoteButton.disabled = true;
    setGeneralNotesStatus('Criando anotação…');
    try {
      const note = await window.whatsAppApp.createGeneralNote(accountId);
      setGeneralNotesStatus('');
      openGeneralNote(note);
    } catch (error) {
      setGeneralNotesStatus(error.message, true);
    } finally {
      generalNotesBusy = false;
      addGeneralNoteButton.disabled = !generalNotesLoaded;
    }
  };
  const refreshGeneralNotes = async () => {
    if (generalNotesBusy || !generalNotesListView.isConnected) return;
    generalNotesBusy = true;
    if (!generalNotesLoaded) setGeneralNotesStatus('Carregando anotações…');
    try {
      const notes = await window.whatsAppApp.listGeneralNotes(accountId);
      if (!generalNotesListView.isConnected) return;
      generalNotesList.replaceChildren();
      for (const note of notes) {
        generalNotesList.append(element('button', {
          className: 'general-note-list-item',
          type: 'button',
          onclick: () => void openGeneralNote(note),
        }, [
          element('strong', { className: 'general-note-list-title', text: getNoteTitle(note) }),
          element('span', {
            className: 'general-note-list-meta',
            text: note.updatedAt ? `Atualizada em ${formatNoteTimestamp(note.updatedAt)}` : '',
          }),
        ]));
      }
      generalNotesLoaded = true;
      addGeneralNoteButton.disabled = false;
      updateNotesEmptyState();
      setGeneralNotesStatus('');
    } catch (error) {
      if (!generalNotesListView.isConnected) return;
      addGeneralNoteButton.disabled = true;
      setGeneralNotesStatus(error.message, true);
    } finally {
      generalNotesBusy = false;
    }
  };
  const markNoteAsChanged = () => {
    if (!activeNoteId) return;
    setNoteEditorStatus('Alterações não salvas.');
    scheduleGeneralNoteSave(activeNoteId, () => void saveActiveNote());
  };
  noteEditorTitle.addEventListener('input', markNoteAsChanged);
  noteEditorContent.addEventListener('input', markNoteAsChanged);
  noteEditorTitle.addEventListener('blur', () => void saveActiveNote());
  noteEditorContent.addEventListener('blur', () => void saveActiveNote());
  addGeneralNoteButton.addEventListener('click', () => void addGeneralNote());
  backToNotesButton.addEventListener('click', () => void closeGeneralNote());
  removeNoteButton.addEventListener('click', () => void removeActiveNote());
  const conversationNoteTitle = element('strong', {
    id: 'conversation-note-title',
    className: 'conversation-note-title',
    text: 'Conversa atual',
  });
  const conversationNoteStatus = element('p', {
    id: 'conversation-note-status',
    className: 'conversation-note-status',
    'aria-live': 'polite',
  });
  const conversationNoteInput = element('textarea', {
    id: 'conversation-note-input',
    className: 'conversation-note-input',
    maxlength: '20000',
    placeholder: 'Escreva uma anotação desta conversa…',
    'aria-label': 'Anotações da conversa',
    disabled: '',
  });
  const conversationNoteSaveButton = element('button', {
    id: 'conversation-note-save-button',
    className: 'button primary conversation-note-save',
    type: 'button',
    text: 'Salvar anotação',
    disabled: '',
  });
  let conversationNoteKey = '';
  let savedConversationNoteText = '';
  let conversationNoteRefreshBusy = false;
  let conversationNoteSaveBusy = false;
  const conversationNoteDrafts = new Map();
  const saveConversationNote = async () => {
    clearTimeout(conversationNoteSaveTimer);
    if (!conversationNoteKey || conversationNoteSaveBusy || conversationNoteInput.disabled) return;
    const key = conversationNoteKey;
    const text = conversationNoteInput.value;
    let saveSucceeded = false;
    conversationNoteSaveBusy = true;
    conversationNoteSaveButton.disabled = true;
    conversationNoteStatus.textContent = 'Salvando…';
    conversationNoteStatus.classList.remove('error');
    try {
      const note = await window.whatsAppApp.saveConversationNote(accountId, key, text);
      saveSucceeded = true;
      if (conversationNoteKey === key) {
        savedConversationNoteText = text;
        if (conversationNoteInput.value === text) {
          conversationNoteDrafts.delete(key);
          conversationNoteStatus.textContent = `Anotação salva neste dispositivo${note.updatedAt ? ` às ${new Date(note.updatedAt).toLocaleTimeString('pt-BR')}` : ''}.`;
        }
      }
    } catch (error) {
      conversationNoteDrafts.set(key, text);
      if (conversationNoteKey === key) {
        conversationNoteStatus.textContent = error.message;
        conversationNoteStatus.classList.add('error');
      }
    } finally {
      conversationNoteSaveBusy = false;
      conversationNoteSaveButton.disabled = !conversationNoteKey
        || conversationNoteInput.value === savedConversationNoteText;
      if (saveSucceeded && conversationNoteKey === key && conversationNoteInput.value !== savedConversationNoteText) {
        clearTimeout(conversationNoteSaveTimer);
        conversationNoteSaveTimer = setTimeout(() => void saveConversationNote(), 800);
      }
    }
  };
  const refreshConversationNote = async () => {
    if (conversationNoteRefreshBusy || !conversationNoteInput.isConnected) return;
    conversationNoteRefreshBusy = true;
    try {
      const note = await window.whatsAppApp.getConversationNote(accountId);
      if (!conversationNoteInput.isConnected) return;
      setConversationNoteEmpty(!note.key);
      if (!note.key) {
        if (conversationNoteKey && conversationNoteInput.value !== savedConversationNoteText) {
          conversationNoteDrafts.set(conversationNoteKey, conversationNoteInput.value);
        }
        clearTimeout(conversationNoteSaveTimer);
        conversationNoteKey = '';
        savedConversationNoteText = '';
        conversationNoteInput.value = '';
        conversationNoteInput.disabled = true;
        conversationNoteSaveButton.disabled = true;
        conversationNoteStatus.textContent = '';
        conversationNoteStatus.classList.remove('error');
        conversationNoteTitle.textContent = 'Conversa atual';
        return;
      }
      if (note.key !== conversationNoteKey) {
        if (conversationNoteKey && conversationNoteInput.value !== savedConversationNoteText) {
          conversationNoteDrafts.set(conversationNoteKey, conversationNoteInput.value);
          clearTimeout(conversationNoteSaveTimer);
        }
        conversationNoteKey = note.key;
        conversationNoteTitle.textContent = note.title || 'Conversa atual';
        savedConversationNoteText = note.notes;
        conversationNoteInput.value = conversationNoteDrafts.get(note.key) ?? note.notes;
        conversationNoteInput.disabled = false;
        conversationNoteSaveButton.disabled = conversationNoteInput.value === savedConversationNoteText;
        conversationNoteStatus.textContent = conversationNoteInput.value !== savedConversationNoteText
          ? 'Alterações não salvas.'
          : note.updatedAt ? 'Anotação salva neste dispositivo.' : 'Nenhuma anotação salva.';
        conversationNoteStatus.classList.remove('error');
        if (conversationNoteInput.value !== savedConversationNoteText) {
          clearTimeout(conversationNoteSaveTimer);
          conversationNoteSaveTimer = setTimeout(() => void saveConversationNote(), 800);
        }
        return;
      }
      conversationNoteTitle.textContent = note.title || 'Conversa atual';
      if (conversationNoteInput.value === savedConversationNoteText) {
        savedConversationNoteText = note.notes;
        conversationNoteInput.value = conversationNoteDrafts.get(note.key) ?? note.notes;
        conversationNoteSaveButton.disabled = conversationNoteInput.value === savedConversationNoteText;
        conversationNoteStatus.textContent = conversationNoteInput.value !== savedConversationNoteText
          ? 'Alterações não salvas.'
          : note.updatedAt ? 'Anotação salva neste dispositivo.' : 'Nenhuma anotação salva.';
        conversationNoteStatus.classList.remove('error');
      }
    } catch (error) {
      if (!conversationNoteInput.isConnected) return;
      setConversationNoteEmpty(false);
      conversationNoteInput.disabled = true;
      conversationNoteSaveButton.disabled = true;
      conversationNoteStatus.textContent = error.message;
      conversationNoteStatus.classList.add('error');
    } finally {
      conversationNoteRefreshBusy = false;
    }
  };
  conversationNoteInput.addEventListener('input', () => {
    if (!conversationNoteKey) return;
    conversationNoteDrafts.set(conversationNoteKey, conversationNoteInput.value);
    conversationNoteSaveButton.disabled = conversationNoteInput.value === savedConversationNoteText;
    conversationNoteStatus.textContent = 'Alterações não salvas.';
    conversationNoteStatus.classList.remove('error');
    clearTimeout(conversationNoteSaveTimer);
    conversationNoteSaveTimer = setTimeout(() => void saveConversationNote(), 800);
  });
  conversationNoteInput.addEventListener('blur', () => {
    if (conversationNoteInput.value !== savedConversationNoteText) void saveConversationNote();
  });
  conversationNoteSaveButton.addEventListener('click', () => void saveConversationNote());
  const conversationNoteEmpty = element('p', {
    id: 'conversation-notes-empty',
    className: 'conversation-notes-empty',
    text: 'Abra uma conversa',
    hidden: '',
  });
  const conversationNoteBody = element('div', { id: 'conversation-notes-body', className: 'conversation-notes-body' }, [
    element('div', { id: 'conversation-notes-heading', className: 'conversation-notes-heading' }, [
      element('span', { text: 'Anotações para' }),
      conversationNoteTitle,
    ]),
    conversationNoteInput,
    element('div', { id: 'conversation-notes-footer', className: 'conversation-notes-footer' }, [
      conversationNoteStatus,
      conversationNoteSaveButton,
    ]),
  ]);
  const setConversationNoteEmpty = (isEmpty) => {
    conversationNoteEmpty.hidden = !isEmpty;
    conversationNoteBody.hidden = isEmpty;
  };
  const conversationNotesPanel = element('section', {
    id: 'conversation-notes-panel',
    className: 'ai-sidebar-tab-panel conversation-notes-panel',
    'data-sidebar-panel': 'notas-conversa',
    hidden: '',
  }, [
    conversationNoteEmpty,
    conversationNoteBody,
  ]);
  const notesPanel = element('section', {
    id: 'general-notes-panel',
    className: 'ai-sidebar-tab-panel general-notes-panel',
    'data-sidebar-panel': 'notas',
    hidden: '',
  }, [
    generalNotesListView,
    generalNoteEditorView,
  ]);
  // Declaradas antes de conversaçõesPanel: o botão de fechar é criado junto com
// o painel e referencia a função imediatamente. Se ela viesse depois, o
// ReferenceError de "temporal dead zone" apagaria a tela inteira ao abrir a
// sessão (root.replaceChildren() já tinha rodado).
  const toggleConversationsPanel = () => {
    aiConversationsPanelOpen = !aiConversationsPanelOpen;
    conversationsPanel.hidden = !aiConversationsPanelOpen;
    if (aiConversationsPanelOpen) void renderConversationsList();
  };

  const closeConversationsPanel = () => {
    aiConversationsPanelOpen = false;
    conversationsPanel.hidden = true;
  };

  const conversationsPanel = element('div', {
    id: 'ai-conversations-panel',
    className: 'ai-conversations-panel',
    hidden: '',
  }, [
    element('div', { className: 'ai-conversations-panel-header' }, [
      element('h3', { text: 'Conversas salvas' }),
      element('button', {
        id: 'ai-conversations-close-button',
        className: 'ai-conversations-close',
        type: 'button',
        'aria-label': 'Fechar lista de conversas',
        onclick: closeConversationsPanel,
      }, '×'),
    ]),
    element('div', { className: 'ai-conversations-panel-actions' }, [
      element('button', {
        id: 'ai-conversations-new-button',
        className: 'button primary ai-conversations-new',
        type: 'button',
        text: '+ Nova conversa',
        'aria-label': 'Iniciar nova conversa',
        title: 'Iniciar nova conversa',
        onclick: () => void startNewConversation(),
      }),
    ]),
    element('div', { id: 'ai-conversations-list', className: 'ai-conversations-list' }),
  ]);

  const renderConversationsList = async () => {
    const list = document.querySelector('#ai-conversations-list');
    if (!list) return;
    list.replaceChildren();
    try {
      const conversations = await window.whatsAppApp.listAIConversations();
      if (!conversations.length) {
        list.append(element('p', {
          className: 'ai-conversations-empty',
          text: 'Nenhuma conversa salva.',
        }));
        return;
      }
      for (const conversation of conversations) {
        const item = element('button', {
          className: `ai-conversation-item${aiConversationId === conversation.id ? ' selected' : ''}`,
          type: 'button',
          'aria-label': `Abrir conversa ${conversation.title || 'Nova conversa'}`,
          onclick: () => {
            closeConversationsPanel();
            void openConversation(conversation.id);
          },
        }, [
          element('strong', { className: 'ai-conversation-item-title', text: conversation.title || 'Nova conversa' }),
          element('span', { className: 'ai-conversation-item-meta', text: conversation.updatedAt
            ? new Date(conversation.updatedAt).toLocaleString('pt-BR')
            : '' }),
        ]);
        list.append(item);
      }
    } catch (error) {
      list.append(element('p', {
        className: 'ai-conversations-empty',
        text: 'Não foi possível carregar as conversas.',
      }));
    }
  };

  const chatPanel = element('section', {
    id: 'ai-chat-tab-panel',
    className: 'ai-sidebar-tab-panel ai-chat-tab-panel',
    'data-sidebar-panel': 'chat',
  }, [
    element('div', { id: 'ai-chat-conversation-header', className: 'ai-chat-conversation-header' }, [
      element('button', {
        id: 'ai-conversations-list-button',
        className: 'ai-conversations-list-button',
        type: 'button',
        'aria-label': 'Ver todas as conversas',
        title: 'Ver todas as conversas',
        onclick: toggleConversationsPanel,
      }, 'â˜°'),
      element('p', { text: 'Conversas salvas' }),
    ]),
    messages,
    form,
    conversationsPanel,
  ]);
  const tabs = element('div', {
    id: 'ai-sidebar-tabs',
    className: 'ai-sidebar-tabs',
    role: 'tablist',
    'aria-label': 'Painel lateral',
  });
  const setSidebarTab = (tab) => {
    closeConversationsPanel();
    aiSidebarTab = tab;
    // Inclui os painéis ERP montados dinamicamente pelo módulo (sem mudar a lógica antiga).
    for (const panel of document.querySelectorAll('#ai-chat-sidebar [data-sidebar-panel]')) {
      panel.hidden = panel.dataset.sidebarPanel !== tab;
    }
    for (const button of tabs.querySelectorAll('[role="tab"]')) {
      const selected = button.dataset.sidebarTab === tab;
      button.setAttribute('aria-selected', String(selected));
      button.tabIndex = selected ? 0 : -1;
    }
    clearInterval(conversationNoteRefreshTimer);
    conversationNoteRefreshTimer = undefined;
    if (tab === 'notas') {
      queueMicrotask(async () => {
        if (!(await flushGeneralNoteEditor())) return;
        activeNoteId = '';
        showGeneralNotesList();
        await refreshGeneralNotes();
      });
    } else {
      void saveActiveNote();
    }
    if (tab === 'notas-conversa') {
      queueMicrotask(() => void refreshConversationNote());
      conversationNoteRefreshTimer = setInterval(() => {
        if (aiSidebarTab === 'notas-conversa') void refreshConversationNote();
      }, 3000);
    }
  };
  for (const [tab, title] of [
    ['chat', 'Chat'],
    ['notas-conversa', 'Anotações da conversa'],
    ['notas', 'Anotações gerais'],
  ]) {
    tabs.append(element('button', {
      id: `ai-sidebar-tab-${tab}`,
      className: 'ai-sidebar-tab',
      type: 'button',
      role: 'tab',
      text: title,
      'aria-selected': String(tab === aiSidebarTab),
      'data-sidebar-tab': tab,
      onclick: () => setSidebarTab(tab),
    }));
  }
  const resizer = element('div', {
    className: 'ai-sidebar-resizer',
    role: 'separator',
    'aria-label': 'Redimensionar menu lateral',
    'aria-orientation': 'vertical',
    'aria-valuemin': String(aiSidebarMinWidth),
    tabIndex: '0',
    title: 'Arraste para redimensionar (duplo clique restaura o tamanho padrão)',
  });
  const sidebar = element('aside', { id: 'ai-chat-sidebar', className: 'ai-chat-sidebar', 'aria-label': 'Chat e anotações' }, [
    resizer,
    element('header', { id: 'ai-chat-header', className: 'ai-chat-header' }, [
      tabs,
    ]),
    chatPanel,
    conversationNotesPanel,
    notesPanel,
  ]);

  // Redimensionamento pela borda esquerda do painel lateral.
  const maxSidebarWidth = () => {
    // O pai direto é o placeholder com `display: contents` (clientWidth = 0) e a
    // sessão inteira agora é que divide o espaço com o painel (inclusive a barra).
    // O limite precisa ser calculado sobre a sessão, que tem a largura real.
    const session = sidebar.closest('.account-session');
    const available = session ? session.clientWidth : window.innerWidth;
    return Math.max(aiSidebarMinWidth, available - aiSidebarWebViewMinWidth);
  };
  const applySidebarWidth = (width) => {
    const limits = maxSidebarWidth();
    const clamped = Math.round(Math.max(aiSidebarMinWidth, Math.min(width, limits)));
    // `width` define a coluna do grid da sessão; `flexBasis` mantém o painel
    // compatível caso ele volte a participar de um layout flex.
    sidebar.style.width = `${clamped}px`;
    sidebar.style.flexBasis = `${clamped}px`;
    resizer.setAttribute('aria-valuenow', String(clamped));
    resizer.setAttribute('aria-valuemax', String(limits));
    return clamped;
  };
  const savedSidebarWidth = Number(localStorage.getItem(sidebarWidthStorageKey));
  applySidebarWidth(Number.isFinite(savedSidebarWidth) && savedSidebarWidth > 0
    ? savedSidebarWidth
    : aiSidebarDefaultWidth);

  let resizeStartX = 0;
  let resizeStartWidth = 0;
  let resizingSidebar = false;
  let resizedWebview = null;
  let resizedWebviewPointerEvents = '';
  const onSidebarResizeMove = (event) => {
    if (!resizingSidebar) return;
    // A alça está na borda esquerda: mover para a esquerda aumenta a largura.
    applySidebarWidth(resizeStartWidth + (resizeStartX - event.clientX));
  };
  const stopResizingSidebar = () => {
    if (!resizingSidebar) return;
    resizingSidebar = false;
    document.body.classList.remove('resizing-ai-sidebar');
    document.removeEventListener('pointermove', onSidebarResizeMove);
    document.removeEventListener('pointerup', stopResizingSidebar);
    document.removeEventListener('pointercancel', stopResizingSidebar);
    window.removeEventListener('blur', stopResizingSidebar);
    if (resizedWebview) {
      resizedWebview.style.pointerEvents = resizedWebviewPointerEvents;
      resizedWebview = null;
    }
    try {
      localStorage.setItem(sidebarWidthStorageKey, String(Math.round(sidebar.getBoundingClientRect().width)));
    } catch { /* armazenamento pode estar indisponível */ }
  };
  resizer.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
    resizingSidebar = true;
    resizeStartX = event.clientX;
    resizeStartWidth = sidebar.getBoundingClientRect().width;
    // O <webview> captura os eventos de ponteiro assim que o cursor entra nele,
    // o que encerrava o arraste e impedia qualquer redimensionamento.
    // Desabilitar os eventos dele durante o arraste mantém pointermove/up no documento.
    // O painel é filho direto da sessão (via placeholder com `display: contents`),
    // então o webview está na mesma sessão, em outra coluna do grid.
    const resizeSession = sidebar.closest('.account-session') || root;
    resizedWebview = resizeSession.querySelector('.session-webview');
    if (resizedWebview) {
      resizedWebviewPointerEvents = resizedWebview.style.pointerEvents;
      resizedWebview.style.pointerEvents = 'none';
    }
    document.body.classList.add('resizing-ai-sidebar');
    document.addEventListener('pointermove', onSidebarResizeMove);
    document.addEventListener('pointerup', stopResizingSidebar);
    document.addEventListener('pointercancel', stopResizingSidebar);
    window.addEventListener('blur', stopResizingSidebar);
    event.preventDefault();
  });
  resizer.addEventListener('dblclick', () => {
    applySidebarWidth(aiSidebarDefaultWidth);
    try { localStorage.removeItem(sidebarWidthStorageKey); } catch { /* ignorar */ }
  });
  resizer.addEventListener('keydown', (event) => {
    const step = event.shiftKey ? 50 : 10;
    const currentWidth = sidebar.getBoundingClientRect().width;
    if (event.key === 'ArrowLeft') {
      applySidebarWidth(currentWidth + step);
      event.preventDefault();
    } else if (event.key === 'ArrowRight') {
      applySidebarWidth(currentWidth - step);
      event.preventDefault();
    }
  });

  setSidebarTab(aiSidebarTab);
  perfLog('makeAIChatPanel FIM', { durationMs: Math.round(performance.now() - t0) });
  return sidebar;
}

function openAIContextModal() {
  const contextGeneration = aiConversationGeneration;
  const contextInput = element('textarea', {
    id: 'ai-context-input',
    className: 'ai-context-input',
    rows: '18',
    maxlength: '18000',
    'aria-label': 'Contexto enviado à IA',
  });
  contextInput.value = aiConversationContext;
  const status = element('p', { id: 'ai-context-status', className: 'ai-context-status', 'aria-live': 'polite' });
  const modal = element('div', {
    id: 'ai-context-dialog-backdrop',
    className: 'dialog-backdrop',
    onclick: (event) => {
      if (event.target === modal) modal.remove();
    },
  });
  const closeModal = () => modal.remove();
  const refreshContext = async () => {
    refreshButton.disabled = true;
    status.textContent = 'Carregando contexto…';
    try {
      const context = await window.whatsAppApp.getAIChatContext();
      if (contextGeneration !== aiConversationGeneration) return;
      aiConversationContext = context;
      contextInput.value = context;
      status.textContent = context ? 'Contexto atualizado.' : 'Nenhuma mensagem carregada; o contexto está vazio.';
    } catch (error) {
      status.textContent = error.message;
    } finally {
      refreshButton.disabled = false;
    }
  };
  const refreshButton = element('button', {
    id: 'ai-context-refresh-button',
    className: 'button subtle',
    type: 'button',
    text: 'Atualizar do WhatsApp',
    onclick: refreshContext,
  });
  contextInput.addEventListener('input', () => {
    aiConversationContext = contextInput.value;
    status.textContent = 'As alterações serão enviadas na próxima mensagem.';
  });
  const modalPanel = element('section', {
    id: 'ai-context-dialog-panel',
    className: 'panel ai-context-modal',
    role: 'dialog',
    'aria-modal': 'true',
    'aria-labelledby': 'ai-context-title',
  }, [
    element('h2', { id: 'ai-context-title', text: 'Contexto enviado à IA' }),
    element('p', {
      className: 'muted',
      text: 'Este texto é uma variável editável. Mesmo vazio, você ainda pode enviar mensagens à IA.',
    }),
    contextInput,
    status,
    element('div', { id: 'ai-context-dialog-actions', className: 'toolbar-actions form-actions' }, [
      refreshButton,
      element('button', { id: 'ai-context-close-button', className: 'button primary', type: 'button', text: 'Concluído', onclick: closeModal }),
    ]),
  ]);
  modal.append(modalPanel);
  root.append(modal);
  contextInput.focus();
  void refreshContext();
}

function leaveSession() {
  clearGeneralNoteSaveTimers();
  clearTimeout(conversationNoteSaveTimer);
  clearInterval(conversationNoteRefreshTimer);
  conversationNoteSaveTimer = undefined;
  conversationNoteRefreshTimer = undefined;
  clearTimeout(sessionLoadTimeout);
  sessionLoadTimeout = undefined;
  removeConversationChangedListener?.();
  removeConversationChangedListener = undefined;
  root.querySelector('.session-webview')?.remove();
  sessionAccountId = undefined;
  // Limpa cache do painel IA
  aiChatPanelCache = null;
  aiChatPanelAccountId = null;
  aiChatOpen = false;
}

window.whatsAppApp.onLocked(({ accountId }) => {
  leaveSession();
  const account = appState.accounts.find(({ id }) => id === accountId);
  render();
  if (account) showPinForm('open', account, true);
});

// O processo do WhatsApp pode morrer (crash, kill ou queda de GPU). Sem este
// tratamento, a <webview> ficaria preta enquanto o app ainda mostraria a
// sessão. Aqui voltamos ao menu e explicamos o que aconteceu.
window.whatsAppApp.onSessionCrashed(({ accountId, reason }) => {
  if (!sessionAccountId || sessionAccountId !== accountId) return;
  leaveSession();
  render();
  window.alert(`A sessão do WhatsApp foi encerrada inesperadamente (${reason}). Acesse a conta novamente para continuar.`);
});

window.whatsAppApp.onSessionDeadline((deadline) => {
  sessionLockDeadline = deadline;
  updateSessionCountdown();
});

async function returnToMenu(webview) {
  try {
    clearGeneralNoteSaveTimers();
    clearTimeout(conversationNoteSaveTimer);
    clearInterval(conversationNoteRefreshTimer);
    conversationNoteSaveTimer = undefined;
    conversationNoteRefreshTimer = undefined;
    clearTimeout(sessionLoadTimeout);
    sessionLoadTimeout = undefined;
    sessionAccountId = undefined;
    // Limpa cache do painel IA ao sair da sessão
    aiChatPanelCache = null;
    aiChatPanelAccountId = null;
    aiChatOpen = false;
    await window.whatsAppApp.closeAccount();
    removeConversationChangedListener?.();
    removeConversationChangedListener = undefined;
    webview.remove();
    appState = await window.whatsAppApp.getState();
    render();
  } catch (error) {
    window.alert(`Não foi possível fechar a sessão: ${error.message}`);
  }
}

function closePinForm() {
  root.querySelector('.dialog-backdrop')?.remove();
}

function makeStorageNote() {
  return element('footer', { id: 'storage-note', className: 'storage-note' }, [
    element('p', { text: 'O banco e os dados de sessão do Electron são armazenados em Documentos\\WhatsApp Desktop.' }),
    element('p', { text: 'O PIN protege o acesso pelo aplicativo. Ele não criptografa os dados do WhatsApp Web nem protege arquivos acessados diretamente por outra pessoa nesta conta do Windows.' }),
  ]);
}

window.whatsAppApp.onState((state) => {
  appState = state;
  applyAppTheme();
  aiPrompts = state.aiPrompts || [];
  aiPromptMenuUpdate();
  const agentSelect = root.querySelector('[data-chat-agent]');
  if (agentSelect) {
    const agents = appState.aiAgents || [];
    const selectedAgentExists = !aiSelectedAgentId || agents.some(({ id }) => id === aiSelectedAgentId);
    if (!selectedAgentExists) {
      aiSelectedAgentId = '';
      if (aiConversationId && !aiChatBusy) {
        void window.whatsAppApp.saveAIConversation({
          id: aiConversationId,
          messages: aiChatMessages,
          agentId: '',
        }).catch((error) => {
          const status = root.querySelector('[data-ai-chat-status]');
          if (status) {
            status.textContent = error.message;
            status.classList.add('error');
          }
        });
      }
    }
    agentSelect.replaceChildren(
      element('option', { value: '', text: 'Sem agente' }),
      ...agents.map((agent) => element('option', { value: agent.id, text: agent.name })),
    );
    agentSelect.value = aiSelectedAgentId;
  }
  if (!root.classList.contains('session-mode')) render();
});

window.whatsAppApp.getState().then((state) => {
  appState = state;
  applyAppTheme();
  aiPrompts = state.aiPrompts || [];
  render();
}).catch((error) => {
  root.replaceChildren(element('section', { id: 'error-panel', className: 'panel error-panel', text: `Não foi possível iniciar: ${error.message}` }));
});

// Usado pelo módulo ERP para abrir a aba "Conexão com o ERP" nas configurações.
window.showSettingsForm = showSettingsForm;

// Ponte para o novo modal (src/settings-modal.js): reaproveita os formulários
// já existentes sem duplicar validação e mantém o estado do renderer.
window.settingsModalBridge = {
  showAIProviderForm,
  showAIAgentForm,
  showAIPromptForm,
  showQuickMessageForm,
  getState: () => appState,
  setThemePreference,
  updateThemeControls,
  render: () => render(),
};

updateResourceUsage();
setInterval(updateResourceUsage, 2000);
setInterval(updateSessionCountdown, 250);

