const path = require('node:path');

const MAX_FILE_NAME_LENGTH = 120;

function normalizeMimeType(value) {
  return typeof value === 'string' ? value.split(';')[0].trim().toLowerCase() : '';
}

function sanitizeFileName(value) {
  if (typeof value !== 'string') return '';
  const baseName = path.basename(value.replace(/\\/g, '/')).replace(/[\u0000-\u001f\u007f]/g, '').trim();
  return baseName.slice(0, MAX_FILE_NAME_LENGTH);
}

function detectMediaSignature(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 12) return '';
  const ascii = (start, end) => buffer.subarray(start, end).toString('ascii');

  if (ascii(0, 5) === '%PDF-') return 'pdf';
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'jpeg';
  if (buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';

  if (ascii(0, 4) === 'RIFF') {
    const riffType = ascii(8, 12);
    if (riffType === 'WEBP') return 'webp';
    if (riffType === 'WAVE') return 'wav';
  }
  if (ascii(4, 8) === 'ftyp') return 'mp4';
  if (ascii(0, 4) === 'OggS') return 'ogg';
  if (ascii(0, 3) === 'ID3') return 'mp3';
  if (buffer[0] === 0xff && (buffer[1] & 0xe0) === 0xe0) return 'mp3';
  if (buffer.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]))) return 'webm';
  return '';
}

function decodeBase64File(file) {
  if (!file || typeof file !== 'object') throw new Error('Selecione um arquivo válido.');
  const fileName = sanitizeFileName(file.name);
  if (!fileName) throw new Error('O nome do arquivo é inválido.');
  if (typeof file.dataBase64 !== 'string' || !file.dataBase64) {
    throw new Error('Não foi possível ler o arquivo selecionado.');
  }
  if (file.dataBase64.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(file.dataBase64)) {
    throw new Error('O conteúdo do arquivo é inválido.');
  }

  let buffer;
  try {
    buffer = Buffer.from(file.dataBase64, 'base64');
  } catch {
    throw new Error('O conteúdo do arquivo é inválido.');
  }
  if (!buffer.length) throw new Error('O arquivo selecionado está vazio.');

  return {
    buffer,
    fileName,
    declaredMimeType: normalizeMimeType(file.mimeType),
    size: buffer.length,
    extension: path.extname(fileName).toLowerCase(),
  };
}

module.exports = {
  MAX_FILE_NAME_LENGTH,
  decodeBase64File,
  detectMediaSignature,
  normalizeMimeType,
  sanitizeFileName,
};
