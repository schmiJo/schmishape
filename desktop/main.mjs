// schmishape as an app of its own: a window on the built page in dist/, with files opened and saved by their paths.
// The page gets only what preload.cjs hands it, and only files the person chose in a dialog or opened with the app.
import { app, BrowserWindow, dialog, ipcMain, Menu, nativeTheme, protocol, session, shell } from 'electron';
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { chmod, readFile, realpath, rename, rm, stat, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, extname, join, normalize, resolve, sep } from 'node:path';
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

/** Files the page may read and write, by the id it knows each by. */
const files = new Map();
const hand = (path) => {
  const known = [...files].find(([, p]) => p === path);
  const id = known?.[0] ?? randomUUID();
  files.set(id, path);
  return { id, name: basename(path) };
};
const pathOf = (id) => {
  const path = files.get(id);
  if (!path) throw new Error('That file isn’t open here.');
  return path;
};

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
ipcMain.handle('read', (e, id) => { mine(e); return readFile(pathOf(id)); });
ipcMain.handle('write', (e, id, data) => { mine(e); return save(pathOf(id), typeof data === 'string' ? data : Buffer.from(data)); });
ipcMain.handle('document', (e) => { mine(e); return state.document?.path ? hand(state.document.path) : null; });
ipcMain.handle('set-document', (e, id) => { mine(e); remember({ document: { path: pathOf(id) } }); });
ipcMain.handle('theme', (e, theme) => {
  mine(e);
  if (!['auto', 'light', 'dark'].includes(theme)) throw new Error('That’s no theme.');
  if (theme !== state.theme) remember({ theme });
  follow();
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
