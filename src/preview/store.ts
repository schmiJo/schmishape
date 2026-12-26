import { createEffect, createMemo, createRoot, createSignal, on } from 'solid-js';
import { whatIf, type Watch } from '../ai/whatif';
import type { AssemblyData } from '../assembly/model';
import { simulating } from '../assembly/motion';
import { asm, extraDraft, mateDraft } from '../assembly/store';
import { activeDef } from '../features/dialog';
import { session } from '../sketch/controller';
import { namesUnder, pathTo } from '../store/folders';
import { itemsOf } from '../store/varfolders';
import { changeShared, doc, mesh, ownParameters, storage } from '../store/doc';
import { activeTab, activeTabId, inAssembly, inDrawing, tabDocumentText, tabs } from '../store/tabs';
import { hiddenParts, mode, toast } from '../store/ui';
import { namesIn, shared, sharedByName, workOut, type Value } from '../store/variables';
import { sceneOf, type Item, type Scene } from './scene';
import { brokenChecks, checks } from '../checks/store';
import { checkDraft } from '../checks/ui';
import { breaksOf, openChecks, type Broken } from './words';

/**
 * Trying other values of variables before they're set. Everything is worked out on copies by `whatIf`, the same that
 * answers Claude, so nothing of the document is touched until Apply, which is one step to undo.
 */

/** A variable being tried: how it is in the document, and how far its slider goes. */
/** `whole` is one that counts something. */
export interface Row { name: string; own: boolean; value: Value; now: number; lo: number; hi: number; step: number; whole?: boolean }
/** What came out for some values. `scene` is what there is to draw, if anything. With many points the older ones' is `dropped` again. */
export interface Point { key: string; values: Record<string, Value>; result: any; breaks: Broken[]; /** Checks that can't be said to hold. */ open: number; scene: Scene | null; dropped?: boolean; error?: string }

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

export const numberFor = (r: Row, v: Value = tried()[r.name]): number | null => (typeof v === 'number' ? v : v === r.value ? r.now : worked().get(v) ?? null);

// ---- How far a slider goes ----

const nice = (x: number) => { const p = 10 ** Math.floor(Math.log10(x)), m = x / p; return (m >= 5 ? 5 : m >= 2 ? 2 : 1) * p; };
export const snap = (x: number, step: number) => Number((Math.round(x / step) * step).toPrecision(9));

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
function reach(name: string, now: number): Pick<Row, 'lo' | 'hi' | 'step' | 'whole'> {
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
/** Those that can still be added. */
export const others = () => [...(inAssembly() ? [] : ownParameters().map((p) => p.name)), ...shared().map((v) => v.name)].filter((n, i, all) => all.indexOf(n) === i && !rows().some((r) => r.name === n));
/** The same in the order the panel has them, by the folder they're in. */
export function othersByFolder(): { folder: string; names: string[] }[] {
  const out: { folder: string; names: string[] }[] = [], left = new Set(others());
  for (const scope of inAssembly() ? ['shared'] as const : ['own', 'shared'] as const) {
    const items = itemsOf(scope);
    for (const n of namesUnder(items)) {
      if (!left.delete(n)) continue;
      const folder = pathTo(items, n), last = out.at(-1);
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
/** Folders of variables change nothing a preview shows. */
const withoutFolders = (text: string | null) => {
  if (!text?.includes('"variable_folders"')) return text;
  const d = JSON.parse(text);
  delete d.app.variable_folders;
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
  asked.delete(name);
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
  asked.clear();
  also = [];
  times.length = 0;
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
let run: { key: string; stop: AbortController } | null = null;
let timer: ReturnType<typeof setTimeout> | undefined;
/** How long the last few took, to say how long the next will. */
const times: number[] = [];
export const usualTime = () => { knownCount(); const t = [...times].sort((a, b) => a - b); return t.length ? t[t.length >> 1] : 0; };
/** Taking longer than this for one value, a range is only checked when someone asks for it. */
const SLOW = 15_000;
export const slow = () => usualTime() > SLOW;
/** Rows whose range was asked for although it's slow. */
const asked = new Set<string>();
/** Drawings of this many points are kept. Those let go are worked out again if they're wanted. */
const SCENES = 40;

function stop() {
  run?.stop.abort();
  run = null;
  setWorking(null);
}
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
  else if (held) setShown(nearest());
  if (run && run.key !== key) stop();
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
  if (!previewOpen() || run || applying() || searching()) return;
  const key = wanted(), at = known.get(key);
  if (key !== keyOf({}) && (!at || at.dropped)) return void start(changed());
  if (held) return;
  const too = also.find((v) => keyOf(v) !== keyOf({}) && !known.has(keyOf(v)));
  if (too) return void start(too);
  const more = nextToCheck();
  if (more) start(more);
}
async function start(values: Record<string, Value>) {
  if (signature !== signed()) return changedUnderneath();
  const mine = { key: keyOf(values), stop: new AbortController() }, since = performance.now(), of = activeTab()!;
  run = mine;
  const watch: Watch = { signal: mine.stop.signal, was: new Map(), now: new Map(), assemblies: new Map() };
  setWorking({ key: mine.key, values, since, ready: () => watch.now.size });
  const stopped = new Promise<never>((_, no) => mine.stop.signal.addEventListener('abort', () => no(mine.stop.signal.reason)));
  let point: Point;
  try {
    const result = await Promise.race([whatIf(values, of, watch), stopped]);
    if (run !== mine) return;
    times.push(performance.now() - since);
    if (times.length > 7) times.shift();
    point = { key: mine.key, values, result, breaks: breaksOf(result), open: openChecks(result).length, scene: sceneOf(of, watch) };
  } catch (e) {
    if (run !== mine) return;
    point = { key: mine.key, values, result: null, breaks: [], open: 0, scene: null, error: (e as Error).message };
  }
  run = null;
  setWorking(null);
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

/**
 * Those worked out along one row, with the other rows as they stand. How the document is counts as holding, unless it has
 * checks that aren't known to. `open` is one where nothing was seen to break but a check couldn't be looked at.
 */
export interface Mark { at: number; bad: boolean; open: boolean; point: Point }
export function pointsOf(r: Row): Mark[] {
  knownCount();
  const rest = (v: Record<string, Value>) => { const { [r.name]: _, ...x } = v; return keyOf(x); };
  const line = rest(changed());
  const out = [...known.values()].filter((p) => rest(p.values) === line).flatMap((p) => { const at = numberFor(r, p.values[r.name] ?? r.value); return at === null ? [] : [{ at, bad: p.breaks.length > 0 || !!p.error, open: !p.breaks.length && !p.error && p.open > 0, point: p }]; });
  if (line === keyOf({})) {
    const open = checks().filter((c) => c.state === 'stale' || c.state === 'unsure').length;
    out.push({ at: r.now, bad: false, open: open > 0, point: { key: keyOf({}), values: {}, result: null, breaks: [], open, scene: null } });
  }
  return out.sort((a, b) => a.at - b.at).filter((p, i, all) => !i || p.at - all[i - 1].at > r.step / 1000);
}
const MOST = 16;
/** Both ends and round numbers between them, seven to ten in all, those nearest the slider first. */
function plan(r: Row): number[] {
  const from = numberFor(r) ?? r.now;
  const least = (r.hi - r.lo) / 9, ten = 10 ** Math.floor(Math.log10(least)), by = Math.max(r.step, [1, 2, 2.5, 5, 10].map((k) => k * ten).find((x) => x >= least * 0.999)!);
  const all = [r.lo, r.hi];
  // Not right beside an end, which says the same.
  for (let k = Math.ceil(r.lo / by); k * by < r.hi; k++) if (k * by - r.lo > by * 0.3 && r.hi - k * by > by * 0.3) all.push(snap(k * by, r.step));
  return [...new Set(all)].sort((a, b) => Math.abs(a - from) - Math.abs(b - from));
}
/** What's left to check of a row: the evenly spaced ones, and then halving the way between one that holds and one that breaks. */
function left(r: Row): number[] {
  const got = pointsOf(r), missing = plan(r).filter((v) => !got.some((p) => Math.abs(p.at - v) < r.step / 2));
  if (missing.length || got.length >= MOST || slow()) return missing;
  const fine = Math.max(r.step, (r.hi - r.lo) / 60);
  for (let i = 1; i < got.length; i++) {
    const [a, b] = [got[i - 1], got[i]];
    if (a.bad === b.bad || b.at - a.at <= fine * 1.5) continue;
    const mid = snap((a.at + b.at) / 2, r.step);
    if (mid > a.at + r.step / 2 && mid < b.at - r.step / 2) return [mid];
  }
  return [];
}
function nextToCheck(): Record<string, Value> | null {
  const list = [...rows()].sort((a, b) => Number(b.name === touched()) - Number(a.name === touched()));
  for (const r of list) {
    if (slow() && !asked.has(r.name)) continue;
    const at = left(r)[0];
    if (at !== undefined) return { ...changed(), [r.name]: at };
  }
  return null;
}
/** How a row's range stands: what's been checked, and whether more is coming or has to be asked for. */
export function rangeOf(r: Row): { points: ReturnType<typeof pointsOf>; left: number; waits: boolean } {
  const points = pointsOf(r), n = left(r).length;
  return { points, left: n, waits: slow() && !asked.has(r.name) && n > 0 };
}
export function checkRange(name: string) {
  asked.add(name);
  setTouched(name);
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
