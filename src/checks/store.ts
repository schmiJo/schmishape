/**
 * What the document promises, and whether it holds. A result is kept with a print of everything it was worked out from,
 * and counts only while that's the same, so nothing old is ever shown as holding. What's quick, a Part Studio's own, is
 * checked at once after a change. Walls, gaps, collisions and travels wait until it's quiet, and stop when something changes.
 */
import { createEffect, createMemo, createRoot, createSignal, on, untrack } from 'solid-js';
import { assemblyOf, assemblyText } from '../assembly/source';
import { parseAssembly } from '../assembly/model';
import { simulating } from '../assembly/motion';
import { knownStudio, loadStudio, stillStudio } from '../assembly/parts';
import { asm, assemblyRead, changeChecks, extraDraft, keepPoses, mateDraft, posesNow, reading, selectInstances, unreadable } from '../assembly/store';
import { travelling } from '../assembly/travel';
import { BrokenOff, Engine, engine, EngineCrash, engineTab, heavyText, heldEngine, type AssemblyResult } from '../engine/client';
import { wholeText } from '../engine/blobs';
import { activeDef } from '../features/dialog';
import { session } from '../sketch/controller';
import { booted, busy, doc, documentText, edgeList, edition, faceList, keepChecks, mesh, serial, storage, waiting } from '../store/doc';
import { importRunning } from '../store/imports';
import { activateTab, activeTab, activeTabId, tabById, tabDocumentText, tabs, type Tab } from '../store/tabs';
import { clearSelection, setSelectedPart, setSelection } from '../store/ui';
import { shared } from '../store/variables';
import { findOut, findThings, limitsFor, NotNow, Stopped, Unsure, type Stand, type World } from './kinds';
import { checksIn, KINDS_IN, type CheckData, type Verdict } from './model';

const textOf = (t: Tab) => (t.kind === 'assembly' ? assemblyText(t.id) : t.kind === 'part-studio' ? tabDocumentText(t.id) : null) ?? '';

/** What a tab's checks go by, but for the shared variables: its own text without the checks, in short, and those of its parts. */
interface Read { text: string; checks: CheckData[]; state: string; uses: string[] }
const read = new Map<string, Read>();
/** A number a hair off, as the solver leaves them, is the same place. */
const even = (_: string, v: unknown) => (typeof v === 'number' ? Math.round(v * 1e6) / 1e6 + 0 : v);
const stateOfAssembly = (d: object) => { const { checks: _, explodes: __, next: ___, ...rest } = d as any; return JSON.stringify(rest, even); };
function readTab(t: Tab): Read {
  const text = textOf(t), was = read.get(t.id);
  if (was && was.text === text) return was;
  let now: Read = { text, checks: [], state: '', uses: [] };
  if (text.includes('"checks"')) {
    const data = t.kind === 'assembly' ? parseAssembly(text) : JSON.parse(text), checks = checksIn(data).filter((c) => KINDS_IN[t.kind as 'assembly'].includes(c.kind));
    if (t.kind === 'assembly') now = { text, checks, state: stateOfAssembly(data), uses: [...new Set(parseAssembly(text).instances.map((i) => i.tab))] };
    else {
      const { checks: _, variable_folders: __, variable_notes: ___, remarks: ____, ...app } = data.app ?? {};
      now = { text, checks, state: JSON.stringify({ ...data, app }), uses: [] };
    }
  }
  read.set(t.id, now);
  return now;
}

export interface Row { key: string; tab: Tab; check: CheckData; print: string; slow: boolean }
/** Every check of the document, with a print of what it's about as it is now. */
const rows = createRoot(() => createMemo<Row[]>(() => {
  edition();
  if (!booted()) return [];
  activeTabId();
  // This runs outside what's on screen, so a tab that isn't one is left for the page to stop on and say.
  const list = tabs().filter((t) => t?.kind === 'part-studio' || t?.kind === 'assembly');
  for (const id of read.keys()) if (!list.some((t) => t.id === id)) read.delete(id);
  const vars = JSON.stringify(shared().map((v) => [v.name, v.value, v.now]));
  return list.flatMap((tab) => {
    const r = readTab(tab);
    if (!r.checks.length) return [];
    const parts = r.uses.map((id) => { const t = tabById(id); return t ? [id, t.name, textOf(t)] : [id]; });
    return r.checks.map((check): Row => {
      const { name: _, ...what } = check;
      return { key: `${tab.id}.${check.id}`, tab, check, print: JSON.stringify([what, r.state, parts, vars]), slow: tab.kind === 'assembly' || check.kind === 'wall' };
    });
  });
}));

interface Result { print: string; verdict?: Verdict; /** Why it wasn't looked at. */ later?: string }
const [results, setResults] = createSignal<ReadonlyMap<string, Result>>(new Map());
const [running, setRunning] = createSignal<string | null>(null);

/** One of the open assembly while its parts are still being read, or can't be: then nothing it has is known to be there. */
const unread = (r: Row) => r.tab.id === activeTabId() && r.tab.kind === 'assembly' && (!!reading() || !!unreadable());

export type State = Verdict['state'] | 'stale';
export interface Shown extends Row { state: State; verdict?: Verdict; why?: string; running: boolean }
export const checks = createRoot(() => createMemo<Shown[]>(() => rows().map((r) => {
  const found = results().get(r.key), now = found?.print === r.print && !unread(r) ? found : undefined;
  return { ...r, state: now?.verdict?.state ?? 'stale', verdict: now?.verdict, why: unread(r) ? unreadable() ?? 'The assembly is still reading its parts.' : now?.verdict?.why ?? now?.later, running: running() === r.key };
})));
export const brokenChecks = () => checks().filter((c) => c.state === 'broken');

/** Those that concern a tab: its own, those of its parts, and those of the assemblies made from it. */
export function checksFor(id: string): Shown[] {
  const t = tabById(id);
  edition();
  let near = new Set([id]);
  if (t?.kind === 'drawing') {
    try { near = new Set([id, JSON.parse(storage.get(`schmishape.drawing.${id}`) ?? '').source.tab]); } catch { /* It says nothing of what it's of. */ }
  }
  for (const x of tabs().filter((y) => y.kind === 'assembly')) {
    const uses = assemblyOf(x.id).instances.map((i) => i.tab);
    if (near.has(x.id)) for (const u of uses) near.add(u);
    else if (uses.includes(id)) near.add(x.id);
  }
  return checks().filter((c) => near.has(c.tab.id)).sort((a, b) => Number(b.tab.id === id) - Number(a.tab.id === id));
}

// Working them out

let own: Engine | null = null, asking = false, letGo = 0;
/** What `own` has open. */
let ownHas = '';
/** The engine that's asked just now although it's someone else's, and those that still have parts built for a question. */
let borrowed: Engine | null = null;
const holding = new Set<Engine>();
/** Texts an engine crashed over in answering. Those are only asked about where nobody works. */
const crashed = new Set<string>();
/**
 * An engine that has this Part Studio built, the one someone works in or one kept for its tab, if it can be asked without
 * getting in the way: it can be broken off, and isn't doing anything.
 */
async function builtIn(text: string): Promise<Engine | null> {
  if (crashed.has(text)) return null;
  for (const t of tabs()) {
    if (t.kind !== 'part-studio') continue;
    const here = engineTab() === t.id, now = here ? (doc.rollback === null ? documentText() : null) : heldEngine(t.id)?.text;
    if (!now || (now !== text && (await wholeText(now)) !== text)) continue;
    const e = here && engineTab() === t.id ? engine : heldEngine(t.id)?.engine;
    if (e?.native && !e.busy) return e;
  }
  return null;
}
/**
 * Asks where the parts are built already, or the biggest Part Studio of them is, so that it isn't built for it. Else it's
 * one beside the page's own, which goes when it hasn't been needed for a while. That opens the biggest one first, as
 * opening takes in what's kept on disk of its slow steps.
 */
const kernel = (over: () => boolean) => () => ({
  async assembly(args: object): Promise<AssemblyResult> {
    const biggest = (args as { docs: string[] }).docs.reduce((a, b) => (b.length > a.length ? b : a), '');
    // What breaks it off is often over in a moment, such as measuring what was clicked on.
    for (let n = 0; biggest && n < 3; n++) {
      const from = await builtIn(biggest);
      if (over()) throw new Stopped();
      if (!from) break;
      borrowed = from;
      holding.add(from);
      try {
        return await from.lend({ ...args, only: true });
      } catch (e) {
        if (!(e instanceof BrokenOff || e instanceof EngineCrash)) throw e;
        if (e instanceof EngineCrash) { holding.delete(from); crashed.add(biggest); }
      } finally {
        borrowed = null;
      }
      for (const since = performance.now(); !over() && from.busy && performance.now() - since < 2000;) await new Promise((r) => setTimeout(r, 50));
      if (over()) throw new Stopped();
    }
    const e = (own ??= new Engine());
    asking = true;
    if (biggest && ownHas !== biggest) {
      ownHas = '';
      await e.call('document_open', { text: biggest });
      if (own === e) ownHas = biggest;
    }
    return e.assembly(args);
  },
});
function dropOwn() {
  own?.dispose();
  own = null;
  ownHas = '';
}
function rest() {
  asking = false;
  clearTimeout(letGo);
  letGo = window.setTimeout(() => {
    if (running() !== null) return;
    dropOwn();
    // What they built for it goes too. If they're busy that's when it's next over.
    for (const e of holding) if (!e.busy) { holding.delete(e); e.lend({ do: 'parts', docs: [], parts: [], uses: [], only: true }).catch(() => {}); }
  }, 20_000);
}

async function studio(tab: string) {
  const t = tabById(tab)!, text = textOf(t), open = tab === activeTabId();
  if (knownStudio(tab)?.text === text) return knownStudio(tab)!;
  if (heavyText(text) && !(open && doc.rollback === null) && !heldEngine(tab)) throw new NotNow(`Open ${t.name} to have it checked, as its large import takes minutes to build.`);
  // Adding a check changes nothing it's about.
  const known = knownStudio(tab), same = known?.text && known.volumes && !known.error && partsBy(known.text) === partsBy(text) ? stillStudio(tab, text) : null;
  if (same) return same;
  if (!open) return loadStudio(tab, text);
  // Nobody waits for a check, so it's never read in the engine someone works in. Only a large import is, which would take
  // minutes and gigabytes to build once more, and nothing may change there meanwhile.
  return heavyText(text) ? serial(async () => { if (documentText() !== text) throw new Stopped(); return loadStudio(tab, text); }) : loadStudio(tab, text, true);
}
/** What of a Part Studio's text its parts follow from: all but its checks, the notes on it, and how its variables are sorted. */
function partsBy(text: string): string {
  const data = JSON.parse(text), { checks: _, variable_folders: __, variable_notes: ___, remarks: ____, ...app } = data.app ?? {};
  return JSON.stringify({ ...data, app });
}
let stands: { at: string; map: Map<string, Promise<Stand>> } = { at: '', map: new Map() };
/** The document as it is. */
export function world(over: () => boolean): World {
  const at = `${edition()} ${activeTabId()}`;
  if (stands.at !== at) stands = { at, map: new Map() };
  return { text: (id) => textOf(tabById(id)!), studio, shared: shared(), over, kernel: kernel(over), stands: stands.map };
}

/** How long it has to be quiet before the slow ones are looked at, and before the quick ones are, in ms. */
const QUIET = 1500, SHORTLY = 300;
let changedAt = 0, timer = 0, held = false, hurry = false, soon = false;
if (typeof window !== 'undefined') {
  window.addEventListener('pointerdown', () => { held = true; }, true);
  for (const e of ['pointerup', 'pointercancel', 'blur']) window.addEventListener(e, () => { held = false; changedAt = performance.now(); }, true);
}
/** The person is in the middle of something, whose steps on the way aren't worth checking. */
const midway = () => !!activeDef() || !!session() || importRunning() || !!reading();
const engaged = () => held || !!mateDraft() || !!extraDraft() || simulating() || travelling() !== null;
/** A travel is worked out from the open assembly, so it has to be as it was kept. */
const settled = (r: Row) => !r.check.over || r.tab.id !== activeTabId() || stateOfAssembly(asm()) === read.get(r.tab.id)?.state;

const isDone = (r: Row) => results().get(r.key)?.print === r.print;
const current = (r: Row) => rows().some((x) => x.key === r.key && x.print === r.print);

function wake(ms: number) {
  clearTimeout(timer);
  timer = window.setTimeout(() => void untrack(work), ms);
}
async function work() {
  if (running() !== null) return;
  const left = rows().filter((r) => !isDone(r));
  if (!left.length) return;
  if (midway() || busy() || waiting()) return wake(150);
  const quick = left.filter((r) => !r.slow).sort((a, b) => Number(b.tab.id === activeTabId()) - Number(a.tab.id === activeTabId()));
  const quiet = performance.now() - changedAt, wait = hurry ? 0 : QUIET - quiet;
  if (quick[0] && !hurry && !soon && (held || quiet < SHORTLY)) return wake(held ? 100 : SHORTLY - quiet);
  const next = quick[0] ?? (wait <= 0 && !engaged() ? left.find(settled) : undefined);
  if (!next) return wake(Math.max(200, wait));
  setRunning(next.key);
  const tab = activeTabId();
  let found: Result | null = null;
  const over = () => !current(next) || activeTabId() !== tab || (next.slow && (midway() || engaged()));
  stop = () => { if (!over()) return; borrowed?.takeBack(); if (asking) dropOwn(); };
  try {
    found = { print: next.print, verdict: await findOut(world(over), next.tab.id, next.check) };
  } catch (e) {
    stands.map.clear();
    if (e instanceof NotNow) found = { print: next.print, later: e.message };
    else if (current(next) && !over()) {
      // It wasn't stopped by a change, so what it needs isn't there yet. It's tried again for a while.
      tries = tries.print === next.print ? { print: next.print, n: tries.n + 1 } : { print: next.print, n: 1 };
      if (tries.n > 40) found = { print: next.print, later: 'It couldn’t be looked at just now.' };
    }
  } finally {
    stop = () => {};
    rest();
    if (found && current(next)) {
      const kept = new Map([...results()].filter(([k]) => rows().some((r) => r.key === k)));
      setResults(kept.set(next.key, found));
    }
    setRunning(null);
    if (!rows().some((r) => !isDone(r))) hurry = false;
    wake(found ? 0 : 250);
  }
}
let stop = () => {}, tries = { print: '', n: 0 };
createRoot(() => {
  createEffect(on(rows, (now, was) => {
    if (was && now.length === was.length && now.every((r, i) => r.key === was[i].key && r.print === was[i].print)) return;
    changedAt = performance.now();
    stop();
    if (now.length) wake(0);
  }));
  // What couldn't be looked at in another tab may be now.
  createEffect(on(activeTabId, () => {
    if (![...results().values()].some((r) => r.later)) return;
    setResults(new Map([...results()].filter(([, r]) => !r.later)));
    wake(0);
  }, { defer: true }));
  // Dragging a part, or opening a dialog, stops one that's under way.
  createEffect(on([() => !!mateDraft(), () => !!extraDraft(), () => !!activeDef(), () => !!session()], () => stop(), { defer: true }));
});

/** Looks at everything there is without waiting for it to be quiet, for `ms` at most. `quick` leaves gaps, collisions and travels to their time. */
export async function checkNow(ms: number, quick = false) {
  const until = performance.now() + ms, open = () => rows().filter((r) => !isDone(r) && !(quick && r.slow));
  if (!open().length) return;
  if (quick) soon = true;
  else hurry = true;
  wake(0);
  while (open().length && performance.now() < until) await new Promise((r) => setTimeout(r, 30));
  hurry = soon = false;
}
/** Has one looked at again. */
export function checkAgain(key: string) {
  setResults(new Map([...results()].filter(([k]) => k !== key)));
  hurry = true;
  wake(0);
}

// Changing them

/** Why it can't be kept as it is, if so. */
export async function wrongCheck(tab: string, c: CheckData): Promise<string | null> {
  const has = (v: unknown) => v !== undefined && v !== null && v !== '';
  if (c.kind === 'size' ? !c.box?.some(has) : c.kind !== 'collisions' && !has(c.least) && !has(c.most)) return c.kind === 'size' ? 'Say the most it may be along X, Y or Z.' : 'Say the least or the most it may be.';
  if (c.kind === 'wall' && !has(c.least)) return 'Say the least a wall may be.';
  if (c.kind === 'measure' && !(c.things?.length === 1 || c.things?.length === 2)) return 'Select one or two faces or edges.';
  if (c.kind === 'gap' && (!c.a?.length || !c.b?.length)) return 'Say which parts it’s between.';
  if (c.over && !(Number.isInteger(c.over.places) && c.over.places >= 2 && c.over.places <= 200)) return 'Take 2 to 200 places on the way.';
  try {
    const limit = await limitsFor(world(() => false), tab, c), least = limit(c.least), most = limit(c.most);
    if (least !== null && most !== null && least > most) return 'The least is more than the most.';
    return null;
  } catch (e) {
    if (e instanceof Unsure) return e.message;
    throw e;
  }
}

/** Waits until the open tab's assembly is there: with many parts it takes a while to open, and nothing can be changed before. */
export async function opened() {
  if (activeTab()?.kind !== 'assembly') return;
  await assemblyRead();
  if (unreadable()) throw new Error(unreadable()!);
}

const listOf = (tab: string) => (tabById(tab) ? readTab(tabById(tab)!).checks : []);
/** Keeps the open tab's checks, as one step to undo. */
async function keep(list: CheckData[]) {
  await opened();
  if (activeTab()?.kind === 'assembly') changeChecks(list);
  else await keepChecks(list);
}
/** Adds a check to the open tab, or changes the one with its id. Gives its id. */
export async function setCheck(c: Omit<CheckData, 'id'> & { id?: string }): Promise<string> {
  const list = listOf(activeTabId()), id = c.id ?? `c${1 + Math.max(0, ...list.map((x) => Number(x.id.slice(1)) || 0))}`;
  const made = JSON.parse(JSON.stringify({ ...c, id })) as CheckData;
  await keep(list.some((x) => x.id === id) ? list.map((x) => (x.id === id ? made : x)) : [...list, made]);
  return id;
}
export async function deleteCheck(tab: string, id: string) {
  await activateTab(tab);
  await keep(listOf(tab).filter((c) => c.id !== id));
}

/** Opens the tab a check is of, and selects what it's about, or where it's broken. */
export async function goToCheck(c: Shown) {
  if (activeTabId() !== c.tab.id) await activateTab(c.tab.id);
  if (c.tab.kind === 'assembly') {
    selectInstances(c.verdict?.instances ?? [...(c.check.a ?? []), ...(c.check.b ?? [])]);
    return;
  }
  clearSelection();
  if (c.check.kind === 'measure') {
    const faces = await faceList(), edges = await edgeList();
    const found = findThings(c.check.things, [{ faces, edges }] as any);
    setSelection({ faces: found.faces.map((f) => faces.indexOf(f)), edges: found.edges.map((e) => edges.indexOf(e)) });
  } else if (c.check.body !== undefined) {
    const i = (mesh()?.parts ?? []).findIndex((p) => p.name === c.check.body);
    if (i >= 0) {
      setSelectedPart(i);
      setSelection({ faces: [...mesh()!.parts[i].faces], edges: [] });
    }
  }
}
/** Takes the parts to where it's broken, as a change to undo. */
export async function takeThere(c: Shown) {
  const to = c.verdict?.poses;
  if (!to || activeTabId() !== c.tab.id) return;
  keepPoses(posesNow(), to);
  selectInstances(c.verdict!.instances ?? []);
}
/** Lets the pairs that run into each other be, from now on. */
export async function allowFound(c: Shown) {
  await activateTab(c.tab.id);
  await setCheck({ ...c.check, except: [...(c.check.except ?? []), ...(c.verdict?.pairs ?? [])] });
}
