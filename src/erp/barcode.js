'use strict';

// Leitura do Code128 estampado no card do produto. O decodificador roda no main
// (puro JavaScript, sem módulo nativo); a imagem chega como PNG do visualizador
// do WhatsApp, convertida em canvas no preload da sessão.

const { PNG } = require('pngjs');
const {
  BinaryBitmap,
  Code128Reader,
  DecodeHintType,
  HybridBinarizer,
  RGBLuminanceSource,
} = require('@zxing/library');

const MAX_PNG_BYTES = 24 * 1024 * 1024;
const MAX_PIXELS = 16 * 1000 * 1000;
const PNG_PREFIX = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/;

function decodeCode128FromDataUrl(dataUrl) {
  if (typeof dataUrl !== 'string') throw new Error('Imagem inválida.');
  const match = PNG_PREFIX.exec(dataUrl.trim());
  if (!match) throw new Error('A imagem do card não pôde ser preparada para leitura.');
  const buffer = Buffer.from(match[1], 'base64');
  if (!buffer.length || buffer.length > MAX_PNG_BYTES) throw new Error('Imagem muito grande para ler.');

  let png;
  try {
    png = PNG.sync.read(buffer);
  } catch {
    throw new Error('Não foi possível processar a imagem do card.');
  }
  const { width, height, data } = png;
  if (!width || !height || width * height > MAX_PIXELS) throw new Error('Imagem muito grande para ler.');

  // RGBLuminanceSource recebe um valor de luminância por pixel (pngjs devolve
  // RGBA); passar os 4 canais diretos faria o zxing enxergar 4x mais pixels.
  const luminances = new Uint8ClampedArray(width * height);
  for (let offset = 0, target = 0; offset < data.length; offset += 4, target += 1) {
    luminances[target] = (data[offset] * 77 + data[offset + 1] * 150 + data[offset + 2] * 29) >> 8;
  }
  const source = new RGBLuminanceSource(luminances, width, height);
  const bitmap = new BinaryBitmap(new HybridBinarizer(source));
  const hints = new Map();
  hints.set(DecodeHintType.TRY_HARDER, true);
  const reader = new Code128Reader();
  try {
    const result = reader.decode(bitmap, hints);
    return String(result.getText() || '').trim();
  } catch {
    return '';
  } finally {
    reader.reset();
  }
}

module.exports = { decodeCode128FromDataUrl };
