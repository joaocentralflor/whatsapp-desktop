'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createTestDatabase } = require('./erp-test-utils');
const { registerErpIpc } = require('../src/erp/ipc');

test('filtro de imagem separa produtos com a foto já baixada', async () => {
  const { repository } = await createTestDatabase();
  const base = {
    description: '', price: 10, stock: 1, variations: [], updatedAt: '',
  };
  repository.upsertProduct({
    ...base, externalId: 'com', sku: 'COM', name: 'Com imagem',
    imageUrl: '/products/com/image', tag: 'casa',
  }, '');
  repository.upsertProduct({
    ...base, externalId: 'com2', sku: 'COM2', name: 'Outra com imagem',
    imageUrl: '/products/com2/image', tag: 'jardim',
  }, '');
  repository.upsertProduct({
    ...base, externalId: 'pendente', sku: 'PEND', name: 'Foto não baixada',
    imageUrl: '/products/pendente/image', tag: 'casa',
  }, '');
  repository.upsertProduct({
    ...base, externalId: 'sem', sku: 'SEM', name: 'Sem imagem', imageUrl: '', tag: 'casa',
  }, '');
  // image_cached só é marcado quando a foto foi baixada e guardada no app.
  repository.markPhotoCached('com');
  repository.markPhotoCached('com2');

  const names = (opts = {}) => repository.listProducts({
    status: 'all', sort: 'name-asc', ...opts,
  }).map((product) => product.name);

  assert.deepEqual(names(), [
    'Com imagem', 'Foto não baixada', 'Outra com imagem', 'Sem imagem',
  ]);
  assert.deepEqual(names({ withImage: 'yes' }), ['Com imagem', 'Outra com imagem']);
  assert.deepEqual(names({ withImage: 'no' }), ['Foto não baixada', 'Sem imagem']);
  assert.equal(repository.countProducts({ status: 'all', withImage: 'yes' }), 2);
  assert.equal(repository.countProducts({ status: 'all', withImage: 'no' }), 2);
  assert.deepEqual(
    repository.getTagCounts({ status: 'all', withImage: 'yes' }),
    [
      { tag: 'casa', count: 1, firstProductId: 'com' },
      { tag: 'jardim', count: 1, firstProductId: 'com2' },
    ],
  );
});

test('products:* valida o filtro de imagem antes de encaminhar', async () => {
  const received = [];
  registerErpIpc({
    ipcMain: {
      handle: (channel, fn) => {
        // O canal real é 'erp:invoke', fn recebe (event, action, payload)
        fn({}, 'products:list', { search: '', withImage: 'yes' });
        fn({}, 'products:count', { search: '', withImage: 'no' });
        fn({}, 'products:tags', { search: '', withImage: 'invalido' });
      },
    },
    service: {
      listProducts: (payload) => { received.push(['list', payload]); return []; },
      countProducts: (payload) => { received.push(['count', payload]); return 0; },
      getTagCounts: (payload) => { received.push(['tags', payload]); return []; },
    },
    clipboard: { writeText: () => Promise.resolve(), write: async () => {} },
    ClipboardItem: class {},
    assertSender: () => {},
  });

  assert.equal(received[0][1].withImage, 'yes');
  assert.equal(received[1][1].withImage, 'no');
  assert.equal(received[2][1].withImage, 'all');
});

test('o painel de filtros expõe a opção de imagem e conta o filtro ativo', () => {
  const source = fs.readFileSync(path.join(__dirname, '../src/erp-panel.js'), 'utf8');
  assert.match(source, /DEFAULT_PRODUCT_WITH_IMAGE = 'yes'/);
  assert.match(source, /productWithImage: DEFAULT_PRODUCT_WITH_IMAGE/);
  assert.match(source, /\['all', 'Todos'\], \['yes', 'Com imagem'\], \['no', 'Sem imagem'\]/);
  assert.match(source, /withImage: state\.productWithImage/);
  assert.match(source, /state\.productWithImage !== DEFAULT_PRODUCT_WITH_IMAGE \? 1 : 0/);
  assert.match(source, /filtersSection\('Imagem', filtersImages\)/);
});
