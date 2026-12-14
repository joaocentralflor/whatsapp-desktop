const BUILTIN_COLOR_KEYS = [
  'default', 'black', 'blue', 'purple', 'orange', 'rose', 'teal', 'red', 'lime', 'slate',
];
const ITEM_TABLES = {
  agent: 'ai_agents',
  prompt: 'ai_prompts',
  quick: 'quick_messages',
};
const MAX_COLOR_NAME_LENGTH = 20;
const COLOR_FIELDS = ['accent', 'appBg', 'surface', 'text', 'muted', 'border'];
const HEX_COLOR_PATTERN = /^#[0-9a-f]{6}$/i;

function validateColorField(value, field) {
  if (typeof value !== 'string' || !HEX_COLOR_PATTERN.test(value)) {
    throw new Error(`A cor ${field} deve estar no formato #RRGGBB.`);
  }
  return value.toLowerCase();
}

function validateCustomColor(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new Error('Cor personalizada inválida.');
  }
  if (
    typeof input.name !== 'string'
    || !input.name.trim()
    || input.name.trim().length > MAX_COLOR_NAME_LENGTH
  ) {
    throw new Error(`O nome da cor deve conter de 1 a ${MAX_COLOR_NAME_LENGTH} caracteres.`);
  }
  const color = { name: input.name.trim() };
  for (const field of COLOR_FIELDS) {
    // Texto secundário e bordas são opcionais: string vazia = calcular automaticamente.
    if ((field === 'muted' || field === 'border') && (input[field] === '' || input[field] == null)) {
      color[field] = '';
      continue;
    }
    color[field] = validateColorField(input[field], field);
  }
  return color;
}

function validateGeneralFlags(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new Error('Configurações gerais inválidas.');
  }
  return {
    lockOnAway: Boolean(input.lockOnAway),
    warnBeforeExpiry: Boolean(input.warnBeforeExpiry),
  };
}

function validateItemEnabled(kind, id, enabled) {
  const table = ITEM_TABLES[kind];
  if (!table) throw new Error('Tipo de item inválido.');
  if (typeof id !== 'string' || !id.trim()) throw new Error('Identificador do item inválido.');
  if (typeof enabled !== 'boolean') throw new Error('O estado do item deve ser booleano.');
  return { table, id, enabled: enabled ? 1 : 0 };
}

module.exports = {
  BUILTIN_COLOR_KEYS,
  ITEM_TABLES,
  MAX_COLOR_NAME_LENGTH,
  validateCustomColor,
  validateGeneralFlags,
  validateItemEnabled,
};
