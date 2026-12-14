'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { orderTotal } = require('./order-totals');

// Ordenações permitidas para a lista de produtos. Nunca interpolar o valor
// recebido diretamente na SQL: apenas chaves conhecidas viram cláusula ORDER BY.
const PRODUCT_SORTS = {
  'price-desc': 'price DESC, name COLLATE NOCASE ASC',
  'price-asc': 'price ASC, name COLLATE NOCASE ASC',
  'name-asc': 'name COLLATE NOCASE ASC',
};

function parseJson(value, fallback) {
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
}

function productFromRow(row) {
  if (!row) return null;
  return {
    externalId: row.external_id,
    sku: row.sku,
    name: row.name,
    description: row.description,
    price: row.price,
    stock: row.stock,
    imageUrl: row.image_url,
    variations: parseJson(row.variations_json, []),
    updatedAt: row.updated_at,
    syncedAt: row.synced_at,
    imageCached: Boolean(row.image_cached),
    status: row.status === 1,
    tag: row.tag || '',
    categoryId: row.category_id || '',
  };
}

function orderFromRow(row) {
  if (!row) return null;
  const customer = parseJson(row.customer_json, null);
  const items = parseJson(row.items_json, []);
  return {
    id: row.id,
    externalId: row.external_id,
    externalKey: row.external_key,
    accountId: row.account_id,
    conversationKey: row.conversation_key,
    contactName: row.contact_name,
    customer,
    status: row.status,
    syncStatus: row.sync_status,
    erpStatus: row.erp_status,
    items,
    notes: row.notes,
    error: row.error,
    attempts: row.attempts,
    nextAttemptAt: row.next_attempt_at,
    fulfillment: row.fulfillment === 'entrega' ? 'entrega' : 'retirada',
    delivery: parseJson(row.delivery_json, {}),
    cardMessageEnabled: Boolean(row.card_message_enabled),
    cardMessage: row.card_message || '',
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    sentAt: row.sent_at,
    total: orderTotal(items),
  };
}

function createRepository({
  queryAll,
  queryOne,
  execute,
  mediaRoot = '',
  fsImpl = fs,
  pathImpl = path,
}) {
  const photoDir = mediaRoot ? pathImpl.join(mediaRoot, 'photos') : '';
  const cardDir = mediaRoot ? pathImpl.join(mediaRoot, 'cards') : '';

  function ensureDir(dir) {
    if (!dir) return;
    try { fsImpl.mkdirSync(dir, { recursive: true }); } catch {}
  }

  function safeName(name) {
    return String(name || '').replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 180) || 'file';
  }

  function writeMediaFile(dir, fileName, buffer) {
    if (!dir) return '';
    ensureDir(dir);
    const safe = safeName(fileName);
    const target = pathImpl.join(dir, safe);
    fsImpl.writeFileSync(target, buffer);
    return safe;
  }

  function readMediaBase64(dir, fileName) {
    if (!dir || !fileName) return '';
    try {
      return fsImpl.readFileSync(pathImpl.join(dir, safeName(fileName))).toString('base64');
    } catch {
      return '';
    }
  }

  function deleteMediaFile(dir, fileName) {
    if (!dir || !fileName) return;
    try { fsImpl.unlinkSync(pathImpl.join(dir, safeName(fileName))); } catch {}
  }
  function transaction(fn) {
    execute('BEGIN');
    try {
      const result = fn();
      execute('COMMIT');
      return result;
    } catch (error) {
      try { execute('ROLLBACK'); } catch {}
      throw error;
    }
  }

  function getSetting(key, fallback = '') {
    const row = queryOne('SELECT value FROM erp_settings WHERE key = ?', [key]);
    return row ? row.value : fallback;
  }

  function setSetting(key, value) {
    execute(
      'INSERT INTO erp_settings (key, value) VALUES (?, ?) '
      + 'ON CONFLICT(key) DO UPDATE SET value = excluded.value',
      [key, String(value ?? '')],
    );
  }

  function getSettings() {
    const rows = queryAll('SELECT key, value FROM erp_settings');
    return rows.reduce((settings, row) => {
      settings[row.key] = row.value;
      return settings;
    }, {});
  }

  function upsertProduct(product, syncedAt) {
    const status = product.status === false ? 0 : 1;
    const tag = product.tag || '';
    const categoryId = product.categoryId || '';
    execute(
      'INSERT INTO erp_products '
      + '(external_id, sku, name, description, price, stock, image_url, variations_json, '
      + 'updated_at, synced_at, image_cached, status, tag, category_id) '
      + 'VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?) '
      + 'ON CONFLICT(external_id) DO UPDATE SET sku = excluded.sku, name = excluded.name, '
      + 'description = excluded.description, price = excluded.price, stock = excluded.stock, '
      + 'image_url = excluded.image_url, variations_json = excluded.variations_json, '
      + 'updated_at = excluded.updated_at, synced_at = excluded.synced_at, '
      + 'image_cached = CASE WHEN erp_products.image_url = excluded.image_url '
      + 'THEN erp_products.image_cached ELSE 0 END, '
      + 'status = excluded.status, tag = excluded.tag, category_id = excluded.category_id',
      [
        product.externalId, product.sku, product.name, product.description, product.price,
        product.stock, product.imageUrl, JSON.stringify(product.variations || []),
        product.updatedAt, syncedAt, status, tag, categoryId,
      ],
    );
  }

  function getProduct(externalId) {
    return productFromRow(queryOne('SELECT * FROM erp_products WHERE external_id = ?', [externalId]));
  }

  // Busca exata por SKU (case-insensitive), usada na leitura do código do card.
  function getProductBySku(sku) {
    const term = String(sku || '').trim().slice(0, 120);
    if (!term) return null;
    return productFromRow(queryOne(
      'SELECT * FROM erp_products WHERE LOWER(sku) = LOWER(?) LIMIT 1',
      [term],
    ));
  }

  function categoryRows() {
    return queryAll('SELECT * FROM erp_categories').map((row) => ({
      externalId: row.external_id,
      name: row.name || '',
      description: row.description || '',
      parentId: row.parent_id || '',
      parentName: row.parent_name || '',
      tipo: row.tipo || '',
      nivel: Math.max(1, Number(row.nivel) || 1),
      empresaId: row.empresa_id || '',
      relacaoWooCommerce: row.relacao_woocommerce || '',
      relacaoLojaVirtual: row.relacao_loja_virtual || '',
    }));
  }

  // IDs da categoria e de todos os descendentes. Categorias raiz podem repetir
  // o próprio id como pai; isso é tratado como "sem pai" para evitar ciclos.
  function descendantCategoryIds(rootId, rows = categoryRows()) {
    const id = String(rootId || '');
    if (!id) return [];
    const byId = new Map(rows.map((row) => [row.externalId, row]));
    const children = new Map();
    for (const row of rows) {
      if (!row.parentId || row.parentId === row.externalId || !byId.has(row.parentId)) continue;
      if (!children.has(row.parentId)) children.set(row.parentId, []);
      children.get(row.parentId).push(row.externalId);
    }
    const seen = new Set();
    const queue = [id];
    while (queue.length) {
      const current = queue.shift();
      if (seen.has(current)) continue;
      seen.add(current);
      for (const child of children.get(current) || []) if (!seen.has(child)) queue.push(child);
    }
    return [...seen];
  }

  // Condições compartilhadas pela listagem, contagem e contagens de tags/categorias.
  // withImage: 'all' | 'yes' (tem foto do produto baixada/cacheada) | 'no' (sem foto baixada).
  // withCard: 'all' | 'yes' (card gerado) | 'no' (card ausente).
  // category: id da categoria; inclui os descendentes (filtro em arvore) por padrao.
  // categoryDirect: quando true, filtra apenas produtos diretamente na categoria.
  function productConditions({
    search = '', filter = 'all', status = 'active', tag = '', category = '',
    withImage = 'all', withCard = 'all', minPrice = null, maxPrice = null,
    categoryDirect = false,
  } = {}) {
    const terms = String(search || '').trim().toLowerCase().slice(0, 120).split(/\s+/).filter(Boolean);
    const conditions = [];
    const params = [];
    for (const term of terms) {
      conditions.push('(LOWER(name) LIKE ? OR LOWER(sku) LIKE ?)');
      params.push(`%${term}%`, `%${term}%`);
    }
    // 'available' ("Com estoque") agrupa estoque normal e baixo: qualquer produto com estoque.
    if (filter === 'available') conditions.push('stock > 0');
    if (filter === 'low') conditions.push('stock > 0 AND stock <= 5');
    if (filter === 'zero') conditions.push('stock = 0');
    if (status === 'active') conditions.push('status = 1');
    if (status === 'inactive') conditions.push('status = 0');
    if (tag) {
      conditions.push('tag = ?');
      params.push(tag);
    }
    if (category) {
      if (categoryDirect) {
        conditions.push('category_id = ?');
        params.push(category);
      } else {
        const ids = descendantCategoryIds(category).slice(0, 500);
        conditions.push(ids.length
          ? `category_id IN (${ids.map(() => '?').join(', ')})`
          : '1 = 0');
        params.push(...ids);
      }
    }
    if (withImage === 'yes') conditions.push('image_cached = 1');
    if (withImage === 'no') conditions.push('image_cached = 0');
    if (withCard === 'yes') {
      conditions.push(
        'EXISTS (SELECT 1 FROM erp_product_cards '
        + 'WHERE erp_product_cards.external_id = erp_products.external_id)',
      );
    }
    if (withCard === 'no') {
      conditions.push(
        'NOT EXISTS (SELECT 1 FROM erp_product_cards '
        + 'WHERE erp_product_cards.external_id = erp_products.external_id)',
      );
    }
    if (minPrice !== null && Number.isFinite(Number(minPrice))) {
      conditions.push('price >= ?');
      params.push(Number(minPrice));
    }
    if (maxPrice !== null && Number.isFinite(Number(maxPrice))) {
      conditions.push('price <= ?');
      params.push(Number(maxPrice));
    }
    return { where: conditions.length ? `WHERE ${conditions.join(' AND ')}` : '', params };
  }

  function listProducts({
    search = '', filter = 'all', status = 'active', tag = '', category = '',
    withImage = 'all', withCard = 'all', minPrice = null, maxPrice = null,
    sort = 'name-asc', limit = 50, offset = 0, categoryDirect = false,
  } = {}) {
    const { where, params } = productConditions({
      search, filter, status, tag, category, withImage, withCard, minPrice, maxPrice, categoryDirect,
    });
    const safeLimit = Math.min(200, Math.max(1, Number(limit) || 50));
    const safeOffset = Math.max(0, Number(offset) || 0);
    const orderBy = PRODUCT_SORTS[sort] || PRODUCT_SORTS['name-asc'];
    const rows = queryAll(
      `SELECT * FROM erp_products ${where} ORDER BY ${orderBy} LIMIT ? OFFSET ?`,
      [...params, safeLimit, safeOffset],
    );
    return rows.map(productFromRow);
  }

  function countProducts({
    search = '', filter = 'all', status = 'active', tag = '', category = '',
    withImage = 'all', withCard = 'all', minPrice = null, maxPrice = null,
    categoryDirect = false,
  } = {}) {
    const { where, params } = productConditions({
      search, filter, status, tag, category, withImage, withCard, minPrice, maxPrice, categoryDirect,
    });
    return queryOne(`SELECT COUNT(*) AS count FROM erp_products ${where}`, params)?.count || 0;
  }

  function getTagCounts({
    search = '', filter = 'all', status = 'active', withImage = 'all', withCard = 'all',
    minPrice = null, maxPrice = null,
  } = {}) {
    const { where, params } = productConditions({
      search, filter, status, withImage, withCard, minPrice, maxPrice,
    });
    const rows = queryAll(
      `WITH filtered AS (`
      + `SELECT external_id, name, TRIM(tag) AS tag FROM erp_products ${where}`
      + `), ranked AS (`
      + `SELECT external_id, tag, ROW_NUMBER() OVER (`
      + `PARTITION BY tag ORDER BY name COLLATE NOCASE ASC, external_id ASC`
      + `) AS tag_row FROM filtered WHERE tag <> ''`
      + `) SELECT tag, COUNT(*) AS count, `
      + `MAX(CASE WHEN tag_row = 1 THEN external_id END) AS firstProductId `
      + `FROM ranked GROUP BY tag ORDER BY count DESC, tag ASC`,
      params,
    );
    return rows.map((row) => ({
      tag: row.tag || '',
      count: row.count,
      firstProductId: row.firstProductId || '',
    }));
  }

  function upsertCategory(category, syncedAt) {
    execute(
      'INSERT INTO erp_categories '
      + '(external_id, name, description, parent_id, parent_name, tipo, nivel, empresa_id, '
      + 'relacao_woocommerce, relacao_loja_virtual, synced_at) '
      + 'VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) '
      + 'ON CONFLICT(external_id) DO UPDATE SET name = excluded.name, '
      + 'description = excluded.description, parent_id = excluded.parent_id, '
      + 'parent_name = excluded.parent_name, tipo = excluded.tipo, nivel = excluded.nivel, '
      + 'empresa_id = excluded.empresa_id, '
      + 'relacao_woocommerce = excluded.relacao_woocommerce, '
      + 'relacao_loja_virtual = excluded.relacao_loja_virtual, synced_at = excluded.synced_at',
      [
        category.externalId, category.name, category.description, category.parentId,
        category.parentName, category.tipo, category.nivel, category.empresaId,
        category.relacaoWooCommerce, category.relacaoLojaVirtual, syncedAt,
      ],
    );
  }

  // A sincronização substitui a árvore inteira: o ERP é a fonte da verdade.
  function replaceCategories(categories, syncedAt) {
    const items = Array.isArray(categories) ? categories : [];
    const run = () => {
      execute('DELETE FROM erp_categories');
      for (const category of items) {
        if (category?.externalId) upsertCategory(category, syncedAt);
      }
      return items.length;
    };
    return transaction(run);
  }

  // Árvore de categorias com a quantidade de produtos de cada galho (incluindo
  // os descendentes) e o id do primeiro produto para a miniatura do card.
  function getCategoryTree({
    search = '', filter = 'all', status = 'active', withImage = 'all', withCard = 'all',
    minPrice = null, maxPrice = null,
  } = {}) {
    const rows = categoryRows();
    const { where, params } = productConditions({
      search, filter, status, withImage, withCard, minPrice, maxPrice,
    });
    const products = queryAll(
      `SELECT external_id, category_id, name FROM erp_products ${where} `
      + 'ORDER BY name COLLATE NOCASE ASC, external_id ASC',
      params,
    );
    const byId = new Map(rows.map((row) => [row.externalId, row]));
    const children = new Map();
    const roots = [];
    for (const row of rows) {
      if (row.parentId && row.parentId !== row.externalId && byId.has(row.parentId)) {
        if (!children.has(row.parentId)) children.set(row.parentId, []);
        children.get(row.parentId).push(row.externalId);
      } else {
        roots.push(row.externalId);
      }
    }
    const sortNodes = (ids) => ids.sort((a, b) => (
      (byId.get(a)?.nivel || 1) - (byId.get(b)?.nivel || 1)
      || (byId.get(a)?.name || '').localeCompare(byId.get(b)?.name || '', 'pt-BR')
    ));

    const visited = new Set();
    const build = (id, depth) => {
      if (visited.has(id)) return null;
      visited.add(id);
      const row = byId.get(id);
      if (!row) return null;
      const ids = new Set(descendantCategoryIds(id, rows));
      const matching = products.filter((product) => ids.has(product.category_id || ''));
      return {
        id: row.externalId,
        name: row.name,
        description: row.description,
        parentId: row.parentId,
        parentName: row.parentName,
        tipo: row.tipo,
        nivel: row.nivel || depth + 1,
        empresaId: row.empresaId,
        relacaoWooCommerce: row.relacaoWooCommerce,
        relacaoLojaVirtual: row.relacaoLojaVirtual,
        count: matching.length,
        directCount: products.filter((product) => product.category_id === row.externalId).length,
        firstProductId: matching[0]?.external_id || '',
        depth,
        children: sortNodes([...(children.get(id) || [])])
          .map((childId) => build(childId, depth + 1))
          .filter(Boolean),
      };
    };

    return sortNodes(roots).map((id) => build(id, 0)).filter(Boolean);
  }

  function upsertCustomer(customer, syncedAt) {
    execute(
      'INSERT INTO erp_customers (external_id, name, phone, document, synced_at) '
      + 'VALUES (?, ?, ?, ?, ?) ON CONFLICT(external_id) DO UPDATE SET name = excluded.name, '
      + 'phone = excluded.phone, document = excluded.document, synced_at = excluded.synced_at',
      [customer.externalId, customer.name, customer.phone, customer.document, syncedAt],
    );
  }

  function searchCachedCustomers(query, limit = 20) {
    const term = `%${String(query || '').toLowerCase().slice(0, 80)}%`;
    return queryAll(
      'SELECT * FROM erp_customers WHERE LOWER(name) LIKE ? OR LOWER(phone) LIKE ? '
      + 'OR LOWER(document) LIKE ? ORDER BY name ASC LIMIT ?',
      [term, term, term, limit],
    ).map((row) => ({
      externalId: row.external_id,
      name: row.name,
      phone: row.phone,
      document: row.document,
    }));
  }

  function nextOrderId() {
    const rows = queryAll("SELECT id FROM erp_orders WHERE id LIKE 'L-%'");
    const biggest = rows.reduce((max, row) => {
      const number = Number(String(row.id).slice(2));
      return Number.isFinite(number) ? Math.max(max, number) : max;
    }, 7);
    return `L-${String(biggest + 1).padStart(4, '0')}`;
  }

  function getOrder(id) {
    return orderFromRow(queryOne('SELECT * FROM erp_orders WHERE id = ?', [id]));
  }

  function getOrderByKey(key) {
    return orderFromRow(queryOne('SELECT * FROM erp_orders WHERE external_key = ?', [key]));
  }

  function saveOrder(order) {
    execute(
      'INSERT INTO erp_orders '
      + '(id, external_id, external_key, account_id, conversation_key, contact_name, customer_id, '
      + 'customer_json, status, sync_status, erp_status, items_json, notes, error, attempts, '
      + 'next_attempt_at, fulfillment, delivery_json, card_message_enabled, card_message, '
      + 'created_at, updated_at, sent_at) '
      + 'VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) '
      + 'ON CONFLICT(id) DO UPDATE SET external_id = excluded.external_id, '
      + 'external_key = excluded.external_key, customer_id = excluded.customer_id, '
      + 'customer_json = excluded.customer_json, status = excluded.status, '
      + 'sync_status = excluded.sync_status, erp_status = excluded.erp_status, '
      + 'items_json = excluded.items_json, notes = excluded.notes, error = excluded.error, '
      + 'attempts = excluded.attempts, next_attempt_at = excluded.next_attempt_at, '
      + 'fulfillment = excluded.fulfillment, delivery_json = excluded.delivery_json, '
      + 'card_message_enabled = excluded.card_message_enabled, card_message = excluded.card_message, '
      + 'updated_at = excluded.updated_at, sent_at = excluded.sent_at, '
      + 'contact_name = excluded.contact_name',
      [
        order.id, order.externalId, order.externalKey, order.accountId, order.conversationKey,
        order.contactName, order.customer?.externalId || '', JSON.stringify(order.customer || null),
        order.status, order.syncStatus, order.erpStatus, JSON.stringify(order.items || []),
        order.notes || '', order.error || '', order.attempts || 0, order.nextAttemptAt || '',
        order.fulfillment || 'retirada', JSON.stringify(order.delivery || {}),
        order.cardMessageEnabled ? 1 : 0, order.cardMessage || '',
        order.createdAt, order.updatedAt, order.sentAt || '',
      ],
    );
    return getOrder(order.id);
  }

  function deleteOrder(id) {
    execute('DELETE FROM erp_orders WHERE id = ?', [id]);
  }

  function listOrders({ filter = 'all', conversationKey = '', limit = 300 } = {}) {
    const conditions = [];
    if (filter === 'rascunho') conditions.push("status = 'rascunho'");
    if (filter === 'pend') conditions.push("sync_status = 'pendente' AND status <> 'cancelado'");
    if (filter === 'erro') conditions.push("sync_status = 'erro'");
    if (conversationKey) conditions.push('conversation_key = ?');
    const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    const params = conversationKey
      ? [conversationKey, Math.min(1000, Math.max(1, Number(limit) || 300))]
      : [Math.min(1000, Math.max(1, Number(limit) || 300))];
    return queryAll(
      `SELECT * FROM erp_orders ${where} ORDER BY updated_at DESC, created_at DESC LIMIT ?`,
      params,
    ).map(orderFromRow);
  }

  function listQueue(nowIso) {
    return queryAll(
      "SELECT * FROM erp_orders WHERE status = 'confirmado' "
      + "AND sync_status IN ('pendente', 'erro') "
      + "AND (next_attempt_at = '' OR next_attempt_at <= ?) ORDER BY created_at ASC",
      [nowIso],
    ).map(orderFromRow);
  }

  function listSentOrders() {
    return queryAll("SELECT * FROM erp_orders WHERE external_id <> ''").map(orderFromRow);
  }

  function pendingCount() {
    return queryOne(
      "SELECT COUNT(*) AS count FROM erp_orders WHERE status = 'rascunho' OR sync_status IN ('pendente', 'erro')",
    )?.count || 0;
  }

  function getSyncState(scope) {
    return queryOne('SELECT * FROM erp_sync_state WHERE scope = ?', [scope]) || {
      scope, last_cursor: '', last_sync_at: '', last_count: 0,
    };
  }

  function setSyncState(scope, { lastCursor, lastSyncAt, lastCount }) {
    execute(
      'INSERT INTO erp_sync_state (scope, last_cursor, last_sync_at, last_count) VALUES (?, ?, ?, ?) '
      + 'ON CONFLICT(scope) DO UPDATE SET last_cursor = excluded.last_cursor, '
      + 'last_sync_at = excluded.last_sync_at, last_count = excluded.last_count',
      [scope, lastCursor || '', lastSyncAt || '', lastCount || 0],
    );
  }

  function addLog(level, message) {
    const clean = String(message || '').replace(/[\r\n]+/g, ' ').slice(0, 500);
    execute('INSERT INTO erp_log (at, level, message) VALUES (?, ?, ?)', [
      new Date().toISOString(), level, clean,
    ]);
    execute(
      'DELETE FROM erp_log WHERE id IN (SELECT id FROM erp_log ORDER BY id DESC LIMIT -1 OFFSET 300)',
    );
  }

  function listLogs(limit = 100) {
    return queryAll('SELECT at, level, message FROM erp_log ORDER BY id DESC LIMIT ?', [limit]);
  }

  function photoFileName(hash, mime) {
    const ext = String(mime || '').toLowerCase().includes('png') ? 'png'
      : String(mime || '').toLowerCase().includes('webp') ? 'webp'
      : String(mime || '').toLowerCase().includes('gif') ? 'gif'
      : 'jpg';
    return `${safeName(hash)}.${ext}`;
  }

  function setPhoto(hash, mime, data) {
    const fileName = photoDir ? photoFileName(hash, mime) : '';
    if (fileName) {
      const buffer = Buffer.from(String(data || ''), 'base64');
      writeMediaFile(photoDir, fileName, buffer);
    }
    execute(
      'INSERT INTO erp_photos (url_hash, mime, data, file_name) VALUES (?, ?, ?, ?) '
      + 'ON CONFLICT(url_hash) DO UPDATE SET mime = excluded.mime, data = excluded.data, file_name = excluded.file_name',
      [hash, mime, fileName ? '' : String(data || ''), fileName],
    );
  }

  function getPhoto(hash) {
    const row = queryOne('SELECT mime, data, file_name FROM erp_photos WHERE url_hash = ?', [hash]);
    if (!row) return undefined;
    if (row.file_name) {
      const data = readMediaBase64(photoDir, row.file_name);
      if (data) return { mime: row.mime, data };
    }
    if (row.data) {
      // Migração preguiçosa: move base64 legado do DB para arquivo.
      if (photoDir) {
        try {
          const fileName = photoFileName(hash, row.mime);
          writeMediaFile(photoDir, fileName, Buffer.from(String(row.data), 'base64'));
          execute('UPDATE erp_photos SET file_name = ?, data = ? WHERE url_hash = ?', [fileName, '', hash]);
          return { mime: row.mime, data: row.data };
        } catch {
          // Se falhar, continua servindo o dado legado.
        }
      }
      return { mime: row.mime, data: row.data };
    }
    return undefined;
  }

  function markPhotoCached(externalId) {
    execute('UPDATE erp_products SET image_cached = 1 WHERE external_id = ?', [externalId]);
  }

  function cardFileName(externalId) {
    return `${safeName(externalId)}.png`;
  }

  function getCardMeta(externalId) {
    return queryOne(
      'SELECT external_id, signature, generated_at, width, height, file_name, CASE WHEN (file_name <> \'\' OR data <> \'\') THEN 1 ELSE 0 END AS has_data FROM erp_product_cards WHERE external_id = ?',
      [externalId],
    ) || null;
  }

  function getCard(externalId) {
    const row = queryOne('SELECT * FROM erp_product_cards WHERE external_id = ?', [externalId]);
    if (!row) return null;
    if (row.file_name) {
      const data = readMediaBase64(cardDir, row.file_name);
      if (data) return { ...row, data };
    }
    if (row.data && cardDir) {
      // Migração preguiçosa: move base64 legado do DB para arquivo.
      try {
        const fileName = cardFileName(externalId);
        writeMediaFile(cardDir, fileName, Buffer.from(String(row.data), 'base64'));
        execute('UPDATE erp_product_cards SET file_name = ?, data = ? WHERE external_id = ?', [fileName, '', externalId]);
        return { ...row, file_name: fileName, data: row.data };
      } catch {
        // Se falhar, continua servindo o dado legado.
      }
    }
    return row;
  }

  function saveCard(externalId, { signature, data, generatedAt, width, height }) {
    const fileName = cardDir ? cardFileName(externalId) : '';
    if (fileName) {
      writeMediaFile(cardDir, fileName, Buffer.from(String(data || ''), 'base64'));
    }
    execute(
      'INSERT INTO erp_product_cards (external_id, signature, data, generated_at, width, height, file_name) '
      + 'VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(external_id) DO UPDATE SET signature = excluded.signature, '
      + 'data = excluded.data, generated_at = excluded.generated_at, width = excluded.width, '
      + 'height = excluded.height, file_name = excluded.file_name',
      [externalId, signature, fileName ? '' : String(data || ''), generatedAt, width, height, fileName],
    );
  }

  function deleteCard(externalId) {
    const row = queryOne('SELECT file_name FROM erp_product_cards WHERE external_id = ?', [externalId]);
    if (row?.file_name) deleteMediaFile(cardDir, row.file_name);
    execute('DELETE FROM erp_product_cards WHERE external_id = ?', [externalId]);
  }

  function migrateLegacyMediaBatch(limit = 20) {
    let migrated = 0;
    const safeLimit = Math.min(100, Math.max(1, Number(limit) || 20));
    if (photoDir) {
      const rows = queryAll(
        "SELECT url_hash, mime, data FROM erp_photos WHERE (file_name = '' OR file_name IS NULL) AND data <> '' LIMIT ?",
        [safeLimit],
      );
      for (const row of rows) {
        try {
          const fileName = photoFileName(row.url_hash, row.mime);
          writeMediaFile(photoDir, fileName, Buffer.from(String(row.data), 'base64'));
          execute('UPDATE erp_photos SET file_name = ?, data = ? WHERE url_hash = ?', [fileName, '', row.url_hash]);
          migrated += 1;
        } catch {
          // Mantém legado se falhar; próxima tentativa pode ocorrer depois.
        }
      }
    }
    if (cardDir && migrated < safeLimit) {
      const remaining = safeLimit - migrated;
      const rows = queryAll(
        "SELECT external_id, data FROM erp_product_cards WHERE (file_name = '' OR file_name IS NULL) AND data <> '' LIMIT ?",
        [remaining],
      );
      for (const row of rows) {
        try {
          const fileName = cardFileName(row.external_id);
          writeMediaFile(cardDir, fileName, Buffer.from(String(row.data), 'base64'));
          execute('UPDATE erp_product_cards SET file_name = ?, data = ? WHERE external_id = ?', [fileName, '', row.external_id]);
          migrated += 1;
        } catch {
          // Mantém legado se falhar; próxima tentativa pode ocorrer depois.
        }
      }
    }
    return migrated;
  }

  return {
    addLog,
    countProducts,
    deleteCard,
    deleteOrder,
    getCard,
    getCardMeta,
    getCategoryTree,
    getOrder,
    getOrderByKey,
    getPhoto,
    getProduct,
    getProductBySku,
    getSetting,
    getSettings,
    getSyncState,
    getTagCounts,
    listLogs,
    listOrders,
    listProducts,
    listQueue,
    listSentOrders,
    markPhotoCached,
    nextOrderId,
    pendingCount,
    replaceCategories,
    saveCard,
    saveOrder,
    searchCachedCustomers,
    setPhoto,
    setSetting,
    setSyncState,
    transaction,
    migrateLegacyMediaBatch,
    upsertCustomer,
    upsertProduct,
  };
}

module.exports = { createRepository, orderFromRow, productFromRow };
