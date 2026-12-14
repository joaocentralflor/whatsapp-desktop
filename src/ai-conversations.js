const MAX_MESSAGES = 40;
const MAX_MESSAGE_LENGTH = 8000;
const { toPlainText } = require('./ai-chat');

function validateConversationMessages(messages) {
  if (!Array.isArray(messages) || messages.length > MAX_MESSAGES) {
    throw new Error('A conversa do chat excedeu o limite de mensagens. Inicie uma nova conversa.');
  }
  return messages.map((message) => {
    if (
      !message || !['user', 'assistant'].includes(message.role)
      || typeof message.content !== 'string'
      || !message.content.trim()
      || message.content.length > MAX_MESSAGE_LENGTH
    ) {
      throw new Error('Uma mensagem do chat é inválida ou excede o limite permitido.');
    }
    return {
      role: message.role,
      content: message.role === 'assistant' ? toPlainText(message.content) : message.content.trim(),
    };
  });
}

function getConversationTitle(messages) {
  const firstUserMessage = messages.find((message) => message.role === 'user');
  if (!firstUserMessage) return 'Nova conversa';
  return firstUserMessage.content.replace(/\s+/g, ' ').trim().slice(0, 60);
}

module.exports = {
  getConversationTitle,
  validateConversationMessages,
};
