'use strict';

const { getErrorMessage, resolveEndpoint, resolvePlaceholders } = require('./adapter');

class ErpHttpError extends Error {
  constructor(message, { status = 0, body = null } = {}) {
    super(message);
    this.name = 'ErpHttpError';
    this.status = status;
    this.body = body;
  }
}

function createHttpClient({
  map,
  getBaseUrl,
  getToken,
  getVars = async () => ({}),
  fetchImpl = globalThis.fetch,
  timeoutMs = 10000,
} = {}) {
  if (!map || typeof getBaseUrl !== 'function' || typeof getToken !== 'function') {
    throw new Error('Cliente HTTP do ERP mal configurado.');
  }

  // Monta a requisição sem executá-la. Usado por request() e pela prévia da
  // tela de API (o token é mascarado pelo service antes de chegar ao renderer).
  async function buildRequest(endpointName, options = {}) {
    const context = {
      ...(typeof getVars === 'function' ? await getVars() : {}),
      ...(options.vars || {}),
    };
    const endpoint = resolveEndpoint(map, endpointName, options.params || {}, context);
    if (endpoint.disabled) {
      throw new ErpHttpError(`A chamada "${endpointName}" está desativada na configuração de API do ERP.`);
    }
    const baseUrl = String(getBaseUrl() || '').replace(/\/+$/, '');
    if (!/^https?:\/\//i.test(baseUrl)) {
      throw new ErpHttpError('Endereço da API do ERP inválido ou não configurado.');
    }
    const url = new URL(`${baseUrl}${endpoint.path}`);
    const addQuery = (values) => {
      for (const [key, value] of Object.entries(resolvePlaceholders(values || {}, context))) {
        if (value !== undefined && value !== null && value !== '') url.searchParams.set(key, String(value));
      }
    };
    addQuery(options.query);
    addQuery(endpoint.query);
    const definition = (map.endpoints || {})[endpointName] || {};
    if (endpoint.updatedAfterParam && options.updatedAfter) {
      url.searchParams.set(endpoint.updatedAfterParam, String(options.updatedAfter));
    }
    if (endpoint.limitParam && endpoint.limit) {
      url.searchParams.set(endpoint.limitParam, String(endpoint.limit));
    }
    if (endpoint.searchParam && options.search !== undefined && options.search !== '') {
      url.searchParams.set(endpoint.searchParam, String(options.search));
    }
    if (definition.searchParam && options.search !== undefined && options.search !== '') {
      url.searchParams.set(definition.searchParam, String(options.search));
    }

    const headers = {
      accept: endpoint.responseType === 'binary' ? 'image/*' : 'application/json',
      ...(endpoint.headers || {}),
      ...(resolvePlaceholders(options.headers || {}, context)),
    };
    const token = await getToken();
    const auth = map.auth || {};
    if (token && auth.header) headers[auth.header] = `${auth.prefix || ''}${token}`;
    if (endpoint.idempotency && options.idempotencyKey && auth.idempotencyHeader) {
      headers[auth.idempotencyHeader] = options.idempotencyKey;
    }
    let body;
    if (options.body !== undefined) {
      headers['content-type'] = 'application/json';
      body = typeof options.body === 'string'
        ? resolvePlaceholders(options.body, context)
        : JSON.stringify(resolvePlaceholders(options.body, context));
    }

    return {
      url: url.toString(),
      method: endpoint.method,
      headers,
      body,
      endpoint,
      authHeader: auth.header || '',
    };
  }

  async function request(endpointName, options = {}) {
    const prepared = await buildRequest(endpointName, options);
    const effectiveTimeoutMs = Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : timeoutMs;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), effectiveTimeoutMs);
    let response;
    try {
      response = await fetchImpl(prepared.url, {
        method: prepared.method,
        headers: prepared.headers,
        body: prepared.body,
        signal: controller.signal,
      });
    } catch (error) {
      const aborted = error?.name === 'AbortError';
      throw new ErpHttpError(
        aborted ? `O ERP demorou mais de ${Math.round(effectiveTimeoutMs / 1000)}s para responder.` : `Falha de conexão com o ERP: ${error?.message || 'erro desconhecido'}.`,
        { status: 0 },
      );
    } finally {
      clearTimeout(timer);
    }

    if (prepared.endpoint.responseType === 'binary') {
      if (!response.ok) throw new ErpHttpError('Não foi possível baixar a foto do produto.', { status: response.status });
      const bytes = Buffer.from(await response.arrayBuffer());
      return { bytes, contentType: response.headers?.get?.('content-type') || 'application/octet-stream' };
    }

    let payload = null;
    const text = await response.text();
    if (text) {
      try {
        payload = JSON.parse(text);
      } catch {
        payload = null;
      }
    }
    if (!response.ok) {
      throw new ErpHttpError(getErrorMessage(payload) || `O ERP respondeu com erro (${response.status}).`, {
        status: response.status,
        body: payload,
      });
    }
    return {
      body: payload,
      replay: response.headers?.get?.('x-idempotent-replay') === 'true',
      status: response.status,
    };
  }

  // Fotos podem vir em URL absoluta (ERP real) ou no endpoint relativo do mapa.
  async function fetchBinary(url) {
    const headers = {};
    const auth = map.auth || {};
    const token = await getToken();
    if (token && auth.header) headers[auth.header] = `${auth.prefix || ''}${token}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let response;
    try {
      response = await fetchImpl(url, { headers, signal: controller.signal });
    } catch (error) {
      throw new ErpHttpError(`Falha de conexão ao baixar foto: ${error?.message || 'erro desconhecido'}.`, { status: 0 });
    } finally {
      clearTimeout(timer);
    }
    if (!response.ok) throw new ErpHttpError('Não foi possível baixar a foto do produto.', { status: response.status });
    return {
      bytes: Buffer.from(await response.arrayBuffer()),
      contentType: response.headers?.get?.('content-type') || 'application/octet-stream',
    };
  }

  return { ErpHttpError, buildRequest, fetchBinary, request };
}

module.exports = { ErpHttpError, createHttpClient };
