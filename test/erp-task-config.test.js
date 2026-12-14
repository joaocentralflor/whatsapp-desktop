'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const {
  buildEffectiveMap,
  defaultTaskConfig,
  normalizeTaskConfig,
  readPath,
  readStoredTasks,
  stringifyStoredTasks,
  transformByMappings,
  writePath,
  RESPONSE_FIELDS,
  DEFAULT_REQUEST_MAPPINGS,
} = require('../src/erp/task-config');
const { createTestService, map } = require('./erp-test-utils');

async function withService(t) {
  const context = await createTestService();
  t.after(() => context.mock.stop());
  return context;
}

test('a configuração padrão de cada tarefa vem do mapa de campos', () => {
  const products = defaultTaskConfig('products', map);
  assert.equal(products.method, 'GET');
  assert.equal(products.path, '/products');
  assert.equal(products.responseListPath, 'items');
  assert.ok(products.mappings.some((item) => item.target === 'sku' && item.source === 'sku'));
  assert.equal(products.requestMappings.length, 0);

  const orders = defaultTaskConfig('orders', map);
  assert.equal(orders.method, 'POST');
  assert.equal(orders.idempotency, true);
  assert.deepEqual(orders.requestMappings, DEFAULT_REQUEST_MAPPINGS);
  assert.ok(RESPONSE_FIELDS.orders.some(([key]) => key === 'status'));
});

test('normaliza e valida o que vem da interface', () => {
  const config = normalizeTaskConfig('products', {
    method: 'get',
    path: '/retorno/lista',
    limit: '25',
    query: [{ name: 'pagina', value: '{{search}}' }],
    headers: [{ name: 'X-Token', value: 'abc' }],
    responseListPath: 'dados',
    mappings: [{ source: 'codigo', target: 'sku' }, { source: 'x', target: 'campoInexistente' }],
    enabled: true,
  }, map);
  assert.equal(config.method, 'GET');
  assert.equal(config.path, '/retorno/lista');
  assert.equal(config.limit, 25);
  assert.deepEqual(config.query, [{ name: 'pagina', value: '{{search}}' }]);
  assert.deepEqual(config.mappings, [{ source: 'codigo', target: 'sku' }]);
  assert.throws(() => normalizeTaskConfig('products', { path: 'https://erp.com/x' }, map), /caminho/i);
  assert.throws(() => normalizeTaskConfig('products', { method: 'TRACE' }, map), /método/i);
  assert.throws(() => normalizeTaskConfig('products', {
    headers: [{ name: 'Authorization', value: 'x' }],
  }, map), /Authorization/);
});

test('o mapa efetivo compila cada tarefa sem sobrescrever as outras', () => {
  const stored = {
    products: normalizeTaskConfig('products', {
      path: '/v2/produtos',
      responseListPath: 'retorno.itens',
      mappings: [{ source: 'codigo', target: 'sku' }],
    }, map),
    orders: normalizeTaskConfig('orders', {
      requestMappings: [{ appField: 'externalKey', target: 'chave' }],
    }, map),
  };
  const effective = buildEffectiveMap(map, stored);
  assert.equal(effective.endpoints.products.path, '/v2/produtos');
  assert.equal(effective.fields.products__products.list, 'retorno.itens');
  assert.equal(effective.fields.products.sku, 'sku');
  assert.equal(effective.endpoints.orderByKey.path, map.endpoints.orderByKey.path);
  assert.notEqual(effective.fields.orders__orders, undefined);

  const disabled = buildEffectiveMap(map, {
    products: normalizeTaskConfig('products', { enabled: false }, map),
  });
  assert.equal(disabled.endpoints.products.disabled, true);
});

test('a serialização guarda apenas tarefas conhecidas e versão', () => {
  const raw = stringifyStoredTasks({ products: { enabled: true }, inexistente: {} });
  const parsed = readStoredTasks(raw);
  assert.deepEqual(Object.keys(parsed), ['products']);
  assert.deepEqual(readStoredTasks('{ invalido'), {});
  assert.deepEqual(readStoredTasks(JSON.stringify({ version: 99, tasks: {} })), {});
});

test('vínculos renomeiam campos simples, aninhados e itens', () => {
  const payload = {
    external_key: 'wpp-1',
    customer: { name: 'Ana' },
    items: [{ sku: 'A', total: 10 }, { sku: 'B', total: 20 }],
  };
  const result = transformByMappings(payload, [
    { appField: 'external_key', target: 'external_key' },
    { appField: 'customer.name', target: 'cliente.nome' },
    { appField: 'items[].sku', target: 'itens[].codigo' },
    { appField: 'items[].total', target: 'itens[].valor' },
  ]);
  assert.deepEqual(result, {
    external_key: 'wpp-1',
    cliente: { nome: 'Ana' },
    itens: [{ codigo: 'A', valor: 10 }, { codigo: 'B', valor: 20 }],
  });
  assert.deepEqual(readPath({ a: { b: 1 } }, 'a.b'), 1);
  const target = {};
  writePath(target, 'x[].y', [1, 2]);
  assert.deepEqual(target, { x: [{ y: 1 }, { y: 2 }] });
});

test('o serviço salva, persiste e restaura a configuração por tarefa', async (t) => {
  const { service, repository } = await withService(t);
  const before = service.getApiTasks();
  assert.equal(before.tasks.find((task) => task.id === 'products').edited, false);

  service.saveApiTask('products', normalizeTaskConfig('products', {
    path: '/v2/produtos',
  }, map));
  const after = service.getApiTasks();
  assert.equal(after.tasks.find((task) => task.id === 'products').edited, true);
  assert.equal(after.tasks.find((task) => task.id === 'product').edited, false);

  const persisted = readStoredTasks(repository.getSetting('api_tasks'));
  assert.equal(persisted.products.path, '/v2/produtos');
  assert.equal(persisted.products.edited, undefined);

  service.resetApiTask('products');
  assert.equal(service.getApiTasks().tasks.find((task) => task.id === 'products').edited, false);
});

test('a sincronização usa o mapeamento de resposta configurado', async (t) => {
  const { service } = await withService(t);
  service.saveApiTask('products', normalizeTaskConfig('products', {
    mappings: defaultTaskConfig('products', map).mappings.map((mapping) => (
      mapping.target === 'name' ? { ...mapping, source: 'sku' } : mapping
    )),
  }, map));
  await service.syncProducts();
  const products = service.listProducts({ search: '', filter: 'all' });
  assert.ok(products.length > 0);
  assert.equal(products[0].name, products[0].sku);
});

test('a prévia aplica vínculos de requisição e nunca devolve o token', async (t) => {
  const { service, secureStore, repository } = await withService(t);
  await secureStore.save('token-super-secreto');
  repository.setSetting('token_configured', '1');
  service.saveApiTask('orders', normalizeTaskConfig('orders', {
    requestMappings: [
      { appField: 'external_key', target: 'chave' },
      { appField: 'contact_name', target: 'contato' },
    ],
  }, map));

  const result = await service.testApiTask('orders', { execute: false });
  assert.equal(result.executed, false);
  assert.match(result.preview.body, /"chave"/);
  assert.match(result.preview.body, /"contato"/);
  assert.doesNotMatch(result.preview.body, /external_key/);
  assert.equal(result.preview.headers.Authorization, '*** (token oculto)');
  assert.doesNotMatch(JSON.stringify(result), /token-super-secreto/);
});

test('uma tarefa desativada bloqueia a chamada com erro claro', async (t) => {
  const { service } = await withService(t);
  service.saveApiTask('products', normalizeTaskConfig('products', { enabled: false }, map));
  await assert.rejects(() => service.syncProducts(), /desativada/i);
});

test('a prévia de leitura executa e interpreta a resposta com o mapa da tarefa', async (t) => {
  const { service } = await withService(t);
  const result = await service.testApiTask('products', { execute: true });
  assert.equal(result.executed, true);
  assert.equal(result.status, 200);
  assert.ok(result.parsed.count > 0);
  assert.ok(result.parsed.first[0].sku);
});

test('a lista de tarefas traz metadados para a tela', async (t) => {
  const { service } = await withService(t);
  const data = service.getApiTasks();
  assert.equal(data.tasks.length, 11);
  assert.ok(data.tasks.some((task) => task.id === 'categories' && task.label === 'Buscar categorias'));
  assert.ok(data.definitions.some((def) => def.id === 'customers' && def.label));
  assert.ok(data.requestFields.some(([key]) => key === 'items[].sku'));
  assert.ok(path.isAbsolute(path.join(__dirname, 'erp-task-config.test.js')));
  assert.ok(fs.existsSync(path.join(__dirname, '..', 'src', 'erp', 'task-config.js')));
});
