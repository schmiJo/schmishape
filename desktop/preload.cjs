// The little the page gets from the desktop app. See src/desktop.ts for the page's side.
const { contextBridge, ipcRenderer } = require('electron');
const bridge = process.argv.find((a) => a.startsWith('--claude-bridge='))?.slice('--claude-bridge='.length) ?? '';
const number = Number(process.argv.find((a) => a.startsWith('--window-number='))?.slice('--window-number='.length) ?? 0);
const claude = process.argv.find((a) => a.startsWith('--for-claude='))?.slice('--for-claude='.length).split(':');

ipcRenderer.on('kernel', (e, key) => window.postMessage({ schmishapeKernel: key }, location.origin, e.ports));

contextBridge.exposeInMainWorld('schmishapeDesktop', {
  bridge,
  /** Which of the app's windows this is, whether it starts empty, and whether others were open when it did. */
  window: number,
  fresh: process.argv.includes('--window-fresh'),
  beside: process.argv.includes('--window-beside'),
  /** Set in a window the bridge's app_open had opened: the name it knows the window by, and the bridge's port. */
  claude: claude ? { window: claude[0], port: Number(claude[1]) } : null,
  newWindow: () => ipcRenderer.invoke('new-window'),
  /** Opens a file in a window of its own, or goes to the one that has it. False if it's to open here, in an empty one. */
  openWindow: (id, empty) => ipcRenderer.invoke('open-window', id, empty),
  pickOpen: (types) => ipcRenderer.invoke('pick-open', types),
  pickSave: (name, types) => ipcRenderer.invoke('pick-save', name, types),
  read: (id) => ipcRenderer.invoke('read', id),
  write: (id, data) => ipcRenderer.invoke('write', id, data),
  document: () => ipcRenderer.invoke('document'),
  theme: (theme) => ipcRenderer.invoke('theme', theme),
  setDocument: (id) => ipcRenderer.invoke('set-document', id),
  documents: () => ipcRenderer.invoke('documents'),
  addFolder: () => ipcRenderer.invoke('add-folder'),
  removeFolder: (id) => ipcRenderer.invoke('remove-folder', id),
  showInFolder: (id) => ipcRenderer.invoke('show-in-folder', id),
  opened: (id) => ipcRenderer.invoke('opened', id),
  /** A port to a kernel that runs as a program. Ports can't be handed over here, so it comes as a message to the window. */
  kernel: (key) => ipcRenderer.invoke('kernel', String(key)),
  fileState: () => ipcRenderer.invoke('file-state'),
  fileRead: () => ipcRenderer.invoke('file-read'),
  fileTook: (stamp) => ipcRenderer.invoke('file-took', stamp),
  fileWrite: (text) => ipcRenderer.invoke('file-write', text),
  fileMake: (name) => ipcRenderer.invoke('file-make', name),
  fileName: (name) => ipcRenderer.invoke('file-name', name),
  onFileChanged: (f) => { ipcRenderer.on('file-changed', () => f()); },
  /** Onshape, which only the main process talks to. See onshape.mjs. */
  onshape: Object.fromEntries(['state', 'when', 'get', 'keep', 'forget', 'limit'].map((name) => [name, (...given) => ipcRenderer.invoke(`onshape-${name}`, ...given)])),
  /** Calls back with each file opened with the app, from now on and from before. */
  onOpen: (f) => {
    ipcRenderer.on('open', (_e, file) => f(file));
    return ipcRenderer.invoke('ready');
  },
});
