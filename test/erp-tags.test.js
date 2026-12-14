'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { registerErpIpc } = require('../src/erp/ipc');
const { createTestService } = require('./erp-test-utils');

function setupCards({ cards, withDispatch = true }) {
  let handler;
  const dispatches = [];
  const generateCalls = [];
  registerErpIpc({
    ipcMain: { handle: (_channel, fn) => { handler = fn; } },
    service: {
      getCard: (id) => cards[id] || null,
      generateCards: async (ids) => {
        generateCalls.push(ids);
        for (const id of ids) cards[id] = { dataUrl: `data:image/png;base64,novo-${id}`, aspect: 1 };
        return { total: ids.length, success: ids.length, failures: 0 };
      },
    },
    assertSender: () => {},
    ...(withDispatch
      ? { dispatchMedia: async (media) => { dispatches.push(media); return { ok: true }; } }
      : {}),
  });
  return { handler, dispatches, generateCalls };
}

test('cards:insert anexa todos os cards da tag numa única mensagem', async () => {
  const cards = {
    p1: { dataUrl: 'data:image/png;base64,YWJj', aspect: 1 },
    p2: { dataUrl: 'data:image/png;base64,ZGVm', aspect: 1 },
    // Card antigo em outra proporção precisa ser refeito.
    p3: { dataUrl: 'data:image/png;base64,b2xk', aspect: 0.75 },
  };
  const { handler, dispatches, generateCalls } = setupCards({ cards });

  assert.deepEqual(await handler({}, 'cards:insert', { ids: ['p1', 'p2', 'p3', 'p1'] }), { ok: true });
  assert.deepEqual(generateCalls, [['p3']]);
  assert.equal(dispatches.length, 1, 'todos os cards devem ir num único anexo');
  assert.deepEqual(dispatches[0], {
    mediaType: 'image',
    files: [
      { fileName: 'card-p1.png', mimeType: 'image/png', fileBase64: 'YWJj' },
      { fileName: 'card-p2.png', mimeType: 'image/png', fileBase64: 'ZGVm' },
      { fileName: 'card-p3.png', mimeType: 'image/png', fileBase64: 'novo-p3' },
    ],
    content: '',
    insertionMethod: 'auto',
  });

  await handler({}, 'cards:insert', { ids: ['p1'], method: 'file-input' });
  assert.equal(dispatches[1].insertionMethod, 'file-input');
});

test('cards:insert valida a lista, os identificadores e o método', async () => {
  const cards = { p1: { dataUrl: 'data:image/png;base64,YWJj', aspect: 1 } };
  const { handler, dispatches } = setupCards({ cards });
  await assert.rejects(() => handler({}, 'cards:insert', { ids: [] }), /Lista de cards inválida/);
  await assert.rejects(() => handler({}, 'cards:insert', {}), /Lista de cards inválida/);
  await assert.rejects(() => handler({}, 'cards:insert', { ids: ['../p1'] }), /Identificador inválido/);
  await assert.rejects(
    () => handler({}, 'cards:insert', { ids: ['p1'], method: 'drag-drop' }),
    /Método de inserção inválido/,
  );
  assert.equal(dispatches.length, 0);
});

test('cards:insert exige uma sessão do WhatsApp disponível', async () => {
  const cards = { p1: { dataUrl: 'data:image/png;base64,YWJj', aspect: 1 } };
  const { handler } = setupCards({ cards, withDispatch: false });
  await assert.rejects(() => handler({}, 'cards:insert', { ids: ['p1'] }), / WhatsApp/);
});

test('a inserção de cards por tag inclui os campos exigidos pelas consultas de produtos', () => {
  const source = fs.readFileSync(path.join(__dirname, '../src/erp-panel.js'), 'utf8');

  assert.match(source, /tagStatus: 'active'/);
  assert.match(source, /tagStock: 'available'/);
  assert.doesNotMatch(source, /Estoque: Disponíveis/);
  assert.match(
    source,
    /const filters = \{ search: '', tag: tag\.tag, filter: state\.tagStock, status: state\.tagStatus \};/,
  );
  assert.match(source, /const total = Number\(count\) \|\| 0;/);
  assert.match(source, /busyText: 'Verificando…'/);
  const insertionFlow = source.slice(
    source.indexOf('async function insertTagCardsInMessage'),
    source.indexOf('function drawProductPagination'),
  );
  assert.match(insertionFlow, /sort: 'price-asc', limit: pageSize, offset/);
  assert.match(insertionFlow, /invoke\('products:cards', \{ ids: batch \}/);
  assert.match(insertionFlow, /invoke\('products:cards:generate', \{ ids: batch \}\)/);
  assert.match(insertionFlow, /ids\.some\(\(id\) => !isReadyCard\(statuses\[id\]\)\)/);
  assert.doesNotMatch(insertionFlow, /invoke\('product:card:generate'/);
  assert.match(insertionFlow, /Gerando \$\{Math\.min\(offset \+ batch\.length, needsGeneration\.length\)\} de \$\{needsGeneration\.length\} em lote/);
  assert.match(source, /label\.textContent = 'Inserindo…'/);
  assert.match(source, /await invoke\('cards:insert', \{ ids \}\)/);
  assert.match(source, /function openTagProducts\(tag\)/);
  assert.match(source, /state\.productTag = tag\.tag/);
  assert.match(source, /selectProductSection\('produtos'\)/);
  assert.match(source, /function backToTags\(\)/);
  assert.match(source, /onclick: \(\) => backToTags\(\)/);
  assert.match(source, /Abrir produtos da tag \$\{tag\.tag\}/);
});

test('filtro "available" conta e lista só produtos com estoque', async (t) => {
  const ctx = await createTestService();
  t.after(async () => {
    ctx.service.stopTimers();
    await ctx.mock.stop();
  });
  await ctx.service.syncProducts();
  const { repository } = ctx;
  repository.upsertProduct({
    externalId: 'empty-tag',
    sku: 'EMPTY-TAG',
    name: 'Produto sem tag',
    description: '',
    price: 1,
    stock: 0,
    imageUrl: '',
    variations: [],
    updatedAt: '',
    status: true,
    tag: '   ',
  }, new Date().toISOString());

  // p4 tem estoque 0 e status inativo: fica fora dos filtros ativos e disponíveis.
  assert.equal(repository.countProducts({ filter: 'available', status: 'active' }), 5);
  const availableProducts = repository.listProducts({ filter: 'available', status: 'active' });
  assert.equal(availableProducts.some((item) => item.externalId === 'p2'), true, 'inclui produto com estoque baixo');
  assert.equal(availableProducts.some((item) => item.externalId === 'p4'), false, 'exclui produto sem estoque');
  assert.deepEqual(
    repository.getTagCounts({ filter: 'available', status: 'active' }).map((item) => [item.tag, item.count]),
    [['infantil', 2], ['decoracao', 1], ['flores', 1], ['presentes', 1]],
  );
  // Sem o filtro de estoque, "flores" volta a incluir o produto sem estoque.
  assert.deepEqual(
    repository.getTagCounts({ status: 'all' }).find((item) => item.tag === 'flores'),
    { tag: 'flores', count: 2, firstProductId: 'p4' },
  );
  assert.equal(
    repository.getTagCounts({ status: 'all' }).some((item) => !item.tag),
    false,
  );
});

test('aba Tags consulta com busca vazia e filtros próprios', async () => {
  let handler;
  let received;
  registerErpIpc({
    ipcMain: { handle: (_channel, fn) => { handler = fn; } },
    service: {
      getTagCounts: (options) => {
        received = options;
        return [];
      },
    },
    assertSender: () => {},
  });

  assert.deepEqual(
    await handler({}, 'products:tags', { search: '', filter: 'all', status: 'all' }),
    [],
  );
  assert.deepEqual(received, {
    search: '',
    filter: 'all',
    status: 'all',
    withImage: 'all',
    withCard: 'all',
    minPrice: null,
    maxPrice: null,
  });
});

test('sincroniza categorias em árvore e filtra produtos por categoria (inclui filhos)', async (t) => {
  const ctx = await createTestService();
  t.after(async () => {
    ctx.service.stopTimers();
    await ctx.mock.stop();
  });

  const sync = await ctx.service.syncProducts();
  assert.equal(sync.categories, 4);

  const tree = ctx.service.getCategoryTree({ status: 'all' });
  assert.equal(tree.length, 2);
  assert.deepEqual(tree[0], {
    id: '3',
    name: 'Decoração',
    description: '',
    parentId: '',
    parentName: 'Decoração',
    tipo: 'pai',
    nivel: 1,
    empresaId: '2',
    relacaoWooCommerce: '80',
    relacaoLojaVirtual: '',
    count: 3,
    directCount: 2,
    firstProductId: 'p4',
    depth: 0,
    children: [
      {
        id: '4',
        name: 'Flores',
        description: 'Flores',
        parentId: '3',
        parentName: 'Decoração',
        tipo: 'filho',
        nivel: 2,
        empresaId: '2',
        relacaoWooCommerce: '129',
        relacaoLojaVirtual: '5',
        count: 1,
        directCount: 1,
        firstProductId: 'p3',
        depth: 1,
        children: [],
      },
    ],
  });

  // Pai inclui produtos dos filhos.
  assert.deepEqual(ctx.repository.listProducts({ category: '3', status: 'all' }).map((p) => p.externalId).sort(), ['p3', 'p4', 'p6']);
  assert.deepEqual(ctx.repository.listProducts({ category: '4', status: 'all' }).map((p) => p.externalId), ['p3']);
  assert.equal(ctx.repository.getProduct('p1').categoryId, '2');
});
