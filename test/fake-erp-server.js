'use strict';

const http = require('node:http');
const { createMockData } = require('./fake-erp-data');

function json(response, status, body, extraHeaders = {}) {
  const payload = JSON.stringify(body);
  response.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(payload),
    ...extraHeaders,
  });
  response.end(payload);
}

function readBody(request) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    request.on('data', (chunk) => {
      size += chunk.length;
      if (size > 1024 * 1024) {
        reject(new Error('Corpo da requisição muito grande.'));
        request.destroy();
        return;
      }
      chunks.push(chunk);
    });
    request.on('end', () => {
      try {
        const text = Buffer.concat(chunks).toString('utf8');
        resolve(text ? JSON.parse(text) : {});
      } catch (error) {
        reject(error);
      }
    });
    request.on('error', reject);
  });
}

function matchesQuery(record, query) {
  const term = String(query.q || '').toLowerCase().trim();
  if (!term) return true;
  return [record.name, record.phone, record.document, record.sku]
    .some((value) => String(value || '').toLowerCase().includes(term));
}

function createMockErp({ port = 0, host = '127.0.0.1', data = createMockData() } = {}) {
  let server;
  let orderSequence = 1000;

  const findProduct = (id) => data.products.find((product) => product.id === String(id));
  const findOrderByKey = (key) => key
    ? data.orders.find((order) => order.external_key === String(key))
    : undefined;

  const handler = async (request, response) => {
    const url = new URL(request.url, `http://${host}`);
    const pathname = url.pathname.replace(/\/+$/, '') || '/';
    try {
      if (pathname === '/health' && request.method === 'GET') {
        return json(response, 200, { ok: true, erp: 'servidor ERP falso', version: 1 });
      }

      if (pathname === '/products' && request.method === 'GET') {
        const after = url.searchParams.get('updated_after');
        let products = [...data.products];
        if (after) products = products.filter((product) => product.updated_at > after);
        const limit = Number(url.searchParams.get('limit')) || 500;
        return json(response, 200, { items: products.slice(0, limit) });
      }

      if (pathname === '/categories' && request.method === 'GET') {
        const limit = Number(url.searchParams.get('limit')) || 500;
        return json(response, 200, { items: (data.categories || []).slice(0, limit) });
      }

      const imageMatch = pathname.match(/^\/products\/([^/]+)\/image$/);
      if (imageMatch && request.method === 'GET') {
        const product = findProduct(imageMatch[1]);
        if (!product) return json(response, 404, { error: 'Produto não encontrado.' });
        // Imagem simples do servidor ERP falso (SVG) para conferir o card com foto.
        const colors = ['#d9c4a5', '#c98aa0', '#e0a0b5', '#c9d3b2', '#a9c6d8', '#c6b18d'];
        const color = colors[Math.abs(String(product.id).charCodeAt(1) || 0) % colors.length];
        const label = String(product.sku).replace(/[<>&"]/g, '');
        const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="600"><rect width="600" height="600" rx="40" fill="${color}"/><circle cx="300" cy="270" r="150" fill="#ffffff" opacity="0.75"/><text x="300" y="290" text-anchor="middle" font-family="Arial" font-size="58" font-weight="bold" fill="#17302a">${label}</text><text x="300" y="360" text-anchor="middle" font-family="Arial" font-size="28" fill="#17302a">servidor ERP falso</text></svg>`;
        const bytes = Buffer.from(svg, 'utf8');
        response.writeHead(200, { 'content-type': 'image/svg+xml', 'content-length': bytes.length });
        return response.end(bytes);
      }

      const productMatch = pathname.match(/^\/products\/([^/]+)$/);
      if (productMatch && request.method === 'GET') {
        const product = findProduct(productMatch[1]);
        return product
          ? json(response, 200, product)
          : json(response, 404, { error: 'Produto não encontrado.' });
      }

      if (pathname === '/customers' && request.method === 'GET') {
        const limit = Number(url.searchParams.get('limit')) || 50;
        const items = data.customers
          .filter((customer) => matchesQuery(customer, Object.fromEntries(url.searchParams)))
          .slice(0, limit);
        return json(response, 200, { items });
      }

      if (pathname === '/orders' && request.method === 'POST') {
        const body = await readBody(request);
        const key = String(body.external_key || request.headers['idempotency-key'] || '');
        if (!key) return json(response, 400, { error: 'Chave de idempotência ausente.' });
        const existing = findOrderByKey(key);
        if (existing) {
          return json(response, 200, existing, { 'x-idempotent-replay': 'true' });
        }
        const items = Array.isArray(body.items) ? body.items : [];
        if (!items.length) return json(response, 422, { error: 'O pedido não tem itens.' });
        if (!body.customer || !body.customer.id) {
          return json(response, 422, { error: 'O pedido precisa de um cliente válido do ERP.' });
        }
        for (const item of items) {
          const product = data.products.find((entry) => entry.sku === item.sku);
          if (!product) {
            return json(response, 422, { error: `SKU ${item.sku} não existe no ERP.` });
          }
          if (product.stock < Number(item.quantity || 0)) {
            return json(response, 422, {
              error: `Estoque insuficiente para ${item.sku} (disponível: ${product.stock}). Reduza a quantidade e reenvie.`,
            });
          }
        }
        for (const item of items) {
          const product = data.products.find((entry) => entry.sku === item.sku);
          if (product) product.stock -= Number(item.quantity || 0);
        }
        const order = {
          id: `ERP-${++orderSequence}`,
          external_key: key,
          status: 'confirmado',
          customer_id: body.customer.id,
          updated_at: new Date().toISOString(),
          total: body.total || 0,
          fulfillment: body.fulfillment || 'retirada',
          delivery: body.delivery || null,
          card_message: body.card_message || '',
          items,
        };
        data.orders.push(order);
        return json(response, 201, order);
      }

      if (pathname === '/orders' && request.method === 'GET') {
        const key = url.searchParams.get('external_key');
        if (key) {
          const order = findOrderByKey(key);
          return json(response, 200, { items: order ? [order] : [] });
        }
        const after = url.searchParams.get('updated_after');
        let orders = [...data.orders];
        if (after) orders = orders.filter((order) => order.updated_at > after);
        const limit = Number(url.searchParams.get('limit')) || 500;
        return json(response, 200, { items: orders.slice(0, limit) });
      }

      const cancelMatch = pathname.match(/^\/orders\/([^/]+)\/cancel$/);
      if (cancelMatch && request.method === 'POST') {
        const order = data.orders.find((entry) => entry.id === cancelMatch[1]);
        if (!order) return json(response, 404, { error: 'Pedido não encontrado no ERP.' });
        order.status = 'cancelado';
        order.updated_at = new Date().toISOString();
        return json(response, 200, order);
      }

      const orderMatch = pathname.match(/^\/orders\/([^/]+)$/);
      if (orderMatch && request.method === 'GET') {
        const order = data.orders.find((entry) => entry.id === orderMatch[1]);
        return order
          ? json(response, 200, order)
          : json(response, 404, { error: 'Pedido não encontrado no ERP.' });
      }

      return json(response, 404, { error: `Endpoint ${request.method} ${pathname} não existe no servidor ERP falso.` });
    } catch (error) {
      return json(response, 400, { error: error.message || 'Requisição inválida.' });
    }
  };

  return {
    data,
    start() {
      return new Promise((resolve, reject) => {
        if (server) return resolve(this.address());
        server = http.createServer((request, response) => {
          void handler(request, response);
        });
        server.once('error', reject);
        server.listen(port, host, () => resolve(this.address()));
      });
    },
    address() {
      if (!server || !server.listening) return null;
      const address = server.address();
      return typeof address === 'object' && address
        ? { host: address.address, port: address.port, baseUrl: `http://${address.address}:${address.port}` }
        : null;
    },
    stop() {
      return new Promise((resolve) => {
        if (!server) return resolve();
        server.close(() => {
          server = undefined;
          resolve();
        });
      });
    },
  };
}

module.exports = { createMockErp };
