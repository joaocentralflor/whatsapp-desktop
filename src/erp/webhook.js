'use strict';

// Estrutura reservada para webhooks. Nesta versão nada é implementado:
// nenhuma porta é aberta e nenhum evento é processado.
function createWebhookHandler({ onEvent } = {}) {
  return {
    implemented: false,
    status() {
      return {
        implemented: false,
        enabled: false,
        message: 'Webhooks virão em uma próxima versão. Hoje o retorno de status é buscado pelo sincronizador.',
      };
    },
    handle(event) {
      void event;
      void onEvent;
      return { accepted: false, reason: 'Webhook ainda não implementado nesta versão.' };
    },
  };
}

module.exports = { createWebhookHandler };
