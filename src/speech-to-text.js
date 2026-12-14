const { detectMediaSignature, sanitizeFileName } = require('./media-files');

const MAX_AUDIO_BYTES = 16 * 1024 * 1024;
const MAX_TRANSCRIPT_LENGTH = 12000;
const MAX_BASE64_LENGTH = Math.ceil(MAX_AUDIO_BYTES / 3) * 4 + 4;

const AUDIO_EXTENSIONS = {
  '.ogg': 'audio/ogg',
  '.oga': 'audio/ogg',
  '.opus': 'audio/ogg',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.m4a': 'audio/mp4',
  '.webm': 'audio/webm',
};
const AUDIO_SIGNATURES = new Set(['ogg', 'mp3', 'wav', 'mp4', 'webm']);
const SIGNATURE_EXTENSIONS = {
  ogg: new Set(['.ogg', '.oga', '.opus']),
  mp3: new Set(['.mp3']),
  wav: new Set(['.wav']),
  mp4: new Set(['.m4a']),
  webm: new Set(['.webm']),
};
const SIGNATURE_DEFAULT_EXTENSION = {
  ogg: '.ogg',
  mp3: '.mp3',
  wav: '.wav',
  mp4: '.m4a',
  webm: '.webm',
};

function resolveAudioExtension(fileName, mimeType, signature) {
  const name = sanitizeFileName(fileName);
  const extension = name.includes('.') ? `.${name.split('.').pop().toLowerCase()}` : '';
  if (extension) {
    if (!AUDIO_EXTENSIONS[extension]) return '';
    if (!SIGNATURE_EXTENSIONS[signature]?.has(extension)) return '';
    return extension;
  }
  return SIGNATURE_DEFAULT_EXTENSION[signature] || '';
}

function decodeAudioInput({ dataBase64, mimeType, fileName }) {
  if (typeof dataBase64 !== 'string' || !dataBase64) {
    throw new Error('O áudio não foi carregado corretamente.');
  }
  if (dataBase64.length > MAX_BASE64_LENGTH) {
    throw new Error('O áudio excede o limite de 16 MB.');
  }
  if (dataBase64.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(dataBase64)) {
    throw new Error('O áudio não foi carregado corretamente.');
  }

  const buffer = Buffer.from(dataBase64, 'base64');
  if (!buffer.length || buffer.length > MAX_AUDIO_BYTES) {
    throw new Error('O áudio excede o limite de 16 MB.');
  }
  const signature = detectMediaSignature(buffer);
  if (!AUDIO_SIGNATURES.has(signature)) {
    throw new Error('O formato deste áudio não é suportado.');
  }
  const extension = resolveAudioExtension(fileName, mimeType, signature);
  if (!extension) throw new Error('O formato deste áudio não é suportado.');

  return {
    buffer,
    fileName: `audio${extension}`,
    mimeType: AUDIO_EXTENSIONS[extension],
  };
}

function normalizeTranscript(value) {
  if (typeof value !== 'string') return '';
  return value
    .replace(/\r\n?/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, MAX_TRANSCRIPT_LENGTH);
}

async function requestTranscription({
  provider,
  apiKey,
  audio,
  language = '',
  fetchImpl = fetch,
}) {
  if (!apiKey) throw new Error('Configure a chave de API do provedor de transcrição.');
  if (
    !provider
    || typeof provider.baseUrl !== 'string'
    || !provider.baseUrl
    || typeof provider.model !== 'string'
    || !provider.model.trim()
  ) {
    throw new Error('Configure um modelo de transcrição em Configurações.');
  }
  if (!audio || !Buffer.isBuffer(audio.buffer) || !audio.buffer.length) {
    throw new Error('O áudio não foi carregado corretamente.');
  }

  const form = new FormData();
  form.append('model', provider.model.trim());
  form.append('file', new Blob([audio.buffer], { type: audio.mimeType }), audio.fileName);
  form.append('response_format', 'json');
  if (language) form.append('language', language);

  let response;
  try {
    response = await fetchImpl(`${provider.baseUrl}/audio/transcriptions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}` },
      body: form,
      signal: AbortSignal.timeout(90000),
    });
  } catch (error) {
    if (error instanceof Error && error.name === 'TimeoutError') {
      throw new Error('A transcrição demorou demais para responder. Tente novamente.');
    }
    throw new Error('Não foi possível conectar ao serviço de transcrição.');
  }

  const responseText = await response.text();
  let result;
  try {
    result = JSON.parse(responseText);
  } catch {
    result = undefined;
  }
  if (!response.ok) {
    const providerMessage = result?.error?.message || result?.message;
    throw new Error(typeof providerMessage === 'string'
      ? `Falha no serviço de transcrição: ${providerMessage.slice(0, 300)}`
      : `Falha no serviço de transcrição (HTTP ${response.status}).`);
  }

  const transcript = normalizeTranscript(
    typeof result === 'object' && result !== null ? result.text : responseText,
  );
  if (!transcript) throw new Error('Não foi possível transcrever este áudio.');
  return transcript;
}

module.exports = {
  MAX_AUDIO_BYTES,
  MAX_TRANSCRIPT_LENGTH,
  decodeAudioInput,
  normalizeTranscript,
  requestTranscription,
};
