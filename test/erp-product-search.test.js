'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createTestService } = require('./erp-test-utils');

test('busca de produtos encontra todas as palavras em qualquer ordem', async (t) => {
  const ctx = await createTestService();
  const { service, repository, mock } = ctx;
  t.after(async () => {
    service.stopTimers();
    await mock.stop();
  });

  await service.syncProducts();
  const syncedAt = new Date().toISOString();
  const product = (externalId, name, tag) => repository.upsertProduct({
    externalId,
    sku: externalId.toUpperCase(),
    name,
    description: '',
    price: 10,
    stock: 10,
    imageUrl: '',
    variations: [],
    updatedAt: '',
    status: true,
    tag,
  }, syncedAt);

  product('search-1', 'Rosa silvestre em ramalhete', 'flores');
  product('search-2', 'Ramalhete para presente', 'presentes');
  product('search-3', 'Rosa para decoração', 'decoracao');

  const results = repository.listProducts({ search: 'ramalhete rosa', status: 'all' });
  assert.deepEqual(results.map((item) => item.externalId), ['search-1']);
  assert.deepEqual(
    repository.listProducts({ search: 'rosa ramalhete', status: 'all' })
      .map((item) => item.externalId),
    ['search-1'],
  );
  assert.deepEqual(
    repository.getTagCounts({ search: 'ramalhete rosa', status: 'all' })
      .map(({ tag }) => tag),
    ['flores'],
  );
});
