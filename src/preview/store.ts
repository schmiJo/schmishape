import { createEffect, createMemo, createRoot, createSignal, on } from 'solid-js';
import { Kept, whatIf, type Watch, type WhatIf } from '../ai/whatif';
import type { AssemblyData } from '../assembly/model';
import { simulating } from '../assembly/motion';
import { asm, extraDraft, mateDraft } from '../assembly/store';
import { activeDef } from '../features/dialog';
import { session, visibleSketches } from '../sketch/controller';
import { namesUnder, pathTo } from '../store/folders';
import { itemsOf } from '../store/varfolders';
import { changeShared, doc, mesh, ownParameters, storage } from '../store/doc';
import { activeTab, activeTabId, inAssembly, inDrawing, tabDocumentText, tabs } from '../store/tabs';
import { hiddenParts, mode, toast } from '../store/ui';
import { namesIn, shared, sharedByName, workOut, type Value } from '../store/variables';
import { sceneOf, type Item, type Scene } from './scene';
import { brokenChecks, checks } from '../checks/store';
import { checkDraft } from '../checks/ui';
import { nextValue, snap, spanOf, type Span, type State } from './range';
import { breaksOf, judge, openChecks, unseenOf, type Broken, type Judged } from './words';

/**
 * Trying other values of variables before they're set. Everything is worked out on copies by `whatIf`, the same that
 * answers Claude, so nothing of the document is touched until Apply, which is one step to undo.
 */

/** A variable being tried: how it is in the document, and how far its slider goes. */
/** `whole` is one that counts something. */
export interface Row { name: string; own: boolean; value: Value; now: number; lo: number; hi: number; step: number; whole?: boolean }
/**
 * What came out for some values. `scene` is what there is to draw, if anything. With many points the older ones' is `dropped`
 * again. A `pending` one is shown as soon as its shape is there: its result is missing or has no checks yet, so it says
 * nothing of whether the values work, and it's never among those known.
 */
export interface Point { pending?: true;  key: string; values: Record<string, Value>; result: any; breaks: Broken[]; /** Checks that can't be said to hold. */ open: number; scene: Scene | null; dropped?: boolean; error?: string }

export const [rows, setRows] = createSignal<Row[]>([]);
/** What's being tried, for each row. */
export const [tried, setTried] = createSignal<Record<string, Value>>({});
export const [previewOpen, setPreviewOpen] = createSignal(false);
/** What's drawn and told, which can be behind the sliders. */
export const [shown, setShown] = createSignal<Point | null>(null);
/** What's being worked out: for the values on the sliders, or for a slider's marks. `ready` counts the Part Studios done so far. */
export const [working, setWorking] = createSignal<{ key: string; values: Record<string, Value>; since: number; ready: () => number } | null>(null);
export const [applying, setApplying] = createSignal(false);
export const [applyFailed, setApplyFailed] = createSignal('');
/** A search for variants is under way (src/variants), which everything else here waits for. */
export const [searching, setSearching] = createSignal(false);
/** The row last touched, whose range is checked first. */
export const [touched, setTouched] = createSignal('');

/** What typed expressions come to, for where the sliders stand. */
const [worked, setWorked] = createSignal(new Map<string, number>());
/** Everything worked out for the document as it is, by the values. It isn't a store, as it holds the parts' meshes. */
const known = new Map<string, Point>();
const [knownCount, setKnownCount] = createSignal(0);
const noteKnown = () => setKnownCount((n) => n + 1);

const keyOf = (values: Record<string, Value>) => JSON.stringify(Object.entries(values).sort(([a], [b]) => (a < b ? -1 : 1)));
/** Only the values that differ from the document's. */
export const changed = createRoot(() => createMemo(() => Object.fromEntries(rows().filter((r) => tried()[r.name] !== r.value).map((r) => [r.name, tried()[r.name]]))));
export const wanted = () => keyOf(changed());
export const stale = () => previewOpen() && (shown()?.key ?? keyOf({})) !== wanted();
/** What's shown isn't all there is to say of where the sliders stand, or isn't of that at all. */
export const unfinished = () => stale() || (previewOpen() && !!shown()?.pending);

export const numberFor = (r: Row, v: Value = tried()[r.name]): number | null => (typeof v === 'number' ? v : v === r.value ? r.now : worked().get(v) ?? null);

// ---- How far a slider goes ----

const nice = (x: number) => { const p = 10 ** Math.floor(Math.log10(x)), m = x / p; return (m >= 5 ? 5 : m >= 2 ? 2 : 1) * p; };

/** Variables that count something, such as teeth or copies, which only take whole numbers. */
function counting(): Set<string> {
  const out = new Set<string>();
  const add = (e: unknown) => { for (const n of namesIn(e)) out.add(n); };
  for (const t of tabs()) {
    if (t.kind === 'assembly') {
      for (const r of (JSON.parse(storage.get(`schmishape.assembly.${t.id}`) ?? '{}') as Partial<AssemblyData>).relations ?? []) for (const [k, e] of Object.entries(r.typed ?? {})) if (k.startsWith('teeth')) add(e);
      for (const p of (JSON.parse(storage.get(`schmishape.assembly.${t.id}`) ?? '{}') as Partial<AssemblyData>).patterns ?? []) add(p.typed?.count);
    } else if (t.kind === 'part-studio') {
      for (const f of JSON.parse(tabDocumentText(t.id) || '{}').features ?? []) add(f.count);
    }
  }
  return out;
}
/** Whether a variable counts something as far as can be seen, so that only whole numbers make sense. */
export const countsThings = (name: string, now: number) => Number.isInteger(now) && now > 1 && counting().has(name);
/** From a quarter of the value to two and a half times it. Someone who wants to go further types it. */
export function reach(name: string, now: number): Pick<Row, 'lo' | 'hi' | 'step' | 'whole'> {
  if (countsThings(name, now)) return { whole: true, lo: Math.max(1, Math.round(now / 2)), hi: now * 2, step: 1 };
  if (Math.abs(now) < 1e-9) return { lo: -10, hi: 10, step: 0.1 };
  const size = Math.abs(now), step = nice((size * 2.25) / 100), near = snap(size / 4, step * 5) || step, far = snap(size * 2.5, step * 5);
  return now > 0 ? { lo: near, hi: far, step } : { lo: -far, hi: -near, step };
}
const holding = (r: Row, v: number): Row => (v < r.lo ? { ...r, lo: snap(v, r.step) > v ? snap(v, r.step) - r.step : snap(v, r.step) } : v > r.hi ? { ...r, hi: snap(v, r.step) < v ? snap(v, r.step) + r.step : snap(v, r.step) } : r);

// ---- Rows ----

/** How a variable is in the document. In a Part Studio its own one of a name wins over a shared one. */
function find(name: string): Pick<Row, 'own' | 'value' | 'now'> | null {
  const own = inAssembly() ? undefined : ownParameters().find((p) => p.name === name), v = sharedByName(name);
  if (own) return { own: true, value: own.value, now: typeof own.value === 'number' ? own.value : doc.env[name] };
  return v ? { own: false, value: v.value, now: v.now } : null;
}
/** What's typed for one: a number, or an expression. */
export const typedOf = (name: string) => find(name)?.value;
/** Those that can still be added. */
export const others = () => [...(inAssembly() ? [] : ownParameters().map((p) => p.name)), ...shared().map((v) => v.name)].filter((n, i, all) => all.indexOf(n) === i && !rows().some((r) => r.name === n));
/** The same in the order the panel has them, by the folder they're in. */
export function othersByFolder(): { folder: string; names: string[] }[] {
  const out: { folder: string; names: string[] }[] = [], left = new Set(others());
  for (const scope of inAssembly() ? ['shared'] as const : ['own', 'shared'] as const) {
    const items = itemsOf(scope);
    for (const n of namesUnder(items)) {
      if (!left.delete(n)) continue;
      const folder = pathTo(items, n) || (scope === 'shared' && !inAssembly() ? 'Shared' : ''), last = out.at(-1);
      if (last?.folder === folder) last.names.push(n);
      else out.push({ folder, names: [n] });
    }
  }
  return out;
}
export const nowOf = (name: string) => find(name)?.now ?? 0;

const whyNot = () =>
  inDrawing() ? 'Open a Part Studio or an assembly to preview values in it.'
    : session() || mode() !== 'part' ? 'Finish the sketch first.'
      : activeDef() || mateDraft() || extraDraft() || checkDraft() ? 'Close the open dialog first.'
        : simulating() ? 'Close the simulator first.'
          : !inAssembly() && doc.rollback !== null ? 'Move the rollback bar to the end first, as a preview shows the whole model.'
            : null;

let signature = '', tab = '';
/** Everything `whatIf` goes by. When any of it changes, nothing worked out before counts. */
const signed = () => JSON.stringify([brokenChecks().map((c) => c.key), documentSigned()]);
/** Folders of variables, what's written about them, and notes on the model change nothing a preview shows. */
const withoutFolders = (text: string | null) => {
  if (!text || !/"(variable_folders|variable_notes|remarks)"/.test(text)) return text;
  const d = JSON.parse(text);
  delete d.app?.variable_folders;
  delete d.app?.variable_notes;
  delete d.app?.remarks;
  return JSON.stringify(d);
};
/** The document alone: its variables and every tab's text. */
export const documentSigned = () => JSON.stringify([shared(), ...tabs().map((t) => [t.id, t.name, t.kind === 'part-studio' ? withoutFolders(tabDocumentText(t.id)) : storage.get(`schmishape.${t.kind}.${t.id}`)])]);

export function openPreview(name?: string) {
  const why = whyNot();
  if (why) return void toast(why);
  if (!previewOpen()) {
    signature = signed();
    tab = activeTabId();
    setPreviewOpen(true);
  }
  const only = others();
  if (name ?? (only.length === 1 && !rows().length)) addRow(name ?? only[0]);
}
export function addRow(name: string) {
  const v = find(name);
  if (!v || rows().some((r) => r.name === name)) return;
  setTried({ ...tried(), [name]: v.value });
  setRows([...rows(), { name, ...v, ...reach(name, v.now) }]);
  setTouched(name);
  moved();
}
export function removeRow(name: string) {
  setRows(rows().filter((r) => r.name !== name));
  const { [name]: _, ...rest } = tried();
  setTried(rest);
  halted.delete(name);
  moved();
}
/** Leaves the document as it is, and everything in the view as it was. */
export function closePreview() {
  stop();
  clearTimeout(timer);
  held = false;
  setPreviewOpen(false);
  setRows([]);
  setTried({});
  setShown(null);
  setApplyFailed('');
  known.clear();
  forgetTimes();
  halted.clear();
  kept.dispose();
  also = [];
}

/** Puts a slider somewhere. Back where it was, the variable has its own value again, an expression if it was one. */
export function slideTo(name: string, to: number) {
  const r = rows().find((x) => x.name === name)!, v = snap(to, r.step);
  setValue(name, Math.abs(to - r.now) < r.step / 2 ? r.value : v);
}
/** Something typed: a number, or an expression, which is worked out for the slider's sake. */
export function typeValue(name: string, v: Value) {
  setValue(name, v);
  const place = (n: number) => setRows(rows().map((r) => (r.name === name ? holding(r, n) : r)));
  if (typeof v === 'number') return place(v);
  const names = [...new Set([...shared().map((s) => s.name), ...ownParameters().map((p) => p.name)])];
  const list = names.map((n) => { const r = rows().find((x) => x.name === n && x.name !== name), now = (r && numberFor(r)) ?? nowOf(n); return { name: n, value: now, now }; });
  void workOut([v], list).then((m) => {
    const n = m.get(v);
    if (typeof n !== 'number' || !previewOpen()) return;
    setWorked(new Map(worked()).set(v, n));
    if (tried()[name] === v) place(n);
  });
}
/** These values as they'd be tried: only what differs, and a variable's own value where it's the same. */
const differing = (values: Record<string, number>) => Object.fromEntries(rows().flatMap((r) => (values[r.name] === undefined || Math.abs(values[r.name] - r.now) < 1e-9 ? [] : [[r.name, values[r.name] as Value]])));
/** Puts every slider these are of there at once. */
export function tryAll(values: Record<string, number>) {
  const to = differing(values);
  setApplyFailed('');
  setTried(Object.fromEntries(rows().map((r) => [r.name, to[r.name] ?? r.value])));
  setRows(rows().map((r) => (typeof to[r.name] === 'number' ? holding(r, to[r.name] as number) : r)));
  moved();
}
export const isTried = (values: Record<string, number>) => keyOf(differing(values)) === wanted();
/** Values to work out next, after those on the sliders. */
let also: Record<string, Value>[] = [];
export function workOutToo(list: Record<string, number>[]) {
  also = list.map(differing);
  schedule(0);
}
/** What's known of some values, or undefined while it isn't. */
export const pointFor = (values: Record<string, number>) => { knownCount(); return known.get(keyOf(differing(values))); };
/** Holds everything still for a search, or lets it go on. */
export function search(on: boolean) {
  if (on) stop();
  setSearching(on);
  if (!on && previewOpen()) schedule(0);
}

function setValue(name: string, v: Value) {
  setTouched(name);
  setApplyFailed('');
  if (tried()[name] === v) return;
  setTried({ ...tried(), [name]: v });
  moved();
}
export function setReach(name: string, end: 'lo' | 'hi', v: number) {
  setRows(rows().map((r) => {
    if (r.name !== name || !Number.isFinite(v) || (end === 'lo' ? v >= r.hi : v <= r.lo)) return r;
    const to = { ...r, [end]: r.whole ? Math.round(v) : v };
    return holding({ ...to, step: r.whole || (r.step === 1 && Number.isInteger(v)) ? 1 : nice((to.hi - to.lo) / 100) }, numberFor(r) ?? r.now);
  }));
  schedule(0);
}

// ---- Working it out ----

let held = false;
/** `row` is the variable whose range it's for, and `line` the values of the others with it, if nobody is waiting for it in the view. */
interface Run { key: string; values: Record<string, Value>; stop: AbortController; row?: string; line?: string; since: number; /** Another went on beside it, so its time isn't what one takes. */ shared: boolean; watch: Watch; /** What's there of it before it's done. */ half?: Point }
/** One for what's on the sliders, or as many as there may be for the ranges. */
let runs: Run[] = [];
/** The engines go on from one value to the next, so that only what's different is built. */
const kept = new Kept(true);
let timer: ReturnType<typeof setTimeout> | undefined;
/** How long the last few took, to say how long the next will. */
const times: number[] = [];
/** The same for those that went on side by side. */
const besides: number[] = [];
const middle = (list: number[]) => { const t = [...list].sort((a, b) => a - b); return t.length ? t[t.length >> 1] : 0; };
const note = (list: number[], ms: number) => { list.push(ms); if (list.length > 7) list.shift(); };
export const usualTime = () => { knownCount(); return besides.length ? Math.min(middle(times), middle(besides)) : middle(times); };
/** Taking longer than this for one value, a range is only checked when someone asks for it. */
const SLOW = 15_000;
/** One was given up for that before it was done, so how long it takes isn't known. */
let gaveUp = false;
export const slow = () => { knownCount(); return gaveUp || usualTime() > SLOW; };
/** So long is spent on a range before it waits to be asked to go on, in ms. Someone who asked gets what it's thought to take, but no more than the second. */
export const BUDGET = 60_000, ASKED = 15 * 60_000;
/** What's been spent on a range, and what may be, by its variable and where the others stand. Side by side it's spent once. */
const spent = new Map<string, number>(), allowed = new Map<string, number>(), spending = new Map<string, number>();
/** Rows whose range was stopped by hand. */
const halted = new Set<string>();
function forgetTimes() {
  times.length = besides.length = 0;
  gaveUp = false;
  spent.clear();
  allowed.clear();
}
/** Drawings of this many points are kept. Those let go are worked out again if they're wanted. */
const SCENES = 40;

/** Takes one off the list, done or not. */
function ended(r: Run) {
  runs = runs.filter((x) => x !== r);
  if (r.line && !runs.some((x) => x.line === r.line)) {
    spent.set(r.line, (spent.get(r.line) ?? 0) + performance.now() - spending.get(r.line)!);
    spending.delete(r.line);
  }
  if (working()?.key === r.key) setWorking(null);
}
function stop(which: (r: Run) => boolean = () => true) {
  for (const r of runs.filter(which)) { ended(r); r.stop.abort(); }
}
/** Says in the panel that this one is being waited for. */
const awaited = (r: Run) => setWorking({ key: r.key, values: r.values, since: r.since, ready: () => r.watch.now.size });
/** A slider is being held: nothing starts until it rests, so the view stays smooth. */
export function hold(on: boolean) {
  held = on;
  if (!on) schedule(0);
}
const schedule = (ms: number) => { clearTimeout(timer); timer = setTimeout(next, ms); };
/** The values have changed. What's known of them is shown at once, and what runs for others stops. */
function moved() {
  const key = wanted(), at = known.get(key);
  if (key === keyOf({})) setShown(null);
  else if (at && !at.dropped) setShown(at);
  else if (runs.some((r) => r.key === key && r.half)) setShown(runs.find((r) => r.key === key)!.half!);
  else if (held) setShown(nearest());
  // Those for a range that's still looked for may go on, unless something else has to be worked out or the slider is held.
  const lines = new Set(rows().map(lineOf)), other = held || (!at && key !== keyOf({}));
  stop((r) => r.key !== key && (other || !r.line || !lines.has(r.line)));
  const mine = runs.find((r) => r.key === key);
  if (mine) awaited(mine);
  schedule(held ? 200 : 40);
}
/** While a slider moves, the nearest value worked out stands in, and the panel says which that is. */
function nearest(): Point | null {
  const r = rows().find((x) => x.name === touched()), at = r && numberFor(r);
  if (!r || typeof at !== 'number') return shown();
  const near = pointsOf(r).filter((p) => !p.point.dropped).sort((a, b) => Math.abs(a.at - at) - Math.abs(b.at - at))[0];
  return !near ? shown() : near.point.key === keyOf({}) ? null : near.point;
}

function next() {
  if (!previewOpen() || applying() || searching()) return;
  const key = wanted(), at = known.get(key);
  if (key !== keyOf({}) && (!at || at.dropped)) {
    if (runs.some((r) => r.key === key)) return;
    // What's on the sliders goes first, with all the cores.
    stop();
    return void start(changed());
  }
  if (held) return;
  if (signature !== signed()) return changedUnderneath();
  // How long one takes is found out by itself. More at once would say nothing about it.
  while (runs.length < (times.length ? kept.most : 1)) {
    const too = also.find((v) => keyOf(v) !== keyOf({}) && !known.has(keyOf(v)) && !runs.some((r) => r.key === keyOf(v)));
    const more = too ? null : nextToCheck();
    if (!too && !more) return;
    void start(too ?? more!.values, more?.row);
  }
}
async function start(values: Record<string, Value>, row?: Row) {
  if (signature !== signed()) return changedUnderneath();
  const since = performance.now(), key = keyOf(values), halt = new AbortController(), of = activeTab()!;
  const watch: Watch = { signal: halt.signal, was: new Map(), now: new Map(), assemblies: new Map(), kept, side: key !== wanted(), placing: { tab: of.id, sketches: visibleSketches().map((f) => f.id as number) } };
  const mine: Run = { key, values, stop: halt, since, shared: runs.length > 0, watch, ...(row ? { row: row.name, line: lineOf(row) } : {}) };
  // The part shows as soon as it's there, and what's measured and checked is filled in. In a range it's only kept for if a
  // slider comes to it: its marks go by the checks, and so does which value is looked at next.
  const show = (scene: Scene | null, result: WhatIf | null) => {
    if (!runs.includes(mine) || signature !== signed()) return;
    mine.half = { key, values, result, breaks: result ? breaksOf(result) : [], open: 0, scene, pending: true };
    if (key === wanted()) setShown(mine.half);
  };
  watch.shaped = (tab) => { if (tab === of.id) show(sceneOf(of, watch), null); };
  watch.told = (result) => show(sceneOf(of, watch), result);
  for (const r of runs) r.shared = true;
  runs.push(mine);
  if (mine.line && !spending.has(mine.line)) spending.set(mine.line, since);
  // Nobody asked for this one, so it's given up when it turns out to be a lot of work. Beside others each takes longer.
  const late = row && !allowed.has(mine.line!) ? setTimeout(() => { if (runs.includes(mine) && wanted() !== mine.key) { gaveUp = true; stop((r) => r.key !== wanted() && !(r.line && allowed.has(r.line))); noteKnown(); schedule(0); } }, times.length && kept.most > 1 ? Math.max(SLOW, 3 * usualTime()) : SLOW) : undefined;
  if (key === wanted()) awaited(mine);
  const stopped = new Promise<never>((_, no) => mine.stop.signal.addEventListener('abort', () => no(mine.stop.signal.reason)));
  let point: Point;
  try {
    const result = await Promise.race([whatIf(values, of, watch), stopped]);
    if (!runs.includes(mine)) return;
    note(mine.shared ? besides : times, performance.now() - since);
    point = { key: mine.key, values, result, breaks: breaksOf(result), open: openChecks(result).length, scene: sceneOf(of, watch) };
  } catch (e) {
    if (!runs.includes(mine)) return;
    point = { key: mine.key, values, result: null, breaks: [], open: 0, scene: null, error: (e as Error).message };
  } finally {
    clearTimeout(late);
  }
  ended(mine);
  if (signature !== signed()) return changedUnderneath();
  known.delete(point.key);
  known.set(point.key, point);
  const drawn = [...known.values()].filter((p) => p.scene && p !== shown() && p.key !== wanted());
  for (const p of drawn.slice(0, Math.max(0, drawn.length - SCENES))) { p.scene = null; p.dropped = true; }
  noteKnown();
  if (point.key === wanted()) setShown(point);
  schedule(150);
}

// ---- The marks on a slider ----

/** How a row stands with the others: its own value left out. */
const restOf = (r: Row, v: Record<string, Value>) => { const { [r.name]: _, ...x } = v; return keyOf(x); };
const lineOf = (r: Row) => `${r.name} ${restOf(r, changed())}`;
/**
 * Those worked out along one row, with the other rows as they stand. How the document is counts as working, unless some
 * value mends what's broken in it, or it has checks that aren't known to hold. `open` is one where nothing was seen to
 * break but something couldn't be told.
 */
export interface Mark extends Judged { bad: boolean; open: boolean; point: Point }
/** Those marks, what's broken in the document whatever this variable is, and what nobody looked at. */
function marksOf(r: Row): { points: Mark[]; already: Broken[]; unseen: string[] } {
  knownCount();
  const line = restOf(r, changed()), base = line === keyOf({});
  const list = [...known.values()].filter((p) => restOf(r, p.values) === line).flatMap((p) => { const at = numberFor(r, p.values[r.name] ?? r.value); return at === null ? [] : [{ at, point: p, result: p.result, error: p.error }]; });
  const open = checks().filter((c) => c.state === 'stale' || c.state === 'unsure').length;
  const { all, already } = judge(r.now, base ? checks() : null, list);
  const own: Point = { key: keyOf({}), values: {}, result: null, breaks: [], open, scene: null };
  const points = all.map((j): Mark => ({ ...j, bad: j.state === 'breaks', open: j.state === 'unsure', point: list.find((x) => x.at === j.at)?.point ?? own }));
  return { points: points.filter((p, i) => !i || p.at - points[i - 1].at > r.step / 1000), already, unseen: [...new Set(list.flatMap((p) => unseenOf(p.result)))] };
}
export const pointsOf = (r: Row): Mark[] => marksOf(r).points;
/** Why a range that isn't done isn't being worked on: one value takes long, someone stopped it, or its time is up. */
export type Waits = 'slow' | 'stopped' | 'time' | null;
function waitsFor(r: Row): Waits {
  const line = lineOf(r), may = allowed.get(line);
  return halted.has(r.name) ? 'stopped' : slow() && may === undefined ? 'slow' : (spent.get(line) ?? 0) >= (may ?? BUDGET) ? 'time' : null;
}
function nextToCheck(): { row: Row; values: Record<string, Value> } | null {
  const list = [...rows()].sort((a, b) => Number(b.name === touched()) - Number(a.name === touched()));
  for (const row of list) {
    if (waitsFor(row)) continue;
    const line = lineOf(row), { at } = nextValue(pointsOf(row), row, runs.flatMap((r) => (r.line === line ? [r.values[row.name] as number] : [])));
    if (at !== null) return { row, values: { ...changed(), [row.name]: at } };
  }
  return null;
}
/** How a row's range stands: what's been worked out, between which values it works, and whether more is coming or has to be asked for. */
export interface Range { points: Mark[]; span: Span<Mark> | null; left: number; waits: Waits; already: Broken[]; unseen: string[] }
export function rangeOf(r: Row): Range {
  const { points, already, unseen } = marksOf(r), { left } = nextValue(points, r);
  return { points, already, unseen, span: spanOf(points, r.now), left, waits: left ? waitsFor(r) : null };
}
/** How long the rest of a range is thought to take, in ms, or no less than that if one value was given up before it was done. */
export const timeLeft = (left: number) => ({ ms: Math.max(besides.length ? middle(besides) / Math.min(kept.most, left || 1) : usualTime(), gaveUp ? SLOW : 0) * left, least: gaveUp && usualTime() < SLOW });
/** Works a range out although it's slow, or goes on with one that was stopped or had its time. */
export function checkRange(name: string) {
  const r = rows().find((x) => x.name === name)!, line = lineOf(r);
  halted.delete(name);
  allowed.set(line, (spent.get(line) ?? 0) + Math.min(ASKED, Math.max(BUDGET, 1.5 * timeLeft(rangeOf(r).left).ms)));
  setTouched(name);
  noteKnown();
  schedule(0);
}
/** Leaves a range at what's known of it. */
export function stopRange(name: string) {
  halted.add(name);
  stop((r) => r.row === name && r.key !== wanted());
  noteKnown();
  schedule(0);
}

/** Tells whether a part is hidden in the open tab. */
export const hiddenHere = () => { const names = inAssembly() ? [] : [...hiddenParts()].map((i) => mesh()?.parts[i]?.name); return (i: Item) => names.includes(i.kernel); };

// ---- The end of it ----

export async function applyTried() {
  const set: Record<string, Value> = {}, own: Record<string, Value> = {};
  for (const r of rows()) if (Object.hasOwn(changed(), r.name)) (r.own ? own : set)[r.name] = changed()[r.name];
  stop();
  clearTimeout(timer);
  setApplying(true);
  try {
    await changeShared({ set, ...(Object.keys(own).length ? { own } : {}) });
    closePreview();
  } catch (e) {
    setApplyFailed((e as Error).message);
  } finally {
    setApplying(false);
    if (previewOpen()) schedule(0);
  }
}

/** The document was changed while the preview was open, by undo or by Claude. It starts from how that is now. */
function changedUnderneath() {
  stop();
  signature = signed();
  known.clear();
  forgetTimes();
  const now = rows().flatMap((r) => { const v = find(r.name); return v ? [{ r, v }] : []; });
  const kept = Object.fromEntries(now.map(({ r, v }) => [r.name, tried()[r.name] === r.value ? v.value : tried()[r.name]]));
  setRows(now.map(({ r, v }) => holding({ ...r, ...v }, v.now)));
  setTried(kept);
  noteKnown();
  setShown(null);
  schedule(0);
}
/** Ends the preview when the tab changes or something else opens, and starts it over when the document changes. The panel sets it going. */
export function followDocument() {
  createEffect(on([activeTabId, () => !!whyNot()], () => { if (previewOpen() && !applying() && (activeTabId() !== tab || whyNot())) closePreview(); }, { defer: true }));
  createEffect(on([mesh, shared, asm, tabs, brokenChecks], () => { if (previewOpen() && !applying() && signature !== signed()) changedUnderneath(); }, { defer: true }));
}
