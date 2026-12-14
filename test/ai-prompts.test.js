const test = require('node:test');
const assert = require('node:assert/strict');
const { validatePrompt } = require('../src/ai-prompts');

test('validates and normalizes prompt names and content', () => {
  assert.deepEqual(validatePrompt({
    name: '  Resposta profissional  ',
    content: '  Responda com clareza e cordialidade.  ',
  }), {
    name: 'Resposta profissional',
    content: 'Responda com clareza e cordialidade.',
  });
});

test('rejects missing or oversized prompt data', () => {
  assert.throws(() => validatePrompt({ name: 'Prompt', content: '' }), /texto do prompt/);
  assert.throws(() => validatePrompt({
    name: 'Prompt',
    content: 'x'.repeat(8001),
  }), /texto do prompt/);
  assert.throws(() => validatePrompt({ name: '', content: 'Texto' }), /nome do prompt/);
});
