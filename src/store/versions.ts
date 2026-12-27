// Onshape's versions: the whole document as it stood, by name, to go back to. A version holds every tab, Part Studio and
// assembly, and where dimensions sit, as the browser keeps them. Versions are kept in IndexedDB, which has room for them,
// and a large import in one is kept once, by its hash, with the others. The same snapshot, with those imports put back
// in, is a document file, which keeps everything somewhere other than this browser.
import { createSignal } from 'solid-js';
import { blobHashes, blobsFor, storeBlob } from '../engine/blobs';
import { closeStudio } from './studio';
import { doc, flushAutosave, setAutosaveKey, storage, UNTITLED } from './doc';

/** What a version or a document file holds: the browser's keys for this document, and what's in them. */
const WORKSPACE = /^schmishape\.(tabs|title|variables|variable-folders|variable-notes|(document|assembly|drawing|dimension-places)\.[^.]+)$/;
/** Which picture each tab had last (src/documents/here.ts). It isn't part of the document, and goes with it. */
export const TAB_PICTURES = 'schmishape.tab-pictures';
/** Another document has been put in this one's place, and the page is about to read it. */
export let replaced = false;
export const FILE_FORMAT = 'schmishape-document';
const FILE_VERSION = 1;

export interface VersionInfo { id: string; name: string; description: string; created: number; auto: boolean }
interface Version extends VersionInfo { entries: Record<string, string> }

export const [versions, setVersions] = createSignal<VersionInfo[]>([]);
export const [versionsOpen, setVersionsOpen] = createSignal(false);

const DB = 'schmishape-versions';
const STORE = 'versions';
let opening: Promise<IDBDatabase | null> | null = null;
function db(): Promise<IDBDatabase | null> {
  opening ??= new Promise((resolve) => {
    try {
      const r = indexedDB.open(DB, 1);
      r.onupgradeneeded = () => r.result.createObjectStore(STORE, { keyPath: 'id' });
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => resolve(null);
      r.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return opening;
}

function request<T>(mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return db().then((d) => {
    if (!d) throw new Error('This browser has no room for versions here. Save the document to a file instead.');
    return new Promise<T>((resolve, reject) => {
      const r = run(d.transaction(STORE, mode).objectStore(STORE));
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error ?? new Error('The version couldn’t be kept.'));
    });
  });
}

const info = ({ entries: _e, ...rest }: Version): VersionInfo => rest;

/** Reads the list again, newest first. */
export async function loadVersions() {
  try {
    const all = await request<Version[]>('readonly', (s) => s.getAll());
    setVersions(all.map(info).sort((a, b) => b.created - a.created));
  } catch {
    setVersions([]);
  }
}

/** Every document text the versions hold, so the imports they name aren't forgotten. */
export async function versionTexts(): Promise<string[]> {
  try {
    const all = await request<Version[]>('readonly', (s) => s.getAll());
    return all.flatMap((v) => Object.values(v.entries));
  } catch {
    return [];
  }
}

/** The document as the browser keeps it just now, with the open Part Studio's last change in. */
export function snapshot(): Record<string, string> {
  flushAutosave();
  const out: Record<string, string> = {};
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && WORKSPACE.test(k)) out[k] = localStorage.getItem(k) ?? '';
    }
  } catch {
    // Without storage there's nothing kept to take.
  }
  return out;
}

/** The next free name like "V3", as Onshape numbers them. */
export function nextVersionName() {
  const names = new Set(versions().map((v) => v.name));
  let n = versions().filter((v) => !v.auto).length + 1;
  while (names.has(`V${n}`)) n++;
  return `V${n}`;
}

export async function createVersion(name: string, description = '', auto = false, entries = snapshot()): Promise<VersionInfo> {
  const v: Version = { id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, name: name.trim() || nextVersionName(), description: description.trim(), created: Date.now(), auto, entries };
  await request('readwrite', (s) => s.put(v));
  await loadVersions();
  return info(v);
}

export async function deleteVersion(id: string) {
  await request('readwrite', (s) => s.delete(id));
  await loadVersions();
}

export async function renameVersion(id: string, name: string, description?: string) {
  const v = await request<Version | undefined>('readonly', (s) => s.get(id));
  if (!v) return;
  v.name = name.trim() || v.name;
  if (description !== undefined) v.description = description.trim();
  await request('readwrite', (s) => s.put(v));
  await loadVersions();
}

/**
 * Puts a document in place of this one and opens it. What's here now is kept as a version first, so going back is
 * never a loss. Opening it fresh, as the page does at the start, is what makes every tab read it.
 */
export async function replaceWith(entries: Record<string, string>, before: string | null, blobs: Record<string, string> = {}, from?: string, saved = false) {
  if (before !== null) await createVersion(before, '', true);
  for (const [hash, text] of Object.entries(blobs)) await storeBlob(hash, text);
  // Nothing of the old document may be written back over the new one before the page opens it.
  replaced = true;
  setAutosaveKey(null);
  const old: string[] = [];
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (k && WORKSPACE.test(k)) old.push(k);
  }
  for (const k of [...old, TAB_PICTURES]) storage.remove(k);
  for (const [k, v] of Object.entries(entries)) if (WORKSPACE.test(k)) storage.set(k, v);
  if (from) storage.set(FROM, from);
  else storage.remove(FROM);
  if (saved) markSaved();
  else storage.set(SAVED, 'not');
  location.reload();
}

/** What the document was when it was last opened from a file or saved into one. */
const SAVED = 'schmishape.saved';
export { SAVED as WAS_SAVED };
/**
 * The same whichever way it's written: opening a document may space it differently, order it differently, and note which
 * edges a mate's place is at, and which way it faces, in one from before that was kept, all without anything having changed.
 */
export function plain(v: any): any {
  if (Array.isArray(v)) return v.map(plain);
  if (!v || typeof v !== 'object') return v;
  return Object.fromEntries(Object.keys(v).sort().filter((k) => !((k === 'at' || k === 'way') && 'frame' in v)).map((k) => [k, plain(v[k])]));
}
/** A short word for everything in the document, but for which tab is open and where dimensions sit. */
export function fingerprint(entries = snapshot()): string {
  let a = 0x811c9dc5, b = 0x9e3779b9;
  const all = Object.entries(entries).filter(([k]) => !k.startsWith('schmishape.dimension-places')).sort(([x], [y]) => (x < y ? -1 : 1));
  for (let [k, v] of all) {
    try { v = JSON.stringify(k === 'schmishape.tabs' ? { ...plain(JSON.parse(v)), active: null } : plain(JSON.parse(v))); } catch { /* Then as it is, like the title. */ }
    for (const text of [k, '\u0000', v, '\u0001']) for (let i = 0; i < text.length; i++) {
      const c = text.charCodeAt(i);
      a = Math.imul(a ^ c, 0x01000193);
      b = Math.imul(b ^ c, 0x85ebca6b) ^ (b >>> 13);
    }
  }
  return `${(a >>> 0).toString(36)}-${(b >>> 0).toString(36)}`;
}
export const markSaved = () => storage.set(SAVED, fingerprint());
/** The tabs that have something in them, and `variables` if there are shared ones. */
function filled(): string[] {
  return Object.entries(snapshot()).flatMap(([k, v]) => {
    try {
      const d = JSON.parse(v), id = k.replace(/^schmishape\.\w+\.?/, '');
      if (k === 'schmishape.variables') return (Array.isArray(d) ? d : Object.keys(d ?? {})).length ? ['variables'] : [];
      if (/^schmishape\.document\./.test(k)) return d.features?.length || d.parameters?.length || Object.keys(d.parameters ?? {}).length ? [id] : [];
      if (/^schmishape\.assembly\./.test(k)) return d.instances?.length || d.subs?.length ? [id] : [];
      return /^schmishape\.drawing\./.test(k) ? [id] : [];
    } catch { return []; }
  });
}
/** Whether there's something in the document that isn't in a file. */
export function unsaved(): boolean {
  const was = storage.get(SAVED);
  return was ? was !== fingerprint() : filled().length > 0;
}
/** Whether nothing has been made or opened here yet. */
export const untouched = () => !storage.get(SAVED) && !filled().length;
/**
 * Writes down what follows from the document by itself, such as where an assembly's connectors have got to since its file
 * was written. It's nothing anybody did, so a document that was all in its file still is.
 */
export function writeFollowing(key: string, text: string) {
  if (storage.get(key) === text) return;
  const saved = !!storage.get(SAVED) && !unsaved();
  storage.set(key, text);
  if (saved) markSaved();
}
/** One Part Studio was saved into a file of its own, or opened from one, which is all there is if nothing else is filled. */
export function markStudioSaved(tab: string) {
  if (filled().every((t) => t === tab)) markSaved();
}

export async function restoreVersion(id: string) {
  const v = await request<Version | undefined>('readonly', (s) => s.get(id));
  if (!v) throw new Error('That version is gone.');
  // One kept automatically is named for what it was before, so its own name would only nest.
  await replaceWith(v.entries, v.auto ? 'Before going back' : `Before restoring ${v.name}`);
}

/** What a version holds, or the document as it is now. */
export async function versionEntries(id?: string): Promise<Record<string, string>> {
  if (id === undefined) return snapshot();
  const v = await request<Version | undefined>('readonly', (s) => s.get(id));
  if (!v) throw new Error('That version is gone.');
  return v.entries;
}

/** The document, or a version of it, as one file: every tab, with the imports' texts in. */
export async function documentFile(id?: string): Promise<string> {
  const entries = id ? (await request<Version | undefined>('readonly', (s) => s.get(id)))?.entries : snapshot();
  if (!entries) throw new Error('That version is gone.');
  const blobs: Record<string, string> = {};
  for (const text of Object.values(entries)) {
    if (!blobHashes(text).length) continue;
    Object.assign(blobs, (await blobsFor(text)) ?? {});
  }
  const title = (entries['schmishape.title'] ?? doc.title) || UNTITLED;
  return JSON.stringify({ format: FILE_FORMAT, version: FILE_VERSION, title, saved: new Date().toISOString(), entries, blobs });
}

/** The file the document was opened from in a browser, as the list of documents knows it. It isn't part of the document. */
const FROM = 'schmishape.opened-from';
export const openedFrom = () => storage.get(FROM);

/** What's in a document file, or in words why it can't be opened. */
export function readDocument(text: string): { title: string; saved: string | null; entries: Record<string, string>; blobs: Record<string, string> } {
  let d: any;
  try {
    d = JSON.parse(text);
  } catch {
    throw new Error('It’s damaged or cut short.');
  }
  if (d?.format !== FILE_FORMAT || !d.entries || typeof d.entries !== 'object') throw new Error('It isn’t a schmishape document.');
  if (typeof d.version === 'number' && d.version > FILE_VERSION) throw new Error('A newer schmishape saved it. Update this one to open it.');
  if (!Object.keys(d.entries).some((k) => k === 'schmishape.tabs')) throw new Error('It has no tabs in it.');
  const texts = (o: object) => Object.fromEntries(Object.entries(o).filter((e): e is [string, string] => typeof e[1] === 'string'));
  return { title: typeof d.title === 'string' ? d.title : '', saved: typeof d.saved === 'string' ? d.saved : null, entries: Object.fromEntries(Object.entries(texts(d.entries)).filter(([k]) => WORKSPACE.test(k))), blobs: texts(d.blobs ?? {}) };
}

/** Whether a file's text is a whole document, rather than one Part Studio. */
export const isDocumentFile = (text: string) => new RegExp(`^\\s*\\{\\s*"format"\\s*:\\s*"${FILE_FORMAT}"`).test(text.slice(0, 200));

/** Opens a document file in place of this document, after keeping this one as a version. `from` is where the list of documents has it. */
export async function openDocumentFile(text: string, name: string, from?: string) {
  const { entries, blobs } = readDocument(text);
  // The variables on show over the whole view were this document's.
  closeStudio();
  await replaceWith(entries, `Before opening ${name}`, blobs, from, true);
}
