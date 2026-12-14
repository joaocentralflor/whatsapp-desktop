'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createTestDatabase } = require('./erp-test-utils');
const { registerErpIpc } = require('../src/erp/ipc');

test('filtro de preço limita a lista, a contagem e as tags', async () => {
  const { repository } = await createTestDatabase();
  const base = {
    description: '', stock: 1, variations: [], updatedAt: '', tag: 'casa',
  };
  for (const [externalId, price] of [
    ['gratis', 0], ['um', 1], ['dez', 10], ['cem', 100],
  ]) {
    repository.upsertProduct({
      ...base, externalId, sku: externalId, name: externalId, price, imageUrl: '',
    }, '');
  }

  const names = (opts = {}) => repository.listProducts({
    status: 'all', sort: 'name-asc', ...opts,
  }).map((product) => product.name);

  // Sem limites nada é filtrado (exceto os critérios padrão de status).
  assert.deepEqual(names(), ['cem', 'dez', 'gratis', 'um']);
  assert.deepEqual(names({ minPrice: 1 }), ['cem', 'dez', 'um']);
  assert.deepEqual(names({ maxPrice: 10 }), ['dez', 'gratis', 'um']);
  assert.deepEqual(names({ minPrice: 1, maxPrice: 10 }), ['dez', 'um']);
  assert.equal(repository.countProducts({ status: 'all', minPrice: 1, maxPrice: 10 }), 2);
  assert.deepEqual(
    repository.getTagCounts({ status: 'all', minPrice: 1, maxPrice: 10 }),
    [{ tag: 'casa', count: 2, firstProductId: 'dez' }],
  );
});

test('products:* valida minPrice/maxPrice antes de encaminhar', async () => {
  let handler;
  const received = [];
  registerErpIpc({
    ipcMain: { handle: (channel, fn) => { handler = fn; } },
    service: {
      listProducts: (payload) => { received.push(['list', payload]); return []; },
      countProducts: (payload) => { received.push(['count', payload]); return 0; },
      getTagCounts: (payload) => { received.push(['tags', payload]); return []; },
    },
    clipboard: { writeText: () => Promise.resolve(), write: async () => {} },
    ClipboardItem: class {},
    assertSender: () => {},
  });

  await handler({}, 'products:list', { search: '', minPrice: '1.5', maxPrice: '99' });
  await handler({}, 'products:count', { search: '', minPrice: 0, maxPrice: '' });
  await assert.rejects(
    () => handler({}, 'products:tags', { search: '', minPrice: -1 }),
    /minPrice inválido/,
  );

  assert.equal(received[0][1].minPrice, 1.5);
  assert.equal(received[0][1].maxPrice, 99);
  assert.equal(received[1][1].minPrice, 0);
  assert.equal(received[1][1].maxPrice, null);
  assert.equal(received.length, 2);
});

test('o painel de filtros traz preço com mínimo 1 e máximo sem limite', () => {
  const source = fs.readFileSync(path.join(__dirname, '../src/erp-panel.js'), 'utf8');
  assert.match(source, /DEFAULT_MIN_PRICE = 1/);
  assert.match(source, /productMinPrice: DEFAULT_MIN_PRICE/);
  assert.match(source, /productMaxPrice: null/);
  assert.match(source, /placeholder: 'Sem limite'/);
  assert.match(source, /filtersSection\('Preço', filtersPrice\)/);
  assert.match(source, /minPrice: state\.productMinPrice/);
  assert.match(source, /maxPrice: state\.productMaxPrice/);
  assert.match(source, /isPriceFilterActive\(\) \? 1 : 0/);
});
