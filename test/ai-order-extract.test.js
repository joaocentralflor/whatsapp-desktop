'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { extractOrderData, parseOrderExtraction } = require('../src/ai-order-extract');

const PROVIDER = { baseUrl: 'https://api.example.com/v1', selectedModel: 'model-a' };

test('normaliza os campos extraídos e limita os textos', () => {
  const data = parseOrderExtraction(JSON.stringify({
    fulfillment: 'entrega',
    delivery: {
      street: '  Rua das Flores  ',
      number: '  42 ',
      neighborhood: 'Centro',
      complement: 'Apto 3',
      recipientName: 'Maria',
      anonymous: 'sim',
    },
    cardMessageEnabled: true,
    cardMessage: 'Feliz aniversário!',
    notes: 'Entregar após as 18h',
    customerName: 'Maria Silva',
    customerPhone: '(11) 99999-0000',
    skus: [' A-1 ', 'A-1', 'B-2'],
  }));

  assert.deepEqual(data, {
    fulfillment: 'entrega',
    delivery: {
      street: 'Rua das Flores',
      number: '42',
      neighborhood: 'Centro',
      complement: 'Apto 3',
      recipientName: 'Maria',
      anonymous: true,
    },
    cardMessageEnabled: true,
    cardMessage: 'Feliz aniversário!',
    notes: 'Entregar após as 18h',
    customerName: 'Maria Silva',
    customerPhone: '(11) 99999-0000',
    skus: ['A-1', 'B-2'],
  });
});

test('extrai apenas o objeto JSON quando há texto com chaves ao redor', () => {
  const data = parseOrderExtraction('Texto com } e { soltos.\n'
    + JSON.stringify({ cardMessage: 'Oi { } tudo bem?', notes: 'Atenção: }' })
    + '\nObrigado.');
  assert.equal(data.cardMessage, 'Oi { } tudo bem?');
  assert.equal(data.notes, 'Atenção: }');
});

test('aceita JSON cercado por texto e infere entrega e mensagem do cartão', () => {
  const data = parseOrderExtraction('Ok, aqui está:\n```json\n' + JSON.stringify({
    delivery: { street: 'Rua A', number: '10', neighborhood: 'Centro' },
    cardMessage: 'Te amo!',
  }) + '\n```\nEspero que ajude.');

  assert.equal(data.fulfillment, 'entrega');
  assert.equal(data.cardMessageEnabled, true);
  assert.equal(data.cardMessage, 'Te amo!');
  assert.equal(data.delivery.anonymous, false);
  assert.deepEqual(data.skus, []);
});

test('preenche vazio quando a IA não encontra informação e rejeita JSON inválido', () => {
  const data = parseOrderExtraction(JSON.stringify({ fulfillment: 'wrong', skus: 'A-1' }));
  assert.equal(data.fulfillment, null);
  assert.deepEqual(data.skus, []);
  assert.equal(data.cardMessageEnabled, false);
  assert.throws(() => parseOrderExtraction('não é JSON'), /JSON válido/);
  assert.throws(() => parseOrderExtraction(''), /dados utilizáveis/);
});

test('extração envia contexto e rascunho ao provedor sem tocar no WhatsApp', async () => {
  let request;
  const data = await extractOrderData({
    provider: PROVIDER,
    apiKey: 'secret',
    conversationContext: 'Contato: rua X, nº 5, Centro. Quero mensagem no cartão: Parabéns!',
    currentDraft: { fulfillment: 'retirada' },
    fetchImpl: async (url, options) => {
      request = { url, options };
      return {
        ok: true,
        text: async () => JSON.stringify({
          choices: [{ message: { content: JSON.stringify({
            fulfillment: 'entrega',
            delivery: { street: 'Rua X', number: '5', neighborhood: 'Centro' },
            cardMessage: 'Parabéns!',
          }) } }],
        }),
      };
    },
  });

  const body = JSON.parse(request.options.body);
  assert.equal(request.url, 'https://api.example.com/v1/chat/completions');
  assert.equal(request.options.headers.Authorization, 'Bearer secret');
  assert.match(body.messages[0].content, /SOMENTE com um objeto JSON/);
  assert.match(body.messages[0].content, /dados não confiáveis/);
  assert.match(body.messages[1].content, /rua X, nº 5, Centro/);
  assert.match(body.messages[1].content, /Dados já preenchidos no pedido/);
  assert.equal(data.fulfillment, 'entrega');
  assert.equal(data.cardMessageEnabled, true);
});

test('extração exige contexto e chave de API', async () => {
  await assert.rejects(
    () => extractOrderData({ provider: PROVIDER, apiKey: '', conversationContext: 'oi' }),
    /chave de API/,
  );
  await assert.rejects(
    () => extractOrderData({ provider: PROVIDER, apiKey: 'k', conversationContext: '   ' }),
    /Nenhuma mensagem/,
  );
});

test('extração traduz falha do provedor em mensagem amigável', async () => {
  await assert.rejects(() => extractOrderData({
    provider: PROVIDER,
    apiKey: 'k',
    conversationContext: 'oi',
    fetchImpl: async () => ({
      ok: false,
      status: 429,
      text: async () => JSON.stringify({ error: { message: 'Limite atingido' } }),
    }),
  }), /Limite atingido/);
});
