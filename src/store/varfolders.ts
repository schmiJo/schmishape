// The folders of the two lists of variables, the open Part Studio's own and the document's shared ones, and what can be done
// to them. folders.ts has how they're made up. Which are folded is the person's view, kept apart from the document.
import { createSignal } from 'solid-js';
import { changeShared, commit, doc, keepOwnFolders, keepOwnNotes, ownNotes, ownParameters, setParameters, storage, useSharedFor } from './doc';
import { folderAdded, folderById, folderRenamed, foldersAround, foldersIn, linesOf, moved, namesUnder, newId, pathTo, readItems, shownItems, unpacked, worthKeeping, type Folder, type Item, type Place } from './folders';
import { activeTabId } from './tabs';
import { batching, endBatch, namesIn, shared, sharedByName, sharedFolders, sharedNotes, startBatch, type Notes, type Value } from './variables';

export type Scope = 'own' | 'shared';
export const namesOf = (scope: Scope) => (scope === 'own' ? ownParameters() : shared()).map((v) => v.name);
/** A list as it shows: its folders and variables in the order they were put. */
export const itemsOf = (scope: Scope): Item[] => shownItems(scope === 'own' ? readItems(doc.app?.variable_folders) : sharedFolders(), namesOf(scope));

export function setItems(scope: Scope, items: Item[]): Promise<void> {
  const kept = worthKeeping(items, namesOf(scope));
  return scope === 'own' ? keepOwnFolders(kept) : changeShared({ folders: kept });
}

/** Several changes as one step to undo, unless they're part of one already. */
export async function asOneStep(run: () => Promise<unknown>) {
  if (batching()) return void (await run());
  const b = startBatch(activeTabId);
  try {
    await run();
  } finally {
    endBatch(b);
  }
}

const firstFree = (items: Item[], names = new Set(JSON.stringify(items).match(/"name":"Folder \d+"/g))) => {
  let n = 1;
  while (names.has(`"name":"Folder ${n}"`)) n++;
  return `Folder ${n}`;
};
/** Makes a folder: last, in another, or around a variable. Gives its id. */
export async function addFolder(scope: Scope, at: { inside?: string | null; around?: string } = {}, name?: string): Promise<string> {
  const id = newId(), items = itemsOf(scope);
  await setItems(scope, folderAdded(items, { id, name: name ?? firstFree(items), items: [] }, at));
  if (at.inside) fold(scope, at.inside, false);
  return id;
}
export async function renameFolder(scope: Scope, id: string, name: string) {
  const to = name.trim(), items = itemsOf(scope);
  if (to && folderById(items, id)?.name !== to) await setItems(scope, folderRenamed(items, id, to));
}
/** Takes a folder away. What was in it stays, where the folder was. */
export const deleteFolder = (scope: Scope, id: string) => setItems(scope, unpacked(itemsOf(scope), id));
export const moveItem = (scope: Scope, key: string, to: Place) => setItems(scope, moved(itemsOf(scope), key, to));
/** Those of some variables that are there, in the order the list has them. */
export const inOrder = (scope: Scope, names: string[]) => linesOf(itemsOf(scope)).flatMap((l) => (l.name && names.includes(l.name) ? [l.name] : []));
/** Several to one place, where they come in the order they had. */
export function moveItems(scope: Scope, keys: string[], to: Place): Promise<void> {
  if (keys.length < 2) return keys.length ? moveItem(scope, keys[0], to) : Promise.resolve();
  const names = inOrder(scope, keys);
  // Each lands right beside the place, so the last one goes first where they come after it.
  if (to.where === 'first' || (to.where === 'after' && to.on !== null)) names.reverse();
  return setItems(scope, names.reduce((items, n) => moved(items, n, to), itemsOf(scope)));
}
/** A new folder where the first of them was, with all of them in it. Gives its id. */
export async function folderAround(scope: Scope, keys: string[]): Promise<string> {
  const id = newId(), items = itemsOf(scope), [first, ...rest] = inOrder(scope, keys);
  await setItems(scope, rest.reduce((all, n) => moved(all, n, { on: `:${id}`, where: 'into' }), folderAdded(items, { id, name: firstFree(items), items: [] }, { around: first })));
  return id;
}
/** Out of the folder it's in, to just after it. */
export function moveOut(scope: Scope, key: string) {
  const around = foldersAround(itemsOf(scope), key).at(-1);
  return around ? moveItem(scope, key, { on: `:${around.id}`, where: 'after' }) : Promise.resolve();
}

/** A new variable, in a folder if one's given, as one step to undo. */
export async function addVariable(scope: Scope, name: string, value: Value, folder: string | null = null, note = '') {
  if (scope === 'shared' && sharedByName(name)) throw new Error(`${name} is shared already.`);
  if (scope === 'own' && ownParameters().some((p) => p.name === name)) throw new Error(`There is a variable ${name} already. Change its value in the list.`);
  const add = () => setVariable(scope, name, value);
  if (!folder && !note) return void (await add());
  await asOneStep(async () => {
    await add();
    if (note) await setNote(scope, name, note);
    if (folder) await moveItem(scope, name, { on: `:${folder}`, where: 'into' });
  });
}

/** Gives one another value. */
export const setVariable = (scope: Scope, name: string, value: Value) => (scope === 'own' ? commit('parameter_set', { name, value }) : changeShared({ set: { [name]: value } }));
/** Takes one out, with what's written about it. */
export const removeVariable = (scope: Scope, name: string) => (scope === 'shared' ? changeShared({ remove: [name] }) : asOneStep(async () => {
  await commit('parameter_remove', { name });
  if (ownNotes()[name]) await keepOwnNotes({ [name]: '' });
}));
/** Shares one of the open Part Studio's own, or has it use the one that's shared already. */
export const shareVariable = (name: string) => (sharedByName(name) ? useSharedFor(name) : changeShared({ share: [name] }));

/** Takes several out as one step to undo. Those something else uses stay, and are given. */
export async function removeVariables(scope: Scope, names: string[]): Promise<{ gone: string[]; stayed: string[] }> {
  const stayed: string[] = [];
  let left = inOrder(scope, names);
  if (scope === 'shared') {
    while (left.length) {
      try {
        // The last one first, as undo puts them back the other way round.
        await changeShared({ remove: [...left].reverse() });
        break;
      } catch (e) {
        // It names the first that's in use. The others may go without it.
        const used = /^(\S+) can’t be removed while /.exec((e as Error).message)?.[1];
        if (!used || !left.includes(used)) throw e;
        stayed.push(used);
        left = left.filter((n) => n !== used);
      }
    }
    return { gone: left, stayed: inOrder(scope, stayed) };
  }
  // One that uses another goes before it.
  const order: string[] = [], uses = new Map(ownParameters().map((p) => [p.name, namesIn(p.value)]));
  const put = (n: string) => { if (order.includes(n)) return; for (const by of left) if (by !== n && uses.get(by)?.includes(n)) put(by); if (!order.includes(n)) order.push(n); };
  left.forEach(put);
  const gone: string[] = [];
  await asOneStep(async () => {
    for (const name of order) {
      try {
        await commit('parameter_remove', { name });
        gone.push(name);
      } catch (e) {
        if (!(e as Error).message.includes(` uses "${name}"`)) throw e;
        stayed.push(name);
      }
    }
    const told = gone.filter((n) => ownNotes()[n]);
    if (told.length) await keepOwnNotes(Object.fromEntries(told.map((n) => [n, ''])));
  });
  return { gone, stayed: inOrder(scope, stayed) };
}
/** Shares several of the open Part Studio's own, or has it use those that are shared already, as one step to undo. */
export const shareVariables = (names: string[]) => asOneStep(async () => {
  const there = names.filter((n) => sharedByName(n)), fresh = names.filter((n) => !sharedByName(n));
  if (fresh.length) await changeShared({ share: fresh });
  for (const n of there) await useSharedFor(n);
});

/** Several variables at once, new ones and those there already, as one step to undo. It's all or nothing. */
export async function putVariables(scope: Scope, values: Record<string, Value>, notes: Notes = {}, folder: string | null = null) {
  const fresh = Object.keys(values).filter((n) => !namesOf(scope).includes(n));
  await asOneStep(async () => {
    if (scope === 'shared') await changeShared({ set: values, notes });
    else {
      await setParameters(values);
      if (Object.keys(notes).length) await keepOwnNotes(notes);
    }
    if (folder && fresh.length) await setItems(scope, fresh.reduce((items, n) => moved(items, n, { on: `:${folder}`, where: 'into' }), itemsOf(scope)));
  });
}

/** What's written about a list's variables. */
export const notesOf = (scope: Scope): Notes => (scope === 'own' ? ownNotes() : sharedNotes());
export const setNote = (scope: Scope, name: string, text: string) => (scope === 'own' ? keepOwnNotes({ [name]: text.trim() }) : changeShared({ notes: { [name]: text.trim() } }));

/** Puts variables in folders by the folders' names, such as "Motor / Gears", making those that aren't there and taking away those it empties. */
export function putInFolders(scope: Scope, to: Record<string, string>): Promise<void> {
  let items = itemsOf(scope);
  const held = foldersIn(items).filter((f) => namesUnder(f.items).length).map((f) => f.id);
  for (const [name, path] of Object.entries(to)) {
    const parts = path.split('/').map((p) => p.trim()).filter(Boolean);
    if (pathTo(items, name) === parts.join(' / ')) continue;
    let inside: string | null = null;
    for (const p of parts) {
      const level: Item[] = inside ? folderById(items, inside)!.items : items;
      const there = level.find((i): i is Folder => typeof i !== 'string' && i.name === p);
      if (there) { inside = there.id; continue; }
      const id = newId();
      items = folderAdded(items, { id, name: p, items: [] }, { inside });
      inside = id;
    }
    items = moved(items, name, inside ? { on: `:${inside}`, where: 'into' } : { on: null, where: 'after' });
  }
  for (const id of held) { const f = folderById(items, id); if (f && !namesUnder(f.items).length) items = unpacked(items, id); }
  return setItems(scope, items);
}

const FOLDED_KEY = 'schmishape.folded-variables';
const [foldedKeys, setFoldedKeys] = createSignal<string[]>((() => {
  try { const v = JSON.parse(storage.get(FOLDED_KEY) ?? '[]'); return Array.isArray(v) ? v : []; } catch { return []; }
})());
const foldKey = (scope: Scope, id: string) => `${scope === 'own' ? activeTabId() : 'shared'}/${id}`;
export const isFolded = (scope: Scope, id: string) => foldedKeys().includes(foldKey(scope, id));
export function fold(scope: Scope, id: string, on = !isFolded(scope, id)) {
  const k = foldKey(scope, id);
  if (on === foldedKeys().includes(k)) return;
  setFoldedKeys((l) => (on ? [...l, k].slice(-500) : l.filter((x) => x !== k)));
  storage.set(FOLDED_KEY, JSON.stringify(foldedKeys()));
}
/** Opens the folders around a variable, so that it shows. */
export const unfoldTo = (scope: Scope, name: string) => { for (const f of foldersAround(itemsOf(scope), name)) fold(scope, f.id, false); };
