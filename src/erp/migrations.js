'use strict';

// Migrações idempotentes: podem rodar a cada inicialização sem apagar nada.

const ERP_SCHEMA = `
  CREATE TABLE IF NOT EXISTS erp_settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS erp_products (
    external_id TEXT PRIMARY KEY,
    sku TEXT NOT NULL DEFAULT '',
    name TEXT NOT NULL DEFAULT '',
    description TEXT NOT NULL DEFAULT '',
    price REAL NOT NULL DEFAULT 0,
    stock INTEGER NOT NULL DEFAULT 0,
    image_url TEXT NOT NULL DEFAULT '',
    variations_json TEXT NOT NULL DEFAULT '[]',
    updated_at TEXT NOT NULL DEFAULT '',
    synced_at TEXT NOT NULL DEFAULT '',
    image_cached INTEGER NOT NULL DEFAULT 0,
    status INTEGER NOT NULL DEFAULT 1,
    tag TEXT NOT NULL DEFAULT '',
    category_id TEXT NOT NULL DEFAULT ''
  );
  -- Categorias em árvore: parent_id aponta para o id da categoria pai.
  -- Categorias raiz podem repetir o próprio id como pai (pai_id = id no ERP).
  CREATE TABLE IF NOT EXISTS erp_categories (
    external_id TEXT PRIMARY KEY,
    name TEXT NOT NULL DEFAULT '',
    description TEXT NOT NULL DEFAULT '',
    parent_id TEXT NOT NULL DEFAULT '',
    parent_name TEXT NOT NULL DEFAULT '',
    tipo TEXT NOT NULL DEFAULT '',
    nivel INTEGER NOT NULL DEFAULT 1,
    empresa_id TEXT NOT NULL DEFAULT '',
    relacao_woocommerce TEXT NOT NULL DEFAULT '',
    relacao_loja_virtual TEXT NOT NULL DEFAULT '',
    synced_at TEXT NOT NULL DEFAULT ''
  );
  CREATE TABLE IF NOT EXISTS erp_customers (
    external_id TEXT PRIMARY KEY,
    name TEXT NOT NULL DEFAULT '',
    phone TEXT NOT NULL DEFAULT '',
    document TEXT NOT NULL DEFAULT '',
    synced_at TEXT NOT NULL DEFAULT ''
  );
  CREATE TABLE IF NOT EXISTS erp_orders (
    id TEXT PRIMARY KEY,
    external_id TEXT NOT NULL DEFAULT '',
    external_key TEXT NOT NULL DEFAULT '',
    account_id TEXT NOT NULL DEFAULT '',
    conversation_key TEXT NOT NULL DEFAULT '',
    contact_name TEXT NOT NULL DEFAULT '',
    customer_id TEXT NOT NULL DEFAULT '',
    customer_json TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'rascunho',
    sync_status TEXT NOT NULL DEFAULT 'nao_enviado',
    erp_status TEXT NOT NULL DEFAULT '',
    items_json TEXT NOT NULL DEFAULT '[]',
    notes TEXT NOT NULL DEFAULT '',
    error TEXT NOT NULL DEFAULT '',
    attempts INTEGER NOT NULL DEFAULT 0,
    next_attempt_at TEXT NOT NULL DEFAULT '',
    fulfillment TEXT NOT NULL DEFAULT 'retirada',
    delivery_json TEXT NOT NULL DEFAULT '{}',
    card_message_enabled INTEGER NOT NULL DEFAULT 0,
    card_message TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    sent_at TEXT NOT NULL DEFAULT ''
  );
  CREATE TABLE IF NOT EXISTS erp_sync_state (
    scope TEXT PRIMARY KEY,
    last_cursor TEXT NOT NULL DEFAULT '',
    last_sync_at TEXT NOT NULL DEFAULT '',
    last_count INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS erp_photos (
    url_hash TEXT PRIMARY KEY,
    mime TEXT NOT NULL DEFAULT '',
    data TEXT NOT NULL DEFAULT '',
    file_name TEXT NOT NULL DEFAULT ''
  );
  CREATE TABLE IF NOT EXISTS erp_product_cards (
    external_id TEXT PRIMARY KEY,
    signature TEXT NOT NULL DEFAULT '',
    data TEXT NOT NULL DEFAULT '',
    generated_at TEXT NOT NULL,
    width INTEGER NOT NULL DEFAULT 1500,
    height INTEGER NOT NULL DEFAULT 1500,
    file_name TEXT NOT NULL DEFAULT ''
  );
  CREATE TABLE IF NOT EXISTS erp_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    at TEXT NOT NULL,
    level TEXT NOT NULL,
    message TEXT NOT NULL
  );
`;

const ERP_INDEXES = `
  CREATE INDEX IF NOT EXISTS erp_products_name ON erp_products (name);
  CREATE INDEX IF NOT EXISTS erp_products_sku ON erp_products (sku);
  CREATE INDEX IF NOT EXISTS erp_products_category ON erp_products (category_id);
  CREATE INDEX IF NOT EXISTS erp_categories_parent ON erp_categories (parent_id);
  CREATE INDEX IF NOT EXISTS erp_customers_name ON erp_customers (name);
  CREATE UNIQUE INDEX IF NOT EXISTS erp_orders_key ON erp_orders (external_key)
    WHERE external_key <> '';
  CREATE INDEX IF NOT EXISTS erp_orders_status ON erp_orders (status, sync_status);
`;

const DEFAULT_SETTINGS = {
  erp_mode: 'real',
  erp_name: 'ERP',
  base_url: '',
  token_configured: '0',
  sync_interval_minutes: '15',
  confirm_behavior: 'perguntar',
  connected: '0',
};

// Marcador da última migração de layout dos cards (altura/largura em px).
const CARD_LAYOUT_KEY = 'erp_card_layout';

// Colunas adicionadas em versões posteriores do módulo (sem perder dados).
const ORDER_COLUMNS = {
  external_id: "TEXT NOT NULL DEFAULT ''",
  external_key: "TEXT NOT NULL DEFAULT ''",
  conversation_key: "TEXT NOT NULL DEFAULT ''",
  contact_name: "TEXT NOT NULL DEFAULT ''",
  customer_json: "TEXT NOT NULL DEFAULT ''",
  erp_status: "TEXT NOT NULL DEFAULT ''",
  attempts: 'INTEGER NOT NULL DEFAULT 0',
  next_attempt_at: "TEXT NOT NULL DEFAULT ''",
  sent_at: "TEXT NOT NULL DEFAULT ''",
  fulfillment: "TEXT NOT NULL DEFAULT 'retirada'",
  delivery_json: "TEXT NOT NULL DEFAULT '{}'",
  card_message_enabled: 'INTEGER NOT NULL DEFAULT 0',
  card_message: "TEXT NOT NULL DEFAULT ''",
};

const PRODUCT_COLUMNS = {
  status: 'INTEGER NOT NULL DEFAULT 1',
  tag: "TEXT NOT NULL DEFAULT ''",
  category_id: "TEXT NOT NULL DEFAULT ''",
};

const PHOTO_COLUMNS = {
  file_name: "TEXT NOT NULL DEFAULT ''",
};

const CARD_COLUMNS = {
  file_name: "TEXT NOT NULL DEFAULT ''",
};

function createErpSchema({ exec, queryAll, queryOne, execute, cardLayout = '1500x1500-v4' }) {
  exec(ERP_SCHEMA);

  // Migração única: descarta cards gerados no layout anterior (inclusive os
  // horizontais) para que sejam refeitos no formato quadrado atual.
  const savedLayout = queryOne(
    'SELECT value FROM erp_settings WHERE key = ?', [CARD_LAYOUT_KEY],
  )?.value;
  if (savedLayout !== cardLayout) {
    execute('DELETE FROM erp_product_cards');
    execute(
      'INSERT INTO erp_settings (key, value) VALUES (?, ?) '
      + 'ON CONFLICT(key) DO UPDATE SET value = excluded.value',
      [CARD_LAYOUT_KEY, cardLayout],
    );
  }

  const orderExists = queryOne(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'erp_orders'",
  );
  if (orderExists) {
    const existing = new Set(
      queryAll('PRAGMA table_info(erp_orders)').map(({ name }) => name),
    );
    for (const [name, definition] of Object.entries(ORDER_COLUMNS)) {
      if (!existing.has(name)) execute(`ALTER TABLE erp_orders ADD COLUMN ${name} ${definition}`);
    }
  }

  const productExists = queryOne(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'erp_products'",
  );
  if (productExists) {
    const existing = new Set(
      queryAll('PRAGMA table_info(erp_products)').map(({ name }) => name),
    );
    for (const [name, definition] of Object.entries(PRODUCT_COLUMNS)) {
      if (!existing.has(name)) execute(`ALTER TABLE erp_products ADD COLUMN ${name} ${definition}`);
    }
  }

  const photoExists = queryOne(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'erp_photos'",
  );
  if (photoExists) {
    const existing = new Set(
      queryAll('PRAGMA table_info(erp_photos)').map(({ name }) => name),
    );
    for (const [name, definition] of Object.entries(PHOTO_COLUMNS)) {
      if (!existing.has(name)) execute(`ALTER TABLE erp_photos ADD COLUMN ${name} ${definition}`);
    }
  }

  const cardExists = queryOne(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'erp_product_cards'",
  );
  if (cardExists) {
    const existing = new Set(
      queryAll('PRAGMA table_info(erp_product_cards)').map(({ name }) => name),
    );
    for (const [name, definition] of Object.entries(CARD_COLUMNS)) {
      if (!existing.has(name)) execute(`ALTER TABLE erp_product_cards ADD COLUMN ${name} ${definition}`);
    }
  }
  exec(ERP_INDEXES);

  // Instalações antigas podem ter gravado o modo de teste; agora só existe ERP real.
  execute("UPDATE erp_settings SET value = 'real' WHERE key = 'erp_mode' AND value = 'teste'");
  for (const [key, value] of Object.entries(DEFAULT_SETTINGS)) {
    if (!queryOne('SELECT value FROM erp_settings WHERE key = ?', [key])) {
      execute('INSERT INTO erp_settings (key, value) VALUES (?, ?)', [key, value]);
    }
  }
  return { applied: true };
}

module.exports = { DEFAULT_SETTINGS, ERP_SCHEMA, ORDER_COLUMNS, createErpSchema };
