const test = require('node:test');
const assert = require('node:assert/strict');
const { validateQuickMessage, validateQuickMessageFile } = require('../src/quick-messages');

function pdfBuffer() {
  return Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF');
}

function pngBuffer() {
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    Buffer.alloc(24),
  ]);
}

function oggBuffer() {
  return Buffer.concat([Buffer.from('OggS'), Buffer.alloc(28)]);
}

test('quick messages validate a single text block without template metadata', () => {
  assert.deepEqual(validateQuickMessage({
    name: '  Saudação inicial ',
    category: ' Atendimento ',
    blocks: [
      { mediaType: 'text', content: '  Olá! Como posso ajudar?  ' },
    ],
  }), {
    name: 'Saudação inicial',
    category: 'Atendimento',
    blocks: [
      { id: '', mediaType: 'text', content: 'Olá! Como posso ajudar?', files: [] },
    ],
  });
});

test('quick messages accept a single media block', () => {
  const photo = pngBuffer().toString('base64');
  assert.deepEqual(validateQuickMessage({
    name: 'Comprovante',
    category: 'Atendimento',
    blocks: [{
      mediaType: 'image',
      content: '  Segue o comprovante.  ',
      files: [{ name: 'foto.png', mimeType: 'image/png', dataBase64: photo }],
    }],
  }), {
    name: 'Comprovante',
    category: 'Atendimento',
    blocks: [
      {
        id: '',
        mediaType: 'image',
        content: 'Segue o comprovante.',
        files: [{ name: 'foto.png', mimeType: 'image/png', dataBase64: photo }],
      },
    ],
  });
});

test('image blocks accept several files and keep existing entries by id', () => {
  const existingId = '11111111-1111-1111-1111-111111111111';
  const photo = pngBuffer().toString('base64');
  const validated = validateQuickMessage({
    name: 'Álbum',
    category: '',
    blocks: [{
      mediaType: 'image',
      content: 'Fotos do produto',
      files: [
        { id: existingId },
        { name: 'frente.png', mimeType: 'image/png', dataBase64: photo },
        { name: 'verso.png', mimeType: 'image/png', dataBase64: photo },
      ],
    }],
  });
  assert.deepEqual(validated.blocks[0].files, [
    { id: existingId },
    { name: 'frente.png', mimeType: 'image/png', dataBase64: photo },
    { name: 'verso.png', mimeType: 'image/png', dataBase64: photo },
  ]);
});

test('block file limits depend on the media type', () => {
  const photo = pngBuffer().toString('base64');
  const imageFiles = Array.from({ length: 99 }, (_, index) => ({
    name: `foto-${index}.png`,
    mimeType: 'image/png',
    dataBase64: photo,
  }));
  assert.doesNotThrow(() => validateQuickMessage({
    name: 'Noventa e nove fotos',
    category: '',
    blocks: [{ mediaType: 'image', content: '', files: imageFiles }],
  }));
  assert.throws(() => validateQuickMessage({
    name: 'Cem fotos',
    category: '',
    blocks: [{
      mediaType: 'image',
      content: '',
      files: [...imageFiles, { name: 'extra.png', mimeType: 'image/png', dataBase64: photo }],
    }],
  }), /no máximo 99 arquivos/);
  assert.throws(() => validateQuickMessage({
    name: 'Dois áudios',
    category: '',
    blocks: [{
      mediaType: 'audio',
      content: '',
      files: [
        { name: 'recado-1.ogg', mimeType: 'audio/ogg', dataBase64: oggBuffer().toString('base64') },
        { name: 'recado-2.ogg', mimeType: 'audio/ogg', dataBase64: oggBuffer().toString('base64') },
      ],
    }],
  }), /apenas um arquivo/);
  assert.throws(() => validateQuickMessage({
    name: 'Texto com arquivo',
    category: '',
    blocks: [{
      mediaType: 'text',
      content: 'Oi',
      files: [{ name: 'foto.png', mimeType: 'image/png', dataBase64: photo }],
    }],
  }), /não aceitam arquivos/);
  assert.throws(() => validateQuickMessage({
    name: 'Sem arquivo',
    category: '',
    blocks: [{ mediaType: 'image', content: '' }],
  }), /ao menos um arquivo/);
});

test('quick messages require blocks and valid text content', () => {
  assert.throws(() => validateQuickMessage({
    name: 'Sem blocos',
    category: '',
    blocks: [],
  }), /bloco/);
  assert.throws(() => validateQuickMessage({
    name: 'Vazio',
    category: '',
    blocks: [{ mediaType: 'text', content: '   ' }],
  }), /texto/);
  assert.throws(() => validateQuickMessage({
    name: 'Tipo inválido',
    category: '',
    blocks: [{ mediaType: 'gif', content: '' }],
  }), /tipo de mídia/);
  assert.throws(() => validateQuickMessage({
    name: 'Muitos blocos',
    category: '',
    blocks: Array.from({ length: 2 }, () => ({ mediaType: 'text', content: 'Oi' })),
  }), /exatamente um bloco/);
});

test('quick message media accepts a PDF only for document templates', () => {
  const file = {
    name: 'orcamento.pdf',
    mimeType: 'application/pdf',
    dataBase64: pdfBuffer().toString('base64'),
  };
  const validated = validateQuickMessageFile('document', file);
  assert.equal(validated.fileName, 'orcamento.pdf');
  assert.equal(validated.mimeType, 'application/pdf');
  assert.equal(validated.extension, '.pdf');
  assert.deepEqual(validated.buffer, pdfBuffer());
  assert.throws(() => validateQuickMessageFile('image', file), /não suportado/);
});

test('quick message media validates image signatures and rejects mismatched content', () => {
  const validated = validateQuickMessageFile('image', {
    name: 'foto.png',
    mimeType: 'image/png',
    dataBase64: pngBuffer().toString('base64'),
  });
  assert.equal(validated.mimeType, 'image/png');

  assert.throws(() => validateQuickMessageFile('image', {
    name: 'foto.png',
    mimeType: 'image/png',
    dataBase64: pdfBuffer().toString('base64'),
  }), /não corresponde/);
});

test('quick message media validates audio signatures', () => {
  const validated = validateQuickMessageFile('audio', {
    name: 'recado.ogg',
    mimeType: 'audio/ogg',
    dataBase64: oggBuffer().toString('base64'),
  });
  assert.equal(validated.mimeType, 'audio/ogg');
  assert.equal(validated.extension, '.ogg');
});

test('quick message media rejects base64 payloads with invalid characters', () => {
  assert.throws(() => validateQuickMessageFile('document', {
    name: 'arquivo.pdf',
    mimeType: 'application/pdf',
    dataBase64: 'not-valid-base64!',
  }), /inválido/);
});
