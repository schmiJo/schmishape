import { createSignal } from 'solid-js';
import type { Folder, Item } from './list';
import { found, matching, query, source } from './store';

/** The documents by folder. It's worked out from where each lies, so a folder with none in it only shows if it was added itself. */
export interface FolderNode { key: string; name: string; path: string; /** The folder as it was added, if this is one. */ place?: Folder; /** How many documents are in it and its folders. */ count: number; shut: boolean }
export type Node = { depth: number; item: Item; folder?: undefined } | { depth: number; folder: FolderNode; item?: undefined };
interface Branch { key: string; name: string; path: string; place?: Folder; under: Map<string, Branch>; items: Item[] }

/** Folders folded up, until the page closes. */
const [shut, setShut] = createSignal<ReadonlySet<string>>(new Set<string>());
export function toggleFolder(key: string) {
  const next = new Set(shut());
  if (!next.delete(key)) next.add(key);
  setShut(next);
}
/** Folds one, or unfolds all. */
export const shutFolder = (key: string | null | undefined) => { if (key === null) setShut(new Set<string>()); else if (key) setShut(new Set([...shut(), key])); };

const last = (path: string) => path.split(/[\\/]/).filter(Boolean).pop() ?? path;
const placeOf = (item: Item) => (found().files?.folders ?? []).filter((f) => item.folder === f.path || /^[\\/]/.test(item.folder.slice(f.path.length)) && item.folder.startsWith(f.path)).sort((a, b) => b.path.length - a.path.length)[0];
/** The key of the folder a document is in. */
export const chain = (item: Item | undefined) => (item?.kind === 'file' ? item.folder : undefined);

/** A row stays the same one as long as it says the same, so that a click isn't lost while the list is read again. */
let rows = new Map<string, Node>();
export function tree(): Node[] {
  const list = matching();
  if (source() !== 'files') return list.map((item) => ({ depth: 0, item }));
  const branch = (path: string, name = last(path), place?: Folder): Branch => ({ key: path, name, path, place, under: new Map(), items: [] });
  const tops = new Map<string, Branch>();
  if (!query().trim()) for (const f of found().files?.folders ?? []) tops.set(f.path, branch(f.path, last(f.path), f));
  for (const item of list) {
    const place = placeOf(item), top = place?.path ?? item.folder;
    if (!tops.has(top)) tops.set(top, branch(top, last(top) || 'Open now', place));
    let at = tops.get(top)!, path = top;
    for (const step of item.folder.slice(top.length).split(/([\\/])/)) {
      path += step;
      if (!step || /^[\\/]$/.test(step)) continue;
      if (!at.under.has(path)) at.under.set(path, branch(path));
      at = at.under.get(path)!;
    }
    at.items.push(item);
  }
  const out: Node[] = [], next = new Map<string, Node>();
  const count = (b: Branch): number => b.items.length + [...b.under.values()].reduce((n, x) => n + count(x), 0);
  const put = (key: string, n: Node) => {
    const was = rows.get(key), same = was && (n.item ? was.item === n.item && was.depth === n.depth : was.folder && was.depth === n.depth && was.folder.count === n.folder.count && was.folder.shut === n.folder.shut && was.folder.place?.state === n.folder.place?.state);
    const row = same ? was : n;
    next.set(key, row);
    out.push(row);
  };
  const go = (b: Branch, depth: number) => {
    // What's searched for is in sight, however things are folded.
    const folded = shut().has(b.key) && !query().trim();
    put(`folder ${b.key}`, { depth, folder: { key: b.key, name: b.name, path: b.path, place: b.place, count: count(b), shut: folded } });
    if (folded) return;
    for (const x of [...b.under.values()].sort((a, c) => a.name.localeCompare(c.name, undefined, { numeric: true }))) go(x, depth + 1);
    for (const item of b.items) put(`item ${item.id}`, { depth: depth + 1, item });
  };
  for (const b of tops.values()) go(b, 0);
  rows = next;
  return out;
}
