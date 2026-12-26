// Folders for a list of variables. The list itself, which the kernel works out in its own order, knows nothing of them: what's
// kept beside it is only how it's shown, as names and folders of names in the order they were put. A name that isn't in the
// list is passed over, so a variable that's removed and comes back is where it was, and one that isn't here yet goes last.
export interface Folder { id: string; name: string; items: Item[] }
export type Item = string | Folder;
/** Where something is dropped: beside a variable or a folder, in a folder, or with no `on`, last of all outside any. */
export interface Place { on: string | null; where: 'before' | 'after' | 'into' | 'first' }

/** What an item goes by: a variable by its name, and a folder by its id after a colon, which no name has. */
export const keyOf = (i: Item) => (typeof i === 'string' ? i : `:${i.id}`);
export const isFolderKey = (key: string) => key.startsWith(':');
export const newId = () => Math.random().toString(36).slice(2, 8);

/** Folders as they were kept, whatever's in the file: each name once, and each folder with an id of its own. */
export function readItems(v: unknown, seen = new Set<string>()): Item[] {
  if (!Array.isArray(v)) return [];
  const out: Item[] = [];
  for (const x of v) {
    if (typeof x === 'string') {
      if (seen.has(x)) continue;
      seen.add(x);
      out.push(x);
    } else if (x && typeof x === 'object' && typeof x.name === 'string') {
      let id = typeof x.id === 'string' && x.id ? x.id : newId();
      while (seen.has(`:${id}`)) id = newId();
      seen.add(`:${id}`);
      out.push({ id, name: x.name, items: readItems(x.items, seen) });
    }
  }
  return out;
}

const mapFolders = (items: Item[], fn: (items: Item[]) => Item[]): Item[] => fn(items.map((i) => (typeof i === 'string' ? i : { ...i, items: mapFolders(i.items, fn) })));
export const namesUnder = (items: Item[]): string[] => items.flatMap((i) => (typeof i === 'string' ? [i] : namesUnder(i.items)));

/** The folders as they show for the variables there are. */
export function shownItems(items: Item[], names: string[]): Item[] {
  const there = new Set(names), placed = new Set(namesUnder(items));
  return [...mapFolders(items, (l) => l.filter((i) => typeof i !== 'string' || there.has(i))), ...names.filter((n) => !placed.has(n))];
}
/** What's worth keeping of them: nothing, when it's the list in its own order. */
export const worthKeeping = (items: Item[], names: string[]): Item[] => (items.every((i, at) => i === names[at]) ? [] : items);

export interface Line { key: string; depth: number; name?: string; folder?: Folder; parent: Folder | null }
/** The items one after another as they're read down the list. What's in a folder for which `folded` says so is left out. */
export function linesOf(items: Item[], folded: (id: string) => boolean = () => false, depth = 0, parent: Folder | null = null): Line[] {
  return items.flatMap((i): Line[] => (typeof i === 'string'
    ? [{ key: i, depth, name: i, parent }]
    : [{ key: keyOf(i), depth, folder: i, parent }, ...(folded(i.id) ? [] : linesOf(i.items, folded, depth + 1, i))]));
}
export const foldersIn = (items: Item[]) => linesOf(items).flatMap((l) => (l.folder ? [l.folder] : []));
export const folderById = (items: Item[], id: string) => foldersIn(items).find((f) => f.id === id);
/** The folders a variable or a folder is in, outermost first. */
export function foldersAround(items: Item[], key: string): Folder[] {
  for (const i of items) {
    if (keyOf(i) === key) return [];
    if (typeof i === 'string') continue;
    if (linesOf(i.items).some((l) => l.key === key)) return [i, ...foldersAround(i.items, key)];
  }
  return [];
}
/** The way to a folder by names, such as "Motor / Gears". */
export const pathOf = (items: Item[], f: Folder) => [...foldersAround(items, `:${f.id}`), f].map((x) => x.name).join(' / ');
/** The names of the folders a variable is in, the same way, or nothing for one outside any. */
export const pathTo = (items: Item[], name: string) => foldersAround(items, name).map((x) => x.name).join(' / ');

/** The items with one moved. A folder doesn't go into itself. */
export function moved(items: Item[], key: string, to: Place): Item[] {
  const what = linesOf(items).find((l) => l.key === key);
  const item: Item | undefined = what?.folder ?? what?.name;
  if (item === undefined || to.on === key || (typeof item !== 'string' && to.on && linesOf(item.items).some((l) => l.key === to.on))) return items;
  const left = mapFolders(items, (l) => l.filter((i) => keyOf(i) !== key));
  if (to.on === null) return [...left, item];
  return mapFolders(left, (l) => l.flatMap((i) => {
    if (keyOf(i) !== to.on) return [i];
    if (to.where === 'before') return [item, i];
    if (to.where === 'after' || typeof i === 'string') return [i, item];
    return [{ ...i, items: to.where === 'first' ? [item, ...i.items] : [...i.items, item] }];
  }));
}
export const folderRenamed = (items: Item[], id: string, name: string) => mapFolders(items, (l) => l.map((i) => (typeof i !== 'string' && i.id === id ? { ...i, name } : i)));
/** The items without a folder: what was in it is where it was. */
export const unpacked = (items: Item[], id: string) => mapFolders(items, (l) => l.flatMap((i) => (typeof i !== 'string' && i.id === id ? i.items : [i])));
/** The items with a new folder, last, in another folder, or where a variable was, with that in it. */
export function folderAdded(items: Item[], f: Folder, at: { inside?: string | null; around?: string } = {}): Item[] {
  if (at.around) return mapFolders(items, (l) => l.map((i) => (keyOf(i) === at.around ? { ...f, items: [i] } : i)));
  if (at.inside) return mapFolders(items, (l) => l.map((i) => (typeof i !== 'string' && i.id === at.inside ? { ...i, items: [...i.items, f] } : i)));
  return [...items, f];
}
/** The items with a variable under another name. */
export const nameChanged = (items: Item[], from: string, to: string) => mapFolders(items, (l) => l.filter((i) => i !== to).map((i) => (i === from ? to : i)));
export const sameItems = (a: Item[], b: Item[]) => JSON.stringify(a) === JSON.stringify(b);
