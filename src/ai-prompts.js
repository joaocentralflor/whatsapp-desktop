const MAX_PROMPT_NAME_LENGTH = 60;
const MAX_PROMPT_CONTENT_LENGTH = 8000;

function validatePrompt(input) {
  if (!input || typeof input !== 'object') throw new Error('Configuração de prompt inválida.');
  if (
    typeof input.name !== 'string'
    || !input.name.trim()
    || input.name.trim().length > MAX_PROMPT_NAME_LENGTH
  ) {
    throw new Error('O nome do prompt deve conter de 1 a 60 caracteres.');
  }
  if (
    typeof input.content !== 'string'
    || !input.content.trim()
    || input.content.length > MAX_PROMPT_CONTENT_LENGTH
  ) {
    throw new Error('O texto do prompt deve conter de 1 a 8000 caracteres.');
  }
  return {
    name: input.name.trim(),
    content: input.content.trim(),
  };
}

module.exports = {
  MAX_PROMPT_CONTENT_LENGTH,
  MAX_PROMPT_NAME_LENGTH,
  validatePrompt,
};
