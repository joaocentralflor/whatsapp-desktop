const EXTERNAL_PROTOCOLS = new Set(['http:', 'https:']);

function parseExternalUrl(value) {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  let url;
  try {
    url = new URL(trimmed);
  } catch {
    return undefined;
  }
  if (!EXTERNAL_PROTOCOLS.has(url.protocol)) return undefined;
  return url;
}

function isExternalWebUrl(value) {
  return parseExternalUrl(value) !== undefined;
}

function openExternalUrl(value, openExternal) {
  if (typeof openExternal !== 'function') return false;
  const url = parseExternalUrl(value);
  if (!url) return false;
  void openExternal(url.toString());
  return true;
}

function isSameSiteUrl(value, hostnames) {
  const url = parseExternalUrl(value);
  if (!url) return false;
  if (url.protocol !== 'https:') return false;
  const hosts = new Set((hostnames || []).map((hostname) => String(hostname).toLowerCase()));
  return hosts.has(url.hostname.toLowerCase());
}

function createWindowOpenHandler(openExternal) {
  return ({ url } = {}) => {
    openExternalUrl(url, openExternal);
    return { action: 'deny' };
  };
}

function createNavigationHandler({ isInternalUrl, openExternal }) {
  return (event, url) => {
    if (typeof isInternalUrl === 'function' && isInternalUrl(url)) return;
    event.preventDefault();
    openExternalUrl(url, openExternal);
  };
}

module.exports = {
  createNavigationHandler,
  createWindowOpenHandler,
  isExternalWebUrl,
  isSameSiteUrl,
  openExternalUrl,
  parseExternalUrl,
};
