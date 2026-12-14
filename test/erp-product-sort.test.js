'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createTestService } = require('./erp-test-utils');

test('produtos podem ser ordenados pelo valor final (e por nome)', async (t) => {
  const ctx = await createTestService();
  const { service, repository, mock } = ctx;
  t.after(async () => {
    service.stopTimers();
    await mock.stop();
  });

  await service.syncProducts();

  const prices = (sort) => repository.listProducts({ status: 'all', sort })
    .map((product) => product.price);
  const names = (sort) => repository.listProducts({ status: 'all', sort })
    .map((product) => product.name);

  assert.deepEqual(prices('price-desc'), [149, 89.9, 84, 54, 42.5, 19.9]);
  assert.deepEqual(prices('price-asc'), [19.9, 42.5, 54, 84, 89.9, 149]);
  assert.deepEqual(names('name-asc'), [
    'Cachepô de papel com laço',
    'Caixa de madeira decorativa',
    'Carrinho de vime para boneca',
    'Kit presente maternidade',
    'Muda Lírio P15 rosa + cachepô de papel',
    'Sapatinho de crochê rosa RN',
  ]);

  // Valor desconhecido cai na ordem padrão por nome.
  assert.deepEqual(names('invalida'), names('name-asc'));
});

test('a aba de produtos começa pelo menor valor e a ordenação fica no modal de filtros', () => {
  const source = fs.readFileSync(path.join(__dirname, '../src/erp-panel.js'), 'utf8');

  assert.match(source, /DEFAULT_PRODUCT_FILTER = 'all'/);
  assert.doesNotMatch(source, /Disponíveis/);
  assert.match(source, /DEFAULT_PRODUCT_STATUS = 'active'/);
  assert.match(source, /productSort: 'price-asc'/);
  assert.match(source, /\{ value: 'price-asc', icon: '↑', label: 'Menor valor final' \}/);
  assert.match(source, /text: `\$\{option\.icon\} \$\{option\.label\}`/);
  assert.match(source, /filtersSection\('Ordenação', productSort\)/);
  assert.doesNotMatch(source, /productSearch,\s*\n\s*productSort,/);
});
