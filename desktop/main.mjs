// schmishape as an app of its own: a window on the built page in dist/, with files opened and saved by their paths.
// The page gets only what preload.cjs hands it, and only files the person chose in a dialog or opened with the app.
import { app, BrowserWindow, dialog, ipcMain, Menu, nativeTheme, protocol, session, shell } from 'electron';
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { chmod, readdir, readFile, realpath, rename, rm, stat, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SHELL } from './shell.mjs';

const root = resolve(import.meta.dirname, '..');

/**
 * A newer build of the page than the one packaged, which scripts/desktop-update.mjs puts in the person's own folder, so
 * an update needs no password. It's only taken if it was made for this window code: otherwise the package is due.
 */
function update() {
  if (!app.isPackaged || process.argv.includes('--packaged')) return null;
  try {
    const at = realpathSync(join(process.env.XDG_DATA_HOME || join(homedir(), '.local/share'), 'schmishape/current'));
    const made = JSON.parse(readFileSync(join(at, 'build.json'), 'utf8'));
    const own = JSON.parse(readFileSync(join(root, 'desktop/build.json'), 'utf8'));
    return made.shell === SHELL && made.built > own.built && existsSync(join(at, 'dist/index.html')) ? at : null;
  } catch {
    return null;
  }
}
const newer = update();
const site = join(newer ?? root, 'dist');
// Its host is localhost so that the Claude Code bridge, which lets in only pages of this computer, lets it in.
const HOME = 'app://localhost/';
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json' };
const POLICY = "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; font-src 'self' data:; connect-src 'self' blob: data: http://127.0.0.1:*; worker-src 'self' blob:; object-src 'none'; base-uri 'none'; form-action 'none'";
const OPENS = new Set(['.coreshape', '.schmishape']);

// Packaged, it's beside the app, as Node outside can't read inside it.
const bridge = newer ? join(newer, '../../current/bridge/scripts/claude-bridge.mjs') : app.isPackaged ? join(process.resourcesPath, 'bridge/scripts/claude-bridge.mjs') : join(root, 'scripts/claude-bridge.mjs');

app.setName('schmishape');
protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, codeCache: true } }]);

// What's remembered between starts: the window's size, and the file the document was opened from or saved to.
const stateFile = () => join(app.getPath('userData'), 'state.json');
let state = {};
const remember = (more) => {
  state = { ...state, ...more };
  try { writeFileSync(stateFile(), JSON.stringify(state)); } catch { /* It only costs remembering this for next time. */ }
};

/** Files the page may read and write, by the id it knows each by, and the other way round. */
const files = new Map();
const ids = new Map();
/** Those of them that are only in the list of documents. They can be read, but not written before they're opened. */
const listed = new Set();
const idOf = (path) => {
  if (!ids.has(path)) { ids.set(path, randomUUID()); files.set(ids.get(path), path); }
  return ids.get(path);
};
const hand = (path) => {
  const id = idOf(path);
  listed.delete(id);
  return { id, name: basename(path) };
};
const pathOf = (id) => {
  const path = files.get(id);
  if (!path) throw new Error('That file isn’t open here.');
  return path;
};

// The list of documents: those used with the app, and those in the folders the person added to it.
const RECENT = 60;
/** How deep, how many and how long it looks, so that a folder with all of a disk in it doesn't hold anything up. */
const DEPTH = 6, MOST = 2000, ENTRIES = 40_000, PATIENT = 5000;
const isDocument = (path) => OPENS.has(extname(path).toLowerCase());
/** Notes that a document was opened or saved. */
function used(path) {
  if (isDocument(path) && state.recent?.[0] !== path) remember({ recent: [path, ...(state.recent ?? []).filter((p) => p !== path)].slice(0, RECENT) });
}
const within = (path, folder) => path.startsWith(folder.endsWith(sep) ? folder : folder + sep);
const short = (path) => (path === homedir() ? '~' : within(path, homedir()) ? `~${path.slice(homedir().length)}` : path);
/** Folders are known to the page by ids too. */
const folderIds = new Map();
const folderId = (path) => { if (!folderIds.has(path)) folderIds.set(path, randomUUID()); return folderIds.get(path); };

/** The documents in a folder and those in it. Links aren't followed, so it can't go round in circles or out of the folder. */
async function lookIn(folder, found, limits) {
  const next = [[folder, 0]];
  while (next.length) {
    const [at, depth] = next.shift();
    const entries = await readdir(at, { withFileTypes: true }).catch(() => []);
    for (const e of entries) {
      if (found.size >= MOST || ++limits.seen > ENTRIES || performance.now() > limits.until) { limits.cut = true; return; }
      if (e.name.startsWith('.') || e.name === 'node_modules') continue;
      const path = join(at, e.name);
      if (e.isDirectory()) { if (depth < DEPTH) next.push([path, depth + 1]); else limits.cut = true; }
      else if (e.isFile() && isDocument(path)) found.add(path);
    }
  }
}
/** Whether one from the list is still where the person let the app look: a link put in its place could lead anywhere. */
async function mayRead(path) {
  if (!isDocument(path)) return false;
  if (state.recent?.includes(path) || state.document?.path === path) return true;
  return (state.folders ?? []).some((f) => within(path, f)) && (await realpath(path)) === path;
}

/** Writes beside the file and then puts it in place, so a full disk or a crash never leaves half a file. */
async function save(path, data) {
  const target = await realpath(path).catch(() => path);
  const beside = `${target}.${process.pid}.tmp`;
  const mode = await stat(target).then((s) => s.mode & 0o777, () => null);
  try {
    await writeFile(beside, data);
    if (mode !== null) await chmod(beside, mode);
    await rename(beside, target);
  } catch (e) {
    await rm(beside, { force: true }).catch(() => {});
    throw e;
  }
}

let win = null;
/** Files opened with the app wait here until the page is up, as it reloads to open a whole document. */
let ready = false;
let waiting = [];
function openPaths(paths) {
  waiting.push(...paths);
  if (ready && win) for (const p of waiting.splice(0)) win.webContents.send('open', hand(p));
}
/** The files a start was given. A file manager gives their addresses, `file:///…`, and a terminal their paths. */
const given = (argv, cwd) => argv.slice(1).flatMap((a) => {
  if (a.startsWith('-')) return [];
  try {
    const path = a.startsWith('file:') ? fileURLToPath(a) : resolve(cwd, a);
    return OPENS.has(extname(path).toLowerCase()) ? [path] : [];
  } catch {
    return [];
  }
});

const mine = (e) => {
  if (!win || e.sender !== win.webContents || !e.senderFrame?.url.startsWith(HOME)) throw new Error('Not from the app’s page.');
};
const filters = (types) => types.map((t) => ({ name: t.description, extensions: Object.values(t.accept).flat().map((x) => x.replace(/^\./, '')) }));

ipcMain.handle('pick-open', async (e, types) => {
  mine(e);
  const r = await dialog.showOpenDialog(win, { properties: ['openFile'], filters: filters(types) });
  return r.canceled ? null : hand(r.filePaths[0]);
});
ipcMain.handle('pick-save', async (e, name, types) => {
  mine(e);
  const near = state.document?.path ? join(state.document.path, '..') : app.getPath('documents');
  const r = await dialog.showSaveDialog(win, { defaultPath: join(near, basename(name)), filters: filters(types), properties: ['showOverwriteConfirmation', 'createDirectory'] });
  if (r.canceled || !r.filePath) return null;
  const ext = extname(name);
  // The dialog on Linux doesn't add the ending. A name it didn't ask about isn't written over without asking.
  let path = r.filePath;
  if (ext && !extname(path)) {
    path += ext;
    if (await stat(path).then(() => true, () => false)) {
      const { response } = await dialog.showMessageBox(win, { type: 'question', message: `${basename(path)} is already there. Replace it?`, buttons: ['Cancel', 'Replace'], defaultId: 0, cancelId: 0 });
      if (response !== 1) return null;
    }
  }
  return hand(path);
});
ipcMain.handle('read', async (e, id) => {
  mine(e);
  const path = pathOf(id);
  if (!listed.has(id)) used(path);
  else if (!(await mayRead(path))) throw new Error('That file isn’t in the list of documents any more.');
  return readFile(path);
});
ipcMain.handle('write', async (e, id, data) => {
  mine(e);
  const path = pathOf(id);
  if (listed.has(id)) throw new Error('That file is only in the list of documents, and isn’t open.');
  await save(path, typeof data === 'string' ? data : Buffer.from(data));
  used(path);
});
ipcMain.handle('document', (e) => { mine(e); return state.document?.path ? hand(state.document.path) : null; });
ipcMain.handle('theme', (e, theme) => {
  mine(e);
  if (!['auto', 'light', 'dark'].includes(theme)) throw new Error('That’s no theme.');
  if (theme !== state.theme) remember({ theme });
  follow();
});
/** One that was in the list is open now, and can be saved into. */
async function opened(id) {
  const path = pathOf(id);
  if (listed.has(id) && !(await mayRead(path))) throw new Error('That file isn’t in the list of documents any more.');
  hand(path);
  used(path);
  return path;
}
ipcMain.handle('set-document', async (e, id) => { mine(e); remember({ document: { path: await opened(id) } }); });
ipcMain.handle('opened', async (e, id) => { mine(e); await opened(id); });
ipcMain.handle('documents', async (e) => {
  mine(e);
  const open = state.document?.path, found = new Set([...(open ? [open] : []), ...(state.recent ?? [])]);
  const limits = { seen: 0, until: performance.now() + PATIENT, cut: false }, folders = [];
  for (const path of state.folders ?? []) {
    const gone = !(await stat(path).then((s) => s.isDirectory(), () => false));
    folders.push({ id: folderId(path), path: short(path), gone });
    if (!gone) await lookIn(path, found, limits);
  }
  // One opened through a link is in its folder too, and is there once.
  const real = new Set();
  const out = await Promise.all([...found].map(async (path) => {
    const s = await stat(path).catch(() => null), at = await realpath(path).catch(() => null);
    if (!s?.isFile() || real.has(at)) return null;
    real.add(at);
    const known = ids.has(path), id = idOf(path);
    if (!known) listed.add(id);
    return { id, name: basename(path), folder: short(dirname(path)), size: s.size, modified: s.mtimeMs, open: path === open };
  }));
  return { folders, files: out.filter(Boolean), cut: limits.cut };
});
ipcMain.handle('add-folder', async (e) => {
  mine(e);
  const r = await dialog.showOpenDialog(win, { properties: ['openDirectory'], title: 'Look for documents in', buttonLabel: 'Look here', defaultPath: app.getPath('documents') });
  if (r.canceled || !r.filePaths[0]) return false;
  const path = await realpath(r.filePaths[0]);
  if (!(await stat(path)).isDirectory()) return false;
  if (!state.folders?.includes(path)) remember({ folders: [...(state.folders ?? []), path] });
  return true;
});
ipcMain.handle('remove-folder', (e, id) => { mine(e); remember({ folders: (state.folders ?? []).filter((p) => folderId(p) !== id) }); });
ipcMain.handle('show-in-folder', async (e, id) => {
  mine(e);
  const path = pathOf(id);
  if (listed.has(id) && !(await mayRead(path))) throw new Error('That file isn’t in the list of documents any more.');
  shell.showItemInFolder(path);
});
ipcMain.handle('ready', (e) => { mine(e); ready = true; openPaths([]); });

/** The colors of the window itself and of what the computer draws in it, and what's there before the page is. */
const follow = () => { nativeTheme.themeSource = state.theme === 'light' || state.theme === 'dark' ? state.theme : 'system'; };
const ground = () => (nativeTheme.shouldUseDarkColors ? '#16191b' : '#fcfdfd');

function createWindow() {
  const { width = 1440, height = 900, maximized = false } = state.window ?? {};
  win = new BrowserWindow({
    width, height, minWidth: 800, minHeight: 560, title: 'schmishape', show: false, backgroundColor: ground(),
    icon: join(site, 'icon-512.png'),
    webPreferences: { preload: join(import.meta.dirname, 'preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false, additionalArguments: [`--claude-bridge=${bridge}`] },
  });
  if (maximized) win.maximize();
  win.once('ready-to-show', () => win.show());
  win.webContents.on('did-start-navigation', (d) => { if (d.isMainFrame && !d.isSameDocument) ready = false; });
  // Links go to the browser, and the window stays on the app.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) void shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e) => { if (!e.url.startsWith(HOME)) e.preventDefault(); });
  win.webContents.on('before-input-event', (e, k) => {
    if (k.type !== 'keyDown') return;
    if (k.key === 'F11') { win.setFullScreen(!win.isFullScreen()); e.preventDefault(); }
    if (k.key === 'F12') { win.webContents.toggleDevTools(); e.preventDefault(); }
  });
  win.on('close', () => {
    const b = win.getNormalBounds();
    remember({ window: { width: b.width, height: b.height, maximized: win.isMaximized() } });
  });
  win.on('closed', () => { win = null; });
  void win.loadURL(HOME);
}

// Two windows would write over each other's document, so a second start hands its file to the first.
if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', (_e, argv, cwd) => {
    if (win) { if (win.isMinimized()) win.restore(); win.focus(); }
    openPaths(given(argv, cwd));
  });
  app.on('window-all-closed', () => app.quit());
  app.on('before-quit', () => session.defaultSession.flushStorageData());
  // Not awaited: Electron is only ready once this file has run to its end.
  void app.whenReady().then(start);
}

function start() {
  try { state = JSON.parse(readFileSync(stateFile(), 'utf8')); } catch { /* The first start. */ }
  Menu.setApplicationMenu(null);
  protocol.handle('app', async (request) => {
    const url = new URL(request.url);
    const file = normalize(join(site, url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname)));
    if (url.host !== 'localhost' || !file.startsWith(site + sep)) return new Response(null, { status: 404 });
    try {
      return new Response(await readFile(file), { headers: { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream', 'content-security-policy': POLICY } });
    } catch {
      return new Response(null, { status: 404 });
    }
  });
  // The page needs only the clipboard and full screen.
  const allowed = new Set(['clipboard-sanitized-write', 'clipboard-read', 'fullscreen']);
  session.defaultSession.setPermissionRequestHandler((_w, p, done) => done(allowed.has(p)));
  waiting = given(process.argv, process.cwd());
  follow();
  nativeTheme.on('updated', () => win?.setBackgroundColor(ground()));
  createWindow();
}
