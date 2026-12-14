'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const bwip = require('bwip-js');

const CARD_SIZE = 1500;
const CARD_HEIGHT = 1500; // Card quadrado (1:1), igual à miniatura exibida no painel.
const BASE_LAYOUT = 1200; // Layout original; todos os valores em px são escalados para CARD_SIZE.

// Assinatura do card: se nome, preço, SKU ou foto mudarem, o card antigo não serve mais.
function cardSignature(product) {
  const base = [
    product?.name || '',
    String(product?.price ?? ''),
    product?.sku || '',
    product?.imageUrl || '',
  ].join('|');
  return createHash('sha256').update(base).digest('hex').slice(0, 32);
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

async function barcodeDataUrl(sku) {
  const cacheKey = String(sku || 'SEM-SKU').slice(0, 60);
  if (barcodeDataUrl.cache.has(cacheKey)) return barcodeDataUrl.cache.get(cacheKey);
  const png = await bwip.toBuffer({
    bcid: 'code128',
    text: cacheKey,
    scale: 3,
    height: 42,
    includetext: false,
    padding: 2,
    backgroundcolor: 'FFFFFF',
    barcolor: '000000',
  });
  const dataUrl = `data:image/png;base64,${Buffer.from(png).toString('base64')}`;
  barcodeDataUrl.cache.set(cacheKey, dataUrl);
  return dataUrl;
}
barcodeDataUrl.cache = new Map();

// Placeholder "sem imagem": fundo cinza com texto.
const PHOTO_PLACEHOLDER = '<svg class="placeholder" viewBox="0 0 200 150" aria-hidden="true">'
  + '<rect x="0" y="0" width="200" height="150" fill="#e0e0e0" rx="6"/>'
  + '<text x="100" y="85" text-anchor="middle" fill="#999" font-size="24" font-family="system-ui, sans-serif" font-weight="500">sem imagem</text>'
  + '</svg>';

function buildCardHtml({ product, photoDataUrl, barcodeUrl }) {
  const price = new Intl.NumberFormat('pt-BR', {
    style: 'currency', currency: 'BRL',
  }).format(Number(product.price) || 0);
  const scale = CARD_SIZE / BASE_LAYOUT;
  const px = (value) => `${Number((value * scale).toFixed(2))}px`;
  const cardInset = Math.round(48 * scale);
  const footerHeight = Math.round(240 * scale);
  const photoFooterGap = Math.round(36 * scale);
  const photoHeight = CARD_HEIGHT - cardInset * 2 - footerHeight - photoFooterGap;
  const photo = photoDataUrl
    ? `<img src="${escapeHtml(photoDataUrl)}" alt="Foto do produto">`
    : PHOTO_PLACEHOLDER;
  return `<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8"><style>
  * { box-sizing: border-box; }
  html, body { margin: 0; width: ${CARD_SIZE}px; height: ${CARD_HEIGHT}px; background: #fff; overflow: hidden; }
  body { font-family: Arial, "Segoe UI", sans-serif; color: #231d15; }
  .foto { position: absolute; left: ${cardInset}px; top: ${cardInset}px;
          width: ${CARD_SIZE - cardInset * 2}px; height: ${photoHeight}px; overflow: hidden;
          display: flex; align-items: center; justify-content: center; }
  .foto img { width: 100%; height: 100%; object-fit: contain; }
  .foto .placeholder { width: 38%; height: 38%; color: #9b948a; }
  .rodape { position: absolute; left: ${cardInset}px; right: ${cardInset}px;
            bottom: ${cardInset}px; height: ${footerHeight}px; background: #fff;
            padding: 0 ${px(32)}; display: flex; align-items: center;
            justify-content: space-between; gap: ${px(24)}; }
  .esquerda { max-width: ${px(620)}; min-width: 0; }
  .preco { font-size: ${px(92)}; font-weight: 800; line-height: 1; letter-spacing: ${px(-3)}; }
  .nome { margin-top: ${px(14)}; font-size: ${px(38)}; line-height: 1.12; max-height: ${px(88)}; overflow: hidden; }
  .direita { width: ${px(400)}; text-align: center; flex: none; }
  .barras img { width: ${px(400)}; height: ${px(110)}; }
  .codigo { margin-top: ${px(8)}; font-size: ${px(34)}; letter-spacing: ${px(5)}; }
</style></head><body>
  <div class="foto">${photo}</div>
  <div class="rodape">
    <div class="esquerda">
      <div class="preco">${escapeHtml(price)}</div>
      <div class="nome">${escapeHtml(product.name)}</div>
    </div>
    <div class="direita">
      <div class="barras"><img src="${escapeHtml(barcodeUrl)}" alt="Código de barras"></div>
      <div class="codigo">${escapeHtml(product.sku)}</div>
    </div>
  </div>
</body></html>`;
}

// Renderiza o HTML numa janela oculta do próprio Electron e devolve o PNG.
function createCardRenderer({
  BrowserWindow,
  tempRoot,
  fsImpl = fs,
  pathImpl = path,
  size = CARD_SIZE,
  height = CARD_HEIGHT,
} = {}) {
  if (!BrowserWindow || typeof BrowserWindow !== 'function' || !tempRoot) {
    throw new Error('Renderizador de cards mal configurado.');
  }
  const directory = pathImpl.join(tempRoot, 'Cards');
  let window = null;

  function getWindow() {
    if (window && !window.isDestroyed()) return window;
    window = new BrowserWindow({
      width: size,
      height,
      show: false,
      frame: false,
      backgroundColor: '#ffffff',
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        webSecurity: true,
        offscreen: true,
      },
    });
    window.setContentSize(size, height);
    return window;
  }

  async function render(html) {
    fsImpl.mkdirSync(directory, { recursive: true });
    const file = pathImpl.join(directory, `card-${randomUUID()}.html`);
    fsImpl.writeFileSync(file, html, 'utf8');
    const target = getWindow();
    try {
      await new Promise((resolve, reject) => {
        const onLoad = () => { cleanup(); resolve(); };
        const onFailure = (details) => {
          cleanup();
          reject(new Error(`Não foi possível renderizar o card: ${details?.reason || 'erro desconhecido'}`));
        };
        const cleanup = () => {
          target.webContents.removeListener('did-finish-load', onLoad);
          target.webContents.removeListener('render-process-gone', onFailure);
        };
        target.webContents.once('did-finish-load', onLoad);
        target.webContents.once('render-process-gone', onFailure);
        target.loadFile(file);
      });
      await target.webContents.executeJavaScript('Promise.resolve(document.fonts ? document.fonts.ready : null)');
      const image = await target.webContents.capturePage({ x: 0, y: 0, width: size, height });
      const real = image.getSize();
      return { png: image.toPNG(), width: real.width, height: real.height };
    } finally {
      try {
        fsImpl.unlinkSync(file);
      } catch {
        // Arquivo temporário sem importância se não puder ser removido.
      }
    }
  }

  function dispose() {
    if (window && !window.isDestroyed()) window.destroy();
    window = null;
  }

  return { render, dispose, size, height };
}

function createCardService({
  repository,
  renderer,
  getProduct,
  getProductImage,
  saveDatabase = () => {},
  log = () => {},
} = {}) {
  if (!repository || !renderer || typeof getProduct !== 'function') {
    throw new Error('Serviço de cards mal configurado.');
  }
  const inFlight = new Map();
  let generationQueue = Promise.resolve();

  function status(externalId, { includeData = true } = {}) {
    const id = String(externalId || '');
    const card = includeData
      ? repository.getCard(id)
      : (typeof repository.getCardMeta === 'function' ? repository.getCardMeta(id) : repository.getCard(id));
    const hasCard = Boolean(card && (includeData ? card.data : (card.has_data || card.file_name || card.data)));
    return {
      generated: hasCard,
      generating: inFlight.has(id),
      dataUrl: includeData && card?.data ? `data:image/png;base64,${card.data}` : null,
      signature: card?.signature || '',
      generatedAt: card?.generated_at || '',
      // O painel usa isso para trocar cards gerados em outra proporção.
      aspect: card?.width && card?.height ? card.width / card.height : null,
    };
  }

  async function generateOne(id, { persist = true } = {}) {
    if (!id) throw new Error('Produto inválido para gerar o card.');
    const product = getProduct(id);
    if (!product) throw new Error('Produto não encontrado para gerar o card.');
    let photoDataUrl = null;
    try {
      photoDataUrl = (await getProductImage(id, { deferSave: true }))?.dataUrl || null;
    } catch {
      photoDataUrl = null;
    }
    const barcodeUrl = await barcodeDataUrl(product.sku);
    const html = buildCardHtml({ product, photoDataUrl, barcodeUrl });
    const rendered = await renderer.render(html);
    const png = Buffer.isBuffer(rendered) ? rendered : rendered.png;
    const width = rendered.width || renderer.size || CARD_SIZE;
    const height = rendered.height || renderer.height || CARD_HEIGHT;
    repository.saveCard(id, {
      signature: cardSignature(product),
      data: Buffer.from(png).toString('base64'),
      generatedAt: new Date().toISOString(),
      width,
      height,
    });
    if (persist) saveDatabase();
    log('info', `Card do produto ${product.sku} gerado em ${width}x${height}.`);
    return status(id);
  }

  async function generate(externalId) {
    const id = String(externalId || '');
    if (!id) throw new Error('Produto inválido para gerar o card.');
    if (inFlight.has(id)) return inFlight.get(id);
    const promise = generationQueue.then(() => generateOne(id, { persist: true }));
    generationQueue = promise.catch(() => {});
    inFlight.set(id, promise);
    try {
      await promise;
    } finally {
      inFlight.delete(id);
    }
    return status(id);
  }

  async function generateMany(externalIds, { onProgress } = {}) {
    const ids = Array.from(new Set((externalIds || []).map((id) => String(id || '').trim()).filter(Boolean)));
    if (!ids.length) return { total: 0, success: 0, failures: 0 };

    const promise = generationQueue.then(async () => {
      let success = 0;
      let failures = 0;
      for (let index = 0; index < ids.length; index += 1) {
        const id = ids[index];
        try {
          await generateOne(id, { persist: false });
          success++;
        } catch {
          failures++;
        }
        if (typeof onProgress === 'function') {
          try { onProgress({ total: ids.length, done: index + 1, success, failures, id }); } catch {}
        }
        // Cede o event loop para a UI/IPC não travarem durante lotes grandes.
        await new Promise((resolve) => setImmediate(resolve));
      }
      if (success > 0) saveDatabase();
      return { total: ids.length, success, failures };
    });
    generationQueue = promise.catch(() => {});
    for (const id of ids) inFlight.set(id, promise);
    try {
      return await promise;
    } finally {
      for (const id of ids) inFlight.delete(id);
    }
  }

  // Chamado após cada sincronização: nome ou preço diferentes => card antigo é descartado.
  function invalidateIfChanged(product) {
    const id = product.externalId || product.id;
    const card = repository.getCard(id);
    if (!card) return false;
    if (card.signature === cardSignature(product)) return false;
    repository.deleteCard(id);
    saveDatabase();
    log('info', `Card de ${product.sku || product.name} removido: nome ou preço mudou no ERP.`);
    return true;
  }

  return { CARD_SIZE, CARD_HEIGHT, buildCardHtml, cardSignature, generate, generateMany, invalidateIfChanged, status };
}

module.exports = {
  CARD_SIZE,
  CARD_HEIGHT,
  barcodeDataUrl,
  buildCardHtml,
  cardSignature,
  createCardRenderer,
  createCardService,
  escapeHtml,
};
