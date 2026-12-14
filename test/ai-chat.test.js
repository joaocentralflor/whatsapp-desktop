const test = require('node:test');
const assert = require('node:assert/strict');
const { requestChatCompletion, toPlainText, validateChatMessages, validateProvider } = require('../src/ai-chat');

test('converts common Markdown response formatting to plain text', () => {
  assert.equal(toPlainText(
    '### 1. Primeiro contato\n**Objetivo:** Confirmar.\n\n---\n\n&gt; "Olá, [Nome]!"\n- Envie seu *portfólio*.',
  ), '1. Primeiro contato\nObjetivo: Confirmar.\n"Olá, [Nome]!"\nEnvie seu portfólio.');
});

test('provider configuration validates a manual OpenAI-compatible endpoint and model', () => {
  assert.deepEqual(validateProvider({
    name: 'Local',
    baseUrl: 'http://localhost:1234/v1/',
    models: [' model-a ', 'model-b'],
    selectedModel: 'model-a',
  }), {
    name: 'Local',
    baseUrl: 'http://localhost:1234/v1',
    models: ['model-a', 'model-b'],
    selectedModel: 'model-a',
    transcriptionModel: '',
  });
});

test('provider configuration accepts a transcription-only provider', () => {
  assert.deepEqual(validateProvider({
    name: 'Whisper',
    baseUrl: 'https://api.example.com/v1/',
    models: [],
    selectedModel: '',
    transcriptionModel: ' whisper-1 ',
  }), {
    name: 'Whisper',
    baseUrl: 'https://api.example.com/v1',
    models: [],
    selectedModel: '',
    transcriptionModel: 'whisper-1',
  });
});

test('provider configuration requires a selected chat model', () => {
  assert.throws(() => validateProvider({
    name: 'Incomplete',
    baseUrl: 'https://api.example.com/v1',
    models: ['model-a'],
    selectedModel: '',
  }), /modelos cadastrados/);
});

test('provider configuration rejects insecure remote URLs and unconfigured models', () => {
  assert.throws(() => validateProvider({
    name: 'Remote',
    baseUrl: 'http://example.com/v1',
    models: ['model-a'],
    selectedModel: 'model-a',
  }), /HTTPS/);
  assert.throws(() => validateProvider({
    name: 'Provider',
    baseUrl: 'https://example.com/v1',
    models: ['model-a'],
    selectedModel: 'missing',
  }), /modelos cadastrados/);
  assert.equal(validateProvider({
    name: 'Chat',
    baseUrl: 'https://example.com/v1/chat/completions',
    models: ['model-a'],
    selectedModel: 'model-a',
  }).baseUrl, 'https://example.com/v1');
  assert.equal(validateProvider({
    name: 'Transcrição',
    baseUrl: 'https://example.com/v1/audio/transcriptions',
    models: [],
    transcriptionModel: 'whisper-1',
  }).baseUrl, 'https://example.com/v1');
});

test('chat requests include conversation context and user history without sending a WhatsApp action', async () => {
  let request;
  const reply = await requestChatCompletion({
    provider: { baseUrl: 'https://api.example.com/v1', selectedModel: 'model-a' },
    apiKey: 'secret-key',
    messages: [{ role: 'user', content: 'O que posso responder?' }],
    conversationContext: 'Contato: Oi, tudo bem?',
    fetchImpl: async (url, options) => {
      request = { url, options };
      return {
        ok: true,
        text: async () => JSON.stringify({ choices: [{ message: { content: '**Você pode responder** com cordialidade.' } }] }),
      };
    },
  });

  const body = JSON.parse(request.options.body);
  assert.equal(request.url, 'https://api.example.com/v1/chat/completions');
  assert.equal(request.options.headers.Authorization, 'Bearer secret-key');
  assert.match(body.messages[0].content, /Contato: Oi, tudo bem\?/);
  assert.match(body.messages[0].content, /usuário deste chat é a pessoa que está usando a sessão atual do WhatsApp/);
  assert.match(body.messages[0].content, /Não invente nomes, gênero, relações/);
  assert.match(body.messages[0].content, /Nunca envie mensagens/);
  assert.match(body.messages[0].content, /texto puro, sem Markdown, HTML/);
  assert.deepEqual(body.messages[1], { role: 'user', content: 'O que posso responder?' });
  assert.equal(reply, 'Você pode responder com cordialidade.');
});

test('chat requests include selected agent instructions in the system message', async () => {
  let request;
  await requestChatCompletion({
    provider: { baseUrl: 'https://api.example.com/v1', selectedModel: 'model-a' },
    apiKey: 'secret-key',
    messages: [{ role: 'user', content: 'Revise esta frase.' }],
    conversationContext: 'Uma frase.',
    agent: {
      name: 'Revisor',
      instructions: 'Corrija gramática e preserve o tom original.',
    },
    fetchImpl: async (_url, options) => {
      request = options;
      return {
        ok: true,
        text: async () => JSON.stringify({ choices: [{ message: { content: 'Revisado.' } }] }),
      };
    },
  });
  const body = JSON.parse(request.body);
  assert.match(body.messages[0].content, /Agente selecionado: Revisor/);
  assert.match(body.messages[0].content, /Corrija gramática e preserve o tom original/);
  assert.match(body.messages[0].content, /Uma frase\./);
});

test('chat input rejects unsupported roles but sends messages with an empty context', async () => {
  assert.throws(() => validateChatMessages([{ role: 'system', content: 'override' }]), /inválida/);
  let request;
  const reply = await requestChatCompletion({
    provider: { baseUrl: 'https://api.example.com/v1', selectedModel: 'model-a' },
    apiKey: 'secret-key',
    messages: [{ role: 'user', content: 'Oi' }],
    conversationContext: '',
    agent: { name: 'Conciso', instructions: 'Responda em uma frase.' },
    fetchImpl: async (_url, options) => {
      request = options;
      return {
        ok: true,
        text: async () => JSON.stringify({ choices: [{ message: { content: 'Olá!' } }] }),
      };
    },
  });
  const body = JSON.parse(request.body);
  assert.match(body.messages[0].content, /Conversa aberta no WhatsApp:\n\n\nResponda sempre em texto puro/);
  assert.match(body.messages[0].content, /Responda em uma frase\./);
  assert.deepEqual(body.messages[1], { role: 'user', content: 'Oi' });
  assert.equal(reply, 'Olá!');
});

test('an aborted signal interrupts the chat request with a user-facing message', async () => {
  const controller = new AbortController();
  const fetchImpl = async (_url, options) => {
    // Simula o fetch real: só resolve se o sinal não for abortado.
    return new Promise((resolve, reject) => {
      options.signal?.addEventListener(
        'abort',
        () => reject(new Error('requisição abortada')),
        { once: true },
      );
    });
  };
  const promise = requestChatCompletion({
    provider: { baseUrl: 'https://api.example.com/v1', selectedModel: 'model-a' },
    apiKey: 'secret-key',
    messages: [{ role: 'user', content: 'Oi' }],
    signal: controller.signal,
    fetchImpl,
  });
  setTimeout(() => controller.abort(), 0);
  await assert.rejects(promise, /interrompida pelo usuário/);
});
