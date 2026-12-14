const test = require('node:test');
const assert = require('node:assert/strict');
const { buildContextMenuTemplate } = require('../src/context-menu');

function actions() {
  return {
    undo: () => 'undo',
    redo: () => 'redo',
    cut: () => 'cut',
    copy: () => 'copy',
    paste: () => 'paste',
    delete: () => 'delete',
    selectAll: () => 'selectAll',
    copyImage: () => 'copyImage',
    copyLink: () => 'copyLink',
    openLink: () => 'openLink',
    inspectElement: () => 'inspectElement',
    reload: () => 'reload',
  };
}

function labels(template) {
  return template.filter((item) => item.type !== 'separator').map((item) => item.label);
}

test('context menu offers the editing actions allowed by the current selection', () => {
  const template = buildContextMenuTemplate({
    editFlags: {
      canUndo: true,
      canRedo: false,
      canCut: true,
      canCopy: true,
      canPaste: true,
      canDelete: true,
      canSelectAll: true,
    },
  }, actions());

  assert.deepEqual(labels(template), [
    'Desfazer',
    'Recortar',
    'Copiar',
    'Colar',
    'Excluir',
    'Selecionar tudo',
    'Inspecionar elemento',
    'Recarregar',
  ]);
});

test('context menu hides editing actions that the page cannot perform', () => {
  const template = buildContextMenuTemplate({
    editFlags: { canCopy: true, canPaste: false, canSelectAll: false },
  }, actions());

  assert.deepEqual(labels(template), ['Copiar', 'Inspecionar elemento', 'Recarregar']);
});

test('context menu offers image and link actions only for the matching target', () => {
  const imageTemplate = buildContextMenuTemplate({
    mediaType: 'image',
    hasImageContents: true,
    linkURL: 'https://web.whatsapp.com/',
  }, actions());
  assert.deepEqual(labels(imageTemplate), [
    'Copiar imagem',
    'Copiar link',
    'Abrir link no navegador padrão',
    'Inspecionar elemento',
    'Recarregar',
  ]);

  const plainTemplate = buildContextMenuTemplate({ mediaType: 'none', linkURL: '' }, actions());
  assert.deepEqual(labels(plainTemplate), ['Inspecionar elemento', 'Recarregar']);
});

test('context menu only opens web links outside the app', () => {
  const template = buildContextMenuTemplate({
    linkURL: 'javascript:alert(1)',
  }, actions());

  assert.deepEqual(labels(template), ['Copiar link', 'Inspecionar elemento', 'Recarregar']);
});

test('context menu ignores actions that were not provided', () => {
  const template = buildContextMenuTemplate({
    editFlags: { canCopy: true, canSelectAll: true },
    mediaType: 'image',
    hasImageContents: true,
  }, {});

  assert.deepEqual(template, []);
});

test('context menu runs the action bound to each item', () => {
  const calls = [];
  const template = buildContextMenuTemplate({
    editFlags: { canCopy: true },
    linkURL: 'https://web.whatsapp.com/',
  }, {
    copy: () => calls.push('copy'),
    copyLink: () => calls.push('copyLink'),
  });

  for (const item of template) {
    if (typeof item.click === 'function') item.click();
  }
  assert.deepEqual(calls, ['copy', 'copyLink']);
});
