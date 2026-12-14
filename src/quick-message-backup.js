const path = require('node:path');
const {
  MAX_QUICK_MESSAGE_FILE_BYTES,
  validateQuickMessage,
} = require('./quick-messages');

const QUICK_MESSAGE_BACKUP_FORMAT = 'whatsapp-desktop-quick-messages';
const QUICK_MESSAGE_BACKUP_VERSION = 1;
const QUICK_MESSAGE_ZIP_VERSION = 2;
const QUICK_MESSAGE_MANIFEST_NAME = 'mensagens-rapidas.json';
const QUICK_MESSAGE_FILES_FOLDER = 'arquivos';
const ZIP_FILE_PATTERN = /^arquivos\/[0-9]{4}\.[a-z0-9]+$/;

function normalizeOptions(options) {
  const source = typeof options === 'function' ? { now: options } : (options || {});
  return {
    now: typeof source.now === 'function' ? source.now : () => new Date().toISOString(),
    onMessageError: typeof source.onMessageError === 'function' ? source.onMessageError : null,
  };
}

function messageWarning(message, error) {
  return `"${message?.name || 'Sem nome'}": ${error.message}`;
}

function assertManifest(payload, versions) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new Error('Arquivo de mensagens rápidas inválido.');
  }
  if (payload.format !== QUICK_MESSAGE_BACKUP_FORMAT) {
    throw new Error('Este arquivo não é um backup de mensagens rápidas.');
  }
  if (!versions.includes(payload.version)) {
    throw new Error('Versão do arquivo de mensagens rápidas não suportada.');
  }
  if (!Array.isArray(payload.messages)) {
    throw new Error('O arquivo não contém mensagens rápidas.');
  }
}

function validateManifestMessages(payload, resolveBase64) {
  return payload.messages.map((raw, index) => {
    if (!raw || typeof raw !== 'object') {
      throw new Error(`Mensagem ${index + 1}: configuração inválida.`);
    }
    const blocks = Array.isArray(raw.blocks) ? raw.blocks : [];
    try {
      return validateQuickMessage({
        name: raw.name,
        category: raw.category,
        blocks: blocks.map((block) => {
          const files = Array.isArray(block?.files) ? block.files : [];
          return {
            mediaType: block?.mediaType,
            content: block?.content,
            files: files.map((file) => ({
              name: file?.name,
              mimeType: file?.mimeType,
              dataBase64: resolveBase64(file || {}),
            })),
          };
        }),
      });
    } catch (error) {
      throw new Error(`Mensagem ${index + 1}: ${error.message}`);
    }
  });
}

// Formato antigo: JSON com a mídia embutida em base64. Mantido para ler
// backups gerados por versões anteriores do aplicativo.
function buildQuickMessageBackup(messages, readFile, options = {}) {
  if (!Array.isArray(messages)) throw new Error('Lista de mensagens rápidas inválida.');
  if (typeof readFile !== 'function') throw new Error('Leitor de arquivos inválido.');
  const { now, onMessageError } = normalizeOptions(options);

  const exportMessage = (message) => {
    if (!message || typeof message !== 'object') {
      throw new Error('Mensagem rápida inválida no backup.');
    }
    const blocks = Array.isArray(message.blocks) ? message.blocks : [];
    return {
      name: message.name,
      category: message.category,
      blocks: blocks.map((block) => {
        const files = Array.isArray(block.files) ? block.files : [];
        return {
          mediaType: block.mediaType,
          content: typeof block.content === 'string' ? block.content : '',
          files: files.map((file) => {
            const contents = typeof file.storedFile === 'string' && file.storedFile
              ? readFile(file.storedFile)
              : null;
            const label = file.fileName || 'arquivo';
            if (!Buffer.isBuffer(contents) || !contents.length) {
              throw new Error(`O arquivo ${label} da mensagem "${message.name}" não está disponível.`);
            }
            if (contents.length > MAX_QUICK_MESSAGE_FILE_BYTES) {
              throw new Error(`O arquivo ${label} da mensagem "${message.name}" excede o limite de 16 MB.`);
            }
            return {
              name: file.fileName || '',
              mimeType: file.mimeType || '',
              fileSize: contents.length,
              dataBase64: contents.toString('base64'),
            };
          }),
        };
      }),
    };
  };

  const exported = [];
  for (const message of messages) {
    try {
      exported.push(exportMessage(message));
    } catch (error) {
      if (!onMessageError) throw error;
      onMessageError(messageWarning(message, error));
    }
  }

  return {
    format: QUICK_MESSAGE_BACKUP_FORMAT,
    version: QUICK_MESSAGE_BACKUP_VERSION,
    exportedAt: now(),
    messages: exported,
  };
}

function parseQuickMessageBackup(payload) {
  assertManifest(payload, [QUICK_MESSAGE_BACKUP_VERSION]);
  return validateManifestMessages(payload, (file) => file.dataBase64);
}

// Formato atual: um ZIP com o manifesto e os arquivos reais em "arquivos/".
function buildQuickMessageZipBackup(messages, options = {}) {
  if (!Array.isArray(messages)) throw new Error('Lista de mensagens rápidas inválida.');
  if (typeof options.readFile !== 'function') throw new Error('Leitor de arquivos inválido.');
  const { now, onMessageError } = normalizeOptions(options);

  const exported = [];
  const files = [];
  let fileIndex = 0;
  for (const message of messages) {
    const pendingFiles = [];
    try {
      if (!message || typeof message !== 'object') {
        throw new Error('Mensagem rápida inválida no backup.');
      }
      const blocks = Array.isArray(message.blocks) ? message.blocks : [];
      const exportedBlocks = blocks.map((block) => {
        const sourceFiles = Array.isArray(block.files) ? block.files : [];
        return {
          mediaType: block.mediaType,
          content: typeof block.content === 'string' ? block.content : '',
          files: sourceFiles.map((file) => {
            const contents = typeof file.storedFile === 'string' && file.storedFile
              ? options.readFile(file.storedFile)
              : null;
            const label = file.fileName || 'arquivo';
            if (!Buffer.isBuffer(contents) || !contents.length) {
              throw new Error(`O arquivo ${label} da mensagem "${message.name}" não está disponível.`);
            }
            if (contents.length > MAX_QUICK_MESSAGE_FILE_BYTES) {
              throw new Error(`O arquivo ${label} da mensagem "${message.name}" excede o limite de 16 MB.`);
            }
            fileIndex += 1;
            const extension = path.extname(file.fileName || '').toLowerCase().replace(/[^.a-z0-9]/g, '');
            const entryPath = `${QUICK_MESSAGE_FILES_FOLDER}/${String(fileIndex).padStart(4, '0')}${extension}`;
            pendingFiles.push({ path: entryPath, buffer: contents });
            return {
              name: file.fileName || '',
              mimeType: file.mimeType || '',
              fileSize: contents.length,
              path: entryPath,
            };
          }),
        };
      });
      exported.push({ name: message.name, category: message.category, blocks: exportedBlocks });
      files.push(...pendingFiles);
    } catch (error) {
      if (!onMessageError) throw error;
      onMessageError(messageWarning(message, error));
    }
  }

  return {
    manifest: {
      format: QUICK_MESSAGE_BACKUP_FORMAT,
      version: QUICK_MESSAGE_ZIP_VERSION,
      exportedAt: now(),
      messages: exported,
    },
    files,
  };
}

function parseQuickMessageZipBackup(payload, readEntry = null) {
  assertManifest(payload, [QUICK_MESSAGE_BACKUP_VERSION, QUICK_MESSAGE_ZIP_VERSION]);
  const legacy = payload.version === QUICK_MESSAGE_BACKUP_VERSION;
  return validateManifestMessages(payload, (file) => {
    if (legacy) return file.dataBase64;
    if (typeof readEntry !== 'function') {
      throw new Error('O arquivo de mensagens rápidas não contém a mídia esperada.');
    }
    if (typeof file.path !== 'string' || !ZIP_FILE_PATTERN.test(file.path)) {
      throw new Error('Um arquivo do backup tem caminho inválido.');
    }
    const contents = readEntry(file.path);
    if (!Buffer.isBuffer(contents) || !contents.length) {
      throw new Error(`O arquivo ${file.name || 'da mensagem'} não está presente no pacote.`);
    }
    if (contents.length > MAX_QUICK_MESSAGE_FILE_BYTES) {
      throw new Error(`O arquivo ${file.name || 'da mensagem'} excede o limite de 16 MB.`);
    }
    return contents.toString('base64');
  });
}

module.exports = {
  QUICK_MESSAGE_BACKUP_FORMAT,
  QUICK_MESSAGE_BACKUP_VERSION,
  QUICK_MESSAGE_ZIP_VERSION,
  QUICK_MESSAGE_MANIFEST_NAME,
  QUICK_MESSAGE_FILES_FOLDER,
  buildQuickMessageBackup,
  parseQuickMessageBackup,
  buildQuickMessageZipBackup,
  parseQuickMessageZipBackup,
};
