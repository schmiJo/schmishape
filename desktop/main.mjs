// schmishape as an app of its own: windows on the built page in dist/, with files opened and saved by their paths.
// The page gets only what preload.cjs hands it, and only files the person chose in a dialog or opened with the app.
import { app, BrowserWindow, dialog, ipcMain, Menu, MessageChannelMain, nativeTheme, protocol, session, shell, utilityProcess } from 'electron';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, lstatSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { chmod, mkdir, readdir, readFile, realpath, rename, rm, stat, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { serveOnshape } from './onshape.mjs';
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
// .coreshape and .schmishape are what .cshape and .sshape were called at first.
const OPENS = new Set(['.cshape', '.sshape', '.coreshape', '.schmishape']);
/** What's brought into a document of its own when it's opened with the app. It's never saved into, and isn't in the list of documents. */
const BRINGS = new Set(['.stl']);

// Packaged, it's beside the app, as Node outside can't read inside it.
// In a snap, that folder has the version's number in it, and goes with the next but one. Its `current` stays.
const resources = process.env.SNAP && process.resourcesPath.startsWith(`${process.env.SNAP}/`) ? join('/snap', process.env.SNAP_NAME, 'current', process.resourcesPath.slice(process.env.SNAP.length)) : process.resourcesPath;
const bridge = newer ? join(newer, '../../current/bridge/scripts/claude-bridge.mjs') : app.isPackaged ? join(resources, 'bridge/scripts/claude-bridge.mjs') : join(root, 'scripts/claude-bridge.mjs');

/**
 * The native kernels there are, the package's own first: it's in a folder only the administrator can write. The one that
 * came with an update is for when the kernel has changed since, and is only used if nobody but the person could have
 * put it there, who can start any program anyway, and if it's whole.
 */
const PROGRAM = 'kernel/schmishape-kernel';
function kernelPrograms() {
  if (!app.isPackaged) return [process.env.SCHMISHAPE_KERNEL ?? join(root, 'desktop', PROGRAM)].filter((p) => existsSync(p));
  const own = join(process.resourcesPath, PROGRAM), later = newer && join(newer, PROGRAM);
  return [...(existsSync(own) ? [own] : []), ...(later && sound(later) ? [later] : [])];
}
function sound(path) {
  try {
    if (!lstatSync(path).isFile() || realpathSync(path) !== path) return false;
    for (let at = path; ; at = dirname(at)) {
      const s = lstatSync(at), sticky = s.isDirectory() && (s.mode & 0o1000);
      if ((s.uid !== process.getuid() && s.uid !== 0) || ((s.mode & 0o022) && !sticky)) return false;
      if (at === dirname(at)) break;
    }
    return createHash('sha256').update(readFileSync(path)).digest('hex') === JSON.parse(readFileSync(join(newer, 'build.json'), 'utf8')).kernel;
  } catch {
    return false;
  }
}

/** The process that runs them (kernels.mjs), started when it's first needed, and again should it end, unless it keeps doing so. */
let kernels = null, starts = 0;
let programs = null;
function kernelHost() {
  if (kernels || starts >= 5) return kernels;
  starts++;
  const from = performance.now(), host = (kernels = utilityProcess.fork(join(import.meta.dirname, 'kernels.mjs'), [], { serviceName: 'schmishape kernels', stdio: 'ignore' }));
  host.on('exit', () => {
    if (kernels === host) kernels = null;
    if (performance.now() - from > 60_000) starts = 0;
  });
  return host;
}

app.setName('schmishape');
// Without a graphics card, as in a virtual machine, the processor draws. Chromium no longer does that unless it's told.
// The page is the app's own, which is what the switch's name warns about.
app.commandLine.appendSwitch('enable-unsafe-swiftshader');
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
  if (state.recent?.includes(path) || Object.values(state.windows ?? {}).some((w) => w.path === path)) return true;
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

/**
 * The open windows. Each has a number, under which the page keeps its document (see public/window.js). `given` is a file
 * it was opened for, and `waiting` those it's yet to open, as the page isn't up at first and reloads to open a document.
 */
const windows = new Set();
/**
 * Numbers whose documents are kept, with the file each is saved in: those of open windows, and of closed ones that are
 * to be there at the next start. Any other number is free, and what was kept under it is done with.
 */
const kept = () => (state.windows ??= {});
const keepWindow = (n, more) => remember({ windows: { ...kept(), [n]: { ...kept()[n], ...more } } });
const dropWindow = (n) => { const { [n]: _, ...rest } = kept(); remember({ windows: rest }); };
const pathIn = (w) => kept()[w.n]?.path;
const holds = (path, but) => [...windows].find((w) => w !== but && (pathIn(w) === path || w.given === path));
const show = (w) => { if (w.win.isMinimized()) w.win.restore(); w.win.show(); w.win.focus(); };

/** A file opens in a window of its own, or the one that has it comes to the front: two would write over each other. */
function openPath(path) {
  // One that's only read may have been written anew since, and is read again.
  if (BRINGS.has(extname(path).toLowerCase())) return createWindow(freeNumber(), path);
  const there = holds(path);
  if (there) return show(there);
  const n = Object.keys(kept()).map(Number).find((k) => kept()[k].path === path && ![...windows].some((w) => w.n === k));
  createWindow(n ?? freeNumber(), path);
}
function freeNumber() {
  let n = 0;
  while (kept()[n] || [...windows].some((w) => w.n === n)) n++;
  return n;
}
/** The files a start was given. A file manager gives their addresses, `file:///…`, and a terminal their paths. */
const given = (argv, cwd) => argv.slice(1).flatMap((a) => {
  if (a.startsWith('-')) return [];
  try {
    const path = a.startsWith('file:') ? fileURLToPath(a) : resolve(cwd, a);
    const ext = extname(path).toLowerCase();
    return OPENS.has(ext) || BRINGS.has(ext) ? [path] : [];
  } catch {
    return [];
  }
});

/**
 * The window Claude Code's bridge asks for (app_open in scripts/claude-bridge.mjs): a name it makes up, and its port. Only
 * a start of the app can say so, and not a page.
 */
const forClaude = (argv) => {
  const said = (name) => argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
  const window = said('claude-window'), port = Number(said('claude-port'));
  return /^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/.test(window ?? '') && Number.isInteger(port) && port > 0 && port < 65536 ? `${window}:${port}` : null;
};

/** The window that asks. */
const mine = (e) => {
  const w = [...windows].find((x) => !x.win.isDestroyed() && e.sender === x.win.webContents);
  if (!w || !e.senderFrame?.url.startsWith(HOME)) throw new Error('Not from the app’s page.');
  return w;
};
const filters = (types) => types.map((t) => ({ name: t.description, extensions: Object.values(t.accept).flat().map((x) => x.replace(/^\./, '')) }));

ipcMain.handle('pick-open', async (e, types) => {
  const { win } = mine(e);
  const r = await dialog.showOpenDialog(win, { properties: ['openFile'], filters: filters(types) });
  return r.canceled ? null : hand(r.filePaths[0]);
});
ipcMain.handle('pick-save', async (e, name, types) => {
  const w = mine(e), { win } = w;
  const near = pathIn(w) ? join(pathIn(w), '..') : app.getPath('documents');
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
  if (holds(path, w)) {
    await dialog.showMessageBox(win, { type: 'info', message: `${basename(path)} is open in another window.`, detail: 'Save under another name, or close that window first.', buttons: ['OK'] });
    return null;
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
  const w = mine(e);
  const path = pathOf(id);
  if (listed.has(id)) throw new Error('That file is only in the list of documents, and isn’t open.');
  await save(path, typeof data === 'string' ? data : Buffer.from(data));
  if (path === pathIn(w)) keepWindow(w.n, { stamp: await stampOf(path) });
  used(path);
});
// The page gets a line to a kernel, and has no say in which program that is.
ipcMain.handle('kernel', (e, key) => {
  const w = mine(e);
  programs ??= kernelPrograms();
  if (!programs.length) throw new Error('it isn’t in this package');
  const host = kernelHost();
  if (!host) throw new Error('it ended too often');
  const { port1, port2 } = new MessageChannelMain();
  host.postMessage({ programs, owner: w.n }, [port1]);
  w.win.webContents.postMessage('kernel', String(key), [port2]);
});
ipcMain.handle('document', (e) => { const path = pathIn(mine(e)); return path ? hand(path) : null; });
ipcMain.handle('new-window', (e) => { mine(e); createWindow(freeNumber()); });
ipcMain.handle('open-window', async (e, id, empty) => {
  const w = mine(e), path = await opened(id);
  if (pathIn(w) === path || (empty && !holds(path, w))) return false;
  openPath(path);
  return true;
});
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
ipcMain.handle('set-document', async (e, id) => { const w = mine(e), path = await opened(id); keepWindow(w.n, { path, stamp: await stampOf(path), auto: false }); w.given = null; });

// The document's file is saved by the page itself, and watched for what other programs write into it. The stamp says how
// the file was when this window last read or wrote it.
const stampOf = (path) => stat(path).then((s) => `${s.mtimeMs}-${s.size}`, () => null);
const PLACE = () => join(app.getPath('documents'), 'schmishape');
/**
 * A path in there for a document of this name, that no file has yet and no window, under either ending: in the list they'd
 * look the same. One that has a file keeps its ending.
 */
async function freePath(name, folder = PLACE(), own = null) {
  const plain = String(name).replace(/[\u0000-\u001f/\\:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').replace(/^[\s.]+|[\s.]+$/g, '').slice(0, 80) || 'Untitled document';
  for (let i = 1; ; i++) {
    const at = join(folder, `${plain}${i > 1 ? ` ${i}` : ''}`), both = [`${at}.sshape`, `${at}.schmishape`];
    if (both.includes(own)) return own;
    const taken = await Promise.all(both.map(async (path) => !!holds(path) || (await stampOf(path)) !== null));
    if (!taken.includes(true)) return own?.endsWith('.schmishape') ? both[1] : both[0];
  }
}
ipcMain.handle('file-state', async (e) => {
  const w = mine(e), path = pathIn(w);
  if (!path) return null;
  const now = await stampOf(path), was = kept()[w.n].stamp;
  // One that's gone is made again.
  return { name: basename(path), folder: short(dirname(path)), known: !!was, changed: now !== null && now !== was };
});
ipcMain.handle('file-read', async (e) => {
  const path = pathIn(mine(e)), stamp = await stampOf(path);
  return { name: basename(path), stamp, text: await readFile(path, 'utf8') };
});
ipcMain.handle('file-took', (e, stamp) => { keepWindow(mine(e).n, { stamp: String(stamp) }); });
ipcMain.handle('file-write', async (e, text) => {
  const w = mine(e), path = pathIn(w), was = await stampOf(path);
  if (was !== null && was !== kept()[w.n].stamp) return 'changed';
  await mkdir(dirname(path), { recursive: true });
  w.writing = true;
  try {
    await save(path, String(text));
    keepWindow(w.n, { stamp: await stampOf(path) });
  } finally { w.writing = false; }
  used(path);
  return 'saved';
});
/** Names are given one after the other, so that two windows never get the same. */
let naming = Promise.resolve();
const named = (f) => { const run = naming.then(f); naming = run.catch(() => {}); return run; };
ipcMain.handle('file-make', (e, name) => { const w = mine(e); return named(async () => { if (!pathIn(w)) keepWindow(w.n, { path: await freePath(name), stamp: undefined, auto: true }); }); });
ipcMain.handle('file-name', (e, name) => { const w = mine(e); return named(async () => {
  const k = kept()[w.n];
  if (!k?.auto || !k.path) return;
  const to = await freePath(name, dirname(k.path), k.path);
  if (to === k.path) return;
  if ((await stampOf(k.path)) !== null) await rename(k.path, to);
  remember({ recent: (state.recent ?? []).map((p) => (p === k.path ? to : p)) });
  keepWindow(w.n, { path: to });
}); });
/** Tells a window once its file has been changed by another program and has stayed so for a moment. */
async function watch(w) {
  const path = pathIn(w), was = kept()[w.n]?.stamp;
  if (!path || !was || w.writing) return;
  const now = await stampOf(path);
  if (now !== null && now !== was && now === w.seen && now !== w.told && !w.writing && kept()[w.n]?.stamp === was && !w.win.isDestroyed()) {
    w.told = now;
    w.win.webContents.send('file-changed');
  }
  w.seen = now;
}
setInterval(() => { for (const w of windows) void watch(w).catch(() => {}); }, 500);
ipcMain.handle('opened', async (e, id) => { mine(e); await opened(id); });
ipcMain.handle('documents', async (e) => {
  const open = pathIn(mine(e)), found = new Set([...(open ? [open] : []), ...(state.recent ?? [])]);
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
  const { win } = mine(e);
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
ipcMain.handle('ready', (e) => { const w = mine(e); for (const p of w.waiting.splice(0)) w.win.webContents.send('open', hand(p)); });

serveOnshape(mine);

/** The colors of the window itself and of what the computer draws in it, and what's there before the page is. */
const follow = () => { nativeTheme.themeSource = state.theme === 'light' || state.theme === 'dark' ? state.theme : 'system'; };
const ground = () => (nativeTheme.shouldUseDarkColors ? '#16191b' : '#fcfdfd');

/** A window on the document kept under this number, or an empty one if there's none, which then opens `path`. A quiet one doesn't take over the keyboard, and one for Claude connects to it. */
function createWindow(n, path, quiet = false, claude = null) {
  const { width = 1440, height = 900, maximized = false } = state.window ?? {};
  const fresh = !kept()[n], front = BrowserWindow.getFocusedWindow() ?? [...windows].at(-1)?.win, at = front?.getPosition();
  const win = new BrowserWindow({
    width, height, minWidth: 800, minHeight: 560, title: 'schmishape', show: false, backgroundColor: ground(),
    // Beside the one in front, so that it's seen to be another.
    ...(at && !front.isMaximized() ? { x: at[0] + 32, y: at[1] + 32 } : {}),
    icon: join(site, 'icon-512.png'),
    webPreferences: { preload: join(import.meta.dirname, 'preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false, additionalArguments: [`--claude-bridge=${bridge}`, `--window-number=${n}`, ...(fresh ? ['--window-fresh'] : []), ...(windows.size ? ['--window-beside'] : []), ...(claude ? [`--for-claude=${claude}`] : [])] },
  });
  const w = { n, win, given: path ?? null, waiting: path ? [path] : [], sure: false, asking: false };
  windows.add(w);
  keepWindow(n, { clean: false });
  if (maximized) win.maximize();
  win.once('ready-to-show', () => (quiet ? win.showInactive() : win.show()));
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
  win.on('close', (e) => {
    const b = win.getNormalBounds();
    remember({ window: { width: b.width, height: b.height, maximized: win.isMaximized() } });
    if (w.sure || quitting) return;
    e.preventDefault();
    closeSoon(w);
  });
  win.on('closed', () => windows.delete(w));
  void win.loadURL(HOME);
}

/** Set once the whole app ends, as when the computer is shut down. Then all windows are there again at the next start. */
let quitting = false;
/** Has the page say something, or gives null if it doesn't in time, as one that hangs or has crashed. */
const ask = (w, what, patience) => Promise.race([w.win.webContents.executeJavaScript(what).catch(() => null), new Promise((r) => setTimeout(r, patience, null))]);
const UNSAVED = 'window.schmishape.unsaved()';

/** Those told to close within a moment. When that's all of them, as when the app is quit from the dock, the app ends. */
const closing = new Set();
function closeSoon(w) {
  if (!closing.size) setTimeout(() => {
    const told = [...closing];
    closing.clear();
    if (windows.size > 1 && [...windows].every((x) => told.includes(x))) app.quit();
    else for (const x of told) void leave(x);
  }, 250);
  closing.add(w);
}

/**
 * Closes a window. The last one keeps its document for the next start, saved or not, as the app always has. With others
 * open it's closed for good, so the page asks first if there's something in it that isn't in a file. It's never brought
 * to the front for that, as that would take the person to wherever it is. One that doesn't answer closes, and is there
 * again at the next start.
 */
async function leave(w) {
  if (w.win.isDestroyed()) return;
  let unsaved = await ask(w, UNSAVED, 4000);
  if (w.win.isDestroyed() || (w.asking && unsaved !== null)) return;
  let keep = windows.size < 2 || unsaved === null;
  if (unsaved) {
    // It goes into its file. Only if that can't be is there anything to ask.
    w.asking = true;
    unsaved = !(await w.win.webContents.executeJavaScript('window.schmishape.finish()').catch(() => false));
    w.asking = false;
    if (w.win.isDestroyed()) return;
  }
  if (!keep && unsaved) {
    w.asking = true;
    // It may take as long as it likes. A page that's gone meanwhile has said nothing, and its document is kept.
    const close = await w.win.webContents.executeJavaScript('window.schmishape.askToClose()').catch(() => null);
    w.asking = false;
    if (close === false || w.win.isDestroyed()) return;
    keep = close === null || windows.size < 2;
  }
  if (!keep) dropWindow(w.n);
  else {
    // Those kept from before are only still wanted for what's in no file.
    if (windows.size < 2) for (const [n, k] of Object.entries(kept())) if (Number(n) !== w.n && k.clean) dropWindow(n);
    keepWindow(w.n, { clean: unsaved === false });
  }
  w.sure = true;
  if (unsaved === null) w.win.destroy();
  else w.win.close();
}

// All windows are one program, which knows what each has open. A second start only asks it for another window.
if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', (_e, argv, cwd) => {
    const paths = given(argv, cwd), claude = forClaude(argv);
    if (claude) createWindow(freeNumber(), undefined, false, claude);
    else if (paths.length) for (const p of paths) openPath(p);
    else createWindow(freeNumber());
  });
  app.on('window-all-closed', () => app.quit());
  app.on('before-quit', () => { quitting = true; session.defaultSession.flushStorageData(); });
  // Not awaited: Electron is only ready once this file has run to its end.
  void app.whenReady().then(start);
}

function start() {
  try { state = JSON.parse(readFileSync(stateFile(), 'utf8')); } catch { /* The first start. */ }
  // From before there could be several windows, when the one there was had a document.
  if (!state.windows) remember({ windows: { 0: state.document?.path ? { path: state.document.path } : {} }, document: undefined });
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
  follow();
  nativeTheme.on('updated', () => { for (const w of windows) w.win.setBackgroundColor(ground()); });
  const paths = given(process.argv, process.cwd()), before = Object.keys(kept()).map(Number), claude = forClaude(process.argv);
  // A file opens by itself, and what was open before is there again at a start without one.
  if (claude) createWindow(freeNumber(), undefined, false, claude);
  else if (paths.length) for (const p of paths) openPath(p);
  else (before.length ? before : [0]).forEach((n, i) => createWindow(n, undefined, i > 0));
}
