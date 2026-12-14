'use strict';

/* Novo modal de configurações — renderização, navegação e interações.
   Funciona como camada sobre os formulários já existentes em renderer.js
   e sobre os serviços expostos em window.whatsAppApp. */

(function () {
  function h(tag, attrs, children) {
    const node = document.createElement(tag);
    for (const [key, value] of Object.entries(attrs || {})) {
      if (key === 'class') node.className = value;
      else if (key === 'text') node.textContent = value;
      else if (key.startsWith('on') && typeof value === 'function') {
        node.addEventListener(key.slice(2).toLowerCase(), value);
      } else if (value !== false && value !== null && value !== undefined) {
        node.setAttribute(key, value === true ? '' : String(value));
      }
    }
    for (const child of children || []) node.append(child);
    return node;
  }
  const esc = (value) => String(value == null ? '' : value).replace(/[&<>"']/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
  ));
  const icon = (name, cls) => '<svg class="icon' + (cls ? ' ' + cls : '') + '" aria-hidden="true"><use href="#i-' + name + '"/></svg>';
  const api = () => window.whatsAppApp;
  const bridge = () => window.settingsModalBridge || {};

  const SPRITE = [
    ['settings', '<path d="M12 15.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7Z"/><path d="M19.4 15a1.7 1.7 0 0 0 .34 1.88l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.7 1.7 0 0 0-1.88-.34 1.7 1.7 0 0 0-1 1.56V21a2 2 0 1 1-4 0v-.09A1.7 1.7 0 0 0 9 19.4a1.7 1.7 0 0 0-1.88.34l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.7 1.7 0 0 0 4.63 15a1.7 1.7 0 0 0-1.56-1H3a2 2 0 1 1 0-4h.09A1.7 1.7 0 0 0 4.6 9a1.7 1.7 0 0 0-.34-1.88l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.7 1.7 0 0 0 9 4.63a1.7 1.7 0 0 0 1-1.56V3a2 2 0 1 1 4 0v.09a1.7 1.7 0 0 0 1 1.54 1.7 1.7 0 0 0 1.88-.34l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.7 1.7 0 0 0 19.37 9c.13.6.68 1 1.54 1H21a2 2 0 1 1 0 4h-.09a1.7 1.7 0 0 0-1.51 1Z"/>'],
    ['sliders', '<line x1="4" y1="21" x2="4" y2="14"/><line x1="4" y1="10" x2="4" y2="3"/><line x1="12" y1="21" x2="12" y2="12"/><line x1="12" y1="8" x2="12" y2="3"/><line x1="20" y1="21" x2="20" y2="16"/><line x1="20" y1="12" x2="20" y2="3"/><line x1="1" y1="14" x2="7" y2="14"/><line x1="9" y1="8" x2="15" y2="8"/><line x1="17" y1="16" x2="23" y2="16"/>'],
    ['palette', '<circle cx="13.5" cy="6.5" r=".6" fill="currentColor" stroke="none"/><circle cx="17.5" cy="10.5" r=".6" fill="currentColor" stroke="none"/><circle cx="8.5" cy="7.5" r=".6" fill="currentColor" stroke="none"/><circle cx="6.5" cy="12.5" r=".6" fill="currentColor" stroke="none"/><path d="M12 2C6.5 2 2 6.5 2 12s4.5 10 10 10c.9 0 1.6-.7 1.6-1.6 0-.4-.2-.8-.5-1.1-.3-.3-.4-.6-.4-1 0-.9.7-1.6 1.6-1.6H16c3.3 0 6-2.7 6-6 0-4.4-4.5-8-10-8Z"/>'],
    ['cloud', '<path d="M17.5 19a4.5 4.5 0 0 0 .5-8.98A6 6 0 0 0 6.2 10.3 4 4 0 0 0 6.5 19h11Z"/>'],
    ['bot', '<rect x="3" y="8" width="18" height="12" rx="3"/><path d="M12 8V5"/><circle cx="12" cy="3" r="1"/><path d="M8 13h.01M16 13h.01"/><path d="M9 17h6"/>'],
    ['terminal', '<path d="m4 17 6-5-6-5"/><line x1="12" y1="19" x2="20" y2="19"/>'],
    ['zap', '<path d="M13 2 4 14h7l-1 8 9-12h-7l1-8Z"/>'],
    ['database', '<ellipse cx="12" cy="5" rx="8" ry="3"/><path d="M4 5v14c0 1.7 3.6 3 8 3s8-1.3 8-3V5"/><path d="M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3"/>'],
    ['orders', '<path d="M6 2h12v20l-3-2-3 2-3-2-3 2V2Z"/><line x1="9" y1="7" x2="15" y2="7"/><line x1="9" y1="11" x2="15" y2="11"/><line x1="9" y1="15" x2="13" y2="15"/>'],
    ['search', '<circle cx="11" cy="11" r="7"/><line x1="20" y1="20" x2="16.65" y2="16.65"/>'],
    ['close', '<line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>'],
    ['arrow-left', '<line x1="19" y1="12" x2="5" y2="12"/><polyline points="12 19 5 12 12 5"/>'],
    ['info', '<circle cx="12" cy="12" r="9"/><line x1="12" y1="11" x2="12" y2="16"/><line x1="12" y1="8" x2="12.01" y2="8"/>'],
    ['shield', '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10Z"/>'],
    ['clock', '<circle cx="12" cy="12" r="9"/><polyline points="12 7 12 12 15 14"/>'],
    ['edit', '<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L8 18l-4 1 1-4 11.5-11.5Z"/>'],
    ['trash', '<polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6M14 11v6"/>'],
    ['download', '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/>'],
    ['upload', '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/>'],
    ['refresh', '<polyline points="23 4 23 10 17 10"/><polyline points="1 20 1 14 7 14"/><path d="M3.5 9a9 9 0 0 1 14.9-3.4L23 10M1 14l4.6 4.4A9 9 0 0 0 20.5 15"/>'],
    ['plug', '<path d="M12 22v-5"/><path d="M9 8V2M15 8V2"/><path d="M18 8v2a6 6 0 0 1-12 0V8"/><path d="M6 8h12"/>'],
    ['check', '<polyline points="20 6 9 17 4 12"/>'],
    ['chevron-down', '<polyline points="6 9 12 15 18 9"/>']
  ];
  function ensureSprite() {
    if (document.getElementById('settings-icon-sprite')) return;
    // h() cria elementos no namespace HTML; o sprite precisa ser SVG de verdade
    // para que os <symbol> sejam encontrados pelos <use> dos ícones.
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('id', 'settings-icon-sprite');
    svg.setAttribute('class', 'icon-sprite');
    svg.setAttribute('aria-hidden', 'true');
    svg.innerHTML = SPRITE.map(([name, body]) => '<symbol id="i-' + name + '" viewBox="0 0 24 24">' + body + '</symbol>').join('');
    document.body.append(svg);
  }

  const T = window.Theme;
  const BUILTIN_COLORS = T.BUILTIN_COLORS;
  const COLOR_PRESETS = T.COLOR_PRESETS;
  const QUICK_TYPES = { text: 'Texto', audio: 'Áudio', image: 'Imagem', video: 'Vídeo', document: 'PDF' };
  const MODE_OPTIONS = T.MODE_OPTIONS;
  const ERP_TABS = [['con', 'Conexão', 'plug'], ['api', 'API / Tarefas', 'terminal'], ['syn', 'Sincronização', 'refresh'], ['ped', 'Pedidos', 'orders'], ['log', 'Histórico', 'clock']];

  const mixHex = T.mixHex;

  let state = null;
  let root = null;
  let backdrop = null;
  let editor = null;
  let activeTab = 'general';
  let erpTab = 'con';
  let backupOpen = false;
  let colorFormOpen = false;
  let colorEditingKey = null;
  let colorDraft = { name: '', accent: '#128c7e', appBg: '#f1f5f3', surface: '#ffffff', text: '#17211e', muted: '#66716d', border: '#e4e9e6' };
  let erpLogFilter = 'all';
  let erpLogQuery = '';
  let erpLogOpenIndex = null;
  let erpLogDetailTab = 'request';
  let erpApiOpen = null;
  let erpData = null;
  let erpApiTasks = null;
  let erpOrders = [];
  let erpOrdersError = '';
  let erpOrderFilter = 'all';
  let erpOrderQuery = '';
  let busy = false;
  let updateStatus = null;
  let unsubUpdateStatus = null;

  const groups = () => [
    { title: 'SESSÃO', items: [['general', 'Geral', 'sliders'], ['appearance', 'Aparência', 'palette']] },
    { title: 'INTELIGÊNCIA', items: [['providers', 'Provedores', 'cloud'], ['agents', 'Agentes', 'bot'], ['prompts', 'Prompts', 'terminal'], ['quick', 'Mensagens rápidas', 'zap']] },
    { title: 'INTEGRAÇÕES', items: ERP_TABS.map(([key, label, ic]) => ({ key: 'erp', erpTab: key, label, icon: ic })) }
  ];

  function currentColor() {
    return T.currentColor(state && state.colorTheme, state && state.customColors);
  }

  function applyColorTheme() {
    if (!state) return;
    T.applyTheme({
      theme: state.theme,
      colorTheme: state.colorTheme,
      customColors: state.customColors,
    });
  }

  async function refreshUpdateStatus() {
    try {
      if (typeof api().getUpdateStatus === 'function') {
        updateStatus = await api().getUpdateStatus();
      }
    } catch (_) {
      // Sem status de atualização não há o que exibir.
    }
  }

  async function refreshState() {
    state = await api().getState();
    state.theme = T.getThemeMode();
    applyColorTheme();
    await refreshUpdateStatus();
  }

  function toast(message, isError) {
    if (!root) return;
    let node = root.querySelector('.mock-toast');
    if (!node) { node = h('div', { class: 'mock-toast' }); root.append(node); }
    node.textContent = message;
    node.classList.toggle('is-error', !!isError);
    node.classList.add('is-visible');
    clearTimeout(node._timer);
    node._timer = setTimeout(() => node.classList.remove('is-visible'), 2800);
  }

  function switchHtml(field, on, label, help) {
    return '<div class="cfg-row"><div><div class="cfg-label">' + esc(label) + '</div><p class="cfg-help">' + esc(help) + '</p></div>' +
      '<button type="button" class="cfg-switch' + (on ? ' is-on' : '') + '" role="switch" aria-checked="' + !!on +
      '" data-action="toggle" data-field="' + field + '" aria-label="' + esc(label) + '"></button></div>';
  }
  function itemSwitchHtml(kind, item, label) {
    const on = item.enabled !== false && item.enabled !== 0;
    return '<button type="button" class="cfg-switch' + (on ? ' is-on' : '') + '" role="switch" aria-checked="' + on +
      '" data-action="item-toggle" data-kind="' + kind + '" data-id="' + esc(item.id) + '" aria-label="' + esc(label) + '"></button>';
  }
  const badge = (text, kind) => '<span class="cfg-badge' + (kind ? ' cfg-badge--' + kind : '') + '">' + esc(text) + '</span>';

  function sectionMeta(key) {
    const map = {
      general: ['Geral', state.sessionTimeoutMinutes + ' min'],
      providers: ['Provedores', (state.aiProviders || []).length + ' configurados'],
      agents: ['Agentes', (state.aiAgents || []).filter((a) => a.enabled !== false && a.enabled !== 0).length + ' ativos'],
      prompts: ['Prompts', (state.aiPrompts || []).filter((p) => p.enabled !== false && p.enabled !== 0).length + ' ativos'],
      quick: ['Mensagens rápidas', (state.quickMessages || []).length + ' salvas'],
      appearance: ['Aparência', (state.theme || 'light') + ' · ' + (currentColor().label || currentColor().name || 'Padrão')],
      erp: ['ERP', erpData && (erpData.connection?.connected || erpData.connected) ? 'Ativo' : 'Inativo']
    };
    return map[key] || [key, ''];
  }

  /* ---------------- Conteúdo das abas ---------------- */

    function viewUpdatesCard() {
    const s = updateStatus || { status: 'idle' };
    const current = s.currentVersion || '-';
    let statusText = 'Clique em "Verificar atualizações" para consultar o GitHub.';
    if (s.status === 'dev') statusText = s.message || 'Atualizações automáticas só funcionam na versão instalada.';
    else if (s.status === 'checking') statusText = 'Verificando atualizações...';
    else if (s.status === 'available') statusText = s.message || ('Nova versão ' + (s.availableVersion || '') + ' disponível. Baixando...');
    else if (s.status === 'downloading') statusText = s.message || ('Baixando atualização (' + (s.percent || 0) + '%)...');
    else if (s.status === 'downloaded') statusText = s.message || ('Versão ' + (s.availableVersion || '') + ' pronta para instalar.');
    else if (s.status === 'up-to-date') statusText = 'Você está na versão mais recente (' + current + ').';
    else if (s.status === 'error') statusText = 'Não foi possível verificar: ' + (s.message || 'erro desconhecido');
    const installBtn = s.status === 'downloaded'
      ? '<button type="button" class="btn btn--primary" data-action="update-install">Instalar e reiniciar</button>'
      : '<button type="button" class="btn" data-action="update-check"' + (s.status === 'checking' || s.status === 'downloading' ? ' disabled' : '') + '>Verificar atualizações</button>';
    return '<div class="cfg-card">' +
      '<div class="cfg-card-head"><span class="cfg-card-icon">' + icon('download') + '</span><div><h4>Atualizações</h4><p>Versão atual: <b>' + esc(current) + '</b></p></div></div>' +
      '<p class="cfg-help" data-role="update-status">' + esc(statusText) + '</p>' +
      '<div class="cfg-actions cfg-actions--tight">' + installBtn + '</div>' +
      '</div>';
  }

function viewGeneral() {
    return '<div class="cfg-card">' +
      '<div class="cfg-card-head"><span class="cfg-card-icon">' + icon('clock') + '</span><div><h4>Sessão de trabalho</h4><p>Defina quando o PIN será solicitado.</p></div></div>' +
      '<div class="cfg-row"><span class="cfg-label">Tempo limite</span><span class="cfg-control"><input class="cfg-input" type="number" min="1" max="1440" step="1" value="' + esc(state.sessionTimeoutMinutes) + '" data-field="sessionTimeout"><span class="cfg-suffix">min</span></span></div>' +
      '<p class="cfg-help">Informe um valor inteiro entre 1 e 1440 minutos.</p></div>' +
      '<div class="cfg-card">' +
      '<div class="cfg-card-head"><span class="cfg-card-icon">' + icon('shield') + '</span><div><h4>Segurança</h4><p>Proteção adicional da sessão.</p></div></div>' +
      switchHtml('lockOnAway', !!state.lockOnAway, 'Bloquear ao trocar de aba', 'Solicita PIN ao voltar ao aplicativo.') +
      switchHtml('warnBeforeExpiry', !!state.warnBeforeExpiry, 'Avisar antes de expirar', 'Notificação 2 minutos antes do bloqueio.') +
      '</div><div class="cfg-actions"><button type="button" class="btn btn--primary" data-action="general-save">Salvar alterações</button><span class="cfg-status" data-role="general-status"></span></div>';
  }

  function viewProviders() {
    const items = (state.aiProviders || []).map((p) => '<div class="cfg-card">' +
      '<div class="cfg-card-head"><span class="cfg-card-icon">' + icon('cloud') + '</span><div><h4>' + esc(p.name) + (p.isDefault ? ' ' + badge('Chat padrão', 'accent') : '') + '</h4>' +
      '<p>Chat: ' + esc(p.selectedModel || 'não configurado') + ' · Transcrição: ' + esc(p.transcriptionModel || 'não configurada') + '</p></div></div>' +
      '<div class="cfg-actions cfg-actions--tight">' +
      '<button type="button" class="mini-btn' + (p.isDefault ? ' is-active' : '') + '" data-action="provider-default" data-id="' + esc(p.id) + '">' + (p.isDefault ? 'Chat padrão' : 'Usar no chat') + '</button>' +
      '<button type="button" class="mini-btn' + (p.isTranscriptionDefault ? ' is-active' : '') + '" data-action="provider-transcription" data-id="' + esc(p.id) + '"' + (p.transcriptionModel ? '' : ' disabled') + '>' + (p.isTranscriptionDefault ? 'Transcrição padrão' : 'Usar na transcrição') + '</button>' +
      '<button type="button" class="mini-btn" data-action="edit-provider" data-id="' + esc(p.id) + '">Editar</button>' +
      '<button type="button" class="mini-btn mini-btn--danger" data-action="remove-provider" data-id="' + esc(p.id) + '">Remover</button>' +
      '</div></div>').join('');
    return '<div class="cfg-note">' + icon('info') + '<span>Configure os provedores e escolha os padrões de chat e transcrição.</span></div>' +
      '<div class="cfg-list">' + (items || '<div class="cfg-empty">Nenhum provedor cadastrado.</div>') + '</div>' +
      '<button type="button" class="cfg-add" data-action="edit-provider">+ Adicionar provedor</button>';
  }

  function viewAgents() {
    const items = (state.aiAgents || []).map((a) => {
      const on = a.enabled !== false && a.enabled !== 0;
      return '<div class="cfg-card"><div class="cfg-card-head"><span class="cfg-card-icon">' + icon('bot') + '</span><div><h4>' + esc(a.name) + '</h4><p>' + esc(a.instructions) + '</p></div>' + badge(on ? 'Ativo' : 'Inativo', on ? 'success' : '') + itemSwitchHtml('agent', a, 'agente ' + a.name) + '</div>' +
        '<div class="cfg-actions cfg-actions--tight"><button type="button" class="mini-btn" data-action="edit-agent" data-id="' + esc(a.id) + '">Editar</button>' +
        '<button type="button" class="mini-btn mini-btn--danger" data-action="remove-agent" data-id="' + esc(a.id) + '">Remover</button></div></div>';
    }).join('');
    return '<div class="cfg-note">' + icon('info') + '<span>Perfis com instruções próprias, selecionáveis no chat IA.</span></div>' +
      '<div class="cfg-list">' + (items || '<div class="cfg-empty">Nenhum agente cadastrado.</div>') + '</div>' +
      '<button type="button" class="cfg-add" data-action="edit-agent">+ Cadastrar agente</button>';
  }

  function viewPrompts() {
    const items = (state.aiPrompts || []).map((p) => {
      const on = p.enabled !== false && p.enabled !== 0;
      return '<div class="cfg-card"><div class="cfg-card-head"><span class="cfg-card-icon">' + icon('terminal') + '</span><div><h4>' + esc(p.name) + '</h4><p>' + esc(p.content) + '</p></div>' + badge(on ? 'Ativo' : 'Inativo', on ? 'success' : '') + itemSwitchHtml('prompt', p, 'prompt ' + p.name) + '</div>' +
        '<div class="cfg-actions cfg-actions--tight"><button type="button" class="mini-btn" data-action="edit-prompt" data-id="' + esc(p.id) + '">Editar</button>' +
        '<button type="button" class="mini-btn mini-btn--danger" data-action="remove-prompt" data-id="' + esc(p.id) + '">Remover</button></div></div>';
    }).join('');
    return '<div class="cfg-note">' + icon('info') + '<span>Digite <b>/</b> no chat para inserir um prompt na mensagem.</span></div>' +
      '<div class="cfg-list">' + (items || '<div class="cfg-empty">Nenhum prompt cadastrado.</div>') + '</div>' +
      '<button type="button" class="cfg-add" data-action="edit-prompt">+ Cadastrar prompt</button>';
  }

  function viewQuick() {
    const items = (state.quickMessages || []).map((q) => {
      const block = (q.blocks || [])[0] || {};
      const type = QUICK_TYPES[block.mediaType] || 'Texto';
      const preview = block.mediaType === 'text' ? block.content : (block.files?.[0]?.fileName || type);
      const on = q.enabled !== false && q.enabled !== 0;
      return '<div class="cfg-card"><div class="cfg-card-head"><span class="cfg-card-icon">' + icon('zap') + '</span><div><h4>' + esc(q.name) + '</h4><p>' + esc(type + (q.category ? ' · ' + q.category : '')) + '</p><div class="cfg-code">' + esc(preview) + '</div></div>' +
        badge(on ? 'Ativo' : 'Inativo', on ? 'success' : '') + itemSwitchHtml('quick', q, 'mensagem ' + q.name) + '</div>' +
        '<div class="cfg-actions cfg-actions--tight"><button type="button" class="mini-btn" data-action="edit-quick" data-id="' + esc(q.id) + '">Editar</button>' +
        '<button type="button" class="mini-btn mini-btn--danger" data-action="remove-quick" data-id="' + esc(q.id) + '">Remover</button></div></div>';
    }).join('');
    return '<div class="cfg-note">' + icon('info') + '<span>Respostas prontas para o botão de raio do WhatsApp.</span></div>' +
      '<div class="cfg-list">' + (items || '<div class="cfg-empty">Nenhuma mensagem rápida cadastrada.</div>') + '</div>' +
      '<button type="button" class="cfg-add" data-action="edit-quick">+ Nova mensagem rápida</button>' +
      '<div class="backup-section-label">Backup</div>' +
      '<div class="cfg-card backup-card">' +
      '<button type="button" class="backup-toggle" data-action="backup-toggle" aria-expanded="' + backupOpen + '">' +
      '<span class="backup-toggle-icon">' + icon('download') + '</span><span class="backup-toggle-copy"><strong>Backup das mensagens</strong><small>' + (backupOpen ? 'Ocultar opções' : 'Clique para exportar ou restaurar (.zip)') + '</small></span>' +
      badge((state.quickMessages || []).length + ' mensagem(ns)') + icon('chevron-down', 'backup-chevron') + '</button>' +
      '<div class="backup-panel"' + (backupOpen ? '' : ' hidden') + '>' +
      '<div class="backup-actions"><button type="button" class="backup-btn backup-btn--primary" data-action="quick-export"><span class="backup-btn-icon">' + icon('download') + '</span><span class="backup-btn-copy"><strong>Exportar</strong><small>Baixar arquivo .zip</small></span></button>' +
      '<button type="button" class="backup-btn" data-action="quick-import"><span class="backup-btn-icon">' + icon('upload') + '</span><span class="backup-btn-copy"><strong>Importar</strong><small>Restaurar de um .zip</small></span></button></div>' +
      '<div class="backup-drop" data-role="quick-drop">' + icon('upload') + '<span>Arraste um arquivo .zip aqui ou clique para escolher</span></div>' +
      '<p class="backup-status" data-role="quick-status" aria-live="polite"></p>' +
      '<input type="file" accept=".zip,application/zip" data-role="quick-file" hidden></div></div>';
  }

  function viewAppearance() {
    const modes = MODE_OPTIONS.map(([key, label]) => '<button type="button" class="' + (state.theme === key ? 'is-active' : '') + '" data-action="theme-set" data-value="' + key + '">' + label + '</button>').join('');
    const colors = [...BUILTIN_COLORS, ...(state.customColors || []).map((c) => ({ ...c, custom: true }))].map((c) => {
      const active = state.colorTheme === c.key;
      const sw = c.accent || c.swatch;
      const bg = c.appBg || c.bg;
      return '<div class="color-card-wrap"><button type="button" class="color-card' + (active ? ' is-active' : '') + '" data-action="color-set" data-value="' + esc(c.key) + '" aria-pressed="' + active + '">' +
        '<span class="color-swatch" data-swatch="' + esc(sw) + '" data-swatch-soft="' + esc(c.soft || mixHex(sw, 255, 0.88)) + '" data-swatch-bg="' + esc(bg) + '"><i></i><i></i></span>' +
        '<span class="color-card-copy"><strong>' + esc(c.label || c.name) + '</strong><small>' + (active ? 'Em uso' : (c.custom ? 'Personalizado' : 'Tema de cor')) + '</small></span></button>' +
        (c.custom ? '<div class="color-actions"><button type="button" class="color-edit" data-action="color-edit" data-id="' + esc(c.key) + '">' + icon('edit') + '</button>' +
          '<button type="button" class="color-remove" data-action="color-remove" data-id="' + esc(c.key) + '">×</button></div>' : '') + '</div>';
    }).join('');
    const form = colorFormOpen ? '<div class="color-form">' +
      '<label>Nome do tema<input type="text" data-color-input="name" maxlength="20" value="' + esc(colorDraft.name) + '"></label>' +
      '<div class="color-picks">' +
      [['accent', 'Destaque'], ['appBg', 'Fundo'], ['surface', 'Superfície'], ['text', 'Texto'], ['muted', 'Texto secundário'], ['border', 'Bordas']].map(([key, label]) =>
        '<label>' + label + '<input type="color" data-color-input="' + key + '" value="' + esc(colorDraft[key]) + '"></label>').join('') + '</div>' +
      '<div class="color-warning" data-role="color-warning" hidden>' + icon('info') + '<ul></ul></div>' +
      '<span class="cfg-help">Paleta rápida (preenche o destaque). O texto sobre o destaque é escolhido automaticamente para manter contraste.</span><div class="color-presets">' +
      COLOR_PRESETS.map((hex) => '<button type="button" class="color-preset" data-action="color-preset" data-id="' + hex + '" aria-label="Cor ' + hex + '"></button>').join('') + '</div>' +
      '<div class="cfg-actions cfg-actions--tight"><button type="button" class="mini-btn" data-action="color-add">' + (colorEditingKey ? 'Salvar alterações' : 'Adicionar tema') + '</button>' +
      '<button type="button" class="mini-btn" data-action="color-form-cancel">Cancelar</button></div></div>' : '';
    return '<div class="cfg-card"><div class="cfg-card-head"><span class="cfg-card-icon">' + icon('sliders') + '</span><div><h4>Modo</h4><p>Automático acompanha o tema do Windows.</p></div></div>' +
      '<div class="cfg-segment">' + modes + '</div></div>' +
      '<div class="cfg-card"><div class="cfg-card-head"><span class="cfg-card-icon">' + icon('palette') + '</span><div><h4>Tema de cor</h4><p>Escolha a cor de destaque ou crie a sua.</p></div></div>' +
      '<div class="color-grid">' + colors + form + (colorFormOpen ? '' : '<button type="button" class="color-add-btn" data-action="color-add-form">+ Adicionar tema personalizado</button>') + '</div></div>';
  }

  /* ---------------- ERP ---------------- */

  async function loadErp() {
    try {
      erpData = await api().erpInvoke('dashboard:get');
    } catch (e) {
      erpData = erpData || { connected: false, lastSyncAt: 'indisponível', productsCount: 0, ordersCount: 0, queue: [], logs: [], lastError: e.message };
    }
    try {
      erpApiTasks = await api().erpInvoke('api:tasks:list');
    } catch (e) {
      erpApiTasks = null;
    }
    try {
      await loadErpOrders();
    } catch (e) {
      erpOrders = [];
      erpOrdersError = e.message || 'Não foi possível carregar os pedidos.';
    }
  }
  async function loadErpOrders() {
    const result = await api().erpInvoke('orders:list', { filter: 'all' });
    erpOrders = Array.isArray(result) ? result : [];
    erpOrdersError = '';
  }
  const orderMoney = (value) => new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(Number(value) || 0);
  const orderDate = (iso) => (iso ? String(iso).replace('T', ' ').slice(0, 16) : '-');
  const ORDER_FILTERS = [['all', 'Todos'], ['rascunho', 'Rascunhos'], ['pend', 'Pendentes'], ['erro', 'Com erro']];
  function orderFilterKeys(order) {
    const keys = ['all'];
    if (order.status === 'rascunho') keys.push('rascunho');
    if (order.syncStatus === 'pendente' && order.status !== 'cancelado') keys.push('pend');
    if (order.syncStatus === 'erro') keys.push('erro');
    return keys;
  }
  function orderSearchText(order) {
    return [
      order.id, order.customer?.name, order.contactName, order.customer?.phone,
      order.status, order.syncStatus, order.erpStatus,
      (Array.isArray(order.items) ? order.items : []).map((item) => item.sku || item.name || '').join(' '),
    ].filter(Boolean).join(' ');
  }
  function filteredOrders() {
    const q = erpOrderQuery.trim().toLowerCase();
    return (Array.isArray(erpOrders) ? erpOrders : []).filter((order) => (
      orderFilterKeys(order).includes(erpOrderFilter)
      && (!q || orderSearchText(order).toLowerCase().includes(q))
    ));
  }
  function erpConnectionHtml() {
    const e = erpData || {};
    const conn = e.connection || e;
    const active = !!conn.connected;
    const locked = conn.configLocked !== false;
    const hint = locked
      ? 'Configuração fixa no código-fonte. Apenas o token de acesso pode ser alterado.'
      : 'Token criptografado neste computador. Deixe em branco para manter o token atual.';
    const status = '<span class="cfg-status-btn' + (active ? ' is-active' : ' is-inactive') + '" aria-disabled="true" title="Status da integração">' + (active ? 'Ativo' : 'Inativo') + '</span>';
    const dis = locked ? ' disabled' : '';
    return '<div class="cfg-card"><div class="cfg-card-head"><span class="cfg-card-icon">' + icon('plug') + '</span><div><h4>Dados da conexão</h4><p>Conexão com o ERP.</p></div>' +
      status + '</div>' +
      '<label class="erp-field"><span>Nome do ERP</span><input class="erp-input" type="text" data-erp-field="erpName" value="' + esc(conn.erpName || 'ERP') + '" placeholder="ERP"' + dis + '></label>' +
      '<label class="erp-field"><span>Endereço da API</span><input class="erp-input" type="url" data-erp-field="baseUrl" value="' + esc(conn.baseUrl || '') + '" placeholder="https://api.seuerp.com.br/v1"' + dis + '></label>' +
      '<label class="erp-field"><span>Token de acesso</span><input class="erp-input" type="password" autocomplete="new-password" data-erp-field="token" value="" placeholder="********"></label>' +
      '<p class="erp-hint">' + esc(hint) + '</p>' +
      '<label class="erp-field"><span>Sincronizar automaticamente</span><select class="erp-select" data-erp-field="syncInterval"' + dis + '>' +
      [[5, 'A cada 5 minutos'], [15, 'A cada 15 minutos'], [60, 'A cada hora'], [0, 'Somente manual']].map(([v, l]) => '<option value="' + v + '"' + (Number(conn.syncInterval || conn.intervalMinutes) === v ? ' selected' : '') + '>' + l + '</option>').join('') + '</select></label>' +
      '<label class="erp-field"><span>Ao confirmar um pedido</span><select class="erp-select" data-erp-field="confirmBehavior"' + dis + '>' +
      [['perguntar', 'Perguntar se deseja enviar ao ERP'], ['auto', 'Enviar automaticamente'], ['nunca', 'Nunca enviar sozinho']].map(([v, l]) => '<option value="' + v + '"' + ((conn.confirmBehavior || 'perguntar') === v ? ' selected' : '') + '>' + l + '</option>').join('') + '</select></label>' +
      '<div class="erp-row"><button type="button" class="btn btn--primary" data-action="erp-save-connection">' + (locked ? 'Salvar token' : 'Salvar conexão') + '</button>' +
      (locked ? '<span class="erp-hint erp-hint--inline">Os demais campos são definidos no código-fonte.</span>' : '') + '</div></div>';
  }
  // Família de campos de resposta usada por cada tarefa (deve acompanhar
  // TASK_DEFINITIONS em erp/task-config.js).
  const ERP_TASK_FAMILIES = {
    products: 'products', product: 'products', customers: 'customers',
    orders: 'orders', orderByKey: 'orders', order: 'orders', orderStatuses: 'orders',
  };
  function taskResponseOptions(task) {
    const family = ERP_TASK_FAMILIES[task?.id] || '';
    return (erpApiTasks?.responseFields?.[family]) || [];
  }
  function taskRequestOptions() {
    return erpApiTasks?.requestFields || [];
  }
  function optionHtml(options, selected) {
    return options.map(([value, label]) => '<option value="' + esc(value) + '"' +
      (String(selected || '') === String(value) ? ' selected' : '') + '>' + esc(label) + '</option>').join('');
  }
  function taskPairRowHtml(kind, pair = {}, placeholder = 'nome', locked = false) {
    const dis = locked ? ' disabled' : '';
    return '<div class="erp-kv" data-pair="' + kind + '">' +
      '<input data-k="name" value="' + esc(pair.name || '') + '" placeholder="' + esc(placeholder) + '"' + dis + '>' +
      '<input data-k="value" value="' + esc(pair.value || '') + '" placeholder="valor ou {{campo}}"' + dis + '>' +
      (locked ? '' : '<button type="button" class="mini-btn mini-btn--danger" data-action="erp-task-pair-remove" aria-label="Remover">×</button>') + '</div>';
  }
  function taskPairsHtml(kind, pairs, placeholder, locked = false) {
    const rows = Array.isArray(pairs) && pairs.length ? pairs : [{}];
    return '<div data-pairs="' + kind + '">' + rows.map((pair) => taskPairRowHtml(kind, pair, placeholder, locked)).join('') +
      (locked ? '' : '<button type="button" class="mini-btn" data-action="erp-task-pair-add" data-kind="' + kind + '">+ Adicionar</button>') + '</div>';
  }
  function taskMappingRowHtml(kind, mapping = {}, options = [], locked = false) {
    const response = kind === 'response';
    const dis = locked ? ' disabled' : '';
    const source = response
      ? '<input data-k="source" value="' + esc(mapping.source || '') + '" placeholder="campo.no.ERP"' + dis + '>'
      : '<select data-k="appField"' + dis + '>' + optionHtml(options, mapping.appField) + '</select>';
    const target = response
      ? '<select data-k="target"' + dis + '>' + optionHtml(options, mapping.target) + '</select>'
      : '<input data-k="target" value="' + esc(mapping.target || '') + '" placeholder="campo.na.requisicao"' + dis + '>';
    return '<div class="erp-kv" data-mapping="' + kind + '">' + source +
      '<span class="erp-muted">→</span>' + target +
      (locked ? '' : '<button type="button" class="mini-btn mini-btn--danger" data-action="erp-task-mapping-remove" aria-label="Remover">×</button>') + '</div>';
  }
  function taskMappingsHtml(kind, mappings, options, locked = false) {
    const rows = Array.isArray(mappings) && mappings.length ? mappings : [{}];
    return '<div data-mappings="' + kind + '">' + rows.map((row) => taskMappingRowHtml(kind, row, options, locked)).join('') +
      (locked ? '' : '<button type="button" class="mini-btn" data-action="erp-task-mapping-add" data-kind="' + kind + '">+ Vínculo</button>') + '</div>';
  }
  function viewErpApi() {
    const tasks = Array.isArray(erpApiTasks?.tasks) ? erpApiTasks.tasks : [];
    const locked = erpApiTasks?.configLocked !== false;
    if (!tasks.length) return '<div class="cfg-empty">As configurações de API não estão disponíveis.</div>';
    return tasks.map((task) => {
      const id = esc(task.id);
      const open = erpApiOpen === task.id;
      const responseOptions = taskResponseOptions(task);
      const requestOptions = taskRequestOptions();
      let fields = '';
      const dis = locked ? ' disabled' : '';
      fields += '<label class="erp-row"><input type="checkbox" data-task-check="enabled"' +
        (task.enabled !== false ? ' checked' : '') + dis + '><span class="erp-muted">Tarefa ativa</span></label>';
      fields += '<label class="erp-field"><span>Método</span><select class="erp-select" data-task-field="method"' + dis + '>' +
        optionHtml([['GET', 'GET'], ['POST', 'POST'], ['PUT', 'PUT'], ['PATCH', 'PATCH'], ['DELETE', 'DELETE']], task.method || 'GET') +
        '</select></label>';
      fields += '<label class="erp-field"><span>Caminho (use {id} para o código)</span><input class="erp-input" data-task-field="path"' + dis + ' value="' +
        esc(task.path || '') + '" placeholder="/productos/{id}"></label>';
      fields += '<p class="erp-hint">Parâmetros de consulta</p>' + taskPairsHtml('query', task.query, 'nome', locked);
      fields += '<p class="erp-hint">Cabeçalhos extras</p>' + taskPairsHtml('headers', task.headers, 'X-Header', locked);
      if (!task.binary) {
        fields += '<div class="erp-row">' +
          '<label class="erp-field"><span>Parâmetro de busca</span><input class="erp-input" data-task-field="searchParam"' + dis + ' value="' + esc(task.searchParam || '') + '" placeholder="q"></label>' +
          '<label class="erp-field"><span>Alterados depois de</span><input class="erp-input" data-task-field="updatedAfterParam"' + dis + ' value="' + esc(task.updatedAfterParam || '') + '" placeholder="updated_after"></label></div>';
        fields += '<div class="erp-row">' +
          '<label class="erp-field"><span>Parâmetro de limite</span><input class="erp-input" data-task-field="limitParam"' + dis + ' value="' + esc(task.limitParam || '') + '" placeholder="limit"></label>' +
          '<label class="erp-field"><span>Limite por página</span><input class="erp-input" type="number" min="0" data-task-field="limit"' + dis + ' value="' + esc(task.limit || 0) + '"></label></div>';
        fields += '<label class="erp-field"><span>Caminho da lista na resposta</span><input class="erp-input" data-task-field="responseListPath"' + dis + ' value="' +
          esc(task.responseListPath || '') + '" placeholder="items, retorno.lista..."></label>';
      }
      if (task.id === 'orders') {
        fields += '<label class="erp-row"><input type="checkbox" data-task-check="idempotency"' +
          (task.idempotency ? ' checked' : '') + dis + '><span class="erp-muted">Enviar cabeçalho de idempotência</span></label>';
      }
      if (responseOptions.length) {
        fields += '<p class="erp-hint">Campos da resposta ? campos do app</p>' +
          taskMappingsHtml('response', task.mappings, responseOptions, locked);
      }
      if (task.request) {
        fields += '<p class="erp-hint">Campos do app ? campos da requisição</p>' +
          taskMappingsHtml('request', task.requestMappings, requestOptions, locked);
      }
      fields += '<p class="erp-hint">Ações</p><div class="erp-row">' +
        (locked ? '' : '<button type="button" class="btn btn--primary" data-action="erp-task-save" data-id="' + id + '">Salvar tarefa</button>') +
        '<button type="button" class="mini-btn" data-action="erp-task-preview" data-id="' + id + '">Prévia</button>' +
        '<button type="button" class="mini-btn" data-action="erp-task-test" data-id="' + id + '">Testar tarefa</button>' +
        (locked ? '' : '<button type="button" class="mini-btn mini-btn--danger" data-action="erp-task-reset" data-id="' + id + '">Restaurar padrão</button>') + '</div>' +
        (locked ? '<p class="erp-hint">Configuração fixa no código-fonte. Apenas o token de acesso é editável.</p>' : '') +
        '<pre class="erp-preview" data-role="erp-preview">Clique em "Prévia" para ver a chamada montada com dados de exemplo.</pre>';
      return '<div class="erp-acc" data-task-id="' + id + '">' +
        '<button type="button" class="erp-acc-head" data-action="erp-task-toggle" data-id="' + id + '" aria-expanded="' + open + '">' +
        '<span class="erp-acc-title">' + esc(task.label || task.id) + '</span>' +
        (task.edited ? badge('Personalizado', 'accent') : '') + icon('chevron-down', 'erp-chevron') + '</button>' +
        '<div class="erp-acc-body"' + (open ? '' : ' hidden') + '>' + fields + '</div></div>';
    }).join('');
  }
  function viewErpSync() {
    const d = erpData || {};
    const queue = Array.isArray(d.queue) ? d.queue : [];
    const rows = queue.map((o) => '<tr><td>#' + esc(o.id) + '</td><td>' + badge(o.status === 'sincronizado' ? 'Sincronizado' : o.status === 'erro' ? 'Erro no envio' : 'Pendente', o.status === 'sincronizado' ? 'success' : o.status === 'erro' ? 'danger' : '') + '</td><td><button type="button" class="mini-btn" data-action="erp-resend" data-id="' + esc(o.id) + '">Enviar</button></td></tr>').join('');
    return '<div class="cfg-card"><div class="cfg-card-head"><span class="cfg-card-icon">' + icon('refresh') + '</span><div><h4>' + (d.lastError ? 'Última sincronização com erro' : 'Sincronização') + '</h4><p>Última sincronização: ' + esc(d.lastSyncAt || 'ainda não sincronizado') + '.</p></div></div>' +
      '<div class="erp-row"><button type="button" class="btn btn--primary" data-action="erp-sync">Sincronizar agora</button>' +
      '<button type="button" class="mini-btn" data-action="erp-nav" data-id="ped">Pedidos</button>' +
      '<button type="button" class="mini-btn" data-action="erp-export-orders">Exportar pedidos</button>' +
      '<button type="button" class="mini-btn" data-action="erp-backup">Fazer backup agora</button></div></div>' +
      '<div class="cfg-card"><div class="cfg-card-head"><span class="cfg-card-icon">' + icon('database') + '</span><div><h4>Fila de envio</h4></div></div>' +
      '<table class="erp-table"><thead><tr><th>Pedido</th><th>Estado</th><th></th></tr></thead><tbody>' + (rows || '<tr><td colspan="3" class="erp-muted">Nenhum pedido na fila.</td></tr>') + '</tbody></table></div>' +
      '<div class="cfg-card"><div class="cfg-card-head"><span class="cfg-card-icon">' + icon('cloud') + '</span><div><h4>Dados baixados do ERP</h4></div></div>' +
      '<table class="erp-table"><thead><tr><th>Item</th><th>Registros</th><th>Atualizado</th></tr></thead><tbody>' +
      '<tr><td>Produtos</td><td>' + esc(d.productsCount || 0) + '</td><td>' + esc(d.lastSyncAt || '-') + '</td></tr>' +
      '<tr><td>Status de pedidos</td><td>' + esc(d.ordersCount || 0) + '</td><td>' + esc(d.lastSyncAt || '-') + '</td></tr></tbody></table></div>';
  }
  function viewErpOrders() {
    const orders = Array.isArray(erpOrders) ? erpOrders : [];
    const filtered = filteredOrders();
    const statusLabel = { rascunho: 'Rascunho', confirmado: 'Confirmado', cancelado: 'Cancelado' };
    const syncLabel = { sincronizado: 'Sincronizado', pendente: 'Pendente', erro: 'Erro no envio', nao_enviado: 'Não enviado' };
    const syncKind = { sincronizado: 'success', erro: 'danger' };
    const rows = filtered.map((order) => {
      const customer = order.customer?.name || order.contactName || 'Sem cliente';
      return '<tr data-role="erp-order-row" data-states="' + esc(orderFilterKeys(order).join(',')) +
        '" data-search="' + esc(orderSearchText(order)) + '">' +
        '<td>#' + esc(order.id) + '</td>' +
        '<td>' + esc(customer) + (order.customer?.phone ? '<br><span class="erp-muted">' + esc(order.customer.phone) + '</span>' : '') + '</td>' +
        '<td>' + badge(statusLabel[order.status] || order.status || '-') + '</td>' +
        '<td>' + badge(syncLabel[order.syncStatus] || order.syncStatus || '-', syncKind[order.syncStatus] || '') +
        (order.erpStatus ? '<br><span class="erp-muted">' + esc(order.erpStatus) + '</span>' : '') + '</td>' +
        '<td>' + esc((Array.isArray(order.items) ? order.items : []).length) + '</td>' +
        '<td>' + esc(orderMoney(order.total)) + '</td>' +
        '<td>' + esc(orderDate(order.updatedAt)) + '</td></tr>';
    }).join('');
    const emptyText = erpOrdersError || (orders.length ? 'Nenhum pedido corresponde ao filtro.' : 'Nenhum pedido nesta conversa.');
    const emptyRow = '<tr data-role="erp-orders-empty"' + (filtered.length ? ' hidden' : '') +
      '><td colspan="7" class="erp-muted">' + esc(emptyText) + '</td></tr>';
    const filters = ORDER_FILTERS.map(([key, label]) => '<button type="button" class="' +
      (erpOrderFilter === key ? 'is-active' : '') + '" data-action="erp-order-filter" data-id="' + key + '">' + label + '</button>').join('');
    return '<div class="cfg-card"><div class="cfg-card-head"><span class="cfg-card-icon">' + icon('orders') +
      '</span><div><h4>Pedidos</h4><p>Pedidos da conversa atual, listados por atualização.</p></div>' +
      badge(orders.length + ' pedido(s)') + '</div>' +
      '<div class="erp-row"><button type="button" class="btn btn--primary" data-action="erp-orders-refresh">Atualizar lista</button>' +
      '<button type="button" class="mini-btn" data-action="erp-export-orders">Exportar pedidos</button></div>' +
      '<div class="erp-row erp-order-tools"><div class="erp-log-filter">' + filters + '</div>' +
      '<label class="erp-log-search">' + icon('search') + '<input type="search" value="' + esc(erpOrderQuery) +
      '" data-role="erp-order-search" placeholder="Buscar pedido, cliente, item..."></label></div>' +
      '<div class="erp-orders-wrap"><table class="erp-table"><thead><tr><th>Pedido</th><th>Cliente</th><th>Situação</th>' +
      '<th>Envio</th><th>Itens</th><th>Total</th><th>Atualizado</th></tr></thead><tbody>' + rows + emptyRow +
      '</tbody></table></div></div>';
  }
  function applyOrderFilters() {
    if (!root) return;
    let visible = 0;
    const q = erpOrderQuery.trim().toLowerCase();
    root.querySelectorAll('[data-role="erp-order-row"]').forEach((row) => {
      const states = (row.dataset.states || '').split(',');
      const show = states.includes(erpOrderFilter)
        && (!q || (row.dataset.search || '').toLowerCase().includes(q));
      row.hidden = !show;
      if (show) visible++;
    });
    const empty = root.querySelector('[data-role="erp-orders-empty"]');
    if (empty) {
      empty.hidden = visible > 0;
      if (!visible) {
        const cell = empty.querySelector('td');
        if (cell) cell.textContent = erpOrdersError || (erpOrders.length
          ? 'Nenhum pedido corresponde ao filtro.' : 'Nenhum pedido nesta conversa.');
      }
    }
  }
  function historyEntries() {
    const d = erpData || {};
    const logs = Array.isArray(d.logs) ? d.logs : [];
    const entries = logs.map((log) => ({
      time: String(log.at || '').replace('T', ' ').slice(0, 16),
      status: String(log.level || '').toLowerCase() === 'erro' ? 'error' : 'ok',
      detail: String(log.message || '')
    }));
    if (entries.length) return entries;
    if (d.lastError) entries.push({ time: String(d.lastSyncAt || '').slice(0, 16), status: 'error', detail: d.lastError });
    if (Array.isArray(d.queue)) d.queue.slice(0, 4).forEach((o) => entries.push({ time: '-', status: o.status === 'erro' ? 'error' : 'ok', detail: 'Pedido #' + o.id + ': ' + o.status }));
    return entries;
  }
  function viewErpLog() {
    const q = erpLogQuery.trim().toLowerCase();
    const entries = historyEntries().map((h, i) => ({ h, i })).filter(({ h }) => {
      const statusOk = erpLogFilter === 'all' || (erpLogFilter === 'ok' ? h.status !== 'error' : h.status === 'error');
      return statusOk && (!q || (h.detail + ' ' + h.time).toLowerCase().includes(q));
    });
    const filters = [['all', 'Todos'], ['ok', 'Sucesso'], ['error', 'Erro']].map(([k, l]) => '<button type="button" class="' + (erpLogFilter === k ? 'is-active' : '') + '" data-action="erp-log-filter" data-id="' + k + '">' + l + '</button>').join('');
    const rows = entries.map(({ h, i }) => {
      const open = erpLogOpenIndex === i;
      return '<div class="erp-log-entry' + (h.status === 'error' ? ' is-error' : '') + '"><button type="button" class="erp-log-row" data-action="erp-log-row" data-index="' + i + '" aria-expanded="' + open + '">' +
        badge(h.status === 'error' ? 'Erro' : 'OK', h.status === 'error' ? 'danger' : 'success') + '<time>' + esc(h.time) + '</time><span class="erp-log-msg">' + esc(h.detail) + '</span>' + icon('chevron-down', 'erp-chevron') + '</button>' +
        (open ? erpLogDetailHtml(h) : '') + '</div>';
    }).join('');
    return '<div class="cfg-card"><div class="cfg-card-head"><span class="cfg-card-icon">' + icon('clock') + '</span><div><h4>Histórico de eventos</h4><p>Filtre e clique em uma linha para ver os detalhes.</p></div></div>' +
      '<div class="erp-log-tools"><label class="erp-log-search">' + icon('search') + '<input type="search" value="' + esc(erpLogQuery) + '" data-role="erp-log-search" placeholder="Buscar no histórico..."></label><div class="erp-log-filter">' + filters + '</div></div>' +
      '<div class="erp-log">' + (rows || '<p class="erp-empty">Nenhum evento encontrado.</p>') + '</div></div>';
  }
  function erpLogDetailHtml(h) {
    const tabs = [['request', 'Chamada'], ['response', 'Retorno']].map(([k, l]) => '<button type="button" class="' + (erpLogDetailTab === k ? 'is-active' : '') + '" data-action="erp-log-detail-tab" data-id="' + k + '">' + l + '</button>').join('');
    const preview = erpLogDetailTab === 'response'
      ? JSON.stringify({ status: h.status === 'error' ? 500 : 200, statusText: h.status === 'error' ? 'Internal Server Error' : 'OK', body: { sucesso: h.status !== 'error', mensagem: h.detail } }, null, 2)
      : JSON.stringify({ method: 'GET', url: 'https://api.seuerp.com.br/v1/sincronizacao', headers: { 'Content-Type': 'application/json' } }, null, 2);
    return '<div class="erp-log-detail"><div class="erp-log-detail-row"><span>Status</span>' + badge(h.status === 'error' ? 'Erro' : 'Sucesso', h.status === 'error' ? 'danger' : 'success') + '</div>' +
      '<div class="erp-log-detail-row"><span>Horário</span><b>' + esc(h.time) + '</b></div>' +
      '<div class="erp-detail-tabs">' + tabs + '</div><pre class="erp-preview">' + esc(preview) + '</pre>' +
      '<div class="cfg-actions cfg-actions--tight"><button type="button" class="mini-btn" data-action="erp-log-close">Fechar detalhes</button></div></div>';
  }

  const VIEW = {
    general: viewGeneral, providers: viewProviders, agents: viewAgents, prompts: viewPrompts,
    quick: viewQuick, appearance: viewAppearance
  };

  /* ---------------- Editor (subdialog dentro do modal) ---------------- */

  function textField(key, label, value, hint, type) {
    return '<label class="field"><span>' + esc(label) + '</span>' +
      '<input class="form-input" type="' + (type || 'text') + '" data-efield="' + key + '" value="' + esc(value || '') + '"' +
      (type === 'password' ? ' autocomplete="new-password"' : '') + '></label>' +
      (hint ? '<span class="form-hint">' + esc(hint) + '</span>' : '');
  }
  function areaField(key, label, value, hint) {
    return '<label class="field"><span>' + esc(label) + '</span>' +
      '<textarea class="form-textarea" data-efield="' + key + '">' + esc(value || '') + '</textarea></label>' +
      (hint ? '<span class="form-hint">' + esc(hint) + '</span>' : '');
  }
  function selectField(key, label, value, options) {
    return '<label class="field"><span>' + esc(label) + '</span>' +
      '<select class="form-select" data-efield="' + key + '">' +
      options.map(([v, l]) => '<option value="' + esc(v) + '"' + (String(value || '') === v ? ' selected' : '') + '>' + esc(l) + '</option>').join('') +
      '</select></label>';
  }

  const EDITORS = {
    provider: {
      title: 'provedor de IA',
      fields(item) {
        const models = Array.isArray(item.models) ? item.models : [];
        return textField('name', 'Nome', item.name, 'Ex.: OpenAI') +
          textField('baseUrl', 'URL base da API', item.baseUrl, 'URL HTTPS compatível com OpenAI Chat Completions. HTTP só para serviços locais.') +
          textField('apiKey', 'Chave de API', '', item.apiKeyConfigured ? 'Deixe em branco para manter a chave atual.' : 'Obrigatória para novos provedores.', 'password') +
          areaField('models', 'Modelos de chat (um por linha)', models.join('\n'), 'Informe os modelos disponíveis para o chat.') +
          selectField('selectedModel', 'Modelo para o chat', item.selectedModel, [['', 'Não configurado'], ...models.map((m) => [m, m])]) +
          textField('transcriptionModel', 'Modelo de transcrição (opcional)', item.transcriptionModel, 'Ex.: whisper-1. Depois escolha este provedor como padrão de transcrição.');
      }
    },
    agent: {
      title: 'agente',
      fields(item) {
        return textField('name', 'Nome', item.name, 'Ex.: Revisor de mensagens') +
          areaField('instructions', 'Instruções', item.instructions, 'Descreva como o agente deve responder.');
      }
    },
    prompt: {
      title: 'prompt',
      fields(item) {
        return textField('name', 'Nome', item.name, 'Ex.: Resposta profissional') +
          areaField('content', 'Texto inserido no chat', item.content, 'Digite / no chat para escolher este prompt.');
      }
    }
  };

  function editorItem() {
    const list = editor.kind === 'provider' ? state.aiProviders : editor.kind === 'agent' ? state.aiAgents : state.aiPrompts;
    return editor.id ? (list || []).find((x) => x.id === editor.id) || {} : {};
  }

  function editorMarkup() {
    const def = EDITORS[editor.kind];
    const heading = (editor.id ? 'Editar ' : 'Novo ') + def.title;
    return '<div class="editor-card" role="dialog" aria-modal="true" aria-label="' + esc(heading) + '">' +
      '<div class="editor-head"><h4>' + esc(heading) + '</h4>' +
      '<button type="button" class="icon-btn" data-action="editor-cancel" aria-label="Fechar">' + icon('close') + '</button></div>' +
      '<div class="editor-body">' + def.fields(editorItem()) + '</div>' +
      '<div class="editor-foot"><button type="button" class="btn" data-action="editor-cancel">Cancelar</button>' +
      '<button type="button" class="btn btn--primary" data-action="editor-save">Salvar</button></div></div>';
  }

  function renderEditor() {
    if (!root) return;
    root.querySelectorAll('.editor-overlay').forEach((node) => node.remove());
    if (!editor) return;
    const overlay = h('div', { class: 'editor-overlay' });
    overlay.innerHTML = editorMarkup();
    overlay.addEventListener('click', (event) => { if (event.target === overlay) { editor = null; render(); } });
    root.append(overlay);
    const first = overlay.querySelector('.form-input, .form-select, .form-textarea');
    if (first) first.focus();
  }

  async function saveEditor() {
    if (busy || !editor || !root) return;
    const overlay = root.querySelector('.editor-overlay');
    if (!overlay) return;
    const data = {};
    overlay.querySelectorAll('[data-efield]').forEach((el) => { data[el.dataset.efield] = el.value.trim(); });
    if (!data.name) { toast('Informe um nome.', true); return; }
    busy = true;
    overlay.querySelectorAll('.editor-foot button').forEach((button) => { button.disabled = true; });
    try {
      const id = editor.id || undefined;
      if (editor.kind === 'provider') {
        const models = [...new Set(data.models.split(/[\n,]+/).map((m) => m.trim()).filter(Boolean))];
        await api().saveAIProvider({
          id, name: data.name, baseUrl: data.baseUrl, apiKey: data.apiKey,
          models, selectedModel: data.selectedModel, transcriptionModel: data.transcriptionModel,
        });
      } else if (editor.kind === 'agent') {
        await api().saveAIAgent({ id, name: data.name, instructions: data.instructions });
      } else if (editor.kind === 'prompt') {
        await api().saveAIPrompt({ id, name: data.name, content: data.content });
      }
      editor = null;
      await refreshState();
      render();
      toast('Alterações salvas com sucesso.', false);
    } catch (error) {
      toast(error.message || 'Não foi possível salvar.', true);
    } finally {
      busy = false;
      root?.querySelectorAll('.editor-overlay .editor-foot button').forEach((button) => { button.disabled = false; });
    }
  }

  // Mensagens rápidas reaproveitam o formulário existente (editor de
  // formatação e anexos), mas montado dentro do editor do modal novo.
  function openQuickEditor(message) {
    if (!root) return;
    bridge().showQuickMessageForm?.(message, (form, focusInput) => {
      form.querySelector('h2')?.remove();
      form.querySelector('p.muted')?.remove();
      const actions = form.querySelector('#quick-message-form-actions');
      const heading = message.id ? 'Editar mensagem rápida' : 'Nova mensagem rápida';
      const overlay = h('div', { class: 'editor-overlay' });
      const card = h('div', { class: 'editor-card quick-editor-card' });
      const head = h('div', { class: 'editor-head' });
      head.innerHTML = '<h4>' + esc(heading) + '</h4>' +
        '<button type="button" class="icon-btn" data-action="editor-cancel" aria-label="Fechar">' + icon('close') + '</button>';
      card.append(head, h('div', { class: 'editor-body quick-editor-body' }, [form]));
      if (actions) {
        actions.classList.add('quick-editor-actions');
        card.append(h('div', { class: 'editor-foot' }, [actions]));
      }
      overlay.append(card);
      overlay.addEventListener('click', (event) => { if (event.target === overlay) render(); });
      root.append(overlay);
      focusInput?.();
    });
  }

  /* ---------------- Render ---------------- */

  function render() {
    if (!root) return;
    const scroll = root.querySelector('.ds-scroll');
    const top = scroll ? scroll.scrollTop : 0;
    const nav = root.querySelector('.ds-nav');
    nav.innerHTML = groups().map((g) => '<div class="ds-nav-group"><span class="ds-nav-title">' + g.title + '</span>' + g.items.map((item) => {
      const isErpItem = !!item.erpTab;
      const key = isErpItem ? 'erp' : item[0];
      const label = isErpItem ? item.label : item[1];
      const ic = isErpItem ? item.icon : item[2];
      const active = activeTab === key && (!isErpItem || erpTab === item.erpTab);
      let extra = '';
      if (key === 'providers') extra = '<span class="ds-count">' + (state.aiProviders || []).length + '</span>';
      if (isErpItem && item.erpTab === 'con' && (erpData?.connection?.connected || erpData?.connected)) extra = '<span class="ds-dot"></span>';
      return '<button type="button" class="ds-nav-item' + (active ? ' is-active' : '') + '" data-action="' + (isErpItem ? 'erp-nav' : 'nav') + '" data-tab="' + key + '"' + (isErpItem ? ' data-id="' + item.erpTab + '"' : '') + '>' + icon(ic) + '<span>' + esc(label) + '</span>' + extra + '</button>';
    }).join('') + '</div>').join('');
    const meta = sectionMeta(activeTab);
    const title = activeTab === 'erp' ? (ERP_TABS.find((t) => t[0] === erpTab) || [,'ERP'])[1] : meta[0];
    root.querySelector('#ds-title').textContent = title;
    root.querySelector('#ds-crumb').textContent = title;
    let html = '';
    if (activeTab === 'erp') {
      if (erpTab === 'api') html = viewErpApi();
      else if (erpTab === 'syn') html = viewErpSync();
      else if (erpTab === 'ped') html = viewErpOrders();
      else if (erpTab === 'log') html = viewErpLog();
      else html = erpConnectionHtml();
    } else {
      html = VIEW[activeTab]();
    }
    scroll.innerHTML = '<div class="ds-panel is-active">' + html + '</div>';
    scroll.scrollTop = top;
    applySwatchStyles();
    const saveActions = root.querySelector('.ds-foot [data-action="general-save"]');
    if (saveActions) saveActions.hidden = activeTab !== 'general';
    renderEditor();
  }

  function applySwatchStyles() {
    root.querySelectorAll('.color-swatch[data-swatch]').forEach((el) => {
      el.style.setProperty('--sw-color', el.dataset.swatch);
      el.style.setProperty('--sw-soft', el.dataset.swatchSoft);
      el.style.setProperty('--sw-bg', el.dataset.swatchBg);
      el.style.setProperty('--sw-on', T.readableTextColor(el.dataset.swatch));
    });
    root.querySelectorAll('.color-preset').forEach((el) => { el.style.background = el.dataset.id; });
    updateColorWarning();
  }

  function updateColorWarning() {
    if (!root) return;
    const box = root.querySelector('[data-role="color-warning"]');
    if (!box) return;
    const list = box.querySelector('ul');
    const warnings = T.colorWarnings(colorDraft, state && state.theme);
    if (list) list.innerHTML = warnings.map((w) => '<li>' + esc(w) + '</li>').join('');
    box.hidden = warnings.length === 0;
  }

  function close() {
    if (typeof unsubUpdateStatus === 'function') { unsubUpdateStatus(); unsubUpdateStatus = null; }
    if (backdrop) { backdrop.remove(); backdrop = null; root = null; }
    editor = null;
    document.removeEventListener('keydown', onKeydown);
    // Os tokens são completos e válidos para qualquer tema; nada a restaurar.
  }
  function onKeydown(event) {
    if (event.key !== 'Escape' || !root) return;
    if (editor || root.querySelector('.editor-overlay')) { editor = null; render(); return; }
    close();
  }

  async function open(selectedTab) {
    ensureSprite();
    if (backdrop) close();
    await refreshState();
    activeTab = ['general', 'providers', 'agents', 'prompts', 'quick', 'appearance', 'erp'].includes(selectedTab) ? selectedTab : 'general';
    if (activeTab === 'erp') await loadErp();
    root = h('section', { class: 'panel settings-modal mock--desktop', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'ds-title' });
    root.innerHTML =
      '<aside class="ds-side"><div class="ds-brand"><span class="ds-logo">W</span><span><strong>WhatsApp</strong><small>Central de controle</small></span></div><nav class="ds-nav"></nav></aside>' +
      '<section class="ds-main"><header class="ds-head"><div><span class="ds-crumb">Configurações / <b id="ds-crumb"></b></span><h3 id="ds-title"></h3></div>' +
      '<button type="button" class="icon-btn" data-action="close" aria-label="Fechar">' + icon('close') + '</button></header>' +
      '<div class="ds-scroll"></div><footer class="ds-foot"><p class="cfg-help">Salvo automaticamente</p>' +
      '<button type="button" class="btn btn--primary" data-action="general-save">Salvar alterações</button></footer></section>';
    backdrop = h('div', { class: 'dialog-backdrop settings-modal-backdrop' }, [root]);
    backdrop.addEventListener('click', (event) => { if (event.target === backdrop) close(); });
    document.body.append(backdrop);
    document.addEventListener('keydown', onKeydown);
    render();
    if (typeof api().onUpdateStatus === 'function') {
      if (typeof unsubUpdateStatus === 'function') unsubUpdateStatus();
      unsubUpdateStatus = api().onUpdateStatus((status) => {
        updateStatus = { ...(updateStatus || {}), ...(status || {}) };
        if (root && activeTab === 'general') render();
      });
    }
    const first = root.querySelector('.ds-scroll input, .ds-scroll button');
    if (first) first.focus();
  }

  /* ---------------- Ações ---------------- */

  async function write(fn, message) {
    if (busy) return;
    busy = true;
    try {
      await fn();
      await refreshState();
      if (activeTab === 'erp') await loadErp();
      render();
      if (message) toast(message, false);
    } catch (error) {
      toast(error.message || 'Não foi possível salvar.', true);
    } finally {
      busy = false;
    }
  }

  async function onClick(event) {
    const target = event.target.closest('[data-action]');
    if (!target || target.disabled) return;
    const action = target.dataset.action;
    const id = target.dataset.id;
    switch (action) {
      case 'close': close(); break;
      case 'nav': editor = null; activeTab = target.dataset.tab; render(); break;
      case 'erp-nav':
        editor = null;
        activeTab = 'erp'; erpTab = id;
        await loadErp();
        if (window.erpSettings?.setTab) window.erpSettings.setTab(id);
        render(); break;
      case 'toggle': {
        const field = target.dataset.field;
        if (field === 'sessionTimeout') break;
        await write(() => api().setGeneralFlags({
          lockOnAway: field === 'lockOnAway' ? !state.lockOnAway : !!state.lockOnAway,
          warnBeforeExpiry: field === 'warnBeforeExpiry' ? !state.warnBeforeExpiry : !!state.warnBeforeExpiry
        })); break;
      }
      case 'item-toggle': {
        const kind = target.dataset.kind;
        const kindMap = { agent: 'agent', prompt: 'prompt', quick: 'quick' };
        const list = kind === 'agent' ? state.aiAgents : kind === 'prompt' ? state.aiPrompts : state.quickMessages;
        const item = (list || []).find((x) => x.id === id);
        if (!item) break;
        const enabled = item.enabled === false || item.enabled === 0;
        await write(() => api().setItemEnabled(kindMap[kind], id, enabled)); break;
      }
      case 'general-save': {
        const input = root.querySelector('[data-field="sessionTimeout"]');
        const minutes = input ? Number(input.value) : state.sessionTimeoutMinutes;
        if (!Number.isInteger(minutes) || minutes < 1 || minutes > 1440) { toast('Informe um valor entre 1 e 1440 minutos.', true); break; }
        await write(async () => { await api().setSessionTimeout(minutes); bridge().render?.(); }, 'Configurações salvas.');
        break;
      }
      case 'provider-default': await write(() => api().setDefaultAIProvider(id), 'Padrão de chat atualizado.'); break;
      case 'provider-transcription': await write(() => api().setDefaultTranscriptionProvider(id), 'Padrão de transcrição atualizado.'); break;
      case 'remove-provider': if (confirm('Remover o provedor?')) await write(() => api().removeAIProvider(id), 'Provedor removido.'); break;
      case 'remove-agent': if (confirm('Remover o agente?')) await write(() => api().removeAIAgent(id), 'Agente removido.'); break;
      case 'remove-prompt': if (confirm('Remover o prompt?')) await write(() => api().removeAIPrompt(id), 'Prompt removido.'); break;
      case 'remove-quick': if (confirm('Remover a mensagem rápida?')) await write(() => api().removeQuickMessage(id), 'Mensagem removida.'); break;
      case 'edit-provider': editor = { kind: 'provider', id: id || null }; render(); break;
      case 'edit-agent': editor = { kind: 'agent', id: id || null }; render(); break;
      case 'edit-prompt': editor = { kind: 'prompt', id: id || null }; render(); break;
      case 'edit-quick': openQuickEditor((state.quickMessages || []).find((q) => q.id === id) || {}); break;
      case 'editor-cancel': editor = null; render(); break;
      case 'editor-save': await saveEditor(); break;

      case 'update-check': {
        try {
          updateStatus = { ...(updateStatus || {}), status: 'checking', message: null };
          if (activeTab === 'general') render();
          if (typeof api().checkForUpdates === 'function') await api().checkForUpdates();
          await refreshUpdateStatus();
          if (activeTab === 'general') render();
        } catch (e) { toast((e && e.message) || 'Não foi possível verificar atualizações.', true); }
        break;
      }
      case 'update-install': {
        try {
          if (typeof api().installUpdate === 'function') await api().installUpdate();
        } catch (e) { toast((e && e.message) || 'Não foi possível instalar a atualização.', true); }
        break;
      }

      case 'backup-toggle': backupOpen = !backupOpen; render(); break;
      case 'quick-export': {
        try {
          const result = await api().exportQuickMessages();
          if (!result.canceled) toast(result.count + ' mensagem(ns) exportadas.', false);
        } catch (e) { toast(e.message, true); }
        break;
      }
      case 'quick-import': {
        const input = root.querySelector('[data-role="quick-file"]');
        if (!input) break;
        input.onchange = async () => {
          try {
            const result = await api().importQuickMessages();
            await refreshState(); render();
            if (!result.canceled) toast(result.imported + ' de ' + result.total + ' mensagem(ns) importadas.', false);
          } catch (e) { toast(e.message, true); }
        };
        input.click(); break;
      }

      case 'theme-set': {
        const value = target.dataset.value;
        state.theme = value;
        bridge().setThemePreference?.(value === 'system' ? 'auto' : value);
        applyColorTheme(); render(); break;
      }
      case 'color-set': await write(() => api().setColorTheme(target.dataset.value)); break;
      case 'color-add-form':
        colorEditingKey = null;
        colorDraft = Object.assign({ name: '' }, T.colorDefaults({}, state.theme));
        colorFormOpen = true; render(); break;
      case 'color-form-cancel': colorFormOpen = false; colorEditingKey = null; render(); break;
      case 'color-preset': colorDraft.accent = id; updateColorWarning(); render(); break;
      case 'color-edit': {
        const color = (state.customColors || []).find((c) => c.key === id);
        if (!color) break;
        colorDraft = Object.assign({ name: color.name }, T.colorDefaults(color, state.theme));
        colorEditingKey = color.key; colorFormOpen = true; render(); break;
      }
      case 'color-remove': if (confirm('Remover o tema personalizado?')) await write(async () => { await api().removeCustomColor(id); if (state.colorTheme === id) await api().setColorTheme('default'); }); break;
      case 'color-add': {
        if (!String(colorDraft.name || '').trim()) { toast('Informe um nome para o tema.', true); break; }
        const wasEditing = !!colorEditingKey;
        const payload = { ...colorDraft };
        if (wasEditing) payload.key = colorEditingKey;
        colorFormOpen = false; colorEditingKey = null;
        await write(async () => {
          const result = await api().saveCustomColor(payload);
          await api().setColorTheme(result.key);
        }, 'Tema de cor salvo.');
        break;
      }

      case 'erp-save':
      case 'erp-save-token':
      case 'erp-save-connection': {
        const token = root.querySelector('[data-erp-field="token"]')?.value || '';
        const payload = { token };
        const connLocked = (erpData?.connection || erpData)?.configLocked !== false;
        if (!connLocked) {
          payload.erpName = root.querySelector('[data-erp-field="erpName"]')?.value || '';
          payload.baseUrl = root.querySelector('[data-erp-field="baseUrl"]')?.value || '';
          payload.intervalMinutes = Number(root.querySelector('[data-erp-field="syncInterval"]')?.value || 15);
          payload.confirmBehavior = root.querySelector('[data-erp-field="confirmBehavior"]')?.value || 'perguntar';
        }
        await write(() => api().erpInvoke('connection:save', payload), connLocked ? 'Token de acesso salvo.' : 'Conexão salva.');
        break;
      }
      case 'erp-toggle-active': {
        toast('A configuração da integração ? fixa no código-fonte.', true);
        break;
      }
      case 'erp-sync': await write(() => api().erpInvoke('sync:now', {}), 'Sincronização concluída.'); break;
      case 'erp-order-filter': erpOrderFilter = id; render(); break;
      case 'erp-orders-refresh': {
        if (busy) break;
        busy = true;
        try {
          await loadErpOrders();
          render();
          toast('Lista de pedidos atualizada.', false);
        } catch (e) {
          toast(e.message || 'Não foi possível carregar os pedidos.', true);
        } finally {
          busy = false;
        }
        break;
      }
      case 'erp-export-orders': await write(() => api().erpInvoke('orders:export', {}), 'Pedidos exportados.'); break;
      case 'erp-backup': await write(() => api().erpInvoke('backup:now', {}), 'Backup criado.'); break;
      case 'erp-resend': {
        const o = (erpData?.queue || []).find((x) => String(x.id) === id);
        if (o) await write(() => api().erpInvoke('order:send', { id: String(id) }), 'Pedido enviado.');
        break;
      }
      case 'erp-task-toggle': erpApiOpen = erpApiOpen === id ? null : id; render(); break;
      case 'erp-task-save': {
        const cfg = readTaskFields(id);
        if (!cfg) { toast('Tarefa não encontrada.', true); break; }
        await write(() => api().erpInvoke('api:task:save', { id, config: cfg }), 'Tarefa salva.'); break;
      }
      case 'erp-task-reset': if (confirm('Restaurar a configuração padrão?')) await write(() => api().erpInvoke('api:task:reset', { id }), 'Configuração restaurada.'); break;
      case 'erp-task-pair-add': case 'erp-task-mapping-add': {
        const host = target.parentElement;
        if (!host) break;
        const kind = target.dataset.kind;
        const taskId = target.closest('.erp-acc')?.dataset.taskId;
        const task = (erpApiTasks?.tasks || []).find((item) => item.id === taskId) || {};
        const options = kind === 'response' ? taskResponseOptions(task) : taskRequestOptions();
        const row = action === 'erp-task-pair-add'
          ? taskPairRowHtml(kind, {}, kind === 'headers' ? 'X-Header' : 'nome')
          : taskMappingRowHtml(kind, {}, options);
        // As linhas são markup em string: insertBefore exigiria um Node e
        // lançaria TypeError, impedindo a inclusão de novos campos/vínculos.
        target.insertAdjacentHTML('beforebegin', row);
        break;
      }
      case 'erp-task-pair-remove': case 'erp-task-mapping-remove': {
        target.closest('.erp-kv')?.remove();
        break;
      }
      case 'erp-task-preview': case 'erp-task-test': {
        const result = await api().erpInvoke('api:task:test', { id, execute: action === 'erp-task-test' });
        const pre = root.querySelector('[data-role="erp-preview"]');
        if (pre) pre.textContent = typeof result === 'string' ? result : JSON.stringify(result, null, 2);
        toast('Teste concluído.', false); break;
      }
      case 'erp-log-filter': erpLogFilter = id; erpLogOpenIndex = null; render(); break;
      case 'erp-log-row': {
        const i = Number(target.dataset.index);
        const wasOpen = erpLogOpenIndex === i;
        erpLogOpenIndex = wasOpen ? null : i;
        if (!wasOpen) erpLogDetailTab = 'request';
        render(); break;
      }
      case 'erp-log-detail-tab': erpLogDetailTab = id; render(); break;
      case 'erp-log-close': erpLogOpenIndex = null; render(); break;
      default: break;
    }
  }
  function readTaskFields(id) {
    const acc = Array.from(root.querySelectorAll('.erp-acc')).find((node) => node.dataset.taskId === id);
    if (!acc) return null;
    const body = acc.querySelector('.erp-acc-body');
    const task = (erpApiTasks?.tasks || []).find((item) => item.id === id) || {};
    const val = (key) => body.querySelector('[data-task-field="' + key + '"]')?.value ?? '';
    const checked = (key) => Boolean(body.querySelector('[data-task-check="' + key + '"]')?.checked);
    const pairs = (kind) => Array.from(body.querySelectorAll('[data-pair="' + kind + '"]')).map((row) => ({
      name: row.querySelector('[data-k="name"]')?.value || '',
      value: row.querySelector('[data-k="value"]')?.value || '',
    }));
    const mappings = (kind) => Array.from(body.querySelectorAll('[data-mapping="' + kind + '"]')).map((row) => ({
      source: row.querySelector('[data-k="source"]')?.value || '',
      appField: row.querySelector('[data-k="appField"]')?.value || '',
      target: row.querySelector('[data-k="target"]')?.value || '',
    }));
    return {
      enabled: checked('enabled'),
      method: val('method'),
      path: val('path'),
      responseType: task.binary ? 'binary' : 'json',
      idempotency: checked('idempotency'),
      updatedAfterParam: val('updatedAfterParam'),
      searchParam: val('searchParam'),
      limitParam: val('limitParam'),
      limit: Number(val('limit') || 0),
      query: pairs('query'),
      headers: pairs('headers'),
      responseListPath: val('responseListPath'),
      mappings: mappings('response'),
      requestMappings: mappings('request'),
    };
  }

  function onInput(event) {
    const el = event.target;
    if (!el.matches) return;
    if (el.matches('[data-color-input]')) { colorDraft[el.dataset.colorInput] = el.value; updateColorWarning(); return; }
    if (el.matches('[data-efield="models"]')) {
      const overlay = el.closest('.editor-overlay');
      const select = overlay?.querySelector('[data-efield="selectedModel"]');
      if (select) {
        const models = [...new Set(el.value.split(/[\n,]+/).map((m) => m.trim()).filter(Boolean))];
        const selected = select.value;
        select.replaceChildren(...[['', 'Não configurado'], ...models.map((m) => [m, m])]
          .map(([value, label]) => h('option', { value, text: label })));
        select.value = models.includes(selected) ? selected : '';
      }
      return;
    }
    if (el.matches('[data-role="erp-order-search"]')) {
      erpOrderQuery = el.value;
      applyOrderFilters();
      return;
    }
    if (el.matches('[data-role="erp-log-search"]')) {
      erpLogQuery = el.value;
      const term = erpLogQuery.trim().toLowerCase();
      root.querySelectorAll('.erp-log-entry').forEach((entry) => {
        const msg = entry.querySelector('.erp-log-msg')?.textContent || '';
        const statusOk = erpLogFilter === 'all' || (erpLogFilter === 'ok' ? !entry.classList.contains('is-error') : entry.classList.contains('is-error'));
        entry.hidden = !(statusOk && (!term || msg.toLowerCase().includes(term)));
      });
    }
  }
  function onChange(event) {
    const el = event.target;
    if (!el.matches) return;
    if (el.matches('[data-erp-field]')) {
      const field = el.dataset.erpField;
      if (!erpData) erpData = {};
      erpData.mode = erpData.mode || {};
      erpData.mode[field] = el.value;
    }
  }

  function installListeners() {
    document.addEventListener('click', (event) => { if (root && root.contains(event.target)) void onClick(event); });
    document.addEventListener('input', (event) => { if (root && root.contains(event.target)) onInput(event); });
    document.addEventListener('change', (event) => { if (root && root.contains(event.target)) onChange(event); });
    const drop = document.addEventListener('dragover', (event) => {
      const zone = event.target.closest?.('[data-role="quick-drop"]');
      if (!zone || !root?.contains(zone)) return;
      event.preventDefault();
      zone.classList.add('is-dragover');
    });
    document.addEventListener('dragleave', (event) => {
      const zone = event.target.closest?.('[data-role="quick-drop"]');
      if (zone) zone.classList.remove('is-dragover');
    });
    document.addEventListener('drop', async (event) => {
      const zone = event.target.closest?.('[data-role="quick-drop"]');
      if (!zone || !root?.contains(zone)) return;
      event.preventDefault();
      zone.classList.remove('is-dragover');
      // O import real usa o seletor nativo do main; arrastar apenas sinaliza ao usuário.
      toast('Use o botão Importar para escolher o arquivo .zip.', false);
    });
    void drop;
  }

  installListeners();
  window.settingsModal = {
    open, close,
    isOpen: () => !!root,
    applyColorTheme: () => { if (state) applyColorTheme(); }
  };
})();
