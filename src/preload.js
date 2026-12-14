const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('whatsAppApp', {
  getState: () => ipcRenderer.invoke('app:get-state'),
  getResourceUsage: () => ipcRenderer.invoke('app:get-resource-usage'),
  addAccount: (name, pin, confirmation) => ipcRenderer.invoke('account:add', name, pin, confirmation),
  setAccountName: (id, name) => ipcRenderer.invoke('account:set-name', id, name),
  setAccountPin: (id, pin, confirmation) => ipcRenderer.invoke('account:set-pin', id, pin, confirmation),
  openAccount: (id, pin) => ipcRenderer.invoke('account:open', id, pin),
  closeAccount: () => ipcRenderer.invoke('account:close'),
  removeAccount: (id) => ipcRenderer.invoke('account:remove', id),
  setSessionTimeout: (minutes) => ipcRenderer.invoke('app:set-session-timeout', minutes),
  setGeneralFlags: (flags) => ipcRenderer.invoke('app:set-general-flags', flags),
  setItemEnabled: (kind, id, enabled) => ipcRenderer.invoke('app:set-item-enabled', kind, id, enabled),
  getColorTheme: () => ipcRenderer.invoke('ui:color-theme:get'),
  setColorTheme: (key) => ipcRenderer.invoke('ui:color-theme:set', key),
  listCustomColors: () => ipcRenderer.invoke('ui:custom-colors:list'),
  saveCustomColor: (color) => ipcRenderer.invoke('ui:custom-colors:save', color),
  removeCustomColor: (key) => ipcRenderer.invoke('ui:custom-colors:remove', key),
  saveAIProvider: (provider) => ipcRenderer.invoke('ai:provider:save', provider),
  setDefaultAIProvider: (id) => ipcRenderer.invoke('ai:provider:set-default', id),
  setDefaultTranscriptionProvider: (id) => (
    ipcRenderer.invoke('ai:provider:set-transcription-default', id)
  ),
  removeAIProvider: (id) => ipcRenderer.invoke('ai:provider:remove', id),
  listQuickMessages: () => ipcRenderer.invoke('quick-message:list'),
  getQuickMessageFilePreview: (blockId, fileId) => (
    ipcRenderer.invoke('quick-message:file-preview', blockId, fileId)
  ),
  saveQuickMessage: (message) => ipcRenderer.invoke('quick-message:save', message),
  exportQuickMessages: () => ipcRenderer.invoke('quick-message:export'),
  importQuickMessages: () => ipcRenderer.invoke('quick-message:import'),
  removeQuickMessage: (id) => ipcRenderer.invoke('quick-message:remove', id),
  triggerQuickMessage: (id) => ipcRenderer.invoke('quick-message:trigger', id),
  listAIAgents: () => ipcRenderer.invoke('ai:agent:list'),
  saveAIAgent: (agent) => ipcRenderer.invoke('ai:agent:save', agent),
  removeAIAgent: (id) => ipcRenderer.invoke('ai:agent:remove', id),
  listAIPrompts: () => ipcRenderer.invoke('ai:prompt:list'),
  saveAIPrompt: (prompt) => ipcRenderer.invoke('ai:prompt:save', prompt),
  removeAIPrompt: (id) => ipcRenderer.invoke('ai:prompt:remove', id),
  listAIConversations: () => ipcRenderer.invoke('ai:conversation:list'),
  getAIConversation: (id) => ipcRenderer.invoke('ai:conversation:get', id),
  createAIConversation: () => ipcRenderer.invoke('ai:conversation:create'),
  saveAIConversation: (conversation) => ipcRenderer.invoke('ai:conversation:save', conversation),
  getAIChatContext: () => ipcRenderer.invoke('ai:context:get'),
  sendAIChat: (requestId, messages, context, agentId) => ipcRenderer.invoke('ai:chat', requestId, messages, context, agentId),
  abortAIChat: (requestId) => ipcRenderer.invoke('ai:chat:abort', requestId),
  listGeneralNotes: (accountId) => ipcRenderer.invoke('general-notes:list', accountId),
  createGeneralNote: (accountId) => ipcRenderer.invoke('general-notes:create', accountId),
  saveGeneralNoteItem: (accountId, noteId, title, content) => (
    ipcRenderer.invoke('general-notes:save', accountId, noteId, title, content)
  ),
  removeGeneralNote: (accountId, noteId) => ipcRenderer.invoke('general-notes:remove', accountId, noteId),
  getConversationNote: (accountId) => ipcRenderer.invoke('conversation-note:get', accountId),
  saveConversationNote: (accountId, conversationKey, notes) => (
    ipcRenderer.invoke('conversation-note:save', accountId, conversationKey, notes)
  ),
  lock: () => ipcRenderer.invoke('app:lock'),
  onState: (callback) => {
    const listener = (_event, state) => callback(state);
    ipcRenderer.on('app:state', listener);
    return () => ipcRenderer.removeListener('app:state', listener);
  },
  onLocked: (callback) => {
    const listener = (_event, details) => callback(details);
    ipcRenderer.on('app:locked', listener);
    return () => ipcRenderer.removeListener('app:locked', listener);
  },
  onSessionCrashed: (callback) => {
    const listener = (_event, details) => callback(details);
    ipcRenderer.on('app:session-crashed', listener);
    return () => ipcRenderer.removeListener('app:session-crashed', listener);
  },
  reportError: (payload) => ipcRenderer.send('app:renderer-error', payload),
  onSessionDeadline: (callback) => {
    const listener = (_event, deadline) => callback(deadline);
    ipcRenderer.on('app:session-deadline', listener);
    return () => ipcRenderer.removeListener('app:session-deadline', listener);
  },
  onConversationChanged: (callback) => {
    const listener = (_event, contactName) => callback(contactName);
    ipcRenderer.on('app:conversation-changed', listener);
    return () => ipcRenderer.removeListener('app:conversation-changed', listener);
  },
  getUpdateStatus: () => ipcRenderer.invoke('app:update-get-status'),
  checkForUpdates: () => ipcRenderer.invoke('app:update-check'),
  installUpdate: () => ipcRenderer.invoke('app:update-install'),
  onUpdateStatus: (callback) => {
    const listener = (_event, status) => callback(status);
    ipcRenderer.on('app:update-status', listener);
    return () => ipcRenderer.removeListener('app:update-status', listener);
  },
  // Módulo ERP: um único canal de chamada e um evento de status.
  erpInvoke: (action, payload) => ipcRenderer.invoke('erp:invoke', action, payload || {}),
  onErpStatus: (callback) => {
    const listener = (_event, status) => callback(status);
    ipcRenderer.on('erp:status', listener);
    return () => ipcRenderer.removeListener('erp:status', listener);
  },
  onErpCardsProgress: (callback) => {
    const listener = (_event, progress) => callback(progress);
    ipcRenderer.on('erp:cards-progress', listener);
    return () => ipcRenderer.removeListener('erp:cards-progress', listener);
  },
  onErpBarcode: (callback) => {
    const listener = (_event, result) => callback(result);
    ipcRenderer.on('erp:barcode', listener);
    return () => ipcRenderer.removeListener('erp:barcode', listener);
  },
});
