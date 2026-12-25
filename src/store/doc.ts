import { batch, createSignal } from 'solid-js';
import { createStore, reconcile } from 'solid-js/store';
import { loadRegions, regionCopySource, type SketchRegion } from '../sketch/regions';
import { engine, EngineCrash, heavyText, listenToEngine, useEngine, type MeshData, type Progress, type ToolResult } from '../engine/client';
import { BIG_TEXT, blobHashes, learnBlobs, pruneBlobs } from '../engine/blobs';
import type { V3 } from '../viewport/math';
import { importRunning, updateImport } from './imports';
import { loadSheetParts, setSheetParts } from './sheetmetal';
import { dismissToast, setSelectedFeature, setSelectedRegions, toast } from './ui';

export interface Step { id: number; name: string; type: string; state: string; error?: string; notes?: string[] }
/** One hole a hole feature made: what a drawing would say of it, and its thread, which isn't modelled. */
export interface HoleInfo { feature: number; number: number; start: V3; direction: V3; callout: string; bore: string; thread?: { size: string; major: number; pitch: number; depth: number | string } }
export interface SolidInfo {
  volume: number; area: number; bounds_min: V3; bounds_max: V3; faces: number; edges: number;
  valid: boolean; shells?: number; holes_through?: number[]; defects?: string[]; touching_points?: number;
}
export interface Parameter { name: string; value: number | string }
export interface FaceInfo { name: string; key: string; surface: string; area: number; center: V3; normal: V3; radius?: number; axis?: { point: V3; direction: V3; zero?: V3 } }
/** A corner, as an extrude's Up to vertex takes it: the faces that meet there. */
export interface VertexRef { faces: string[]; near?: V3; point?: V3 }
export interface EdgeInfo { name: string; select: unknown; length: number; midpoint: V3; start: V3; end: V3; curve: string; radius?: number; body?: string; start_vertex?: VertexRef; end_vertex?: VertexRef }
/**
 * A plane as the kernel's planes_list gives it: Top, Front and Right by their `plane` name, then each plane feature and
 * each sketch by `id`, with where it is, or why it isn't anywhere just now.
 */
export interface PlaneInfo {
  plane?: 'top' | 'front' | 'right';
  id?: number;
  name: string;
  type?: string;
  plane_type?: string;
  position?: number;
  state?: string;
  error?: string;
  origin?: V3;
  normal?: V3;
  x?: V3;
  y?: V3;
}

export class ToolError extends Error {
  /** What the kernel said when it crashed, if it did. */
  constructor(message: string, readonly crash?: string) {
    super(message);
  }
}

const TITLE_KEY = 'schmishape.title';
export const UNTITLED = 'Untitled document';

let warnedFull = false;
export const storage = {
  get(key: string) {
    try { return localStorage.getItem(key); } catch { return null; }
  },
  set(key: string, value: string) {
    try {
      localStorage.setItem(key, value);
      warnedFull = false;
    } catch {
      // With several tabs a full store could lose more than the last change, so it says so, once.
      const mb = value.length / 1e6;
      if (!warnedFull) toast(mb > 2 ? `This Part Studio is ${mb.toFixed(0)} MB, too big for the browser to keep between visits. Save it to a file.` : 'This browser’s storage is full, so changes aren’t being kept. Save your Part Studios to files.', 'error');
      warnedFull = true;
    }
  },
  remove(key: string) {
    try { localStorage.removeItem(key); } catch { /* Then there's nothing to remove. */ }
  },
};

const savedTitle = storage.get(TITLE_KEY);

export const [doc, setDoc] = createStore({
  title: !savedTitle || savedTitle === 'Untitled part' ? UNTITLED : savedTitle,
  parameters: [] as Parameter[],
  features: [] as any[],
  steps: [] as Step[],
  failed: null as string | null,
  notes: [] as string[],
  solid: null as SolidInfo | null,
  rollback: null as number | null,
  env: {} as Record<string, number>,
  /** Every plane and sketch frame, as the history stands at the rollback bar. */
  planes: [] as PlaneInfo[],
  /** What the app keeps with the document: part names and colors, under `parts`, by the kernel's name for each part. */
  app: {} as Record<string, any>,
  ms: 0,
});

export const [mesh, setMesh] = createSignal<MeshData | null>(null, { equals: false });
/** The closed areas each drawn sketch makes, by feature id. */
/**
 * How far out the parts' volume can be, when the kernel says it couldn't measure it closely, as where faces meet nearly
 * tangent along an edge it can only trace. Null when it's good to a millionth.
 */
export const volumeError = (): number | null => {
  for (const n of doc.notes) {
    const m = /^the volume is only good to within ([\d.eE+-]+)/.exec(n);
    if (m) return Number(m[1]);
  }
  return null;
};

/** The holes each hole feature made, by feature id, as the history stands at the rollback bar. */
export const [holes, setHoles] = createSignal<Map<number, HoleInfo[]>>(new Map());
export const [sketchRegions, setSketchRegions] = createSignal<Map<number, SketchRegion[]>>(new Map());
export const [canUndo, setCanUndo] = createSignal(false);
export const [canRedo, setCanRedo] = createSignal(false);
export const [busy, setBusy] = createSignal(false);
export const [booted, setBooted] = createSignal(false);

/** What the kernel last said it was on, during a long call: a STEP import, or opening a document with one in it. */
export const [work, setWork] = createSignal<Progress | null>(null);
const onBusy = (b: boolean) => {
  setBusy(b);
  if (!b) setWork(null);
};
const onProgress = (p: Progress) => {
  setWork(p);
  if (importRunning()) updateImport({ kernel: p });
};

let lastGood = '';
let undoStack: string[] = [];
let redoStack: string[] = [];
let facesCache: FaceInfo[] | null = null;
let edgesCache: EdgeInfo[] | null = null;
let saveTimer = 0;
/** Where the open document autosaves, which depends on the tab. An assembly has no document to keep. */
let saveKey: string | null = null;
export const setAutosaveKey = (key: string | null) => { saveKey = key; };

export const documentText = () => lastGood;
export const isHidden = (f: { name?: string }) => (f.name ?? '').startsWith('~');
export const isSketchFeature = (f: { type?: string }) => f.type === 'constrained_sketch' || f.type === 'sketch';
/** Older documents turned a revolve's sketch with a hidden copy named like `~axis:4`, before revolve took an axis. */
const frameSource = (f: { name?: string }) => {
  const m = /^~axis:(\d+)$/.exec(f.name ?? '');
  return m ? Number(m[1]) : null;
};
/** A feature as feature_edit takes it: what it does, without what names it. */
const opOf = (f: any) => {
  const { id: _i, name: _n, suppressed: _s, ...op } = f;
  return op;
};

/**
 * Older documents used hidden copies of sketches: one per extrude of some of a sketch's regions, and one turned on its
 * side per revolve. The kernel takes both directly now, so each feature goes back to its own sketch and the copies go.
 * The shapes stay the same, and so do the face names, which come from the extrude or revolve.
 */
async function upgradeHiddenCopies() {
  const features: any[] = JSON.parse((await engine.call('document_show', { omit_texts_over: BIG_TEXT })).text).features ?? [];
  const copies = features.filter((f) => regionCopySource(f) !== null || frameSource(f) !== null);
  if (!copies.length) return false;
  const freed = new Set<number>();
  for (const copy of copies) {
    const users = features.filter((f) => f.sketch === copy.id);
    let ok = true;
    for (const user of users) {
      const regions = regionCopySource(copy);
      const edit = regions !== null
        ? { ...opOf(user), sketch: regions, regions: copy.sketch?.picked_regions ?? [] }
        : { ...opOf(user), sketch: frameSource(copy), axis: { point: [0, 0], direction: [0, 1] } };
      ok = (await engine.call('feature_edit', { id: user.id, feature: edit })).ok && ok;
    }
    if (ok) freed.add(copy.id);
  }
  for (const id of freed) await engine.call('feature_delete', { id });
  return true;
}

/**
 * Older documents kept a revolve's axis as numbers, with which line it was in the app's own data. The kernel takes the
 * line itself now, and follows it.
 */
async function upgradeAxes() {
  const features: any[] = JSON.parse((await engine.call('document_show', { omit_texts_over: BIG_TEXT })).text).features ?? [];
  let changed = false;
  for (const f of features) {
    if (f.type !== 'revolve' || typeof f.app?.axis !== 'string') continue;
    const line = Number(/^line:(\d+)$/.exec(f.app.axis)?.[1] ?? NaN);
    const { axis: _, ...app } = f.app;
    const there = features.find((x) => x.id === f.sketch)?.sketch?.entities?.some((e: any) => e.id === line);
    const r = await engine.call('feature_edit', { id: f.id, feature: { ...opOf(f), ...(there ? { axis: { sketch: f.sketch, line } } : {}), app } });
    changed = r.ok || changed;
  }
  return changed;
}

let tail: Promise<unknown> = Promise.resolve();
/** How many changes are waiting their turn behind the one being worked on, for the status bar to say. */
export const [waiting, setWaiting] = createSignal(0);
/** Calls that belong together stay together, whatever else the UI asks for meanwhile. */
export function serial<T>(fn: () => Promise<T>): Promise<T> {
  setWaiting((n) => n + 1);
  const go = () => {
    setWaiting((n) => n - 1);
    return fn();
  };
  const run = tail.then(go, go);
  tail = run.catch(() => {});
  return run;
}

function readSummary(text: string) {
  const i = text.indexOf('{');
  if (i < 0) return null;
  try {
    const v = JSON.parse(text.slice(i));
    return v && Array.isArray(v.features) ? v : null;
  } catch {
    return null;
  }
}

/**
 * Takes a feature the kernel just added straight back out, inside a `mutate` callback, so the page, which never saw it,
 * is right as it stands. The model is rebuilt to the bar again, as the picking lists come from it.
 */
export async function unaddInKernel(id: number) {
  await engine.call('feature_delete', { id });
  await engine.call('rebuild', rollbackArgs());
}

function rollbackArgs() {
  return doc.rollback !== null ? { upto: doc.rollback } : {};
}

const GONE_REGION = 'A sketch region this used is gone, because its sketch changed. Edit this feature to pick its regions again.';
/** The kernel names a region that's gone by its id, which means nothing on screen. */
function plainRegionErrors(features: any[], summary: any) {
  for (const step of summary?.features ?? []) {
    if (!/picked region \S+ isn't in sketch/.test(step.error ?? '')) continue;
    step.error = GONE_REGION;
    const f = features.find((x) => x.id === step.id);
    if (summary.failed && f) summary.failed = `${f.name}: ${GONE_REGION}`;
  }
}

/** Top, Front and Right, as the kernel places them. */
let basePlanes: PlaneInfo[] | null = null;

async function syncFrom(r: ToolResult | null, t0: number, known?: ToolResult): Promise<void> {
  // An imported file's text stays in the kernel and in the blob store: the page keeps a document without it, so an
  // edit after importing a 114 MB file doesn't copy it back, nor into each step of undo.
  const shown = known ?? (await engine.call('document_show', { omit_texts_over: BIG_TEXT }));
  await learnBlobs(shown.text, async () => (await engine.call('document_show')).text);
  lastGood = shown.text;
  const parsed = JSON.parse(shown.text);
  let rollback = doc.rollback;
  if (rollback !== null && rollback >= parsed.features.length - 1) rollback = null;
  if (rollback !== doc.rollback) setDoc('rollback', rollback);
  let summary = r && rollback === null ? readSummary(r.text) : null;
  if (!summary) summary = readSummary((await engine.call('rebuild', rollbackArgs())).text);
  plainRegionErrors(parsed.features ?? [], summary);
  const env = await engine.env();
  const regions = await loadRegions(parsed.features ?? [], env);
  // Without plane features or sketches the list is only Top, Front and Right, which never move. Listing them builds the
  // model again, which with a large import is a second's wait on every change.
  const placed = (parsed.features ?? []).some((f: any) => f.type === 'plane' || isSketchFeature(f));
  const listed = !placed && basePlanes ? { ok: true, text: JSON.stringify(basePlanes) } : await engine.call('planes_list', rollbackArgs());
  const holeMap = new Map<number, HoleInfo[]>();
  if ((parsed.features ?? []).some((f: any) => f.type === 'hole' && !f.suppressed)) {
    const h = await engine.call('holes_list', rollbackArgs());
    if (h.ok) for (const x of JSON.parse(h.text) as HoleInfo[]) holeMap.set(x.feature, [...(holeMap.get(x.feature) ?? []), x]);
  }
  const planes: PlaneInfo[] = listed.ok ? JSON.parse(listed.text) : [];
  if (listed.ok && !basePlanes) basePlanes = planes.filter((p) => p.plane);
  const m = await engine.mesh(rollback);
  const sheets = await loadSheetParts(parsed.features ?? [], m.parts ?? [], rollback);
  facesCache = null;
  edgesCache = null;
  batch(() => {
    setDoc('parameters', reconcile(parsed.parameters ?? []));
    setDoc('app', reconcile(parsed.app && typeof parsed.app === 'object' ? parsed.app : {}));
    setDoc('features', reconcile(parsed.features ?? [], { key: 'id' }));
    setDoc('steps', reconcile(summary?.features ?? [], { key: 'id' }));
    setDoc('failed', summary?.failed ? String(summary.failed).replace(/invalid (input|profile): /i, '') : null);
    setDoc('notes', summary?.notes ?? []);
    setDoc('solid', reconcile(summary?.solid ?? null) as any);
    setDoc('env', reconcile(env));
    setDoc('planes', reconcile(planes));
    setDoc('ms', Math.round(performance.now() - t0));
    setSketchRegions(regions);
    setHoles(holeMap);
    setSheetParts(sheets);
    // The engine hands back the mesh the page has when nothing in it changed, so the view isn't sent it again.
    if (m !== mesh()) setMesh(m);
  });
  if (m.error) toast(`The solid couldn't be meshed: ${m.error}`, 'error');
  clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => { if (saveKey) storage.set(saveKey, lastGood); }, 400);
}

/**
 * The last good document with one feature suppressed, or null when it's not there or already off. Stopping a rebuild
 * that's stuck on one feature, such as a large import, would otherwise only build it all over again.
 */
function suppressedIn(text: string, id: number): string | null {
  try {
    const d = JSON.parse(text);
    const f = (d.features ?? []).find((x: any) => x.id === id || String(x.id) === String(id));
    if (!f || f.suppressed) return null;
    f.suppressed = true;
    return JSON.stringify(d, null, 2);
  } catch {
    return null;
  }
}

/** The feature the kernel was building when Stop was pressed, if it said. */
let stoppedOn: number | null = null;
/** The text a `document_open` in flight is opening. A stop then is handled where it was called, not by `restore`. */
let opening: string | null = null;

/** A feature in a document whose text was kept apart for its size: an import, the one thing slow to open. */
function bigImportIn(text: string): number | null {
  try {
    const kept = ((JSON.parse(text).features ?? []) as any[]).filter((x) => !x.suppressed && x.text && typeof x.text === 'object' && typeof x.text.sha256 === 'string');
    // The largest, which is the likeliest to be too much.
    const f = kept.sort((a, b) => (Number(b.text.bytes) || 0) - (Number(a.text.bytes) || 0))[0];
    return f ? Number(f.id) : null;
  } catch {
    return null;
  }
}

const stoppedWords = (name: string) => `Stopped. ${name} is suppressed, so the rest of the model can be worked on. Unsuppress it to build it again.`;

/** Restores in a row that crashed too, as opening a large import that runs out of memory would, each time. */
let failedRestores = 0;

async function restore() {
  await engine.ready;
  failedRestores++;
  try {
    await restoreOnce(failedRestores - 1);
    failedRestores = 0;
  } catch (e) {
    // A crash restores again by itself. Anything else ends it here.
    if (!(e instanceof EngineCrash)) failedRestores = 0;
    throw e;
  }
}

async function restoreOnce(failed: number) {
  // The same thing isn't tried over and over: once with a large import left off, then empty, with what was kept aside.
  if (failed >= 2) {
    const held = lastGood;
    setAsideAutosave();
    await engine.call('document_new');
    if (held) pushUndo(held);
    await syncFrom(null, performance.now());
    toast('The model couldn’t be opened again after the kernel crashed, so this Part Studio is empty for now. Undo brings it back to try again.', 'error');
    return;
  }
  const big = failed === 1 && lastGood ? bigImportIn(lastGood) : null;
  const on = stoppedOn ?? big;
  const stopped = stoppedOn !== null;
  stoppedOn = null;
  const off = on !== null && lastGood ? suppressedIn(lastGood, on) : null;
  if (off) {
    const name = doc.features.find((f) => f.id === on)?.name ?? 'The feature it was on';
    await engine.call('document_open', { text: off });
    pushUndo(lastGood);
    await syncFrom(null, performance.now());
    if (stopped) toast(stoppedWords(name), 'info');
    else toast(`${name} is suppressed: building it crashed the kernel again. Unsuppress it to try once more.`, 'error');
    return;
  }
  if (lastGood) await engine.call('document_open', { text: lastGood });
  else await engine.call('document_new');
  await syncFrom(null, performance.now());
}

// A crash or a stop can come from any call, including the sketch solver, and either one empties the kernel.
const onCrash = (message: string) => {
  // A stop while opening a document is taken care of by the open that was stopped.
  if (message === 'Stopped' && opening !== null) return;
  // A restore that crashes is followed by another, which tries less.
  void serial(restore).catch((e) => { if (!(e instanceof EngineCrash)) toast(`The model couldn't be restored. ${(e as Error).message}`, 'error'); });
  // An import says what happened in its own card.
  if (message !== 'Stopped' && !importRunning()) toast(`The kernel crashed, so the model went back to its last good state. ${message}`, 'error');
};
listenToEngine({ busy: onBusy, progress: onProgress, crash: onCrash });

/** The kernel's words, without the category it files them under. */
export function tidyError(text: string) {
  const t = text.replace(/^invalid (input|profile): /i, '');
  return t.charAt(0).toUpperCase() + t.slice(1);
}

/**
 * Runs a tool that changes the document, then brings the UI up to date. `called` sees the kernel's answer before that:
 * it can say how things are going, or take the change back in the kernel and throw, and then nothing on the page moves.
 */
export function mutate(tool: string, args: object = {}, called?: (r: ToolResult) => void | Promise<void>): Promise<ToolResult> {
  return serial(() => mutateNow(tool, args, called));
}

/**
 * One step of bringing the kernel's document to another text, as a tool call. `rebuilds` when the tool says how the build
 * went. `adds` is the id a feature had, put back under the id the kernel gives it now.
 */
interface Change { tool: string; args: object; rebuilds: boolean; adds?: number; suppress?: boolean }
const sameJson = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
/** A document as it reads for comparing: the next free id isn't part of what it is. */
const comparable = (d: any) => {
  const { next_id: _n, ...rest } = d;
  return JSON.stringify(rest);
};

/**
 * The tool calls that make the document `from` into `to`, or null when that takes something only opening it can do.
 * Undo, redo and cancelling a dialog go between documents a step or two apart, and opening one builds every feature
 * again, which with a large import takes minutes. These calls build only what changed. A feature that comes back, as
 * redo puts one back, gets a new id from the kernel, so that's done only when nothing else names it.
 */
function stepsBetween(fromText: string, toText: string): Change[] | null {
  let from: any, to: any;
  try {
    from = JSON.parse(fromText);
    to = JSON.parse(toText);
  } catch {
    return null;
  }
  if (from.format !== to.format || from.version !== to.version || from.units !== to.units) return null;
  const was: any[] = from.features ?? [];
  const will: any[] = to.features ?? [];
  const wasById = new Map(was.map((f) => [f.id, f]));
  const added = will.filter((f) => !wasById.has(f.id));
  // A large text the page keeps apart can't be sent back in an add. Opening the document puts it back instead, and the
  // kernel still has what it built.
  if (added.some((f) => blobHashes(JSON.stringify(f)).length)) return null;
  const steps: Change[] = [];
  // Variables first, as features may use new ones. Those that go, go last, once nothing uses them.
  const wasParams: any[] = from.parameters ?? [];
  const willParams: any[] = to.parameters ?? [];
  const order = wasParams.map((p) => p.name).filter((n) => willParams.some((p) => p.name === n));
  for (const p of willParams) if (!order.includes(p.name)) order.push(p.name);
  if (!sameJson(order, willParams.map((p) => p.name))) return null;
  for (const p of willParams) {
    const old = wasParams.find((x) => x.name === p.name);
    if (!old || !sameJson(old.value, p.value)) steps.push({ tool: 'parameter_set', args: { name: p.name, value: p.value }, rebuilds: true });
  }
  // Later features first, as one may use an earlier one that goes too.
  const keep = new Set(will.map((f) => f.id));
  for (const f of [...was].reverse()) if (!keep.has(f.id)) steps.push({ tool: 'feature_delete', args: { id: f.id }, rebuilds: true });
  // Those that stay into order from the top, which is always allowed: whatever a feature uses is above it in the end,
  // and so already in place.
  const staying = will.filter((f) => wasById.has(f.id));
  const now = was.filter((f) => keep.has(f.id)).map((f) => f.id);
  staying.forEach((f, i) => {
    if (now[i] === f.id) return;
    now.splice(now.indexOf(f.id), 1);
    now.splice(i, 0, f.id);
    steps.push({ tool: 'feature_move', args: { id: f.id, position: i }, rebuilds: true });
  });
  // Then those that come back, each where it goes and under the id it had, from the top, so all above it are in place.
  // The kernel still has what it built for one deleted lately.
  will.forEach((f, i) => {
    if (wasById.has(f.id)) return;
    const { app, ...op } = opOf(f);
    steps.push({ tool: 'feature_add', args: { feature: { ...op, ...(app === undefined ? {} : { app }) }, name: f.name, position: i, id: f.id }, rebuilds: true, adds: f.id, suppress: !!f.suppressed });
  });
  for (const f of staying) {
    const old = wasById.get(f.id);
    if (old.name !== f.name) steps.push({ tool: 'feature_rename', args: { id: f.id, name: f.name }, rebuilds: false });
    const { app: oldApp, ...oldOp } = opOf(old);
    const { app: newApp, ...newOp } = opOf(f);
    if (!sameJson(oldOp, newOp)) {
      // An edit keeps the parts it doesn't mention, so going back to all of them says so.
      steps.push({ tool: 'feature_edit', args: { id: f.id, feature: { ...newOp, ...(newOp.bodies ? {} : { bodies: [] }) } }, rebuilds: true });
    }
    if (!sameJson(oldApp, newApp)) steps.push({ tool: 'app_set', args: newApp === undefined ? { id: f.id } : { id: f.id, app: newApp }, rebuilds: false });
    if (!!old.suppressed !== !!f.suppressed) steps.push({ tool: 'feature_suppress', args: { id: f.id, suppressed: !!f.suppressed }, rebuilds: true });
  }
  for (const p of wasParams) if (!willParams.some((x) => x.name === p.name)) steps.push({ tool: 'parameter_remove', args: { name: p.name }, rebuilds: false });
  if (!sameJson(from.app, to.app)) steps.push({ tool: 'app_set', args: to.app === undefined ? {} : { app: to.app }, rebuilds: false });
  return steps;
}

/**
 * Brings the document to a text it was a moment ago, as undo, redo and cancelling a dialog do. It changes only what
 * differs, so what's built stays built, and opens the text whole only when that can't be done or doesn't come out the same.
 */
export function returnTo(text: string): Promise<ToolResult> {
  return serial(() => returnNow(text));
}

async function returnNow(text: string): Promise<ToolResult> {
  if (lastGood && text === lastGood) {
    setSelectedFeature(null);
    setSelectedRegions(null);
    await syncFrom(null, performance.now());
    return { ok: true, text: '', content: [] };
  }
  // Each step builds what it changed and all after it, so many of them, as a configuration that sets every variable, take
  // longer than opening it, where the kernel builds only what differs.
  const found = lastGood ? stepsBetween(lastGood, text) : null;
  const steps = found && found.filter((s) => s.rebuilds).length <= 12 ? found : null;
  if (steps) {
    const t0 = performance.now();
    let last: ToolResult | null = null;
    let ok = true;
    const call = async (tool: string, args: object) => {
      try {
        return await engine.call(tool, args);
      } catch (e) {
        if (e instanceof EngineCrash) throw new ToolError(e.message === 'Stopped' ? 'Stopped. The model is back to its last good state.' : 'The kernel crashed on this step, so that change was undone.', e.message);
        throw e;
      }
    };
    for (const s of steps) {
      let r = await call(s.tool, s.args);
      if (r.ok && s.adds !== undefined) {
        const id = Number(/\(id (\d+)\)/.exec(r.text)?.[1]);
        // It comes back under the id it had, or not at all.
        if (id !== s.adds) ok = false;
        else if (s.suppress) r = await call('feature_suppress', { id, suppressed: true });
      }
      if (!r.ok || !ok) {
        ok = false;
        break;
      }
      // A summary is only good if nothing changed after it.
      last = s.rebuilds ? r : null;
    }
    if (ok) {
      const shown = await engine.call('document_show', { omit_texts_over: BIG_TEXT });
      try {
        const expected = JSON.parse(text);
        if (comparable(JSON.parse(shown.text)) === comparable(expected)) {
          // As opening it would: what was selected may be gone.
          setSelectedFeature(null);
          setSelectedRegions(null);
          await syncFrom(last, t0, shown);
          return last ?? shown;
        }
      } catch {
        // Then it's opened whole, below.
      }
    }
  }
  return mutateNow('document_open', { text });
}

async function mutateNow(tool: string, args: object = {}, called?: (r: ToolResult) => void | Promise<void>): Promise<ToolResult> {
  {
    const t0 = performance.now();
    try {
      const deleting = tool === 'feature_delete' ? doc.features.findIndex((f) => f.id === (args as { id: number }).id) : -1;
      let notice: number | null = null;
      let slow = 0;
      if (tool === 'document_open') {
        const text = typeof (args as { text?: unknown }).text === 'string' ? (args as { text: string }).text : '';
        opening = text;
        // Building a large import again takes minutes, where the kernel has it built already it's moments, so this is
        // said only once it's taking a while. Stop rebuild does it too, but it isn't plain that it can.
        if (heavyText(text)) {
          slow = window.setTimeout(() => {
            if (opening === text && !engine.quickOpen) notice = toast('This Part Studio has a large import, which takes a few minutes to build.', 'info', { label: 'Open without it', run: () => { if (opening !== null) stopEngine(); } }, true);
          }, 3000);
        }
      }
      let r: ToolResult;
      try {
        r = await engine.call(tool, args);
      } finally {
        opening = null;
        clearTimeout(slow);
        if (notice !== null) dismissToast(notice);
      }
      if (!r.ok) throw new ToolError(tidyError(r.text));
      await called?.(r);
      // Adding at the rollback bar moves the bar past the new feature, and deleting above it keeps it where it was.
      if (tool === 'feature_add' && doc.rollback !== null && ((args as { position?: number }).position ?? Infinity) <= doc.rollback + 1) setDoc('rollback', doc.rollback + 1);
      if (deleting >= 0 && doc.rollback !== null && deleting <= doc.rollback) setDoc('rollback', Math.max(doc.rollback - 1, 0));
      if (tool === 'document_new' || tool === 'document_open') {
        setSelectedFeature(null);
        setSelectedRegions(null);
      }
      const upgraded = tool === 'document_open' && [await upgradeHiddenCopies(), await upgradeAxes()].some(Boolean);
      await syncFrom(upgraded ? null : r, t0);
      return r;
    } catch (e) {
      // Stopped while opening, which a large import makes slow: open it again with the feature it was on suppressed.
      const text = (args as { text?: unknown }).text;
      if (e instanceof EngineCrash && e.message === 'Stopped' && tool === 'document_open' && typeof text === 'string') {
        const on = stoppedOn ?? bigImportIn(text);
        stoppedOn = null;
        const off = on !== null ? suppressedIn(text, on) : null;
        if (off) {
          await engine.ready;
          const r = await engine.call('document_open', { text: off });
          if (r.ok) {
            setSelectedFeature(null);
            setSelectedRegions(null);
            await syncFrom(r, t0);
            const f = JSON.parse(off).features.find((x: any) => String(x.id) === String(on));
            toast(stoppedWords(f?.name ?? 'The feature it was on'), 'info');
            return r;
          }
        }
      }
      if (e instanceof EngineCrash) throw new ToolError(e.message === 'Stopped' ? 'Stopped. The model is back to its last good state.' : 'The kernel crashed on this step, so that change was undone.', e.message);
      throw e;
    }
  }
}

export function pushUndo(before: string) {
  undoStack.push(before);
  if (undoStack.length > 200) undoStack.shift();
  redoStack = [];
  setCanUndo(true);
  setCanRedo(false);
}

/** A change with its own undo step. */
export async function commit(tool: string, args: object = {}) {
  const before = lastGood;
  const r = await mutate(tool, args);
  pushUndo(before);
  return r;
}

/**
 * Sets several variables as one change to undo, in whatever order lets them use each other. If one can't be set, none is,
 * and the reason is thrown.
 */
export async function setParameters(values: Record<string, number | string>): Promise<ToolResult | null> {
  const now = new Map(doc.parameters.map((p) => [p.name, String(p.value)]));
  let left = Object.entries(values).filter(([name, value]) => now.get(name) !== String(value));
  if (!left.length) return null;
  const before = lastGood;
  const done = await serial(async () => {
    const t0 = performance.now();
    let last: ToolResult | null = null;
    try {
      while (left.length) {
        const refused: typeof left = [];
        let why = '';
        for (const [name, value] of left) {
          const r = await engine.call('parameter_set', { name, value });
          if (r.ok) last = r;
          else {
            refused.push([name, value]);
            why ||= `${name}: ${tidyError(r.text)}`;
          }
        }
        if (refused.length === left.length) {
          // Those that went in come out again. The page has to know of them for that.
          if (last) {
            await syncFrom(null, t0);
            await returnNow(before);
          }
          throw new ToolError(why);
        }
        left = refused;
      }
    } catch (e) {
      if (e instanceof EngineCrash) throw new ToolError(e.message === 'Stopped' ? 'Stopped. The model is back to its last good state.' : 'The kernel crashed on this step, so that change was undone.', e.message);
      throw e;
    }
    await syncFrom(last, t0);
    return last;
  });
  pushUndo(before);
  return done;
}

/**
 * Configurations, as Onshape's: named sets of the variables' values, kept in the document's app data. Choosing one sets
 * every variable it names, as one change to undo.
 */
export interface Configuration { name: string; values: Record<string, number | string> }
export const configurations = (): Configuration[] => (Array.isArray(doc.app?.configurations) ? doc.app.configurations : []);
export const activeConfiguration = (): string | null => (typeof doc.app?.configuration === 'string' ? doc.app.configuration : null);

/** The document's app data with some keys set, and those given as undefined or empty taken out. */
export function appWith(patch: Record<string, unknown>) {
  const app = JSON.parse(JSON.stringify(doc.app ?? {}));
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined || (Array.isArray(v) && !v.length)) delete app[k];
    else app[k] = v;
  }
  return Object.keys(app).length ? { app } : {};
}

/** Keeps the variables' values as they are now, under a name, replacing one of that name. */
export async function saveConfiguration(name: string) {
  const values = Object.fromEntries(doc.parameters.map((p) => [p.name, p.value]));
  const list = configurations().filter((c) => c.name !== name);
  await commit('app_set', appWith({ configurations: [...list, { name, values }], configuration: name }));
}

export async function deleteConfiguration(name: string) {
  const list = configurations().filter((c) => c.name !== name);
  await commit('app_set', appWith({ configurations: list, configuration: activeConfiguration() === name ? undefined : activeConfiguration() ?? undefined }));
}

export async function applyConfiguration(name: string) {
  const c = configurations().find((x) => x.name === name);
  if (!c) return;
  const before = lastGood;
  for (const [param, value] of Object.entries(c.values)) {
    const now = doc.parameters.find((p) => p.name === param);
    if (!now || String(now.value) !== String(value)) await mutate('parameter_set', { name: param, value });
  }
  await mutate('app_set', appWith({ configuration: name }));
  pushUndo(before);
}

async function openText(text: string) {
  await returnTo(text);
}

export async function undo() {
  const text = undoStack.pop();
  if (text === undefined) return;
  redoStack.push(lastGood);
  setCanUndo(undoStack.length > 0);
  setCanRedo(true);
  await openText(text);
}

export async function redo() {
  const text = redoStack.pop();
  if (text === undefined) return;
  undoStack.push(lastGood);
  setCanUndo(true);
  setCanRedo(redoStack.length > 0);
  await openText(text);
}

/** Writes the autosave now, for when the page is about to go away. */
export function flushAutosave() {
  clearTimeout(saveTimer);
  if (lastGood && saveKey) storage.set(saveKey, lastGood);
}
// A change made just before the page is closed or reloaded would otherwise wait for a timer that never fires.
window.addEventListener('pagehide', () => flushAutosave());

/** Sets aside whatever is autosaved for this tab, so the next load starts clean even if the saved part is what breaks. */
export function setAsideAutosave() {
  if (!saveKey) return;
  const saved = storage.get(saveKey);
  if (saved) storage.set(`${saveKey}.unopened`, saved);
  storage.remove(saveKey);
}

/** What a tab has to remember about its document while another tab is open. */
export interface DocMemory { text: string | null; rollback: number | null; undo: string[]; redo: string[] }
export const rememberDoc = (): DocMemory => ({ text: lastGood, rollback: doc.rollback, undo: undoStack, redo: redoStack });

/** Replaces the open document with a tab's. If it can't be read this throws, and the kernel keeps what it had. */
export async function showDoc(m: DocMemory, tab?: string) {
  setDoc('rollback', m.rollback);
  await serial(async () => {
    // The tab's own engine, if it's been kept, still has its document built: only what changed since is done again.
    const held = tab !== undefined ? useEngine(tab, lastGood || null).text : null;
    if (held !== null && m.text) {
      lastGood = held;
      await returnNow(m.text);
    } else await mutateNow(m.text ? 'document_open' : 'document_new', m.text ? { text: m.text } : {});
  });
  undoStack = m.undo;
  redoStack = m.redo;
  setCanUndo(undoStack.length > 0);
  setCanRedo(redoStack.length > 0);
}

export function setTitle(title: string) {
  setDoc('title', title);
  storage.set(TITLE_KEY, title);
}

async function rollTo(index: number | null) {
  const value = index !== null && index >= doc.features.length - 1 ? null : index;
  if (value === doc.rollback) return;
  const t0 = performance.now();
  setDoc('rollback', value);
  await syncFrom(null, t0);
}

export const setRollback = (index: number | null) => serial(() => rollTo(index));

/** Where the rollback bar is, by feature as well as position, while editing takes it somewhere else for a moment. */
export interface HeldBar { index: number | null; feature: number | null }
export const holdBar = (): HeldBar => ({ index: doc.rollback, feature: doc.rollback === null ? null : doc.features[doc.rollback]?.id ?? null });

/** Puts the bar back on the feature it was on. Hidden sketches coming and going may have moved that feature's position. */
export const returnBar = (held: HeldBar) => serial(() => {
  if (held.index === null) return rollTo(null);
  const at = doc.features.findIndex((f) => f.id === held.feature);
  return rollTo(at >= 0 ? at : held.index);
});

export function stopEngine() {
  stoppedOn = work()?.feature ?? null;
  engine.stop();
}

export async function faceList(): Promise<FaceInfo[]> {
  if (facesCache) return facesCache;
  return serial(async () => {
    const r = await engine.call('faces_list');
    return (facesCache = r.ok ? JSON.parse(r.text) : []);
  });
}

export async function edgeList(): Promise<EdgeInfo[]> {
  if (edgesCache) return edgesCache;
  return serial(async () => {
    const r = await engine.call('edges_list');
    return (edgesCache = r.ok ? JSON.parse(r.text) : []);
  });
}

/** The model as it stood at one point in the history, to pick from. */
export function snapshotAt(upto: number | null) {
  return serial(async () => {
    await engine.call('rebuild', upto !== null ? { upto } : {});
    const faces = await engine.call('faces_list');
    const edges = await engine.call('edges_list');
    const m = await engine.mesh(upto);
    await engine.call('rebuild', rollbackArgs());
    return {
      faces: (faces.ok ? JSON.parse(faces.text) : []) as FaceInfo[],
      edges: (edges.ok ? JSON.parse(edges.text) : []) as EdgeInfo[],
      mesh: m,
    };
  });
}

export const insertPosition = () => (doc.rollback === null ? doc.features.length : doc.rollback + 1);

/** The first unused number for a feature name, like "Sketch 3". */
export function nextName(prefix: string) {
  let n = 1;
  const names = new Set(doc.features.map((f) => f.name));
  while (names.has(`${prefix} ${n}`)) n++;
  return `${prefix} ${n}`;
}

export function numberOr(text: string): number | string {
  const t = text.trim();
  if (t !== '' && Number.isFinite(Number(t))) return Number(t);
  return t;
}

export async function boot() {
  await engine.ready;
  const saved = saveKey ? storage.get(saveKey) : null;
  try {
    if (saved) await mutate('document_open', { text: saved });
    else await mutate('document_new');
  } catch (e) {
    // Keep what was saved: a new document's autosave would otherwise overwrite it.
    if (saved) storage.set(`${saveKey}.unopened`, saved);
    toast(`The saved model couldn't be opened, so this is a new one. ${(e as Error).message}`, 'error');
    await mutate('document_new');
  }
  setBooted(true);
  // Imported files that no kept document names any more, such as one whose Part Studio was deleted.
  const kept: (string | null)[] = [];
  try {
    for (let i = 0; i < localStorage.length; i++) kept.push(storage.get(localStorage.key(i) ?? ''));
    // Versions name imports too. They're loaded late, as versions use this file.
    void import('./versions').then((v) => v.versionTexts()).then((texts) => pruneBlobs([...kept, ...texts]));
  } catch {
    // Without storage there's nothing kept to prune.
  }
}

/** How a part looks in the list and the view: a name of its own, and a color, as `#rrggbb`. */
export interface PartLook { name?: string; color?: string; material?: string }
export const partLooks = (): Record<string, PartLook> => (doc.app?.parts && typeof doc.app.parts === 'object' ? doc.app.parts : {});

/**
 * Names or colors a part. It's kept in the document's own app data, by the kernel's name for the part, which never
 * changes, so it saves with the file and an AI reading the document sees it too. Empty values go back to the default.
 */
export async function setPartLook(body: string, patch: PartLook) {
  const app = JSON.parse(JSON.stringify(doc.app ?? {}));
  const parts: Record<string, PartLook> = app.parts && typeof app.parts === 'object' ? app.parts : {};
  const look: PartLook = { ...parts[body], ...patch };
  for (const k of Object.keys(look) as (keyof PartLook)[]) if (!look[k]) delete look[k];
  if (Object.keys(look).length) parts[body] = look;
  else delete parts[body];
  if (Object.keys(parts).length) app.parts = parts;
  else delete app.parts;
  await commit('app_set', Object.keys(app).length ? { app } : {});
}

/** Gives parts a material, by its name, or takes it away, as one change. */
export async function setPartsMaterial(bodies: string[], material: string | null) {
  const app = JSON.parse(JSON.stringify(doc.app ?? {}));
  const parts: Record<string, PartLook> = app.parts && typeof app.parts === 'object' ? app.parts : {};
  for (const body of bodies) {
    const look: PartLook = { ...parts[body] };
    if (material) look.material = material;
    else delete look.material;
    if (Object.keys(look).length) parts[body] = look;
    else delete parts[body];
  }
  if (Object.keys(parts).length) app.parts = parts;
  else delete app.parts;
  await commit('app_set', Object.keys(app).length ? { app } : {});
}

export async function deleteFeature(id: number) {
  const before = lastGood;
  const f = doc.features.find((x) => x.id === id);
  // The kernel would refuse a sketch in use too, but it says so by id.
  const takesFrom = (x: any) => x.sketch === id || (Array.isArray(x.sections) && x.sections.some((s: any) => s === id || s?.sketch === id)) || (Array.isArray(x.regions) && x.regions.some((r: any) => r?.sketch === id));
  const users = doc.features.filter((x) => x.id !== id && takesFrom(x)).map((x) => x.name);
  if (users.length) throw new ToolError(`${f?.name} can't be deleted while ${users.join(', ')} ${users.length === 1 ? 'uses' : 'use'} it.`);
  try {
    // The kernel keeps what it built for the last few deleted, so undoing this puts it back at once, a large import too.
    await mutate('feature_delete', { id });
  } catch (e) {
    // The kernel names features by id, as in "f2 can't be deleted while f3 refer to it".
    const named = (e as Error).message.replace(/\b[fF](\d+)\b/g, (all, n) => doc.features.find((x) => x.id === Number(n))?.name ?? all);
    throw new ToolError(named.replace(/ while (.+) refer to it/, (_, who) => ` while ${who} ${who.includes(',') ? 'use' : 'uses'} it`) + (/\.$/.test(named) ? '' : '.'));
  }
  pushUndo(before);
}

/** Deletes parts with a Delete part feature, as pressing Delete with parts selected does in Onshape. Undo takes it back. */
export async function deleteParts(bodies: string[]) {
  const before = lastGood;
  await mutate('feature_add', { feature: { type: 'delete_bodies', bodies }, name: nextName('Delete part'), position: insertPosition() });
  pushUndo(before);
}

/** The kernel names features by id. On screen they go by their names. */
const byName =(text: string) => text.replace(/\b[fF](\d+)\b/g, (all, n) => doc.features.find((x) => x.id === Number(n))?.name ?? all);

/**
 * Moves a feature to another place in the history, as dragging it in Onshape's list does. The kernel refuses a move that
 * would put something before what it uses, and says which.
 */
export async function moveFeature(id: number, position: number) {
  const from = doc.features.findIndex((x) => x.id === id);
  if (from < 0 || from === position) return;
  const before = lastGood;
  try {
    await mutate('feature_move', { id, position });
  } catch (e) {
    // "moving f1 there would put f2 before f1, which it refers to": f2 uses f1.
    const m = /moving (f\d+) there would put (f\d+) before (f\d+), which it refers to/i.exec((e as Error).message);
    if (!m) throw new ToolError(byName((e as Error).message));
    const [, moved, user, used] = m;
    throw new ToolError(moved === user ? `${byName(user)} can’t go above ${byName(used)}, which it uses.` : `${byName(used)} can’t go below ${byName(user)}, which uses it.`);
  }
  pushUndo(before);
}

/** Turns a feature off or on. */
export async function setSuppressed(id: number, suppressed: boolean) {
  const before = lastGood;
  await mutate('feature_suppress', { id, suppressed });
  pushUndo(before);
}
