const test = require('node:test');
const assert = require('node:assert/strict');
const AdmZip = require('adm-zip');
const {
  QUICK_MESSAGE_BACKUP_FORMAT,
  QUICK_MESSAGE_BACKUP_VERSION,
  QUICK_MESSAGE_ZIP_VERSION,
  QUICK_MESSAGE_MANIFEST_NAME,
  buildQuickMessageBackup,
  parseQuickMessageBackup,
  buildQuickMessageZipBackup,
  parseQuickMessageZipBackup,
} = require('../src/quick-message-backup');

function pngBuffer() {
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    Buffer.alloc(24),
  ]);
}

test('backup includes text, category and media files as base64 without internal ids', () => {
  const photo = pngBuffer();
  const backup = buildQuickMessageBackup([
    {
      id: 'message-id',
      name: 'Saudação',
      category: 'Atendimento',
      blocks: [{ id: 'block-id', mediaType: 'text', content: 'Olá!', files: [] }],
    },
    {
      id: 'other-id',
      name: 'Comprovante',
      category: '',
      blocks: [{
        id: 'image-block-id',
        mediaType: 'image',
        content: '',
        files: [{
          id: 'file-id',
          storedFile: 'stored.png',
          fileName: 'foto.png',
          mimeType: 'image/png',
          fileSize: photo.length,
        }],
      }],
    },
  ], (storedFile) => (storedFile === 'stored.png' ? photo : null), () => '2026-01-01T00:00:00.000Z');

  assert.equal(backup.format, QUICK_MESSAGE_BACKUP_FORMAT);
  assert.equal(backup.version, QUICK_MESSAGE_BACKUP_VERSION);
  assert.equal(backup.exportedAt, '2026-01-01T00:00:00.000Z');
  assert.equal(backup.messages.length, 2);
  assert.deepEqual(backup.messages[0], {
    name: 'Saudação',
    category: 'Atendimento',
    blocks: [{ mediaType: 'text', content: 'Olá!', files: [] }],
  });
  assert.deepEqual(backup.messages[1], {
    name: 'Comprovante',
    category: '',
    blocks: [{
      mediaType: 'image',
      content: '',
      files: [{
        name: 'foto.png',
        mimeType: 'image/png',
        fileSize: photo.length,
        dataBase64: photo.toString('base64'),
      }],
    }],
  });
  assert.ok(!JSON.stringify(backup).includes('message-id'));
  assert.ok(!JSON.stringify(backup).includes('file-id'));
});

test('backup fails clearly when a media file is missing', () => {
  assert.throws(() => buildQuickMessageBackup([
    {
      name: 'Comprovante',
      category: '',
      blocks: [{
        mediaType: 'image',
        content: '',
        files: [{ storedFile: 'missing.png', fileName: 'foto.png' }],
      }],
    },
  ], () => null), /não está disponível/);
});

test('backup can skip broken messages and report warnings', () => {
  const warnings = [];
  const backup = buildQuickMessageBackup([
    {
      name: 'Comprovante',
      category: '',
      blocks: [{
        mediaType: 'image',
        content: '',
        files: [{ storedFile: 'missing.png', fileName: 'foto.png' }],
      }],
    },
    {
      name: 'Saudação',
      category: 'Atendimento',
      blocks: [{ mediaType: 'text', content: 'Olá!', files: [] }],
    },
  ], () => null, { onMessageError: (warning) => warnings.push(warning) });

  assert.equal(backup.messages.length, 1);
  assert.equal(backup.messages[0].name, 'Saudação');
  assert.deepEqual(warnings, ['"Comprovante": O arquivo foto.png da mensagem "Comprovante" não está disponível.']);
});

test('parse validates a backup and prepares messages for fresh ids', () => {
  const photo = pngBuffer().toString('base64');
  const messages = parseQuickMessageBackup({
    format: QUICK_MESSAGE_BACKUP_FORMAT,
    version: QUICK_MESSAGE_BACKUP_VERSION,
    messages: [
      {
        id: 'old-id',
        name: '  Saudação  ',
        category: ' Atendimento ',
        blocks: [{
          id: 'old-block',
          mediaType: 'text',
          content: '  Olá!  ',
          files: [],
        }],
      },
      {
        name: 'Comprovante',
        category: '',
        blocks: [{
          mediaType: 'image',
          content: '',
          files: [{ name: 'foto.png', mimeType: 'image/png', dataBase64: photo }],
        }],
      },
    ],
  });

  assert.equal(messages.length, 2);
  assert.deepEqual(messages[0], {
    name: 'Saudação',
    category: 'Atendimento',
    blocks: [{ id: '', mediaType: 'text', content: 'Olá!', files: [] }],
  });
  assert.deepEqual(messages[1], {
    name: 'Comprovante',
    category: '',
    blocks: [{
      id: '',
      mediaType: 'image',
      content: '',
      files: [{ name: 'foto.png', mimeType: 'image/png', dataBase64: photo }],
    }],
  });
});

test('zip backup carries the actual media files and round-trips through a zip', () => {
  const photo = pngBuffer();
  const backup = buildQuickMessageZipBackup([
    {
      name: 'Comprovante',
      category: 'Atendimento',
      blocks: [{
        mediaType: 'image',
        content: 'Segue o comprovante.',
        files: [{
          storedFile: 'stored.png',
          fileName: 'foto.png',
          mimeType: 'image/png',
          fileSize: photo.length,
        }],
      }],
    },
  ], {
    readFile: (storedFile) => (storedFile === 'stored.png' ? photo : null),
    now: () => '2026-01-01T00:00:00.000Z',
  });

  assert.equal(backup.manifest.version, QUICK_MESSAGE_ZIP_VERSION);
  assert.equal(backup.files.length, 1);
  assert.equal(backup.files[0].path, 'arquivos/0001.png');
  assert.deepEqual(backup.files[0].buffer, photo);
  assert.equal(backup.manifest.messages[0].blocks[0].files[0].path, 'arquivos/0001.png');

  const zip = new AdmZip();
  zip.addFile(QUICK_MESSAGE_MANIFEST_NAME, Buffer.from(JSON.stringify(backup.manifest), 'utf8'));
  for (const file of backup.files) zip.addFile(file.path, file.buffer);
  const reopened = new AdmZip(zip.toBuffer());
  const manifest = JSON.parse(reopened.getEntry(QUICK_MESSAGE_MANIFEST_NAME).getData().toString('utf8'));
  const messages = parseQuickMessageZipBackup(
    manifest,
    (entryPath) => reopened.getEntry(entryPath)?.getData() || null,
  );

  assert.equal(messages.length, 1);
  assert.equal(messages[0].name, 'Comprovante');
  assert.equal(messages[0].blocks[0].content, 'Segue o comprovante.');
  assert.deepEqual(messages[0].blocks[0].files, [{
    name: 'foto.png',
    mimeType: 'image/png',
    dataBase64: photo.toString('base64'),
  }]);
});

test('zip import rejects paths outside the media folder', () => {
  assert.throws(() => parseQuickMessageZipBackup({
    format: QUICK_MESSAGE_BACKUP_FORMAT,
    version: QUICK_MESSAGE_ZIP_VERSION,
    messages: [{
      name: 'Comprovante',
      category: '',
      blocks: [{
        mediaType: 'image',
        content: '',
        files: [{ name: 'foto.png', mimeType: 'image/png', path: '../app.sqlite3' }],
      }],
    }],
  }, () => pngBuffer()), /caminho inválido/);
});

test('zip import still reads legacy base64 backups', () => {
  const photo = pngBuffer().toString('base64');
  const messages = parseQuickMessageZipBackup({
    format: QUICK_MESSAGE_BACKUP_FORMAT,
    version: QUICK_MESSAGE_BACKUP_VERSION,
    messages: [{
      name: 'Comprovante',
      category: '',
      blocks: [{
        mediaType: 'image',
        content: '',
        files: [{ name: 'foto.png', mimeType: 'image/png', dataBase64: photo }],
      }],
    }],
  });
  assert.deepEqual(messages[0].blocks[0].files[0], {
    name: 'foto.png',
    mimeType: 'image/png',
    dataBase64: photo,
  });
});

test('parse rejects unsupported files and invalid messages', () => {
  assert.throws(() => parseQuickMessageBackup({ format: 'outro', version: 1, messages: [] }), /não é um backup/);
  assert.throws(() => parseQuickMessageBackup({
    format: QUICK_MESSAGE_BACKUP_FORMAT,
    version: 99,
    messages: [],
  }), /não suportada/);
  assert.throws(() => parseQuickMessageBackup({
    format: QUICK_MESSAGE_BACKUP_FORMAT,
    version: QUICK_MESSAGE_BACKUP_VERSION,
    messages: [{ name: 'Vazio', category: '', blocks: [{ mediaType: 'text', content: '  ' }] }],
  }), /Mensagem 1:.*texto/);
});
