// The little the page gets from the desktop app. See src/desktop.ts for the page's side.
const { contextBridge, ipcRenderer } = require('electron');
const bridge = process.argv.find((a) => a.startsWith('--claude-bridge='))?.slice('--claude-bridge='.length) ?? '';

contextBridge.exposeInMainWorld('schmishapeDesktop', {
  bridge,
  pickOpen: (types) => ipcRenderer.invoke('pick-open', types),
  pickSave: (name, types) => ipcRenderer.invoke('pick-save', name, types),
  read: (id) => ipcRenderer.invoke('read', id),
  write: (id, data) => ipcRenderer.invoke('write', id, data),
  document: () => ipcRenderer.invoke('document'),
  theme: (theme) => ipcRenderer.invoke('theme', theme),
  setDocument: (id) => ipcRenderer.invoke('set-document', id),
  /** Calls back with each file opened with the app, from now on and from before. */
  onOpen: (f) => {
    ipcRenderer.on('open', (_e, file) => f(file));
    return ipcRenderer.invoke('ready');
  },
});
