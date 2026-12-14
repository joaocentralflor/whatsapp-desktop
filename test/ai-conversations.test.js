const test = require('node:test');
const assert = require('node:assert/strict');
const { getConversationTitle, validateConversationMessages } = require('../src/ai-conversations');

test('validates conversation history and permits an empty new conversation', () => {
  assert.deepEqual(validateConversationMessages([]), []);
  assert.deepEqual(validateConversationMessages([
    { role: 'user', content: '  Olá  ' },
    { role: 'assistant', content: ' **Oi!** ' },
  ]), [
    { role: 'user', content: 'Olá' },
    { role: 'assistant', content: 'Oi!' },
  ]);
  assert.throws(() => validateConversationMessages([{ role: 'system', content: 'instrução' }]), /inválida/);
});

test('uses the first user message as a concise conversation title', () => {
  assert.equal(getConversationTitle([]), 'Nova conversa');
  assert.equal(getConversationTitle([
    { role: 'assistant', content: 'Oi' },
    { role: 'user', content: '  Quero   uma sugestão de resposta  ' },
  ]), 'Quero uma sugestão de resposta');
  assert.equal(getConversationTitle([
    { role: 'user', content: 'a'.repeat(80) },
  ]).length, 60);
});
