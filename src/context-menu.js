const { isExternalWebUrl } = require('./external-links');

const EDIT_ACTIONS = [
  { flag: 'canUndo', label: 'Desfazer', action: 'undo' },
  { flag: 'canRedo', label: 'Refazer', action: 'redo' },
  { flag: 'canCut', label: 'Recortar', action: 'cut' },
  { flag: 'canCopy', label: 'Copiar', action: 'copy' },
  { flag: 'canPaste', label: 'Colar', action: 'paste' },
  { flag: 'canDelete', label: 'Excluir', action: 'delete' },
  { flag: 'canSelectAll', label: 'Selecionar tudo', action: 'selectAll' },
];

function buildContextMenuTemplate(params = {}, actions = {}) {
  const editFlags = params.editFlags || {};
  const items = [];
  const addSeparator = () => {
    if (items.length && items[items.length - 1].type !== 'separator') {
      items.push({ type: 'separator' });
    }
  };

  for (const entry of EDIT_ACTIONS) {
    if (!editFlags[entry.flag]) continue;
    const run = actions[entry.action];
    if (typeof run !== 'function') continue;
    items.push({ label: entry.label, click: run });
  }

  const linkURL = typeof params.linkURL === 'string' ? params.linkURL.trim() : '';
  const mediaItems = [];
  if (params.mediaType === 'image' && params.hasImageContents && typeof actions.copyImage === 'function') {
    mediaItems.push({ label: 'Copiar imagem', click: actions.copyImage });
  }
  if (linkURL && typeof actions.copyLink === 'function') {
    mediaItems.push({ label: 'Copiar link', click: actions.copyLink });
  }
  if (linkURL && isExternalWebUrl(linkURL) && typeof actions.openLink === 'function') {
    mediaItems.push({ label: 'Abrir link no navegador padrão', click: actions.openLink });
  }
  if (mediaItems.length) {
    addSeparator();
    items.push(...mediaItems);
  }

  const developerItems = [];
  if (typeof actions.inspectElement === 'function') {
    developerItems.push({ label: 'Inspecionar elemento', click: actions.inspectElement });
  }
  if (typeof actions.reload === 'function') {
    developerItems.push({ label: 'Recarregar', click: actions.reload });
  }
  if (developerItems.length) {
    addSeparator();
    items.push(...developerItems);
  }

  return items;
}

module.exports = { buildContextMenuTemplate };
