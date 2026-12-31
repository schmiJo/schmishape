import { createSignal } from 'solid-js';

/**
 * Which folder each tab goes into when a document comes over from Onshape, as the person put them. A folder is the names on
 * the way to it, outermost first. It's kept for each document, so that it's there again the next time it's imported.
 */
export interface Places { of: Record<string, string[]>; folders: string[][] }

const KEY = 'schmishape.onshape-folders';
const read = (): Record<string, Places> => { try { return JSON.parse(localStorage.getItem(KEY) ?? '{}') ?? {}; } catch { return {}; } };
const [kept, setKept] = createSignal(read());
export const placesKept = (did: string): Places | undefined => kept()[did];
/** Keeps them, or forgets them, and it's as in Onshape again. */
export function keepPlaces(did: string, places: Places | null) {
  // Another window may have kept some of another document.
  const all = { ...read() };
  if (places) all[did] = places; else delete all[did];
  setKept(all);
  try { localStorage.setItem(KEY, JSON.stringify(all)); } catch { /* Then it's only until the app closes. */ }
}

export const keyOf = (path: string[]) => JSON.stringify(path);
export const inside = (path: string[], folder: string[]) => folder.every((n, i) => path[i] === n);
const equal = (a: string[], b: string[]) => a.length === b.length && inside(a, b);
/** With every folder there is in it, those that hold a folder or a tab as well. */
export function wholePlaces(of: Map<string, string[]> | Record<string, string[]>, folders: string[][] = []): Places {
  const list = of instanceof Map ? [...of] : Object.entries(of), out: string[][] = [];
  for (const path of [...folders, ...list.map(([, p]) => p)]) for (let n = 1; n <= path.length; n++) if (!out.some((f) => equal(f, path.slice(0, n)))) out.push(path.slice(0, n));
  return { of: Object.fromEntries(list.filter(([, p]) => p.length)), folders: out };
}
/** A name that no other folder beside it has. */
export function freeName(p: Places, parent: string[], name: string, but?: string[]) {
  const taken = (n: string) => p.folders.some((f) => equal(f, [...parent, n]) && !(but && equal(f, but)));
  let out = name;
  for (let n = 2; taken(out); n++) out = `${name} ${n}`;
  return out;
}
/** The folder and all that's in it, somewhere else or under another name. */
export function moveFolder(p: Places, from: string[], parent: string[], name = from.at(-1)!): Places {
  if (inside(parent, from)) return p;
  const to = [...parent, freeName(p, parent, name, from)], put = (path: string[]) => (inside(path, from) ? [...to, ...path.slice(from.length)] : path);
  return wholePlaces(Object.fromEntries(Object.entries(p.of).map(([id, path]) => [id, put(path)])), p.folders.map(put));
}
export const moveTabs = (p: Places, ids: string[], to: string[]): Places => wholePlaces({ ...p.of, ...Object.fromEntries(ids.map((id) => [id, to])) }, p.folders);
/** Takes the folder away. What's in it goes to where it was. */
export function dropFolder(p: Places, folder: string[]): Places {
  const up = folder.slice(0, -1), put = (path: string[]) => (inside(path, folder) ? [...up, ...path.slice(folder.length)] : path);
  return wholePlaces(Object.fromEntries(Object.entries(p.of).map(([id, path]) => [id, put(path)])), p.folders.filter((f) => !equal(f, folder)).map(put));
}
