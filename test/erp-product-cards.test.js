'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createTestService } = require('./erp-test-utils');
const { registerErpIpc } = require('../src/erp/ipc');

test('getCards devolve o status resumido dos cards, sem o PNG', async (t) => {
  const cards = {
    p1: { generated: true, generating: false, dataUrl: 'data:image/png;base64,abc', aspect: 1 },
    p2: { generated: false, generating: true, dataUrl: null, aspect: null },
    p3: { generated: true, generating: false, dataUrl: 'data:image/png;base64,xyz', aspect: 4 / 3 },
  };
  const ctx = await createTestService({
    cardService: {
      status: (id) => cards[id] || { generated: false, generating: false, dataUrl: null, aspect: null },
      invalidateIfChanged: () => false,
    },
  });
  const { service, mock } = ctx;
  t.after(async () => {
    service.stopTimers();
    await mock.stop();
  });

  const statuses = service.getCards(['p1', 'p2', 'p3', 'p1', 'inexistente', 42]);
  assert.deepEqual(Object.keys(statuses).sort(), ['inexistente', 'p1', 'p2', 'p3']);
  assert.deepEqual(statuses.p1, { generated: true, generating: false, aspect: 1 });
  assert.deepEqual(statuses.p2, { generated: false, generating: true, aspect: null });
  assert.equal(statuses.p3.aspect, 4 / 3);
  assert.equal(statuses.inexistente.generated, false);
  assert.equal('dataUrl' in statuses.p1, false);
});

test('products:cards valida os identificadores antes de chamar o serviço', async () => {
  let handler;
  let received;
  registerErpIpc({
    ipcMain: { handle: (_channel, fn) => { handler = fn; } },
    service: {
      getCards: (ids) => { received = ids; return { ok: true }; },
    },
    clipboard: {
      writeText: () => Promise.resolve(),
      write: async () => {},
    },
    ClipboardItem: class {},
    assertSender: () => {},
  });

  assert.deepEqual(
    await handler({}, 'products:cards', { ids: ['p1', '../invalido', 42] }),
    { ok: true },
  );
  assert.deepEqual(received, ['p1']);
});

test('inserir na mensagem só é liberado quando o card quadrado está pronto', () => {
  const source = fs.readFileSync(path.join(__dirname, '../src/erp-panel.js'), 'utf8');

  assert.match(source, /productCards: \{\}/);
  assert.match(source, /const isReadyCard = \(status\) => Boolean\(/);
  assert.match(source, /invoke\('products:cards', \{ ids \}/);
  assert.match(source, /cardQuickAction\('pd-refresh', 'Gerar e enviar', \(\) => generateAndInsertProductCard\(product\)/);
  assert.match(source, /cardQuickAction\('pd-send', 'Inserir na mensagem', \(\) => insertCardInMessage\(product\)/);
  assert.match(source, /ready \? 'Inserir na mensagem' : 'Gerar e enviar'/);
  assert.match(source, /regenBtn\.hidden = !isReadyCard\(cardStatusFor\(product\)\)/);
});

test('geração em lote oferece confirmação, escopo e acompanha progresso', () => {
  const source = fs.readFileSync(path.join(__dirname, '../src/erp-panel.js'), 'utf8');

  assert.match(source, /text: 'Gerar cards'/);
  assert.match(source, /erp-card-generation-modal/);
  assert.match(source, /fetchProductsForCardGeneration\(mode = 'all'\)/);
  assert.match(source, /withImage: onlyWithImage \? 'yes' : 'all'/);
  assert.match(source, /withCard: onlyMissingCard \? 'no' : 'all'/);
  assert.match(source, /product\?\.imageCached/);
  assert.match(source, /Apenas itens sem card/);
  assert.match(source, /Apenas produtos com imagem/);
  assert.match(source, /Todos os produtos/);
  assert.match(source, /Gerar cards para:/);
  assert.match(source, /Tempo restante estimado/);
  assert.match(source, /runCardGenerationQueue/);
  assert.match(source, /products:cards:generate/);
});

test('detalhe do produto mantém o sensor automático sem botões de identificação manual', () => {
  const source = fs.readFileSync(path.join(__dirname, '../src/erp-panel.js'), 'utf8');

  assert.match(source, /media:composer-status/);
  assert.doesNotMatch(source, /Testar pela área do botão Adicionar arquivo/);
  assert.doesNotMatch(source, /Testar pelos marcadores de fotos\/vídeos/);
  assert.doesNotMatch(source, /Testar por imagens\/vídeos blob/);
  assert.doesNotMatch(source, /Testar botão “Adicionar arquivo”/);
  assert.doesNotMatch(source, /Testar colagem Ctrl\+V/);
  assert.doesNotMatch(source, /Testar arrastar e soltar/);
  assert.match(source, /invoke\('media:composer-status', \{ method: 'auto' \}/);
  assert.match(source, /startAttachmentSensor\(attachmentSensor\)/);
});

test('detalhe do produto deixa a miniatura vazia sem card quadrado gerado', () => {
  const source = fs.readFileSync(path.join(__dirname, '../src/erp-panel.js'), 'utf8');
  const drawCard = source.match(
    /async function drawProductCard\(product\) \{([\s\S]*?)\n  \}\n\n  async function generateProductCard/,
  )?.[1];

  assert.ok(drawCard, 'drawProductCard deve existir');
  assert.doesNotMatch(source, /showCardPreview/);
  assert.match(drawCard, /if \(isSquareCard\(card\)\)/);
  assert.match(drawCard, /box\.replaceChildren\(\);\s+if \(card\.dataUrl\)/);
});

test('lista de produtos usa altura fixa e limita nomes a duas linhas', () => {
  const source = fs.readFileSync(path.join(__dirname, '../src/erp-styles.css'), 'utf8');

  assert.match(source, /\.erp-card\.with-photo\[data-product-id\]\s*\{[\s\S]*?height:\s*132px/);
  assert.match(source, /\.erp-card\[data-product-id\]\s+\.erp-name\s*\{[\s\S]*?-webkit-line-clamp:\s*2/);
});
