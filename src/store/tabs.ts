import { createSignal } from 'solid-js';
import { leaveDialog } from '../features/dialog';
import { finishSketch, session } from '../sketch/controller';
import { copyPlaces, dropPlaces, keepPlacesOf, readPlaces, restorePlaces, setPlacesScope } from '../sketch/dimension';
import { dropEngine, useEngine } from '../engine/client';
import { forgetSteps } from '../engine/steps';
import { isTrial, standardText, trialSpec } from '../standard/document';
import { view } from '../viewport/instance';
import type { Quat, V3 } from '../viewport/math';
import { boot, doc, flushAutosave, Left, leaveOpening, mesh, NOT_OPENED, opens, openText, rememberDoc, serial, setAutosaveKey, showDoc, standsIn, storage, whyNot, type DocMemory } from './doc';
import { closeStudio } from './studio';
import { clearSelection, mode, setMode, showAllParts, toast } from './ui';
import { adopted, sharedByName, studios, undoStacks, upToDate, type SharedOp } from './variables';

/**
 * A document's tabs, as in Onshape. A kernel holds one document at a time, so each Part Studio is its own kernel
 * document, worked on in an engine of its own while it's one of the last few open. Switching tabs puts the one you left
 * aside, built, and opens the other only if its engine was let go.
 */
export type TabKind = 'part-studio' | 'assembly' | 'drawing' | 'folder';
export interface Tab { id: string; kind: TabKind; name: string; parent: string | null }

const TABS_KEY = 'schmishape.tabs';
const LEGACY_DOC_KEY = 'schmishape.document';
const docKey = (id: string) => `schmishape.document.${id}`;
const BASE_NAME: Record<TabKind, string> = { 'part-studio': 'Part Studio', assembly: 'Assembly', drawing: 'Drawing', folder: 'Folder' };

export const [tabs, setTabs] = createSignal<Tab[]>([]);
export const [activeTabId, setActiveTabId] = createSignal('');
/** The folder the tab bar is showing, or null for the top level. */
export const [openFolder, setOpenFolder] = createSignal<string | null>(null);
export const [renamingTab, setRenamingTab] = createSignal<string | null>(null);

export const tabById = (id: string | null) => tabs().find((t) => t.id === id);
export const activeTab = () => tabById(activeTabId());
export const inAssembly = () => activeTab()?.kind === 'assembly';
export const inDrawing = () => activeTab()?.kind === 'drawing';
/** Not a Part Studio: an assembly or a drawing, where modelling tools have nothing to act on. */
export const notStudio = () => inAssembly() || inDrawing();
export const childrenOf = (parent: string | null) => tabs().filter((t) => t.parent === parent);
export const iconForTab = (t: Tab) => t.kind;

/** A folder's chain of parents, starting from the top level and ending with it. */
export function folderPath(id: string | null) {
  const out: Tab[] = [];
  for (let t = tabById(id); t; t = tabById(t.parent)) out.unshift(t);
  return out;
}

/** Whether a tab is in a folder, however deep. */
export function isInside(id: string, folder: string) {
  for (let t = tabById(id); t; t = tabById(t.parent)) if (t.parent === folder) return true;
  return false;
}

let nextId = 1;
let lastStudio = '';
/** The Part Studio open last, for a new drawing to show. */
export const lastStudioTab = () => lastStudio;
const save = () => storage.set(TABS_KEY, JSON.stringify({ tabs: tabs(), active: activeTabId(), next: nextId }));

/** Told of a tab as it's left, while all of it is still there. */
export const leaving: ((tab: string) => void)[] = [];

/** What an Assembly tab does as it opens and closes. The assembly code fills these in, so this file doesn't depend on it. */
export const assemblyHooks = {
  /** Gives false if it was given up for another tab before it was open. */
  enter: async (_tab: string): Promise<boolean> => true,
  giveUp: () => {},
  leave: () => {},
  copy: (_from: string, _to: string) => {},
  take: (_tab: string): string | null => null,
  put: (_tab: string, _text: string | null) => {},
  midway: (): string | null => null,
  follow: async (_undoing: SharedOp[]) => {},
};

/** The same for a Drawing tab, filled in by the drawing code. `enter` can be given what a new drawing shows. */
export const drawingHooks = {
  enter: async (_tab: string) => {},
  leave: () => {},
  copy: (_from: string, _to: string) => {},
  take: (_tab: string): string | null => null,
  put: (_tab: string, _text: string | null) => {},
  midway: (): string | null => null,
  follow: async (_undoing: SharedOp[]) => {},
  /** A new drawing's first contents, of a Part Studio and maybe one of its parts. */
  create: (_tab: string, _source: { tab: string; body?: string | null }) => {},
};
const hooksFor = (kind: TabKind | undefined) => (kind === 'assembly' ? assemblyHooks : kind === 'drawing' ? drawingHooks : null);

interface Camera { target: V3; rot: Quat; halfH: number }
/** What a tab was doing when you left it. Undo and the view last until the page closes, the document for good. */
const memory = new Map<string, { doc: DocMemory; camera?: Camera }>();
const engineKeyOf = (t: Tab) => (t.kind === 'part-studio' ? t.id : '');
const docOf = (id: string): DocMemory => memory.get(id)?.doc ?? { text: tabById(id)?.kind === 'part-studio' ? storage.get(docKey(id)) : null, rollback: null, undo: [], redo: [] };

/** A Part Studio's document, wherever it is just now, for an assembly to read its parts from. */
export const tabDocumentText = (id: string) => (id === activeTabId() ? openText() : isTrial(id) ? standardText(trialSpec(id)) : docOf(id).text);

// Shared variables: the Part Studios that aren't open, whose texts change with a variable they use.
undoStacks.push(() => [...memory].filter(([id]) => id !== activeTabId()).map(([, m]) => m.doc));
studios.outside = () => hooksFor(activeTab()?.kind);
studios.here = () => activeTab()?.name ?? 'This Part Studio';
studios.others = () => tabs().filter((t) => t.kind === 'part-studio' && t.id !== activeTabId()).flatMap((t) => {
  const d = docOf(t.id);
  if (!d.text) return [];
  const put = (text: string) => {
    const kept = memory.get(t.id);
    if (kept) kept.doc.text = text;
    storage.set(docKey(t.id), text);
  };
  return [{ id: t.id, name: t.name, text: d.text, put }];
});

function firstFreeName(kind: TabKind) {
  const names = new Set(tabs().map((t) => t.name));
  let n = 1;
  while (names.has(`${BASE_NAME[kind]} ${n}`)) n++;
  return `${BASE_NAME[kind]} ${n}`;
}

/** Goes right of `beside`, as a new tab goes right of the active one, or at the end of the folder on show. */
function addTab(kind: TabKind, name?: string, beside: Tab | undefined = activeTab(), folder = openFolder()): Tab {
  const parent = beside && beside !== activeTab() ? beside.parent : folder;
  const t: Tab = { id: `t${nextId++}`, kind, name: name ?? firstFreeName(kind), parent };
  const list = tabs().slice();
  const at = beside && beside.parent === parent ? list.indexOf(beside) + 1 : list.length;
  list.splice(at, 0, t);
  setTabs(list);
  save();
  return t;
}

/** An id for a tab that's still being made, for others to name it by before it's there. */
export const nextTabId = () => `t${nextId++}`;
/** Adds tabs that were made elsewhere, with what's in them, all at once and without opening any: what's on show stays. */
export function addMade(made: (Tab & { text?: string })[]) {
  for (const t of made) if (t.text) storage.set(keyFor(t.kind, t.id), t.text);
  setTabs([...tabs(), ...made.map(({ text: _, ...t }) => t)]);
  save();
}
/** Makes one tab without opening it, last in a folder or at the top. Gives its id. */
export function addQuietly(kind: 'part-studio' | 'assembly' | 'folder', name: string, parent: string | null, text?: string): string {
  const id = nextTabId();
  addMade([{ id, kind, name, parent, text }]);
  return id;
}
const keyFor = (kind: TabKind, id: string) => (kind === 'assembly' ? `schmishape.assembly.${id}` : docKey(id));

/** The tabs shown since the page opened, in order, and which of them is on show, for the mouse's back and forward buttons. */
let shown: string[] = [];
let place = 0;
/** Showing another tab forgets those ahead, as a browser does. Going back or forward has moved the place already. */
function rememberShown(left: string, id: string) {
  if (!shown.length) shown = [left];
  if (shown[place] === id) return;
  shown = [...shown.slice(0, place + 1), id];
  place = shown.length - 1;
}

/** Shows the tab that was on show before this one, or with 1 the one gone back from. Tabs deleted since are passed over. */
export async function stepShown(by: -1 | 1) {
  const from = shown[place];
  let to = place + by;
  while (to in shown && (shown[to] === from || !tabById(shown[to]))) to += by;
  if (!(to in shown)) return false;
  place = to;
  const ok = await activateTab(shown[to], true);
  // A sketch that can't be finished keeps its tab open.
  if (!ok && place === to) place = Math.max(0, shown.lastIndexOf(activeTabId()));
  return ok;
}

async function switchTo(id: string, opened?: string, stepping = false) {
  const t = tabById(id);
  if (!t || t.kind === 'folder') return false;
  if (id === activeTabId() && opened === undefined && id !== unopened) {
    setOpenFolder(t.parent);
    return true;
  }
  // Leaving keeps a sketch, and a dialog something was typed or picked in.
  if (session()) {
    await finishSketch();
    if (session()) return false;
  }
  await leaveDialog();
  if (mode() === 'pick-plane') setMode('part');
  await serial(async () => {});
  for (const tell of leaving) tell(activeTabId());
  hooksFor(activeTab()?.kind)?.leave();
  flushAutosave();
  const left = activeTabId();
  if (tabById(left)?.kind === 'part-studio') lastStudio = left;
  const cam = view.renderer?.camera;
  // One that couldn't be opened is tried again from where it's kept, and not from the empty one in its place.
  if (standsIn() && tabById(left)?.kind === 'part-studio') memory.delete(left);
  // One that was left as it was opened was never here, so what's remembered of it stays.
  else if (left === unopened && tabById(left)?.kind === 'part-studio') { /* Nothing to remember. */ }
  else if (tabById(left)) memory.set(left, { doc: rememberDoc(), camera: left === unopened ? memory.get(left)?.camera : cam && { target: [...cam.target], rot: [...cam.rot] as Quat, halfH: cam.halfH } });
  setActiveTabId(id);
  if (!stepping) rememberShown(left, id);
  setOpenFolder(t.parent);
  setAutosaveKey(t.kind === 'part-studio' ? docKey(id) : null);
  setPlacesScope(id);
  save();
  clearSelection();
  showAllParts();
  // Each Part Studio works in an engine of its own while it's one of the last few open. Others share one.
  const key = engineKeyOf(t);
  const place = () => {
    if (!cam || t.kind === 'drawing') return;
    const saved = memory.get(id)?.camera;
    const m = mesh();
    if (saved && opened === undefined) cam.animateTo(saved, 0);
    else if (m && m.indices.length) (t.kind === 'assembly' ? cam.fitShape([m.positions], 0) : cam.fitBox(m.min, m.max, 0));
    else cam.animateTo({ target: [0, 0, 0], rot: cam.viewRot('iso'), halfH: 70 }, 0);
    view.renderer?.invalidate();
  };
  // Once it's placed for the shape of last time, the view is the person's to move while the rest comes.
  let placed = false;
  const seen = () => { place(); placed = true; };
  if (opened !== undefined) {
    // Kept from the start, in case the page goes away before it's open.
    storage.set(docKey(id), opened);
    await showDoc({ text: opened, rollback: null, undo: [], redo: [] }, key, { seen });
  } else if (!(await openKept(t, key, seen))) {
    unopened = id;
    return false;
  }
  await enterTab(t);
  if (!placed) place();
  return true;
}

/** Opens a tab's document from where it's kept, or has an empty one stand in for it if that can't be. False if it was left before that. */
async function openKept(t: Tab, key: string, seen?: () => void): Promise<boolean> {
  const mem = docOf(t.id);
  try {
    await showDoc(mem, key, { seen, leavable: true });
  } catch (e) {
    if (e instanceof Left) return false;
    await showDoc({ text: null, rollback: null, undo: [], redo: [] }, key, { instead: mem.text });
    if (mem.text) toast(`${t.name} couldn't be opened. ${whyNot(e)} ${NOT_OPENED}`, 'error', { label: 'Try again', run: () => openAgain(t.id) }, true);
  }
  return true;
}
/** Tries once more to open the tab that's open, unless something else has been made in it since. */
const openAgain = (id: string) => inTurn(async () => {
  const t = tabById(id);
  if (!t || id !== activeTabId()) return;
  if (!standsIn()) return void toast(`Something has been made in ${t.name} since. Versions has it as it was.`, 'info');
  if (!(await openKept(t, engineKeyOf(t)))) unopened = t.id;
});

/** The tab asked for last, while it's on its way. */
let asked: { id: string; done: Promise<boolean> } | null = null;
/** The same for the page, from when it's asked for until it's there. */
export const [going, setGoing] = createSignal<string | null>(null);
/** A Part Studio that was left before the kernel had it, or an assembly before its parts were read, so it was never open. */
let unopened = '';
/** Ends the wait for a drawing's first sheet. It's drawn on by itself, and dropped if another tab is open by then. */
let leaveSheet = () => {};
/** Whatever tab is on its way to being open isn't waited for any more. What it needs is built on in the background. */
function giveWay() {
  assemblyHooks.giveUp();
  leaveOpening();
  leaveSheet();
}
async function enterTab(t: Tab) {
  unopened = '';
  if (t.kind === 'drawing') {
    const left = new Promise<void>((done) => { leaveSheet = done; }), drawn = drawingHooks.enter(t.id);
    drawn.catch(() => {});
    await Promise.race([drawn, left]);
    leaveSheet = () => {};
  }
  // With another tab asked for already, there's no point in reading its parts.
  else if (t.kind === 'assembly' && ((asked && asked.id !== t.id) || !(await assemblyHooks.enter(t.id)))) unopened = t.id;
}

/** Another program changed a Part Studio that isn't open. It's there as it is now when it's next opened. */
export function setTabText(id: string, text: string) {
  storage.set(docKey(id), text);
  const m = memory.get(id);
  if (m) m.doc = { text, rollback: null, undo: [], redo: [] };
}

let queue: Promise<unknown> = Promise.resolve();
/** Tab changes happen one at a time, however fast the clicks come. */
function inTurn<T>(fn: () => Promise<T>): Promise<T> {
  const run = queue.then(fn, fn);
  queue = run.catch(() => {});
  return run;
}
/** Waits until no change of tabs is under way, the first one as the app starts among them. */
export async function tabsSettled() {
  for (let was; was !== queue;) { was = queue; await was; }
}

export function activateTab(id: string, stepping = false): Promise<boolean> {
  // The variables over the whole view give way to any tab that's gone to, the one under them too.
  closeStudio();
  if (asked?.id === id) return asked.done;
  const elsewhere = asked ? asked.id !== id : activeTabId() !== id, to = tabById(id);
  const mine: NonNullable<typeof asked> = { id, done: inTurn(async () => {
    try {
      // Another was asked for before this one's turn came, so it isn't opened on the way there.
      if (asked !== mine) return false;
      const ok = await switchTo(id, undefined, stepping), here = activeTab();
      // It couldn't go there, and what it was to leave was given up for it.
      if (here && here.id === unopened && here.id !== id && asked === mine) {
        asked = null;
        if (here.kind !== 'part-studio' || (await openKept(here, engineKeyOf(here)))) await enterTab(here);
      }
      return ok;
    } finally {
      if (asked === mine) {
        asked = null;
        setGoing(null);
      }
    }
  }) };
  asked = mine;
  setGoing(id);
  if (elsewhere && to && to.kind !== 'folder') giveWay();
  return mine.done;
}

/** Makes a tab, in the folder on show if none is given. A folder waits for its name, and anything else opens. */
export function createTab(kind: TabKind, folder = openFolder()) {
  if (kind !== 'folder') giveWay();
  return inTurn(async () => {
    const t = addTab(kind, undefined, activeTab(), folder);
    if (kind === 'folder') setRenamingTab(t.id);
    else await switchTo(t.id);
  });
}

/** A new Drawing of a Part Studio, or of one of its parts, opened beside the tab it's made from. */
export function createDrawing(source: { tab: string; body?: string | null }, name?: string) {
  giveWay();
  return inTurn(async () => {
    const t = addTab('drawing', name);
    drawingHooks.create(t.id, source);
    await switchTo(t.id);
  });
}

/** One that was left before it was open shows nothing either, and isn't empty. */
const activeIsEmpty = () => !opens() && activeTab()?.kind === 'part-studio' && doc.features.length === 0;

/** Somewhere to build something new: this Part Studio if it's still empty, or a new one. */
export function openBlankStudio(name: string) {
  return inTurn(async () => {
    if (activeIsEmpty()) renameTab(activeTabId(), name);
    else await switchTo(addTab('part-studio', name).id);
  });
}

/** Opens a saved document as a Part Studio of its own. If it can't be read, nothing changes and the reason is thrown. */
export function openInTab(given: string, name: string) {
  return inTurn(async () => {
    const { text, differ } = adopted(given);
    const say = () => {
      if (differ.length) toast(`${name} was saved with ${differ.map((n) => `another value of ${n} than the shared one, ${sharedByName(n)?.now}`).join(', and ')}. It keeps its own.`, 'info');
    };
    if (activeIsEmpty()) {
      await showDoc({ text, rollback: null, undo: [], redo: [] }, activeTabId());
      renameTab(activeTabId(), name);
      return say();
    }
    const from = activeTabId();
    const t = addTab('part-studio', name);
    try {
      await switchTo(t.id, text);
      say();
    } catch (e) {
      setTabs(tabs().filter((x) => x.id !== t.id));
      storage.remove(docKey(t.id));
      memory.delete(t.id);
      await switchTo(from);
      throw e;
    }
  });
}

export function renameTab(id: string, name: string) {
  const trimmed = name.trim();
  if (!trimmed) return;
  setTabs(tabs().map((t) => (t.id === id ? { ...t, name: trimmed } : t)));
  save();
}

export function duplicateTab(id: string) {
  return inTurn(async () => {
    const t = tabById(id);
    if (!t || t.kind === 'folder') return;
    const text = tabDocumentText(id);
    const copy = addTab(t.kind, `Copy of ${t.name}`, t);
    copyPlaces(id, copy.id);
    hooksFor(t.kind)?.copy(id, copy.id);
    await switchTo(copy.id, t.kind === 'part-studio' && text ? text : undefined);
  });
}

/** Copies several, each beside its own, and stays where it is. */
export function duplicateTabs(ids: string[]) {
  return inTurn(async () => {
    for (const id of ids) {
      const t = tabById(id);
      if (!t || t.kind === 'folder') continue;
      const text = tabDocumentText(id), copy: Tab = { ...t, id: `t${nextId++}`, name: `Copy of ${t.name}` };
      if (t.kind === 'part-studio' && text) storage.set(docKey(copy.id), text);
      copyPlaces(id, copy.id);
      hooksFor(t.kind)?.copy(id, copy.id);
      setTabs(tabs().flatMap((x) => (x.id === id ? [x, copy] : [x])));
    }
    save();
  });
}

/** Tabs deleted since the page opened, the last one last, each with what puts it back. */
const deleted: { tab: Tab; back: (open: boolean) => Promise<void> }[] = [];
export const lastDeleted = () => deleted[deleted.length - 1]?.tab;

/** Puts a deleted tab back where it was, with all in it, and opens it unless told not to. The last one deleted, if it isn't said. */
export async function restoreTab(id = lastDeleted()?.id, open = true) {
  const at = deleted.findIndex((d) => d.tab.id === id);
  if (at >= 0) await deleted.splice(at, 1)[0].back(open);
}

/** Deletes a tab, with a moment to change your mind unless it's `forGood`. A document always keeps at least one. */
export const deleteTab = (id: string, forGood = false) => deleteTabs([id], forGood);
/** Deletes several at once, which come back at once too. */
export function deleteTabs(ids: string[], forGood = false) {
  return inTurn(async () => {
    const gone = tabs().filter((x) => x.kind !== 'folder' && ids.includes(x.id));
    if (!gone.length) return;
    const others = tabs().filter((x) => x.kind !== 'folder' && !ids.includes(x.id));
    if (!others.length) return toast('A document needs at least one tab.');
    const open = gone.find((x) => x.id === activeTabId());
    if (open) {
      const beside = childrenOf(open.parent).filter((x) => x.kind !== 'folder'), at = beside.indexOf(open), stays = (x: Tab) => !ids.includes(x.id);
      const next = beside.slice(at).find(stays) ?? beside.slice(0, at).reverse().find(stays) ?? others[0];
      if (!(await switchTo(next.id))) return;
    }
    for (const t of gone) remove(t, forGood);
    if (forGood) return;
    // The last one deleted goes back first, so that each finds its place.
    const back = async () => { for (const t of [...gone].reverse()) await restoreTab(t.id, false); if (open ?? gone.length === 1) await activateTab((open ?? gone[0]).id); };
    toast(`Deleted ${gone.length === 1 ? gone[0].name : `${gone.length} tabs`}.`, 'info', { label: 'Undo', run: back });
  });
}
function remove(t: Tab, forGood: boolean) {
  const id = t.id, at = tabs().indexOf(t);
  const kept = memory.get(id) ?? { doc: docOf(id) };
  const places = readPlaces(id);
  const hooked = hooksFor(t.kind)?.take(id) ?? null;
  memory.delete(id);
  dropEngine(id);
  if (kept.doc.text) void forgetSteps(kept.doc.text, tabs().filter((x) => x.kind === 'part-studio' && x.id !== id).flatMap((x) => tabDocumentText(x.id) ?? []), forGood);
  storage.remove(docKey(id));
  dropPlaces(id);
  setTabs(tabs().filter((x) => x.id !== id));
  save();
  if (forGood) return;
  deleted.push({
    tab: t,
    back: (open) => inTurn(async () => {
      const list = tabs().slice();
      list.splice(Math.min(at, list.length), 0, { ...t, parent: tabById(t.parent) ? t.parent : null });
      setTabs(list);
      // Shared variables may have changed while it was gone.
      if (kept.doc.text) kept.doc.text = upToDate(kept.doc.text);
      memory.set(id, kept);
      if (t.kind === 'part-studio' && kept.doc.text) storage.set(docKey(id), kept.doc.text);
      restorePlaces(id, places);
      hooksFor(t.kind)?.put(id, hooked);
      if (open) await switchTo(id);
    }),
  });
}

/** Moves a tab beside another, or into a folder. A folder can't go inside itself. */
export function moveTab(id: string, targetId: string, where: 'before' | 'after' | 'into') {
  const moving = tabById(id), target = tabById(targetId);
  if (!moving || !target || id === targetId) return;
  if (where === 'into' && target.kind !== 'folder') return;
  if (moving.kind === 'folder' && (targetId === id || isInside(targetId, id))) return;
  const list = tabs().filter((t) => t.id !== id);
  const moved = { ...moving, parent: where === 'into' ? targetId : target.parent };
  list.splice(where === 'into' ? list.length : list.indexOf(target) + (where === 'after' ? 1 : 0), 0, moved);
  setTabs(list);
  save();
}

/** Moves a tab to a level of the folder tree: into a folder, or to the top with null. */
export function moveToFolder(id: string, folder: string | null) {
  const moving = tabById(id);
  if (!moving || moving.parent === folder || id === folder) return;
  if (moving.kind === 'folder' && folder && isInside(folder, id)) return;
  setTabs([...tabs().filter((t) => t.id !== id), { ...moving, parent: folder }]);
  save();
}

/** Puts a folder's contents where the folder was, and removes the folder. */
export function unpackFolder(id: string) {
  const folder = tabById(id);
  if (!folder || folder.kind !== 'folder') return;
  const list: Tab[] = [];
  const contents = tabs().filter((t) => t.parent === id).map((t) => ({ ...t, parent: folder.parent }));
  for (const t of tabs()) {
    if (t.id === id) list.push(...contents);
    else if (t.parent !== id) list.push(t);
  }
  setTabs(list);
  if (openFolder() === id) setOpenFolder(folder.parent);
  save();
}

/** A new document has a Part Studio and an Assembly, as in Onshape. Anything autosaved before tabs existed is the first. */
function restoreTabs() {
  try {
    const saved = JSON.parse(storage.get(TABS_KEY) ?? 'null');
    if (Array.isArray(saved?.tabs) && saved.tabs.some((t: Tab) => t.kind !== 'folder')) {
      nextId = saved.next ?? saved.tabs.length + 1;
      setTabs(saved.tabs);
      const active = saved.tabs.find((t: Tab) => t.id === saved.active && t.kind !== 'folder') ?? saved.tabs.find((t: Tab) => t.kind !== 'folder');
      setActiveTabId(active.id);
      setOpenFolder(active.parent);
      return;
    }
  } catch {
    /* It can't be read, so it's as if there were none. */
  }
  const studio: Tab = { id: 't1', kind: 'part-studio', name: 'Part Studio 1', parent: null };
  nextId = 3;
  setTabs([studio, { id: 't2', kind: 'assembly', name: 'Assembly 1', parent: null }]);
  setActiveTabId(studio.id);
  const old = storage.get(LEGACY_DOC_KEY);
  if (old) {
    storage.set(docKey(studio.id), old);
    storage.remove(LEGACY_DOC_KEY);
  }
  keepPlacesOf(studio.id);
  save();
}

/** It takes its turn like any change of tabs: leaving an assembly that's still being read would keep it as empty. */
export const bootTabs = () => inTurn(async () => {
  restoreTabs();
  // Each Part Studio agrees with the shared variables already, unless the page went away in the middle of a change.
  for (const s of tabs().filter((x) => x.kind === 'part-studio')) {
    const text = storage.get(docKey(s.id));
    try {
      const now = text && upToDate(text);
      if (now && now !== text) storage.set(docKey(s.id), now);
    } catch {
      // It can't be read, which opening it says.
    }
  }
  const t = activeTab()!;
  useEngine(engineKeyOf(t), null);
  setAutosaveKey(t.kind === 'part-studio' ? docKey(t.id) : null);
  setPlacesScope(t.id);
  try {
    await boot(() => openAgain(t.id));
  } catch (e) {
    if (!(e instanceof Left)) throw e;
    unopened = t.id;
    return;
  }
  await enterTab(t);
});
