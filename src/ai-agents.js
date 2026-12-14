const MAX_AGENT_NAME_LENGTH = 60;
const MAX_AGENT_INSTRUCTIONS_LENGTH = 8000;

function validateAgent(input) {
  if (!input || typeof input !== 'object') throw new Error('Configuração de agente inválida.');
  if (
    typeof input.name !== 'string'
    || !input.name.trim()
    || input.name.trim().length > MAX_AGENT_NAME_LENGTH
  ) {
    throw new Error('O nome do agente deve conter de 1 a 60 caracteres.');
  }
  if (
    typeof input.instructions !== 'string'
    || !input.instructions.trim()
    || input.instructions.length > MAX_AGENT_INSTRUCTIONS_LENGTH
  ) {
    throw new Error('As instruções do agente devem conter de 1 a 8000 caracteres.');
  }
  return {
    name: input.name.trim(),
    instructions: input.instructions.trim(),
  };
}

module.exports = {
  MAX_AGENT_INSTRUCTIONS_LENGTH,
  MAX_AGENT_NAME_LENGTH,
  validateAgent,
};
