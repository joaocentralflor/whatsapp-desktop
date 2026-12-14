'use strict';

// Configuração inicial da integração ERP (usada como padrão).
// Você pode editar pela interface (Configurações > Integrações).

const apiTasks = {"version":1,"tasks":{"products":{"id":"products","enabled":true,"method":"GET","path":"/webhook/produtos","responseType":"json","idempotency":false,"updatedAfterParam":"updated_after","searchParam":"","limitParam":"limit","limit":0,"query":[],"headers":[],"responseListPath":"items","mappings":[{"source":"id","target":"externalId"},{"source":"sku_produto","target":"sku"},{"source":"nome_produto","target":"name"},{"source":"descricao_produto","target":"description"},{"source":"valor_produto","target":"price"},{"source":"estoque_atual_produto","target":"stock"},{"source":"imgUrl","target":"imageUrl"},{"source":"created_at","target":"updatedAt"},{"source":"tag","target":"tag"},{"source":"categoria_id","target":"categoryId"}],"requestMappings":[]},"categories":{"id":"categories","enabled":true,"method":"GET","path":"/webhook/categorias","responseType":"json","idempotency":false,"updatedAfterParam":"","searchParam":"","limitParam":"limit","limit":500,"query":[],"headers":[],"responseListPath":"items","mappings":[],"requestMappings":[]}}}
;

module.exports = {
  connection: {
    erpName: 'ERP',
    baseUrl: 'https://api.forjaerp.com.br',
    intervalMinutes: 0,
    confirmBehavior: 'perguntar',
    connected: true,
  },
  // Configuração fixa das tarefas de API.
  apiTasks,
};
