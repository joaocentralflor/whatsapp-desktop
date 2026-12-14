'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  CARD_SIZE,
  CARD_HEIGHT,
  buildCardHtml,
  cardSignature,
  createCardService,
  escapeHtml,
} = require('../src/erp/cards');
const { createTestService } = require('./erp-test-utils');

function fakeRepository() {
  const cards = new Map();
  return {
    cards,
    deleteCard: (id) => cards.delete(id),
    getCard: (id) => cards.get(id) || null,
    saveCard: (id, card) => cards.set(id, { external_id: id, ...card }),
  };
}

test('assinatura muda quando nome ou preço mudam', () => {
  const product = { name: 'Vaso', price: 10, sku: 'V-1', imageUrl: '/v.png' };
  const signature = cardSignature(product);
  assert.equal(signature, cardSignature({ ...product }));
  assert.notEqual(signature, cardSignature({ ...product, name: 'Vaso Azul' }));
  assert.notEqual(signature, cardSignature({ ...product, price: 12 }));
});

test('HTML do card traz foto, preço, nome escapado e código de barras', () => {
  const html = buildCardHtml({
    product: { name: 'Vaso <Azul>', price: 89.9, sku: 'V-1' },
    photoDataUrl: 'data:image/png;base64,abc',
    barcodeUrl: 'data:image/png;base64,def',
  });
  assert.match(html, /Vaso &lt;Azul&gt;/);
  assert.match(html, /R\$\s?89,90/);
  assert.match(html, /data:image\/png;base64,abc/);
  assert.match(html, /data:image\/png;base64,def/);
  assert.equal(escapeHtml('a"b'), 'a&quot;b');
});

test('card é quadrado, foto aparece inteira e fallback é neutro sem foto', () => {
  const base = { name: 'Vaso', price: 10, sku: 'V-1' };
  const withPhoto = buildCardHtml({
    product: base, photoDataUrl: 'data:image/png;base64,abc', barcodeUrl: 'data:image/png;base64,def',
  });
  assert.match(withPhoto, new RegExp(`width: ${CARD_SIZE}px; height: ${CARD_HEIGHT}px`));
  assert.equal(CARD_SIZE, 1500);
  assert.equal(CARD_HEIGHT, CARD_SIZE);
  assert.match(withPhoto, /object-fit: contain/);
  assert.match(withPhoto, /\.foto \{ position: absolute; left: 60px; top: 60px;/);
  assert.doesNotMatch(withPhoto, /\.foto \{[^}]*background:/);
  assert.match(withPhoto, /height: 1035px; overflow: hidden;/);
  assert.match(withPhoto, /\.rodape \{ position: absolute; left: 60px; right: 60px;/);
  assert.match(withPhoto, /bottom: 60px; height: 300px;/);

  const withoutPhoto = buildCardHtml({
    product: base, photoDataUrl: null, barcodeUrl: 'data:image/png;base64,def',
  });
  assert.match(withoutPhoto, /class="placeholder"/);
  assert.doesNotMatch(withoutPhoto, /<img src="" /);
});

test('gera, guarda e invalida o card quando o produto muda', async () => {
  const repository = fakeRepository();
  let products = { p1: { externalId: 'p1', name: 'Vaso', price: 10, sku: 'V-1', imageUrl: '' } };
  const renderer = {
    render: async () => ({ png: Buffer.from('png-fake'), width: CARD_SIZE, height: CARD_HEIGHT }),
    size: CARD_SIZE,
    height: CARD_HEIGHT,
  };
  const cardService = createCardService({
    repository,
    renderer,
    getProduct: (id) => products[id] || null,
    getProductImage: async () => ({ dataUrl: null }),
  });

  const generated = await cardService.generate('p1');
  assert.equal(generated.generated, true);
  assert.match(generated.dataUrl, /^data:image\/png;base64,/);
  assert.equal(cardService.status('p1').generated, true);
  assert.equal(repository.cards.get('p1').width, CARD_SIZE);
  assert.equal(repository.cards.get('p1').height, CARD_HEIGHT);

  assert.equal(cardService.invalidateIfChanged(products.p1), false);
  products.p1 = { ...products.p1, price: 15 };
  assert.equal(cardService.invalidateIfChanged(products.p1), true);
  assert.equal(cardService.status('p1').generated, false);
});

test('gera vários cards em lote sem gerar cada arquivo de banco separadamente', async () => {
  const repository = fakeRepository();
  let saveCount = 0;
  const products = {
    p1: { externalId: 'p1', name: 'V1', price: 10, sku: 'V-1', imageUrl: '' },
    p2: { externalId: 'p2', name: 'V2', price: 20, sku: 'V-2', imageUrl: '' },
  };
  const renderer = {
    render: async () => ({ png: Buffer.from('png-fake'), width: CARD_SIZE, height: CARD_HEIGHT }),
    size: CARD_SIZE,
    height: CARD_HEIGHT,
  };
  const cardService = createCardService({
    repository,
    renderer,
    getProduct: (id) => products[id] || null,
    getProductImage: async () => ({ dataUrl: null }),
    saveDatabase: () => { saveCount++; },
  });

  const result = await cardService.generateMany(['p1', 'p2']);

  assert.deepEqual(result, { total: 2, success: 2, failures: 0 });
  assert.equal(saveCount, 1);
});

test('gera cards diferentes em fila sequencial', async () => {
  const repository = fakeRepository();
  const products = {
    p1: { externalId: 'p1', name: 'V1', price: 10, sku: 'V-1', imageUrl: '' },
    p2: { externalId: 'p2', name: 'V2', price: 20, sku: 'V-2', imageUrl: '' },
  };
  let active = 0;
  let maxActive = 0;
  let releaseFirst;
  const firstGate = new Promise((resolve) => { releaseFirst = resolve; });
  let firstStarted = false;
  const renderer = {
    render: async () => {
      active++;
      maxActive = Math.max(maxActive, active);
      if (!firstStarted) {
        firstStarted = true;
        await firstGate;
      }
      active--;
      return { png: Buffer.from('png-fake'), width: CARD_SIZE, height: CARD_HEIGHT };
    },
    size: CARD_SIZE,
    height: CARD_HEIGHT,
  };
  const cardService = createCardService({
    repository,
    renderer,
    getProduct: (id) => products[id] || null,
    getProductImage: async () => ({ dataUrl: null }),
  });

  const first = cardService.generate('p1');
  assert.equal(cardService.status('p1').generating, true);
  const second = cardService.generate('p2');
  assert.equal(cardService.status('p2').generating, true);

  for (let i = 0; i < 100 && !firstStarted; i++) {
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  assert.equal(firstStarted, true);
  assert.equal(maxActive, 1);

  releaseFirst();
  await Promise.all([first, second]);
  assert.equal(maxActive, 1);
  assert.equal(cardService.status('p1').generated, true);
  assert.equal(cardService.status('p2').generated, true);
});

test('inserir produto no pedido dispara a geração do card', async (t) => {
  const calls = [];
  const ctx = await createTestService({
    cardService: {
      generate: async (id) => { calls.push(id); return {}; },
      invalidateIfChanged: () => false,
    },
  });
  const { service, mock } = ctx;
  t.after(async () => {
    service.stopTimers();
    await mock.stop();
  });
  const order = await service.createOrder();
  await service.saveOrder({
    id: order.id,
    items: [{ productId: 'p1', sku: 'CV-001', name: 'Carrinho', quantity: 1, unitPrice: 10, discount: 0 }],
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(calls, ['p1']);
});
