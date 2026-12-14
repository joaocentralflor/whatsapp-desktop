# Conectando um ERP real

Não recebi nome do ERP, tipo de autenticação nem documentação da API. Por isso o `field-map.json` traz apenas um **modelo genérico**, que deve ser ajustado com os endpoints e campos do ERP real antes de conectar. Não há mais modo de teste nem servidor mock local: o aplicativo só se conecta a um ERP real.

O adaptador foi escrito para que a troca seja feita **somente em arquivos de configuração**, sem mexer na interface, no banco ou na lógica de pedidos.

---

## 1. Visão geral

```
renderer (erp-panel.js)
   └─ IPC: erp:invoke (uma ação por vez, validada)
        └─ main: src/erp/service.js
             ├─ src/erp/repository.js  → SQLite local (sql.js)
             ├─ src/erp/http-client.js → HTTP + auth + idempotência
             ├─ src/erp/adapter.js     → converte JSON do ERP ↔ formato interno
             ├─ src/erp/field-map.json → padrão/fallback do ERP
              └─ src/erp/task-config.js → compila a configuração por tarefa salva na tela
```

A configuração feita na tela prevalece sobre o `field-map.json`; o arquivo continua sendo o ponto de partida e o botão "Restaurar padrão" de cada tarefa volta a ele.

O renderer nunca recebe o token e nunca faz requisições de rede (o CSP do `index.html` mantém `connect-src 'none'`).

---

## 2. O que trocar (checklist)

### 2.1 `src/erp/field-map.json`

1. **`auth.mode` / `auth.header` / `auth.prefix`**
   - Token fixo/Bearer (padrão): `mode: "bearer"`, `header: "Authorization"`, `prefix: "Bearer "`.
   - API key em header próprio: troque `header` para o nome usado pelo ERP (ex.: `X-API-Key`) e `prefix` para `""`.
   - Se o ERP exigir mais de um header, adicione o tratamento em `src/erp/http-client.js`, função `request()` — é o único lugar que monta headers.
   - **OAuth**: hoje não há fluxo OAuth. A opção mais segura é obter o access token fora do app e colá-lo no campo "Token de acesso" da tela Conexão; ele é criptografado com `safeStorage`. Renovação automática será necessária se o token expirar (pendência conhecida).

2. **`endpoints`**
   Substitua os caminhos pelos do ERP real. Cada endpoint aceita:
   - `method` — `GET`/`POST`.
   - `path` — pode conter marcadores `{id}` (substituídos e codificados pelo adaptador).
   - `updatedAfterParam` — nome do parâmetro de "alterados depois de" (incremental). Se o ERP não tiver, **remova o campo**: o app fará carga completa.
   - `limitParam` / `limit` — paginação; se o ERP não tiver, remova.
   - `searchParam` — nome do parâmetro de busca de clientes e da consulta por chave de idempotência.
   - `idempotency: true` — no endpoint de criação de pedido; o cliente envia o header definido em `auth.idempotencyHeader`.
   - `responseType: "binary"` — no endpoint de foto (se a foto vier em URL absoluta no campo `imageUrl`, o `http-client.fetchBinary()` já cuida).

3. **`fields`**
   Cada campo é um **caminho com pontos** dentro da resposta. Exemplo: se o ERP devolve
   ```json
   { "retorno": { "lista": [{ "codigo": "A1", "descricao": "Carrinho", "vlr": 89.9 }] } }
   ```
   configure:
   ```json
   "products": {
     "list": "retorno.lista",
     "id": "codigo", "sku": "codigo", "name": "descricao", "price": "vlr"
   }
   ```
   Os campos obrigatórios para produto são `id` e `name`; os demais têm valor padrão seguro. Para pedidos, o campo `list` é usado no retorno de status.

4. **`statusMap`**
   Mapeie os status brutos do ERP para os rótulos em português usados na interface (`Confirmado`, `Faturado`, `Cancelado`, etc.).

### 2.2 Tela "API / Tarefas" (configuração por chamada)

Abra **Configurações > ERP > API / Tarefas**. As 10 chamadas usadas pelo módulo aparecem separadamente:

| Tarefa | O que faz |
|---|---|
| Testar conexão | `test` — verifica se o ERP responde |
| Buscar produtos / Buscar produto por código / Baixar foto | `products`, `product`, `productImage` |
| Buscar contatos/clientes | `customers` |
| Enviar pedido | `orders` |
| Consultar pedido por chave / Buscar pedido por código / Buscar status / Cancelar | `orderByKey`, `order`, `orderStatuses`, `orderCancel` |

Cada tarefa pode ter, de forma independente:

- **Método e caminho** (use `{id}` para o código do produto/pedido).
- **Parâmetros de consulta extras** e **cabeçalhos extras** — ambos aceitam `{{campo}}`, resolvido no processo principal com o contexto da conversa (`{{conversation.key}}`, `{{contact.name}}`, `{{search}}`, `{{updatedAfter}}`). O token e o cabeçalho de idempotência continuam sendo montados automaticamente e **nunca aparecem na tela**.
- **Nomes dos parâmetros** de busca, "alterados depois de", limite e tamanho da página.
- **Campos da resposta → campos do app**: vínculo entre o caminho no JSON do ERP (ex.: `retorno.lista[].codigo`) e o campo interno (SKU, nome, preço, status etc.). Cada tarefa editada usa sua própria família de campos, então alterar "Buscar produtos" não muda "Buscar produto por código".
- **Campos do app → campos da requisição** (somente em "Enviar pedido"): vínculo entre os dados do WhatsApp/pedido (chave, contato, conversa, cliente, itens, entrega, mensagem do cartão) e os nomes enviados no corpo. Listas são suportadas com `items[].sku → itens[].codigo`. Somente os campos vinculados são enviados.

O botão **Prévia** mostra método, URL, cabeçalhos (token mascarado) e corpo com dados de exemplo, sem fazer requisição. **Testar tarefa** executa a chamada de leitura com esses dados e mostra quantos registros foram interpretados; para "Enviar pedido" a prévia é a única ação permitida, para não criar pedidos no ERP por acidente. **Restaurar padrão** volta ao `field-map.json` para aquela tarefa.

As configurações ficam na chave `api_tasks` de `erp_settings` (JSON global do app, igual à conexão). Ao salvar, o mapa efetivo é recompilado em memória e passa a valer **sem reiniciar** o aplicativo. Desativar uma tarefa faz qualquer chamada dela falhar com mensagem clara, em vez de usar o padrão silenciosamente.

O arquivo `field-map.json` continua sendo o padrão e o fallback: nada nele precisa ser apagado. A configuração da tela prevalece sobre ele.

### 2.3 Tela "Conexão com o ERP"

Abra o painel lateral → aba **Pedidos** → indicador de sincronização no topo ( ou aba Produtos → ⟳ ) → **Conexão**:

- **Endereço da API**: URL base do ERP (obrigatório, no formato `https://…`).
- **Token de acesso**: colado uma vez; salvo criptografado em `Documentos\WhatsApp Desktop\erp-token.bin`. Nunca aparece de novo, nunca vai para log ou para o SQLite.
- **Sincronizar automaticamente**: 5 / 15 / 60 minutos ou somente manual.
- **Ao confirmar um pedido**: perguntar / enviar automaticamente / nunca enviar sozinho.
- **Testar conexão** usa o endpoint configurado como `test` no mapa (por padrão `GET /health`).

### 2.4 Se o ERP não tiver consulta por chave de idempotência

O envio sempre tenta `orderByKey` **antes** do `POST`. Se esse endpoint não existir (404/405/501), o app registra um aviso no histórico e segue enviando com o header `Idempotency-Key`. Nesse caso, confirme que o ERP respeita esse header — caso contrário, implemente a consulta no ERP ou ajuste `sendOrder()` em `src/erp/service.js`.

---

## 3. Formato interno (contrato do adaptador)

**Produto**
```js
{ externalId, sku, name, description, price, stock, imageUrl, variations: [], updatedAt }
```
**Cliente**
```js
{ externalId, name, phone, document }
```
**Pedido enviado ao ERP** (`buildOrderPayload`)
```js
{
  external_key,            // chave estável wpp-<id>-v1
  customer: { id, name, document, phone },
  items: [{ sku, description, quantity, unit_price, discount_percent, total }],
  notes, total, conversation_key, contact_name,
  fulfillment,            // "retirada" ou "entrega"
  delivery,               // null na retirada; na entrega: street, number, neighborhood,
                          // complement, recipient_name, anonymous
  card_message            // texto quando o usuário pediu mensagem para o cartão; "" se não
}
```
Os nomes desses campos também são configuráveis em `fields.orderPayload` e `fields.orderPayload.deliveryFields` do mapa. Se o ERP usar outros nomes, ajuste lá.

**Regras do app:** retirada é o padrão; entrega exige rua, número, bairro e nome de quem recebe; "enviar como anônimo" é `false` por padrão e é enviado como `anonymous`; a mensagem para o cartão só é enviada quando o usuário marca "Sim" e digita o texto. Pedidos já enviados ficam bloqueados para edição.

Todo pedido carrega `conversation_key` e `contact_name` da conversa aberta no momento da criação. A interface lista somente os pedidos da conversa atual; `conversation_key` e `contact_name` também são enviados ao ERP no payload.

---

## 4. Cards de produto (imagem para WhatsApp)

O card é gerado **no main process**, em uma janela oculta **offscreen** do próprio Electron (para não ser limitada pela área útil da tela e garantir PNG exatamente 1500×1500), e salvo como PNG na tabela `erp_product_cards`. O renderer recebe só a data URL para mostrar/copiar; nada é enviado ao WhatsApp automaticamente.

Layout (1500×1500, quadrado, fundo branco, igual ao protótipo enviado): foto do produto na área superior, `R$` + preço em destaque embaixo à esquerda, nome do produto abaixo do preço e código de barras **Code128 real** (gerado por `bwip-js`) com o SKU escrito embaixo à direita.

Gatilhos:
- botão **Gerar card** na tela do produto;
- produto inserido em um pedido (geração em segundo plano).

Ao abrir um produto, o app mostra o card salvo ou a mensagem **"Não gerado"**. O botão **Inserir na mensagem** anexa o PNG ao campo de mensagem da conversa aberta no WhatsApp, usando o mesmo fluxo dos blocos de imagem das mensagens rápidas — nada é enviado sozinho. O botão **Copiar imagem** coloca o PNG na área de transferência para você colar manualmente no WhatsApp.

Invalidação: após cada sincronização de produtos, o app compara uma assinatura (nome, preço, SKU e URL da foto). Se mudou, o card antigo é **excluído** e um novo pode ser gerado pelo gatilho seguinte. Quando o formato do card muda (por exemplo, 1200×1200 ou imagens horizontais → 1500×1500), uma migração única apaga todos os cards salvos na inicialização. Fotos são buscadas no main via `productImage`/`fetchBinary`, com limite de 1 MB.

Se o ERP real usar outro formato de foto, ajuste `endpoints.productImage` e `fields.products.imageUrl` no mapa. O barcode não depende do ERP: é gerado a partir do SKU local.
**Retorno de status**
```js
{ externalId, externalKey, status, rawStatus, updatedAt, error }
```

---

## 5. O que NÃO mudar

- `src/whatsapp-preload.js` — a webview do WhatsApp continua sem nenhuma API do módulo.
- `src/preload.js` fora das duas funções `erp*` — a API antiga continua igual.
- `src/main.js` fora dos pontos marcados — o botão ⚙ continua abrindo o modal de configurações atual.
- `src/erp/service.js` — a regra de "consultar antes de enviar" e o backoff ficam aqui; mexa apenas se o ERP tiver semântica de idempotência diferente.

---

## 6. Pendências para ERP real

- Renovação automática de token OAuth (hoje o token é fixo).
- Webhook de retorno de status (estrutura pronta em `src/erp/webhook.js`, sem implementação conforme o escopo).
- Paginação baseada em cursor opaco (hoje o incremental usa `updated_at`; limit/offset simples já funcionam).
