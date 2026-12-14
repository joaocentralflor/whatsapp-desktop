function singleLine(value) {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
}

function parseMessageMetadata(metadata, isOutgoing, accountName) {
  if (typeof metadata !== 'string') return null;
  const match = metadata.trim().match(/^\[(\d{1,2}):(\d{2}),\s*(\d{1,2})\/(\d{1,2})\/(\d{4})\]\s*(.*?):\s*$/);
  if (!match) return null;

  const [, hour, minute, day, month, year, rawAuthor] = match;
  const hourNumber = Number(hour);
  const minuteNumber = Number(minute);
  const dayNumber = Number(day);
  const monthNumber = Number(month);
  const yearNumber = Number(year);
  const daysInMonth = new Date(Date.UTC(yearNumber, monthNumber, 0)).getUTCDate();
  if (
    hourNumber > 23
    || minuteNumber > 59
    || monthNumber < 1
    || monthNumber > 12
    || dayNumber < 1
    || dayNumber > daysInMonth
  ) {
    return null;
  }

  const author = singleLine(rawAuthor);
  const isYou = /^(você|voce|you)$/i.test(author);
  const displayAuthor = isOutgoing && isYou && accountName ? accountName : author;
  return {
    timestamp: `${yearNumber}-${String(monthNumber).padStart(2, '0')}-${String(dayNumber).padStart(2, '0')} ${String(hourNumber).padStart(2, '0')}:${String(minuteNumber).padStart(2, '0')}`,
    author: displayAuthor || (isOutgoing && accountName) || 'Autor não identificado',
  };
}

function formatConversationContext({ accountName, contactName, messages }) {
  const account = singleLine(accountName) || 'nome não identificado';
  const contact = singleLine(contactName) || 'nome não identificado';
  const formattedMessages = (Array.isArray(messages) ? messages : [])
    .map((message) => {
      if (!message || typeof message.text !== 'string' || !message.text.trim()) return '';
      const parsed = parseMessageMetadata(message.metadata, message.isOutgoing, account);
      if (!parsed) return `${message.isOutgoing ? account : 'Autor não identificado'}: ${message.text.trim()}`;
      return `${parsed.timestamp}, ${parsed.author}: ${message.text.trim()}`;
    })
    .filter(Boolean);

  if (!formattedMessages.length) return '';
  return [
    `Você está conectado à conta de WhatsApp de ${account}, a conversa atual é com o contato: ${contact}`,
    'Últimas mensagens:',
    formattedMessages.join('\n'),
  ].join('\n');
}

module.exports = { formatConversationContext };
