// Which version came from which. Every document has an id and a line of versions, its main branch, and others that go off
// it. The versions themselves are kept whole in a database of their own (store/versions.ts), as they were before there were
// branches. What's here is small: a line about each, the branches, and how each branch that isn't open was left. A version
// from before has no document in it, so it's put with those it has something in common with, on their main branch.
import { createSignal } from 'solid-js';
import { storage } from '../store/doc';
import type { Entries } from './compare';
import type { Group } from './changes';
import { composed, noRenames, reversed, unpacked, type Renames } from './merge';

export interface VersionInfo {
  id: string; name: string; description: string; created: number; auto: boolean; doc: string; branch: string;
  /** The version of another branch that was merged into this one, and what its numbers became (`packed` of merge.ts). */
  merged?: string;
  names?: string;
}
/** `from` is the version it goes off, and `left` says how it was when another branch was opened in its place. */
export interface Branch { id: string; doc: string; name: string; from: string | null; created: number; left?: { stamp: string; at: number } }
/** Where the window is: the document, the branch of it that's open, and what its file has in it. */
export interface Place {
  doc: string;
  branch: string;
  name: string;
  /** Another one for each time a document is put in place of what was open. */
  open: string;
  /** Which of the states that were kept for the branch this one is. */
  took?: string;
  /** Whose state the document's file has, as last read or written here. */
  inFile?: { doc: string; branch: string };
}
/** What tells one document from another, for those that don't say which they are. */
export interface Signature { title: string; features: string[]; steps: string[] }
interface Kept extends VersionInfo { sign: Signature }
interface Left { branch: string; stamp: string; entries: Entries }

export const newId = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
export const mainOf = (doc: string) => `${doc}-main`;
export const isMain = (b: { id: string; doc: string }) => b.id === mainOf(b.doc);

// ----- The database -----

type Store = 'infos' | 'branches' | 'left' | 'changes' | 'files';
let opening: Promise<IDBDatabase | null> | null = null;
function db(): Promise<IDBDatabase | null> {
  return (opening ??= new Promise((resolve) => {
    try {
      const r = indexedDB.open('schmishape-version-graph', 1);
      r.onupgradeneeded = () => {
        for (const s of ['infos', 'branches']) r.result.createObjectStore(s, { keyPath: 'id' });
        r.result.createObjectStore('left', { keyPath: 'branch' });
        for (const s of ['changes', 'files']) r.result.createObjectStore(s);
      };
      r.onsuccess = () => resolve(r.result);
      r.onerror = r.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  }));
}
/** Runs all of it or none of it, and is done once it's on the disk. */
async function all<T>(mode: IDBTransactionMode, stores: Store[], run: (s: (name: Store) => IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> {
  const d = await db();
  if (!d) throw new Error('This browser has no room for versions here. Save the document to a file instead.');
  return new Promise((resolve, reject) => {
    const t = d.transaction(stores, mode), r = run((name) => t.objectStore(name));
    t.oncomplete = () => resolve(r ? r.result : undefined);
    t.onabort = t.onerror = () => reject(t.error ?? new Error('The versions couldn’t be kept.'));
  });
}

// ----- What's in it -----

/** Those of every document, newest first. */
export const [allVersions, setAllVersions] = createSignal<VersionInfo[]>([]);
export const [allBranches, setAllBranches] = createSignal<Branch[]>([]);
const signs = new Map<string, Signature>();

const others = 'BroadcastChannel' in window ? new BroadcastChannel('schmishape.versions') : null;
/** Tells the app's other windows to look again. */
export const tellOthers = () => others?.postMessage('changed');
export const onOthers = (f: () => void) => { if (others) others.onmessage = f; };

export async function readGraph() {
  const [infos, branches] = [await all<Kept[]>('readonly', ['infos'], (s) => s('infos').getAll()), await all<Branch[]>('readonly', ['branches'], (s) => s('branches').getAll())];
  for (const { id, sign } of infos!) signs.set(id, sign);
  setAllBranches(branches!);
  setAllVersions(infos!.map(({ sign: _, ...v }) => v).sort((a, b) => b.created - a.created));
}
/** Has a line about each of the versions there are, by their ids: those that are gone are dropped, and `read` gives those that are new. */
export async function settleGraph(ids: string[], read: (id: string) => Promise<(Omit<VersionInfo, 'doc' | 'branch'> & Partial<VersionInfo> & { entries: Entries }) | undefined>) {
  await readGraph();
  const there = new Set(ids), known = new Set(allVersions().map((v) => v.id)), gone = [...known].filter((id) => !there.has(id)), fresh = ids.filter((id) => !known.has(id));
  if (!gone.length && !fresh.length) return;
  const found: (Omit<Kept, 'doc' | 'branch'> & { doc?: string; branch?: string })[] = [];
  for (const id of fresh) {
    const v = await read(id);
    if (v) { const { entries, ...info } = v; found.push({ ...info, sign: signatureOf(entries) }); }
  }
  // Those from before come one after the other as they were made, so each goes with what it's most like among the rest.
  const place = placeOld(found, [...allVersions().map((v) => ({ doc: v.doc, sign: signs.get(v.id)! }))]);
  await all('readwrite', ['infos'], (s) => {
    for (const id of gone) s('infos').delete(id);
    for (const v of found) { const doc = v.doc ?? place.get(v.id)!; s('infos').put({ ...v, doc, branch: v.branch ?? mainOf(doc) }); }
  });
  await readGraph();
}
export async function keepInfo(v: VersionInfo, entries: Entries) {
  await all('readwrite', ['infos'], (s) => { s('infos').put({ ...v, sign: signatureOf(entries) }); });
}

// ----- Which document one from before is of -----

/** A short word for a text. */
export function hash(text: string): string {
  let a = 0x811c9dc5, b = 0x9e3779b9;
  for (let i = 0; i < text.length; i++) { const c = text.charCodeAt(i); a = Math.imul(a ^ c, 0x01000193); b = Math.imul(b ^ c, 0x85ebca6b) ^ (b >>> 13); }
  return `${(a >>> 0).toString(36)}${(b >>> 0).toString(36)}`;
}
export function signatureOf(e: Entries): Signature {
  const features = new Set<string>(), steps = new Set<string>();
  for (const [k, text] of Object.entries(e)) {
    if (!/^schmishape\.(document|assembly)\./.test(k)) continue;
    try {
      const d = JSON.parse(text);
      for (const f of d.features ?? d.mates ?? []) { features.add(hash(JSON.stringify(f))); steps.add(`${f.id} ${f.type} ${f.name}`); }
    } catch { /* What can't be read tells nothing. */ }
  }
  const title = e['schmishape.title'] ?? '';
  return { title: /^Untitled (document|part)$/.test(title) ? '' : title, features: [...features], steps: [...steps] };
}
/** How much two have in common: the same name, a step that's the same to the last number, or most steps by their names. */
function likeness(a: Signature, b: Signature): number {
  const share = (x: string[], y: string[]) => { const s = new Set(y), n = x.filter((v) => s.has(v)).length; return n / Math.max(1, x.length + y.length - n); };
  const same = share(a.features, b.features), named = share(a.steps, b.steps);
  if (a.title && b.title && a.title !== b.title) return same > 0.5 ? same : 0;
  return (a.title && a.title === b.title ? 2 : 0) + (same > 0 ? 1 + same : named >= 0.6 ? named : 0);
}
/** The document that's most like it, or null if none is. */
export function documentLike(sign: Signature, among: { doc: string; sign: Signature }[] = allVersions().map((v) => ({ doc: v.doc, sign: signs.get(v.id)! }))): string | null {
  let best: string | null = null, most = 0;
  for (const x of among) { const l = x.sign ? likeness(sign, x.sign) : 0; if (l > most) { most = l; best = x.doc; } }
  return best;
}
function placeOld(found: { id: string; doc?: string; created: number; sign: Signature }[], known: { doc: string; sign: Signature }[]) {
  const out = new Map<string, string>(), among = [...known, ...found.flatMap((v) => (v.doc ? [{ doc: v.doc, sign: v.sign }] : []))];
  for (const v of found.filter((x) => !x.doc).sort((a, b) => b.created - a.created)) {
    const doc = documentLike(v.sign, among) ?? `of-${v.id}`;
    out.set(v.id, doc);
    among.push({ doc, sign: v.sign });
  }
  return out;
}

// ----- Where this window is -----

const PLACE = 'schmishape.branch';
const [place, setPlaceSignal] = createSignal<Place | null>(readPlace());
export { place };
export function readPlace(): Place | null {
  try { const p = JSON.parse(storage.get(PLACE) ?? 'null'); return typeof p?.doc === 'string' && typeof p.branch === 'string' ? p : null; } catch { return null; }
}
export function setPlace(p: Place | null) {
  if (p) storage.set(PLACE, JSON.stringify(p));
  else storage.remove(PLACE);
  setPlaceSignal(p);
}
export const seePlace = () => setPlaceSignal(readPlace());
/** The document's file has what's open here now. */
export function noteInFile() {
  const p = place();
  if (p && (p.inFile?.doc !== p.doc || p.inFile.branch !== p.branch)) setPlace({ ...p, inFile: { doc: p.doc, branch: p.branch } });
}

// ----- The graph -----

/** A document's branches, the main one first and then as they were made. One that nothing was done to has nothing kept of it. */
export function branchesOf(doc: string): Branch[] {
  const list = allBranches().filter((b) => b.doc === doc).sort((a, b) => a.created - b.created), main = list.find(isMain) ?? { id: mainOf(doc), doc, name: 'main', from: null, created: 0 };
  const here = place();
  // One that came with a file from another computer is only known by what the file says of it.
  const strangers = new Map<string, string>(allVersions().filter((v) => v.doc === doc).map((v) => [v.branch, 'branch']));
  if (here?.doc === doc) strangers.set(here.branch, here.name);
  return [main, ...list.filter((b) => !isMain(b)), ...[...strangers].filter(([id]) => id !== main.id && !list.some((b) => b.id === id)).map(([id, name]) => ({ id, doc, name, from: null, created: Infinity }))];
}
export const branchById = (id: string, doc: string) => branchesOf(doc).find((b) => b.id === id);
/** The versions on a branch, newest first. */
export const versionsOn = (branch: string) => allVersions().filter((v) => v.branch === branch);
/** The last version on a branch, or the one it goes off if it has none of its own. */
export const tipOf = (b: Branch): VersionInfo | null => versionsOn(b.id)[0] ?? allVersions().find((v) => v.id === b.from) ?? null;
/** The version a version came from. */
export function parentOf(v: VersionInfo): VersionInfo | null {
  const on = versionsOn(v.branch), at = on.findIndex((x) => x.id === v.id);
  if (at + 1 < on.length) return on[at + 1];
  const from = branchById(v.branch, v.doc)?.from;
  return allVersions().find((x) => x.id === from) ?? null;
}
/** Every version one goes back to, itself too, each with what its numbers have become here since. */
function before(v: VersionInfo): Map<string, Renames> {
  const out = new Map<string, Renames>(), next: [VersionInfo | null | undefined, Renames][] = [[v, noRenames()]];
  while (next.length) {
    const [x, names] = next.shift()!;
    if (!x || out.has(x.id)) continue;
    out.set(x.id, names);
    next.push([parentOf(x), names]);
    if (x.merged) next.push([allVersions().find((y) => y.id === x.merged), composed(unpacked(x.names), names)]);
  }
  return out;
}
/** The last version two have in common, and by which numbers it, and the other one, go in the first. */
export function commonOf(ours: VersionInfo, theirs: VersionInfo): { version: VersionInfo; ways: { base: Renames; theirs: Renames } } | null {
  const [a, b] = [before(ours), before(theirs)], version = allVersions().filter((v) => a.has(v.id) && b.has(v.id)).sort((x, y) => y.created - x.created)[0];
  return version ? { version, ways: { base: a.get(version.id)!, theirs: composed(reversed(b.get(version.id)!), a.get(version.id)!) } } : null;
}
/** Those that go off a branch. */
export const offshoots = (b: Branch) => { const own = new Set(versionsOn(b.id).map((v) => v.id)); return branchesOf(b.doc).filter((x) => x.from && own.has(x.from)); };

const bare = (b: Branch): Branch => (Number.isFinite(b.created) ? b : { ...b, created: Date.now() });
export const putBranch = (b: Branch) => all('readwrite', ['branches'], (s) => { s('branches').put(bare(b)); });

/** Keeps how a branch is as it's left, all of it or nothing. */
export async function keepLeft(b: Branch, entries: Entries): Promise<string> {
  const stamp = newId();
  await all('readwrite', ['branches', 'left'], (s) => { s('left').put({ branch: b.id, stamp, entries }); s('branches').put({ ...bare(b), left: { stamp, at: Date.now() } }); });
  return stamp;
}
export const leftOf = async (branch: string): Promise<Left | undefined> => all<Left>('readonly', ['left'], (s) => s('left').get(branch));
/** Forgets how a branch was left, if it's still the state with this stamp. */
export async function dropLeft(b: Branch, stamp: string) {
  if ((await leftOf(b.id))?.stamp !== stamp) return;
  const { left: _, ...rest } = b;
  await all('readwrite', ['branches', 'left'], (s) => { s('left').delete(b.id); s('branches').put(bare(rest)); });
}
/** Every document text that's kept with the branches, for the imports they name. */
export async function leftTexts(): Promise<string[]> {
  return ((await all<Left[]>('readonly', ['left'], (s) => s('left').getAll())) ?? []).flatMap((l) => Object.values(l.entries));
}
/** Forgets a version. What went off it goes off the one before it from then on. */
export async function dropInfo(v: VersionInfo) {
  const last = parentOf(v), off = allBranches().filter((b) => b.from === v.id), into = allVersions().filter((x) => x.merged === v.id);
  await all('readwrite', ['infos', 'branches'], (s) => {
    s('infos').delete(v.id);
    for (const b of off) s('branches').put({ ...b, from: last?.id ?? null });
    for (const { merged: _, ...x } of into) s('infos').put({ ...x, ...(last ? { merged: last.id } : {}), sign: signs.get(x.id)! });
  });
}
export async function dropBranch(b: Branch) {
  const own = versionsOn(b.id);
  await all('readwrite', ['infos', 'branches', 'left'], (s) => { for (const v of own) s('infos').delete(v.id); s('left').delete(b.id); s('branches').delete(b.id); });
  return own;
}

// ----- What was worked out already -----

export const knownChanges = (key: string): Promise<Group[] | undefined> => all<Group[]>('readonly', ['changes'], (s) => s('changes').get(key)).catch(() => undefined);
export const keepChanges = (key: string, groups: Group[]) => all('readwrite', ['changes'], (s) => { s('changes').put(groups, key); }).catch(() => { /* Then it's worked out again. */ });
/** The name of the file each document is in, on the desktop, by which a copy of one is told from it. */
export const fileOf = (doc: string) => all<string>('readonly', ['files'], (s) => s('files').get(doc)).catch(() => undefined);
export const setFileOf = (doc: string, name: string) => all('readwrite', ['files'], (s) => { s('files').put(name, doc); });
