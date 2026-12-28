// Onshape's versions: the whole document as it stood, by name, to go back to. A version holds every tab, Part Studio and
// assembly, and where dimensions sit, as the browser keeps them. Versions are kept in IndexedDB, which has room for them,
// and a large import in one is kept once, by its hash, with the others. The same snapshot, with those imports put back
// in, is a document file, which keeps everything somewhere other than this browser. Which version came from which, and
// what branches there are, is in src/versions/graph.ts, and src/versions/branches.ts goes from one branch to another.
import { createMemo, createRoot, createSignal } from 'solid-js';
import { blobHashes, blobsFor, storeBlob } from '../engine/blobs';
import { closeStudio } from './studio';
import { allVersions, branchById, documentLike, dropInfo, dropLeft, keepInfo, keepLeft, leftOf, leftTexts, mainOf, newId, noteInFile, place, putBranch, readGraph, readPlace, setPlace, settleGraph, signatureOf, tellOthers, tipOf, versionsOn, branchesOf, type Branch, type Place, type VersionInfo } from '../versions/graph';
import { doc, flushAutosave, setAutosaveKey, storage, UNTITLED } from './doc';

/** What a version or a document file holds: the browser's keys for this document, and what's in them. */
const WORKSPACE = /^schmishape\.(tabs|title|variables|variable-folders|variable-notes|(document|assembly|drawing|dimension-places)\.[^.]+)$/;
/** Which picture each tab had last (src/documents/here.ts). It isn't part of the document, and goes with it. */
export const TAB_PICTURES = 'schmishape.tab-pictures';
/** Another document has been put in this one's place, and the page is about to read it. */
export let replaced = false;
/** Nothing of what's here may be kept any more, as another page of the browser put something else in its place. */
export const letBe = () => { replaced = true; setAutosaveKey(null); };
export const FILE_FORMAT = 'schmishape-document';
const FILE_VERSION = 1;

export type { VersionInfo };
/** One from before there were branches says neither its document nor its branch. */
interface Version extends Omit<VersionInfo, 'doc' | 'branch'> { doc?: string; branch?: string; entries: Record<string, string> }

/** The open document's versions, newest first, whichever branch they're on. */
export const versions = createRoot(() => createMemo(() => { const p = place(); return p ? allVersions().filter((v) => v.doc === p.doc) : []; }));
/** Going to another branch opens the document anew, and the panel stays open over that. */
const OPEN = 'schmishape.versions-open';
const wasOpen = () => { try { const was = sessionStorage.getItem(OPEN); sessionStorage.removeItem(OPEN); return was === 'yes'; } catch { return false; } };
export const stayOpen = () => { try { sessionStorage.setItem(OPEN, 'yes'); } catch { /* Then it's opened again by hand. */ } };
export const [versionsOpen, setVersionsOpen] = createSignal(wasOpen());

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

/** Reads the list again. */
let reading: Promise<unknown> = Promise.resolve();
export function loadVersions(): Promise<void> {
  const run = reading.then(async () => {
    try {
      await settleGraph((await request('readonly', (s) => s.getAllKeys())) as string[], (id) => request<Version | undefined>('readonly', (s) => s.get(id)));
      await ensurePlace();
    } catch { /* Then what's known of them stays. */ }
  });
  reading = run;
  return run;
}

/** Which document this is and which branch of it is open. One that doesn't say is told by what's in it. */
async function ensurePlace(): Promise<Place> {
  const p = readPlace();
  if (p) { if (JSON.stringify(p) !== JSON.stringify(place())) setPlace(p); return p; }
  const id = (filled().length ? documentLike(signatureOf(snapshot())) : null) ?? newId(), made: Place = { doc: id, branch: mainOf(id), name: branchById(mainOf(id), id)!.name, open: newId() };
  // Another call may have been quicker.
  const now = readPlace();
  if (now) return now;
  setPlace(made);
  return made;
}

/** Every document text the versions and the branches hold, so the imports they name aren't forgotten. */
export async function versionTexts(): Promise<string[]> {
  const all = await request<Version[]>('readonly', (s) => s.getAll()).catch(() => []);
  return [...all.flatMap((v) => Object.values(v.entries)), ...(await leftTexts().catch(() => []))];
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

/** Keeps a version on the branch that's open, or on another one. */
export async function createVersion(name: string, description = '', auto = false, entries = snapshot(), on?: { doc: string; branch: string }, merged: { merged?: string; names?: string } = {}): Promise<VersionInfo> {
  await loadVersions();
  const at = on ?? (await ensurePlace()), branch = branchById(at.branch, at.doc), last = branch && tipOf(branch);
  const info: VersionInfo = { id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, name: name.trim() || nextVersionName(), description: description.trim(), created: Math.max(Date.now(), (last?.created ?? 0) + 1), auto, doc: at.doc, branch: at.branch, ...merged };
  await request('readwrite', (s) => s.put({ ...info, entries }));
  await keepInfo(info, entries);
  // A branch that came with a file from another computer is one here from now on.
  if (branch && !Number.isFinite(branch.created)) await putBranch(branch);
  await readGraph();
  tellOthers();
  return info;
}

export async function deleteVersion(id: string) {
  await loadVersions();
  const v = allVersions().find((x) => x.id === id);
  if (v) {
    // A branch that isn't open and goes on from this one has nothing else that says how it is.
    for (const b of branchesOf(v.doc)) if (b.id !== place()?.branch && !b.left && tipOf(b)?.id === id) await keepLeft(b, await versionEntries(id));
    await readGraph();
    await dropInfo(v);
  }
  await request('readwrite', (s) => s.delete(id));
  await readGraph();
  tellOthers();
}
/** Takes these out of the database, once nothing in the graph names them. */
export async function forgetVersions(list: VersionInfo[]) {
  for (const v of list) await request('readwrite', (s) => s.delete(v.id));
}

export async function renameVersion(id: string, name: string, description?: string) {
  const v = await request<Version | undefined>('readonly', (s) => s.get(id)), known = allVersions().find((x) => x.id === id);
  if (!v || !known) return;
  v.name = name.trim() || v.name;
  if (description !== undefined) v.description = description.trim();
  await request('readwrite', (s) => s.put(v));
  await keepInfo({ ...known, name: v.name, description: v.description }, v.entries);
  await readGraph();
  tellOthers();
}

/** Something to say once the page is up again. */
const SAY = 'schmishape.say';
export const sayLater = (text: string) => { try { sessionStorage.setItem(SAY, text); } catch { /* Then it isn't said. */ } };
/** The version that has what was there before, for a way back beside that. */
const BACK = 'schmishape.back';
export const toGoBack = () => { try { const id = sessionStorage.getItem(BACK); sessionStorage.removeItem(BACK); return id; } catch { return null; } };
/** The tabs with this one open, if it's among them. */
export function withTab(text: string | undefined, id: string) {
  try {
    const t = JSON.parse(text!);
    return JSON.stringify({ ...t, active: !id || t.tabs.some((x: any) => x.id === id) ? id : t.active });
  } catch { return text ?? ''; }
}
export const toSay = () => { try { const t = sessionStorage.getItem(SAY); sessionStorage.removeItem(SAY); return t; } catch { return null; } };

/** Keeps how a branch was left as a version of it, before something else takes its place, unless that's the same or a version has it. */
export async function settleLeft(b: Branch, entries: Record<string, string>, name = `${b.name} as it was left`) {
  const left = b.left && (await leftOf(b.id));
  if (!left) return;
  const tip = tipOf(b), same = fingerprint(left.entries);
  if (same !== fingerprint(entries) && !(tip && same === fingerprint(await versionEntries(tip.id)))) await createVersion(name, '', true, left.entries, { doc: b.doc, branch: b.id });
  await dropLeft(branchById(b.id, b.doc) ?? b, left.stamp);
  await readGraph();
}

/**
 * Puts a document in place of this one and opens it. What's here now is kept as a version first, so going back is
 * never a loss. Opening it fresh, as the page does at the start, is what makes every tab read it. `to` is where it's of:
 * the same branch if it's left out, and with null it's found out.
 */
export async function replaceWith(entries: Record<string, string>, before: string | null, blobs: Record<string, string> = {}, from?: string, saved = false, to?: Omit<Place, 'open'> | null, back = false) {
  // An empty one that was only there for want of another is nothing to keep.
  if (before !== null && !untouched()) { const kept = await createVersion(before, '', true); if (back) try { sessionStorage.setItem(BACK, kept.id); } catch { /* Then it's only in the list. */ } }
  for (const [hash, text] of Object.entries(blobs)) await storeBlob(hash, text);
  // Nothing of the old document may be written back over the new one before the page opens it.
  letBe();
  const was = new Map<string, string>();
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (k && WORKSPACE.test(k)) was.set(k, localStorage.getItem(k) ?? '');
  }
  for (const k of [...was.keys(), TAB_PICTURES]) storage.remove(k);
  const wanted = Object.entries(entries).filter(([k]) => WORKSPACE.test(k));
  for (const [k, v] of wanted) storage.set(k, v);
  if (wanted.some(([k, v]) => storage.get(k) !== v)) {
    // Half of it is worse than none.
    for (const [k] of wanted) storage.remove(k);
    for (const [k, v] of was) storage.set(k, v);
    toGoBack();
    sayLater('It couldn’t be opened, as the browser’s storage is full. What was open is as it was.');
    location.reload();
    return;
  }
  const p = to === undefined ? readPlace() : to;
  setPlace(p && { ...p, open: newId() });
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
export const markSaved = () => { storage.set(SAVED, fingerprint()); noteInFile(); };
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
  await loadVersions();
  const known = allVersions().find((x) => x.id === id), here = await ensurePlace(), there = known && known.doc !== here.doc ? branchById(known.branch, known.doc) : null;
  // Of another document, it's that one that's open then, on the branch the version is on.
  if (there) await settleLeft(there, v.entries);
  // One kept automatically is named for what it was before, so its own name would only nest.
  const before = v.auto ? 'Before going back' : `Before restoring ${v.name}`, had = !untouched();
  let tab = '';
  try { tab = JSON.parse(storage.get('schmishape.tabs')!).active; } catch { /* Then the version's own is open. */ }
  // The page opens anew: the panel stays open over that, and so does the tab, if the version has it.
  if (versionsOpen()) stayOpen();
  sayLater(`The document is as it was in “${v.name}”.${had ? ` What was here before is kept as “${before}”.` : ''}`);
  await replaceWith({ ...v.entries, 'schmishape.tabs': withTab(v.entries['schmishape.tabs'], tab) }, before, {}, undefined, false, there ? { doc: there.doc, branch: there.id, name: there.name } : undefined, true);
}

/** What a version holds, or the document as it is now. */
export async function versionEntries(id?: string): Promise<Record<string, string>> {
  if (id === undefined) return snapshot();
  const v = await request<Version | undefined>('readonly', (s) => s.get(id));
  if (!v) throw new Error('That version is gone.');
  return v.entries;
}

/** Which document a file has in it, and which branch of it. */
export interface InFile { document: string; branch: string; name: string }
/** The document, or a version of it, as one file: every tab, with the imports' texts in. */
export async function documentFile(id?: string): Promise<string> {
  const entries = id ? (await request<Version | undefined>('readonly', (s) => s.get(id)))?.entries : snapshot();
  if (!entries) throw new Error('That version is gone.');
  const blobs: Record<string, string> = {};
  for (const text of Object.values(entries)) {
    if (!blobHashes(text).length) continue;
    Object.assign(blobs, (await blobsFor(text)) ?? {});
  }
  const title = (entries['schmishape.title'] ?? doc.title) || UNTITLED, v = id ? allVersions().find((x) => x.id === id) : null, p = id ? null : await ensurePlace();
  const of: InFile | null = v ? { document: v.doc, branch: v.branch, name: branchById(v.branch, v.doc)?.name ?? 'main' } : p && { document: p.doc, branch: p.branch, name: p.name };
  return JSON.stringify({ format: FILE_FORMAT, version: FILE_VERSION, title, saved: new Date().toISOString(), ...(of ? { graph: of } : {}), entries, blobs });
}

/** The file the document was opened from in a browser, as the list of documents knows it. It isn't part of the document. */
const FROM = 'schmishape.opened-from';
export const openedFrom = () => storage.get(FROM);

/** What's in a document file, or in words why it can't be opened. */
export function readDocument(text: string): { title: string; saved: string | null; entries: Record<string, string>; blobs: Record<string, string>; graph: InFile | null } {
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
  const g = d.graph, graph = g && [g.document, g.branch, g.name].every((x) => typeof x === 'string' && x) ? { document: g.document, branch: g.branch, name: g.name } : null;
  return { graph, title: typeof d.title === 'string' ? d.title : '', saved: typeof d.saved === 'string' ? d.saved : null, entries: Object.fromEntries(Object.entries(texts(d.entries)).filter(([k]) => WORKSPACE.test(k))), blobs: texts(d.blobs ?? {}) };
}

/** Whether a file's text is a whole document, rather than one Part Studio. */
export const isDocumentFile = (text: string) => new RegExp(`^\\s*\\{\\s*"format"\\s*:\\s*"${FILE_FORMAT}"`).test(text.slice(0, 200));

/** Opens a document file in place of this document, after keeping this one as a version. `from` is where the list of documents has it. */
export async function openDocumentFile(text: string, name: string, from?: string) {
  const { entries, blobs, graph } = readDocument(text);
  // The variables on show over the whole view were this document's.
  closeStudio();
  await loadVersions();
  const branch = graph && branchById(graph.branch, graph.document);
  // The file's state is the branch's from now on, and how it was left here is kept first.
  if (branch) await settleLeft(branch, entries);
  await replaceWith(entries, `Before opening ${name}`, blobs, from, true, graph && { doc: graph.document, branch: graph.branch, name: branch?.name ?? graph.name });
}
