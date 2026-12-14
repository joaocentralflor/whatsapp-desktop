'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createTestDatabase } = require('./erp-test-utils');
const { createErpSchema } = require('../src/erp/migrations');

test('cria o schema ERP e é idempotente', async () => {
  const { db, execute, queryAll, queryOne } = await createTestDatabase();
  const tables = queryAll("SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'erp_%'")
    .map((row) => row.name).sort();
  assert.deepEqual(tables, [
    'erp_categories', 'erp_customers', 'erp_log', 'erp_orders', 'erp_photos', 'erp_product_cards', 'erp_products', 'erp_settings', 'erp_sync_state',
  ]);
  execute('INSERT INTO erp_products (external_id, name) VALUES (?, ?)', ['x', 'Produto X']);
  createErpSchema({ exec: (sql) => db.exec(sql), queryAll, queryOne, execute });
  assert.equal(queryOne('SELECT name FROM erp_products WHERE external_id = ?', ['x']).name, 'Produto X');
  assert.equal(queryOne("SELECT value FROM erp_settings WHERE key = 'erp_mode'").value, 'real');
});

test('índice de chave de idempotência permite vários rascunhos sem chave', async () => {
  const { execute, queryOne } = await createTestDatabase();
  execute(
    'INSERT INTO erp_orders (id, created_at, updated_at) VALUES (?, ?, ?)',
    ['L-0008', '2026-11-18T00:00:00Z', '2026-11-18T00:00:00Z'],
  );
  execute(
    'INSERT INTO erp_orders (id, created_at, updated_at) VALUES (?, ?, ?)',
    ['L-0009', '2026-11-18T00:00:00Z', '2026-11-18T00:00:00Z'],
  );
  assert.equal(queryOne('SELECT COUNT(*) AS total FROM erp_orders').total, 2);
});

test('migração de layout apaga cards antigos apenas uma vez', async () => {
  const { db, execute, queryAll, queryOne } = await createTestDatabase();
  const schema = { exec: (sql) => db.exec(sql), queryAll, queryOne, execute, cardLayout: '1500x1500' };
  // Simula um banco criado antes da mudança de layout.
  execute("UPDATE erp_settings SET value = '1200x1200' WHERE key = 'erp_card_layout'");
  execute(
    'INSERT INTO erp_product_cards (external_id, signature, data, generated_at, width, height) '
      + 'VALUES (?, ?, ?, ?, ?, ?)',
    ['p1', 'antigo', 'abc', '2026-11-18T20:00:00Z', 1200, 900],
  );
  createErpSchema(schema);
  assert.equal(queryOne('SELECT COUNT(*) AS total FROM erp_product_cards').total, 0);
  assert.equal(queryOne("SELECT value FROM erp_settings WHERE key = 'erp_card_layout'").value, '1500x1500');

  execute(
    'INSERT INTO erp_product_cards (external_id, signature, data, generated_at, width, height) '
      + 'VALUES (?, ?, ?, ?, ?, ?)',
    ['p2', 'novo', 'abc', '2026-11-19T20:00:00Z', 1500, 1500],
  );
  createErpSchema(schema);
  assert.equal(queryOne('SELECT COUNT(*) AS total FROM erp_product_cards').total, 1);
});
