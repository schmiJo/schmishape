import { desktop, desktopHandle } from '../desktop';
import { openGiven } from '../files';
import { loadVersions, openedFrom, restoreVersion, documentFile } from '../store/versions';
import { allVersions } from '../versions/graph';
import { forgetFolder, keepFolder, keptFolders, type KeptFolder } from './kept';

/** A document in the list, wherever it is. It's only ever read, until it's opened. */
export interface Item {
  /** Which file it is, for finding it again. */
  id: string;
  name: string;
  folder: string;
  /** In bytes, and when it was changed, which for the open one in an older desktop app aren't known. */
  size: number | null;
  modified: number | null;
  open: boolean;
  /** A file's, or a version's that the app keeps. */
  kind: 'file' | 'version';
  read: () => Promise<string>;
  openIt: () => Promise<void>;
  show?: () => Promise<void>;
}
export interface Folder { id: string; path: string; /** `ask` is one the browser wants the person's word for again. */ state: 'ok' | 'gone' | 'ask' }
export interface Found { items: Item[]; folders: Folder[]; cut: boolean }

const picker = (): (() => Promise<any>) | null => (desktop ? null : (window as any).showDirectoryPicker ? () => (window as any).showDirectoryPicker({ id: 'schmishape-documents', mode: 'read', startIn: 'documents' }) : null);
/** What this app can do for a list of files: all of it, or why not. */
export const can = (): 'folders' | 'old-package' | 'no-picker' => (desktop ? (desktop.documents ? 'folders' : 'old-package') : picker() ? 'folders' : 'no-picker');

// The same limits as desktop/main.mjs has.
const DEPTH = 6, MOST = 2000, ENTRIES = 40_000, PATIENT = 5000;
const isDocument = (name: string) => /\.(cshape|sshape|coreshape|schmishape)$/i.test(name);

/** The folders of a browser, with those it couldn't keep, which are there until the page closes. */
const unkept: KeptFolder[] = [];
const browserFolders = async () => [...(await keptFolders()), ...unkept];

async function lookIn(f: KeptFolder, out: Item[], limits: { seen: number; until: number; cut: boolean }) {
  const next: [any, string, number][] = [[f.handle, f.handle.name, 0]], from = openedFrom();
  while (next.length) {
    const [dir, path, depth] = next.shift()!;
    try {
      for await (const h of dir.values()) {
        if (out.length >= MOST || ++limits.seen > ENTRIES || performance.now() > limits.until) { limits.cut = true; return; }
        if (h.name.startsWith('.') || h.name === 'node_modules') continue;
        if (h.kind === 'directory') { if (depth < DEPTH) next.push([h, `${path}/${h.name}`, depth + 1]); else limits.cut = true; continue; }
        if (!isDocument(h.name)) continue;
        const file: File | null = await h.getFile().catch(() => null), id = `${f.id} ${path}/${h.name}`;
        if (!file) continue;
        out.push({
          id, name: h.name, folder: path, size: file.size, modified: file.lastModified, open: id === from, kind: 'file',
          read: async () => (await h.getFile()).text(), openIt: async () => openGiven(await h.getFile(), h, id),
        });
      }
    } catch (e) {
      // A folder that's gone meanwhile, or that can't be read, has nothing to list. The first one says so.
      if (depth === 0) throw e;
    }
  }
}

const byDate = (a: Item, b: Item) => (b.modified ?? Infinity) - (a.modified ?? Infinity) || a.name.localeCompare(b.name);

/** The documents among the person's files. */
export async function findFiles(): Promise<Found> {
  if (desktop) {
    const d = desktop;
    const item = (f: { id: string; name: string }, more: Pick<Item, 'folder' | 'size' | 'modified' | 'open'>, id: string): Item => {
      const h = desktopHandle(f);
      return { ...more, id, name: f.name, kind: 'file', read: async () => (await h.getFile()).text(), openIt: async () => { const file = await h.getFile(); await d.opened?.(f.id); await openGiven(file, h); }, show: d.showInFolder && (() => d.showInFolder!(f.id)) };
    };
    if (d.documents) {
      const { files, folders, cut } = await d.documents();
      return { items: files.map((f) => item(f, f, `${f.folder}/${f.name}`)).sort(byDate), folders: folders.map(({ id, path, gone }) => ({ id, path, state: gone ? 'gone' : 'ok' })), cut };
    }
    // The window as it was before there was a list only knows the file that's open.
    const known = await d.document().catch(() => null), size = known && (await d.read(known.id).then((b) => b.byteLength, () => null));
    return { items: known && size !== null ? [item(known, { folder: '', size, modified: null, open: true }, `open ${known.name}`)] : [], folders: [], cut: false };
  }
  const items: Item[] = [], folders: Folder[] = [], limits = { seen: 0, until: performance.now() + PATIENT, cut: false };
  for (const f of await browserFolders()) {
    const may = (await f.handle.queryPermission?.({ mode: 'read' })) ?? 'granted';
    let state: Folder['state'] = may === 'granted' ? 'ok' : 'ask';
    if (state === 'ok') await lookIn(f, items, limits).catch(() => { state = 'gone'; });
    folders.push({ id: f.id, path: f.handle.name, state });
  }
  return { items: items.sort(byDate), folders, cut: limits.cut };
}

/** The versions the app keeps, each a whole document too. */
export async function findVersions(): Promise<Item[]> {
  await loadVersions();
  return allVersions().map((v) => ({
    id: `version ${v.id}`, name: v.name, folder: v.description, size: null, modified: v.created, open: false, kind: 'version',
    read: () => documentFile(v.id), openIt: () => restoreVersion(v.id),
  }));
}

/** Asks for a folder to look in. False if none was chosen. */
export async function addFolder(): Promise<boolean> {
  if (desktop) return (await desktop.addFolder?.()) ?? false;
  let handle: any;
  try {
    handle = await picker()!();
  } catch (e) {
    if ((e as Error).name === 'AbortError') return false;
    throw e;
  }
  for (const f of await browserFolders()) if (await f.handle.isSameEntry?.(handle)) return true;
  const f = { id: Math.random().toString(36).slice(2, 10), handle };
  if (!(await keepFolder(f))) unkept.push(f);
  return true;
}
export async function removeFolder(id: string) {
  if (desktop) return desktop.removeFolder?.(id);
  const at = unkept.findIndex((f) => f.id === id);
  if (at >= 0) unkept.splice(at, 1);
  else await forgetFolder(id);
}
/** Asks the browser to let the app read a folder again, as it does after each visit. */
export async function askFolder(id: string) {
  await (await browserFolders()).find((f) => f.id === id)?.handle.requestPermission?.({ mode: 'read' });
}
