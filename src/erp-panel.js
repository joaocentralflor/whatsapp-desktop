'use strict';

// Módulo ERP no renderer. Não fala com o WhatsApp Web: apenas com o main via erp:invoke.
// Nenhum texto é enviado automaticamente ao WhatsApp — só copiado para a área de transferência.

(() => {
  const api = window.whatsAppApp;
  if (!api || typeof api.erpInvoke !== 'function') return;

  const money = (value) => new Intl.NumberFormat('pt-BR', {
    style: 'currency', currency: 'BRL',
  }).format(Number(value) || 0);

  // Preço: mínimo começa em 1 e o máximo vazio significa "sem limite".
  const DEFAULT_MIN_PRICE = 1;
  const DEFAULT_PRODUCT_FILTER = 'available';
  const DEFAULT_PRODUCT_STATUS = 'active';
  const DEFAULT_PRODUCT_WITH_IMAGE = 'yes';
  const normalizePrice = (value) => {
    const raw = String(value ?? '').trim();
    if (!raw) return null;
    const number = Number(raw);
    return Number.isFinite(number) && number >= 0 ? number : null;
  };

  const stockInfo = (stock) => {
    const value = Number(stock) || 0;
    if (value === 0) return ['zero', 'Sem estoque'];
    if (value <= 5) return ['low', `Baixo · ${value} un.`];
    return ['ok', `${value} em estoque`];
  };

  const timeAgo = (iso) => {
    if (!iso) return 'ainda não sincronizado';
    const seconds = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000));
    if (seconds < 60) return 'agora';
    if (seconds < 3600) return `há ${Math.floor(seconds / 60)} min`;
    if (seconds < 86400) return `há ${Math.floor(seconds / 3600)} h`;
    return new Date(iso).toLocaleDateString('pt-BR');
  };

  const h = (tag, props, ...children) => {
    const node = document.createElement(tag);
    for (const [key, value] of Object.entries(props || {})) {
      if (value === undefined || value === null || value === false) continue;
      if (key === 'class') node.className = value;
      else if (key === 'text') node.textContent = value;
      else if (key === 'value' && 'value' in node) node.value = value;
      else if (key === 'dataset') Object.assign(node.dataset, value);
      else if (key.startsWith('on') && typeof value === 'function') {
        node.addEventListener(key.slice(2).toLowerCase(), value);
      } else if (value === true) node.setAttribute(key, '');
      else node.setAttribute(key, String(value));
    }
    for (const child of children.flat()) {
      if (child === null || child === undefined || child === false) continue;
      node.append(child.nodeType ? child : document.createTextNode(String(child)));
    }
    return node;
  };

  // --- Auxiliares do detalhe do produto -----------------------------------
  // Nunca deixar "null"/"undefined" vazarem para a tela.
  const textOr = (value) => (value === null || value === undefined ? '' : String(value));

  // Só aceita cards 1:1; cards antigos em outra proporção são regenerados.
  const isSquareCard = (card) => Boolean(
    card?.dataUrl && card.aspect && Math.abs(card.aspect - 1) < 0.02,
  );

  // Status resumido (sem PNG) também libera a ação. Enquanto gera, nada é liberado.
  const isReadyCard = (status) => Boolean(
    status?.generated && !status.generating && status.aspect && Math.abs(status.aspect - 1) < 0.02,
  );

  const icon = (id, className = 'pd-i') => {
    // Text-based icons replacing the SVG sprite
    const icons = {
      'pd-refresh': '⟳',
      'pd-copy': '⎘',
      'pd-check': '✓',
      'pd-send': '➤',
      'pd-cart': '🛒',
      'pd-info': 'ℹ',
      'pd-ph': 'sem imagem',
    };
    const text = icons[id] || '';
    return h('span', { class: className, 'aria-hidden': 'true' }, text);
  };

  // Ícone de filtros (funil) usado no botão da barra de produtos.
  // Precisa do namespace SVG: document.createElement('svg') cria um elemento
  // HTML desconhecido e o path não renderiza.
  const filterIcon = () => {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('class', 'erp-filters-icon');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('fill', 'currentColor');
    svg.setAttribute('aria-hidden', 'true');
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', 'M3 5h18l-7 8v6l-4 2v-8L3 5z');
    svg.append(path);
    return svg;
  };

  // Ícone de avião de papel (enviar/inserir na mensagem).
  const paperPlaneIcon = () => {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('class', 'erp-filters-icon');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('fill', 'currentColor');
    svg.setAttribute('aria-hidden', 'true');
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', 'M2.01 21 23 12 2.01 3 2 10l15 2-15 2z');
    svg.append(path);
    return svg;
  };

  const placeholderSvg = () => h('span', { class: 'pd-ph-svg' }, 'sem imagem');

  function setImageOrPlaceholder(container, dataUrl, alt) {
    if (!container || !dataUrl) return;
    const img = h('img', { src: dataUrl, alt: alt || '' });
    img.addEventListener('error', () => {
      if (container.isConnected) container.replaceChildren(placeholderSvg());
    }, { once: true });
    container.replaceChildren(img);
  }

  // Código de barras decorativo da miniatura, derivado do SKU (igual ao card).
  function barcodeSvg(sku) {
    const code = textOr(sku);
    if (!code) return null;
    let x = 0;
    let rects = '';
    for (const ch of `#${code}#`) {
      for (let k = 0; k < 6; k++) {
        const w = 1 + ((ch.charCodeAt(0) >> k) & 1) + (k % 3 ? 0 : 1);
        if (k % 2 === 0) rects += `<rect x="${x}" width="${w}" height="10"/>`;
        x += w;
      }
    }
    const svg = h('svg', {
      viewBox: `0 0 ${x} 10`, preserveAspectRatio: 'none',
      fill: 'currentColor', 'aria-hidden': 'true',
    });
    svg.innerHTML = rects;
    return svg;
  }

  function actionButton(iconId, label, onClick, variant = '') {
    return h('button', {
      class: `pd-btn ${variant}`.trim(), type: 'button', onclick: onClick,
    }, icon(iconId), h('span', { text: label }));
  }

  // Ações rápidas dos cards da lista de produtos: executam a mesma ação do
  // detalhe sem abrir a sheet. O clique não deve abrir o produto junto.
  function cardQuickAction(iconId, label, task, options = {}) {
    const button = h('button', {
      class: 'erp-button small erp-card-action', type: 'button',
      disabled: Boolean(options.disabled),
      onclick: (event) => {
        event.stopPropagation();
        void runAction(button, { ...options, task });
      },
    }, icon(iconId, 'erp-card-action-i'), h('span', { text: label }));
    // Enter/Espaço com o botão focado também não pode abrir o detalhe.
    button.addEventListener('keydown', (event) => event.stopPropagation());
    return button;
  }

  // Executa uma ação do conteúdo com travamento de cliques e estados visuais.
  async function runAction(button, {
    busyText, busyIcon, spin = false, task, successText, successIcon, holdMs = 0,
    errorMessage = 'Não foi possível concluir a ação.',
  }) {
    if (button.disabled) return;
    button.disabled = true;
    const label = button.querySelector('span');
    const previousText = label.textContent;
    label.textContent = busyText;
    if (spin) button.classList.add('pd-spin');
    try {
      await task();
      if (successText) {
        button.classList.remove('pd-spin');
        label.textContent = successText;
        if (holdMs) await new Promise((resolve) => setTimeout(resolve, holdMs));
      }
    } catch (error) {
      toast(String(error?.message || '').trim() || errorMessage, true);
    } finally {
      button.classList.remove('pd-spin');
      label.textContent = previousText;
      button.disabled = false;
    }
  }

  const state = {
    products: [],
    productImages: {},
    productCards: {},
    pickerProducts: [],
    pickerPage: 0,
    pickerQuery: '',
    pickerTag: '',
    pickerTagCounts: [],
    productFilter: DEFAULT_PRODUCT_FILTER,
    productStatus: DEFAULT_PRODUCT_STATUS,
    productTag: '',
    productTagCounts: [],
    productCategory: '',
    categoryFilterOptions: [],
    productWithImage: DEFAULT_PRODUCT_WITH_IMAGE,
    productWithCard: 'all',
    productMinPrice: DEFAULT_MIN_PRICE,
    productMaxPrice: null,
    productQuery: '',
    // Ordem padrão da aba Produtos: menor valor final primeiro.
    productSort: 'price-asc',
    productPage: 0,
    productPageSize: 50,
    productTotalCount: 0,
    // Sub-abas dentro do painel de produtos: a tela atual e a lista de tags.
    activeProductSection: 'produtos',
    // Filtros iniciais da tela de Tags.
    tagStatus: 'active',
    tagStock: 'available',
    tagImage: 'all',
    tagQuery: '',
    tags: [],
    tagsLoading: false,
    tagDetailTag: '',
    tagDetailActive: false,
    tagDetailSnapshot: null,
    // Filtros e árvore da tela de Categorias (espelham a tela de Tags).
    categoryStatus: 'active',
    categoryStock: 'available',
    categoryImage: 'yes',
    categoryQuery: '',
    categories: [],
    categoryProducts: [],
    categoryNavStack: [],
    categoryDetailActive: false,
    categoryDetailCategory: '',
    categoryDetailSnapshot: null,
    activeSidebarTab: 'chat',
    orders: [],
    orderFilter: 'all',
    dashboard: null,
    currentOrder: null,
    draft: null,
    currentProduct: null,
    currentImageUrl: null,
    contactName: '',
    conversationKey: '',
    saveTimer: null,
    searchTimer: null,
    priceTimer: null,
    pullBusy: false,
    connectionTab: 'con',
    apiTasks: null,
    selectedApiTask: 'products',
  };

  let refs = null;
  let connectionRoot = null; // UI de conexão (montada dentro do modal de configurações)
  let toastTimer;
  let cardStatusTimer = null;
  let attachmentSensorTimer = null;
  let attachmentSensorBusy = false;
  let cardGenerationRunning = false;

  const CONNECTION_TABS = new Set(['con', 'api', 'syn', 'log']);

  // API mínima usada pelo modal de configurações para navegar nas áreas do ERP.
  // Definida fora de mount(): o modal chama setTab() antes de erpSettings.mount(container).
  // A chave desejada fica em state.connectionTab e é aplicada logo que os nós existem.
  window.erpSettings = {
    setTab(key) {
      if (!CONNECTION_TABS.has(key)) return;
      state.connectionTab = key;
      if (!connectionRoot || !refs) return; // aplicada no fim de mount()
      setConnectionTab(key);
    },
    getTab() {
      return state.connectionTab;
    },
    getState() {
      const dashboard = state.dashboard || {};
      const status = dashboard.status || {};
      return {
        tab: state.connectionTab,
        status: status.state || 'off',
        label: status.label || 'ERP desconectado',
        connected: Boolean(dashboard.connection?.connected),
        lastSyncAt: dashboard.lastSyncAt || '',
      };
    },
    mount(container) {
      if (!connectionRoot) return;
      erpLog('settings.mount INICIO', {});
      container.append(connectionRoot);
      void refreshAll().then(() => {
        erpLog('settings.mount refreshAll FIM', {});
        drawConnection();
      });
    },
  };

  function toast(message, isError = false) {
    if (!refs?.toast) return;
    refs.toast.textContent = message;
    refs.toast.classList.toggle('error', Boolean(isError));
    refs.toast.classList.add('on');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => refs.toast.classList.remove('on'), 3200);
  }

  async function invoke(action, payload = {}, options = {}) {
    try {
      return await api.erpInvoke(action, payload);
    } catch (error) {
      if (!options.silent) toast(error?.message || 'Não foi possível concluir a operação.', true);
      throw error;
    }
  }

  function setSyncStatus(status = {}) {
    if (!refs?.syncPill) return;
    const value = status.state || 'off';
    refs.syncPill.dataset.s = value;
    const label = refs.syncPill.querySelector('span:last-child');
    if (label) label.textContent = status.label || 'ERP desconectado';
    refs.syncPill.title = status.label || '';
  }

  async function refreshAll() {
    try {
      const dashboard = await invoke('dashboard:get', {}, { silent: true });
      state.dashboard = dashboard;
      state.contactName = dashboard.conversation?.title || state.contactName;
      state.conversationKey = dashboard.conversation?.key || '';
      setSyncStatus(dashboard.status);
      // Produtos (e suas fotos) só são carregados quando a aba está visível.
      // Na montagem do painel a aba padrão é 'chat'; carregar tudo aqui travava
      // a interface quando há muitos produtos cadastrados.
      const tasks = [loadOrders()];
      if (state.activeSidebarTab === 'produtos') {
        if (state.activeProductSection === 'tags') tasks.push(loadTags());
        else if (state.activeProductSection === 'categorias') tasks.push(loadCategories());
        else tasks.push(loadProducts());
      }
      await Promise.all(tasks);
      if (state.currentOrder && refs.sheetEditor.classList.contains('on')) drawEditor();
    } catch (error) {
      setSyncStatus({ state: 'off', label: 'ERP indisponível' });
    }
  }

  let _productLoadToken = 0;
  async function loadProducts() {
    const token = ++_productLoadToken;
    try {
      const [products, totalCount, tagCounts, categoryTree] = await Promise.all([
        invoke('products:list', {
          search: state.productQuery,
          filter: state.productFilter,
          status: state.productStatus,
          tag: state.productTag,
          category: state.productCategory,
          categoryDirect: state.categoryDetailActive && !!state.productCategory,
          withImage: state.productWithImage,
          withCard: state.productWithCard,
          minPrice: state.productMinPrice,
          maxPrice: state.productMaxPrice,
          sort: state.productSort,
          limit: state.productPageSize,
          offset: state.productPage * state.productPageSize,
        }, { silent: true }),
        invoke('products:count', {
          search: state.productQuery,
          filter: state.productFilter,
          status: state.productStatus,
          tag: state.productTag,
          category: state.productCategory,
          categoryDirect: state.categoryDetailActive && !!state.productCategory,
          withImage: state.productWithImage,
          withCard: state.productWithCard,
          minPrice: state.productMinPrice,
          maxPrice: state.productMaxPrice,
        }, { silent: true }),
        invoke('products:tags', {
          search: state.productQuery,
          filter: state.productFilter,
          status: state.productStatus,
          withImage: state.productWithImage,
          withCard: state.productWithCard,
          minPrice: state.productMinPrice,
          maxPrice: state.productMaxPrice,
        }, { silent: true }),
        invoke('categories:list', {
          search: '',
          filter: state.productFilter,
          status: state.productStatus,
          withImage: state.productWithImage,
          withCard: state.productWithCard,
          minPrice: state.productMinPrice,
          maxPrice: state.productMaxPrice,
        }, { silent: true }),
      ]);
      if (token !== _productLoadToken) return;
      state.products = products;
      state.productTotalCount = totalCount?.count || 0;
      state.productTagCounts = Array.isArray(tagCounts) ? tagCounts : [];
      state.categoryFilterOptions = flattenCategories(categoryTree);
      drawProducts();
      void loadProductImages(state.products, token);
      void loadProductCards(state.products, token);
      if (refs.productUpdated) {
        refs.productUpdated.textContent = `Atualizado ${timeAgo(state.dashboard?.lastSyncAt)}`;
      }
    } catch (error) {
      console.error('[ERP] loadProducts error:', error);
      // O estado "ERP indisponível" já aparece no indicador.
    }
  }

  // A tela de Tags tem filtros próprios (status, estoque e imagem), independentes
  // dos filtros da lista de produtos. Tags vazias não têm cards para inserir.
  async function loadTags() {
    state.tagsLoading = false;
    const loadTagCountsWithTimeout = (payload) => Promise.race([
      invoke('products:tags', payload, { silent: true }),
      new Promise((resolve) => setTimeout(() => resolve(null), 4000)),
    ]);
    try {
      const tags = await loadTagCountsWithTimeout({
        search: '',
        filter: state.tagStock || 'all',
        status: state.tagStatus || 'all',
        withImage: state.tagImage || 'all',
      });
      if (!Array.isArray(tags)) return;

      state.tags = tags
        .filter((item) => item && typeof item.tag === 'string' && item.tag.trim())
        .map((item) => ({
          tag: item.tag.trim(),
          count: Number(item.count) || 0,
          firstProductId: item.firstProductId || '',
        }));
      drawTags();
      void loadProductImages(state.tags.map((tag) => ({ externalId: tag.firstProductId })));
    } catch (error) {
      console.error('[ERP] loadTags error:', error);
    }
  }

  // Achata a árvore para o filtro de categorias e para mostrar o nome da
  // categoria no detalhe do produto, preservando a indentação visual.
  function flattenCategories(nodes, depth = 0, result = []) {
    for (const node of Array.isArray(nodes) ? nodes : []) {
      if (!node?.id) continue;
      result.push({
        id: node.id,
        name: node.name || '',
        count: Number(node.count) || 0,
        depth: Number.isFinite(node.depth) ? node.depth : depth,
        label: `${'— '.repeat(Number.isFinite(node.depth) ? node.depth : depth)}${node.name || ''}`,
      });
      flattenCategories(node.children, depth + 1, result);
    }
    return result;
  }

  function categoryNameFor(id) {
    if (!id) return '';
    const flat = state.categoryFilterOptions.length
      ? state.categoryFilterOptions
      : flattenCategories(state.categories);
    return flat.find((item) => item.id === id)?.name || '';
  }

  function resetCategoryNav() {
    state.categoryNavStack = [];
    state.categoryProducts = [];
    state._categoryProductsKey = '';
  }

  function findCategoryNode(nodes, id) {
    for (const node of Array.isArray(nodes) ? nodes : []) {
      if (node?.id === id) return node;
      const found = findCategoryNode(node.children, id);
      if (found) return found;
    }
    return null;
  }

  function buildCategoryPath(nodes, id, path = []) {
    for (const node of Array.isArray(nodes) ? nodes : []) {
      const next = [...path, { id: node.id, name: node.name || '' }];
      if (node?.id === id) return next;
      const found = buildCategoryPath(node.children, id, next);
      if (found) return found;
    }
    return null;
  }

  function getCurrentCategoryLevel() {
    const stack = Array.isArray(state.categoryNavStack) ? state.categoryNavStack : [];
    if (!stack.length) {
      const roots = (state.categories || []).filter((node) => !node?.parentId);
      return { parent: null, nodes: roots };
    }
    const currentId = stack[stack.length - 1]?.id;
    const current = currentId ? findCategoryNode(state.categories || [], currentId) : null;
    if (!current) {
      resetCategoryNav();
      const roots = (state.categories || []).filter((node) => !node?.parentId);
      return { parent: null, nodes: roots };
    }
    return { parent: current, nodes: Array.isArray(current.children) ? current.children : [] };
  }

  function openCategoryLevel(category) {
    if (!category?.id) return;
    const path = buildCategoryPath(state.categories || [], category.id);
    state.categoryNavStack = Array.isArray(path) && path.length
      ? path
      : [...(Array.isArray(state.categoryNavStack) ? state.categoryNavStack : []), { id: category.id, name: category.name || '' }];
    state.categoryQuery = '';
    state.categoryProducts = [];
    state._categoryProductsKey = '';
    if (refs.categorySearch) refs.categorySearch.value = '';
    void drawCategories();
  }

  function backCategoryLevel() {
    if (!Array.isArray(state.categoryNavStack) || !state.categoryNavStack.length) return;
    state.categoryNavStack.pop();
    state.categoryProducts = [];
    state._categoryProductsKey = '';
    void drawCategories();
  }

  async function loadCategories() {
    try {
      const tree = await invoke('categories:list', {
        search: '',
        filter: state.categoryStock || 'all',
        status: state.categoryStatus || 'all',
        withImage: state.categoryImage || 'all',
      }, { silent: true });
      if (!Array.isArray(tree)) return;
      state.categories = tree;
      await drawCategories();
      const firstIds = [];
      collectCategoryImages(tree, firstIds);
      void loadProductImages(firstIds.map((externalId) => ({ externalId })));
    } catch (error) {
      console.error('[ERP] loadCategories error:', error);
    }
  }

  function collectCategoryImages(nodes, ids) {
    for (const node of Array.isArray(nodes) ? nodes : []) {
      if (node?.firstProductId && !ids.includes(node.firstProductId)) ids.push(node.firstProductId);
      collectCategoryImages(node?.children, ids);
    }
    return ids;
  }

  async function loadOrders() {
    try {
      state.orders = await invoke('orders:list', { filter: 'all' }, { silent: true });
      drawOrders();
      if (refs.orderBadge) {
        const pending = state.orders.filter((order) => (
          order.status === 'rascunho' || order.syncStatus === 'erro'
        )).length;
        refs.orderBadge.textContent = String(pending);
      }
    } catch {
      // Silencioso: a sincronização em segundo plano já registra falhas no histórico.
    }
  }

  function selectTab(tab) {
    if (!refs?.sidebar) return;
    state.activeSidebarTab = tab;
    if (tab !== 'produtos') {
      setFiltersPanel(false);
      setOthersPanel(false);
    }
    for (const panel of refs.sidebar.querySelectorAll('[data-sidebar-panel]')) {
      panel.hidden = panel.dataset.sidebarPanel !== tab;
    }
    for (const button of refs.tabs.querySelectorAll('[data-sidebar-tab]')) {
      const selected = button.dataset.sidebarTab === tab;
      button.setAttribute('aria-selected', String(selected));
      button.tabIndex = selected ? 0 : -1;
    }
    if (tab === 'produtos') {
      state.productPage = 0;
      if (state.activeProductSection === 'tags') void loadTags();
      else if (state.activeProductSection === 'categorias') void loadCategories();
      else void loadProducts();
    }
    if (tab === 'pedidos') void loadOrders();
  }

  // Sub-abas dentro do painel de produtos. Não usam [data-sidebar-panel] para
  // não interferir na troca de abas principais feita pelo renderer.
  function selectProductSection(section, { preserveCategoryNav = false } = {}) {
    if (!['produtos', 'tags', 'categorias'].includes(section)) return;
    setFiltersPanel(false);
    setOthersPanel(false);
    setTagFiltersPanel(false);
    setCategoryFiltersPanel(false);
    if (section === 'tags') {
      state.tagDetailActive = false;
      state.tagDetailTag = '';
      state.categoryDetailActive = false;
      state.categoryDetailCategory = '';
      resetCategoryNav();
      if (refs.tagDetailBack) refs.tagDetailBack.hidden = true;
      if (refs.categoryDetailBack) refs.categoryDetailBack.hidden = true;
    }
    if (section === 'categorias') {
      state.categoryDetailActive = false;
      state.categoryDetailCategory = '';
      state.tagDetailActive = false;
      state.tagDetailTag = '';
      if (!preserveCategoryNav) resetCategoryNav();
      if (refs.categoryDetailBack) refs.categoryDetailBack.hidden = true;
      if (refs.tagDetailBack) refs.tagDetailBack.hidden = true;
    }
    state.activeProductSection = section;
    if (section !== 'produtos') setFiltersPanel(false);
    for (const node of refs.sidebar.querySelectorAll('[data-product-section-panel]')) {
      node.hidden = node.dataset.productSectionPanel !== section;
    }
    for (const button of refs.productSubTabs.querySelectorAll('[data-product-section]')) {
      const active = button.dataset.productSection === section;
      button.classList.toggle('on', active);
      button.setAttribute('aria-selected', String(active));
      button.tabIndex = active ? 0 : -1;
    }
    if (section === 'produtos') void loadProducts();
    else if (section === 'categorias') void loadCategories();
    else void loadTags();
  }

  function openSheet(node) {
    node.classList.add('on');
  }

  function closeSheet(node) {
    node.classList.remove('on');
    if (node === refs?.sheetProduct) {
      clearInterval(attachmentSensorTimer);
      attachmentSensorTimer = null;
    }
  }

  function closeTopSheet() {
    const sheets = [...refs.sidebar.querySelectorAll('.erp-sheet.on')];
    if (sheets.length) closeSheet(sheets[sheets.length - 1]);
  }

  /* --------------------------- Painel de filtros -------------------------- */

  // Conta apenas os filtros das seções do painel: estoque, situação, imagem,
  // card, preço e tag. Busca e ordenação ficam na barra e não entram nessa contagem.
  // O mínimo padrão (1) não conta como filtro ativo.
  function isPriceFilterActive() {
    const min = normalizePrice(state.productMinPrice);
    const max = normalizePrice(state.productMaxPrice);
    return (min !== null && min !== DEFAULT_MIN_PRICE) || max !== null;
  }

  function activeFilterCount() {
    return (state.productFilter !== DEFAULT_PRODUCT_FILTER ? 1 : 0)
      + (state.productStatus !== DEFAULT_PRODUCT_STATUS ? 1 : 0)
      + (state.productWithImage !== DEFAULT_PRODUCT_WITH_IMAGE ? 1 : 0)
      + (state.productWithCard !== 'all' ? 1 : 0)
      + (isPriceFilterActive() ? 1 : 0)
      + (state.productTag ? 1 : 0)
      + (state.productCategory ? 1 : 0);
  }

  function updateFiltersCount() {
    const button = refs?.productFiltersButton;
    if (!button) return;
    const count = activeFilterCount();
    const badge = refs.productFiltersCount;
    if (badge) {
      badge.textContent = String(count);
      badge.hidden = count === 0;
    }
    button.setAttribute('aria-label', count
      ? `Filtros (${count} ativo${count > 1 ? 's' : ''})`
      : 'Filtros');
  }

  function setFiltersPanel(open) {
    const panel = refs?.productFiltersPanel;
    if (!panel) return;
    panel.classList.toggle('on', open);
    refs.productFiltersButton?.setAttribute('aria-expanded', String(open));
    if (open) {
      setTagFiltersPanel(false);
      setCategoryFiltersPanel(false);
      setOthersPanel(false);
    }
  }

  function toggleFiltersPanel() {
    setFiltersPanel(!refs?.productFiltersPanel?.classList.contains('on'));
  }

  function clearProductFilters() {
    state.productFilter = DEFAULT_PRODUCT_FILTER;
    state.productStatus = DEFAULT_PRODUCT_STATUS;
    state.productWithImage = DEFAULT_PRODUCT_WITH_IMAGE;
    state.productWithCard = 'all';
    state.productMinPrice = DEFAULT_MIN_PRICE;
    state.productMaxPrice = null;
    state.productTag = '';
    state.productCategory = '';
    state.productPage = 0;
    if (refs.productMinPriceInput) refs.productMinPriceInput.value = String(DEFAULT_MIN_PRICE);
    if (refs.productMaxPriceInput) refs.productMaxPriceInput.value = '';
    updateFiltersCount();
    void loadProducts();
  }

  /* --------------------------- Painel "Outros" ----------------------------- */

  function setOthersPanel(open) {
    const panel = refs?.productOthersPanel;
    if (!panel) return;
    panel.classList.toggle('on', open);
    refs.productOthersButton?.setAttribute('aria-expanded', String(open));
    if (open) setFiltersPanel(false);
  }

  function toggleOthersPanel() {
    setOthersPanel(!refs?.productOthersPanel?.classList.contains('on'));
  }

  /* ---------------------- Painel de filtros (Tags) ------------------------ */

  function activeTagFilterCount() {
    return (state.tagStatus !== 'active' ? 1 : 0)
      + (state.tagStock !== 'available' ? 1 : 0)
      + ((state.tagImage || 'all') !== 'all' ? 1 : 0);
  }

  function updateTagFiltersCount() {
    const button = refs?.tagFiltersButton;
    if (!button) return;
    const count = activeTagFilterCount();
    const badge = refs.tagFiltersCount;
    if (badge) {
      badge.textContent = String(count);
      badge.hidden = count === 0;
    }
    button.setAttribute('aria-label', count
      ? `Filtros de tags (${count} ativo${count > 1 ? 's' : ''})`
      : 'Filtros de tags');
  }

  function setTagFiltersPanel(open) {
    const panel = refs?.tagFiltersPanel;
    if (!panel) return;
    panel.classList.toggle('on', open);
    refs.tagFiltersButton?.setAttribute('aria-expanded', String(open));
    if (open) setCategoryFiltersPanel(false);
  }

  function toggleTagFiltersPanel() {
    setTagFiltersPanel(!refs?.tagFiltersPanel?.classList.contains('on'));
  }

  function clearTagFilters() {
    state.tagStatus = 'active';
    state.tagStock = 'available';
    state.tagImage = 'all';
    renderTagFilterChips();
    updateTagFiltersCount();
    void loadTags();
  }

  function renderTagFilterChips() {
    const statusFilters = [
      ['active', 'Ativos'], ['inactive', 'Inativos'], ['all', 'Todos'],
    ];
    const stockFilters = [
      ['available', 'Com estoque'], ['low', 'Estoque baixo'], ['zero', 'Sem estoque'], ['all', 'Todos'],
    ];
    const imageFilters = [
      ['all', 'Todos'], ['yes', 'Com imagem'], ['no', 'Sem imagem'],
    ];
    refs.tagFiltersStatus?.replaceChildren(
      ...statusFilters.map(([key, label]) => h('button', {
        class: `erp-chip${state.tagStatus === key ? ' on' : ''}`,
        type: 'button',
        onclick: () => {
          state.tagStatus = key;
          renderTagFilterChips();
          updateTagFiltersCount();
          void loadTags();
        },
      }, label)),
    );
    refs.tagFiltersStock?.replaceChildren(
      ...stockFilters.map(([key, label]) => h('button', {
        class: `erp-chip${state.tagStock === key ? ' on' : ''}`,
        type: 'button',
        onclick: () => {
          state.tagStock = key;
          renderTagFilterChips();
          updateTagFiltersCount();
          void loadTags();
        },
      }, label)),
    );
    refs.tagFiltersImage?.replaceChildren(
      ...imageFilters.map(([key, label]) => h('button', {
        class: `erp-chip${(state.tagImage || 'all') === key ? ' on' : ''}`,
        type: 'button',
        title: key === 'yes' ? 'Tags que têm produto com foto'
          : key === 'no' ? 'Tags que têm produto sem foto' : 'Todas as tags',
        onclick: () => {
          state.tagImage = key;
          renderTagFilterChips();
          updateTagFiltersCount();
          void loadTags();
        },
      }, label)),
    );
  }

  /* ------------------- Painel de filtros (Categorias) --------------------- */

  function activeCategoryFilterCount() {
    return (state.categoryStatus !== 'active' ? 1 : 0)
      + (state.categoryStock !== 'available' ? 1 : 0)
      + ((state.categoryImage || 'all') !== 'all' ? 1 : 0);
  }

  function updateCategoryFiltersCount() {
    const button = refs?.categoryFiltersButton;
    if (!button) return;
    const count = activeCategoryFilterCount();
    const badge = refs.categoryFiltersCount;
    if (badge) {
      badge.textContent = String(count);
      badge.hidden = count === 0;
    }
    button.setAttribute('aria-label', count
      ? `Filtros de categorias (${count} ativo${count > 1 ? 's' : ''})`
      : 'Filtros de categorias');
  }

  function setCategoryFiltersPanel(open) {
    const panel = refs?.categoryFiltersPanel;
    if (!panel) return;
    panel.classList.toggle('on', open);
    refs.categoryFiltersButton?.setAttribute('aria-expanded', String(open));
    if (open) setTagFiltersPanel(false);
  }

  function toggleCategoryFiltersPanel() {
    setCategoryFiltersPanel(!refs?.categoryFiltersPanel?.classList.contains('on'));
  }

  function clearCategoryFilters() {
    state.categoryStatus = 'active';
    state.categoryStock = 'available';
    state.categoryImage = 'yes';
    renderCategoryFilterChips();
    updateCategoryFiltersCount();
    void loadCategories();
  }

  function renderCategoryFilterChips() {
    const statusFilters = [
      ['active', 'Ativos'], ['inactive', 'Inativos'], ['all', 'Todos'],
    ];
    const stockFilters = [
      ['available', 'Com estoque'], ['low', 'Estoque baixo'], ['zero', 'Sem estoque'], ['all', 'Todos'],
    ];
    const imageFilters = [
      ['all', 'Todos'], ['yes', 'Com imagem'], ['no', 'Sem imagem'],
    ];
    refs.categoryFiltersStatus?.replaceChildren(
      ...statusFilters.map(([key, label]) => h('button', {
        class: `erp-chip${state.categoryStatus === key ? ' on' : ''}`,
        type: 'button',
        onclick: () => {
          state.categoryStatus = key;
          renderCategoryFilterChips();
          updateCategoryFiltersCount();
          void loadCategories();
        },
      }, label)),
    );
    refs.categoryFiltersStock?.replaceChildren(
      ...stockFilters.map(([key, label]) => h('button', {
        class: `erp-chip${state.categoryStock === key ? ' on' : ''}`,
        type: 'button',
        onclick: () => {
          state.categoryStock = key;
          renderCategoryFilterChips();
          updateCategoryFiltersCount();
          void loadCategories();
        },
      }, label)),
    );
    refs.categoryFiltersImage?.replaceChildren(
      ...imageFilters.map(([key, label]) => h('button', {
        class: `erp-chip${(state.categoryImage || 'all') === key ? ' on' : ''}`,
        type: 'button',
        title: key === 'yes' ? 'Categorias que têm produto com foto'
          : key === 'no' ? 'Categorias que têm produto sem foto' : 'Todas as categorias',
        onclick: () => {
          state.categoryImage = key;
          renderCategoryFilterChips();
          updateCategoryFiltersCount();
          void loadCategories();
        },
      }, label)),
    );
  }

  // Cria um select pesquisável (combobox) para seleção de tags
  function createSearchableSelect({ options, value, placeholder, onChange, getLabel, getValue }) {
    const wrapper = document.createElement('div');
    wrapper.className = 'erp-searchable-select';
    
    const selectedOption = options.find((opt) => getValue(opt) === value);
    const selectedLabel = selectedOption ? getLabel(selectedOption) : placeholder;
    
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'erp-searchable-select-button';
    button.setAttribute('aria-haspopup', 'listbox');
    button.setAttribute('aria-expanded', 'false');
    button.textContent = selectedLabel;
    
    const dropdown = document.createElement('div');
    dropdown.className = 'erp-searchable-select-dropdown';
    dropdown.hidden = true;
    dropdown.setAttribute('role', 'listbox');
    
    const searchInput = document.createElement('input');
    searchInput.type = 'search';
    searchInput.className = 'erp-searchable-select-search';
    searchInput.placeholder = 'Buscar tags...';
    searchInput.setAttribute('aria-label', 'Buscar tags');
    dropdown.appendChild(searchInput);
    
    const optionsContainer = document.createElement('div');
    optionsContainer.className = 'erp-searchable-select-options';
    dropdown.appendChild(optionsContainer);
    
    let highlightedIndex = -1;
    let filteredOptions = options;
    
    function renderOptions() {
      optionsContainer.innerHTML = '';
      filteredOptions.forEach((opt, index) => {
        const optValue = getValue(opt);
        const isSelected = optValue === value;
        const optionEl = document.createElement('div');
        optionEl.className = `erp-searchable-select-option${isSelected ? ' selected' : ''}`;
        optionEl.setAttribute('role', 'option');
        optionEl.setAttribute('aria-selected', String(isSelected));
        optionEl.textContent = getLabel(opt);
        optionEl.dataset.value = optValue;
        optionEl.addEventListener('mousedown', (e) => {
          e.preventDefault();
          selectOption(optValue);
        });
        optionsContainer.appendChild(optionEl);
      });
      highlightedIndex = -1;
    }
    
    function filterOptions(query) {
      const q = query.toLowerCase().trim();
      filteredOptions = q === '' 
        ? options 
        : options.filter((opt) => getLabel(opt).toLowerCase().includes(q));
      renderOptions();
    }
    
    function selectOption(optValue) {
      value = optValue;
      onChange(optValue);
      const selected = options.find((opt) => getValue(opt) === optValue);
      button.textContent = selected ? getLabel(selected) : placeholder;
      closeDropdown();
    }
    
    function openDropdown() {
      dropdown.hidden = false;
      button.setAttribute('aria-expanded', 'true');
      searchInput.focus();
      filterOptions('');
    }
    
    function closeDropdown() {
      dropdown.hidden = true;
      button.setAttribute('aria-expanded', 'false');
      searchInput.value = '';
    }
    
    function handleKeydown(e) {
      const options_els = optionsContainer.querySelectorAll('.erp-searchable-select-option');
      if (e.key === 'Escape') {
        closeDropdown();
        button.focus();
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        highlightedIndex = Math.min(highlightedIndex + 1, options_els.length - 1);
        updateHighlight(options_els);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        highlightedIndex = Math.max(highlightedIndex - 1, -1);
        updateHighlight(options_els);
      } else if (e.key === 'Enter' && highlightedIndex >= 0) {
        e.preventDefault();
        const optValue = options_els[highlightedIndex].dataset.value;
        selectOption(optValue);
      } else if (e.key === 'Tab') {
        closeDropdown();
      }
    }
    
    function updateHighlight(options_els) {
      options_els.forEach((el, i) => {
        el.classList.toggle('highlighted', i === highlightedIndex);
        if (i === highlightedIndex) el.scrollIntoView({ block: 'nearest' });
      });
    }
    
    button.addEventListener('click', (e) => {
      e.stopPropagation();
      if (dropdown.hidden) openDropdown();
      else closeDropdown();
    });
    
    searchInput.addEventListener('input', (e) => {
      filterOptions(e.target.value);
    });
    
    searchInput.addEventListener('keydown', handleKeydown);
    button.addEventListener('keydown', handleKeydown);
    
    // Close when focus leaves the wrapper
    wrapper.addEventListener('focusout', (e) => {
      // Use setTimeout to allow focus to move to dropdown elements
      setTimeout(() => {
        if (!wrapper.contains(document.activeElement)) {
          closeDropdown();
        }
      }, 0);
    });
    
    wrapper.appendChild(button);
    wrapper.appendChild(dropdown);
    
    // Initial render
    renderOptions();
    
    return wrapper;
  }

  // Fechar o editor também descarrega o salvamento automático pendente.
  async function closeEditor() {
    await flushSave();
    closeSheet(refs.sheetEditor);
    await loadOrdersLocal();
  }

  function resetForConversationChange() {
    clearTimeout(state.saveTimer);
    state.saveTimer = null;
    state.currentOrder = null;
    state.draft = null;
    clearTimeout(cardStatusTimer);
    cardStatusTimer = null;
    for (const sheet of [refs.sheetEditor, refs.sheetPicker, refs.sheetCustomer]) closeSheet(sheet);
  }

  /* ------------------------------- Produtos ------------------------------- */

  // Foto do produto em qualquer listagem (cadastro, seletor ou itens do pedido).
  // Placeholder neutro enquanto a imagem não chega — ou quando o produto não tem foto.
  function photoFor(productId, name, className = 'erp-photo') {
    const photo = h('div', {
      class: className,
      dataset: { productId: textOr(productId) },
    }, placeholderSvg());
    const dataUrl = productId ? state.productImages[productId] : null;
    if (dataUrl) setImageOrPlaceholder(photo, dataUrl, textOr(name));
    return photo;
  }

  // Foto do produto na lista da aba Produtos (quadrada, altura total do card)
  function productPhoto(product) {
    return photoFor(product.externalId, product.name, 'erp-photo erp-photo-square');
  }

  // Busca as fotos em lote e atualiza os cards já desenhados
  // (lista de produtos, seletor e itens do pedido).
  async function loadProductImages(products = [], token = null) {
    const ids = (products || [])
      .map((product) => product.externalId || product.productId)
      .filter((id) => id && !Object.prototype.hasOwnProperty.call(state.productImages, id));
    if (!ids.length) return;
    let images;
    try {
      images = await invoke('products:images', { ids }, { silent: true });
    } catch {
      // Sem fotos disponíveis, os placeholders já estão no lugar.
      return;
    }
    // Marca também os ids sem foto para não repetir a busca a cada render do editor.
    for (const id of ids) if (!images?.[id]) state.productImages[id] = null;
    Object.assign(state.productImages, images || {});
    applyProductImages();
  }

  function applyProductImages() {
    for (const photo of document.querySelectorAll('.erp-photo[data-product-id]')) {
      const dataUrl = state.productImages[photo.dataset.productId];
      if (!dataUrl || photo.querySelector('img')) continue;
      setImageOrPlaceholder(photo, dataUrl, '');
    }
  }

  // Status do card na lista: sem o PNG (pesado), só o que decide o botão.
  function cardStatusFor(product) {
    const id = product?.externalId || product?.productId;
    return id ? state.productCards[id] : null;
  }

  async function loadProductCards(products = [], opts = {}) {
    const { force = false, token = null } = opts && typeof opts === 'object' ? opts : {};
    const ids = (products || [])
      .map((product) => product.externalId || product.productId)
      .filter((id) => id && (force
        ? Boolean(state.productCards[id]?.generating)
        : !Object.prototype.hasOwnProperty.call(state.productCards, id)))
      .slice(0, 200);
    if (!ids.length) return;
    let cards;
    try {
      cards = await invoke('products:cards', { ids }, { silent: true });
    } catch {
      // Sem status disponível, o botão permanece como "Gerar e enviar".
      return;
    }
    Object.assign(state.productCards, cards || {});
    applyProductCardActions();
    syncDetailCardAction(state.currentProduct);
    if (Object.values(state.productCards).some((status) => status?.generating)) {
      scheduleCardStatusRefresh();
    }
  }

  function formatRemaining(seconds) {
    if (!Number.isFinite(seconds) || seconds < 1) return 'menos de 1 segundo';
    const rounded = Math.max(1, Math.round(seconds));
    if (rounded < 60) return `${rounded} segundo${rounded === 1 ? '' : 's'}`;
    const minutes = Math.floor(rounded / 60);
    const rest = rounded % 60;
    if (!rest) return `${minutes} minuto${minutes === 1 ? '' : 's'}`;
    return `${minutes}m ${rest}s`;
  }

  async function fetchProductsForCardGeneration(mode = 'all') {
    const products = [];
    const seen = new Set();
    const onlyWithImage = mode === 'with-image';
    const onlyMissingCard = mode === 'missing';
    for (let offset = 0; ; offset += 200) {
      const page = await invoke('products:list', {
        search: '',
        filter: 'all',
        status: 'all',
        tag: '',
        withImage: onlyWithImage ? 'yes' : 'all',
        withCard: onlyMissingCard ? 'no' : 'all',
        minPrice: null,
        maxPrice: null,
        sort: 'name-asc',
        limit: 200,
        offset,
      }, { silent: true });
      if (!Array.isArray(page) || !page.length) break;
      for (const product of page) {
        const id = product?.externalId || product?.productId;
        if (id && (!onlyWithImage || product?.imageCached) && !seen.has(id)) {
          seen.add(id);
          products.push(product);
        }
      }
      if (page.length < 200) break;
    }
    return products;
  }

  function openCardGenerationModal() {
    if (!refs?.cardGenerationModal) return;
    const modal = refs.cardGenerationModal;
    const title = modal.querySelector('.erp-card-generation-title');
    const body = modal.querySelector('.erp-card-generation-body');
    const foot = modal.querySelector('.erp-card-generation-foot');
    if (!title || !body || !foot) return;

    title.textContent = 'Gerar cards';
    const scopeSelect = h('select', {
      class: 'erp-input',
      'aria-label': 'Escopo da geração de cards',
      onchange: () => { void refreshProducts(); },
    },
    h('option', { value: 'missing', text: 'Apenas itens sem card' }),
    h('option', { value: 'with-image', text: 'Apenas produtos com imagem' }),
    h('option', { value: 'all', text: 'Todos os produtos' }));
    const countLabel = h('p', { text: 'Consultando produtos...' });
    const hint = h('p', {
      class: 'erp-muted erp-small',
      text: 'A geração acontece em fila para evitar sobrecarga.',
    });
    body.replaceChildren(
      h('label', { class: 'erp-card-generation-option' },
        h('span', { text: 'Gerar cards para:' }),
        scopeSelect,
      ),
      countLabel,
      hint,
    );
    modal.hidden = false;

    let requestId = 0;
    let selectedProducts = [];
    const confirmButton = h('button', {
      class: 'erp-button primary erp-grow',
      type: 'button',
      text: 'Gerar cards',
      disabled: true,
      onclick: () => void runCardGenerationQueue(modal, selectedProducts),
    });
    foot.replaceChildren(
      h('button', {
        class: 'erp-button erp-grow', type: 'button', text: 'Cancelar',
        onclick: () => { modal.hidden = true; },
      }),
      confirmButton,
    );

    async function refreshProducts() {
      const currentRequest = ++requestId;
      confirmButton.disabled = true;
      countLabel.textContent = 'Consultando produtos...';
      try {
        const mode = scopeSelect.value;
        const products = await fetchProductsForCardGeneration(mode);
        if (modal.hidden || currentRequest !== requestId) return;
        selectedProducts = products;
        const scopeText = mode === 'missing'
          ? 'para itens sem card'
          : mode === 'with-image'
            ? 'para produtos com imagem'
            : 'para todos os produtos';
        countLabel.textContent = products.length
          ? `Serão gerados ${products.length} card${products.length === 1 ? '' : 's'} ${scopeText}. Confirmar?`
          : mode === 'missing'
            ? 'Nenhum produto sem card foi encontrado.'
            : mode === 'with-image'
              ? 'Nenhum produto com imagem baixada foi encontrado.'
              : 'Nenhum produto foi encontrado.';
        confirmButton.disabled = products.length === 0;
        hint.textContent = mode === 'missing'
          ? 'A geração acontece em fila para evitar sobrecarga.'
          : 'Os cards existentes também serão atualizados. A geração acontece em fila para evitar sobrecarga.';
      } catch {
        if (currentRequest !== requestId) return;
        selectedProducts = [];
        countLabel.textContent = 'Não foi possível consultar os produtos.';
      }
    }

    void refreshProducts();
  }

  async function runCardGenerationQueue(modal, products) {
    if (cardGenerationRunning) return;
    cardGenerationRunning = true;
    const title = modal.querySelector('.erp-card-generation-title');
    const body = modal.querySelector('.erp-card-generation-body');
    const foot = modal.querySelector('.erp-card-generation-foot');
    if (title) title.textContent = 'Gerando cards';
    if (foot) foot.replaceChildren();

    const progressLabel = h('div', { class: 'erp-card-generation-progress-label', text: 'Iniciando...' });
    const progressTrack = h('div', { class: 'erp-card-generation-progress-track' });
    const progressBar = h('div', { class: 'erp-card-generation-progress-bar' });
    progressTrack.append(progressBar);
    const remainingLabel = h('div', { class: 'erp-card-generation-remaining', text: 'Tempo restante: calculando...' });
    body.replaceChildren(progressLabel, progressTrack, remainingLabel);

    const startedAt = Date.now();
    const total = products.length;
    let done = 0;
    const updateProgress = (currentDone) => {
      done = Math.max(0, Math.min(total, Number(currentDone) || 0));
      const pct = total > 0 ? (done / total) * 100 : 100;
      progressBar.style.width = `${Math.round(pct)}%`;
      progressLabel.textContent = `Gerando ${done} de ${total} cards`;
      const elapsed = (Date.now() - startedAt) / 1000;
      if (done > 0 && done < total) {
        const avg = elapsed / done;
        remainingLabel.textContent = `Tempo restante estimado: ${formatRemaining(Math.max(0, avg * (total - done)))}`;
      } else if (done >= total) {
        remainingLabel.textContent = 'Finalizando...';
      } else {
        remainingLabel.textContent = 'Tempo restante: calculando...';
      }
    };
    updateProgress(0);

    let unsubscribeProgress = () => {};
    if (typeof api.onErpCardsProgress === 'function') {
      unsubscribeProgress = api.onErpCardsProgress((progress) => {
        if (!progress || typeof progress !== 'object') return;
        updateProgress(progress.done);
      });
    }

    let result;
    try {
      result = await invoke('products:cards:generate', {
        ids: products.map((product) => product.externalId || product.productId),
      });
    } catch {
      result = { total, success: 0, failures: total };
    } finally {
      try { unsubscribeProgress(); } catch {}
    }
    const successCount = Number(result?.success) || 0;
    const failureCount = Number(result?.failures) || 0;
    progressBar.style.width = '100%';

    cardGenerationRunning = false;
    const elapsed = (Date.now() - startedAt) / 1000;
    if (title) title.textContent = 'Geração concluída';
    progressLabel.textContent = `${successCount} de ${total} cards gerados`;
    remainingLabel.textContent = `Concluído em ${formatRemaining(elapsed)}`;
    body.replaceChildren(
      progressLabel,
      progressTrack,
      remainingLabel,
      h('p', {
        class: 'erp-muted erp-small',
        text: failureCount
          ? `${failureCount} card${failureCount === 1 ? '' : 's'} não puderam ser gerados.`
          : 'Todos os cards foram gerados com sucesso.',
      }),
    );
    if (foot) foot.replaceChildren(h('button', {
      class: 'erp-button primary erp-grow', type: 'button', text: 'Fechar',
      onclick: () => { modal.hidden = true; },
    }));

    await loadProductCards(products, { force: true });
    void loadProducts();
  }

  function scheduleCardStatusRefresh() {
    if (cardStatusTimer) return;
    cardStatusTimer = setTimeout(() => {
      cardStatusTimer = null;
      void loadProductCards(state.products, { force: true });
    }, 1200);
  }

  // Atualiza só os botões dos cards já desenhados, sem redesenhar a lista.
  function applyProductCardActions() {
    for (const card of document.querySelectorAll('.erp-card[data-product-id]')) {
      const actions = card.querySelector('.erp-card-actions');
      if (!actions) continue;
      const product = state.products.find((item) => (
        (item.externalId || item.productId) === card.dataset.productId
      ));
      if (product) actions.replaceChildren(...productQuickActions(product));
    }
    sizeCardPhotos(refs.productList);
  }

  // Enquanto não existe um card quadrado pronto, a ação é gerar o card.
  function productQuickActions(product) {
    const status = cardStatusFor(product);
    const insertAction = isReadyCard(status)
      ? cardQuickAction('pd-send', 'Inserir na mensagem', () => insertCardInMessage(product), {
        busyText: 'Inserindo…', busyIcon: 'pd-refresh', spin: true,
        errorMessage: 'Não foi possível inserir o card na mensagem.',
      })
      : status?.generating
        ? cardQuickAction('pd-refresh', 'Gerando card…', () => {}, { disabled: true })
        : cardQuickAction('pd-refresh', 'Gerar e enviar', () => generateAndInsertProductCard(product), {
          busyText: 'Gerando e anexando…', busyIcon: 'pd-refresh', spin: true,
          errorMessage: 'Não foi possível gerar e anexar o card.',
        });
    return [
      insertAction,
      cardQuickAction('pd-cart', 'Inserir do pedido', () => addProductToOrder(product), {
        busyText: 'Adicionando…', busyIcon: 'pd-refresh', spin: true,
        errorMessage: 'Não foi possível adicionar o produto ao pedido.',
      }),
    ];
  }

  function productCard(product, onClick, withQuickActions = false) {
    const [kind, label] = stockInfo(product.stock);
    // Abre o detalhe. Nos cards com ações rápidas, só a área de dados é
    // clicável — os botões ficam de fora para não virar botões aninhados.
    const openProps = {
      role: 'button',
      tabindex: '0',
      onclick: () => onClick(product),
      onkeydown: (event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          onClick(product);
        }
      },
    };
    const info = h('div', {
      class: 'erp-row',
      ...(withQuickActions ? openProps : {}),
    },
      productPhoto(product),
      h('div', { class: 'erp-grow' },
        h('h4', { class: 'erp-name', text: product.name }),
        h('div', { class: 'erp-muted erp-small', text: `SKU ${product.sku}` }),
        h('div', { class: 'erp-between erp-mt-5' },
          h('span', { class: 'erp-price', text: money(product.price) }),
          h('span', { class: `erp-stock ${kind}`, text: label }),
        ),
      ),
    );
    const quickActions = withQuickActions
      ? h('div', { class: 'erp-card-actions' }, ...productQuickActions(product))
      : null;
    return h('div', {
      class: `erp-card with-photo${withQuickActions ? '' : ' clickable'}`,
      dataset: { productId: textOr(product.externalId || product.productId) },
      ...(withQuickActions ? {} : openProps),
    }, info, quickActions);
  }

  // A foto é quadrada e ocupa toda a altura do card. Como a largura acompanha
  // a altura (aspect-ratio), o espaço reservado ao conteúdo é calculado a
  // partir da altura real medida de cada card (produtos e itens do pedido).
  function sizeCardPhotos(root) {
    if (!root) return;
    if (root.classList?.contains('erp-category-list')) return;
    for (const card of root.querySelectorAll('.erp-card.with-photo')) {
      if (card.closest('.erp-category-list')) continue;
      for (let pass = 0; pass < 4; pass++) {
        // Ler clientHeight força o reflow após escrever a variável na passagem anterior.
        const size = card.clientHeight;
        if (!size || card.dataset.photoSize === String(size)) break;
        card.dataset.photoSize = String(size);
        card.style.setProperty('--erp-photo-size', `${size}px`);
      }
    }
  }

  function drawProducts() {
    if (!refs?.productList) return;
    const filters = [
      ['all', 'Todos'], ['available', 'Com estoque'], ['low', 'Estoque baixo'], ['zero', 'Sem estoque'],
    ];
    const statusFilters = [
      ['active', 'Ativos'], ['inactive', 'Inativos'], ['all', 'Todos'],
    ];
    const imageFilters = [
      ['all', 'Todos'], ['yes', 'Com imagem'], ['no', 'Sem imagem'],
    ];
    const cardFilters = [
      ['all', 'Todos'], ['yes', 'Com card'], ['no', 'Sem card'],
    ];
    refs.filtersStock?.replaceChildren(
      ...filters.map(([key, label]) => h('button', {
        class: `erp-chip${state.productFilter === key ? ' on' : ''}`,
        type: 'button',
        onclick: () => {
          state.productFilter = key;
          state.productPage = 0;
          void loadProducts();
        },
      }, label)),
    );
    refs.filtersStatus?.replaceChildren(
      ...statusFilters.map(([key, label]) => h('button', {
        class: `erp-chip${state.productStatus === key ? ' on' : ''}`,
        type: 'button',
        onclick: () => {
          state.productStatus = key;
          state.productPage = 0;
          void loadProducts();
        },
      }, label)),
    );
    refs.filtersImages?.replaceChildren(
      ...imageFilters.map(([key, label]) => h('button', {
        class: `erp-chip${state.productWithImage === key ? ' on' : ''}`,
        type: 'button',
        title: key === 'yes' ? 'Produtos com foto'
          : key === 'no' ? 'Produtos sem foto' : 'Todos os produtos',
        onclick: () => {
          state.productWithImage = key;
          state.productPage = 0;
          void loadProducts();
        },
      }, label)),
    );
    refs.filtersCards?.replaceChildren(
      ...cardFilters.map(([key, label]) => h('button', {
        class: `erp-chip${state.productWithCard === key ? ' on' : ''}`,
        type: 'button',
        onclick: () => {
          state.productWithCard = key;
          state.productPage = 0;
          updateFiltersCount();
          void loadProducts();
        },
      }, label)),
    );
    // Searchable select for tags
    const tagFilters = [
      { key: '', label: 'Todas' },
      ...state.productTagCounts.map((tc) => ({ key: tc.tag, label: tc.tag, count: tc.count })),
    ];
    console.debug('[ERP] Tag filters for UI:', tagFilters);
    const tagsSelect = createSearchableSelect({
      options: tagFilters,
      value: state.productTag,
      placeholder: 'Todas as tags',
      onChange: (value) => {
        state.productTag = value;
        state.productPage = 0;
        void loadProducts();
      },
      getLabel: (opt) => opt.count !== undefined ? `${opt.label} (${opt.count})` : opt.label,
      getValue: (opt) => opt.key,
    });
    refs.filtersTags?.replaceChildren(tagsSelect);
    const categoryFilters = [
      { key: '', label: 'Todas' },
      ...state.categoryFilterOptions.map((item) => ({
        key: item.id, label: item.label, count: item.count,
      })),
    ];
    const categoriesSelect = createSearchableSelect({
      options: categoryFilters,
      value: state.productCategory,
      placeholder: 'Todas as categorias',
      onChange: (value) => {
        state.productCategory = value;
        state.productPage = 0;
        void loadProducts();
      },
      getLabel: (opt) => opt.count !== undefined ? `${opt.label} (${opt.count})` : opt.label,
      getValue: (opt) => opt.key,
    });
    refs.filtersCategories?.replaceChildren(categoriesSelect);
    updateFiltersCount();
    if (!state.products.length) {
      refs.productList.replaceChildren(h('div', { class: 'erp-empty' },
        h('b', { text: 'Nenhum produto encontrado' }),
        'Confira o nome ou o SKU, ou atualize os produtos.',
      ));
      refs.productPagination.replaceChildren(
        h('span', { class: 'erp-page-info' }, '0 itens encontrados'),
      );
      return;
    }
    refs.productList.replaceChildren(...state.products.map((product) => productCard(product, openProduct, true)));
    sizeCardPhotos(refs.productList);
    drawProductPagination();
  }

  function openTagProducts(tag) {
    if (!tag?.tag) return;
    state.tagDetailSnapshot = {
      filter: state.productFilter,
      status: state.productStatus,
      withImage: state.productWithImage,
      withCard: state.productWithCard,
      minPrice: state.productMinPrice,
      maxPrice: state.productMaxPrice,
      query: state.productQuery,
      tag: state.productTag,
      category: state.productCategory,
    };
    state.tagDetailTag = tag.tag;
    state.tagDetailActive = true;
    state.productTag = tag.tag;
    state.productCategory = '';
    state.productFilter = state.tagStock === 'all' ? 'all' : state.tagStock;
    state.productStatus = state.tagStatus;
    state.productWithImage = state.tagImage || 'all';
    state.productWithCard = 'all';
    state.productMinPrice = null;
    state.productMaxPrice = null;
    state.productQuery = '';
    state.productPage = 0;
    if (refs.productSearch) refs.productSearch.value = '';
    if (refs.productMinPriceInput) refs.productMinPriceInput.value = '';
    if (refs.productMaxPriceInput) refs.productMaxPriceInput.value = '';
    updateFiltersCount();
    if (refs.tagDetailBack) {
      refs.tagDetailBack.hidden = false;
      refs.tagDetailBack.textContent = `‹ Voltar para Tags`;
    }
    if (refs.categoryDetailBack) refs.categoryDetailBack.hidden = true;
    selectProductSection('produtos');
  }

  function backToTags() {
    if (state.tagDetailSnapshot) {
      state.productFilter = state.tagDetailSnapshot.filter;
      state.productStatus = state.tagDetailSnapshot.status;
      state.productWithImage = state.tagDetailSnapshot.withImage;
      state.productWithCard = state.tagDetailSnapshot.withCard;
      state.productMinPrice = state.tagDetailSnapshot.minPrice;
      state.productMaxPrice = state.tagDetailSnapshot.maxPrice;
      state.productQuery = state.tagDetailSnapshot.query;
      state.productTag = state.tagDetailSnapshot.tag;
      state.productCategory = state.tagDetailSnapshot.category || '';
    }
    state.tagDetailActive = false;
    state.tagDetailTag = '';
    state.tagDetailSnapshot = null;
    state.productPage = 0;
    if (refs.productSearch) refs.productSearch.value = state.productQuery || '';
    if (refs.productMinPriceInput) refs.productMinPriceInput.value = state.productMinPrice === null ? '' : String(state.productMinPrice);
    if (refs.productMaxPriceInput) refs.productMaxPriceInput.value = state.productMaxPrice === null ? '' : String(state.productMaxPrice);
    updateFiltersCount();
    if (refs.tagDetailBack) refs.tagDetailBack.hidden = true;
    selectProductSection('tags');
  }

  function openCategoryProducts(category) {
    if (!category?.id) return;
    state.categoryDetailSnapshot = {
      filter: state.productFilter,
      status: state.productStatus,
      withImage: state.productWithImage,
      withCard: state.productWithCard,
      minPrice: state.productMinPrice,
      maxPrice: state.productMaxPrice,
      query: state.productQuery,
      tag: state.productTag,
      category: state.productCategory,
    };
    state.categoryDetailCategory = category.id;
    state.categoryDetailActive = true;
    state.productCategory = category.id;
    state.productTag = '';
    state.productFilter = state.categoryStock === 'all' ? 'all' : state.categoryStock;
    state.productStatus = state.categoryStatus;
    state.productWithImage = state.categoryImage || 'all';
    state.productWithCard = 'all';
    state.productMinPrice = null;
    state.productMaxPrice = null;
    state.productQuery = '';
    state.productPage = 0;
    if (refs.productSearch) refs.productSearch.value = '';
    if (refs.productMinPriceInput) refs.productMinPriceInput.value = '';
    if (refs.productMaxPriceInput) refs.productMaxPriceInput.value = '';
    updateFiltersCount();
    if (refs.categoryDetailBack) {
      refs.categoryDetailBack.hidden = false;
      refs.categoryDetailBack.textContent = '‹ Voltar para Categorias';
    }
    if (refs.tagDetailBack) refs.tagDetailBack.hidden = true;
    selectProductSection('produtos');
  }

  function backToCategories() {
    if (state.categoryDetailSnapshot) {
      state.productFilter = state.categoryDetailSnapshot.filter;
      state.productStatus = state.categoryDetailSnapshot.status;
      state.productWithImage = state.categoryDetailSnapshot.withImage;
      state.productWithCard = state.categoryDetailSnapshot.withCard;
      state.productMinPrice = state.categoryDetailSnapshot.minPrice;
      state.productMaxPrice = state.categoryDetailSnapshot.maxPrice;
      state.productQuery = state.categoryDetailSnapshot.query;
      state.productTag = state.categoryDetailSnapshot.tag || '';
      state.productCategory = state.categoryDetailSnapshot.category || '';
    }
    state.categoryDetailActive = false;
    state.categoryDetailCategory = '';
    state.categoryDetailSnapshot = null;
    state.productPage = 0;
    if (refs.productSearch) refs.productSearch.value = state.productQuery || '';
    if (refs.productMinPriceInput) refs.productMinPriceInput.value = state.productMinPrice === null ? '' : String(state.productMinPrice);
    if (refs.productMaxPriceInput) refs.productMaxPriceInput.value = state.productMaxPrice === null ? '' : String(state.productMaxPrice);
    updateFiltersCount();
    if (refs.categoryDetailBack) refs.categoryDetailBack.hidden = true;
    selectProductSection('categorias', { preserveCategoryNav: true });
  }

  function categoryMatchesQuery(node, terms) {
    if (!terms.length) return true;
    const label = `${node.name || ''} ${node.description || ''}`.toLocaleLowerCase();
    const selfMatch = terms.every((term) => label.includes(term));
    if (selfMatch) return true;
    return (node.children || []).some((child) => categoryMatchesQuery(child, terms));
  }

  function categorySelfMatches(node, terms) {
    if (!terms.length) return true;
    const label = `${node.name || ''} ${node.description || ''}`.toLocaleLowerCase();
    return terms.every((term) => label.includes(term));
  }

  async function loadCategoryProductsForCurrentLevel(parent) {
    if (!parent?.id) {
      state.categoryProducts = [];
      state._categoryProductsKey = '';
      return;
    }
    const key = `${parent.id}|${state.categoryStock || 'all'}|${state.categoryStatus || 'all'}|${state.categoryImage || 'all'}`;
    if (state._categoryProductsKey === key || state._categoryProductsLoadingKey === key) return;
    state._categoryProductsLoadingKey = key;
    try {
      const products = await invoke('products:list', {
        search: '',
        category: parent.id,
        categoryDirect: true,
        filter: state.categoryStock || 'all',
        status: state.categoryStatus || 'all',
        withImage: state.categoryImage || 'all',
        sort: 'name-asc',
        limit: 500,
        offset: 0,
      }, { silent: true });
      state.categoryProducts = Array.isArray(products) ? products : [];
      state._categoryProductsKey = key;
    } catch {
      state.categoryProducts = [];
      state._categoryProductsKey = '';
    } finally {
      if (state._categoryProductsLoadingKey === key) state._categoryProductsLoadingKey = '';
    }
  }

  async function drawCategories() {
    if (!refs?.categoryList) return;
    const terms = state.categoryQuery.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
    const searching = terms.length > 0;
    const { parent, nodes } = searching
      ? { parent: null, nodes: state.categories || [] }
      : getCurrentCategoryLevel();

    if (refs.categoryNav) {
      const showNav = !searching && !!parent;
      refs.categoryNav.hidden = !showNav;
      if (refs.categoryNavBack) refs.categoryNavBack.hidden = !showNav;
      if (refs.categoryNavTitle) {
        refs.categoryNavTitle.hidden = !showNav;
        const stack = Array.isArray(state.categoryNavStack) ? state.categoryNavStack : [];
        const path = stack.map((item) => item.name || '').filter(Boolean).join(' > ');
        refs.categoryNavTitle.textContent = showNav ? `Categoria: ${path}` : '';
      }
      if (refs.categoryNavProducts) {
        refs.categoryNavProducts.hidden = !showNav;
        refs.categoryNavProducts.textContent = showNav ? 'Ver produtos' : 'Ver produtos';
      }
    }

    const cards = [];
    const renderNode = (node, depth) => {
      if (!node?.id) return;
      const selfMatch = categorySelfMatches(node, terms);
      if (searching) {
        // Na busca, ignora a categoria pai que so aparece por causa de um filho.
        // Mostra apenas categorias que correspondem diretamente ao termo.
        if (!selfMatch) {
          for (const child of node.children || []) renderNode(child, depth + 1);
          return;
        }
      } else {
        if (!categoryMatchesQuery(node, terms)) return;
      }

      const hasChildren = Array.isArray(node.children) && node.children.length > 0;
      const count = Number(node.count) || 0;
      const open = () => {
        if (hasChildren) openCategoryLevel(node);
        else openCategoryProducts(node);
      };
      const insert = h('button', {
        class: 'erp-button primary erp-tag-insert', type: 'button',
        'aria-label': `Inserir na mensagem os cards da categoria ${node.name}`,
        onclick: (event) => {
          event.stopPropagation();
          void runAction(insert, {
            busyText: 'Verificando...', busyIcon: 'pd-refresh', spin: true,
            successText: 'Inserido', successIcon: 'pd-check', holdMs: 1400,
            task: () => insertCategoryCardsInMessage(node, insert),
            errorMessage: 'Nao foi possivel inserir os cards da categoria na mensagem.',
          });
        },
      }, h('span', { text: 'Inserir na mensagem' }));
      insert.addEventListener('click', (event) => event.stopPropagation());
      const viewProducts = h('button', {
        class: 'erp-button erp-tag-insert', type: 'button',
        'aria-label': `Ver produtos da categoria ${node.name}`,
        onclick: (event) => {
          event.stopPropagation();
          openCategoryProducts(node);
        },
      }, h('span', { text: 'Ver produtos' }));
      viewProducts.addEventListener('click', (event) => event.stopPropagation());

      const metaParts = [];
      if (hasChildren) metaParts.push(`${node.children.length} subcategoria${node.children.length === 1 ? '' : 's'}`);
      metaParts.push(`${depth === 0 ? 'Categoria pai' : 'Subcategoria'}`);
      if (node.parentName && !searching) metaParts.push(`pai: ${node.parentName}`);

      const card = h('article', {
        class: 'erp-card with-photo erp-tag-card erp-category-card',
        style: `--erp-category-depth:${searching ? 0 : 0};`,
        role: 'button',
        tabIndex: 0,
        'aria-label': hasChildren ? `Abrir subcategorias de ${node.name}` : `Abrir produtos da categoria ${node.name}`,
        onclick: open,
        onkeydown: (event) => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            open();
          }
        },
      },
        h('div', { class: 'erp-row' },
          photoFor(node.firstProductId, node.name, 'erp-photo erp-photo-square'),
          h('div', { class: 'erp-grow' },
            h('div', { class: 'erp-between' },
              h('div', { class: 'erp-grow' },
                (searching && node.parentName)
                  ? h('div', { class: 'erp-muted erp-small erp-category-parentline', text: node.parentName })
                  : null,
                h('h4', { class: 'erp-name', text: node.name || '(sem nome)' }),
              ),
              h('span', { class: 'erp-tag-count', text: `${count} ${count === 1 ? 'item' : 'itens'}` }),
            ),
            node.description ? h('div', { class: 'erp-muted erp-small', text: node.description }) : null,
            h('div', { class: 'erp-muted erp-small erp-category-meta', text: metaParts.join(' \u00b7 ') }),
          ),
        ),
        h('div', { class: 'erp-card-actions' }, viewProducts, insert),
      );
      cards.push(card);

      if (searching) {
        // Continua percorrendo para encontrar outras subcategorias que tambem correspondam.
        for (const child of node.children || []) renderNode(child, depth + 1);
      }
    };

    if (searching) {
      for (const root of (state.categories || [])) renderNode(root, 0);
    } else {
      for (const node of (nodes || [])) renderNode(node, 0);
    }

    let productCards = [];
    if (parent && !searching) {
      const loadKey = `${parent.id}|${state.categoryStock || 'all'}|${state.categoryStatus || 'all'}|${state.categoryImage || 'all'}`;
      const needsLoad = state._categoryProductsKey !== loadKey;
      if (needsLoad) {
        // Mostra categorias já encontradas enquanto carrega produtos.
        if (cards.length) {
          refs.categoryList.replaceChildren(...cards);
          sizeCardPhotos(refs.categoryList);
        }
        await loadCategoryProductsForCurrentLevel(parent);
        // Se o usuário navegou para outra categoria durante o carregamento, aborta.
        const current = getCurrentCategoryLevel();
        if (!current.parent || current.parent.id !== parent.id) return;
      }
      productCards = (state.categoryProducts || []).map((product) => productCard(product, openProduct, true));
    }

    if (!cards.length && !productCards.length) {
      refs.categoryList.replaceChildren(h('div', { class: 'erp-empty' },
        h('b', { text: searching ? 'Nenhuma categoria corresponde a busca' : (parent ? 'Nenhum item encontrado nesta categoria' : 'Nenhuma categoria encontrada') }),
        searching
          ? 'Tente outro nome.'
          : (parent
            ? 'Esta categoria nao possui subcategorias nem produtos com os filtros atuais.'
            : 'Ajuste os filtros ou configure o GET de categorias em Configuracoes > ERP > API / Tarefas e sincronize os produtos.'),
      ));
      return;
    }

    const nodesToRender = [];
    if (cards.length && productCards.length) {
      nodesToRender.push(h('div', { class: 'erp-muted erp-small erp-category-section-label', text: 'Categorias' }));
    }
    nodesToRender.push(...cards);
    if (productCards.length) {
      if (cards.length) {
        nodesToRender.push(h('div', { class: 'erp-muted erp-small erp-category-section-label', text: 'Produtos' }));
      }
      nodesToRender.push(...productCards);
    }

    refs.categoryList.replaceChildren(...nodesToRender);
    sizeCardPhotos(refs.categoryList);
    void loadProductImages((state.categoryProducts || []).map((product) => ({
      externalId: product.externalId,
      imageUrl: product.imageUrl,
      imageCached: product.imageCached,
    })));
  }

  async function insertCategoryCardsInMessage(category, button) {
    const label = button.querySelector('span');
    const filters = { search: '', category: category.id, categoryDirect: true, filter: state.categoryStock, status: state.categoryStatus, withImage: state.categoryImage || 'all' };
    const count = await invoke('products:count', filters, { silent: true });
    const total = Number(count) || 0;
    const pageSize = 200;
    const ids = [];
    for (let offset = 0; offset < total; offset += pageSize) {
      const products = await invoke('products:list', {
        ...filters, sort: 'price-asc', limit: pageSize, offset,
      }, { silent: true });
      for (const product of products || []) {
        const id = product?.externalId || product?.productId;
        if (id && !ids.includes(id)) ids.push(id);
      }
    }
    if (!ids.length) throw new Error('Não há produtos nesta categoria com os filtros escolhidos.');

    let statuses = {};
    for (let offset = 0; offset < ids.length; offset += 200) {
      const batch = ids.slice(offset, offset + 200);
      Object.assign(statuses, await invoke('products:cards', { ids: batch }, { silent: true }));
    }

    const needsGeneration = ids.filter((id) => !isReadyCard(statuses[id]));
    for (let offset = 0; offset < needsGeneration.length; offset += 500) {
      const batch = needsGeneration.slice(offset, offset + 500);
      label.textContent = `Gerando ${Math.min(offset + batch.length, needsGeneration.length)} de ${needsGeneration.length} em lote`;
      await invoke('products:cards:generate', { ids: batch });
    }

    if (needsGeneration.length) {
      statuses = {};
      for (let offset = 0; offset < ids.length; offset += 200) {
        const batch = ids.slice(offset, offset + 200);
        Object.assign(statuses, await invoke('products:cards', { ids: batch }, { silent: true }));
      }
    }
    Object.assign(state.productCards, statuses);
    applyProductCardActions();
    if (ids.some((id) => !isReadyCard(statuses[id]))) {
      throw new Error('Não foi possível gerar todos os cards quadrados da categoria. Tente novamente.');
    }

    label.textContent = 'Inserindo…';
    await invoke('cards:insert', { ids });
    toast(`${ids.length} card${ids.length === 1 ? '' : 's'} da categoria "${category.name}" inserido${ids.length === 1 ? '' : 's'} na conversa. Revise e envie no WhatsApp.`);
    updateAttachmentSensor(refs?.productDetailBody?.querySelector('.pd-attachment-sensor'));
  }

  // Insere os cards de TODOS os produtos do resultado da pesquisa atual
  // (mesmos filtros/ordem da aba Produtos), gerando os que faltarem.
  async function insertCurrentSearchCardsInMessage(button) {
    if (button?.disabled) return;
    const originalTitle = button?.title || 'Inserir na mensagem';
    const setBusy = (text) => {
      if (!button) return;
      button.disabled = true;
      button.classList.add('pd-spin');
      if (text) button.title = text;
      button.setAttribute('aria-busy', 'true');
    };
    const clearBusy = () => {
      if (!button) return;
      button.disabled = false;
      button.classList.remove('pd-spin');
      button.title = originalTitle;
      button.removeAttribute('aria-busy');
    };
    setBusy('Verificando...');
    try {
      const filters = {
        search: state.productQuery,
        filter: state.productFilter,
        status: state.productStatus,
        tag: state.productTag,
        category: state.productCategory,
        categoryDirect: state.categoryDetailActive && !!state.productCategory,
        withImage: state.productWithImage,
        withCard: state.productWithCard,
        minPrice: state.productMinPrice,
        maxPrice: state.productMaxPrice,
      };
      const countResult = await invoke('products:count', filters, { silent: true });
      const total = Number(countResult?.count ?? countResult) || 0;
      const pageSize = 200;
      const ids = [];
      for (let offset = 0; offset < total; offset += pageSize) {
        const products = await invoke('products:list', {
          ...filters, sort: state.productSort, limit: pageSize, offset,
        }, { silent: true });
        for (const product of products || []) {
          const id = product?.externalId || product?.productId;
          if (id && !ids.includes(id)) ids.push(id);
        }
      }
      if (!ids.length) throw new Error('Não há produtos no resultado da pesquisa atual.');

      let statuses = {};
      for (let offset = 0; offset < ids.length; offset += 200) {
        const batch = ids.slice(offset, offset + 200);
        Object.assign(statuses, await invoke('products:cards', { ids: batch }, { silent: true }));
      }

      const needsGeneration = ids.filter((id) => !isReadyCard(statuses[id]));
      for (let offset = 0; offset < needsGeneration.length; offset += 500) {
        const batch = needsGeneration.slice(offset, offset + 500);
        setBusy(`Gerando ${Math.min(offset + batch.length, needsGeneration.length)} de ${needsGeneration.length}...`);
        await invoke('products:cards:generate', { ids: batch });
      }

      if (needsGeneration.length) {
        statuses = {};
        for (let offset = 0; offset < ids.length; offset += 200) {
          const batch = ids.slice(offset, offset + 200);
          Object.assign(statuses, await invoke('products:cards', { ids: batch }, { silent: true }));
        }
      }
      Object.assign(state.productCards, statuses);
      applyProductCardActions();
      if (ids.some((id) => !isReadyCard(statuses[id]))) {
        throw new Error('Não foi possível gerar todos os cards dos produtos. Tente novamente.');
      }

      setBusy('Inserindo...');
      await invoke('cards:insert', { ids });
      toast(`${ids.length} card${ids.length === 1 ? '' : 's'} inserido${ids.length === 1 ? '' : 's'} na conversa. Revise e envie no WhatsApp.`);
      updateAttachmentSensor(refs?.productDetailBody?.querySelector('.pd-attachment-sensor'));
    } catch (error) {
      toast(String(error?.message || '').trim() || 'Não foi possível inserir os cards na mensagem.', true);
    } finally {
      clearBusy();
    }
  }

  // Cada tag vira um card com a quantidade de itens e a ação de anexar todos os
  // cards desses produtos ao compositor (uma única mensagem com várias imagens).
  function drawTags() {
    if (!refs?.tagList) return;
    const terms = state.tagQuery.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
    const tags = state.tags.filter((tag) => {
      const label = tag.tag.toLocaleLowerCase();
      return terms.every((term) => label.includes(term));
    });
    if (!tags.length) {
      refs.tagList.replaceChildren(h('div', { class: 'erp-empty' },
        h('b', { text: terms.length ? 'Nenhuma tag corresponde à busca' : 'Nenhuma tag encontrada' }),
        terms.length ? 'Tente outro nome.' : 'Ajuste os filtros ou sincronize os produtos.',
      ));
      return;
    }
    refs.tagList.replaceChildren(...tags.map((tag) => {
      const count = Number(tag.count) || 0;
      const insert = h('button', {
        class: 'erp-button primary erp-tag-insert', type: 'button',
        'aria-label': `Inserir na mensagem os cards da tag ${tag.tag}`,
        onclick: (event) => {
          event.stopPropagation();
          void runAction(insert, {
          busyText: 'Verificando…', busyIcon: 'pd-refresh', spin: true,
          successText: 'Inserido', successIcon: 'pd-check', holdMs: 1400,
          task: () => insertTagCardsInMessage(tag, insert),
          errorMessage: 'Não foi possível inserir os cards da tag na mensagem.',
          });
        },
      }, h('span', { text: 'Inserir na mensagem' }));
      insert.addEventListener('click', (event) => event.stopPropagation());
      const card = h('article', {
        class: 'erp-card with-photo erp-tag-card',
        role: 'button',
        tabIndex: 0,
        'aria-label': `Abrir produtos da tag ${tag.tag}`,
        onclick: () => openTagProducts(tag),
        onkeydown: (event) => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            openTagProducts(tag);
          }
        },
      },
        h('div', { class: 'erp-row' },
          photoFor(tag.firstProductId, tag.tag, 'erp-photo erp-photo-square'),
          h('div', { class: 'erp-grow' },
            h('div', { class: 'erp-between' },
              h('h4', { class: 'erp-name', text: tag.tag }),
              h('span', { class: 'erp-tag-count', text: `${count} ${count === 1 ? 'item' : 'itens'}` }),
            ),
          ),
        ),
        h('div', { class: 'erp-card-actions' }, insert),
      );
      return card;
    }));
    sizeCardPhotos(refs.tagList);
  }

  // Busca todos os produtos da tag em ordem de menor valor, com os mesmos
  // filtros usados na contagem, para que a lista e os cards inseridos coincidam.
  async function insertTagCardsInMessage(tag, button) {
    const label = button.querySelector('span');
    const filters = { search: '', tag: tag.tag, filter: state.tagStock, status: state.tagStatus, withImage: state.tagImage || 'all' };
    const count = await invoke('products:count', filters, { silent: true });
    const total = Number(count) || 0;
    const pageSize = 200;
    const ids = [];
    for (let offset = 0; offset < total; offset += pageSize) {
      const products = await invoke('products:list', {
        ...filters, sort: 'price-asc', limit: pageSize, offset,
      }, { silent: true });
      for (const product of products || []) {
        const id = product?.externalId || product?.productId;
        if (id && !ids.includes(id)) ids.push(id);
      }
    }
    if (!ids.length) throw new Error('Não há produtos nesta tag com os filtros escolhidos.');

    let statuses = {};
    for (let offset = 0; offset < ids.length; offset += 200) {
      const batch = ids.slice(offset, offset + 200);
      Object.assign(statuses, await invoke('products:cards', { ids: batch }, { silent: true }));
    }

    const needsGeneration = ids.filter((id) => !isReadyCard(statuses[id]));
    for (let offset = 0; offset < needsGeneration.length; offset += 500) {
      const batch = needsGeneration.slice(offset, offset + 500);
      label.textContent = `Gerando ${Math.min(offset + batch.length, needsGeneration.length)} de ${needsGeneration.length} em lote`;
      await invoke('products:cards:generate', { ids: batch });
    }

    if (needsGeneration.length) {
      statuses = {};
      for (let offset = 0; offset < ids.length; offset += 200) {
        const batch = ids.slice(offset, offset + 200);
        Object.assign(statuses, await invoke('products:cards', { ids: batch }, { silent: true }));
      }
    }
    Object.assign(state.productCards, statuses);
    applyProductCardActions();
    if (ids.some((id) => !isReadyCard(statuses[id]))) {
      throw new Error('Não foi possível gerar todos os cards quadrados da tag. Tente novamente.');
    }

    label.textContent = 'Inserindo…';
    await invoke('cards:insert', { ids });
    toast(`${ids.length} card${ids.length === 1 ? '' : 's'} da tag "${tag.tag}" inserido${ids.length === 1 ? '' : 's'} na conversa. Revise e envie no WhatsApp.`);
    updateAttachmentSensor(refs?.productDetailBody?.querySelector('.pd-attachment-sensor'));
  }

  function drawProductPagination() {
    if (!refs?.productPagination) return;
    const total = state.productTotalCount;
    const totalPages = Math.ceil(total / state.productPageSize);
    const countLabel = `${total} ${total === 1 ? 'item encontrado' : 'itens encontrados'}`;

    if (totalPages <= 1) {
      refs.productPagination.replaceChildren(
        h('span', { class: 'erp-page-info' }, countLabel),
      );
      return;
    }
    const currentPage = state.productPage;
    const pages = [];

    // Previous button
    pages.push(h('button', {
      class: 'erp-page-btn',
      type: 'button',
      disabled: currentPage === 0,
      'aria-label': 'Página anterior',
      onclick: () => {
        if (currentPage > 0) {
          state.productPage = currentPage - 1;
          void loadProducts();
        }
      },
    }, '‹'));

    // Page numbers (show first, last, and around current)
    const showPages = new Set([0, totalPages - 1]);
    for (let i = Math.max(0, currentPage - 1); i <= Math.min(totalPages - 1, currentPage + 1); i++) {
      showPages.add(i);
    }

    let lastPage = -2;
    for (const page of [...showPages].sort((a, b) => a - b)) {
      if (page > lastPage + 1) {
        // Add ellipsis
        pages.push(h('span', { class: 'erp-page-ellipsis' }, '…'));
      }
      pages.push(h('button', {
        class: `erp-page-btn${page === currentPage ? ' on' : ''}`,
        type: 'button',
        'aria-label': `Página ${page + 1}`,
        'aria-current': page === currentPage ? 'page' : undefined,
        onclick: () => {
          state.productPage = page;
          void loadProducts();
        },
      }, String(page + 1)));
      lastPage = page;
    }

    // Next button
    pages.push(h('button', {
      class: 'erp-page-btn',
      type: 'button',
      disabled: currentPage >= totalPages - 1,
      'aria-label': 'Próxima página',
      onclick: () => {
        if (currentPage < totalPages - 1) {
          state.productPage = currentPage + 1;
          void loadProducts();
        }
      },
    }, '›'));

    // Page info
    const start = currentPage * state.productPageSize + 1;
    const end = Math.min((currentPage + 1) * state.productPageSize, total);
    pages.push(h('span', { class: 'erp-page-info' },
      `${start}–${end} de ${countLabel}`
    ));

    refs.productPagination.replaceChildren(...pages);
  }

  // A ação principal do detalhe espelha a da lista: gerar até existir card pronto.
  function runDetailCardAction(product) {
    const button = refs?.productDetailBody?.querySelector('.pd-card-main-action');
    if (!button) return;
    const ready = isReadyCard(cardStatusFor(product));
    void runAction(button, {
      busyText: ready ? 'Inserindo…' : 'Gerando e anexando…',
      busyIcon: 'pd-refresh', spin: true,
      task: ready ? () => insertCardInMessage(product) : () => generateAndInsertProductCard(product),
      errorMessage: ready
        ? 'Não foi possível inserir o card na mensagem.'
        : 'Não foi possível gerar e anexar o card.',
    }).then(() => syncDetailCardAction(product));
  }

  function detailInsertButton(product) {
    const ready = isReadyCard(cardStatusFor(product));
    return actionButton(
      ready ? 'pd-send' : 'pd-refresh',
      ready ? 'Inserir na mensagem' : 'Gerar e enviar',
      () => runDetailCardAction(product),
      'tone pd-card-main-action',
    );
  }

  function updateAttachmentSensor(sensor) {
    if (!sensor?.isConnected) return;
    if (attachmentSensorBusy) return;
    attachmentSensorBusy = true;
    void invoke('media:composer-status', { method: 'auto' }, { silent: true })
      .then((status) => {
        if (!sensor.isConnected) return;
        const methodLabel = 'Detecção automática';
        if (status?.known && Number.isInteger(status.count) && status.count > 0) {
          const parts = [];
          if (status.imageCount > 0) {
            parts.push(`${status.imageCount} ${status.imageCount === 1 ? 'imagem' : 'imagens'}`);
          }
          if (status.videoCount > 0) {
            parts.push(`${status.videoCount} ${status.videoCount === 1 ? 'vídeo' : 'vídeos'}`);
          }
          const suffix = parts.length === 1
            ? (status.videoCount > 0 ? 'anexado' : 'anexada')
            : 'anexados';
          sensor.textContent = `${methodLabel}: ${parts.join(' e ')} ${suffix}`;
          sensor.dataset.state = status.count ? 'known' : 'unknown';
          sensor.title = `Leitura detectada por ${status.source || 'elementos do editor'}.`;
        } else {
          sensor.textContent = status?.attached
            ? `${methodLabel}: área de mídia detectada, mas não foi possível contar imagens/vídeos`
            : `${methodLabel}: nenhuma imagem ou vídeo detectado`;
          sensor.dataset.state = 'unknown';
          sensor.title = status?.reason || 'O WhatsApp não expôs os marcadores de imagem/vídeo.';
        }
      })
      .catch((error) => {
        if (!sensor.isConnected) return;
        sensor.textContent = 'Anexos no WhatsApp: leitura indisponível';
        sensor.dataset.state = 'error';
        sensor.title = error?.message || 'Não foi possível consultar a conversa.';
      })
      .finally(() => {
        attachmentSensorBusy = false;
      });
  }

  function startAttachmentSensor(sensor) {
    clearInterval(attachmentSensorTimer);
    updateAttachmentSensor(sensor);
    attachmentSensorTimer = setInterval(() => updateAttachmentSensor(sensor), 1800);
  }

  function syncDetailCardAction(product) {
    if (!product || state.currentProduct?.externalId !== product.externalId) return;
    const current = refs?.productDetailBody?.querySelector('.pd-card-main-action');
    if (!current || current.disabled) return;
    const ready = isReadyCard(cardStatusFor(product));
    const regen = refs.productDetailBody.querySelector('.pd-card-regen');
    if (regen) regen.hidden = !ready;
    const label = ready ? 'Inserir na mensagem' : 'Gerar e enviar';
    if (current.lastElementChild?.textContent !== label) current.replaceWith(detailInsertButton(product));
  }

  function openProduct(product) {
    state.currentProduct = product;
    state.currentImageUrl = state.productImages[product.externalId] || null;
    refs.productDetailTitle.textContent = textOr(product.name);
    const [kind, label] = stockInfo(product.stock);
    const statusLabel = product.status ? 'Ativo' : 'Inativo';
    const statusKind = product.status ? 'ok' : 'zero';

    const photo = h('div', { class: 'pd-photo' }, placeholderSvg());
    const chip = h('span', { class: `pd-chip ${kind}` },
      h('i'), h('span', { class: 'pd-chip-label', text: label }));
    const statusChip = h('span', { class: `pd-chip ${statusKind}` },
      h('i'), h('span', { class: 'pd-chip-label', text: statusLabel }));
    const whenNode = h('span', { class: 'pd-when', text: timeAgo(product.updatedAt) });

    // Cada ação cuida do próprio travamento e dos textos de estado (ver runAction).
    const refreshBtn = actionButton('pd-refresh', 'Atualizar estoque', () => void runAction(refreshBtn, {
      busyText: 'Atualizando…', busyIcon: 'pd-refresh', spin: true,
      task: () => refreshStock(product, whenNode, chip),
      errorMessage: 'Não foi possível atualizar o estoque no ERP.',
    }), 'small');

    const insertBtn = detailInsertButton(product);

    const copyBtn = actionButton('pd-copy', 'Copiar imagem', () => void runAction(copyBtn, {
      busyText: 'Copiado', busyIcon: 'pd-check',
      successText: 'Copiado', successIcon: 'pd-check', holdMs: 1600,
      task: () => copyCardImage(product),
      errorMessage: 'Não foi possível copiar a imagem do card.',
    }));

    const regenBtn = actionButton('pd-refresh', 'Gerar novamente', () => void runAction(regenBtn, {
      busyText: 'Gerando…', busyIcon: 'pd-refresh', spin: true,
      task: () => generateProductCard(product),
      errorMessage: 'Não foi possível gerar o card.',
    }), 'pd-card-regen');
    regenBtn.hidden = !isReadyCard(cardStatusFor(product));

    const cardThumb = h('div', { class: 'pd-card-thumb', id: 'erp-product-card' });
    const attachmentSensor = h('div', {
      class: 'pd-attachment-sensor',
      role: 'status',
      'aria-live': 'polite',
      text: 'Anexos no WhatsApp: verificando…',
    });
    const updatedRow = h('div', { class: 'pd-kv' },
      h('span', {}, 'Atualizado ', whenNode), refreshBtn);

    refs.productDetailBody.replaceChildren(
      photo,
      product.name ? h('h2', { class: 'pd-title', text: String(product.name) }) : null,
      product.description ? h('p', { class: 'pd-desc', text: String(product.description) }) : null,
      h('div', { class: 'pd-price-row' },
        h('b', { class: 'pd-price', text: money(product.price) }), chip, statusChip),
      product.sku
        ? h('div', { class: 'pd-kv' }, h('span', { text: 'SKU' }), h('span', { text: String(product.sku) }))
        : null,
      product.tag
        ? h('div', { class: 'pd-kv' }, h('span', { text: 'Tag' }), h('span', { text: String(product.tag) }))
        : null,
      product.categoryId
        ? h('div', { class: 'pd-kv' }, h('span', { text: 'Categoria' }), h('span', { text: categoryNameFor(product.categoryId) || String(product.categoryId) }))
        : null,
      updatedRow,
      h('div', { class: 'pd-send' }, cardThumb,
        h('div', { class: 'pd-actions' },
          h('span', { class: 'pd-actions-title', text: 'Card para WhatsApp' }),
          insertBtn, copyBtn, regenBtn,
          attachmentSensor,
        ),
      ),
      h('p', { class: 'pd-note' }, icon('pd-info'),
        'Os dados vêm do ERP. Este aplicativo não altera produtos nem estoques.'),
    );

    openSheet(refs.sheetProduct);
    startAttachmentSensor(attachmentSensor);
    void hydrateProductMedia(product);
  }

  // Carrega a foto uma vez e usa tanto na foto principal quanto na miniatura.
  async function hydrateProductMedia(product) {
    let dataUrl = null;
    try {
      const result = await invoke('product:image', { id: product.externalId }, { silent: true });
      dataUrl = result?.dataUrl || null;
    } catch {
      // Sem foto em cache: o placeholder neutro já está no lugar.
    }
    if (state.currentProduct?.externalId !== product.externalId) return;
    if (dataUrl) {
      state.currentImageUrl = dataUrl;
      state.productImages[product.externalId] = dataUrl;
      applyProductImages();
      const photo = refs.productDetailBody.querySelector('.pd-photo');
      if (photo) setImageOrPlaceholder(photo, dataUrl, textOr(product.name));
    }
    void drawProductCard(product);
  }

  // Guarda o status real do card e faz os botões acompanharem a mudança.
  function rememberCardStatus(product, card) {
    if (!product?.externalId) return;
    state.productCards[product.externalId] = {
      generated: Boolean(card?.dataUrl),
      generating: Boolean(card?.generating),
      aspect: card?.aspect ?? null,
    };
    applyProductCardActions();
    syncDetailCardAction(product);
    if (state.productCards[product.externalId].generating) scheduleCardStatusRefresh();
  }

  async function drawProductCard(product) {
    const box = refs.productDetailBody.querySelector('#erp-product-card');
    if (!box) return;
    let card;
    try {
      card = await invoke('product:card:get', { id: product.externalId }, { silent: true });
    } catch {
      return;
    }
    if (!box.isConnected || state.currentProduct?.externalId !== product.externalId) return;
    rememberCardStatus(product, card);
    if (card.generating) {
      setTimeout(() => void drawProductCard(product), 1200);
      return;
    }
    if (isSquareCard(card)) {
      const img = h('img', {
        class: 'pd-card-real', src: card.dataUrl, alt: `Card de ${textOr(product.name)}`,
      });
      img.addEventListener('error', () => box.replaceChildren(), { once: true });
      box.replaceChildren(img);
      return;
    }
    box.replaceChildren();
    if (card.dataUrl) {
      // Card salvo em outra proporção: gera o quadrado em segundo plano.
      void invoke('product:card:generate', { id: product.externalId }, { silent: true })
        .then(() => drawProductCard(product))
        .catch(() => {});
    }
  }

  async function generateProductCard(product) {
    await invoke('product:card:generate', { id: product.externalId });
    const card = await invoke('product:card:get', { id: product.externalId }, { silent: true });
    if (!isSquareCard(card)) throw new Error('O card gerado não ficou quadrado. Tente novamente.');
    rememberCardStatus(product, card);
    await drawProductCard(product);
    toast('Card quadrado gerado. Copie a imagem e cole no WhatsApp.');
  }

  async function generateAndInsertProductCard(product) {
    await generateProductCard(product);
    await insertCardInMessage(product);
  }

  // Anexa o PNG do card ao compositor do WhatsApp como se fosse um bloco de
  // imagem de mensagem rápida: nada é enviado automaticamente.
  async function insertCardInMessage(product) {
    await invoke('card:insert', { id: product.externalId });
    toast('Card inserido na conversa. Revise e envie no WhatsApp.');
    const sensor = refs?.productDetailBody?.querySelector('.pd-attachment-sensor');
    updateAttachmentSensor(sensor);
  }

  async function copyCardImage(product) {
    // Garante que exista um card antes de copiar (produtos nunca adicionados a pedido).
    let card = null;
    try {
      card = await invoke('product:card:get', { id: product.externalId }, { silent: true });
    } catch {
      // Tentamos gerar abaixo.
    }
    // Um card 4:3 salvo antes da mudança também precisa ser refeito antes de copiar.
    if (!isSquareCard(card)) {
      await invoke('product:card:generate', { id: product.externalId });
      card = await invoke('product:card:get', { id: product.externalId }, { silent: true });
      rememberCardStatus(product, card);
      await drawProductCard(product);
    }
    await invoke('clipboard:write-image', { id: product.externalId });
    toast('Imagem do card copiada. Cole no WhatsApp quando quiser.');
  }

  async function refreshStock(product, whenNode, chip) {
    const updated = await invoke('product:refresh', { id: product.externalId });
    state.products = state.products.map((item) => (item.externalId === updated.externalId ? updated : item));
    state.currentProduct = updated;
    drawProducts();
    if (whenNode?.isConnected) whenNode.textContent = 'agora mesmo';
    if (chip?.isConnected) {
      const [kind, label] = stockInfo(updated.stock);
      chip.className = `pd-chip ${kind}`;
      chip.querySelector('.pd-chip-label').textContent = label;
    }
    toast('Estoque atualizado do ERP.');
  }

  async function copyProductMessage() {
    const product = state.currentProduct;
    if (!product) return;
    const text = `${textOr(product.name)}\nPreço: ${money(product.price)}${product.sku ? `\nCódigo: ${textOr(product.sku)}` : ''}`;
    try {
      await invoke('clipboard:write', { text });
      toast('Mensagem copiada. Cole no WhatsApp quando quiser.');
    } catch {
      // Já exibido.
    }
  }

  async function addProductToOrder(product) {
    try {
      let order = state.orders.find((item) => item.status === 'rascunho');
      if (!order) order = await invoke('order:create');
      const items = [...(order.items || [])];
      const existing = items.find((item) => item.productId === product.externalId);
      if (existing) existing.quantity += 1;
      else {
        items.push({
          productId: product.externalId, sku: product.sku, name: product.name,
          quantity: 1, unitPrice: product.price, discount: 0,
        });
      }
      order = await invoke('order:save', {
        id: order.id, items, notes: order.notes || '', customer: order.customer,
      });
      closeSheet(refs.sheetProduct);
      await openOrder(order);
      await loadOrders();
      toast(`Adicionado ao pedido ${order.id}.`);
    } catch {
      // Já exibido.
    }
  }

  /* -------------------------------- Pedidos -------------------------------- */

  function syncBadge(order) {
    const stateMap = {
      sincronizado: ['synced', 'Sincronizado'], pendente: ['pend', 'Pendente de envio'],
      erro: ['err', 'Erro no envio'], nao_enviado: ['', 'Não enviado'],
    };
    const [kind, label] = stateMap[order.syncStatus] || ['', order.syncStatus];
    return h('span', { class: `erp-badge ${kind}` }, h('i'), label);
  }

  function orderCard(order) {
    return h('div', {
      class: 'erp-card clickable',
      role: 'button',
      tabindex: '0',
      onclick: () => void openOrderById(order.id),
      onkeydown: (event) => {
        if (event.key === 'Enter') void openOrderById(order.id);
      },
    },
      h('div', { class: 'erp-between' },
        h('b', { class: 'erp-grow', text: `#${order.id} · ${order.customer?.name || order.contactName || 'Sem cliente'}` }),
        h('span', { class: 'erp-status', text: order.status }),
      ),
      h('div', { class: 'erp-between erp-mt-6' },
        h('span', { class: 'erp-muted erp-small', text: `${timeAgo(order.updatedAt)} · ${order.items.length} item(ns)` }),
        h('b', { text: money(order.total) }),
      ),
      h('div', { class: 'erp-mt-6' }, syncBadge(order)),
    );
  }

  function drawOrders() {
    if (!refs?.orderList) return;
    const filters = [
      ['all', 'Todos'], ['rascunho', 'Rascunhos'], ['pend', 'Pendentes'], ['erro', 'Com erro'],
    ];
    refs.orderFilters.replaceChildren(...filters.map(([key, label]) => h('button', {
      class: `erp-chip${state.orderFilter === key ? ' on' : ''}`,
      type: 'button',
      onclick: () => {
        state.orderFilter = key;
        void loadOrdersLocal();
      },
    }, label)));
    const filtered = state.orders.filter((order) => {
      if (state.orderFilter === 'rascunho') return order.status === 'rascunho';
      if (state.orderFilter === 'pend') return order.syncStatus === 'pendente';
      if (state.orderFilter === 'erro') return order.syncStatus === 'erro';
      return true;
    });
    if (!filtered.length) {
      refs.orderList.replaceChildren(h('div', { class: 'erp-empty' },
        h('b', { text: 'Nenhum pedido aqui' }),
        'Crie um pedido ou adicione um produto a partir da aba Produtos.',
      ));
      return;
    }
    refs.orderList.replaceChildren(...filtered.map(orderCard));
  }

  async function loadOrdersLocal() {
    try {
      state.orders = await invoke('orders:list', { filter: 'all' }, { silent: true });
      drawOrders();
    } catch {
      // Indicador de status já mostra a falha.
    }
  }

  async function openOrderById(id) {
    try {
      const order = await invoke('order:get', { id });
      await openOrder(order);
    } catch {
      // Já exibido.
    }
  }

  async function openOrder(order) {
    clearTimeout(state.saveTimer);
    state.saveTimer = null;
    state.pullBusy = false;
    state.currentOrder = order;
    state.draft = {
      id: order.id,
      customer: order.customer,
      items: [...(order.items || [])],
      notes: order.notes || '',
      fulfillment: order.fulfillment === 'entrega' ? 'entrega' : 'retirada',
      delivery: { ...(order.delivery || {}) },
      cardMessageEnabled: Boolean(order.cardMessageEnabled),
      cardMessage: order.cardMessage || '',
    };
    openSheet(refs.sheetEditor);
    drawEditor();
  }

  function editable() {
    return state.currentOrder?.status === 'rascunho';
  }

  function flushSave() {
    clearTimeout(state.saveTimer);
    state.saveTimer = null;
    if (!editable() || !state.draft) return Promise.resolve();
    return invoke('order:save', state.draft, { silent: true }).then((saved) => {
      state.currentOrder = saved;
    }).catch(() => {});
  }

  function scheduleSave() {
    clearTimeout(state.saveTimer);
    state.saveTimer = setTimeout(() => { void flushSave(); }, 500);
  }

  function itemRow(item, index) {
    const canEdit = editable();
    return h('div', { class: 'erp-card with-photo erp-mb-8' },
      h('div', { class: 'erp-row' },
        photoFor(item.productId, item.name, 'erp-photo erp-photo-square'),
        h('div', { class: 'erp-grow' },
          h('b', { class: 'erp-small', text: item.name }),
          h('div', { class: 'erp-muted erp-small', text: `${item.sku} · ${money(item.unitPrice)}${item.unitPrice !== 0 ? '' : ''}` }),
        ),
        canEdit
          ? h('button', {
            class: 'erp-button small danger', type: 'button', title: 'Remover item',
            onclick: () => {
              state.draft.items.splice(index, 1);
              drawEditor();
              scheduleSave();
            },
          }, '✕')
          : null,
      ),
      h('div', { class: 'erp-row erp-item-controls erp-mt-8' },
        h('div', { class: 'erp-qty' },
          h('span', { class: 'erp-muted erp-small', text: 'Qtd' }),
          canEdit
            ? h('button', {
              class: 'erp-button small', type: 'button',
              onclick: () => {
                if (state.draft.items[index].quantity > 1) state.draft.items[index].quantity -= 1;
                drawEditor();
                scheduleSave();
              },
            }, '−')
            : null,
          h('span', { text: String(item.quantity) }),
          canEdit
            ? h('button', {
              class: 'erp-button small', type: 'button',
              onclick: () => {
                if (state.draft.items[index].quantity < 9999) state.draft.items[index].quantity += 1;
                drawEditor();
                scheduleSave();
              },
            }, '+')
            : null,
        ),
        h('div', { class: 'erp-row erp-grow erp-justify-end' },
          h('span', { class: 'erp-muted erp-small', text: 'Desc. %' }),
          canEdit
            ? h('input', {
              type: 'number', min: '0', max: '100', step: '1',
              class: 'erp-w-62', value: String(item.discount),
              onchange: (event) => {
                const value = Math.min(100, Math.max(0, Number(event.target.value) || 0));
                state.draft.items[index].discount = value;
                drawEditor();
                scheduleSave();
              },
            })
            : h('span', { class: 'erp-small', text: String(item.discount) }),
        ),
        h('b', { class: 'erp-small', text: money(itemTotal(item)) }),
      ),
    );
  }

  function itemTotal(item) {
    const quantity = Number(item.quantity) || 0;
    const price = Number(item.unitPrice) || 0;
    const discount = Number(item.discount) || 0;
    return Math.round(quantity * price * (1 - discount / 100) * 100) / 100;
  }

  function draftTotal() {
    return Math.round(state.draft.items.reduce((sum, item) => sum + itemTotal(item), 0) * 100) / 100;
  }

  function labeled(label, node) {
    return h('div', {}, h('span', { class: 'erp-label', text: label }), node);
  }

  function selectField({ value, options, onChange, ariaLabel }) {
    const node = h('select', { 'aria-label': ariaLabel, onchange: onChange },
      ...options.map(([optionValue, label]) => h('option', { value: optionValue, text: label })));
    node.value = value;
    return node;
  }

  function deliveryInput(key, label, placeholder, maxlength = '160') {
    return labeled(label, h('input', {
      type: 'text', maxlength, placeholder,
      value: state.draft.delivery?.[key] || '',
      oninput: (event) => {
        state.draft.delivery[key] = event.target.value;
        scheduleSave();
      },
    }));
  }

  function fulfillmentSummary() {
    if (state.draft.fulfillment !== 'entrega') {
      return h('div', { class: 'erp-card erp-small', text: 'Retirada na loja' });
    }
    const d = state.draft.delivery || {};
    return h('div', { class: 'erp-card erp-small' },
      h('b', { text: 'Entrega' }),
      h('div', { text: `${d.street || ''}, ${d.number || ''} — ${d.neighborhood || ''}` }),
      d.complement ? h('div', { text: `Complemento: ${d.complement}` }) : null,
      h('div', { text: `Recebedor: ${d.recipientName || ''}${d.anonymous ? ' (envio anônimo)' : ''}` }),
    );
  }

  function cardMessageSummary() {
    if (!state.draft.cardMessageEnabled) return null;
    return h('div', { class: 'erp-card erp-small' },
      h('b', { text: 'Mensagem para o cartão' }),
      h('div', { text: state.draft.cardMessage || '—' }),
    );
  }

  const normalizeName = (value) => String(value || '')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/\s+/g, ' ').trim();
  const onlyDigits = (value) => String(value || '').replace(/\D/g, '');

  // Só vincula um cliente quando a busca devolve uma única correspondência
  // inequívoca (telefone idêntico ou nome idêntico). Nunca chuta.
  async function matchCustomerFromExtraction(data) {
    const name = typeof data.customerName === 'string' ? data.customerName.trim() : '';
    const phone = typeof data.customerPhone === 'string' ? data.customerPhone.trim() : '';
    const term = phone || name;
    if (term.length < 2) return null;
    try {
      const result = await invoke('customers:search', { query: term }, { silent: true });
      const items = Array.isArray(result?.items) ? result.items : [];
      const matches = items.filter((item) => {
        if (phone && onlyDigits(item.phone) === onlyDigits(phone)) return true;
        if (!name) return false;
        const itemName = normalizeName(item.name);
        const wanted = normalizeName(name);
        return itemName === wanted || (wanted.length >= 4 && itemName.includes(wanted));
      });
      return matches.length === 1 ? matches[0] : null;
    } catch {
      return null;
    }
  }

  async function addExtractedSkus(skus, filled) {
    if (!Array.isArray(skus)) return;
    for (const rawSku of skus.slice(0, 20)) {
      const code = typeof rawSku === 'string' ? rawSku.trim() : '';
      if (!code) continue;
      const upper = code.toUpperCase();
      if (state.draft.items.some((item) => String(item.sku || '').toUpperCase() === upper)) continue;
      try {
        const result = await invoke('products:list', { search: code, filter: 'all' }, { silent: true });
        const products = Array.isArray(result) ? result : (Array.isArray(result?.items) ? result.items : []);
        const product = products.find((item) => String(item.sku || '').toUpperCase() === upper) || products[0];
        if (!product) continue;
        state.draft.items.push({
          productId: product.externalId || product.id || code,
          sku: product.sku || code,
          name: product.name || product.description || code,
          quantity: 1,
          unitPrice: Number(product.price) || 0,
          discount: 0,
        });
        filled.push(`item ${product.sku || code}`);
      } catch {
        // Produto citado mas não encontrado: não atrapalha os demais campos.
      }
    }
  }

  // Preenche somente o que está vazio, para não apagar dados digitados pelo usuário.
  async function applyExtractedOrderData(data) {
    if (!data || typeof data !== 'object') return [];
    const filled = [];
    const draft = state.draft;

    if (['entrega', 'retirada'].includes(data.fulfillment) && data.fulfillment !== draft.fulfillment) {
      draft.fulfillment = data.fulfillment;
      filled.push('entrega/retirada');
    }

    const delivery = data.delivery && typeof data.delivery === 'object' ? data.delivery : {};
    const deliveryFields = {
      street: 'rua', number: 'número', neighborhood: 'bairro',
      complement: 'complemento', recipientName: 'recebedor',
    };
    draft.delivery = draft.delivery || {};
    for (const [key, label] of Object.entries(deliveryFields)) {
      const value = typeof delivery[key] === 'string' ? delivery[key].trim() : '';
      if (value && !String(draft.delivery[key] || '').trim()) {
        draft.delivery[key] = value;
        filled.push(label);
      }
    }
    if (delivery.anonymous === true && !draft.delivery.anonymous) {
      draft.delivery.anonymous = true;
      filled.push('envio anônimo');
    }

    const cardMessage = typeof data.cardMessage === 'string' ? data.cardMessage.trim() : '';
    if (cardMessage && !String(draft.cardMessage || '').trim()) {
      draft.cardMessage = cardMessage;
      filled.push('mensagem do cartão');
    }
    if (cardMessage && !draft.cardMessageEnabled) draft.cardMessageEnabled = true;

    const notes = typeof data.notes === 'string' ? data.notes.trim() : '';
    if (notes && !String(draft.notes || '').trim()) {
      draft.notes = notes;
      filled.push('observações');
    }

    if (!draft.customer) {
      const customer = await matchCustomerFromExtraction(data);
      if (customer) {
        draft.customer = customer;
        filled.push('cliente');
      }
    }

    await addExtractedSkus(data.skus, filled);
    return filled;
  }

  async function pullFromConversation() {
    if (!editable() || !state.draft || state.pullBusy) return;
    state.pullBusy = true;
    drawEditor();
    try {
      const data = await invoke('order:pull-from-conversation', {
        id: state.currentOrder.id,
        draft: {
          fulfillment: state.draft.fulfillment,
          delivery: state.draft.delivery,
          cardMessageEnabled: state.draft.cardMessageEnabled,
          cardMessage: state.draft.cardMessage,
          notes: state.draft.notes,
          customer: state.draft.customer,
        },
      });
      const filled = await applyExtractedOrderData(data);
      await flushSave();
      await loadOrdersLocal();
      toast(filled.length
        ? `Dados da conversa preenchidos: ${filled.join(', ')}.`
        : 'A IA não encontrou dados novos na conversa.');
    } catch {
      // invoke já exibiu a mensagem de erro.
    } finally {
      state.pullBusy = false;
      drawEditor();
    }
  }

  function drawEditor() {
    const order = state.currentOrder;
    if (!order) return;
    const canEdit = editable();
    refs.editorTitle.textContent = `Pedido #${order.id}`;
    refs.editorSync.replaceChildren(syncBadge(order));

    const body = [
      order.error
        ? h('div', { class: 'erp-banner err' },
          h('b', { text: 'O ERP recusou este pedido.' }), h('br'), order.error)
        : null,
      order.syncStatus === 'sincronizado'
        ? h('div', { class: 'erp-banner info' },
          `Enviado ao ERP (${order.externalId}). Não é mais possível editar aqui. Para alterar, cancele e crie um novo pedido.`)
        : null,
      order.status === 'cancelado'
        ? h('div', { class: 'erp-banner warn' }, 'Pedido cancelado. Fica no histórico.')
        : null,
      order.erpStatus
        ? h('div', { class: 'erp-banner info' }, `Status no ERP: ${order.erpStatus}`)
        : null,

      canEdit
        ? h('button', {
          class: `erp-button erp-pull${state.pullBusy ? ' busy' : ''}`,
          type: 'button',
          disabled: state.pullBusy,
          onclick: () => void pullFromConversation(),
          text: state.pullBusy ? 'Lendo a conversa…' : '✨ Puxar dados da conversa',
        })
        : null,
      canEdit
        ? h('p', { class: 'erp-muted erp-small erp-pull-hint' },
          'A IA lê as últimas mensagens e preenche endereço, mensagem do cartão e observações. Confira antes de confirmar.')
        : null,

      h('span', { class: 'erp-label', text: 'Cliente' }),
      h('div', { class: 'erp-card erp-row' },
        h('div', { class: 'erp-avatar', text: (state.draft.customer?.name || '?')[0].toUpperCase() }),
        h('div', { class: 'erp-grow' },
          h('b', { class: 'erp-small', text: state.draft.customer?.name || 'Nenhum cliente vinculado' }),
          h('div', { class: 'erp-muted erp-small', text: state.draft.customer
            ? `${state.draft.customer.phone || ''} · ${state.draft.customer.document || ''}`
            : 'Vincule um cliente do ERP para enviar o pedido.' }),
          state.draft.customer ? h('span', { class: 'erp-badge synced' }, h('i'), 'Vinculado ao ERP') : null,
        ),
        canEdit
          ? h('button', {
            class: 'erp-button small', type: 'button', text: 'Trocar',
            onclick: () => void openCustomerPicker(),
          })
          : null,
        canEdit && state.draft.customer
          ? h('button', {
            class: 'erp-button small danger', type: 'button', title: 'Remover associação com o cliente',
            text: 'Remover',
            onclick: () => {
              state.draft.customer = null;
              drawEditor();
              scheduleSave();
              toast('Associação com o cliente removida deste pedido.');
            },
          })
          : null,
      ),

      h('span', { class: 'erp-label', text: 'Entrega ou retirada' }),
      canEdit
        ? selectField({
          ariaLabel: 'Entrega ou retirada',
          value: state.draft.fulfillment,
          options: [['retirada', 'Retirada na loja'], ['entrega', 'Entrega']],
          onChange: (event) => {
            state.draft.fulfillment = event.target.value === 'entrega' ? 'entrega' : 'retirada';
            drawEditor();
            scheduleSave();
          },
        })
        : fulfillmentSummary(),
      canEdit && state.draft.fulfillment === 'entrega'
        ? [
          deliveryInput('street', 'Rua', 'Nome da rua'),
          h('div', { class: 'erp-row' },
            h('div', { class: 'erp-grow' }, deliveryInput('number', 'Número', 'Nº', '20')),
            h('div', { class: 'erp-grow' }, deliveryInput('neighborhood', 'Bairro', 'Bairro', '120')),
          ),
          deliveryInput('complement', 'Complemento', 'Apto, bloco, ponto de referência'),
          deliveryInput('recipientName', 'Nome de quem deve receber', 'Nome completo'),
          labeled('Enviar como anônimo?', selectField({
            ariaLabel: 'Enviar como anônimo',
            value: state.draft.delivery.anonymous ? 'sim' : 'nao',
            options: [['nao', 'Não'], ['sim', 'Sim']],
            onChange: (event) => {
              state.draft.delivery.anonymous = event.target.value === 'sim';
              scheduleSave();
            },
          })),
        ]
        : null,

      h('span', { class: 'erp-label', text: 'Quer mensagem para o cartão?' }),
      canEdit
        ? selectField({
          ariaLabel: 'Quer mensagem para o cartão?',
          value: state.draft.cardMessageEnabled ? 'sim' : 'nao',
          options: [['nao', 'Não'], ['sim', 'Sim']],
          onChange: (event) => {
            state.draft.cardMessageEnabled = event.target.value === 'sim';
            drawEditor();
            scheduleSave();
          },
        })
        : cardMessageSummary(),
      canEdit && state.draft.cardMessageEnabled
        ? labeled('Mensagem para o cartão', h('textarea', {
          rows: '3', maxlength: '500',
          placeholder: 'Escreva a mensagem que deve ir no cartão…',
          value: state.draft.cardMessage,
          oninput: (event) => {
            state.draft.cardMessage = event.target.value;
            scheduleSave();
          },
        }))
        : null,

      h('span', { class: 'erp-label', text: 'Itens' }),
      state.draft.items.length
        ? state.draft.items.map(itemRow)
        : [h('div', { class: 'erp-empty' }, h('b', { text: 'Pedido sem itens' }), 'Adicione produtos para começar.')],
      canEdit
        ? h('button', {
          class: 'erp-button erp-w-full erp-mt-6', type: 'button', text: '+ Adicionar produto',
          onclick: () => void openPicker(),
        })
        : null,

      h('span', { class: 'erp-label', text: 'Observações' }),
      canEdit
        ? h('textarea', {
          rows: '3', maxlength: '2000', value: state.draft.notes,
          oninput: (event) => {
            state.draft.notes = event.target.value;
            scheduleSave();
          },
        })
        : h('div', { class: 'erp-card erp-small', text: order.notes || '—' }),

      h('p', { class: 'erp-muted erp-small' },
        'O preço fica congelado no pedido. Se mudar no ERP, este pedido não muda.'),
    ];
    refs.editorBody.replaceChildren(...body.flat().filter(Boolean));
    sizeCardPhotos(refs.editorBody);

    // Itens podem vir de pedidos antigos, da IA ou da leitura de card: garante
    // que a foto de cada produto seja carregada sempre que o editor é desenhado.
    void loadProductImages(state.draft.items);

    // Total fica fixo no rodapé, sempre visível acima dos botões de ação.
    const footer = [
      h('div', { class: 'erp-total' }, h('span', { text: 'Total' }), h('span', { text: money(draftTotal()) })),
    ];
    if (order.status === 'rascunho') {
      footer.push(
        h('button', {
          class: 'erp-button danger', type: 'button', text: 'Excluir',
          onclick: () => void deleteOrder(),
        }),
        h('span', { class: 'erp-grow' }),
        h('button', {
          class: 'erp-button', type: 'button', text: 'Salvar rascunho',
          onclick: async () => {
            await flushSave();
            await loadOrdersLocal();
            toast('Rascunho salvo.');
          },
        }),
        h('button', {
          class: 'erp-button primary', type: 'button', text: 'Confirmar',
          onclick: () => void confirmOrder(),
        }),
      );
    } else if (order.status === 'cancelado') {
      footer.push(
        h('button', {
          class: 'erp-button', type: 'button', text: 'Criar novo pedido',
          onclick: () => void createOrder(),
        }),
        h('span', { class: 'erp-grow' }),
        h('button', {
          class: 'erp-button', type: 'button', text: 'Fechar',
          onclick: () => void closeEditor(),
        }),
      );
    } else if (order.syncStatus === 'sincronizado') {
      footer.push(
        h('button', {
          class: 'erp-button danger', type: 'button', text: 'Cancelar pedido',
          onclick: () => void cancelOrder(),
        }),
        h('span', { class: 'erp-grow' }),
        h('button', {
          class: 'erp-button', type: 'button', text: 'Fechar',
          onclick: () => void closeEditor(),
        }),
      );
    } else {
      footer.push(
        h('button', {
          class: 'erp-button danger', type: 'button', text: 'Cancelar pedido',
          onclick: () => void cancelOrder(),
        },),
        h('span', { class: 'erp-grow' }),
        h('button', {
          class: 'erp-button primary', type: 'button',
          text: order.syncStatus === 'erro' ? 'Corrigir e reenviar' : 'Enviar ao ERP',
          onclick: () => void sendOrder(),
        }),
      );
    }
    refs.editorFoot.replaceChildren(...footer);
  }

  async function createOrder() {
    try {
      const order = await invoke('order:create');
      await loadOrdersLocal();
      await openOrder(order);
      toast('Rascunho criado. Adicione produtos para começar.');
    } catch {
      // Já exibido.
    }
  }

  async function confirmOrder() {
    await flushSave();
    if (!state.draft.items.length) {
      toast('Adicione ao menos um item antes de confirmar.', true);
      return;
    }
    if (!state.draft.customer) {
      toast('Vincule um cliente do ERP antes de confirmar.', true);
      return;
    }
    if (state.draft.fulfillment === 'entrega') {
      const d = state.draft.delivery || {};
      if (!d.street || !d.number || !d.neighborhood || !d.recipientName) {
        toast('Para entrega, informe rua, número, bairro e nome de quem deve receber.', true);
        return;
      }
    }
    if (state.draft.cardMessageEnabled && !String(state.draft.cardMessage || '').trim()) {
      toast('Digite a mensagem para o cartão ou desmarque essa opção.', true);
      return;
    }
    const behavior = state.dashboard?.connection?.confirmBehavior || 'perguntar';
    const sendNow = behavior === 'auto'
      || (behavior === 'perguntar' && window.confirm('Confirmar e enviar este pedido ao ERP agora?'));
    try {
      await invoke('order:confirm', { id: state.currentOrder.id, sendNow: false });
      if (sendNow) await invoke('order:send', { id: state.currentOrder.id });
      const updated = await invoke('order:get', { id: state.currentOrder.id });
      await openOrder(updated);
      await loadOrdersLocal();
      toast(sendNow ? 'Pedido enviado ao ERP.' : 'Pedido confirmado. Envie quando quiser.');
    } catch {
      // Já exibido.
    }
  }

  async function sendOrder() {
    try {
      await invoke('order:send', { id: state.currentOrder.id });
      const updated = await invoke('order:get', { id: state.currentOrder.id });
      await openOrder(updated);
      await loadOrdersLocal();
      toast('Pedido enviado ao ERP.');
    } catch {
      // Já exibido com a mensagem do ERP.
    }
  }

  async function cancelOrder() {
    if (!window.confirm(`Cancelar o pedido #${state.currentOrder.id}? Ele continua no histórico.`)) return;
    try {
      const result = await invoke('order:cancel', { id: state.currentOrder.id });
      await openOrder(result.order);
      await loadOrdersLocal();
      toast(result.remoteError || 'Pedido cancelado.');
    } catch {
      // Já exibido.
    }
  }

  async function deleteOrder() {
    if (!window.confirm(`Excluir o rascunho #${state.currentOrder.id}? Isso não pode ser desfeito.`)) return;
    try {
      await invoke('order:delete', { id: state.currentOrder.id });
      closeSheet(refs.sheetEditor);
      await loadOrdersLocal();
      toast('Rascunho excluído.');
    } catch {
      // Já exibido.
    }
  }

  /* -------------------------- Escolher produto ----------------------------- */

  async function openPicker() {
    state.pickerPage = 0;
    state.pickerQuery = '';
    const searchInput = refs.sheetPicker?.querySelector('#erp-picker-search');
    if (searchInput) searchInput.value = '';
    await loadPickerProducts();
    openSheet(refs.sheetPicker);
  }

  async function loadPickerProducts() {
    try {
      const [products, tagCounts] = await Promise.all([
        invoke('products:list', {
          search: state.pickerQuery,
          filter: 'all',
          status: 'active',
          tag: state.pickerTag || '',
          limit: 50,
          offset: state.pickerPage * 50,
        }, { silent: true }),
        invoke('products:tags', {
          search: state.pickerQuery,
          filter: 'all',
          status: 'active',
        }, { silent: true }),
      ]);
      if (state.pickerPage === 0) {
        state.pickerProducts = products;
      } else {
        // Append new products, avoiding duplicates by externalId
        const existingIds = new Set((state.pickerProducts || []).map(p => p.externalId));
        for (const product of products) {
          if (!existingIds.has(product.externalId)) {
            state.pickerProducts.push(product);
            existingIds.add(product.externalId);
          }
        }
      }
      state.pickerTagCounts = Array.isArray(tagCounts) ? tagCounts : [];
      drawProductPicker();
      void loadProductImages(state.pickerProducts);
    } catch {
      if (state.pickerPage === 0) {
        state.pickerProducts = state.products.slice(0, 50);
      }
      drawProductPicker();
      void loadProductImages(state.pickerProducts);
    }
  }

  function drawProductPicker() {
    const term = state.pickerQuery.trim().toLowerCase();
    let list = state.pickerProducts || [];
    if (term) {
      list = list.filter((product) => (
        (product.name + product.sku).toLowerCase().includes(term)
      ));
    }
    // Tag filters with real-time counts for picker
    const tagFilters = [
      { key: '', label: 'Todas' },
      ...state.pickerTagCounts.map((tc) => ({ key: tc.tag, label: tc.tag, count: tc.count })),
    ];
    if (refs.pickerFilters) {
      refs.pickerFilters.replaceChildren(
        ...tagFilters.map((tf) => {
          const isActive = state.pickerTag === tf.key;
          const displayLabel = tf.count !== undefined
            ? `${tf.label} (${tf.count})`
            : tf.label;
          return h('button', {
            class: `erp-chip${isActive ? ' on' : ''}`,
            type: 'button',
            onclick: () => {
              state.pickerTag = tf.key;
              state.pickerPage = 0;
              void loadPickerProducts();
            },
          }, displayLabel);
        }),
      );
    }
    refs.pickerList.replaceChildren(...(list.length
      ? list.map((product) => productCard(product, async (item) => {
        const existing = state.draft.items.find((entry) => entry.productId === item.productId);
        if (existing) existing.quantity += 1;
        else {
          state.draft.items.push({
            productId: item.externalId, sku: item.sku, name: item.name,
            quantity: 1, unitPrice: item.price, discount: 0,
          });
        }
        closeSheet(refs.sheetPicker);
        drawEditor();
        scheduleSave();
        toast('Produto adicionado ao pedido.');
      }))
      : [h('div', { class: 'erp-empty' }, h('b', { text: 'Nenhum produto encontrado' }))]));
    sizeCardPhotos(refs.pickerList);
    // Show/hide load more button based on whether we got a full page
    const loadMoreBtn = refs.sheetPicker?.querySelector('.erp-picker-loadmore');
    if (loadMoreBtn) {
      loadMoreBtn.style.display = (state.pickerProducts?.length === 50) ? '' : 'none';
    }
  }

  /* --------------------------- Vincular cliente ---------------------------- */

  async function openCustomerPicker() {
    refs.customerSearch.value = state.contactName || '';
    openSheet(refs.sheetCustomer);
    await drawCustomerPicker();
  }

  async function drawCustomerPicker() {
    const query = refs.customerSearch.value.trim();
    refs.customerList.replaceChildren(h('div', { class: 'erp-empty', text: 'Buscando no ERP…' }));
    try {
      const result = await invoke('customers:search', { query }, { silent: true });
      const list = result.items || [];
      const children = [h('p', { class: 'erp-muted erp-small', text: result.message })];
      for (const customer of list) {
        children.push(h('div', { class: 'erp-card erp-row' },
          h('div', { class: 'erp-grow' },
            h('b', { class: 'erp-small', text: customer.name }),
            h('div', { class: 'erp-muted erp-small', text: `${customer.phone} · ${customer.document}` }),
          ),
          h('button', {
            class: 'erp-button small primary', type: 'button', text: 'Vincular',
            onclick: () => {
              state.draft.customer = customer;
              closeSheet(refs.sheetCustomer);
              drawEditor();
              scheduleSave();
              toast('Cliente vinculado ao pedido.');
            },
          }),
        ));
      }
      if (!list.length) children.push(h('div', { class: 'erp-empty', text: 'Nenhum cliente encontrado.' }));
      refs.customerList.replaceChildren(...children);
    } catch (error) {
      refs.customerList.replaceChildren(h('div', { class: 'erp-banner err', text: error.message }));
    }
  }

  /* -------------------------- Conexão e sync -------------------------------- */

  function openConnectionSheet() {
    // A "Conexão com o ERP" agora vive dentro do modal de configurações.
    if (typeof window.showSettingsForm === 'function') {
      window.showSettingsForm('erp');
      return;
    }
    if (connectionRoot) connectionRoot.scrollIntoView({ block: 'nearest' });
  }

  function setConnectionTab(tab) {
    state.connectionTab = tab;
    for (const button of refs.syncTabs.querySelectorAll('button')) {
      button.classList.toggle('on', button.dataset.st === tab);
    }
    if (!connectionRoot) return;
    for (const pane of connectionRoot.querySelectorAll('[data-sp]')) {
      pane.hidden = pane.dataset.sp !== tab;
    }
    if (tab === 'log') drawLogs();
    if (tab === 'syn') drawSyncPane();
    if (tab === 'api') void loadApiTasks();
  }

  function drawConnection() {
    const connection = state.dashboard?.connection || {};
    if (refs.connectionUrl) refs.connectionUrl.value = connection.baseUrl || '';
    if (refs.connectionToken) refs.connectionToken.value = '';
    if (refs.connectionInterval) refs.connectionInterval.value = String(connection.intervalMinutes ?? 15);
    if (refs.connectionBehavior) refs.connectionBehavior.value = connection.confirmBehavior || 'perguntar';
    if (refs.connectionHint) {
      refs.connectionHint.textContent = connection.tokenConfigured
        ? 'Já existe um token salvo, criptografado neste computador. Deixe em branco para mantê-lo.'
        : 'O token fica criptografado neste computador e nunca é exibido de novo.';
    }
    drawSyncPane();
    drawLogs();
    void loadApiTasks();
  }

  /* -------------------------- API por tarefa -------------------------------- */

  async function loadApiTasks() {
    try {
      const result = await invoke('api:tasks:list', {}, { silent: true });
      state.apiTasks = result;
      const ids = (result.tasks || []).map((task) => task.id);
      if (!ids.includes(state.selectedApiTask)) state.selectedApiTask = ids[0] || '';
      drawApiTasks();
    } catch {
      // O indicador de ERP indisponível já foi atualizado em refreshAll.
    }
  }

  function currentApiTask() {
    return (state.apiTasks?.tasks || []).find((task) => task.id === state.selectedApiTask) || null;
  }

  function checkbox(key, checked, label) {
    const input = h('input', { type: 'checkbox', dataset: { task: key } });
    input.checked = Boolean(checked);
    return h('label', { class: 'erp-row erp-gap-6' }, input, h('span', { class: 'erp-small', text: label }));
  }

  function selectNode(key, options, value) {
    const select = h('select', { dataset: { task: key } },
      ...options.map(([optionValue, label]) => h('option', { value: optionValue, text: label })));
    select.value = value || options[0][0];
    return select;
  }

  function pairsEditor(kind, pairs = [], namePlaceholder = 'nome') {
    const container = h('div', { dataset: { pairs: kind } });
    const rows = pairs.length ? pairs : [{ name: '', value: '' }];
    for (const pair of rows) container.append(pairRow(kind, pair, namePlaceholder));
    container.append(h('button', {
      class: 'erp-button small', type: 'button', text: '+ Adicionar',
      onclick: () => container.insertBefore(
        pairRow(kind, { name: '', value: '' }, namePlaceholder), container.lastChild,
      ),
    }));
    return container;
  }

  function pairRow(kind, pair = {}, namePlaceholder = 'nome') {
    return h('div', { class: 'erp-row erp-mb-6', dataset: { pair: kind } },
      h('input', { dataset: { k: 'name' }, value: pair.name || '', placeholder: namePlaceholder }),
      h('input', { dataset: { k: 'value' }, value: pair.value || '', placeholder: 'valor ou {{campo}}' }),
      h('button', {
        class: 'erp-button small icon', type: 'button', text: '×', title: 'Remover',
        onclick: (event) => event.target.closest('[data-pair]').remove(),
      }));
  }

  function mappingsEditor(kind, mappings = [], options = []) {
    const container = h('div', { dataset: { mappings: kind } });
    const rows = mappings.length ? mappings : [{}];
    for (const mapping of rows) container.append(mappingRow(kind, mapping, options));
    container.append(h('button', {
      class: 'erp-button small', type: 'button', text: '+ Vínculo',
      onclick: () => container.insertBefore(
        mappingRow(kind, {}, options), container.lastChild,
      ),
    }));
    return container;
  }

  function mappingRow(kind, mapping = {}, options = []) {
    const isResponse = kind === 'response';
    const sourceKey = isResponse ? 'source' : 'appField';
    let sourceNode;
    let targetNode;
    if (isResponse) {
      sourceNode = h('input', {
        dataset: { k: sourceKey }, value: mapping.source || '', placeholder: 'campo.no.ERP',
      });
      targetNode = h('select', { dataset: { k: 'target' } },
        ...options.map(([value, label]) => h('option', { value, text: label })));
      targetNode.value = mapping.target || options[0]?.[0] || '';
    } else {
      sourceNode = h('select', { dataset: { k: sourceKey } },
        ...options.map(([value, label]) => h('option', { value, text: label })));
      sourceNode.value = mapping.appField || options[0]?.[0] || '';
      targetNode = h('input', {
        dataset: { k: 'target' }, value: mapping.target || '', placeholder: 'campo.na.requisicao',
      });
    }
    return h('div', { class: 'erp-row erp-mb-6', dataset: { mapping: kind } },
      sourceNode, h('span', { class: 'erp-muted', text: '→' }), targetNode,
      h('button', {
        class: 'erp-button small icon', type: 'button', text: '×', title: 'Remover',
        onclick: (event) => event.target.closest('[data-mapping]').remove(),
      }));
  }

  function drawApiTasks() {
    if (!refs?.apiTaskList) return;
    const tasks = state.apiTasks?.tasks || [];
    refs.apiTaskList.replaceChildren(...tasks.map((task) => h('button', {
      class: `erp-button small${task.id === state.selectedApiTask ? ' primary' : ''}`,
      type: 'button', title: task.label,
      onclick: () => {
        state.selectedApiTask = task.id;
        drawApiTasks();
      },
    }, `${task.edited ? '● ' : ''}${task.label}`)));
    drawApiTaskEditor();
  }

  function drawApiTaskEditor() {
    if (!refs?.apiTaskEditor) return;
    const task = currentApiTask();
    if (!task) {
      refs.apiTaskEditor.replaceChildren(h('div', {
        class: 'erp-empty', text: 'Nenhuma tarefa selecionada.',
      }));
      return;
    }
    const fieldsForTask = {
      products: state.apiTasks?.responseFields?.products || [],
      product: state.apiTasks?.responseFields?.products || [],
      customers: state.apiTasks?.responseFields?.customers || [],
      orders: state.apiTasks?.responseFields?.orders || [],
      orderByKey: state.apiTasks?.responseFields?.orders || [],
      order: state.apiTasks?.responseFields?.orders || [],
      orderStatuses: state.apiTasks?.responseFields?.orders || [],
    };
    const responseFields = fieldsForTask[task.id] || [];
    const root = h('div', {});
    root.append(
      h('div', { class: 'erp-between' },
        h('b', { text: task.label }),
        h('span', { class: 'erp-muted erp-small', text: task.edited ? 'Configuração personalizada' : 'Padrão do app' }),
      ),
      checkbox('enabled', task.enabled, 'Tarefa ativa'),
      h('span', { class: 'erp-label', text: 'Método' }),
      selectNode('method', [['GET', 'GET'], ['POST', 'POST'], ['PUT', 'PUT'], ['PATCH', 'PATCH'], ['DELETE', 'DELETE']], task.method),
      h('span', { class: 'erp-label', text: 'Caminho (use {id} para o código)' }),
      h('input', { dataset: { task: 'path' }, value: task.path || '', placeholder: '/productos/{id}' }),
      h('span', { class: 'erp-label', text: 'Parâmetros de consulta extras' }),
      pairsEditor('query', task.query, 'nome'),
      h('span', { class: 'erp-label', text: 'Cabeçalhos extras' }),
      pairsEditor('headers', task.headers, 'X-Header'),
    );
    if (!task.binary) {
      root.append(
        h('div', { class: 'erp-row erp-mt-10' },
          h('div', { class: 'erp-grow' },
            h('span', { class: 'erp-label', text: 'Nome do parâmetro de busca' }),
            h('input', { dataset: { task: 'searchParam' }, value: task.searchParam || '', placeholder: 'q' })),
          h('div', { class: 'erp-grow' },
            h('span', { class: 'erp-label', text: 'Parâmetro "alterados depois de"' }),
            h('input', { dataset: { task: 'updatedAfterParam' }, value: task.updatedAfterParam || '', placeholder: 'updated_after' })),
        ),
        h('div', { class: 'erp-row' },
          h('div', { class: 'erp-grow' },
            h('span', { class: 'erp-label', text: 'Parâmetro de limite' }),
            h('input', { dataset: { task: 'limitParam' }, value: task.limitParam || '', placeholder: 'limit' })),
          h('div', { class: 'erp-grow' },
            h('span', { class: 'erp-label', text: 'Limite por página' }),
            h('input', { dataset: { task: 'limit' }, type: 'number', value: String(task.limit || 0) })),
        ),
        h('span', { class: 'erp-label', text: 'Caminho da lista na resposta' }),
        h('input', { dataset: { task: 'responseListPath' }, value: task.responseListPath || '', placeholder: 'items, retorno.lista…' }),
      );
    }
    if (task.id === 'orders') {
      root.append(checkbox('idempotency', task.idempotency, 'Enviar cabeçalho de idempotência'));
    }
    if (responseFields.length) {
      root.append(
        h('h4', { class: 'erp-small erp-mv-14-6', text: 'Campos da resposta → campos do app' }),
        h('div', { class: 'erp-muted erp-small', text: 'Esquerda: campo no JSON do ERP. Direita: campo usado pelo app.' }),
        mappingsEditor('response', task.mappings, responseFields),
      );
    }
    if (task.request) {
      root.append(
        h('h4', { class: 'erp-small erp-mv-14-6', text: 'Campos do app → campos da requisição' }),
        h('div', { class: 'erp-muted erp-small', text: 'Esquerda: dado do WhatsApp/pedido. Direita: nome no corpo enviado.' }),
        mappingsEditor('request', task.requestMappings, state.apiTasks?.requestFields || []),
      );
    }
    root.append(
      h('div', { class: 'erp-row erp-mt-14 erp-flex-wrap' },
        h('button', { class: 'erp-button primary', type: 'button', text: 'Salvar tarefa', onclick: () => void saveApiTask() }),
        h('button', { class: 'erp-button', type: 'button', text: 'Prévia', onclick: () => void testApiTask(false) }),
        h('button', { class: 'erp-button', type: 'button', text: 'Testar tarefa', onclick: () => void testApiTask(true) }),
        h('button', { class: 'erp-button danger', type: 'button', text: 'Restaurar padrão', onclick: () => void resetApiTask() }),
      ),
    );
    refs.apiTaskEditor.replaceChildren(root);
    drawApiPreview();
  }

  function drawApiPreview() {
    if (!refs?.apiPreview) return;
    const result = state.apiPreview;
    if (!result) {
      refs.apiPreview.textContent = 'Clique em "Prévia" para ver a chamada montada com dados de exemplo.';
      return;
    }
    const lines = [
      `${result.preview.method} ${result.preview.url}`,
      `Cabeçalhos: ${JSON.stringify(result.preview.headers, null, 2)}`,
      result.preview.body ? `Corpo: ${result.preview.body}` : 'Corpo: (nenhum)',
    ];
    if (result.executed) {
      lines.push(`Resposta: HTTP ${result.status}${result.replay ? ' (replay)' : ''}`);
      if (result.parsed) lines.push(`Registros interpretados: ${result.parsed.count}`);
      if (result.raw) lines.push(`Retorno: ${result.raw}`);
    }
    refs.apiPreview.textContent = lines.join('\n\n');
  }

  function collectApiTaskForm(task) {
    const root = refs.apiTaskEditor;
    const field = (key) => root.querySelector(`[data-task="${key}"]`);
    const readPairs = (kind) => Array.from(root.querySelectorAll(`[data-pair="${kind}"]`)).map((row) => ({
      name: row.querySelector('[data-k="name"]').value.trim(),
      value: row.querySelector('[data-k="value"]').value,
    }));
    const readMappings = (kind) => Array.from(root.querySelectorAll(`[data-mapping="${kind}"]`)).map((row) => ({
      source: row.querySelector('[data-k="source"]')?.value || '',
      appField: row.querySelector('[data-k="appField"]')?.value || '',
      target: row.querySelector('[data-k="target"]').value,
    }));
    return {
      enabled: field('enabled').checked,
      method: field('method').value,
      path: field('path').value,
      responseType: task.binary ? 'binary' : 'json',
      idempotency: Boolean(field('idempotency')?.checked),
      updatedAfterParam: field('updatedAfterParam')?.value || '',
      searchParam: field('searchParam')?.value || '',
      limitParam: field('limitParam')?.value || '',
      limit: Number(field('limit')?.value || 0),
      query: readPairs('query'),
      headers: readPairs('headers'),
      responseListPath: field('responseListPath')?.value || '',
      mappings: readMappings('response'),
      requestMappings: readMappings('request'),
    };
  }

  async function saveApiTask() {
    const task = currentApiTask();
    if (!task) return;
    try {
      state.apiTasks = await invoke('api:task:save', { id: task.id, config: collectApiTaskForm(task) });
      state.apiPreview = null;
      toast(`Tarefa "${task.label}" salva. A nova chamada já está em uso.`);
      drawApiTasks();
    } catch {
      // Já exibido pelo invoke.
    }
  }

  async function resetApiTask() {
    const task = currentApiTask();
    if (!task || !task.edited) return;
    if (!window.confirm(`Restaurar a configuração padrão de "${task.label}"?`)) return;
    try {
      state.apiTasks = await invoke('api:task:reset', { id: task.id });
      state.apiPreview = null;
      toast('Configuração padrão restaurada.');
      drawApiTasks();
    } catch {
      // Já exibido.
    }
  }

  async function testApiTask(execute) {
    const task = currentApiTask();
    if (!task) return;
    try {
      state.apiPreview = await invoke('api:task:test', { id: task.id, execute });
      drawApiPreview();
    } catch {
      // Já exibido.
    }
  }

  async function saveConnection() {
    try {
      await invoke('connection:save', {
        baseUrl: refs.connectionUrl.value.trim(),
        token: refs.connectionToken.value,
        erpName: 'ERP',
        intervalMinutes: Number(refs.connectionInterval.value),
        confirmBehavior: refs.connectionBehavior.value,
        // O painel legado usa "Salvar" para conectar; o estado é manual no modal novo.
        active: true,
      });
      refs.connectionToken.value = '';
      await refreshAll();
      drawConnection();
      toast('Conexão salva com sucesso.');
    } catch {
      // Já exibido.
    }
  }

  function drawSyncPane() {
    if (!refs.syncBig) return;
    const dashboard = state.dashboard || {};
    refs.syncBig.textContent = dashboard.lastError
      ? 'Última sincronização com erro'
      : (dashboard.status?.state === 'run' ? 'Sincronizando…' : 'Tudo sincronizado');
    refs.syncLast.textContent = `Última sincronização ${timeAgo(dashboard.lastSyncAt)}`;
    const queue = dashboard.queue || [];
    refs.queueTable.replaceChildren(
      h('tr', {}, h('th', { text: 'Pedido' }), h('th', { text: 'Estado' }), h('th', { text: '' })),
      ...(queue.length ? queue.map((order) => h('tr', {},
        h('td', { text: `#${order.id}` }),
        h('td', {}, syncBadge(order)),
        h('td', {}, h('button', {
          class: 'erp-button small', type: 'button',
          text: order.syncStatus === 'erro' ? 'Reenviar' : 'Enviar',
          onclick: () => void resendFromQueue(order.id),
        })),
      )) : [h('tr', {}, h('td', { colspan: '3', class: 'erp-muted', text: 'Nenhum pedido na fila.' }))]),
    );
    refs.dataTable.replaceChildren(
      h('tr', {}, h('th', { text: 'Item' }), h('th', { text: 'Registros' }), h('th', { text: 'Atualizado' })),
      h('tr', {}, h('td', { text: 'Produtos' }), h('td', { text: String(dashboard.productsCount || 0) }), h('td', { text: timeAgo(dashboard.lastSyncAt) })),
      h('tr', {}, h('td', { text: 'Status de pedidos' }), h('td', { text: String(dashboard.ordersCount || 0) }), h('td', { text: timeAgo(dashboard.lastOrderSyncAt) })),
    );
    refs.backupInfo.textContent = dashboard.lastBackup
      ? `Último backup: ${dashboard.lastBackup}`
      : 'Nenhum backup criado ainda.';
  }

  function drawLogs() {
    if (!refs.logList) return;
    const logs = state.dashboard?.logs || [];
    refs.logList.replaceChildren(...(logs.length ? logs.map((entry) => h('div', {},
      h('span', { class: `erp-badge erp-mr-8 ${entry.level === 'erro' ? 'err' : 'synced'}` },
        h('i'), new Date(entry.at).toLocaleTimeString('pt-BR')),
      entry.message,
    )) : [h('div', { class: 'erp-empty', text: 'Nenhum evento registrado ainda.' })]));
  }

  async function resendFromQueue(id) {
    try {
      await invoke('order:send', { id });
      await refreshAll();
      drawSyncPane();
      toast('Pedido enviado ao ERP.');
    } catch {
      // Já exibido.
    }
  }

  async function syncNow() {
    try {
      await invoke('sync:now');
      await refreshAll();
      drawSyncPane();
      toast('Sincronização concluída.');
    } catch {
      // Já exibido.
    }
  }

  async function disconnect() {
    if (!window.confirm('Desconectar do ERP? Os dados locais e os pedidos serão mantidos.')) return;
    try {
      await invoke('connection:disconnect');
      await refreshAll();
      drawConnection();
      toast('ERP desconectado.');
    } catch {
      // Já exibido.
    }
  }

  function exportOrders() {
    void invoke('orders:export').then((result) => {
      toast(`Pedidos exportados: ${result.path}`);
    }).catch(() => {});
  }

  function backupNow() {
    void invoke('backup:now').then((result) => {
      toast(`Backup criado: ${result.path}`);
      void refreshAll().then(drawSyncPane);
    }).catch(() => {});
  }

  /* --------------------------------- Montagem ------------------------------ */

  function makeSheet({ id, title, layer = '1' }) {
    const back = h('button', {
      class: 'erp-button small', type: 'button', text: '‹ Voltar',
      // Fecha a própria tela pelo id do DOM (as refs usam nomes diferentes).
      onclick: () => {
        const sheet = document.getElementById(id);
        if (sheet) closeSheet(sheet);
      },
    });
    const heading = h('h3', { text: title });
    const body = h('div', { class: 'erp-body' });
    const foot = h('div', { class: 'erp-foot' });
    const sheet = h('section', { id, class: 'erp-sheet', dataset: { layer } },
      h('header', {}, back, heading), body, foot);
    return { sheet, body, foot, heading };
  }

  function mount(sidebar, toolbar) {
    const tabs = sidebar.querySelector('#ai-sidebar-tabs');
    const productPanel = h('section', {
      id: 'erp-products-panel', class: 'ai-sidebar-tab-panel erp-panel',
      dataset: { sidebarPanel: 'produtos' }, hidden: true,
    });
    const ordersPanel = h('section', {
      id: 'erp-orders-panel', class: 'ai-sidebar-tab-panel erp-panel',
      dataset: { sidebarPanel: 'pedidos' }, hidden: true,
    });

    const productSubTabs = h('div', {
      id: 'erp-product-subtabs', class: 'erp-subtabs', role: 'tablist', 'aria-label': 'Seções de produtos',
    }, ...[['produtos', 'Produtos'], ['tags', 'Tags'], ['categorias', 'Categorias']].map(([key, label], index) => h('button', {
      type: 'button', class: index === 0 ? 'on' : '', text: label,
      dataset: { productSection: key }, role: 'tab',
      'aria-selected': String(index === 0), tabIndex: index === 0 ? 0 : -1,
      onclick: () => selectProductSection(key),
    })));
    const productSection = h('div', {
      class: 'erp-product-section', dataset: { productSectionPanel: 'produtos' },
    });
    const tagSearch = h('input', {
      class: 'erp-tag-search erp-grow', type: 'search', placeholder: 'Buscar tags',
      'aria-label': 'Buscar tags pelo nome',
      value: state.tagQuery,
      oninput: (event) => {
        state.tagQuery = event.target.value;
        drawTags();
      },
    });
    const tagFiltersCount = h('span', { class: 'erp-filters-count', hidden: true, text: '0' });
    const tagFiltersButton = h('button', {
      id: 'erp-tag-filters-button', class: 'erp-button icon erp-filters-button', type: 'button',
      title: 'Filtros', 'aria-label': 'Filtros de tags', 'aria-expanded': 'false',
      onclick: () => toggleTagFiltersPanel(),
    }, filterIcon(), tagFiltersCount);
    const tagFiltersStatus = h('div', { class: 'erp-chips erp-filters-chips' });
    const tagFiltersStock = h('div', { class: 'erp-chips erp-filters-chips' });
    const tagFiltersImage = h('div', { class: 'erp-chips erp-filters-chips' });
    const tagFiltersPanel = h('section', {
      id: 'erp-tag-filters', class: 'erp-filters-panel', 'aria-label': 'Filtros de tags',
    },
      h('header', {},
        h('h3', { text: 'Filtros' }),
        h('button', {
          class: 'erp-button icon', type: 'button', title: 'Fechar filtros',
          'aria-label': 'Fechar filtros', text: '✕',
          onclick: () => setTagFiltersPanel(false),
        }),
      ),
      h('div', { class: 'erp-body' },
        h('div', { class: 'erp-filters-section' }, h('div', { class: 'erp-filters-section-title', text: 'Status' }), tagFiltersStatus),
        h('div', { class: 'erp-filters-section' }, h('div', { class: 'erp-filters-section-title', text: 'Estoque' }), tagFiltersStock),
        h('div', { class: 'erp-filters-section' }, h('div', { class: 'erp-filters-section-title', text: 'Imagem' }), tagFiltersImage),
      ),
      h('div', { class: 'erp-foot' },
        h('button', {
          class: 'erp-button erp-grow', type: 'button', text: 'Limpar filtros',
          onclick: () => clearTagFilters(),
        }),
        h('button', {
          class: 'erp-button primary erp-grow', type: 'button', text: 'Fechar',
          onclick: () => setTagFiltersPanel(false),
        }),
      ),
    );
    const tagList = h('div', { class: 'erp-tag-list' });
    const tagsSection = h('div', {
      class: 'erp-product-section', dataset: { productSectionPanel: 'tags' }, hidden: true,
    },
      h('div', { class: 'erp-bar' }, tagSearch, tagFiltersButton),
      h('div', { class: 'erp-body' }, tagList),
    );

    const categorySearch = h('input', {
      class: 'erp-tag-search erp-grow', type: 'search', placeholder: 'Buscar categorias',
      'aria-label': 'Buscar categorias pelo nome',
      value: state.categoryQuery,
      oninput: (event) => {
        state.categoryQuery = event.target.value;
        drawCategories();
      },
    });
    const categoryFiltersCount = h('span', { class: 'erp-filters-count', hidden: true, text: '0' });
    const categoryFiltersButton = h('button', {
      id: 'erp-category-filters-button', class: 'erp-button icon erp-filters-button', type: 'button',
      title: 'Filtros', 'aria-label': 'Filtros de categorias', 'aria-expanded': 'false',
      onclick: () => toggleCategoryFiltersPanel(),
    }, filterIcon(), categoryFiltersCount);
    const categoryFiltersStatus = h('div', { class: 'erp-chips erp-filters-chips' });
    const categoryFiltersStock = h('div', { class: 'erp-chips erp-filters-chips' });
    const categoryFiltersImage = h('div', { class: 'erp-chips erp-filters-chips' });
    const categoryFiltersPanel = h('section', {
      id: 'erp-category-filters', class: 'erp-filters-panel', 'aria-label': 'Filtros de categorias',
    },
      h('header', {},
        h('h3', { text: 'Filtros' }),
        h('button', {
          class: 'erp-button icon', type: 'button', title: 'Fechar filtros',
          'aria-label': 'Fechar filtros', text: '✕',
          onclick: () => setCategoryFiltersPanel(false),
        }),
      ),
      h('div', { class: 'erp-body' },
        h('div', { class: 'erp-filters-section' }, h('div', { class: 'erp-filters-section-title', text: 'Status' }), categoryFiltersStatus),
        h('div', { class: 'erp-filters-section' }, h('div', { class: 'erp-filters-section-title', text: 'Estoque' }), categoryFiltersStock),
        h('div', { class: 'erp-filters-section' }, h('div', { class: 'erp-filters-section-title', text: 'Imagem' }), categoryFiltersImage),
      ),
      h('div', { class: 'erp-foot' },
        h('button', {
          class: 'erp-button erp-grow', type: 'button', text: 'Limpar filtros',
          onclick: () => clearCategoryFilters(),
        }),
        h('button', {
          class: 'erp-button primary erp-grow', type: 'button', text: 'Fechar',
          onclick: () => setCategoryFiltersPanel(false),
        }),
      ),
    );
    const categoryList = h('div', { class: 'erp-tag-list erp-category-list' });
    const categoryNavBack = h('button', {
      class: 'erp-button erp-tag-detail-back', type: 'button',
      text: '< Voltar', hidden: true,
      onclick: () => backCategoryLevel(),
    });
    const categoryNavTitle = h('div', { class: 'erp-muted erp-small', hidden: true });
    const categoryNavProducts = h('button', {
      class: 'erp-button', type: 'button',
      text: 'Ver produtos', hidden: true,
      onclick: () => {
        const { parent } = getCurrentCategoryLevel();
        if (parent) openCategoryProducts(parent);
      },
    });
    const categoryNav = h('div', { class: 'erp-bar erp-category-nav', hidden: true },
      categoryNavBack,
      categoryNavTitle,
      categoryNavProducts,
    );
    const categoryRefreshButton = h('button', {
      class: 'erp-button icon', type: 'button', title: 'Atualizar categorias',
      'aria-label': 'Atualizar categorias', text: '⟳',
    });
    categoryRefreshButton.addEventListener('click', async () => {
      if (categoryRefreshButton.disabled) return;
      categoryRefreshButton.disabled = true;
      categoryRefreshButton.classList.add('pd-spin');
      categoryRefreshButton.textContent = '⟳';
      categoryRefreshButton.title = 'Atualizando categorias...';
      try {
        await invoke('categories:sync');
        await loadCategories();
        categoryRefreshButton.textContent = '✓';
        categoryRefreshButton.title = 'Categorias atualizadas';
        await new Promise((resolve) => setTimeout(resolve, 900));
      } catch {
        categoryRefreshButton.title = 'Falha ao atualizar categorias';
        // invoke já exibe o erro.
      } finally {
        categoryRefreshButton.classList.remove('pd-spin');
        categoryRefreshButton.textContent = '⟳';
        categoryRefreshButton.title = 'Atualizar categorias';
        categoryRefreshButton.disabled = false;
      }
    });

    const categoriesSection = h('div', {
      class: 'erp-product-section', dataset: { productSectionPanel: 'categorias' }, hidden: true,
    },
      h('div', { class: 'erp-bar' },
        categorySearch, categoryRefreshButton, categoryFiltersButton,
      ),
      categoryNav,
      h('div', { class: 'erp-body' }, categoryList),
    );

    const productSearch = h('input', {
      class: 'erp-grow', type: 'search', placeholder: 'Buscar por nome ou SKU', 'aria-label': 'Buscar produtos',
      oninput: (event) => {
        state.productQuery = event.target.value;
        state.productPage = 0; // Reset to first page on search
        clearTimeout(state.searchTimer);
        state.searchTimer = setTimeout(() => void loadProducts(), 250);
      },
    });
    // Ordenação acontece no banco (com LIMIT/OFFSET), então trocar a ordem
    // recarrega a lista do início em vez de reordenar só a página atual.
    const productSortOptions = [
      { value: 'price-asc', icon: '↑', label: 'Menor valor final' },
      { value: 'price-desc', icon: '↓', label: 'Maior valor final' },
      { value: 'name-asc', icon: 'Aa', label: 'Nome (A–Z)' },
    ];
    const sortLabel = (value) => productSortOptions.find((option) => option.value === value)?.label || 'Ordenar produtos';
    const productSort = h('select', {
      class: 'erp-sort-select', 'aria-label': 'Ordenar produtos', title: 'Ordenar produtos',
      onchange: (event) => {
        state.productSort = event.target.value;
        productSort.title = `Ordenar: ${sortLabel(state.productSort)}`;
        state.productPage = 0;
        void loadProducts();
      },
    }, ...productSortOptions.map((option) => h('option', {
      value: option.value, text: `${option.icon} ${option.label}`, title: option.label, 'aria-label': option.label,
    })));
    productSort.value = state.productSort;
    productSort.title = `Ordenar: ${sortLabel(state.productSort)}`;
    const filtersCount = h('span', { class: 'erp-filters-count', hidden: true, text: '0' });
    const filtersButton = h('button', {
      id: 'erp-filters-button', class: 'erp-button icon erp-filters-button', type: 'button',
      title: 'Filtros', 'aria-label': 'Filtros', 'aria-expanded': 'false',
      onclick: () => toggleFiltersPanel(),
    }, filterIcon(), filtersCount);

    // O painel de filtros fica dentro do painel de produtos, alinhado à direita.
    const filtersSection = (title, chips) => h('div', { class: 'erp-filters-section' },
      h('div', { class: 'erp-filters-section-title', text: title }), chips);
    const filtersStock = h('div', { class: 'erp-chips erp-filters-chips' });
    const filtersStatus = h('div', { class: 'erp-chips erp-filters-chips' });
    const filtersImages = h('div', { class: 'erp-chips erp-filters-chips' });
    const filtersCards = h('div', { class: 'erp-chips erp-filters-chips' });
    const filtersTags = h('div', { class: 'erp-chips erp-filters-chips' });
    const filtersCategories = h('div', { class: 'erp-chips erp-filters-chips' });
    const updatePriceFilter = () => {
      state.productMinPrice = normalizePrice(priceMin.value);
      state.productMaxPrice = normalizePrice(priceMax.value);
      state.productPage = 0;
      updateFiltersCount();
      clearTimeout(state.priceTimer);
      state.priceTimer = setTimeout(() => void loadProducts(), 250);
    };
    const priceMin = h('input', {
      class: 'erp-price-input', type: 'number', min: '0', step: '0.01',
      placeholder: 'Mínimo', title: 'Preço mínimo', 'aria-label': 'Preço mínimo',
      value: state.productMinPrice === null ? '' : String(state.productMinPrice),
      oninput: updatePriceFilter,
      onchange: (event) => {
        const normalized = normalizePrice(event.target.value);
        event.target.value = normalized === null ? '' : String(normalized);
        updatePriceFilter();
      },
    });
    const priceMax = h('input', {
      class: 'erp-price-input', type: 'number', min: '0', step: '0.01',
      placeholder: 'Sem limite', title: 'Preço máximo', 'aria-label': 'Preço máximo',
      value: state.productMaxPrice === null ? '' : String(state.productMaxPrice),
      oninput: updatePriceFilter,
      onchange: (event) => {
        const normalized = normalizePrice(event.target.value);
        event.target.value = normalized === null ? '' : String(normalized);
        updatePriceFilter();
      },
    });
    const filtersPrice = h('div', { class: 'erp-price-range' },
      priceMin,
      h('span', { class: 'erp-price-separator', text: 'até' }),
      priceMax,
    );
    const filtersPanel = h('section', {
      id: 'erp-products-filters', class: 'erp-filters-panel', 'aria-label': 'Filtros de produtos',
    },
      h('header', {},
        h('h3', { text: 'Filtros' }),
        h('button', {
          class: 'erp-button icon', type: 'button', title: 'Fechar filtros',
          'aria-label': 'Fechar filtros', text: '✕',
          onclick: () => setFiltersPanel(false),
        }),
      ),
      h('div', { class: 'erp-body' },
        filtersSection('Ordenação', productSort),
        filtersSection('Estoque', filtersStock),
        filtersSection('Situação', filtersStatus),
        filtersSection('Imagem', filtersImages),
        filtersSection('Card', filtersCards),
        filtersSection('Preço', filtersPrice),
        filtersSection('Tags', filtersTags),
        filtersSection('Categorias', filtersCategories),
      ),
      h('div', { class: 'erp-foot' },
        h('button', {
          class: 'erp-button erp-grow', type: 'button', text: 'Limpar filtros',
          onclick: () => clearProductFilters(),
        }),
        h('button', {
          class: 'erp-button primary erp-grow', type: 'button', text: 'Fechar',
          onclick: () => setFiltersPanel(false),
        }),
      ),
    );

    const othersButton = h('button', {
      id: 'erp-others-button', class: 'erp-button icon', type: 'button',
      title: 'Outros', 'aria-label': 'Outros', 'aria-expanded': 'false',
      text: '...',
      onclick: () => toggleOthersPanel(),
    });

    const othersPanel = h('section', {
      id: 'erp-products-others', class: 'erp-filters-panel', 'aria-label': 'Outros',
    },
      h('header', {},
        h('h3', { text: 'Outros' }),
        h('button', {
          class: 'erp-button icon', type: 'button', title: 'Fechar',
          'aria-label': 'Fechar', text: '✕',
          onclick: () => setOthersPanel(false),
        }),
      ),
      h('div', { class: 'erp-body' },
        h('div', { style: 'display:flex;flex-direction:column;gap:8px;' },
          h('button', {
            class: 'erp-button', type: 'button', text: 'Gerar cards',
            title: 'Gerar cards dos produtos',
            'aria-label': 'Gerar cards',
            onclick: () => openCardGenerationModal(),
          }),
          h('button', {
            class: 'erp-button', type: 'button', text: 'Atualizar produtos',
            title: 'Atualizar produtos',
            'aria-label': 'Atualizar produtos',
            onclick: () => void syncNow(),
          }),
        ),
      ),
    );

    const productList = h('div');
    const productPagination = h('div', { class: 'erp-pagination' });
    const productUpdated = h('div', { class: 'erp-muted erp-small erp-text-center erp-mt-10' });
    const tagDetailBack = h('button', {
      class: 'erp-button erp-tag-detail-back', type: 'button',
      text: '‹ Voltar para Tags', hidden: true,
      onclick: () => backToTags(),
    });
    const categoryDetailBack = h('button', {
      class: 'erp-button erp-tag-detail-back', type: 'button',
      text: '‹ Voltar para Categorias', hidden: true,
      onclick: () => backToCategories(),
    });
    const cardGenerationModal = h('div', { id: 'erp-card-generation-modal', class: 'erp-card-generation-modal', hidden: true },
      h('div', { class: 'erp-card-generation-backdrop' }),
      h('section', { class: 'erp-card-generation-dialog', role: 'dialog', 'aria-modal': 'true' },
        h('h3', { class: 'erp-card-generation-title', text: 'Gerar cards' }),
        h('div', { class: 'erp-card-generation-body' }),
        h('div', { class: 'erp-card-generation-foot erp-foot' }),
      ),
    );
    const sendSearchResultsButton = h('button', {
      class: 'erp-button icon', type: 'button',
      title: 'Inserir na mensagem',
      'aria-label': 'Inserir na mensagem',
      onclick: () => void insertCurrentSearchCardsInMessage(sendSearchResultsButton),
    }, paperPlaneIcon());

    productSection.append(
      h('div', { class: 'erp-bar' },
        tagDetailBack,
        categoryDetailBack,
        productSearch,
        sendSearchResultsButton,
        othersButton,
        filtersButton,
      ),
      h('div', { class: 'erp-body' }, productList, productPagination, productUpdated),
    );
    productPanel.append(productSubTabs, productSection, tagsSection, categoriesSection, filtersPanel, othersPanel, tagFiltersPanel, categoryFiltersPanel);

    const orderFilters = h('div', { class: 'erp-chips' });
    const orderList = h('div');
    ordersPanel.append(
      h('div', { class: 'erp-bar' },
        h('button', {
          class: 'erp-button primary erp-grow', type: 'button', text: '+ Novo pedido',
          onclick: () => void createOrder(),
        }),
      ),
      h('div', { class: 'erp-body' }, orderFilters, orderList),
    );

    const tabButtons = [
      h('button', {
        id: 'ai-sidebar-tab-produtos', class: 'ai-sidebar-tab', type: 'button', role: 'tab',
        text: 'Produtos', dataset: { sidebarTab: 'produtos' }, 'aria-selected': 'false', tabIndex: '-1',
      }),
      h('button', {
        id: 'ai-sidebar-tab-pedidos', class: 'ai-sidebar-tab', type: 'button', role: 'tab',
        text: 'Pedidos', dataset: { sidebarTab: 'pedidos' }, 'aria-selected': 'false', tabIndex: '-1',
      }),
    ];
    tabs.append(...tabButtons);

    const productDetail = makeSheet({ id: 'erp-sheet-product', title: 'Produto' });
    productDetail.foot.append(
      h('button', {
        class: 'erp-button erp-grow', type: 'button', text: 'Copiar mensagem',
        onclick: () => void copyProductMessage(),
      }),
      h('button', {
        class: 'erp-button primary erp-grow', type: 'button', text: 'Adicionar ao pedido',
        onclick: () => void addProductToOrder(state.currentProduct),
      }),
    );

    const editor = makeSheet({ id: 'erp-sheet-editor', title: 'Pedido' });
    editor.sheet.querySelector('header button').addEventListener('click', () => {
      void flushSave();
    }, true);
    const editorSync = h('span');
    const editorHeader = editor.sheet.querySelector('header');
    const editorHeaderRef = editorHeader?.firstChild?.nextSibling;
    if (editorHeader) {
      if (editorHeaderRef?.parentElement === editorHeader) editorHeader.insertBefore(editorSync, editorHeaderRef);
      else editorHeader.append(editorSync);
    }

    const picker = makeSheet({ id: 'erp-sheet-picker', title: 'Adicionar produto', layer: '2' });
    const pickerSearch = h('input', {
      id: 'erp-picker-search', type: 'search', placeholder: 'Buscar por nome ou SKU',
      oninput: (event) => {
        state.pickerQuery = event.target.value;
        state.pickerPage = 0;
        clearTimeout(state.searchTimer);
        state.searchTimer = setTimeout(() => void loadPickerProducts(), 250);
      },
    });
    const pickerFilters = h('div', { class: 'erp-chips' });
    picker.body.append(
      h('div', { class: 'erp-bar' }, pickerSearch),
      pickerFilters,
    );
    const pickerLoadMore = h('button', {
      class: 'erp-button erp-picker-loadmore', type: 'button', text: 'Carregar mais',
      onclick: () => {
        state.pickerPage++;
        void loadPickerProducts();
      },
    });
    picker.foot.append(pickerLoadMore);

    const customer = makeSheet({ id: 'erp-sheet-customer', title: 'Vincular cliente do ERP', layer: '2' });
    const customerSearch = h('input', {
      id: 'erp-customer-search', type: 'search', placeholder: 'Telefone, CPF/CNPJ ou nome',
      oninput: () => {
        clearTimeout(state.searchTimer);
        state.searchTimer = setTimeout(() => void drawCustomerPicker(), 300);
      },
    });
    const customerBar = h('div', { class: 'erp-bar' }, customerSearch);
    if (customer.body?.parentElement === customer.sheet) customer.sheet.insertBefore(customerBar, customer.body);
    else customer.body?.prepend(customerBar);
    customer.foot.append(h('button', {
      class: 'erp-button erp-grow', type: 'button', disabled: true,
      title: 'Disponível numa próxima versão', text: 'Cadastrar novo cliente no ERP (próxima versão)',
    }));

    // A conexão não é mais uma tela própria: o conteúdo é injetado no modal de
    // configurações (aba "ERP") pelo renderer, mantendo um único conjunto de nós.
    const syncTabs = h('div', { class: 'erp-subtabs' },
      ...[['con', 'Conexão'], ['api', 'API / Tarefas'], ['syn', 'Sincronização'], ['log', 'Histórico']].map(([key, label]) => h('button', {
        type: 'button', dataset: { st: key }, class: key === 'con' ? 'on' : '', text: label,
        onclick: () => setConnectionTab(key),
      })),
    );
    const syncBody = h('div', { class: 'erp-body erp-settings-body' });
    connectionRoot = h('div', { id: 'erp-connection-root' }, syncTabs, syncBody);

    const connectionUrl = h('input', { id: 'erp-url', type: 'url', placeholder: 'https://api.seuerp.com.br/v1' });
    const connectionToken = h('input', { id: 'erp-token', type: 'password', autocomplete: 'new-password' });
    const connectionHint = h('p', { class: 'erp-muted erp-small' });
    const connectionInterval = h('select', { id: 'erp-interval' },
      h('option', { value: '5', text: 'A cada 5 minutos' }),
      h('option', { value: '15', text: 'A cada 15 minutos' }),
      h('option', { value: '60', text: 'A cada hora' }),
      h('option', { value: '0', text: 'Somente manual' }),
    );
    const connectionBehavior = h('select', { id: 'erp-behavior' },
      h('option', { value: 'perguntar', text: 'Perguntar se deseja enviar ao ERP' }),
      h('option', { value: 'auto', text: 'Enviar automaticamente' }),
      h('option', { value: 'nunca', text: 'Nunca enviar sozinho' }),
    );
    const connectionPane = h('div', { dataset: { sp: 'con' } },
      h('span', { class: 'erp-label', text: 'Endereço da API' }), connectionUrl,
      h('span', { class: 'erp-label', text: 'Token de acesso' }), connectionToken,
      connectionHint,
      h('span', { class: 'erp-label', text: 'Sincronizar automaticamente' }), connectionInterval,
      h('span', { class: 'erp-label', text: 'Ao confirmar um pedido' }), connectionBehavior,
      h('div', { class: 'erp-row erp-mt-14' },
        h('button', {
          class: 'erp-button primary erp-grow', type: 'button', text: 'Salvar',
          onclick: () => void saveConnection(),
        }),
        h('button', {
          class: 'erp-button danger', type: 'button', text: 'Desconectar',
          onclick: () => void disconnect(),
        }),
      ),
    );

    const apiTaskList = h('div', { class: 'erp-chips' });
    const apiTaskEditor = h('div', {});
    const apiPreview = h('pre', {
      class: 'erp-muted erp-small erp-pre-block',
    });
    const apiPane = h('div', { dataset: { sp: 'api' }, hidden: true },
      h('p', {
        class: 'erp-muted erp-small',
        text: 'Cada chamada é configurada de forma independente. Vincule campos do app aos campos enviados na requisição ou recebidos na resposta. O token nunca aparece nesta tela.',
      }),
      h('span', { class: 'erp-label', text: 'Tarefas' }), apiTaskList,
      h('div', { class: 'erp-card erp-mt-10' }, apiTaskEditor),
      h('span', { class: 'erp-label', text: 'Prévia da chamada (dados de exemplo)' }), apiPreview,
    );

    const syncBig = h('b', { text: 'Tudo sincronizado' });
    const syncLast = h('div', { class: 'erp-muted erp-small' });
    const queueTable = h('table', { class: 'erp-table' });
    const dataTable = h('table', { class: 'erp-table' });
    const backupInfo = h('p', { class: 'erp-muted erp-small' });
    const syncPane = h('div', { dataset: { sp: 'syn' }, hidden: true },
      h('div', { class: 'erp-card erp-row' },
        h('div', { class: 'erp-grow' }, syncBig, syncLast),
        h('button', {
          class: 'erp-button primary', type: 'button', text: 'Sincronizar agora',
          onclick: () => void syncNow(),
        }),
      ),
      h('h4', { class: 'erp-small erp-mv-14-6', text: 'Fila de envio' }), queueTable,
      h('h4', { class: 'erp-small erp-mv-14-6', text: 'Dados baixados do ERP' }), dataTable,
      h('h4', { class: 'erp-small erp-mv-14-6', text: 'Dados do app' }),
      h('div', { class: 'erp-row' },
        h('button', {
          class: 'erp-button', type: 'button', text: 'Exportar pedidos', onclick: exportOrders,
        }),
        h('button', {
          class: 'erp-button', type: 'button', text: 'Fazer backup agora', onclick: backupNow,
        }),
      ),
      backupInfo,
    );
    const logPane = h('div', { class: 'erp-log', dataset: { sp: 'log' }, hidden: true });
    syncBody.append(connectionPane, apiPane, syncPane, logPane);

    const syncPill = h('button', {
      class: 'erp-sync-pill', type: 'button', dataset: { s: 'off' },
      title: 'Abrir Conexão com o ERP em Configurações',
      onclick: () => openConnectionSheet(),
    }, h('span', { class: 'erp-dot' }), h('span', { text: 'ERP desconectado' }));
    const themeToggle = toolbar.querySelector('.theme-toggle');
    if (themeToggle && themeToggle.parentElement === toolbar) toolbar.insertBefore(syncPill, themeToggle);
    else toolbar.append(syncPill);

    const toastNode = h('div', { class: 'erp-toast', role: 'status' });
    document.body.append(toastNode);

    const orderBadge = h('span', { class: 'badge', id: 'erp-order-badge', text: '0' });
    const pedidosTab = tabButtons[1];
    pedidosTab.append(' ', orderBadge);

    sidebar.append(productPanel, ordersPanel,
      productDetail.sheet, editor.sheet, picker.sheet, customer.sheet, cardGenerationModal);

    refs = {
      sidebar, tabs, toast: toastNode, syncPill,
      productList, productPagination, productUpdated,
      productSubTabs, productSection, tagsSection, tagSearch, tagList,
      categoriesSection, categorySearch, categoryList,
      categoryNav, categoryNavBack, categoryNavTitle, categoryNavProducts,
      tagDetailBack, categoryDetailBack, productSearch,
      cardGenerationModal,
      productFiltersButton: filtersButton, productFiltersCount: filtersCount,
      productFiltersPanel: filtersPanel, filtersStock, filtersStatus, filtersImages, filtersCards, filtersTags, filtersCategories,
      productOthersButton: othersButton, productOthersPanel: othersPanel,
      tagFiltersButton, tagFiltersCount, tagFiltersPanel, tagFiltersStatus, tagFiltersStock, tagFiltersImage,
      categoryFiltersButton, categoryFiltersCount, categoryFiltersPanel, categoryFiltersStatus, categoryFiltersStock, categoryFiltersImage,
      productMinPriceInput: priceMin, productMaxPriceInput: priceMax,
      orderList, orderFilters, orderBadge,
      sheetProduct: productDetail.sheet, productDetailBody: productDetail.body,
      productDetailTitle: productDetail.heading,
      sheetEditor: editor.sheet, editorBody: editor.body, editorFoot: editor.foot,
      editorTitle: editor.heading, editorSync,
      sheetPicker: picker.sheet, pickerList: picker.body, pickerFilters: pickerFilters,
      sheetCustomer: customer.sheet, customerList: customer.body, customerSearch,
      syncTabs, syncBig, syncLast, queueTable, dataTable, backupInfo, logList: logPane,
      connectionUrl, connectionToken, connectionHint,
      connectionInterval, connectionBehavior,
      apiTaskList, apiTaskEditor, apiPreview,
    };

    tabs.addEventListener('click', (event) => {
      const button = event.target.closest('[data-sidebar-tab]');
      if (button) selectTab(button.dataset.sidebarTab);
    }, true);

    window.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape') return;
      if (refs.productFiltersPanel?.classList.contains('on')) setFiltersPanel(false);
      else if (refs.productOthersPanel?.classList.contains('on')) setOthersPanel(false);
      else if (refs.tagFiltersPanel?.classList.contains('on')) setTagFiltersPanel(false);
      else if (refs.categoryFiltersPanel?.classList.contains('on')) setCategoryFiltersPanel(false);
      else closeTopSheet();
    });

    // Clique fora do painel (e fora do botão) também fecha os filtros.
    document.addEventListener('click', (event) => {
      if (refs.productFiltersPanel?.classList.contains('on')) {
        if (event.target?.closest?.('#erp-products-filters, #erp-filters-button')) return;
        setFiltersPanel(false);
        return;
      }
      if (refs.productOthersPanel?.classList.contains('on')) {
        if (event.target?.closest?.('#erp-products-others, #erp-others-button')) return;
        setOthersPanel(false);
        return;
      }
      if (refs.tagFiltersPanel?.classList.contains('on')) {
        if (event.target?.closest?.('#erp-tag-filters, #erp-tag-filters-button')) return;
        setTagFiltersPanel(false);
        return;
      }
      if (refs.categoryFiltersPanel?.classList.contains('on')) {
        if (event.target?.closest?.('#erp-category-filters, #erp-category-filters-button')) return;
        setCategoryFiltersPanel(false);
      }
    });

    updateFiltersCount();
    renderTagFilterChips();
    renderCategoryFilterChips();
    updateTagFiltersCount();
    updateCategoryFiltersCount();

    api.onErpStatus((status) => setSyncStatus(status));
    // Card lido no WhatsApp: o main já gravou o item, aqui só sincronizamos a tela.
    api.onErpBarcode(async (result) => {
      if (!result || !result.orderId) return;
      await loadOrdersLocal();
      if (state.currentOrder?.id !== result.orderId) return;
      const items = Array.isArray(state.draft?.items) ? state.draft.items : [];
      const existing = items.find((item) => item.productId === result.productId);
      if (existing) existing.quantity = Number(result.quantity) || 1;
      else {
        items.push({
          productId: result.productId,
          sku: result.sku,
          name: result.name,
          quantity: Number(result.quantity) || 1,
          unitPrice: Number(result.unitPrice) || 0,
          discount: 0,
        });
      }
      if (state.draft) state.draft.items = items;
      drawEditor();
      scheduleSave();
    });
    api.onConversationChanged(async (name) => {
      state.contactName = String(name || '');
      try {
        // A chave vem do main (identidade real da conversa), não do nome exibido.
        const dashboard = await invoke('dashboard:get', {}, { silent: true });
        const key = dashboard.conversation?.key || '';
        if (key === state.conversationKey) return;
        await flushSave();
        state.conversationKey = key;
        state.dashboard = dashboard;
        setSyncStatus(dashboard.status);
        resetForConversationChange();
        await loadOrders();
      } catch {
        // Se a consulta falhar, a lista é atualizada ao abrir a aba Pedidos.
      }
    });

    // Aplica a aba pedida por erpSettings.setTab() antes do mount (painel ainda
    // não existia). Com os nós prontos, setConnectionTab também dispara drawLogs,
    // drawSyncPane e loadApiTasks e ajusta a visibilidade dos painéis [data-sp].
    setConnectionTab(state.connectionTab);

    // Pré-carrega os totais independentemente da subaba ativa. Assim, ao entrar
    // em Tags a lista já está pronta e não depende de uma segunda navegação.
    void loadTags();
    void refreshAll();
  }

  const erpLog = (label, data) => {
    try {
      window.whatsAppApp?.reportError({ message: `[ERP-PERF] ${label} ${JSON.stringify(data || {})}` });
    } catch { /* sem log não afeta o app */ }
  };

  let mountAttempts = 0;

  function cleanPartialMount() {
    for (const id of [
      'erp-products-panel', 'erp-orders-panel', 'erp-sheet-product', 'erp-sheet-editor',
      'erp-sheet-picker', 'erp-sheet-customer', 'erp-card-generation-modal', 'erp-connection-root', 'erp-order-badge',
    ]) {
      document.getElementById(id)?.remove();
    }
    for (const button of document.querySelectorAll(
      '#ai-sidebar-tabs [data-sidebar-tab="produtos"], #ai-sidebar-tabs [data-sidebar-tab="pedidos"]',
    )) button.remove();
    document.querySelectorAll('.erp-toast, .erp-sync-pill').forEach((node) => node.remove());
  }

  function tryMount() {
    const sidebar = document.querySelector('#ai-chat-sidebar');
    const toolbar = document.querySelector('#session-toolbar-actions');
    if (!sidebar || !toolbar) return;
    if (sidebar.dataset.erpMounted === '1') return;
    erpLog('tryMount INICIO', {});
    try {
      mount(sidebar, toolbar);
      sidebar.dataset.erpMounted = '1';
      // Painel montado: não há mais motivo para observar todo o subtree do #app
      // (a webview do WhatsApp atualiza o DOM sem parar e disparava o observer).
      observer.disconnect();
      erpLog('tryMount FIM', {});
    } catch (error) {
      console.error('[erp] falha ao montar painel:', error);
      erpLog('tryMount ERRO', { message: error.message, stack: error.stack, tentativa: mountAttempts + 1 });
      cleanPartialMount();
      mountAttempts += 1;
      if (mountAttempts < 3) {
        // Uma montagem parcial pode deixar o DOM instável; limpamos e tentamos
        // de novo para não perder as abas de Produtos e Pedidos.
        setTimeout(() => {
          if (!sidebar.dataset.erpMounted) tryMount();
        }, 0);
      } else {
        sidebar.dataset.erpMounted = '1';
        observer.disconnect();
      }
    }
  }

  const appRoot = document.querySelector('#app') || document.body;
  const observer = new MutationObserver(() => tryMount());
  observer.observe(appRoot, { childList: true, subtree: true });
  document.addEventListener('DOMContentLoaded', tryMount);
  tryMount();
})();
