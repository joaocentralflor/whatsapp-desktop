const { decodeBase64File, detectMediaSignature } = require('./media-files');

const MAX_QUICK_MESSAGE_NAME_LENGTH = 60;
const MAX_QUICK_MESSAGE_CATEGORY_LENGTH = 40;
const MAX_QUICK_MESSAGE_CONTENT_LENGTH = 4096;
const MAX_QUICK_MESSAGE_BLOCKS = 1;
const MAX_QUICK_MESSAGE_BLOCK_FILES = 99;
const MAX_QUICK_MESSAGE_FILE_BYTES = 16 * 1024 * 1024;
const QUICK_MESSAGE_MEDIA_TYPES = ['text', 'audio', 'image', 'video', 'document'];
const MULTI_FILE_MEDIA_TYPES = new Set(['image', 'video']);
const BLOCK_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const MEDIA_RULES = {
  audio: {
    extensions: {
      '.ogg': 'audio/ogg',
      '.oga': 'audio/ogg',
      '.opus': 'audio/ogg',
      '.mp3': 'audio/mpeg',
      '.wav': 'audio/wav',
      '.m4a': 'audio/mp4',
    },
    signatures: new Set(['ogg', 'mp3', 'wav', 'mp4', 'webm']),
  },
  image: {
    extensions: {
      '.jpg': 'image/jpeg',
      '.jpeg': 'image/jpeg',
      '.png': 'image/png',
      '.webp': 'image/webp',
    },
    signatures: new Set(['jpeg', 'png', 'webp']),
  },
  video: {
    extensions: {
      '.mp4': 'video/mp4',
      '.webm': 'video/webm',
    },
    signatures: new Set(['mp4', 'webm']),
  },
  document: {
    extensions: {
      '.pdf': 'application/pdf',
    },
    signatures: new Set(['pdf']),
  },
};

function validateQuickMessageFileEntry(entry, index) {
  const label = `Arquivo ${index + 1}`;
  if (!entry || typeof entry !== 'object') {
    throw new Error(`${label}: configuração inválida.`);
  }
  const id = typeof entry.id === 'string' ? entry.id.trim() : '';
  if (id) {
    if (!BLOCK_ID_PATTERN.test(id)) throw new Error(`${label}: identificador inválido.`);
    return { id };
  }
  if (typeof entry.dataBase64 !== 'string' || !entry.dataBase64) {
    throw new Error(`${label}: selecione um arquivo.`);
  }
  return {
    name: typeof entry.name === 'string' ? entry.name : '',
    mimeType: typeof entry.mimeType === 'string' ? entry.mimeType : '',
    dataBase64: entry.dataBase64,
  };
}

function validateQuickMessageBlock(block, index) {
  const label = `Bloco ${index + 1}`;
  if (!block || typeof block !== 'object') {
    throw new Error(`${label}: configuração inválida.`);
  }
  if (!QUICK_MESSAGE_MEDIA_TYPES.includes(block.mediaType)) {
    throw new Error(`${label}: selecione um tipo de mídia válido.`);
  }
  if (typeof block.content !== 'string' || block.content.length > MAX_QUICK_MESSAGE_CONTENT_LENGTH) {
    throw new Error(`${label}: o texto deve conter no máximo 4096 caracteres.`);
  }
  if (block.mediaType === 'text' && !block.content.trim()) {
    throw new Error(`${label}: escreva o texto da mensagem.`);
  }
  const id = typeof block.id === 'string' ? block.id.trim() : '';
  if (id && !BLOCK_ID_PATTERN.test(id)) {
    throw new Error(`${label}: identificador inválido.`);
  }

  const rawFiles = Array.isArray(block.files) ? block.files : [];
  if (block.mediaType === 'text' && rawFiles.length) {
    throw new Error(`${label}: blocos de texto não aceitam arquivos.`);
  }
  const maxFiles = MULTI_FILE_MEDIA_TYPES.has(block.mediaType) ? MAX_QUICK_MESSAGE_BLOCK_FILES : 1;
  if (rawFiles.length > maxFiles) {
    throw new Error(maxFiles === 1
      ? `${label}: este tipo de mídia aceita apenas um arquivo.`
      : `${label}: selecione no máximo ${maxFiles} arquivos.`);
  }
  if (block.mediaType !== 'text' && !rawFiles.length) {
    throw new Error(`${label}: selecione ao menos um arquivo.`);
  }

  return {
    id,
    mediaType: block.mediaType,
    content: block.content.trim(),
    files: rawFiles.map(validateQuickMessageFileEntry),
  };
}

function validateQuickMessage(input) {
  if (!input || typeof input !== 'object') throw new Error('Configuração de mensagem rápida inválida.');
  if (
    typeof input.name !== 'string'
    || !input.name.trim()
    || input.name.trim().length > MAX_QUICK_MESSAGE_NAME_LENGTH
  ) {
    throw new Error('O nome interno deve conter de 1 a 60 caracteres.');
  }
  if (typeof input.category !== 'string' || input.category.trim().length > MAX_QUICK_MESSAGE_CATEGORY_LENGTH) {
    throw new Error('A categoria deve conter no máximo 40 caracteres.');
  }
  if (!Array.isArray(input.blocks) || !input.blocks.length) {
    throw new Error('Adicione um bloco à mensagem rápida.');
  }
  if (input.blocks.length !== MAX_QUICK_MESSAGE_BLOCKS) {
    throw new Error('A mensagem rápida deve ter exatamente um bloco.');
  }

  return {
    name: input.name.trim(),
    category: input.category.trim(),
    blocks: input.blocks.map(validateQuickMessageBlock),
  };
}

function validateQuickMessageFile(mediaType, file) {
  const rule = MEDIA_RULES[mediaType];
  if (!rule) throw new Error('Este tipo de mídia não aceita arquivo.');
  const decoded = decodeBase64File(file);
  if (decoded.size > MAX_QUICK_MESSAGE_FILE_BYTES) {
    throw new Error('O arquivo deve ter no máximo 16 MB.');
  }
  const mimeType = rule.extensions[decoded.extension];
  if (!mimeType) {
    throw new Error('Formato de arquivo não suportado para este tipo de mídia.');
  }
  const signature = detectMediaSignature(decoded.buffer);
  if (!rule.signatures.has(signature)) {
    throw new Error('O conteúdo do arquivo não corresponde ao formato declarado.');
  }
  return {
    buffer: decoded.buffer,
    fileName: decoded.fileName,
    mimeType,
    size: decoded.size,
    extension: decoded.extension,
  };
}

function getAllowedExtensions(mediaType) {
  return Object.keys(MEDIA_RULES[mediaType]?.extensions || {});
}

module.exports = {
  MAX_QUICK_MESSAGE_BLOCKS,
  MAX_QUICK_MESSAGE_BLOCK_FILES,
  MAX_QUICK_MESSAGE_CATEGORY_LENGTH,
  MAX_QUICK_MESSAGE_CONTENT_LENGTH,
  MAX_QUICK_MESSAGE_FILE_BYTES,
  MAX_QUICK_MESSAGE_NAME_LENGTH,
  QUICK_MESSAGE_MEDIA_TYPES,
  getAllowedExtensions,
  validateQuickMessage,
  validateQuickMessageBlock,
  validateQuickMessageFile,
};
