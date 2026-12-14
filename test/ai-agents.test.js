const test = require('node:test');
const assert = require('node:assert/strict');
const { validateAgent } = require('../src/ai-agents');

test('validates and normalizes agent names and instructions', () => {
  assert.deepEqual(validateAgent({
    name: '  Revisor  ',
    instructions: '  Revise o texto com clareza.  ',
  }), {
    name: 'Revisor',
    instructions: 'Revise o texto com clareza.',
  });
});

test('rejects missing or oversized agent instructions', () => {
  assert.throws(() => validateAgent({ name: 'Agente', instructions: '' }), /instruções/);
  assert.throws(() => validateAgent({
    name: 'Agente',
    instructions: 'x'.repeat(8001),
  }), /instruções/);
  assert.throws(() => validateAgent({ name: '', instructions: 'Responda' }), /nome do agente/);
});
