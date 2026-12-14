'use strict';

// Camada de adaptador: nada aqui sabe de Electron, HTTP ou banco.
// Trocar de ERP = trocar field-map.json (ver ADAPTADOR.md).

function getPath(object, path) {
  if (!path) return undefined;
  return String(path).split('.').reduce((value, part) => (
    value && typeof value === 'object' ? value[part] : undefined
  ), object);
}

function asText(value, max = 255) {
  if (value === undefined || value === null) return '';
  return String(value).slice(0, max);
}

function asNumber(value, fallback = 0) {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  const parsed = Number(String(value ?? '').replace(',', '.'));
  return Number.isFinite(parsed) ? parsed : fallback;
}

function asVariations(value) {
  if (Array.isArray(value)) return value.map((item) => asText(item, 80)).filter(Boolean);
  if (typeof value === 'string') {
    return value.split(/[,;|]/).map((item) => item.trim()).filter(Boolean).slice(0, 40);
  }
  return [];
}

function encodePathParam(value) {
  return encodeURIComponent(String(value ?? ''));
}

const PLACEHOLDER = /\{\{\s*([a-zA-Z0-9_.\[\]]+)\s*\}\}/g;

// Substitui {{campo}} por valores do contexto. Usado em caminho, query,
// cabeçalhos e corpo configurados pelo usuário na tela de API.
function resolvePlaceholders(value, vars = {}) {
  if (typeof value === 'string') {
    return value.replace(PLACEHOLDER, (all, path) => {
      const resolved = getPath(vars, path) ?? getPath(vars, path.replace(/\[\]/g, ''));
      return resolved === undefined || resolved === null
        ? '' : (typeof resolved === 'object' ? JSON.stringify(resolved) : String(resolved));
    });
  }
  if (Array.isArray(value)) return value.map((item) => resolvePlaceholders(item, vars));
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => (
      [key, resolvePlaceholders(item, vars)]
    )));
  }
  return value;
}

function resolveEndpoint(map, endpointName, params = {}, vars = {}) {
  const endpoint = getPath(map, `endpoints.${endpointName}`);
  if (!endpoint || typeof endpoint.path !== 'string') {
    throw new Error(`O mapa de campos não define o endpoint "${endpointName}".`);
  }
  const urlPath = resolvePlaceholders(
    endpoint.path.replace(/\{([a-zA-Z0-9_]+)\}/g, (_all, key) => (
      encodePathParam(params[key])
    )),
    vars,
  );
  return {
    method: endpoint.method || 'GET',
    path: urlPath,
    disabled: Boolean(endpoint.disabled),
    responseType: endpoint.responseType || 'json',
    idempotency: Boolean(endpoint.idempotency),
    query: endpoint.query || {},
    headers: resolvePlaceholders(endpoint.headers || {}, vars),
    updatedAfterParam: endpoint.updatedAfterParam || '',
    limitParam: endpoint.limitParam || '',
    limit: endpoint.limit || 0,
    searchParam: endpoint.searchParam || '',
  };
}

function extractList(body, map, family) {
  const listPath = getPath(map, `fields.${family}.list`);
  const value = listPath ? getPath(body, listPath) : body;
  if (Array.isArray(value)) return value;
  if (Array.isArray(body)) return body;
  return [];
}

function normalizeProduct(raw, map, family = 'products') {
  const fields = getPath(map, `fields.${family}`) || {};
  const updatedAt = asText(getPath(raw, fields.updatedAt), 40);
  const statusRaw = getPath(raw, fields.status);
  let status = true;
  if (statusRaw !== undefined && statusRaw !== null) {
    const str = String(statusRaw).toLowerCase().trim();
    status = !['0', 'false', 'inativo', 'inactive', 'desativado', 'disabled'].includes(str);
  }
  const tag = asText(getPath(raw, fields.tag), 80);
  const categoryId = asText(getPath(raw, fields.categoryId), 120);
  return {
    externalId: asText(getPath(raw, fields.id), 120),
    sku: asText(getPath(raw, fields.sku), 120),
    name: asText(getPath(raw, fields.name), 255),
    description: asText(getPath(raw, fields.description), 2000),
    price: Math.max(0, asNumber(getPath(raw, fields.price))),
    stock: Math.max(0, Math.trunc(asNumber(getPath(raw, fields.stock)))),
    imageUrl: asText(getPath(raw, fields.imageUrl), 2000),
    variations: asVariations(getPath(raw, fields.variations)),
    updatedAt,
    status,
    tag,
    categoryId,
  };
}

function normalizeProducts(body, map, family = 'products') {
  return extractList(body, map, family)
    .map((raw) => normalizeProduct(raw, map, family))
    .filter((product) => product.externalId);
}

function normalizeCustomer(raw, map, family = 'customers') {
  const fields = getPath(map, `fields.${family}`) || {};
  return {
    externalId: asText(getPath(raw, fields.id), 120),
    name: asText(getPath(raw, fields.name), 255),
    phone: asText(getPath(raw, fields.phone), 60),
    document: asText(getPath(raw, fields.document), 40),
  };
}

function normalizeCustomers(body, map, family = 'customers') {
  return extractList(body, map, family)
    .map((raw) => normalizeCustomer(raw, map, family))
    .filter((customer) => customer.externalId && customer.name);
}

// Categorias vêm do ERP já em árvore (pai_id) ou com tipo pai/filho + nivel.
// O id do pai é preservado mesmo quando a categoria raiz aponta para si mesma.
function normalizeCategory(raw, map, family = 'categories') {
  const fields = getPath(map, `fields.${family}`) || {};
  const externalId = asText(getPath(raw, fields.id), 120);
  const parentId = asText(getPath(raw, fields.parentId), 120);
  return {
    externalId,
    name: asText(getPath(raw, fields.name), 255),
    description: asText(getPath(raw, fields.description), 2000),
    parentId: parentId === externalId ? '' : parentId,
    parentName: asText(getPath(raw, fields.parentName), 255),
    tipo: asText(getPath(raw, fields.tipo), 40),
    nivel: Math.max(1, Math.trunc(asNumber(getPath(raw, fields.nivel), 1))),
    empresaId: asText(getPath(raw, fields.empresaId), 120),
    relacaoWooCommerce: asText(getPath(raw, fields.relacaoWooCommerce), 120),
    relacaoLojaVirtual: asText(getPath(raw, fields.relacaoLojaVirtual), 120),
  };
}

function normalizeCategories(body, map, family = 'categories') {
  return extractList(body, map, family)
    .map((raw) => normalizeCategory(raw, map, family))
    .filter((category) => category.externalId && category.name);
}

function normalizeOrderStatus(raw, map, extra = {}, family = 'orders') {
  const fields = getPath(map, `fields.${family}`) || {};
  const rawStatus = asText(getPath(raw, fields.status), 80);
  return {
    externalId: asText(getPath(raw, fields.id), 120) || extra.externalId || '',
    externalKey: asText(getPath(raw, fields.externalKey), 120) || extra.externalKey || '',
    status: mapStatus(map, rawStatus),
    rawStatus,
    updatedAt: asText(getPath(raw, fields.updatedAt), 40),
    error: asText(getPath(raw, fields.error), 500),
  };
}

function normalizeOrderStatuses(body, map, family = 'orders') {
  return extractList(body, map, family).map((raw) => normalizeOrderStatus(raw, map, {}, family));
}

function mapStatus(map, rawStatus) {
  const statusMap = getPath(map, 'statusMap') || {};
  const key = String(rawStatus || '').toLowerCase().replace(/[\s-]+/g, '_');
  return statusMap[key] || statusMap[String(rawStatus || '').toLowerCase()] || asText(rawStatus, 80);
}

function roundCents(value) {
  return Math.round((Number(value) + Number.EPSILON) * 100) / 100;
}

function buildOrderPayload({ order, customer, items, map }) {
  // `items` já vem no formato interno: { productId, sku, name, quantity, unitPrice, discount }.
  const mappedItems = items.map((item) => ({
    sku: asText(item.sku, 120),
    description: asText(item.name, 255),
    quantity: Math.max(1, Math.trunc(asNumber(item.quantity, 1))),
    unit_price: roundCents(Math.max(0, asNumber(item.unitPrice))),
    discount_percent: Math.min(100, Math.max(0, asNumber(item.discount))),
    total: roundCents(
      Math.max(1, Math.trunc(asNumber(item.quantity, 1)))
      * roundCents(Math.max(0, asNumber(item.unitPrice)))
      * (1 - Math.min(100, Math.max(0, asNumber(item.discount))) / 100),
    ),
  }));
  const payloadFields = getPath(map, 'fields.orderPayload') || {};
  const deliveryFields = payloadFields.deliveryFields || {};
  const fulfillment = order.fulfillment === 'entrega' ? 'entrega' : 'retirada';
  const delivery = fulfillment === 'entrega' ? {
    [deliveryFields.street || 'street']: asText(order.delivery?.street, 160),
    [deliveryFields.number || 'number']: asText(order.delivery?.number, 20),
    [deliveryFields.neighborhood || 'neighborhood']: asText(order.delivery?.neighborhood, 120),
    [deliveryFields.complement || 'complement']: asText(order.delivery?.complement, 160),
    [deliveryFields.recipientName || 'recipient_name']: asText(order.delivery?.recipientName, 160),
    [deliveryFields.anonymous || 'anonymous']: Boolean(order.delivery?.anonymous),
  } : null;

  return {
    external_key: asText(order.externalKey, 120),
    customer: {
      id: asText(customer?.externalId, 120),
      name: asText(customer?.name, 255),
      document: asText(customer?.document, 40),
      phone: asText(customer?.phone, 60),
    },
    items: mappedItems,
    notes: asText(order.notes, 2000),
    total: roundCents(mappedItems.reduce((sum, item) => sum + item.total, 0)),
    conversation_key: asText(order.conversationKey, 512),
    contact_name: asText(order.contactName, 255),
    [payloadFields.fulfillment || 'fulfillment']: fulfillment,
    [payloadFields.delivery || 'delivery']: delivery,
    [payloadFields.cardMessage || 'card_message']: order.cardMessageEnabled
      ? asText(order.cardMessage, 500)
      : '',
  };
}

function getErrorMessage(body) {
  if (!body || typeof body !== 'object') return '';
  return asText(body.error || body.message || body.error_message, 500);
}

module.exports = {
  buildOrderPayload,
  extractList,
  getErrorMessage,
  getPath,
  mapStatus,
  normalizeCategory,
  normalizeCategories,
  normalizeCustomer,
  normalizeCustomers,
  normalizeOrderStatus,
  normalizeOrderStatuses,
  normalizeProduct,
  normalizeProducts,
  resolveEndpoint,
  resolvePlaceholders,
  roundCents,
};
