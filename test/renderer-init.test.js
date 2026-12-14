const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const rendererSource = fs.readFileSync(path.join(__dirname, '../src/renderer.js'), 'utf8');
const stylesSource = fs.readFileSync(path.join(__dirname, '../src/styles.css'), 'utf8');

test('painel de conversas declara closeConversationsPanel antes de usá-lo no botão', () => {
  const declaration = rendererSource.indexOf('const closeConversationsPanel = () =>');
  const usage = rendererSource.indexOf('onclick: closeConversationsPanel,');

  assert.notEqual(declaration, -1, 'declaração de closeConversationsPanel não encontrada');
  assert.notEqual(usage, -1, 'uso de closeConversationsPanel no botão não encontrado');
  assert.ok(
    declaration < usage,
    'o botão usa closeConversationsPanel antes da declaração, o que gera ReferenceError de temporal dead zone e apaga a tela ao abrir uma sessão',
  );
});

test('todas as funções referenciadas diretamente em handlers onclick são declarations ou estão declaradas antes', () => {
  const references = [...rendererSource.matchAll(/onclick:\s*([A-Za-z_$][A-Za-z0-9_$]*)\s*[,}]/g)]
    .map((match) => ({ name: match[1], index: match.index }));
  assert.ok(references.length > 0, 'nenhuma referência direta encontrada');

  for (const { name, index } of references) {
    const functionDeclaration = new RegExp(`function\\s+${name}\\s*\\(`);
    if (functionDeclaration.test(rendererSource)) continue;

    const declaration = rendererSource.search(new RegExp(`const\\s+${name}\\s*=`));
    assert.notEqual(declaration, -1, `${name} não está declarado`);
    assert.ok(declaration < index, `${name} é usado antes da declaração (temporal dead zone)`);
  }
});

test('redimensionamento da barra lateral usa a largura da sessão, não do placeholder display:contents', () => {
  const maxWidthBody = rendererSource.match(/const maxSidebarWidth = \(\) => \{[\s\S]*?\n  \};/)?.[0] || '';

  assert.match(maxWidthBody, /sidebar\.closest\('\.account-session'\)/);
  assert.doesNotMatch(maxWidthBody, /sidebar\.parentElement\.clientWidth/);
});

test('painel lateral aberto ocupa uma coluna da sessão e reduz a barra superior', () => {
  assert.match(rendererSource, /className: 'account-session chat-collapsed'/);
  assert.match(rendererSource, /session\.classList\.remove\('chat-collapsed'\)/);
  assert.match(stylesSource, /\.account-session:not\(\.chat-collapsed\)\s*\{\s*display: grid;/);
  assert.match(
    stylesSource,
    /\.account-session:not\(\.chat-collapsed\) \.ai-chat-sidebar\s*\{\s*grid-column: 2;\s*grid-row: 1 \/ -1;/,
  );
});

test('arraste da barra lateral acompanha o ponteiro mesmo quando ele entra no webview', () => {
  const pointerDown = rendererSource.match(/resizer\.addEventListener\('pointerdown'[\s\S]*?\n  \}\);/)?.[0] || '';

  assert.match(pointerDown, /document\.addEventListener\('pointermove', onSidebarResizeMove\)/);
  assert.match(pointerDown, /document\.addEventListener\('pointerup', stopResizingSidebar\)/);
  assert.match(pointerDown, /style\.pointerEvents = 'none'/);
});
