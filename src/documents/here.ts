// The open document's tabs as pictures. A tab's is taken from what's on show once it has been quiet for a while, or when
// the tab is left, so it costs no building. The rest are put together from parts and shapes that are kept already, and
// only what's left is built, in a frame of its own (frame.ts), one tab after the other and while nothing else goes on.
import { enginesAtMost } from '../engine/cores';
import { batch, createEffect, on, onCleanup } from 'solid-js';
import { createStore } from 'solid-js/store';
import { knownStudio, loadStudio, readAlready } from '../assembly/parts';
import { find, keep } from '../assembly/kept';
import { drawingBusy, drawingData, drawingError, rendered } from '../drawing/store';
import { blobsFor } from '../engine/blobs';
import { engine, engineTab, heavyText } from '../engine/client';
import { activeDef } from '../features/dialog';
import { session } from '../sketch/controller';
import { busy, doc, documentText, edition, engineUpToDate, lastTime, mesh, opens, partLooks, standsIn, storage, waiting, type PartLook } from '../store/doc';
import { findLast } from '../store/last';
import { activeTab, activeTabId, leaving, tabById, tabDocumentText, tabs, type Tab } from '../store/tabs';
import { documentsOpen } from '../store/ui';
import { replaced, snapshot, TAB_PICTURES } from '../store/versions';
import { view } from '../viewport/instance';
import { contentKey, empty, madeFrom, type Source } from './content';
import { Apart, Ended, TookTooLong, type Shown } from './frame';
import { findPictures, keepPicture, pictureOf, type TabPicture } from './pictures';
import { assemblyShown, shapeShown, studioShown, studiosIn } from './shown';

/** `old` is a picture from before a change, shown until there's a new one. */
export interface TabCard { key?: string; picture?: TabPicture; old?: boolean; why?: string; busy?: boolean }
export const [tabCards, setTabCards] = createStore<Record<string, TabCard>>({});

/** All of a card at once. The picture in it is the kept one itself, so it's only ever put in another's place, and never changed. */
const setCard = (id: string, card: TabCard) => setTabCards(id, { key: undefined, picture: undefined, old: false, why: undefined, busy: false, ...card });

/** Nothing has happened for so long before the open tab's picture is taken, and before pictures are built with the window closed, in ms. */
const QUIET = 1500, IDLE = 10_000;
/** How long a tab may take to build for its picture, in ms. */
export const tabPatience = { picture: 45_000 };

const here = (): Source => ({ tabs: tabs(), read: (key) => { const [, id] = /^schmishape\.document\.(.+)$/.exec(key) ?? []; return id ? tabDocumentText(id) : storage.get(key); } });
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const idle = () => new Promise<void>((r) => { if ('requestIdleCallback' in window) requestIdleCallback(() => r(), { timeout: 2000 }); else setTimeout(r, 50); });

// ----- What each tab showed last, by the content it was of -----

const last = (): Record<string, string> => { try { return JSON.parse(storage.get(TAB_PICTURES) ?? '{}') ?? {}; } catch { return {}; } };
function remember(tab: string, key: string) {
  const all = last();
  if (all[tab] === key || replaced) return;
  const there = new Set(tabs().map((t) => t.id));
  // It's only a shortcut, so nothing is said if there's no room for it.
  try { localStorage.setItem(TAB_PICTURES, JSON.stringify(Object.fromEntries([...Object.entries(all).filter(([id]) => there.has(id)), [tab, key]]))); } catch { /* Then the next change of it leaves the card empty for a moment. */ }
}

// ----- What a preview shows, kept as a whole -----

/** All of them together take no more than this. */
const SHOWN_ROOM = 60e6, SHOWN = 'preview:';
const bytes = (s: Shown) => (s.kind === 'sheet' ? 2 * s.svg.length : [s.mesh.positions, s.mesh.normals, s.mesh.faceIds, s.mesh.indices, s.mesh.segments, s.mesh.segmentIds].reduce((n, a) => n + a.byteLength, 0) + 100 * s.colors.length) + 1000;
export const keepShown = (key: string | null, s: Shown) => (key ? keep(SHOWN, key, s, bytes(s), { room: SHOWN_ROOM }) : Promise.resolve());
export const findShown = async (key: string | null) => (key ? (await find<Shown>(SHOWN, key))?.kept ?? null : null);

// ----- Taking one -----

/** The model as it is, with nothing under way, so what's on show is what the tab's text says. */
const settled = () => !opens() && !lastTime() && !busy() && !waiting() && !session() && !activeDef() && !standsIn();

/** What a tab shows, if that's known without asking the kernel: from the view, or from parts that have been read. */
function known(id: string): Shown | null {
  const t = tabById(id), active = id === activeTabId();
  if (t?.kind === 'part-studio') {
    const s = knownStudio(id);
    if (s && !s.error && s.text === tabDocumentText(id)) return studioShown(id, s);
    return active && settled() && doc.rollback === null ? shapeShown(mesh(), JSON.parse(JSON.stringify(partLooks())), doc.solid && JSON.parse(JSON.stringify(doc.solid)), !!doc.failed) : null;
  }
  if (t?.kind === 'assembly') return studiosIn(id).every((x) => { const s = knownStudio(x); return s && !s.error && s.text === tabDocumentText(x); }) ? assemblyShown(id) : null;
  if (t?.kind === 'drawing' && active) {
    const r = rendered();
    if (r && !drawingBusy() && !drawingError() && JSON.stringify(drawingData()) === storage.get(`schmishape.drawing.${id}`)) return { kind: 'sheet', svg: r.svg, width: r.width, height: r.height, scale: r.scale };
  }
  return null;
}

/** Those kept or found meanwhile, by content. */
const held = new Map<string, TabPicture>();
async function pictureFor(key: string) {
  const p = held.get(key) ?? (await findPictures([key])).get(key);
  if (p) hold(p);
  return p;
}
function hold(p: TabPicture) {
  held.delete(p.key);
  held.set(p.key, p);
  if (held.size > 300) held.delete(held.keys().next().value!);
}

/** Puts a picture on the tab's card, if the tab still shows that. */
async function put(id: string, p: TabPicture) {
  hold(p);
  if (!p.why) remember(id, p.key);
  if (tabById(id) && p.key === (await contentKey(here(), id))) setCard(id, { key: p.key, picture: p, why: p.why });
}

const imageless = (p: TabPicture) => !!p.why && p.why !== NOTHING;
const NOTHING = 'There’s nothing in it to show.';
/** Draws what a tab shows and keeps it. Its keys are of the texts it was made from. */
async function settle(id: string, key: string | null, full: string | null, s: Shown) {
  if (!key) return;
  const drawn = await pictureOf(s, view.renderer), p: TabPicture = { key, ...(drawn ?? { why: NOTHING }) };
  await put(id, p);
  await keepPicture(p);
  await keepShown(full, s);
}
/** Takes a tab's picture if that needs no building, unless there's one already and what it shows isn't wanted as a whole. */
async function take(id: string, whole = false): Promise<boolean> {
  const had = await contentKey(here(), id);
  if (!had) return false;
  const there = await pictureFor(had);
  // It may only have been too much to build.
  if (!whole && there && !imageless(there)) { await put(id, there); return true; }
  // From here to `known` nothing is waited for, so they're of the same content.
  const from = here();
  if (!tabById(id) || empty(from, tabById(id)!)) return false;
  const key = contentKey(from, id), full = contentKey(from, id, true), s = known(id);
  if (!s) return false;
  await settle(id, await key, await full, s);
  return true;
}

/** Makes a tab's picture from parts that were read already, so that it's there when the tabs are looked at. */
export const pictureOfTab = (id: string) => take(id).catch(() => false);

let timer = 0, lastInput = 0;
function arm(ms = QUIET) {
  clearTimeout(timer);
  timer = window.setTimeout(() => void quiet().catch(() => {}), ms);
}
async function quiet() {
  const since = performance.now() - lastInput;
  if (since < QUIET - 50) return arm(QUIET - since);
  if (activeTab() && !busy() && !opens()) { await idle(); await take(activeTabId()); }
  later();
}
/** As a tab is left, what it shows is still at hand. It's drawn a little later, when the next one is there. */
function left(id: string) {
  const t = tabById(id);
  if (!t || !view.renderer || empty(here(), t)) return;
  const from = here(), key = contentKey(from, id), full = contentKey(from, id, true);
  // An assembly's parts stay read, so that one can be put together after it.
  const s = t.kind === 'assembly' ? null : known(id);
  void (async () => {
    await wait(500);
    await idle();
    const k = await key, there = k && (await pictureFor(k));
    if (there && !imageless(there)) await put(id, there);
    else if (s) await settle(id, k, await full, s);
    else await take(id);
  })().catch(() => {});
}

// ----- The cards -----

let looks = 0;
/** Finds each tab's picture by what's in it now. One of another content than it has now stays as an old one, and is made new if this is the time for it. */
export async function look() {
  const mine = ++looks, from = here(), list = from.tabs.filter((t) => t.kind !== 'folder'), was = last();
  const keys = new Map(await Promise.all(list.map(async (t) => [t.id, empty(from, t) ? null : await contentKey(from, t.id)] as const)));
  const found = await findPictures([...keys.values(), ...list.map((t) => was[t.id])].filter((k): k is string => !!k && !held.has(k)));
  for (const p of found.values()) hold(p);
  if (mine !== looks) return;
  batch(() => {
    for (const t of list) {
      const key = keys.get(t.id), p = key ? held.get(key) : undefined, old = held.get(was[t.id]), before = tabCards[t.id];
      if (p && !p.why) remember(t.id, p.key);
      if (!key) setCard(t.id, { why: empty(from, t) ? 'Nothing in it yet' : undefined });
      else if (p) setCard(t.id, { key, picture: p, why: p.why });
      else if (before?.key !== key || !before.why) setCard(t.id, { key, picture: old, old: !!old, busy: before?.key === key && before.busy });
    }
  });
  if (may()) work();
}

// ----- Building what's left -----

/** A frame to build in, and the Part Studios it has built, which it needn't build again for what's made from them. */
interface Slot { apart: { of: string; frame: Apart } | null; built: Set<string>; running: boolean }
const slots: Slot[] = [];
let begun = false;
/** The tabs being built now. */
const taken = new Set<string>();
const endSlot = (s: Slot) => { s.apart?.frame.end(); s.apart = null; s.built.clear(); };
const endApart = () => [...slots, looked].forEach(endSlot);
/** The one that builds a tab to look at from all sides, beside those that make pictures. */
const looked: Slot = { apart: null, built: new Set(), running: false };
const shownHere = () => documentsOpen() === 'tabs';
/** With the window closed the rest is made while the computer isn't used, and stops with the first press of a key. */
const resting = () => !documentsOpen() && performance.now() - lastInput > IDLE && settled() && !document.hidden;
const may = () => shownHere() || resting();
/** Those tried without the window, which aren't tried again without it: it may have been stopped each time. */
const tried = new Set<string>();

/** Reads the parts a tab is made of from where they're kept, or from an engine that has them built. */
async function gather(id: string) {
  for (const x of madeFrom(here(), id).filter((m) => m.tab.kind === 'part-studio').map((m) => m.tab.id)) {
    const text = tabDocumentText(x);
    if (!text || (await readAlready(x, text)) || heavyText(text)) continue;
    const own = engineTab() === x && !engine.busy && settled() && doc.rollback === null && documentText() === text;
    if (own || (await engineUpToDate(x, text))) await loadStudio(x, text);
  }
}
/** The shape a Part Studio had when it was last open, if that was kept. */
async function lastShape(id: string): Promise<boolean> {
  const from = here(), text = tabDocumentText(id), key = contentKey(from, id), full = contentKey(from, id, true);
  const s = text ? await findLast(text, null) : null;
  if (!s) return false;
  let looksOf: Record<string, PartLook> = {};
  try { looksOf = JSON.parse(text!).app?.parts ?? {}; } catch { /* Then it has no colors. */ }
  await settle(id, await key, await full, shapeShown(s.mesh, looksOf, s.solid, !!s.failed));
  return true;
}

/** Gives whether it came to an end, and wasn't stopped before. With `whole` it's built though it has a picture, which stays if that fails. */
async function build(t: Tab, slot: Slot, whole = false): Promise<boolean> {
  const from = here(), key = await contentKey(from, t.id);
  if (!key) return true;
  const card = (more: Partial<TabCard>) => { if (!whole && tabCards[t.id]?.key === key) setTabCards(t.id, more); };
  card({ busy: true });
  try {
    if (await take(t.id, whole)) return true;
    if (t.kind !== 'drawing') {
      await gather(t.id);
      if ((await take(t.id, whole)) || (t.kind === 'part-studio' && (await lastShape(t.id)))) return true;
    }
    if (!may()) return false;
    if (madeFrom(here(), t.id).some((m) => heavyText(m.text))) { card({ why: 'Its large import takes minutes to build. It gets a picture once you’ve opened it.' }); return true; }
    const entries = snapshot(), of = JSON.stringify(Object.entries(entries).filter(([k]) => !k.includes('dimension-places')).sort()), now: Source = { tabs: tabs(), read: (k) => entries[k] ?? null };
    const mine = contentKey(now, t.id), full = contentKey(now, t.id, true);
    if (!slot.apart || slot.apart.frame.gone || slot.apart.of !== of) {
      endSlot(slot);
      const blobs: Record<string, string> = {};
      for (const x of Object.values(entries)) if (!heavyText(x)) Object.assign(blobs, (await blobsFor(x)) ?? {});
      if (!may()) return false;
      slot.apart = { of, frame: new Apart(entries, blobs) };
    }
    const s = await slot.apart.frame.show(t.id, tabPatience.picture);
    for (const m of madeFrom(now, t.id)) if (m.tab.kind === 'part-studio') slot.built.add(m.tab.id);
    await settle(t.id, await mine, await full, s);
    return true;
  } catch (e) {
    if (e instanceof Ended) return false;
    const why = e instanceof TookTooLong ? 'It takes too long to build for a picture. It gets one once you’ve opened it.' : (e as Error).message;
    card({ why });
    if (e instanceof TookTooLong && !whole) await keepPicture({ key, why });
    return true;
  } finally {
    card({ busy: false });
  }
}

let turn: Promise<unknown> = Promise.resolve();
/**
 * What a tab shows, to look at from all sides: from what's on hand, as it was kept, or built. Null if it's empty, can't
 * be built, or isn't `wanted` any more by the time it would be its turn.
 */
export async function shownOf(id: string, wanted: () => boolean): Promise<Shown | null> {
  const t = tabById(id), kept = async () => known(id) ?? findShown(await contentKey(here(), id, true));
  if (!t || t.kind === 'folder' || empty(here(), t)) return null;
  const now = await kept();
  if (now) return now;
  const mine = turn.then(async () => {
    // Going along the tabs with the arrow keys builds none of them on the way.
    await wait(250);
    while (taken.has(id) && wanted()) await wait(100);
    if (!wanted() || !tabById(id)) return null;
    const there = await kept();
    if (!there) await build(t, looked, true);
    return there ?? kept();
  });
  turn = mine.catch(() => {});
  return mine;
}

/** Those still without a picture, as they are in the window, those in folders last. */
const leftOver = () => tabs().filter((t) => t.kind !== 'folder' && !taken.has(t.id)).sort((a, b) => Number(!!a.parent) - Number(!!b.parent)).filter((t) => { const c = tabCards[t.id]; return c?.key && !c.why && (!c.picture || c.old) && (shownHere() || !tried.has(c.key)); });
const hasBuilt = (s: Slot, of: string[]) => (s.apart && !s.apart.frame.gone ? of.filter((x) => s.built.has(x)).length : 0);
/**
 * What a frame is to build next: Part Studios first, each in any of them, and then what's made from those, in the frame
 * that has built the most of it. `wait` while that's still being built, and null if there's nothing for this one.
 */
function nextFor(slot: Slot): Tab | 'wait' | null {
  const todo = leftOver(), studio = todo.find((t) => t.kind === 'part-studio');
  if (studio || !todo.length) return studio ?? null;
  let waits = false;
  for (const t of todo) {
    const of = madeFrom(here(), t.id).map((m) => m.tab.id).filter((x) => x !== t.id);
    if (of.some((x) => taken.has(x))) waits = true;
    else if (slots.every((s) => s === slot || !s.running || hasBuilt(s, of) <= hasBuilt(slot, of))) return t;
  }
  return waits ? 'wait' : null;
}
/** As many at once as there may be engines while they're waited for, and one while they aren't. */
const most = () => (shownHere() ? enginesAtMost() : 1);
function work() {
  while (slots.length < most()) slots.push({ apart: null, built: new Set(), running: false });
  slots.forEach((s, i) => { if (!s.running && i < most() && leftOver().length) void lane(s, i); });
}
async function lane(slot: Slot, i: number) {
  slot.running = true;
  try {
    while (may() && i < most()) {
      const next = nextFor(slot);
      if (!next) break;
      if (next === 'wait') { await wait(100); continue; }
      const { key } = tabCards[next.id];
      tried.add(key!);
      taken.add(next.id);
      try {
        const ended = await build(next, slot);
        // Whatever it was, it would only be the same again.
        const c = tabCards[next.id];
        if (ended && shownHere() && c?.key === key && !c?.why && (!c?.picture || c.old)) setTabCards(next.id, { why: 'It couldn’t be drawn.' });
      } finally {
        taken.delete(next.id);
      }
      await wait(30);
      await idle();
    }
  } finally {
    slot.running = false;
    // Its engine’s memory is worth more than what it has built by now.
    endSlot(slot);
  }
}
/** Goes on with what's left once nobody has touched anything for a while, if the window has ever been open. */
let resume = 0;
function later() {
  clearTimeout(resume);
  if (begun && !documentsOpen()) resume = window.setTimeout(() => { if (resting()) void look(); else if (performance.now() - lastInput < IDLE) later(); }, IDLE + 100);
}

/** Keeps the tabs' pictures up to date from now on. */
export function watchTabs() {
  createEffect(on([edition, mesh, rendered, activeTabId, opens, busy, session], () => arm()));
  leaving.push(left);
  const input = () => {
    lastInput = performance.now();
    if (shownHere() || !slots.some((s) => s.apart)) return;
    endApart();
    later();
  };
  const kinds = ['pointerdown', 'wheel', 'keydown'] as const;
  for (const k of kinds) window.addEventListener(k, input, { capture: true, passive: true });
  createEffect(on(documentsOpen, (now) => {
    if (now === 'tabs') { begun = true; void look(); return; }
    endApart();
    later();
  }, { defer: true }));
  // A change while it's open, such as by Claude, or a new tab.
  createEffect(on([edition, activeTabId], () => { if (shownHere()) void look(); }, { defer: true }));
  onCleanup(() => { clearTimeout(timer); clearTimeout(resume); for (const k of kinds) window.removeEventListener(k, input, { capture: true }); });
}
