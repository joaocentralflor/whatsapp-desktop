'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const {
  mapStatus,
  normalizeOrderStatus,
  normalizeOrderStatuses,
  normalizeCategories,
  normalizeCustomers,
  normalizeProduct,
  normalizeProducts,
  buildOrderPayload,
} = require('./adapter');
const { orderTotal, validateOrderInput } = require('./order-totals');
const { MAX_ATTEMPTS, idempotencyKey, nextAttemptAt, classifyError } = require('./queue');
const { createWebhookHandler } = require('./webhook');
const {
  REQUEST_FIELDS,
  RESPONSE_FIELDS,
  SETTINGS_KEY: API_TASKS_KEY,
  TASK_DEFINITIONS,
  buildEffectiveMap,
  familyFor,
  listTaskConfigs,
  normalizeTaskConfig,
  readStoredTasks,
  requestMappingsFor,
  stringifyStoredTasks,
  transformByMappings,
} = require('./task-config');
const integrationConfig = require('./integration-config');

const MAX_PHOTO_BYTES = 1024 * 1024;
const PHOTOS_PER_SYNC = 20;
const SYNC_TIMEOUT_MS = 5 * 60 * 1000;
const QUEUE_INTERVAL_MS = 30000;
const VALID_INTERVALS = [0, 5, 15, 60];
const VALID_BEHAVIORS = ['perguntar', 'auto', 'nunca'];

function timestamp(date = new Date()) {
  return date.toISOString();
}

function yieldToEventLoop() {
  return new Promise((resolve) => setImmediate(resolve));
}

async function runInBackground(label, fn, logFn) {
  try {
    await fn();
  } catch (error) {
    if (typeof logFn === 'function') logFn('erro', `${label}: ${error.message || error}`);
  }
}

function fileStamp(date = new Date()) {
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, '0'),
    String(date.getDate()).padStart(2, '0'),
    '-',
    String(date.getHours()).padStart(2, '0'),
    String(date.getMinutes()).padStart(2, '0'),
    String(date.getSeconds()).padStart(2, '0'),
  ].join('');
}

function safeText(value, max = 255) {
  if (value === undefined || value === null) return '';
  return String(value).slice(0, max);
}

function sanitizeItem(item) {
  const quantity = Math.min(9999, Math.max(1, Math.trunc(Number(item?.quantity) || 1)));
  const unitPrice = Math.min(1e9, Math.max(0, Number(item?.unitPrice) || 0));
  const discount = Math.min(100, Math.max(0, Number(item?.discount) || 0));
  return {
    productId: safeText(item?.productId, 120),
    sku: safeText(item?.sku, 120),
    name: safeText(item?.name, 255),
    quantity,
    unitPrice: Math.round(unitPrice * 100) / 100,
    discount: Math.round(discount * 100) / 100,
  };
}

function sanitizeCustomer(customer) {
  if (!customer || !customer.externalId) return null;
  return {
    externalId: safeText(customer.externalId, 120),
    name: safeText(customer.name, 255),
    phone: safeText(customer.phone, 60),
    document: safeText(customer.document, 40),
  };
}

function sanitizeDelivery(delivery) {
  if (!delivery || typeof delivery !== 'object' || Array.isArray(delivery)) return {};
  return {
    street: safeText(delivery.street, 160),
    number: safeText(delivery.number, 20),
    neighborhood: safeText(delivery.neighborhood, 120),
    complement: safeText(delivery.complement, 160),
    recipientName: safeText(delivery.recipientName, 160),
    anonymous: Boolean(delivery.anonymous),
  };
}

// ValidaçãoExtra: entrega exige endereço completo; mensagem de cartão exige texto.
function validateOrderExtras(order) {
  if (order.fulfillment === 'entrega') {
    const delivery = order.delivery || {};
    if (!delivery.street || !delivery.number || !delivery.neighborhood || !delivery.recipientName) {
      throw new Error('Para entrega, informe rua, número, bairro e nome de quem deve receber.');
    }
  }
  if (order.cardMessageEnabled && !String(order.cardMessage || '').trim()) {
    throw new Error('Você pediu mensagem para o cartão. Digite a mensagem ou desmarque essa opção.');
  }
}

function csvCell(value) {
  return `"${String(value ?? '').replace(/"/g, '""')}"`;
}

function createErpService({
  map,
  repository,
  httpClient,
  secureStore,
  cardService = null,
  nativeImage = null,
  saveDatabase = () => {},
  sendStatus = () => {},
  sendCardsProgress = () => {},
  getConversation = async () => null,
  getActiveAccountId = () => '',
  dataRoot = '',
  databasePath = '',
  fsImpl = fs,
  pathImpl = path,
  cryptoImpl = { createHash },
  now = timestamp,
  integrationConfig: injectedIntegrationConfig = integrationConfig,
  configLocked = false,
} = {}) {
  if (!map || !repository || !httpClient || !secureStore) {
    throw new Error('Serviço do ERP mal configurado.');
  }
  const webhook = createWebhookHandler();
  let syncing = false;
  let queueBusy = false;
  let syncTimer;
  let queueTimer;
  // Miniaturas usadas somente na listagem: gerar a imagem cheia a cada troca
  // de página expensive (6 MB de data URLs por página no banco do usuário).
  const listThumbnails = new Map();

  // Configuração fixa da integração (fonte: src/erp/integration-config.js).
  // Apenas o token de acesso é editável pelo usuário.
  const fixedConnection = Object.freeze({
    erpName: safeText(injectedIntegrationConfig.connection?.erpName, 60) || 'ERP',
    baseUrl: safeText(injectedIntegrationConfig.connection?.baseUrl, 500) || '',
    intervalMinutes: VALID_INTERVALS.includes(Number(injectedIntegrationConfig.connection?.intervalMinutes))
      ? Number(injectedIntegrationConfig.connection.intervalMinutes)
      : 15,
    confirmBehavior: VALID_BEHAVIORS.includes(injectedIntegrationConfig.connection?.confirmBehavior)
      ? injectedIntegrationConfig.connection.confirmBehavior
      : 'perguntar',
    connected: injectedIntegrationConfig.connection?.connected === true,
  });

  function readFixedApiTasks() {
    const raw = injectedIntegrationConfig.apiTasks;
    if (!raw) return {};
    if (raw.version && raw.tasks && typeof raw.tasks === 'object') {
      return readStoredTasks(JSON.stringify(raw));
    }
    if (typeof raw === 'object' && !Array.isArray(raw)) return raw;
    return {};
  }

  // O mapa original (field-map.json) ? o padrão; as configurações de tarefa
  // fixas do código-fonte são compiladas em cima dele.
  const baseMap = JSON.parse(JSON.stringify(map));
  let storedTasks = configLocked
    ? readFixedApiTasks()
    : readStoredTasks(repository.getSetting(API_TASKS_KEY));
  let fieldFamilies = {};
  let requestMappings = {};

  function applyTaskConfig() {
    const effective = buildEffectiveMap(baseMap, storedTasks);
    for (const key of Object.keys(map)) delete map[key];
    Object.assign(map, effective);
    fieldFamilies = {};
    requestMappings = {};
    for (const def of TASK_DEFINITIONS) {
      fieldFamilies[def.id] = familyFor(def.id, storedTasks);
      requestMappings[def.id] = requestMappingsFor(def.id, storedTasks);
    }
  }
  applyTaskConfig();

  function log(level, message) {
    repository.addLog(level, message);
  }

  async function generateCard(externalId) {
    if (!cardService) return null;
    return cardService.generate(externalId);
  }

  async function generateCards(externalIds) {
    if (!cardService) return { total: 0, success: 0, failures: 0 };
    return cardService.generateMany(externalIds, {
      onProgress: (progress) => {
        try { if (typeof sendCardsProgress === 'function') sendCardsProgress(progress); } catch {}
      },
    });
  }

  function getCard(externalId, options) {
    if (!cardService) {
      return { generated: false, generating: false, dataUrl: null, signature: '', generatedAt: '' };
    }
    return cardService.status(externalId, options);
  }

  // Status resumido dos cards para a lista de produtos: sem o PNG (pesado),
  // apenas o necessário para decidir entre "Gerar card" e "Inserir na mensagem".
  function getCards(externalIds) {
    const ids = Array.from(new Set((externalIds || []).filter(
      (id) => typeof id === 'string' && id,
    ))).slice(0, 200);
    const result = {};
    for (const id of ids) {
      const status = getCard(id, { includeData: false });
      result[id] = {
        generated: Boolean(status.generated),
        generating: Boolean(status.generating),
        aspect: status.aspect ?? null,
      };
    }
    return result;
  }

  function settings() {
    return repository.getSettings();
  }

  function connected() {
    const config = settings();
    return config.connected === '1' && config.token_configured === '1';
  }

  async function getToken() {
    try {
      return (await secureStore.read()) || '';
    } catch {
      return '';
    }
  }

  function baseUrl() {
    return settings().base_url || '';
  }

  function status() {
    const config = settings();
    if (config.connected !== '1') return { state: 'off', label: 'ERP desconectado' };
    if (syncing) return { state: 'run', label: 'Sincronizando…' };
    if (queueBusy) return { state: 'run', label: 'Enviando pedidos…' };
    const pending = repository.pendingCount();
    if (pending > 0) return { state: 'pend', label: `${pending} ${pending === 1 ? 'pendência' : 'pendências'}` };
    if (config.last_error) return { state: 'off', label: 'Falha na sincronização' };
    return { state: 'ok', label: 'Sincronizado' };
  }

  function emitStatus() {
    try {
      sendStatus(status());
    } catch {
      // A janela pode ter fechado durante a sincronização.
    }
  }

  function assertConnected() {
    if (!connected()) throw new Error('Configure a conexão com o ERP antes de continuar.');
  }

  async function getConnection() {
    const config = settings();
    const tokenConfigured = config.token_configured === '1';
    if (configLocked) {
      return {
        mode: 'real',
        erpName: fixedConnection.erpName,
        baseUrl: fixedConnection.baseUrl,
        intervalMinutes: fixedConnection.intervalMinutes,
        confirmBehavior: fixedConnection.confirmBehavior,
        tokenConfigured,
        connected: fixedConnection.connected && tokenConfigured,
        encryptionAvailable: secureStore.isAvailable(),
        configLocked: true,
      };
    }
    return {
      mode: 'real',
      erpName: config.erp_name || 'ERP',
      baseUrl: config.base_url || '',
      intervalMinutes: Number(config.sync_interval_minutes || 15),
      confirmBehavior: config.confirm_behavior || 'perguntar',
      tokenConfigured,
      connected: config.connected === '1',
      encryptionAvailable: secureStore.isAvailable(),
      configLocked: false,
    };
  }

  async function testConnection() {
    const result = await httpClient.request('test');
    return {
      ok: true,
      message: 'Conexão OK. Token aceito pelo ERP.',
      erpName: safeText(result.body?.erp || result.body?.name || settings().erp_name, 60),
    };
  }

  // ----- Configuração das chamadas de API por tarefa -----------------------

  function getApiTasks() {
    return {
      configLocked: Boolean(configLocked),
      tasks: listTaskConfigs(baseMap, storedTasks),
      definitions: TASK_DEFINITIONS.map(({ id, label, group, request, write, binary }) => ({
        id, label, group, request: Boolean(request), write: Boolean(write), binary: Boolean(binary),
      })),
      responseFields: {
        products: RESPONSE_FIELDS.products,
        categories: RESPONSE_FIELDS.categories,
        customers: RESPONSE_FIELDS.customers,
        orders: RESPONSE_FIELDS.orders,
      },
      requestFields: REQUEST_FIELDS,
    };
  }

  function saveApiTask(taskId, input) {
    if (configLocked) {
      throw new Error('A configuração das tarefas de API ? fixa no código-fonte.');
    }
    const config = normalizeTaskConfig(taskId, input, baseMap);
    storedTasks = { ...storedTasks, [taskId]: config };
    repository.setSetting(API_TASKS_KEY, stringifyStoredTasks(storedTasks));
    applyTaskConfig();
    saveDatabase();
    log('info', `Configuração da tarefa "${config.id}" (${config.label || taskId}) salva.`);
    emitStatus();
    return getApiTasks();
  }

  function resetApiTask(taskId) {
    if (configLocked) {
      throw new Error('A configuração das tarefas de API ? fixa no código-fonte.');
    }
    if (!TASK_DEFINITIONS.some((def) => def.id === taskId)) {
      throw new Error('Tarefa desconhecida.');
    }
    const next = { ...storedTasks };
    delete next[taskId];
    storedTasks = next;
    repository.setSetting(API_TASKS_KEY, stringifyStoredTasks(storedTasks));
    applyTaskConfig();
    saveDatabase();
    log('info', `Tarefa "${taskId}" voltou ? configuração padrão.`);
    emitStatus();
    return getApiTasks();
  }

  // Dados de exemplo usados na prévia e no teste de uma tarefa.
  async function buildTaskSample(taskId) {
    const def = TASK_DEFINITIONS.find((item) => item.id === taskId);
    const conversation = await getConversation().catch(() => ({ key: '', title: '' }));
    const sample = {
      search: 'cliente',
      updatedAfter: '',
      id: '1',
      cursor: '',
      conversation: { key: conversation?.key || 'title:contato', title: conversation?.title || 'Contato' },
      contact: { name: conversation?.title || 'Contato' },
      order: { externalKey: 'wpp-exemplo-v1', notes: 'Pedido de exemplo' },
      customer: { externalId: 'CLI-1', name: 'Cliente exemplo', phone: '11999999999', document: '00000000000' },
      items: [{
        sku: 'SKU-1', description: 'Produto exemplo', quantity: 1,
        unitPrice: 10, discount: 0, productId: 'PROD-1',
      }],
    };
    if (def && def.request) {
      sample.body = transformByMappings(buildOrderPayload({
        order: {
          externalKey: sample.order.externalKey,
          notes: sample.order.notes,
          conversationKey: sample.conversation.key,
          contactName: sample.contact.name,
          fulfillment: 'retirada',
          delivery: {},
          cardMessageEnabled: false,
          cardMessage: '',
        },
        customer: sample.customer,
        items: sample.items,
        map,
      }), requestMappings[taskId] || []);
    }
    return sample;
  }

  function requestOptionsFor(taskId, sample) {
    const options = {
      vars: {
        search: sample.search,
        updatedAfter: sample.updatedAfter,
        cursor: sample.cursor,
        conversation: sample.conversation,
        contact: sample.contact,
      },
    };
    if (taskId === 'product' || taskId === 'productImage' || taskId === 'order'
      || taskId === 'orderCancel') {
      options.params = { id: sample.id };
    }
    if (taskId === 'customers' || taskId === 'orderByKey') options.search = sample.search;
    if (taskId === 'products' || taskId === 'orderStatuses') options.updatedAfter = sample.updatedAfter;
    if (taskId === 'orders') options.body = sample.body;
    return options;
  }

  function maskHeaders(headers, authHeader) {
    return Object.fromEntries(Object.entries(headers || {}).map(([key, value]) => (
      [key, key === authHeader ? '*** (token oculto)' : value]
    )));
  }

  async function testApiTask(taskId, { execute = false } = {}) {
    const def = TASK_DEFINITIONS.find((item) => item.id === taskId);
    if (!def) throw new Error('Tarefa desconhecida.');
    const sample = await buildTaskSample(taskId);
    const options = requestOptionsFor(taskId, sample);
    const prepared = await httpClient.buildRequest(def.endpoint, options);
    const preview = {
      method: prepared.method,
      url: prepared.url,
      headers: maskHeaders(prepared.headers, prepared.authHeader),
      body: prepared.body ? safeText(prepared.body, 4000) : '',
    };
    if (!execute) return { ok: true, preview, executed: false };
    if (def.write && taskId === 'orders') {
      throw new Error('Por segurança, o teste do envio de pedido mostra apenas a prévia. Use um pedido real para enviar.');
    }
    const result = await httpClient.request(def.endpoint, options);
    let parsed = null;
    if (def.family && prepared.endpoint.responseType !== 'binary') {
      const family = fieldFamilies[taskId] || def.family;
      const list = taskId === 'customers' ? normalizeCustomers(result.body, map, family)
        : taskId === 'categories' ? normalizeCategories(result.body, map, family)
          : taskId === 'products' ? normalizeProducts(result.body, map, family)
            : normalizeOrderStatuses(result.body, map, family);
      parsed = { count: list.length, first: list.slice(0, 3) };
    }
    return {
      ok: true,
      preview,
      executed: true,
      status: result.status,
      replay: Boolean(result.replay),
      parsed,
      raw: result.body === undefined ? null : safeText(JSON.stringify(result.body), 2000),
    };
  }

  async function saveConnection(input = {}) {
    if (configLocked) {
      // Configuração fixa no código-fonte: apenas o token ? editável pelo usuário.
      if (typeof input.token === 'string' && input.token.trim()) {
        await secureStore.save(input.token);
        repository.setSetting('token_configured', '1');
      }
      applyFixedConnectionToDb();
      log('info', 'Token de acesso do ERP atualizado. Configuração da integração ? fixa no código-fonte.');
      restartTimers();
      emitStatus();
      return { ok: true, message: 'Token de acesso salvo.', connection: await getConnection() };
    }

    const intervalMinutes = Number(input.intervalMinutes);
    const confirmBehavior = input.confirmBehavior;
    if (!VALID_INTERVALS.includes(intervalMinutes)) {
      throw new Error('Escolha um intervalo de sincronização válido.');
    }
    if (!VALID_BEHAVIORS.includes(confirmBehavior)) {
      throw new Error('Escolha uma opção válida para envio ao confirmar pedido.');
    }
    const erpName = safeText(input.erpName, 60) || 'ERP';
    const baseUrl = safeText(input.baseUrl, 500);
    if (!/^https?:\/\//i.test(baseUrl) || baseUrl.length < 10) {
      throw new Error('Informe o endereço da API do ERP no formato https://...');
    }
    if (typeof input.token === 'string' && input.token.trim()) {
      await secureStore.save(input.token);
      repository.setSetting('token_configured', '1');
    }
    const active = input.active === true ? true : input.active === false ? false : undefined;
    if (active === true && settings().token_configured !== '1') {
      throw new Error('Informe o token de acesso do ERP para ativar a integração.');
    }
    repository.setSetting('erp_mode', 'real');
    repository.setSetting('erp_name', erpName);
    repository.setSetting('base_url', baseUrl);
    repository.setSetting('sync_interval_minutes', String(intervalMinutes));
    repository.setSetting('confirm_behavior', confirmBehavior);
    repository.setSetting('last_error', '');
    if (active !== undefined) repository.setSetting('connected', active ? '1' : '0');
    saveDatabase();
    log('info', `Conexão com ${erpName} configurada.`);
    restartTimers();
    emitStatus();
    return { ok: true, message: 'Conexão configurada.', connection: await getConnection() };
  }

  // A integração ? fixa no código-fonte; ativa??o/desativa??o manual não ? permitida.
  async function setActive(active) {
    if (configLocked) {
      throw new Error('A configuração da integração ? fixa no código-fonte. Apenas o token de acesso pode ser alterado.');
    }
    if (active) {
      const url = baseUrl();
      if (!/^https?:\/\//i.test(url) || url.length < 10) {
        throw new Error('Informe o endereço da API do ERP antes de ativar.');
      }
      if (settings().token_configured !== '1') {
        throw new Error('Informe o token de acesso do ERP antes de ativar.');
      }
    }
    repository.setSetting('connected', active ? '1' : '0');
    repository.setSetting('last_error', '');
    saveDatabase();
    restartTimers();
    log('info', active
      ? 'Integração com o ERP ativada.'
      : 'Integração com o ERP desativada. Os dados locais foram mantidos.');
    emitStatus();
    return { ok: true, connection: await getConnection() };
  }

  async function disconnect() {
    repository.setSetting('connected', '0');
    repository.setSetting('token_configured', '0');
    repository.setSetting('last_error', '');
    await secureStore.clear();
    saveDatabase();
    restartTimers();
    log('info', 'Conexão com o ERP desativada. Os dados locais foram mantidos.');
    emitStatus();
    return { ok: true };
  }

  async function cachePhoto(product) {
    if (!product.imageUrl) return false;
    const hash = cryptoImpl.createHash('sha256').update(product.imageUrl).digest('hex');
    if (repository.getPhoto(hash)) return true;
    let result;
    if (/^https?:\/\//i.test(product.imageUrl)) {
      result = await httpClient.fetchBinary(product.imageUrl);
    } else {
      result = await httpClient.request('productImage', { params: { id: product.externalId } });
    }
    const mime = String(result.contentType || '').split(';')[0].trim().toLowerCase();
    if (!mime.startsWith('image/')) throw new Error('O ERP não devolveu uma imagem válida.');
    if (result.bytes.length > MAX_PHOTO_BYTES) throw new Error('A foto excede o limite de 1 MB.');
    repository.setPhoto(hash, mime, result.bytes.toString('base64'));
    repository.markPhotoCached(product.externalId);
    return true;
  }

  async function getProductImage(externalId, { deferSave = false } = {}) {
    const product = repository.getProduct(externalId);
    if (!product || !product.imageUrl) return { dataUrl: null };
    const hash = cryptoImpl.createHash('sha256').update(product.imageUrl).digest('hex');
    let photo = repository.getPhoto(hash);
    let cachedNow = false;
    if (!photo) {
      try {
        await cachePhoto(product);
        cachedNow = true;
        // O chamador em lote faz um único save no fim; salvar aqui reexportaria
        // o SQLite inteiro para cada foto (caro quando o banco é grande).
        if (!deferSave) saveDatabase();
        photo = repository.getPhoto(hash);
      } catch (error) {
        log('aviso', `Não foi possível baixar a foto de ${product.sku || product.name}: ${error.message}`);
      }
    }
    return photo
      ? { dataUrl: `data:${photo.mime};base64,${photo.data}`, cachedNow }
      : { dataUrl: null, cachedNow };
  }

  // A listagem precisa só de uma miniatura. Devolver a foto original (às vezes
  // >100 KB por produto) travava a troca de página no renderer e no IPC.
  function listThumbnail(id, dataUrl) {
    if (!dataUrl) return null;
    if (listThumbnails.has(id)) return listThumbnails.get(id);
    let thumb = dataUrl;
    const match = /^data:([^;]+);base64,([\s\S]*)$/.exec(dataUrl);
    if (match && nativeImage && typeof nativeImage.createFromBuffer === 'function') {
      try {
        const image = nativeImage.createFromBuffer(Buffer.from(match[2], 'base64'));
        if (!image.isEmpty()) thumb = image.resize({ width: 96, quality: 'good' }).toDataURL();
      } catch {
        // Se a miniatura falhar, usa a imagem original.
      }
    }
    listThumbnails.set(id, thumb);
    return thumb;
  }

  // Fotos para a lista de produtos: devolve um mapa id -> data URL de miniatura.
  // Concorrência limitada para não sobrecarregar o ERP com muitas requisições.
  async function getProductImages(externalIds) {
    const ids = Array.from(new Set((externalIds || []).filter(
      (id) => typeof id === 'string' && id,
    ))).slice(0, 200);
    const result = {};
    let cachedNow = false;
    for (let i = 0; i < ids.length; i += 4) {
      const group = ids.slice(i, i + 4);
      await Promise.all(group.map(async (id) => {
        try {
          const image = await getProductImage(id, { deferSave: true });
          const thumb = listThumbnail(id, image?.dataUrl);
          if (thumb) result[id] = thumb;
          if (image?.cachedNow) cachedNow = true;
        } catch {
          // Um produto sem foto não impede os demais.
        }
      }));
    }
    // Uma única escrita em disco para o lote inteiro, em vez de uma por foto.
    if (cachedNow) saveDatabase();
    return result;
  }

  async function syncProducts() {
    assertConnected();
    if (syncing) return { skipped: true };
    syncing = true;
    emitStatus();
    try {
      const state = repository.getSyncState('products');
      let cursor = state.last_cursor || '';
      let collected = [];
      const endpoint = map.endpoints?.products || {};
      const limit = Number(endpoint.limit) || 500;
      for (let page = 0; page < 20; page += 1) {
        const result = await httpClient.request('products', { updatedAfter: cursor, timeoutMs: SYNC_TIMEOUT_MS });
        const items = normalizeProducts(result.body, map, fieldFamilies.products);
        collected = collected.concat(items);
        if (items.length < limit) break;
        const pageCursor = items.map((item) => item.updatedAt).filter(Boolean).sort().pop();
        if (!pageCursor || pageCursor === cursor) break;
        cursor = pageCursor;
      }
      const syncedAt = now();
      const newCursor = collected
        .map((item) => item.updatedAt)
        .filter(Boolean)
        .sort()
        .pop() || cursor;
      const persistChunk = (chunk) => {
        for (const product of chunk) repository.upsertProduct(product, syncedAt);
        if (cardService) {
          for (const product of chunk) cardService.invalidateIfChanged(product);
        }
      };
      for (let i = 0; i < collected.length; i += 150) {
        const chunk = collected.slice(i, i + 150);
        if (typeof repository.transaction === 'function') repository.transaction(() => persistChunk(chunk));
        else persistChunk(chunk);
        await yieldToEventLoop();
      }
      repository.setSyncState('products', {
        lastCursor: newCursor, lastSyncAt: syncedAt, lastCount: collected.length,
      });
      // Foto ou nome mudou no ERP: as miniaturas da lista precisam ser refeitas.
      listThumbnails.clear();
      let cached = 0;
      const uncached = collected.filter((product) => {
        if (!product.imageUrl) return false;
        const hash = cryptoImpl.createHash('sha256').update(product.imageUrl).digest('hex');
        return !repository.getPhoto(hash);
      });
      for (const product of uncached.slice(0, PHOTOS_PER_SYNC)) {
        try {
          if (await cachePhoto(product)) cached += 1;
        } catch (error) {
          log('aviso', `Foto de ${product.sku} não baixada: ${error.message}`);
        }
        await yieldToEventLoop();
      }
      // Categorias são um complemento: se a tarefa não estiver configurada no
      // ERP, a sincronização de produtos não pode ser prejudicada.
      let categories = 0;
      try {
        categories = (await syncCategories()).count;
      } catch (error) {
        log('aviso', `Categorias não sincronizadas: ${error.message}`);
      }
      repository.setSetting('last_error', '');
      repository.addLog('info', `Produtos sincronizados: ${collected.length} registro(s), ${cached} foto(s) em cache, ${categories} categoria(s).`);
      if (typeof saveDatabase.flushSync === 'function') saveDatabase.flushSync();
      else saveDatabase();
      return { count: collected.length, cached, categories, lastSyncAt: syncedAt };
    } catch (error) {
      repository.setSetting('last_error', error.message);
      repository.addLog('erro', `Falha ao sincronizar produtos: ${error.message}`);
      if (typeof saveDatabase.flushSync === 'function') saveDatabase.flushSync();
      else saveDatabase();
      throw error;
    } finally {
      syncing = false;
      emitStatus();
    }
  }

  // Categorias são lidas numa única chamada configurável em Configurações >
  // API / Tarefas > "Buscar categorias". A árvore é montada no repository a
  // partir de parent_id, tratando pai_id = id como categoria raiz.
  async function syncCategories() {
    assertConnected();
    const result = await httpClient.request('categories', { timeoutMs: SYNC_TIMEOUT_MS });
    let items = normalizeCategories(result.body, map, fieldFamilies.categories);
    // Se a tarefa foi personalizada mas os vínculos de campos ficaram vazios/errados,
    // tenta o mapeamento padrão para não perder a sincronização.
    if (!items.length) {
      const fallback = normalizeCategories(result.body, baseMap, 'categories');
      if (fallback.length) {
        log('aviso', 'Mapeamento personalizado de categorias não retornou campos válidos; usando mapeamento padrão.');
        items = fallback;
      }
    }
    const rawCount = Array.isArray(result.body)
      ? result.body.length
      : (Array.isArray(result.body?.items) ? result.body.items.length : 0);
    if (!items.length && rawCount > 0) {
      throw new Error('O ERP devolveu categorias, mas nenhuma com id e nome válidos. Confira os vínculos de campos em Configurações > ERP > API / Tarefas > Buscar categorias.');
    }
    const syncedAt = now();
    const count = repository.replaceCategories(items, syncedAt);
    repository.setSyncState('categories', {
      lastCursor: '', lastSyncAt: syncedAt, lastCount: count,
    });
    log('info', `Categorias sincronizadas: ${count} registro(s).`);
    if (typeof saveDatabase.flushSync === 'function') saveDatabase.flushSync();
    else saveDatabase();
    return { count, lastSyncAt: syncedAt };
  }

  async function refreshProductStock(externalId) {
    assertConnected();
    const result = await httpClient.request('product', { params: { id: externalId } });
    const product = normalizeProduct(result.body, map, fieldFamilies.product);
    if (!product.externalId) throw new Error('O ERP não devolveu os dados do produto.');
    repository.upsertProduct(product, now());
    saveDatabase();
    log('info', `Estoque de ${product.sku} atualizado sob demanda (${product.stock} un.).`);
    return repository.getProduct(product.externalId);
  }

  async function searchCustomers(query) {
    assertConnected();
    const term = safeText(query, 120).trim();
    const result = await httpClient.request('customers', { search: term });
    const items = normalizeCustomers(result.body, map, fieldFamilies.customers);
    const syncedAt = now();
    for (const customer of items) repository.upsertCustomer(customer, syncedAt);
    if (items.length) saveDatabase();
    return {
      items,
      message: items.length ? `${items.length} cliente(s) encontrado(s) no ERP.` : 'Nenhum cliente encontrado no ERP com esses dados.',
    };
  }

  async function createOrder() {
    let conversation = null;
    try {
      conversation = await getConversation();
    } catch {
      conversation = null;
    }
    const id = repository.nextOrderId();
    const at = now();
    const order = {
      id,
      externalId: '',
      externalKey: idempotencyKey(id),
      accountId: safeText(getActiveAccountId(), 120),
      conversationKey: safeText(conversation?.key, 512),
      contactName: safeText(conversation?.title, 255),
      customer: null,
      status: 'rascunho',
      syncStatus: 'nao_enviado',
      erpStatus: '',
      items: [],
      notes: '',
      fulfillment: 'retirada',
      delivery: {},
      cardMessageEnabled: false,
      cardMessage: '',
      error: '',
      attempts: 0,
      nextAttemptAt: '',
      createdAt: at,
      updatedAt: at,
      sentAt: '',
    };
    repository.saveOrder(order);
    saveDatabase();
    log('info', `Pedido ${id} criado como rascunho.`);
    emitStatus();
    return repository.getOrder(id);
  }

  async function saveOrder(input = {}) {
    const id = safeText(input.id, 40);
    if (!/^[A-Za-z0-9_-]{1,40}$/.test(id)) throw new Error('Pedido inválido.');
    const order = repository.getOrder(id);
    if (!order) throw new Error('Este pedido não existe mais. Atualize a lista.');
    if (order.status !== 'rascunho') {
      throw new Error('Este pedido não pode mais ser editado. Para alterá-lo, cancele e crie um novo pedido.');
    }
    if (order.conversationKey) {
      let conversation = null;
      try {
        conversation = await getConversation();
      } catch {
        conversation = null;
      }
      if (conversation?.key && conversation.key !== order.conversationKey) {
        throw new Error('A conversa mudou. Este rascunho pertence a outro contato; abra a conversa dele para editá-lo.');
      }
    }
    const previousProductIds = new Set((order.items || []).map((item) => item.productId).filter(Boolean));
    const items = input.items === undefined
      ? [...(order.items || [])]
      : (Array.isArray(input.items) ? input.items.map(sanitizeItem) : []);
    if (items.length > 200) throw new Error('O pedido pode ter no máximo 200 itens.');
    const notes = input.notes === undefined ? order.notes : safeText(input.notes, 2000);
    order.customer = input.customer === undefined ? order.customer : sanitizeCustomer(input.customer);
    order.items = items;
    order.notes = notes;
    order.fulfillment = input.fulfillment === 'entrega' ? 'entrega' : (input.fulfillment === undefined ? order.fulfillment : 'retirada');
    order.delivery = sanitizeDelivery(input.delivery === undefined ? order.delivery : input.delivery);
    order.cardMessageEnabled = input.cardMessageEnabled === undefined
      ? Boolean(order.cardMessageEnabled)
      : Boolean(input.cardMessageEnabled);
    order.cardMessage = safeText(input.cardMessage === undefined ? order.cardMessage : input.cardMessage, 500);
    order.externalKey = order.externalKey || idempotencyKey(id);
    order.updatedAt = now();
    repository.saveOrder(order);
    saveDatabase();
    // Produto inserido no pedido também dispara a geração do card em segundo plano.
    if (cardService) {
      for (const item of order.items) {
        if (item.productId && !previousProductIds.has(item.productId)) {
          void generateCard(item.productId).catch((error) => {
            log('aviso', `Não foi possível gerar o card de ${item.sku}: ${error.message}`);
          });
        }
      }
    }
    emitStatus();
    return repository.getOrder(id);
  }

  // Caminho usado quando o usuário lê o código de barras de um card aberto no
  // WhatsApp. O produto é localizado pelo SKU e entra no rascunho da conversa
  // atual; a validação de conversa do saveOrder continua valendo.
  async function addProductBySkuToOrder(sku) {
    const code = safeText(sku, 120).trim();
    if (!code) throw new Error('O código lido está vazio.');
    const product = repository.getProductBySku(code);
    if (!product) {
      throw new Error(`Produto com código ${code} não encontrado. Sincronize os produtos e tente novamente.`);
    }
    let key = '';
    try {
      key = safeText((await getConversation())?.key, 512);
    } catch {
      key = '';
    }
    if (!key) throw new Error('Abra a conversa do cliente antes de adicionar o produto ao pedido.');

    const drafts = repository.listOrders({ filter: 'rascunho', conversationKey: key });
    let order = drafts.length ? drafts[0] : await createOrder();
    const items = (order.items || []).map(sanitizeItem);
    const existing = items.find((item) => item.productId === product.externalId);
    let quantity = 1;
    if (existing) {
      existing.quantity = Math.min(9999, existing.quantity + 1);
      quantity = existing.quantity;
    } else {
      items.push(sanitizeItem({
        productId: product.externalId,
        sku: product.sku,
        name: product.name,
        quantity: 1,
        unitPrice: product.price,
        discount: 0,
      }));
    }
    order = await saveOrder({
      id: order.id,
      items,
      notes: order.notes || '',
      customer: order.customer,
    });
    log('info', `Card ${product.sku} lido: ${product.name} adicionado ao pedido ${order.id}.`);
    return {
      orderId: order.id,
      productId: product.externalId,
      sku: product.sku,
      name: product.name,
      unitPrice: product.price,
      quantity,
    };
  }

  async function confirmOrder(id, { sendNow = false } = {}) {
    const order = repository.getOrder(safeText(id, 40));
    if (!order) throw new Error('Pedido não encontrado.');
    if (order.status !== 'rascunho') throw new Error('Este pedido já foi confirmado.');
    validateOrderInput(order);
    validateOrderExtras(order);
    order.status = 'confirmado';
    order.syncStatus = sendNow || settings().confirm_behavior === 'auto' ? 'pendente' : 'nao_enviado';
    order.error = '';
    order.attempts = 0;
    order.nextAttemptAt = '';
    order.updatedAt = now();
    repository.saveOrder(order);
    saveDatabase();
    log('info', `Pedido ${id} confirmado.`);
    emitStatus();
    const result = repository.getOrder(id);
    if (order.syncStatus === 'pendente') void sendOrder(id).catch(() => {});
    return result;
  }

  async function markOrderAsSent(order, { externalId, erpStatus, rawStatus = '' } = {}) {
    order.externalId = safeText(externalId, 120);
    order.erpStatus = safeText(erpStatus || mapStatus(map, rawStatus), 80);
    order.syncStatus = 'sincronizado';
    order.status = order.status === 'cancelado' ? 'cancelado' : order.status;
    order.error = '';
    order.attempts = 0;
    order.nextAttemptAt = '';
    order.sentAt = order.sentAt || now();
    order.updatedAt = now();
    repository.saveOrder(order);
    saveDatabase();
    emitStatus();
    return repository.getOrder(order.id);
  }

  function extractExternalId(payload) {
    if (!payload || typeof payload !== 'object') return '';
    return safeText(payload.id || payload.external_id || payload.externalId || payload.numero, 120);
  }

  async function sendOrder(id) {
    assertConnected();
    const order = repository.getOrder(safeText(id, 40));
    if (!order) throw new Error('Pedido não encontrado.');
    if (order.status !== 'confirmado') throw new Error('Confirme o pedido antes de enviá-lo ao ERP.');
    validateOrderExtras(order);
    if (order.syncStatus === 'sincronizado') return { ok: true, alreadySent: true, order };
    const key = order.externalKey || idempotencyKey(order.id);

    // 1) Nunca enviamos sem antes consultar se a chave já existe no ERP.
    let lookupError;
    try {
      const lookup = await httpClient.request('orderByKey', { search: key });
      const list = Array.isArray(lookup.body?.items) ? lookup.body.items : (Array.isArray(lookup.body) ? lookup.body : []);
      const existing = list.find((item) => (
        safeText(item.external_key || item.externalKey, 120) === key
        || extractExternalId(item) === order.externalId && Boolean(order.externalId)
      ));
      if (existing) {
        const updated = await markOrderAsSent(order, {
          externalId: extractExternalId(existing),
          erpStatus: normalizeOrderStatus(existing, map, { externalKey: key }, fieldFamilies.orderByKey).status,
          rawStatus: existing.status,
        });
        log('info', `Pedido ${order.id} já existia no ERP (${updated.externalId}). Nenhum duplicado criado.`);
        return { ok: true, replay: true, order: updated };
      }
    } catch (error) {
      lookupError = error;
      // ERP sem endpoint de consulta por chave: seguimos com o cabeçalho de idempotência.
      if (![404, 405, 501].includes(Number(error.status))) {
        const classified = classifyError(error);
        const message = `Não foi possível verificar duplicidade antes do envio: ${error.message}`;
        if (classified.retryable) {
          await registerSendFailure(order, error, message);
          throw new Error(message);
        }
        throw new Error(message);
      }
      log('aviso', `Consulta por chave não disponível no ERP; usando idempotência do POST. (${lookupError.status || 'erro'})`);
    }

    // 2) Envio com chave de idempotência estável.
    try {
      const canonical = buildOrderPayload({
        order: {
          externalKey: key,
          notes: order.notes,
          conversationKey: order.conversationKey,
          contactName: order.contactName,
          fulfillment: order.fulfillment,
          delivery: order.delivery,
          cardMessageEnabled: order.cardMessageEnabled,
          cardMessage: order.cardMessage,
        },
        customer: order.customer,
        items: order.items,
        map,
      });
      const payload = transformByMappings(canonical, requestMappings.orders || []);
      const result = await httpClient.request('orders', { body: payload, idempotencyKey: key });
      const externalId = extractExternalId(result.body) || (result.replay ? order.externalId : '');
      const updated = await markOrderAsSent(order, {
        externalId,
        erpStatus: normalizeOrderStatus(result.body, map, { externalKey: key }, fieldFamilies.orders).status,
        rawStatus: result.body?.status,
      });
      log('info', `Pedido ${order.id} enviado ao ERP (${updated.externalId}).`);
      return { ok: true, replay: Boolean(result.replay), order: updated };
    } catch (error) {
      await registerSendFailure(order, error, error.message);
      throw error;
    }
  }

  async function registerSendFailure(order, error, message) {
    const classified = classifyError(error);
    const attempts = Number(order.attempts || 0) + 1;
    let finalMessage = message;
    if (classified.retryable && attempts < MAX_ATTEMPTS) {
      order.nextAttemptAt = nextAttemptAt(attempts);
      const when = new Date(order.nextAttemptAt).toLocaleString('pt-BR');
      finalMessage = `${message} Nova tentativa automática às ${when}.`;
    } else {
      order.nextAttemptAt = '';
    }
    order.attempts = attempts;
    order.syncStatus = 'erro';
    order.error = finalMessage;
    order.updatedAt = now();
    repository.saveOrder(order);
    repository.setSetting('last_error', finalMessage);
    saveDatabase();
    log('erro', `Falha ao enviar pedido ${order.id}: ${finalMessage}`);
    emitStatus();
  }

  async function processQueue() {
    if (!connected() || queueBusy) return { processed: 0 };
    queueBusy = true;
    emitStatus();
    try {
      const due = repository.listQueue(now());
      for (const order of due) {
        try {
          await sendOrder(order.id);
        } catch {
          // O erro já foi registrado em registerSendFailure e aparece na tela.
        }
      }
      return { processed: due.length };
    } finally {
      queueBusy = false;
      emitStatus();
    }
  }

  async function syncOrderStatuses() {
    assertConnected();
    const state = repository.getSyncState('order_status');
    const result = await httpClient.request('orderStatuses', { updatedAfter: state.last_cursor || '', timeoutMs: SYNC_TIMEOUT_MS });
    const statuses = normalizeOrderStatuses(result.body, map, fieldFamilies.orderStatuses);
    const sentOrders = repository.listSentOrders();
    const byExternalId = new Map(sentOrders.map((order) => [order.externalId, order]));
    const byKey = new Map(sentOrders.map((order) => [order.externalKey, order]));
    const at = now();
    let changed = 0;
    for (const status of statuses) {
      const order = byExternalId.get(status.externalId) || byKey.get(status.externalKey);
      if (!order) continue;
      order.erpStatus = status.status;
      if (status.rawStatus === 'cancelado' || status.status.toLowerCase() === 'cancelado') {
        order.status = 'cancelado';
      }
      order.updatedAt = at;
      repository.saveOrder(order);
      changed += 1;
      log('info', `Status do pedido ${order.id} atualizado: ${status.status}.`);
    }
    const cursor = statuses.map((status) => status.updatedAt).filter(Boolean).sort().pop() || state.last_cursor;
    repository.setSyncState('order_status', {
      lastCursor: cursor, lastSyncAt: at, lastCount: statuses.length,
    });
    saveDatabase();
    return { checked: statuses.length, changed };
  }

  async function syncNow() {
    const result = await syncProducts();
    if (connected()) {
      try {
        await syncOrderStatuses();
      } catch (error) {
        log('aviso', `Status de pedidos não atualizado: ${error.message}`);
      }
    }
    return result;
  }

  async function cancelOrder(id) {
    const order = repository.getOrder(safeText(id, 40));
    if (!order) throw new Error('Pedido não encontrado.');
    if (order.status === 'cancelado') return order;
    let remoteError = '';
    if (order.externalId && connected()) {
      try {
        await httpClient.request('orderCancel', { params: { id: order.externalId } });
        log('info', `Pedido ${order.externalId} cancelado no ERP.`);
      } catch (error) {
        remoteError = `Cancelamento no ERP falhou: ${error.message} Cancele também no ERP.`;
        log('erro', remoteError);
      }
    }
    order.status = 'cancelado';
    order.syncStatus = order.externalId ? 'sincronizado' : 'nao_enviado';
    order.error = remoteError;
    order.nextAttemptAt = '';
    order.updatedAt = now();
    repository.saveOrder(order);
    saveDatabase();
    emitStatus();
    return { order: repository.getOrder(order.id), remoteError };
  }

  async function deleteDraft(id) {
    const order = repository.getOrder(safeText(id, 40));
    if (!order) throw new Error('Pedido não encontrado.');
    if (order.status !== 'rascunho') {
      throw new Error('Só é possível excluir rascunhos. Pedidos confirmados ficam no histórico.');
    }
    repository.deleteOrder(order.id);
    saveDatabase();
    log('info', `Rascunho ${order.id} excluído.`);
    emitStatus();
    return { ok: true };
  }

  function backupNow() {
    if (typeof saveDatabase.flushSync === 'function') saveDatabase.flushSync();
    else saveDatabase();
    const directory = pathImpl.join(dataRoot, 'Backups');
    fsImpl.mkdirSync(directory, { recursive: true });
    const target = pathImpl.join(directory, `app-${fileStamp()}.sqlite3`);
    fsImpl.copyFileSync(databasePath, target);
    const files = fsImpl.readdirSync(directory)
      .filter((name) => name.startsWith('app-') && name.endsWith('.sqlite3'))
      .sort();
    for (const old of files.slice(0, -10)) {
      try {
        fsImpl.unlinkSync(pathImpl.join(directory, old));
      } catch {
        // Backup antigo preservado se não for possível remover.
      }
    }
    log('info', `Backup criado: ${pathImpl.basename(target)}.`);
    return { path: target };
  }

  function exportOrders() {
    const orders = repository.listOrders({ limit: 1000 });
    const header = [
      'Pedido', 'Situação', 'Envio', 'Status ERP', 'Cliente', 'Telefone', 'Documento',
      'Entrega/Retirada', 'Rua', 'Número', 'Bairro', 'Complemento', 'Recebedor', 'Anônimo',
      'Mensagem para cartão', 'Itens', 'Total (R$)', 'Observações', 'Criado em', 'Enviado em', 'Código ERP',
    ];
    const rows = orders.map((order) => [
      order.id,
      order.status,
      order.syncStatus,
      order.erpStatus,
      order.customer?.name || '',
      order.customer?.phone || '',
      order.customer?.document || '',
      order.fulfillment === 'entrega' ? 'Entrega' : 'Retirada',
      order.delivery?.street || '',
      order.delivery?.number || '',
      order.delivery?.neighborhood || '',
      order.delivery?.complement || '',
      order.delivery?.recipientName || '',
      order.delivery?.anonymous ? 'Sim' : 'Não',
      order.cardMessageEnabled ? order.cardMessage : '',
      order.items.map((item) => `${item.sku} x${item.quantity}`).join('; '),
      orderTotal(order.items).toFixed(2).replace('.', ','),
      order.notes,
      order.createdAt,
      order.sentAt,
      order.externalId,
    ]);
    const csv = `\uFEFF${[header, ...rows].map((row) => row.map(csvCell).join(';')).join('\r\n')}`;
    const directory = pathImpl.join(dataRoot, 'Exports');
    fsImpl.mkdirSync(directory, { recursive: true });
    const target = pathImpl.join(directory, `pedidos-${fileStamp()}.csv`);
    fsImpl.writeFileSync(target, csv, 'utf8');
    log('info', `Pedidos exportados: ${pathImpl.basename(target)}.`);
    return { path: target, count: orders.length };
  }

  async function getDashboard() {
    const config = settings();
    const productsState = repository.getSyncState('products');
    const orderState = repository.getSyncState('order_status');
    const lastBackup = (() => {
      try {
        const directory = pathImpl.join(dataRoot, 'Backups');
        return fsImpl.readdirSync(directory)
          .filter((name) => name.startsWith('app-') && name.endsWith('.sqlite3'))
          .sort()
          .pop() || '';
      } catch {
        return '';
      }
    })();
    let conversation = null;
    try {
      conversation = await getConversation();
    } catch {
      conversation = null;
    }
    return {
      status: status(),
      connection: await getConnection(),
      productsCount: repository.countProducts({ status: 'all' }),
      ordersCount: repository.listOrders({ limit: 1000 }).length,
      pendingCount: repository.pendingCount(),
      queue: repository.listQueue(now()).slice(0, 20),
      logs: repository.listLogs(40),
      lastSyncAt: productsState.last_sync_at || '',
      lastOrderSyncAt: orderState.last_sync_at || '',
      lastError: config.last_error || '',
      lastBackup,
      webhook: webhook.status(),
      conversation: conversation || { key: '', title: '' },
    };
  }

  function applyFixedConnectionToDb() {
    const config = settings();
    const desiredConnected = fixedConnection.connected && config.token_configured === '1' ? '1' : '0';
    const changes = [
      ['erp_mode', 'real'],
      ['erp_name', fixedConnection.erpName],
      ['base_url', fixedConnection.baseUrl],
      ['sync_interval_minutes', String(fixedConnection.intervalMinutes)],
      ['confirm_behavior', fixedConnection.confirmBehavior],
      ['connected', desiredConnected],
    ];
    let changed = false;
    for (const [key, value] of changes) {
      if (String(config[key] ?? '') !== value) {
        repository.setSetting(key, value);
        changed = true;
      }
    }
    if (changed) saveDatabase();
  }

  function restartTimers() {
    if (syncTimer) clearInterval(syncTimer);
    if (queueTimer) clearInterval(queueTimer);
    syncTimer = undefined;
    queueTimer = undefined;
    const minutes = Number(settings().sync_interval_minutes || 15);
    if (minutes > 0 && connected()) {
      syncTimer = setInterval(() => {
        void syncProducts().catch((error) => log('erro', error.message));
      }, minutes * 60 * 1000);
    }
    if (connected()) {
      queueTimer = setInterval(() => {
        void processQueue();
      }, QUEUE_INTERVAL_MS);
    }
  }

  async function start() {
    if (configLocked) applyFixedConnectionToDb();
    restartTimers();
    emitStatus();
  }

  function stopTimers() {
    if (syncTimer) clearInterval(syncTimer);
    if (queueTimer) clearInterval(queueTimer);
    syncTimer = undefined;
    queueTimer = undefined;
  }

  return {
    addProductBySkuToOrder,
    backupNow,
    cancelOrder,
    confirmOrder,
    createOrder,
    deleteDraft,
    disconnect,
    exportOrders,
    generateCard,
    generateCards,
    getApiTasks,
    getBaseUrl: baseUrl,
    getCard,
    getCards,
    getConnection,
    getDashboard,
    getToken,
    getCategoryTree: (options) => repository.getCategoryTree(options),
    getOrder: (id) => repository.getOrder(safeText(id, 120)),
    getProduct: (id) => repository.getProduct(safeText(id, 120)),
    getProductImage,
    getProductImages,
    // A lista da interface é sempre da conversa aberta no momento da chamada.
    listOrders: async (options = {}) => {
      // A chave sempre vem do main; o renderer não pode pedir pedidos de outro contato.
      let key = '';
      try {
        key = (await getConversation())?.key || '';
      } catch {
        key = '';
      }
      // Sem conversa aberta não há contato para filtrar: não mostramos pedidos de outros contatos.
      if (!key) return [];
      return repository.listOrders({ ...options, conversationKey: key });
    },
    listProducts: (options) => repository.listProducts(options),
    countProducts: (options) => repository.countProducts(options),
    getTagCounts: (options) => repository.getTagCounts(options),
    processQueue,
    refreshProductStock,
    restartTimers,
    resetApiTask,
    saveApiTask,
    saveConnection,
    setActive,
    saveOrder,
    searchCustomers,
    sendOrder,
    start,
    status,
    stopTimers,
    syncNow,
    syncCategories,
    syncOrderStatuses,
    syncProducts,
    testApiTask,
    testConnection,
    webhook,
  };
}

module.exports = { createErpService };
