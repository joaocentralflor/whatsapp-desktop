function getWhatsAppUserAgent(defaultUserAgent) {
  const platform = defaultUserAgent.match(/^Mozilla\/5\.0 \(([^)]+)\)/);
  const webkit = defaultUserAgent.match(/\bAppleWebKit\/([\d.]+)/);
  const chrome = defaultUserAgent.match(/\bChrome\/([\d.]+)/);

  if (!platform || !webkit || !chrome) {
    throw new Error('Não foi possível gerar o user-agent compatível com Chrome.');
  }

  return `Mozilla/5.0 (${platform[1]}) AppleWebKit/${webkit[1]} (KHTML, like Gecko) Chrome/${chrome[1]} Safari/${webkit[1]}`;
}

module.exports = { getWhatsAppUserAgent };
