const test = require('node:test');
const assert = require('node:assert/strict');
const {
  decodeAudioInput,
  normalizeTranscript,
  requestTranscription,
} = require('../src/speech-to-text');

function oggBuffer() {
  return Buffer.concat([Buffer.from('OggS'), Buffer.alloc(28)]);
}

test('speech-to-text accepts WhatsApp OGG audio and builds a Whisper multipart request', async () => {
  const audio = decodeAudioInput({
    dataBase64: oggBuffer().toString('base64'),
    mimeType: 'audio/ogg; codecs=opus',
    fileName: 'voz.ogg',
  });
  assert.equal(audio.mimeType, 'audio/ogg');
  assert.equal(audio.fileName, 'audio.ogg');

  let request;
  const transcript = await requestTranscription({
    provider: { baseUrl: 'https://api.example.com/v1', model: 'whisper-1' },
    apiKey: 'secret-key',
    audio,
    language: 'pt',
    fetchImpl: async (url, options) => {
      request = { url, options };
      return {
        ok: true,
        text: async () => JSON.stringify({ text: '  Olá, tudo bem?  ' }),
      };
    },
  });

  assert.equal(request.url, 'https://api.example.com/v1/audio/transcriptions');
  assert.equal(request.options.method, 'POST');
  assert.equal(request.options.headers.Authorization, 'Bearer secret-key');
  assert.equal(request.options.body.get('model'), 'whisper-1');
  assert.equal(request.options.body.get('language'), 'pt');
  assert.equal(request.options.body.get('response_format'), 'json');
  const file = request.options.body.get('file');
  assert.equal(file.name, 'audio.ogg');
  assert.equal(file.type, 'audio/ogg');
  assert.equal(file.size, oggBuffer().length);
  assert.equal(transcript, 'Olá, tudo bem?');
});

test('speech-to-text accepts a plain text provider response', async () => {
  const transcript = await requestTranscription({
    provider: { baseUrl: 'https://api.example.com/v1', model: 'whisper-1' },
    apiKey: 'secret-key',
    audio: { buffer: oggBuffer(), fileName: 'audio.ogg', mimeType: 'audio/ogg' },
    fetchImpl: async () => ({ ok: true, text: async () => 'Transcrição simples.' }),
  });
  assert.equal(transcript, 'Transcrição simples.');
});

test('speech-to-text reports provider failures and empty transcriptions', async () => {
  await assert.rejects(requestTranscription({
    provider: { baseUrl: 'https://api.example.com/v1', model: 'whisper-1' },
    apiKey: 'secret-key',
    audio: { buffer: oggBuffer(), fileName: 'audio.ogg', mimeType: 'audio/ogg' },
    fetchImpl: async () => ({
      ok: false,
      status: 401,
      text: async () => JSON.stringify({ error: { message: 'invalid api key' } }),
    }),
  }), /invalid api key/);

  await assert.rejects(requestTranscription({
    provider: { baseUrl: 'https://api.example.com/v1', model: 'whisper-1' },
    apiKey: 'secret-key',
    audio: { buffer: oggBuffer(), fileName: 'audio.ogg', mimeType: 'audio/ogg' },
    fetchImpl: async () => ({ ok: true, text: async () => JSON.stringify({ text: '   ' }) }),
  }), /Não foi possível transcrever/);
});

test('speech-to-text rejects unsupported or invalid audio payloads', () => {
  assert.throws(() => decodeAudioInput({
    dataBase64: Buffer.from('apenas texto comum no arquivo').toString('base64'),
    mimeType: 'audio/ogg',
    fileName: 'audio.ogg',
  }), /não é suportado/);

  assert.throws(() => decodeAudioInput({
    dataBase64: oggBuffer().toString('base64'),
    mimeType: 'audio/ogg',
    fileName: 'audio.exe',
  }), /não é suportado/);

  assert.throws(() => decodeAudioInput({
    dataBase64: 'invalid!',
    mimeType: 'audio/ogg',
    fileName: 'audio.ogg',
  }), /não foi carregado/);
});

test('transcript normalization removes carriage returns and excess blank lines', () => {
  assert.equal(normalizeTranscript('  Olá\r\n\r\n\r\nMundo  '), 'Olá\n\nMundo');
});
