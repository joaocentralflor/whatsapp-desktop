'use strict';

// Configuração das chamadas de API por tarefa.
// Nada aqui fala com Electron, HTTP ou banco: o módulo apenas descreve as
// tarefas existentes, valida o que o usuário configurou e compila um "mapa
// efetivo" no formato que adapter.js e http-client.js já consomem.

const { getPath } = require('./adapter');

const SETTINGS_KEY = 'api_tasks';
const CONFIG_VERSION = 1;

// Tarefas executadas pelo módulo. Cada chamada é configurável na tela de API.
const TASK_DEFINITIONS = [
  { id: 'test', label: 'Testar conexão', group: 'Conexão', endpoint: 'test', family: '', request: false },
  { id: 'products', label: 'Buscar produtos', group: 'Produtos', endpoint: 'products', family: 'products', request: false },
  { id: 'categories', label: 'Buscar categorias', group: 'Produtos', endpoint: 'categories', family: 'categories', request: false },
  { id: 'product', label: 'Buscar produto por código', group: 'Produtos', endpoint: 'product', family: 'products', request: false },
  { id: 'productImage', label: 'Baixar foto do produto', group: 'Produtos', endpoint: 'productImage', family: '', request: false, binary: true },
  { id: 'customers', label: 'Buscar contatos/clientes', group: 'Contatos', endpoint: 'customers', family: 'customers', request: false },
  { id: 'orders', label: 'Enviar pedido', group: 'Pedidos', endpoint: 'orders', family: 'orders', request: true, write: true },
  { id: 'orderByKey', label: 'Consultar pedido por chave', group: 'Pedidos', endpoint: 'orderByKey', family: 'orders', request: false },
  { id: 'order', label: 'Buscar pedido por código', group: 'Pedidos', endpoint: 'order', family: 'orders', request: false },
  { id: 'orderStatuses', label: 'Buscar status dos pedidos', group: 'Pedidos', endpoint: 'orderStatuses', family: 'orders', request: false },
  { id: 'orderCancel', label: 'Cancelar pedido', group: 'Pedidos', endpoint: 'orderCancel', family: '', request: false, write: true },
];

// Campos do app que podem receber dados da resposta do ERP.
const RESPONSE_FIELDS = {
  products: [
    ['externalId', 'ID no ERP'], ['sku', 'Código / SKU'], ['name', 'Nome'],
    ['description', 'Descrição'], ['price', 'Preço'], ['stock', 'Estoque'],
    ['imageUrl', 'URL da foto'], ['variations', 'Variações'], ['updatedAt', 'Atualizado em'],
    ['status', 'Status'], ['tag', 'Tag'], ['categoryId', 'Categoria (ID)'],
  ],
  categories: [
    ['externalId', 'ID no ERP'], ['name', 'Nome'], ['description', 'Descrição'],
    ['parentId', 'ID da categoria pai'], ['parentName', 'Nome da categoria pai'],
    ['tipo', 'Tipo (pai/filho)'], ['nivel', 'Nível'],
    ['empresaId', 'ID da empresa'], ['relacaoWooCommerce', 'Relação WooCommerce'],
    ['relacaoLojaVirtual', 'Relação loja virtual'],
  ],
  customers: [
    ['externalId', 'ID no ERP'], ['name', 'Nome'], ['phone', 'Telefone'], ['document', 'CPF / CNPJ'],
  ],
  orders: [
    ['externalId', 'ID no ERP'], ['externalKey', 'Chave externa'], ['status', 'Status'],
    ['updatedAt', 'Atualizado em'], ['error', 'Mensagem de erro'], ['customerId', 'ID do cliente'],
  ],
};

// Campos internos do pedido que podem ser vinculados a campos da requisição.
// Nomes amigáveis da tela → chaves usadas no field-map/adaptador.
const FIELD_ALIASES = {
  products: { externalId: 'id' },
  categories: { externalId: 'id' },
  customers: { externalId: 'id' },
  orders: {
    externalId: 'id',
    externalKey: 'external_key',
    updatedAt: 'updated_at',
    customerId: 'customer_id',
  },
};

function mapKeyFor(family, target) {
  return (FIELD_ALIASES[family] || {})[target] || target;
}

const REQUEST_FIELDS = [
  ['external_key', 'Chave do pedido'],
  ['customer.id', 'ID do cliente'], ['customer.name', 'Nome do cliente'],
  ['customer.document', 'Documento do cliente'], ['customer.phone', 'Telefone do cliente'],
  ['items', 'Lista de itens (array)'],
  ['items[].sku', 'SKU de cada item'], ['items[].description', 'Descrição de cada item'],
  ['items[].quantity', 'Quantidade de cada item'], ['items[].unit_price', 'Preço unitário'],
  ['items[].discount_percent', 'Desconto de cada item'], ['items[].total', 'Total de cada item'],
  ['notes', 'Observações'], ['total', 'Total do pedido'],
  ['conversation_key', 'Chave da conversa'], ['contact_name', 'Nome do contato'],
  ['fulfillment', 'Retirada / entrega'], ['delivery', 'Endereço (objeto)'],
  ['delivery.street', 'Rua'], ['delivery.number', 'Número'],
  ['delivery.neighborhood', 'Bairro'], ['delivery.complement', 'Complemento'],
  ['delivery.recipient_name', 'Recebedor'], ['delivery.anonymous', 'Envio anônimo'],
  ['card_message', 'Mensagem para o cartão'],
];

// Mapeamento padrão: produz exatamente o payload que o app já envia hoje.
const DEFAULT_REQUEST_MAPPINGS = [
  ['external_key', 'external_key'],
  ['customer.id', 'customer.id'],
  ['customer.name', 'customer.name'],
  ['customer.document', 'customer.document'],
  ['customer.phone', 'customer.phone'],
  ['items', 'items'],
  ['notes', 'notes'],
  ['total', 'total'],
  ['conversation_key', 'conversation_key'],
  ['contact_name', 'contact_name'],
  ['fulfillment', 'fulfillment'],
  ['delivery', 'delivery'],
  ['card_message', 'card_message'],
].map(([appField, target]) => ({ appField, target }));

function definition(taskId) {
  return TASK_DEFINITIONS.find((item) => item.id === taskId) || null;
}

function safeText(value, max = 255) {
  if (value === undefined || value === null) return '';
  return String(value).slice(0, max);
}

function fieldName(value, max = 120) {
  return safeText(value, max).trim().replace(/[^A-Za-z0-9_.\-[\]]/g, '');
}

function normalizePairs(value, { max = 20, nameMax = 120, valueMax = 500, strictName = false } = {}) {
  if (!Array.isArray(value)) return [];
  const result = [];
  const names = new Set();
  for (const pair of value.slice(0, max)) {
    if (!pair || typeof pair !== 'object' || Array.isArray(pair)) continue;
    const name = strictName ? fieldName(pair.name, nameMax) : safeText(pair.name, nameMax).trim();
    const pairValue = safeText(pair.value, valueMax);
    if (!name || names.has(name)) continue;
    names.add(name);
    result.push({ name, value: pairValue });
  }
  return result;
}

function normalizeMappings(value, kind, family) {
  if (!Array.isArray(value)) return [];
  const allowed = new Set(kind === 'response'
    ? (RESPONSE_FIELDS[family] || []).map(([key]) => key)
    : REQUEST_FIELDS.map(([key]) => key));
  const result = [];
  const targets = new Set();
  for (const item of value.slice(0, 80)) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const source = fieldName(kind === 'response' ? item.source : item.appField, 200);
    const target = fieldName(kind === 'response' ? item.target : item.target, 200);
    if (!source || !target || targets.has(target)) continue;
    if (kind === 'response' && !allowed.has(target)) continue;
    if (kind === 'request' && !allowed.has(source)) continue;
    targets.add(target);
    result.push(kind === 'response'
      ? { source, target }
      : { appField: source, target });
  }
  return result;
}

// Configuração inicial de uma tarefa, derivada do mapa de campos atual.
function defaultTaskConfig(taskId, map) {
  const def = definition(taskId);
  if (!def) throw new Error(`Tarefa "${taskId}" desconhecida.`);
  const endpoint = getPath(map, `endpoints.${def.endpoint}`) || {};
  const fields = def.family ? (getPath(map, `fields.${def.family}`) || {}) : {};
  const mappings = def.family
    ? (RESPONSE_FIELDS[def.family] || [])
      .filter(([target]) => fields[mapKeyFor(def.family, target)] !== undefined)
      .map(([target]) => ({
        source: safeText(fields[mapKeyFor(def.family, target)], 200), target,
      }))
    : [];
  return {
    id: taskId,
    enabled: true,
    method: safeText(endpoint.method || 'GET', 10).toUpperCase(),
    path: safeText(endpoint.path || '/', 500),
    responseType: endpoint.responseType === 'binary' ? 'binary' : 'json',
    idempotency: Boolean(endpoint.idempotency),
    updatedAfterParam: safeText(endpoint.updatedAfterParam, 120),
    searchParam: safeText(endpoint.searchParam, 120),
    limitParam: safeText(endpoint.limitParam, 120),
    limit: Number(endpoint.limit) || 0,
    query: [],
    headers: [],
    responseListPath: safeText(fields.list, 200),
    mappings,
    requestMappings: def.request ? DEFAULT_REQUEST_MAPPINGS.map((item) => ({ ...item })) : [],
  };
}

// Valida e limita tudo o que vem do renderer antes de persistir.
function normalizeTaskConfig(taskId, input, map) {
  const def = definition(taskId);
  if (!def) throw new Error('Tarefa desconhecida.');
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new Error('Configuração de tarefa inválida.');
  }
  const base = defaultTaskConfig(taskId, map);
  const method = safeText(input.method || base.method, 10).toUpperCase();
  if (!['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) {
    throw new Error('Método HTTP inválido.');
  }
  const rawPath = safeText(input.path === undefined ? base.path : input.path, 500).trim();
  if (!rawPath.startsWith('/') || /^\/\//.test(rawPath) || /[?#]/.test(rawPath)) {
    throw new Error('O caminho deve começar com "/" e não pode conter "?" ou "#".');
  }
  const limit = Number(input.limit === undefined ? base.limit : input.limit);
  if (!Number.isFinite(limit) || limit < 0 || limit > 10000) {
    throw new Error('Limite de registros inválido.');
  }
  const headers = normalizePairs(
    input.headers === undefined ? base.headers : input.headers,
    { strictName: true },
  );
  for (const header of headers) {
    if (/^(host|content-length|connection|transfer-encoding|authorization)$/i.test(header.name)) {
      throw new Error(`O cabeçalho "${header.name}" não pode ser configurado.`);
    }
  }
  return {
    id: taskId,
    enabled: input.enabled === undefined ? base.enabled : Boolean(input.enabled),
    method,
    path: rawPath,
    responseType: input.responseType === undefined ? base.responseType
      : (input.responseType === 'binary' && def.binary ? 'binary' : 'json'),
    idempotency: input.idempotency === undefined
      ? base.idempotency : (Boolean(input.idempotency) && def.id === 'orders'),
    updatedAfterParam: input.updatedAfterParam === undefined
      ? base.updatedAfterParam : fieldName(input.updatedAfterParam, 120),
    searchParam: input.searchParam === undefined
      ? base.searchParam : fieldName(input.searchParam, 120),
    limitParam: input.limitParam === undefined
      ? base.limitParam : fieldName(input.limitParam, 120),
    limit: Math.trunc(limit),
    query: normalizePairs(input.query === undefined ? base.query : input.query),
    headers,
    responseListPath: input.responseListPath === undefined
      ? base.responseListPath : fieldName(input.responseListPath, 200),
    mappings: normalizeMappings(
      input.mappings === undefined ? base.mappings : input.mappings, 'response', def.family,
    ),
    requestMappings: def.request
      ? normalizeMappings(
        input.requestMappings === undefined ? base.requestMappings : input.requestMappings,
        'request', '',
      )
      : [],
  };
}

// Lê o JSON persistido. Configurações ausentes caem no padrão do field-map.
function readStoredTasks(raw) {
  if (!raw) return {};
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return {};
  }
  if (!parsed || parsed.version !== CONFIG_VERSION || !parsed.tasks
    || typeof parsed.tasks !== 'object' || Array.isArray(parsed.tasks)) return {};
  const result = {};
  for (const [taskId, config] of Object.entries(parsed.tasks)) {
    if (!definition(taskId)) continue;
    result[taskId] = config;
  }
  return result;
}

function stringifyStoredTasks(tasks) {
  return JSON.stringify({ version: CONFIG_VERSION, tasks: tasks || {} });
}

// Lista completa para a interface: padrão + sobrescritas salvas.
function listTaskConfigs(baseMap, storedTasks) {
  return TASK_DEFINITIONS.map((def) => {
    const base = defaultTaskConfig(def.id, baseMap);
    const saved = storedTasks[def.id];
    return {
      ...base,
      ...(saved || {}),
      id: def.id,
      label: def.label,
      group: def.group,
      request: Boolean(def.request),
      write: Boolean(def.write),
      binary: Boolean(def.binary),
      edited: Boolean(saved),
    };
  });
}

// Compila as sobrescritas para o formato consumido pelo adaptador/cliente.
// Cada tarefa editada ganha uma família de campos própria, para que editar
// "Buscar produtos" não altere "Buscar produto por código", por exemplo.
function buildEffectiveMap(baseMap, storedTasks) {
  const effective = JSON.parse(JSON.stringify(baseMap));
  for (const def of TASK_DEFINITIONS) {
    const saved = storedTasks[def.id];
    if (saved && saved.enabled === false) {
      const endpoint = effective.endpoints[def.endpoint];
      if (endpoint) endpoint.disabled = true;
      continue;
    }
    if (!saved) continue;
    const endpoint = effective.endpoints[def.endpoint] || (effective.endpoints[def.endpoint] = {});
    endpoint.method = saved.method || endpoint.method;
    endpoint.path = saved.path || endpoint.path;
    endpoint.responseType = saved.responseType || 'json';
    endpoint.idempotency = Boolean(saved.idempotency);
    endpoint.query = (saved.query || []).reduce((acc, pair) => {
      acc[pair.name] = pair.value;
      return acc;
    }, {});
    endpoint.headers = (saved.headers || []).reduce((acc, pair) => {
      acc[pair.name] = pair.value;
      return acc;
    }, {});
    endpoint.updatedAfterParam = saved.updatedAfterParam || '';
    endpoint.searchParam = saved.searchParam || '';
    endpoint.limitParam = saved.limitParam || '';
    endpoint.limit = Number(saved.limit) || 0;
    if (def.family) {
      const family = effective.fields[`${def.family}__${def.id}`]
        || (effective.fields[`${def.family}__${def.id}`] = {});
      family.list = saved.responseListPath || '';
      for (const mapping of saved.mappings || []) {
        family[mapping.target] = mapping.source;
        const alias = mapKeyFor(def.family, mapping.target);
        if (alias !== mapping.target) family[alias] = mapping.source;
      }
    }
  }
  return effective;
}

function familyFor(taskId, storedTasks) {
  const def = definition(taskId);
  if (!def || !def.family) return '';
  return storedTasks[taskId] ? `${def.family}__${taskId}` : def.family;
}

function requestMappingsFor(taskId, storedTasks) {
  if (taskId !== 'orders') return [];
  const saved = storedTasks[taskId];
  return saved ? (saved.requestMappings || []) : DEFAULT_REQUEST_MAPPINGS;
}

function readPath(object, path) {
  if (!path) return object;
  let current = object;
  const parts = String(path).split('.');
  for (let index = 0; index < parts.length; index += 1) {
    let part = parts[index];
    const isArray = part.endsWith('[]');
    if (isArray) part = part.slice(0, -2);
    if (current === undefined || current === null) return undefined;
    if (isArray) {
      const value = current[part];
      if (!Array.isArray(value)) return undefined;
      const rest = parts.slice(index + 1).join('.');
      return value.map((item) => (rest ? readPath(item, rest) : item));
    }
    current = current[part];
  }
  return current;
}

function writePath(target, path, value) {
  const parts = String(path).split('.');
  let cursor = target;
  for (let index = 0; index < parts.length; index += 1) {
    let part = parts[index];
    const isArray = part.endsWith('[]');
    if (isArray) part = part.slice(0, -2);
    const rest = parts.slice(index + 1).join('.');
    if (isArray) {
      if (!Array.isArray(cursor[part])) cursor[part] = [];
      const values = Array.isArray(value) ? value : [value];
      values.forEach((item, position) => {
        if (!cursor[part][position] || typeof cursor[part][position] !== 'object') {
          cursor[part][position] = {};
        }
        if (rest) writePath(cursor[part][position], rest, item);
        else cursor[part][position] = item;
      });
      return;
    }
    if (rest) {
      if (!cursor[part] || typeof cursor[part] !== 'object' || Array.isArray(cursor[part])) {
        cursor[part] = {};
      }
      cursor = cursor[part];
    } else {
      cursor[part] = value;
    }
  }
}

// Reescreve o payload do pedido usando apenas os vínculos configurados.
function transformByMappings(payload, mappings) {
  if (!Array.isArray(mappings) || !mappings.length) return payload;
  const result = {};
  for (const mapping of mappings) {
    const value = readPath(payload, mapping.appField);
    if (value === undefined) continue;
    writePath(result, mapping.target, value);
  }
  return result;
}

module.exports = {
  CONFIG_VERSION,
  DEFAULT_REQUEST_MAPPINGS,
  REQUEST_FIELDS,
  RESPONSE_FIELDS,
  SETTINGS_KEY,
  TASK_DEFINITIONS,
  buildEffectiveMap,
  defaultTaskConfig,
  definition,
  familyFor,
  listTaskConfigs,
  normalizeTaskConfig,
  readPath,
  readStoredTasks,
  requestMappingsFor,
  stringifyStoredTasks,
  transformByMappings,
  writePath,
};
