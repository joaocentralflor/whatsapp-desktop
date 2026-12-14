'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createTestDatabase } = require('./erp-test-utils');
const { registerErpIpc } = require('../src/erp/ipc');

test('filtro de card separa produtos gerados na lista, contagem e tags', async () => {
  const { repository } = await createTestDatabase();
  const base = {
    description: '', price: 10, stock: 1, variations: [], updatedAt: '', imageUrl: '',
  };
  repository.upsertProduct({
    ...base, externalId: 'com-card', sku: 'CARD', name: 'Com card', tag: 'casa',
  }, '');
  repository.upsertProduct({
    ...base, externalId: 'sem-card', sku: 'SEM', name: 'Sem card', tag: 'casa',
  }, '');
  repository.upsertProduct({
    ...base, externalId: 'outro-card', sku: 'OUTRO', name: 'Outro card', tag: 'jardim',
  }, '');
  repository.saveCard('com-card', {
    signature: 'sig-a', data: 'png-a', generatedAt: '2026-01-01', width: 1500, height: 1500,
  });
  repository.saveCard('outro-card', {
    signature: 'sig-b', data: 'png-b', generatedAt: '2026-01-01', width: 1500, height: 1500,
  });

  const names = (withCard) => repository.listProducts({
    status: 'all', sort: 'name-asc', withCard,
  }).map((product) => product.name);

  assert.deepEqual(names('yes'), ['Com card', 'Outro card']);
  assert.deepEqual(names('no'), ['Sem card']);
  assert.equal(repository.countProducts({ status: 'all', withCard: 'yes' }), 2);
  assert.equal(repository.countProducts({ status: 'all', withCard: 'no' }), 1);
  assert.deepEqual(
    repository.getTagCounts({ status: 'all', withCard: 'yes' }),
    [
      { tag: 'casa', count: 1, firstProductId: 'com-card' },
      { tag: 'jardim', count: 1, firstProductId: 'outro-card' },
    ],
  );
});

test('products:* valida o filtro de card antes de encaminhar', async () => {
  let handler;
  const received = [];
  registerErpIpc({
    ipcMain: { handle: (_channel, fn) => { handler = fn; } },
    service: {
      listProducts: (payload) => { received.push(['list', payload]); return []; },
      countProducts: (payload) => { received.push(['count', payload]); return 0; },
      getTagCounts: (payload) => { received.push(['tags', payload]); return []; },
    },
    clipboard: { writeText: () => Promise.resolve(), write: async () => {} },
    ClipboardItem: class {},
    assertSender: () => {},
  });

  await handler({}, 'products:list', { search: '', withCard: 'yes' });
  await handler({}, 'products:count', { search: '', withCard: 'no' });
  await handler({}, 'products:tags', { search: '', withCard: 'invalido' });

  assert.equal(received[0][1].withCard, 'yes');
  assert.equal(received[1][1].withCard, 'no');
  assert.equal(received[2][1].withCard, 'all');
});

test('o painel de filtros expõe o filtro de card gerado', () => {
  const source = fs.readFileSync(path.join(__dirname, '../src/erp-panel.js'), 'utf8');
  assert.match(source, /productWithCard: 'all'/);
  assert.match(source, /\['all', 'Todos'\], \['yes', 'Com card'\], \['no', 'Sem card'\]/);
  assert.match(source, /withCard: state\.productWithCard/);
  assert.match(source, /state\.productWithCard !== 'all' \? 1 : 0/);
  assert.match(source, /filtersSection\('Card', filtersCards\)/);
});
