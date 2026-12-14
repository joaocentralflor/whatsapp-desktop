# Plano de implementação — módulo ERP

## Premissas
- ERP, autenticação e documentação **não** foram informados. Segue o plano (a)/(b)/(c)/(d) do pedido:
  adaptador genérico + arquivo de mapeamento JSON ajustável para o ERP real e `ADAPTADOR.md`. Não há modo de teste nem servidor mock local.
- O app já usa `sql.js` para SQLite. **Não trocar** por `better-sqlite3` (regra "não troque nenhuma tecnologia existente" + evita rebuild nativo). O banco local novo usa o mesmo `db` do main process.
- Nada é enviado ao WhatsApp. O produto gera texto para a área de transferência; o envio é manual.

## Arquivos novos
1. `src/erp/field-map.json` — endpoints, campos, autenticação e mapeamento de status (configurável).
2. `src/erp/adapter.js` — converte respostas do ERP para o formato interno e monta payloads (puro, testável).
3. `src/erp/http-client.js` — cliente HTTP com timeout, headers de autenticação e idempotência (somente main).
4. `src/erp/secure-store.js` — token criptografado com `safeStorage` (somente main, injetável em testes).
5. `src/erp/migrations.js` — DDL/migrações idempotentes das tabelas ERP no mesmo SQLite.
6. `src/erp/repository.js` — acesso a dados (produtos, clientes, pedidos, fila, logs, sync state).
7. `src/erp/order-totals.js` — cálculo de total e validação (puro, testável).
8. `src/erp/queue.js` — chave de idempotência, backoff, classificação de erro (puro, testável).
9. `src/erp/webhook.js` — estrutura de recebimento de webhook (sem implementação, conforme pedido).
10. `src/erp/service.js` — orquestração: sincronização, pedidos, fila, backup/exportação, status.
11. `src/erp/ipc.js` — único canal `erp:invoke` (whitelist + validação) e evento `erp:status`.
12. `src/erp-panel.js` — duas abas, telas auxiliares, indicador de sincronização (renderer).
13. `src/erp-styles.css` — estilos das telas novas reaproveitando as variáveis do app.
14. `test/erp-*.test.js` — adaptador, total, fila/idempotência, migrações e fluxo completo contra um servidor ERP falso usado apenas nos testes.

## Arquivos alterados (mudanças pequenas)
- `package.json` — script `test:erp`.
- `src/index.html` — 1 `<link>` e 1 `<script>` para os arquivos novos.
- `src/preload.js` — 2 métodos (`erpInvoke`, `onErpStatus`). Nenhuma API nova na webview.
- `src/main.js` — imports, chamada de criação das tabelas, inicialização do serviço/IPC, 1 linha no loop que esconde abas.
- `src/renderer.js` — 1 linha: esconder também os painéis novos ao trocar de aba.
- `src/styles.css` — **nenhuma alteração** (CSS novo separado).
- `src/whatsapp-preload.js` — **nenhuma alteração** (conteúdo de terceiros continua sem acesso).

## Ordem de execução
1. Documentos de decisão + módulos puros (adaptador, total, fila, migrações).
2. Serviço, store seguro, repository, HTTP client e IPC.
3. Testes unitários e de fluxo; rodar `npm test`.
4. UI (CSS + renderer do módulo), ligação no main/preload/index.
5. Verificação final: checklist de aceite, testes e lint disponível.
