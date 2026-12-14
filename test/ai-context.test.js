const test = require('node:test');
const assert = require('node:assert/strict');
const { formatConversationContext } = require('../src/ai-context');

test('formats account, contact, and message metadata as readable conversation context', () => {
  assert.equal(formatConversationContext({
    accountName: 'João Paulo Andrioli',
    contactName: 'Mônica Accordi',
    messages: [
      {
        metadata: '[15:18, 10/11/2026] Você: ',
        text: 'Olá',
        isOutgoing: true,
      },
      {
        metadata: '[15:19, 10/11/2026] Mônica Accordi: ',
        text: 'Oi',
        isOutgoing: false,
      },
    ],
  }), [
    'Você está conectado à conta de WhatsApp de João Paulo Andrioli, a conversa atual é com o contato: Mônica Accordi',
    'Últimas mensagens:',
    '2026-11-10 15:18, João Paulo Andrioli: Olá',
    '2026-11-10 15:19, Mônica Accordi: Oi',
  ].join('\n'));
});

test('preserves metadata authors for group messages and returns empty context without messages', () => {
  assert.equal(formatConversationContext({
    accountName: 'João Paulo Andrioli',
    contactName: 'Grupo',
    messages: [{
      metadata: '[13:20, 12/11/2026] João Andrioli: ',
      text: 'vem amanhã de manhã',
      isOutgoing: true,
    }],
  }), [
    'Você está conectado à conta de WhatsApp de João Paulo Andrioli, a conversa atual é com o contato: Grupo',
    'Últimas mensagens:',
    '2026-11-12 13:20, João Andrioli: vem amanhã de manhã',
  ].join('\n'));
  assert.equal(formatConversationContext({ accountName: 'Conta', contactName: 'Contato', messages: [] }), '');
});
