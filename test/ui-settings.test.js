const test = require('node:test');
const assert = require('node:assert/strict');
const {
  BUILTIN_COLOR_KEYS,
  validateCustomColor,
  validateGeneralFlags,
  validateItemEnabled,
} = require('../src/ui-settings');

const validColor = {
  name: '  Meu tema  ',
  accent: '#AABBCC',
  appBg: '#101010',
  surface: '#222222',
  text: '#EEEEEE',
  muted: '#AABBCC',
  border: '#DDEEFF',
};

test('built-in color keys include the default and named themes', () => {
  assert.deepEqual(BUILTIN_COLOR_KEYS, [
    'default', 'black', 'blue', 'purple', 'orange', 'rose', 'teal', 'red', 'lime', 'slate',
  ]);
});

test('validateCustomColor normalizes the name and all color fields', () => {
  assert.deepEqual(validateCustomColor(validColor), {
    name: 'Meu tema',
    accent: '#aabbcc',
    appBg: '#101010',
    surface: '#222222',
    text: '#eeeeee',
    muted: '#aabbcc',
    border: '#ddeeff',
  });
});

test('validateCustomColor rejects invalid names', () => {
  for (const name of ['', '   ', 42, undefined, 'x'.repeat(21)]) {
    assert.throws(() => validateCustomColor({ ...validColor, name }), /nome da cor/);
  }
  assert.equal(validateCustomColor({ ...validColor, name: 'x'.repeat(20) }).name, 'x'.repeat(20));
});

test('validateCustomColor rejects invalid color formats for each field', () => {
  for (const field of ['accent', 'appBg', 'surface', 'text', 'muted', 'border']) {
    const optional = field === 'muted' || field === 'border';
    const values = optional
      ? ['#fff', '#12345', '#1234567', '123456', '#GGGGGG', '#12345g', 123456]
      : ['', '#fff', '#12345', '#1234567', '123456', '#GGGGGG', '#12345g', 123456, null];
    for (const value of values) {
      assert.throws(() => validateCustomColor({ ...validColor, [field]: value }), new RegExp(field));
    }
    if (optional) {
      assert.equal(validateCustomColor({ ...validColor, [field]: '' })[field], '');
      assert.equal(validateCustomColor({ ...validColor, [field]: undefined })[field], '');
      assert.equal(validateCustomColor({ ...validColor, [field]: null })[field], '');
    } else {
      assert.throws(() => validateCustomColor({ ...validColor, [field]: undefined }), new RegExp(field));
    }
  }
});

test('validateCustomColor aceita texto secundário e bordas vazios (automáticos)', () => {
  assert.deepEqual(validateCustomColor({ ...validColor, muted: '', border: '' }), {
    name: 'Meu tema',
    accent: '#aabbcc',
    appBg: '#101010',
    surface: '#222222',
    text: '#eeeeee',
    muted: '',
    border: '',
  });
});

test('validateCustomColor rejects non-object input', () => {
  for (const input of [null, undefined, 'color', 42, []]) {
    assert.throws(() => validateCustomColor(input), /Cor personalizada inválida/);
  }
});

test('validateGeneralFlags coerces flags to booleans', () => {
  assert.deepEqual(
    validateGeneralFlags({ lockOnAway: true, warnBeforeExpiry: false }),
    { lockOnAway: true, warnBeforeExpiry: false },
  );
  assert.deepEqual(validateGeneralFlags({}), { lockOnAway: false, warnBeforeExpiry: false });
  assert.deepEqual(
    validateGeneralFlags({ lockOnAway: 1, warnBeforeExpiry: 'yes' }),
    { lockOnAway: true, warnBeforeExpiry: true },
  );
});

test('validateGeneralFlags rejects non-object input', () => {
  for (const input of [null, undefined, true, 'flags', 7, []]) {
    assert.throws(() => validateGeneralFlags(input), /Configurações gerais inválidas/);
  }
});

test('validateItemEnabled maps each kind to its table and enabled flag', () => {
  assert.deepEqual(validateItemEnabled('agent', 'agent-1', true), {
    table: 'ai_agents',
    id: 'agent-1',
    enabled: 1,
  });
  assert.deepEqual(validateItemEnabled('prompt', 'prompt-1', false), {
    table: 'ai_prompts',
    id: 'prompt-1',
    enabled: 0,
  });
  assert.deepEqual(validateItemEnabled('quick', 'quick-1', false), {
    table: 'quick_messages',
    id: 'quick-1',
    enabled: 0,
  });
});

test('validateItemEnabled rejects invalid kinds, ids and enabled values', () => {
  for (const kind of ['', 'agents', 'QUICK', undefined, null]) {
    assert.throws(() => validateItemEnabled(kind, 'id-1', true), /Tipo de item inválido/);
  }
  for (const id of ['', '   ', 42, null, undefined]) {
    assert.throws(() => validateItemEnabled('agent', id, true), /Identificador do item inválido/);
  }
  for (const enabled of ['true', 1, 0, null, undefined]) {
    assert.throws(() => validateItemEnabled('agent', 'id-1', enabled), /booleano/);
  }
});
