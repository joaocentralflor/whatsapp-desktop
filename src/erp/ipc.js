'use strict';

// Um único canal de ida (erp:invoke) com whitelist e validação por ação.
// O evento erp:status é enviado pelo main quando o estado muda.

const ID_PATTERN = /^[A-Za-z0-9_-]{1,120}$/;
const PRODUCT_FILTERS = new Set(['all', 'available', 'low', 'zero', 'active', 'inactive']);
const PRODUCT_SORTS = new Set(['price-desc', 'price-asc', 'name-asc']);
const IMAGE_FILTERS = new Set(['all', 'yes', 'no']);
const CARD_FILTERS = new Set(['all', 'yes', 'no']);
const CARD_INSERT_METHODS = new Set(['auto', 'file-input']);
const MEDIA_DETECTION_METHODS = new Set([
  'auto',
  'add-file-button',
  'media-testid',
  'blob-image',
]);
const ORDER_FILTERS = new Set(['all', 'rascunho', 'pend', 'erro']);

function requireId(payload) {
  const id = payload?.id;
  if (typeof id !== 'string' || !ID_PATTERN.test(id)) throw new Error('Identificador inválido.');
  return id;
}

function requireText(payload, key, max) {
  const value = payload?.[key];
  if (typeof value !== 'string' || value.length > max) throw new Error(`Campo ${key} inválido.`);
  return value;
}

// Limites de preço são opcionais: vazio/null significa "sem limite".
function requirePrice(payload, key) {
  const raw = payload?.[key];
  if (raw === undefined || raw === null || (typeof raw === 'string' && !raw.trim())) return null;
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 0 || value > 1e9) throw new Error(`Campo ${key} inválido.`);
  return value;
}

function registerErpIpc({
  ipcMain, service, assertSender, clipboard, nativeImage, ClipboardItem, dispatchMedia,
  getMediaComposerStatus, extractOrderFromConversation,
}) {
  const actions = {
    'dashboard:get': () => service.getDashboard(),
    'connection:get': () => service.getConnection(),
    'connection:test': () => service.testConnection(),
    'connection:save': (payload) => {
      if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new Error('Dados de conexão inválidos.');
      const token = payload.token === undefined ? '' : requireText(payload, 'token', 8192);
      // A configuração da integração é fixa no código-fonte; apenas o token é aceito.
      return service.saveConnection({ token });
    },
    'connection:disconnect': () => service.disconnect(),
    // Botão manual de status: liga/desliga a integração sem perder a configuração.
    'connection:set-active': (payload) => service.setActive(payload && payload.active === true),
    'api:tasks:list': () => service.getApiTasks(),
    'api:task:save': (payload) => {
      if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
        throw new Error('Configuração de tarefa inválida.');
      }
      const id = requireText(payload, 'id', 60);
      const config = payload.config;
      if (!config || typeof config !== 'object' || Array.isArray(config)) {
        throw new Error('Configuração de tarefa inválida.');
      }
      if (JSON.stringify(config).length > 20000) throw new Error('Configuração de tarefa muito grande.');
      return service.saveApiTask(id, config);
    },
    'api:task:reset': (payload) => service.resetApiTask(requireText(payload, 'id', 60)),
    'api:task:test': (payload) => service.testApiTask(requireText(payload, 'id', 60), {
      execute: Boolean(payload?.execute),
    }),
    'sync:now': () => service.syncNow(),
    'products:list': (payload) => service.listProducts({
      search: requireText(payload, 'search', 120),
      filter: PRODUCT_FILTERS.has(payload?.filter) ? payload.filter : 'all',
      status: ['active', 'inactive', 'all'].includes(payload?.status) ? payload.status : 'active',
      tag: typeof payload?.tag === 'string' ? payload.tag.slice(0, 80) : '',
      category: typeof payload?.category === 'string' ? payload.category.slice(0, 120) : '',
      categoryDirect: Boolean(payload?.categoryDirect),
      withImage: IMAGE_FILTERS.has(payload?.withImage) ? payload.withImage : 'all',
      withCard: CARD_FILTERS.has(payload?.withCard) ? payload.withCard : 'all',
      minPrice: requirePrice(payload, 'minPrice'),
      maxPrice: requirePrice(payload, 'maxPrice'),
      sort: PRODUCT_SORTS.has(payload?.sort) ? payload.sort : 'name-asc',
      limit: Number(payload?.limit) || 50,
      offset: Number(payload?.offset) || 0,
    }),
    'products:count': (payload) => service.countProducts({
      search: requireText(payload, 'search', 120),
      filter: PRODUCT_FILTERS.has(payload?.filter) ? payload.filter : 'all',
      status: ['active', 'inactive', 'all'].includes(payload?.status) ? payload.status : 'active',
      tag: typeof payload?.tag === 'string' ? payload.tag.slice(0, 80) : '',
      category: typeof payload?.category === 'string' ? payload.category.slice(0, 120) : '',
      categoryDirect: Boolean(payload?.categoryDirect),
      withImage: IMAGE_FILTERS.has(payload?.withImage) ? payload.withImage : 'all',
      withCard: CARD_FILTERS.has(payload?.withCard) ? payload.withCard : 'all',
      minPrice: requirePrice(payload, 'minPrice'),
      maxPrice: requirePrice(payload, 'maxPrice'),
    }),
    'categories:list': (payload) => service.getCategoryTree({
      search: requireText(payload, 'search', 120),
      filter: PRODUCT_FILTERS.has(payload?.filter) ? payload.filter : 'all',
      status: ['active', 'inactive', 'all'].includes(payload?.status) ? payload.status : 'active',
      withImage: IMAGE_FILTERS.has(payload?.withImage) ? payload.withImage : 'all',
      withCard: CARD_FILTERS.has(payload?.withCard) ? payload.withCard : 'all',
      minPrice: requirePrice(payload, 'minPrice'),
      maxPrice: requirePrice(payload, 'maxPrice'),
    }),
    'categories:sync': () => service.syncCategories(),
    'products:tags': (payload) => service.getTagCounts({
      search: requireText(payload, 'search', 120),
      filter: PRODUCT_FILTERS.has(payload?.filter) ? payload.filter : 'all',
      status: ['active', 'inactive', 'all'].includes(payload?.status) ? payload.status : 'active',
      withImage: IMAGE_FILTERS.has(payload?.withImage) ? payload.withImage : 'all',
      withCard: CARD_FILTERS.has(payload?.withCard) ? payload.withCard : 'all',
      minPrice: requirePrice(payload, 'minPrice'),
      maxPrice: requirePrice(payload, 'maxPrice'),
    }),
    'product:get': (payload) => service.getProduct(requireId(payload)),
    'product:image': (payload) => service.getProductImage(requireId(payload)),
    'products:images': (payload) => service.getProductImages(
      Array.isArray(payload?.ids)
        ? payload.ids.filter((id) => typeof id === 'string' && ID_PATTERN.test(id))
        : [],
    ),
    'product:refresh': (payload) => service.refreshProductStock(requireId(payload)),
    'product:card:get': (payload) => service.getCard(requireId(payload)),
    'products:cards': (payload) => service.getCards(
      Array.isArray(payload?.ids)
        ? payload.ids.filter((id) => typeof id === 'string' && ID_PATTERN.test(id))
        : [],
    ),
    'product:card:generate': (payload) => service.generateCard(requireId(payload)),
    'products:cards:generate': (payload) => service.generateCards(
      Array.isArray(payload?.ids)
        ? payload.ids.filter((id) => typeof id === 'string' && ID_PATTERN.test(id)).slice(0, 500)
        : [],
    ),
    'media:composer-status': (payload) => {
      if (typeof getMediaComposerStatus !== 'function') {
        throw new Error('Não foi possível consultar os anexos do WhatsApp.');
      }
      const method = payload?.method === undefined ? 'auto' : payload.method;
      if (typeof method !== 'string' || !MEDIA_DETECTION_METHODS.has(method)) {
        throw new Error('Método de identificação de imagens inválido.');
      }
      return getMediaComposerStatus(method);
    },
    'customers:search': (payload) => service.searchCustomers(requireText(payload, 'query', 120)),
    'orders:list': (payload) => service.listOrders({
      filter: ORDER_FILTERS.has(payload?.filter) ? payload.filter : 'all',
    }),
    'order:get': (payload) => service.getOrder(requireId(payload)),
    'order:create': () => service.createOrder(),
    'order:add-by-sku': (payload) => service.addProductBySkuToOrder(requireText(payload, 'sku', 120)),
    'order:save': (payload) => {
      if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new Error('Pedido inválido.');
      const items = payload.items === undefined ? [] : payload.items;
      if (!Array.isArray(items) || items.length > 200) throw new Error('Lista de itens inválida.');
      for (const item of items) {
        if (!item || typeof item !== 'object' || Array.isArray(item)) throw new Error('Item inválido.');
      }
      if (payload.delivery !== undefined && (
        !payload.delivery || typeof payload.delivery !== 'object' || Array.isArray(payload.delivery)
      )) throw new Error('Dados de entrega inválidos.');
      return service.saveOrder({
        id: requireId(payload),
        items,
        notes: payload.notes === undefined ? '' : requireText(payload, 'notes', 2000),
        customer: payload.customer || null,
        fulfillment: payload.fulfillment === undefined ? undefined
          : (['entrega', 'retirada'].includes(payload.fulfillment) ? payload.fulfillment : 'retirada'),
        delivery: payload.delivery,
        cardMessageEnabled: payload.cardMessageEnabled === undefined
          ? undefined : Boolean(payload.cardMessageEnabled),
        cardMessage: payload.cardMessage === undefined ? undefined
          : requireText(payload, 'cardMessage', 500),
      });
    },
    'order:pull-from-conversation': (payload) => {
      const id = requireId(payload);
      if (payload.draft !== undefined && (
        !payload.draft || typeof payload.draft !== 'object' || Array.isArray(payload.draft)
      )) throw new Error('Rascunho do pedido inválido.');
      if (typeof extractOrderFromConversation !== 'function') {
        throw new Error('A leitura da conversa não está disponível.');
      }
      return extractOrderFromConversation({ id, draft: payload.draft || {} });
    },
    'order:confirm': (payload) => service.confirmOrder(requireId(payload), {
      sendNow: Boolean(payload?.sendNow),
    }),
    'order:send': (payload) => service.sendOrder(requireId(payload)),
    'order:cancel': (payload) => service.cancelOrder(requireId(payload)),
    'order:delete': (payload) => service.deleteDraft(requireId(payload)),
    'backup:now': () => service.backupNow(),
    'orders:export': () => service.exportOrders(),
    'webhook:status': () => service.webhook.status(),
    'clipboard:write': async (payload) => {
      const text = requireText(payload, 'text', 4000);
      await clipboard.writeText(text);
      return { ok: true };
    },
    'clipboard:write-image': async (payload) => {
      const card = service.getCard(requireId(payload));
      if (!card.dataUrl) throw new Error('Gere o card do produto antes de copiar a imagem.');
      const base64 = card.dataUrl.replace(/^data:image\/png;base64,/, '');
      const buffer = Buffer.from(base64, 'base64');
      if (typeof clipboard.write === 'function' && ClipboardItem) {
        // Electron 45+: a API antiga writeImage não existe mais.
        const BlobClass = globalThis.Blob || require('node:buffer').Blob;
        const blob = new BlobClass([buffer], { type: 'image/png' });
        await clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      } else {
        // Compatibilidade com versões antigas do Electron.
        if (typeof clipboard.writeImage !== 'function' || !nativeImage) {
          throw new Error('Não foi possível copiar a imagem neste ambiente.');
        }
        clipboard.writeImage(nativeImage.createFromBuffer(buffer));
      }
      return { ok: true };
    },
    'card:insert': async (payload) => {
      const id = requireId(payload);
      const method = payload?.method === undefined ? 'auto' : payload.method;
      if (typeof method !== 'string' || !CARD_INSERT_METHODS.has(method)) {
        throw new Error('Método de inserção inválido.');
      }
      // Cards antigos (ou em outra proporção) são refeitos antes de anexar.
      let card = service.getCard(id);
      const isSquare = Boolean(card?.dataUrl && card.aspect && Math.abs(card.aspect - 1) < 0.02);
      if (!isSquare) {
        await service.generateCard(id);
        card = service.getCard(id);
      }
      if (!card?.dataUrl) throw new Error('Gere o card do produto antes de inserir na mensagem.');
      if (typeof dispatchMedia !== 'function') {
        throw new Error('Não foi possível inserir a imagem no WhatsApp.');
      }
      const base64 = card.dataUrl.replace(/^data:image\/png;base64,/, '');
      return dispatchMedia({
        mediaType: 'image',
        files: [{ fileName: `card-${id}.png`, mimeType: 'image/png', fileBase64: base64 }],
        content: '',
        insertionMethod: method,
      });
    },
    // Insere os cards de vários produtos de uma vez (por exemplo, todos os itens
    // de uma tag) como anexos de uma única mensagem. Nada é enviado automaticamente.
    'cards:insert': async (payload) => {
      const ids = Array.isArray(payload?.ids) ? payload.ids : [];
      if (!ids.length) throw new Error('Lista de cards inválida.');
      const uniqueIds = [];
      for (const id of ids) {
        if (typeof id !== 'string' || !ID_PATTERN.test(id)) throw new Error('Identificador inválido.');
        if (!uniqueIds.includes(id)) uniqueIds.push(id);
      }
      const method = payload?.method === undefined ? 'auto' : payload.method;
      if (typeof method !== 'string' || !CARD_INSERT_METHODS.has(method)) {
        throw new Error('Método de inserção inválido.');
      }
      const isSquareCard = (id) => {
        const card = service.getCard(id);
        return Boolean(card?.dataUrl && card.aspect && Math.abs(card.aspect - 1) < 0.02);
      };
      // Gera em lote apenas o que falta; cards antigos em outra proporção também
      // precisam ser refeitos antes de anexar.
      const missing = uniqueIds.filter((id) => !isSquareCard(id));
      if (missing.length && typeof service.generateCards === 'function') {
        await service.generateCards(missing);
      }
      const files = [];
      for (const id of uniqueIds) {
        if (!isSquareCard(id)) {
          throw new Error(`Não foi possível gerar o card quadrado de ${id}.`);
        }
        const card = service.getCard(id);
        files.push({
          fileName: `card-${id}.png`,
          mimeType: 'image/png',
          fileBase64: card.dataUrl.replace(/^data:image\/png;base64,/, ''),
        });
      }
      if (typeof dispatchMedia !== 'function') {
        throw new Error('Não foi possível inserir as imagens no WhatsApp.');
      }
      return dispatchMedia({
        mediaType: 'image',
        files,
        content: '',
        insertionMethod: method,
      });
    },
  };

  ipcMain.handle('erp:invoke', async (event, action, payload) => {
    assertSender(event);
    if (typeof action !== 'string' || !Object.prototype.hasOwnProperty.call(actions, action)) {
      throw new Error('Ação do ERP não reconhecida.');
    }
    return actions[action](payload || {});
  });
}

module.exports = { registerErpIpc };
