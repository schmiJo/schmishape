import { onMeasuring } from '../engine/measuring';
import { desktop } from '../desktop';
import { batch, createSignal } from 'solid-js';
import { createStore, reconcile } from 'solid-js/store';
import { sketchesCut } from '../sketch/cuts';
import { leftOver, madeFromSketch, opened, openedWords, outside, roundThem } from '../sketch/opened';
import { areaWork, seekSaved, changesSince, followPicks, loadRegions, putSolved, regionCopySource, type Cutting, type PickedAreas, type RegionPick, type SketchRegion } from '../sketch/regions';
import { BrokenOff, engine, EngineCrash, engineTab, heavyText, heldEngine, listenToEngine, replaceEngine, useEngine, type Engine, type MeshData, type Progress, type ToolResult } from '../engine/client';
import { carried, without } from './beside';
import { BIG_TEXT, blobHashes, learnBlobs, pruneBlobs } from '../engine/blobs';
import { copiesFeatures, copiesToFollow, scopeToGive } from '../features/copies';
import type { OwnMass } from '../features/mass';
import { faultText } from '../text/query';
import { namesOf } from '../text/write';
import type { V3 } from '../viewport/math';
import type { LastShape } from './last';
import { importRunning, updateImport } from './imports';
import { fromStl, soften } from '../viewport/soft';
import { loadSheetParts, setSheetParts, sheetParts, type SheetPart } from './sheetmetal';
import { dismissToast, selection, setHiddenParts, selectedFeature, setSelectedFeature, setSelection, setSelectedRegions, toast, toasts } from './ui';
import { plainUnits, withoutUnits } from './units';
import { placeIn, plainWords } from './kernelWords';
import { readItems, sameItems, type Item } from './folders';
import { eachExpression, FOLDERS_KEY, foldersAfter, isAside, NOTES_KEY, notesAfter, notesFrom, readNotes, setSharedNotes, sharedNotes, type Notes, readFolders, setSharedFolders, sharedFolders, applied, appNaming, assemblies, copiesIn, evaluate, inverse, isRename, madeCopy, namesUsed, ownUsesCopies, pushStep, readShared, renamed, renameSteps, SHARED_KEY, setShared, shared, sharedByName, studios, undoStacks, unusedCopies, upToDate, usersOf, type Shared, type SharedOp, type UndoStep, type Value } from './variables';

export interface Step {
  id: number; name: string; type: string; state: string; error?: string; notes?: string[];
  /** What a pick that's a question found, where that won't do. */
  query_fault?: any;
  /** It left the parts as they were, such as a cut into the air, and this says so. */
  idle?: string;
}
/** One hole a hole feature made: what a drawing would say of it, and its thread, which isn't modelled. */
export interface HoleInfo { feature: number; number: number; start: V3; direction: V3; callout: string; bore: string; thread?: { size: string; major: number; pitch: number; depth: number | string } }
export interface BodyInfo { body: string; volume?: number; area?: number; box_min: V3; box_max: V3 }
export interface SolidInfo {
  /** Not there while they're still being worked out, which is after everything else. */
  volume?: number; area?: number; bounds_min: V3; bounds_max: V3; faces: number; edges: number;
  /** Each part by itself, for when some are hidden. Measured along with the volume, and only where there are several. */
  bodies?: BodyInfo[];
  valid: boolean; shells?: number; holes_through?: number[]; defects?: string[]; touching_points?: number;
}
export interface Parameter { name: string; value: number | string }
export interface FaceInfo { name: string; key: string; surface: string; area: number; center: V3; normal: V3; radius?: number; axis?: { point: V3; direction: V3; zero?: V3 } }
/** A corner, as an extrude's Up to vertex takes it: the faces that meet there. */
export interface VertexRef { faces: string[]; near?: V3; point?: V3 }
export interface EdgeInfo { name: string; select: unknown; length: number; midpoint: V3; start: V3; end: V3; curve: string; radius?: number; center?: V3; body?: string; start_vertex?: VertexRef; end_vertex?: VertexRef }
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
  constructor(message: string, readonly crash?: string, /** The same with the kernel's names for faces and edges, for an AI to go by. */ readonly exact?: string) {
    super(message);
  }
}
/** What went wrong, as an AI is told: with the kernel's own names, which it can use, where a person gets the features'. */
export const exactly = (e: unknown) => (e instanceof ToolError && e.exact) || (e as Error).message;

/** A change refused because the document it would be made to isn't open yet. */
export class StillOpening extends ToolError {
  constructor() { super('This Part Studio is still being opened. It can be changed once it’s open.'); }
}
let saidOpening = -1;
/** Says so, once at a time however often it's asked for. */
export function sayOpening() {
  if (!toasts().some((t) => t.id === saidOpening)) saidOpening = toast(new StillOpening().message, 'info');
}

const TITLE_KEY = 'schmishape.title';
export const UNTITLED = 'Untitled document';

let warnedFull = false;
/** Goes up when anything the document is made of may have changed, whichever tab it's in. */
export const [edition, setEdition] = createSignal(0);
const OF_THE_DOCUMENT = /^schmishape\.(tabs|variables|variable-folders|variable-notes|(document|assembly)\.[^.]+)$/;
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
    if (OF_THE_DOCUMENT.test(key)) setEdition((n) => n + 1);
  },
  remove(key: string) {
    try { localStorage.removeItem(key); } catch { /* Then there's nothing to remove. */ }
    if (OF_THE_DOCUMENT.test(key)) setEdition((n) => n + 1);
  },
};

setShared(readShared(storage.get(SHARED_KEY)));
setSharedFolders(readFolders(storage.get(FOLDERS_KEY)));
setSharedNotes(readNotes(storage.get(NOTES_KEY)));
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

/** A part on screen whose volume isn't known yet, by its document and where the bar is. */
export interface VolumeJob { text: string; upto: number | null; by: Engine }
export const [volumeWanted, setVolumeWanted] = createSignal<VolumeJob | null>(null);
interface Measured { volume: number; area: number; notes?: string[]; bodies?: BodyInfo[] }
/** The volume of what an engine built last. */
export async function volumeOf(e: { call(name: string, args?: object): Promise<ToolResult> }): Promise<Measured | null> {
  const r = await e.call('mass_properties');
  if (!r.ok) return null;
  const all = JSON.parse(r.text) as Measured;
  // Measured by now, listing them measures nothing again. Only this list has their exact sizes.
  const list = (all.bodies?.length ?? 0) > 1 ? await e.call('bodies_list') : null;
  return { ...all, bodies: list?.ok ? JSON.parse(list.text) : undefined };
}
/** Takes the volume of the part on screen, unless it's another by now. */
export function giveVolume(job: VolumeJob, m: Measured | null) {
  if (volumeWanted() !== job) return;
  batch(() => {
    setVolumeWanted(null);
    if (!m || !doc.solid) return;
    setDoc('solid', { volume: m.volume, area: m.area, bodies: m.bodies });
    if (m.notes?.length) setDoc('notes', [...doc.notes, ...m.notes.filter((n) => !doc.notes.includes(n))]);
  });
}
/** Measures it with the page's own kernel, inside `serial`, unless another tab's is in use by now. */
export async function measureHere(job: VolumeJob) {
  if (job.by !== engine) return;
  // What was built last may be the whole history, for something else that was asked.
  if (job.upto !== null) await engine.call('rebuild', { upto: job.upto });
  giveVolume(job, await volumeOf(engine));
}
/** The volume right away, by the page's own kernel, for whoever can't go on without it. */
export const volumeNow = async () => (volumeWanted() ? serial(async () => {
  const job = volumeWanted();
  if (job) await measureHere(job);
  return doc.solid?.volume;
}) : doc.solid?.volume);
/** How long the open document's volume took last, in ms. */
let volumeTook: number | null = null;
/** It took long to build once, so that it's quick now, with most of it there already, says nothing of its volume. */
let slowToBuild = false;
const SLOW_BUILD = 1000;
/** What's measured this fast is measured with the change itself, so that it doesn't come in afterwards. */
const AT_ONCE = 30;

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
  // What's built ahead isn't anything to wait for.
  setBusy(b && !(making?.ahead && !line.length));
  if (!b) setWork(null);
};
const onProgress = (p: Progress) => {
  if (making?.ahead && !busy()) return;
  // Steps built side by side are done in any order, and the count of them never goes back.
  const at = work();
  setWork(at?.stage === 'rebuild' && p.stage === 'rebuild' && at.total === p.total && p.done < at.done ? { ...p, done: at.done } : p);
  dropOutdated();
  if (importRunning()) updateImport({ kernel: p });
};

/**
 * A document is on its way into the kernel, as the app starts or for a tab. Until it's there `lastGood` isn't it, and
 * neither is what the page shows: no change is taken, and nothing is written where it's kept.
 */
export const [opens, setOpens] = createSignal(false);
/** What's on show meanwhile is that document's shape as it was kept, from src/store/last.ts. */
export const [lastTime, setLastTime] = createSignal(false);
/** It's not that one but its shape as the kernel has just built it, with only the areas of its sketches to come. */
export const [nearlyOpen, setNearlyOpen] = createSignal(false);
/** The text on its way, or the one that couldn't be opened while an empty document stands in for it. */
let arriving: string | null = null;
/** That empty document's text. It's never written over the one it stands in for, until something is made in it. */
let standIn: string | null = null;
export const standsIn = () => standIn !== null && lastGood === standIn;
/** The document a change would be made to, a save has to save, and an assembly is made from. */
export const openText = () => (opens() || standsIn() ? arriving : lastGood);
/** The text as it was opened, until it's changed. It's kept already, and another window may have kept a newer one since. */
let untouched: string | null = null;
/** What a document was opened from, and what it came to: the same, unless an older version had written it. */
let cameFrom: { given: string; good: string } | null = null;
export const alsoFrom = () => (cameFrom?.good === lastGood ? cameFrom.given : undefined);
/** It was opened as it was given, with nothing suppressed on the way. */
let asGiven = true;

let lastGood = '';
let undoStack: UndoStep[] = [];
let redoStack: UndoStep[] = [];
undoStacks.push(() => [{ undo: undoStack, redo: redoStack }]);
let facesCache: FaceInfo[] | null = null;
let edgesCache: EdgeInfo[] | null = null;
let saveTimer = 0;
/** Where the open document autosaves, which depends on the tab. An assembly has no document to keep. */
let saveKey: string | null = null;
export const setAutosaveKey = (key: string | null) => { if (key !== saveKey) { volumeTook = null; slowToBuild = false; } saveKey = key; };

export const documentText = () => lastGood;
/**
 * A feature that's in the document as a part of its own only until it has been joined to the others, and how it's to be.
 * What's kept, or gone back to, says it that way.
 */
let apart: { id: number; feature: any } | null = null;
export function standApart(id: number | null, feature?: any) {
  apart = id === null ? null : { id, feature };
}
/** What's being built is only for a look at a new shape, before it's joined. */
let shapeOnly = false;
export const setShapeOnly = (on: boolean) => { shapeOnly = on; };
/** The document as it's meant, for keeping it and for undo. */
export function lastingText(): string {
  if (!apart || !lastGood) return lastGood;
  const d = JSON.parse(lastGood), f = d.features?.find((x: any) => x.id === apart!.id);
  if (f?.mode !== 'new_body') return lastGood;
  f.mode = apart.feature.mode;
  if (apart.feature.bodies) f.bodies = apart.feature.bodies;
  return JSON.stringify(d, null, 2);
}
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
export const serial = <T>(fn: () => Promise<T>): Promise<T> => queue(null, async () => {
  // What's asked is asked about the document as it is now.
  if (behind && !lost && !opens()) await syncFrom(null, performance.now(), undefined, true);
  return fn();
});
/** Those waiting: what each changes, or null for one that only asks. */
const line: (Touch | null)[] = [];
function queue<T>(touch: Touch | null, fn: () => Promise<T>): Promise<T> {
  setWaiting((n) => n + 1);
  line.push(touch);
  if (making?.ahead) setBusy(true);
  const go = () => {
    setWaiting((n) => n - 1);
    line.shift();
    return fn();
  };
  const run = tail.then(go, go);
  tail = run.catch(() => {});
  dropOutdated();
  return run;
}

/**
 * The place in the history from which a change has everything built again, or Infinity for one that builds nothing, or
 * nothing that's known beforehand.
 */
type Touch = () => number;
const ALL: Touch = () => -1, NOTHING: Touch = () => Infinity;
/** The bar goes back to the end, which wants just what's being built ahead. */
const TO_END: Touch = () => Infinity;
interface Kind { touch?: Touch; /** Whether it can be broken off when the next makes its work outdated. */ breakable?: boolean }
/** The change being made. `at` is where a feature it adds goes, which isn't in the list yet. */
let making: { breakable: boolean; at: number; since: number; /** Nobody has asked for it yet. */ ahead?: boolean } | null = null;
/** What the page shows is of an earlier document: changes since were broken off, and are built with the next. */
let behind = false;
/** The kernel is empty after a crash or a stop, until the document has been opened in it again. */
let lost = false;
/** The document as it was last built whole, to go back to if one of those since crashes the kernel. */
let builtText = '';
/** A change that isn't in the queue yet but is sure to come, as with a value typed in a dialog while the last is built. */
let coming: Touch | null = null;
/** It breaks off what's being made at once. */
let hasty = false;
/** How long a change of a dialog's is built before the next breaks it off, so that dragging a size shows something on the way. */
const LEAST = 500;

/** Breaks off the change being made, if what the kernel is working on will be built again by the next one anyway. */
function dropOutdated() {
  if (!making?.breakable) return;
  if (making.ahead) {
    if (coming || line.some((t) => t !== TO_END)) engine.setUnwanted(true);
    return;
  }
  const next = coming ?? line[0], on = work()?.feature;
  if (!next || on === undefined) return;
  const i = doc.features.findIndex((f) => f.id === on);
  // One that's being added goes before what's in its place now. With a step back it can be anywhere.
  if (next() > (i >= 0 ? i : making.at < 0 ? Infinity : making.at - 0.5)) return;
  const left = coming && !hasty ? making.since + LEAST - performance.now() : 0;
  if (left > 0) setTimeout(dropOutdated, left + 1);
  else engine.setUnwanted(true);
}
/**
 * Says that another change is on its way, from a place in the history on. It has to come, or `caughtUp` be called. Where
 * what's being made shows nothing on the way, it's broken off `atOnce`.
 */
export function changeComing(from: number, atOnce = false) {
  coming = () => from;
  hasty = atOnce;
  dropOutdated();
}
/** Has the page show the document as it is, if changes were broken off and none came after them. */
export function caughtUp(): Promise<void> {
  coming = null;
  return behind ? serial(async () => {}) : Promise.resolve();
}

/**
 * Builds what comes after the bar while a dialog holds it up, so that closing the dialog finds it there, up to where the bar
 * was `held` before. False if something else came first and there's more to build. Only the desktop app's kernel can be
 * broken off, so elsewhere nothing is built ahead: whoever goes on changing a value would have to wait for it.
 */
export function buildAhead(held: number | null): Promise<boolean> {
  if (!engine.native) return Promise.resolve(true);
  return queue(null, async () => {
    if (doc.rollback === null || opens() || lost || shapeOnly) return true;
    // The last step is left for later: with it, it would be the whole history. See `Engine.buildAhead`.
    const upto = Math.min(held ?? Infinity, doc.features.length - 2);
    if (upto <= doc.rollback) return true;
    if (behind || coming || line.length) return false;
    engine.setUnwanted(false);
    making = { breakable: true, at: -1, since: performance.now(), ahead: true };
    try {
      return await engine.buildAhead(upto, rollbackArgs());
    } finally {
      if (performance.now() - making.since > SLOW_BUILD) slowToBuild = true;
      making = null;
      engine.setUnwanted(false);
    }
  });
}

/** The same for what changes the document, which is refused while one is being opened: it was meant for what's on show. */
function change<T>(fn: () => Promise<T>, { touch = NOTHING, breakable = false }: Kind = {}): Promise<T> {
  if (opens()) return Promise.reject(new StillOpening());
  return queue(touch, async () => {
    coming = null;
    try {
      if (opens()) throw new StillOpening();
      const at = touch();
      engine.setUnwanted(false);
      making = { breakable, at: Number.isFinite(at) ? at : doc.features.length, since: performance.now() };
      return await fn();
    } finally {
      making = null;
      engine.setUnwanted(false);
      // Refused, or not one that builds, the last leaves what was broken off before it still to be built.
      if (behind && !coming && !line[0] && !opens()) void serial(async () => {}).catch(() => { /* A crash is told and put right by itself. */ });
    }
  });
}
/** Changes the kernel can break off as it builds them. */
const BREAKABLE = new Set(['feature_add', 'feature_edit', 'feature_suppress', 'feature_delete', 'feature_move', 'parameter_set', 'parameter_remove', 'bend_edit']);
/** Where a tool's change starts in the history. */
function touchOf(tool: string, args: any): Touch {
  const place = (id: unknown) => { const i = doc.features.findIndex((f) => f.id === id); return i < 0 ? -1 : i; };
  if (tool === 'feature_add') return () => args.position ?? doc.features.length;
  if (tool === 'feature_move') return () => Math.min(place(args.id), args.position ?? -1);
  if (tool === 'feature_edit' || tool === 'feature_delete' || tool === 'feature_suppress') return () => place(args.id);
  if (tool === 'parameter_set' || tool === 'parameter_remove') {
    return () => {
      const names = new Set<string>([...(args.name ? [args.name] : []), ...Object.keys(args.values ?? {})]);
      for (let size = -1; size !== names.size;) {
        size = names.size;
        for (const p of doc.parameters) if ([...namesUsed({ value: p.value })].some((n) => names.has(n))) names.add(p.name);
      }
      const first = doc.features.findIndex((f) => [...namesUsed(f)].some((n) => names.has(n)));
      return first < 0 ? Infinity : first;
    };
  }
  return tool === 'bend_edit' ? ALL : NOTHING;
}

/** Another tab was asked for while this one was still being opened. It goes on being built in its own engine. */
export class Left extends Error {}
/** The opening that's under way, if it can be left. `call` is the kernel's part of it. */
let onItsWay: { left: Promise<never>; leave: () => void; by?: Engine; call?: Promise<ToolResult> } | null = null;
/** Waits for something of the opening, or until it's left. */
const unlessLeft = <T>(p: Promise<T>): Promise<T> => {
  if (!onItsWay) return p;
  // Once it's left nobody hears how this ends.
  p.catch(() => {});
  return Promise.race([p, onItsWay.left]);
};
/** Stops waiting for the document that's being opened, for another tab. */
export const leaveOpening = () => onItsWay?.leave();
/** Tabs left while they were opened, until their engines have them built. */
const [arrivals, setArrivals] = createSignal<ReadonlyMap<string, Promise<void>>>(new Map());
export const arrivingTab = (tab: string) => arrivals().has(tab);
/** How far the engines that aren't in use have got, by tab. */
export const [asideWork, setAsideWork] = createSignal<ReadonlyMap<string, Progress>>(new Map());
export const sayAside = (tab: string, p: Progress | null) => setAsideWork((m) => { const n = new Map(m); if (p) n.set(tab, p); else n.delete(tab); return n; });
/** What opening does to a document of an older version isn't done to one that was left. */
const OLDER = /"name"\s*:\s*"~|"axis"\s*:\s*"line:/;
/** Lets an engine that was left finish, with its meshes, and says what it holds then. */
function arrive(tab: string, by: Engine, call: Promise<ToolResult>) {
  const run = (async () => {
    const r = await call;
    if (!r.ok) return;
    const held = () => { const h = heldEngine(tab); return h?.engine === by ? h : null; };
    if (held()?.text === null && !by.busy) {
      const { text } = await by.call('document_show', { omit_texts_over: BIG_TEXT }), h = held();
      // Opened again meanwhile, it may be on its way to another text.
      if (h && h.text === null && !by.busy && !OLDER.test(text)) h.text = text;
    }
    // They're wanted next, whoever comes for it, and it's kept for the next visit once it has them.
    if (held() && !by.busy) await by.mesh(null);
  })().catch(() => {}).finally(() => {
    if (arrivals().get(tab) !== run) return;
    setArrivals((m) => { const n = new Map(m); n.delete(tab); return n; });
    sayAside(tab, null);
  });
  setArrivals((m) => new Map(m).set(tab, run));
}
/** Runs the opening of a tab's document such that it can be left. It throws `Left` then. */
async function leavably<T>(tab: string, run: () => Promise<T>): Promise<T> {
  let leave = () => {};
  const left = new Promise<never>((_, no) => { leave = () => no(new Left('Another tab was opened.')); }), mine: NonNullable<typeof onItsWay> = { left, leave };
  left.catch(() => {});
  onItsWay = mine;
  try {
    return await run();
  } catch (e) {
    if (e instanceof Left && mine.by && mine.call) arrive(tab, mine.by, mine.call);
    throw e;
  } finally {
    if (onItsWay === mine) onItsWay = null;
  }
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
  await engine.call('feature_delete', { id, ...rollbackArgs() });
  await engine.call('rebuild', rollbackArgs());
}

function rollbackArgs() {
  return doc.rollback !== null ? { upto: doc.rollback } : {};
}
/**
 * How far to build after a change, with the bar up as while a feature is edited: what's below the bar isn't on show, and is
 * built once the bar goes back down. The place is counted with the change made, as `mutateNow` moves the bar.
 */
function barAfter(tool: string, args: any): { upto?: number } {
  const bar = doc.rollback;
  if (bar === null) return {};
  if (tool === 'feature_edit') return { upto: bar };
  if (tool === 'feature_add') return { upto: (args.position ?? Infinity) <= bar + 1 ? bar + 1 : bar };
  if (tool !== 'feature_delete') return {};
  const at = doc.features.findIndex((f) => f.id === args.id);
  return { upto: at >= 0 && at <= bar ? Math.max(bar - 1, 0) : bar };
}

const GONE_REGION = 'A sketch region this used is gone, because its sketch changed. Edit this feature to pick its regions again.';
const unsureWords = (names: string[]) => `The sketch areas ${names.join(' and ')} ${names.length > 1 ? 'use' : 'uses'} can’t be told from the ones beside them after this change. Check that ${names.length > 1 ? 'they’re' : 'it’s'} still on the right ones.`;
/** What each engine's features pick of sketches, as it last was, to find the same areas after a change that names them anew. */
const areasPicked = new WeakMap<Engine, PickedAreas>();
/** Another text is as it was saved: nothing in it follows what was there before. */
const forgetAreas = () => { areasPicked.delete(engine); outlines.delete(engine); };
/** The sketches as they last were built and what was made from them, the curves of each that were round no area, and those that have stopped being round one. */
const outlines = new WeakMap<Engine, { drawn: Map<number, string>; out: Map<number, Set<number>>; open: Map<number, number[]> }>();
/** Says so where a sketch nobody touched has lost an area that a feature is made from, and keeps it on the sketch's step until it's closed again. */
function noteOpened(features: any[], summary: any, regions: Map<number, SketchRegion[]>, rollback: number | null | undefined) {
  // One that fails says so itself, and what comes after it isn't built.
  // Rolled back, not all is there, and what it was before is still what counts.
  if (!summary || summary.failed || !Array.isArray(summary.features) || (rollback ?? null) !== null) return;
  const was = outlines.get(engine), left = leftOver(summary.notes ?? []), drawn = new Map<number, string>(), out = new Map<number, Set<number>>(), open = new Map<number, number[]>(), told: string[] = [];
  for (const f of features) {
    if (f.type !== 'constrained_sketch') continue;
    // The kernel only notes this of a sketch that something is made from, so a line that never closed anything is new with its first feature.
    const made = madeFromSketch(features, f.id);
    drawn.set(f.id, JSON.stringify([f.sketch, made]));
    if (!left.has(f.id)) continue;
    const now = outside(left.get(f.id), roundThem((regions.get(f.id) ?? []).filter((r) => !r.imprint && !r.with)));
    out.set(f.id, now);
    if (!was || !made.length || was.drawn.get(f.id) !== drawn.get(f.id)) continue;
    const fresh = opened(was.out.get(f.id), now), lost = [...(was.open.get(f.id) ?? []).filter((e) => now.has(e)), ...fresh];
    if (!lost.length) continue;
    const words = openedWords(made), step = summary.features.find((s: any) => s.id === f.id);
    open.set(f.id, lost);
    if (fresh.length) told.push(`${f.name}: ${words}`);
    if (step) step.notes = [...(step.notes ?? []), words];
  }
  outlines.set(engine, { drawn, out, open });
  for (const t of told) toast(t, 'error');
}
/** Following one area can bring back the face that another is on, so it goes on for a few rounds, but never for ever. */
const ROUNDS = 6;
/** Writes features' picks anew where their areas have other names now. True if any was. */
async function followAreasNow(features: any[], upto: number): Promise<boolean> {
  let known = areasPicked.get(engine);
  if (!known) areasPicked.set(engine, (known = new Map()));
  const { edits, unsure } = await followPicks(features, upto, known);
  let any = false;
  for (const [k, { id, change }] of edits.entries()) {
    const at = features.findIndex((x) => x.id === id);
    // The rest is built once, with the last of them.
    const upto = k < edits.length - 1 ? { upto: at } : barAfter('feature_edit', { id });
    any = (await engine.call('feature_edit', { id, feature: { ...opOf(features[at]), ...change }, ...upto })).ok || any;
  }
  if (unsure.length) toast(unsureWords(unsure), 'info');
  return any;
}
/** Puts into words what the kernel says in its own terms: a region that's gone by its id, which means nothing on screen, and a query that finds nothing in JSON. */
export function plainRegionErrors({ features = [], app }: { features?: any[]; app?: any }, summary: any) {
  for (const step of summary?.features ?? []) {
    if (step.query_fault && step.error) {
      // It says the question in JSON. In the text's words it can be read, and they're what an agent wrote.
      const said = faultText(step.query_fault, step.error, namesOf({ features, app }));
      const f = features.find((x) => x.id === step.id), was = step.error;
      if (said) { step.error = said; if (f && String(summary.failed ?? '').includes(was)) summary.failed = `${f.name}: ${said}`; }
      continue;
    }
    if (!/picked region \S+ isn't in sketch/.test(step.error ?? '')) continue;
    step.error = GONE_REGION;
    const f = features.find((x) => x.id === step.id);
    if (summary.failed && f) summary.failed = `${f.name}: ${GONE_REGION}`;
  }
}

const IDLE_WORDS: Record<string, string> = { remove: 'It cuts nothing', add: 'It adds nothing', intersect: 'It takes nothing away' };
const IDLE = /(?:^|: )it changed nothing: (.*)$/s;
/** Says on its step when a feature has changed nothing, which the kernel notes on it and among the model's notes. */
function noteIdle(features: any[], summary: any) {
  for (const step of summary?.features ?? []) {
    const why = step.notes?.map((n: string) => IDLE.exec(n)?.[1]).find(Boolean), f = features.find((x) => x.id === step.id);
    if (!why) continue;
    step.idle = `${IDLE_WORDS[f?.type === 'hole' ? 'remove' : f?.mode] ?? 'It changes nothing'}: ${why}.`;
    step.notes = step.notes.filter((n: string) => !IDLE.test(n));
  }
}
const BLOCKED = /the wall where this edge ends, at \([^)]*\), crosses the blend's way before the edge gets there/;
/**
 * The kernel words two causes alike when an edge can't be rounded for what it ends at: a slight kink in a smooth run of
 * edges, and a face that an earlier fillet has put there. The model shown is the one before the feature that failed, so
 * the faces at that place tell which it is.
 */
async function blameFillet(features: any[], summary: any, m: MeshData) {
  for (const step of summary?.features ?? []) {
    const place = BLOCKED.test(step.error ?? '') && step.state === 'failed' ? placeIn(step.error) : null;
    if (!place || !m.faces) continue;
    const near = new Set<number>();
    for (let v = 0; v < m.faceIds.length; v++) if (Math.hypot(m.positions[v * 3] - place[0], m.positions[v * 3 + 1] - place[1], m.positions[v * 3 + 2] - place[2]) < 0.02) near.add(m.faceIds[v]);
    if (!near.size) continue;
    const r = await engine.call('faces_list', rollbackArgs()), faces: FaceInfo[] = r.ok ? JSON.parse(r.text) : [];
    const made = [...near].flatMap((i) => Number(/^f(\d+):/.exec(faces[i]?.name ?? '')?.[1] ?? NaN));
    const at = features.filter((f) => f.type === 'fillet' && f.id !== step.id && made.includes(f.id)).pop(), f = features.find((x) => x.id === step.id);
    if (!at) continue;
    const said = `it ends at the rounding of ${at.name}, and can’t run into it. Round this edge before that one: drag the bar in the feature list above ${at.name}, or add the edge to a fillet that comes before it`, was = step.error;
    step.error = said;
    if (f && String(summary.failed ?? '').includes(was)) summary.failed = `${f.name}: ${said}`;
  }
}

/** The model's notes but for those on features that changed nothing, which their steps say. */
export const besidesIdle = (notes: string[]) => notes.filter((n) => !IDLE.test(n));

/** Top, Front and Right, as the kernel places them. */
let basePlanes: PlaneInfo[] | null = null;

/** All that's shown of a document beside its text, as the kernel worked it out. */
export interface Shown {
  steps: Step[]; failed: string | null; notes: string[]; solid: SolidInfo | null; env: Record<string, number>; planes: PlaneInfo[];
  regions: Map<number, SketchRegion[]>; holes: Map<number, HoleInfo[]>; sheets: SheetPart[]; mesh: MeshData | null;
}
function show(d: any, s: Shown) {
  setDoc('parameters', reconcile(d.parameters ?? []));
  setDoc('app', reconcile(d.app && typeof d.app === 'object' ? d.app : {}));
  setDoc('features', reconcile(d.features ?? [], { key: 'id' }));
  setDoc('steps', reconcile(s.steps, { key: 'id' }));
  setDoc('failed', s.failed);
  setDoc('notes', s.notes);
  setDoc('solid', reconcile(s.solid) as any);
  setDoc('env', reconcile(s.env));
  setDoc('planes', reconcile(s.planes));
  setSketchRegions(s.regions);
  setHoles(s.holes);
  setSheetParts(s.sheets);
  // The engine hands back the mesh the page has when nothing in it changed, so the view isn't sent it again.
  if (s.mesh !== mesh()) setMesh(s.mesh);
}

/** Goes up when what was kept of a document isn't wanted any more: the kernel has it, or it couldn't be opened. */
let looking = 0;
/** Shows a document as it was kept, if it was, until the kernel has it. `seen` is called once it's on show. */
async function showLast(text: string, rollback: number | null, seen?: () => void) {
  const mine = ++looking;
  // Loaded late, as it uses this file.
  const s = await import('./last').then((l) => l.findLast(text, rollback)).catch(() => null);
  if (!s || mine !== looking || !opens()) return;
  facesCache = s.faces;
  edgesCache = s.edges;
  putSolved(s.solved);
  batch(() => {
    show(JSON.parse(s.text), s);
    setLastTime(true);
  });
  // After the view has the mesh, which hides parts by their places in it.
  setHiddenParts(new Set((s.mesh?.parts ?? []).flatMap((p, i) => (s.hidden.includes(p.name) ? [i] : []))));
  seen?.();
}
/** Takes away what's on show without anything in its place yet. */
function clearShown() {
  facesCache = edgesCache = null;
  batch(() => {
    show({}, { steps: [], failed: null, notes: [], solid: null, env: {}, planes: basePlanes ?? [], regions: new Map(), holes: new Map(), sheets: [], mesh: null });
    setLastTime(false);
    setNearlyOpen(false);
  });
}
function dropLast() {
  looking++;
  if (lastTime()) clearShown();
}

/** What a document's shape is kept from, as it's on show. */
export const shownNow = (): Shown => ({ ...JSON.parse(JSON.stringify({ steps: doc.steps, failed: doc.failed, notes: doc.notes, solid: doc.solid, env: doc.env, planes: doc.planes })), regions: sketchRegions(), holes: holes(), sheets: sheetParts(), mesh: mesh() });

/**
 * What a document would show that an engine beside the one in use has open. The areas of its sketches are most of the work,
 * and the kernel's answers about them are kept on the way. `text` is the document as it was opened.
 */
export async function shownBy(e: Engine, text: string): Promise<{ shown: Shown; solved: ReturnType<typeof areaWork>['solved'] } | null> {
  // As the kernel writes it, which is what's gone by once it's open: answers are found again by exactly what was asked.
  const written = await e.call('document_show', { omit_texts_over: BIG_TEXT });
  const parsed = JSON.parse(written.ok ? written.text : text), features = parsed.features ?? [], summary = readSummary((await e.call('rebuild')).text);
  if (!summary) return null;
  plainRegionErrors(parsed, summary);
  noteIdle(features, summary);
  const env = await e.env(), listed = await e.call('planes_list'), holeMap = new Map<number, HoleInfo[]>();
  if (features.some((f: any) => f.type === 'hole' && !f.suppressed)) {
    const h = await e.call('holes_list');
    if (h.ok) for (const x of JSON.parse(h.text) as HoleInfo[]) holeMap.set(x.feature, [...(holeMap.get(x.feature) ?? []), x]);
  }
  const planes: PlaneInfo[] = listed.ok ? JSON.parse(listed.text) : [], m = soften(await e.mesh(null), fromStl(features)), work = areaWork(e, true);
  const regions = await loadRegions(features, env, features.length, { shown: [], picked: [], planes: planesById(planes) }, work);
  await followPicks(features, Infinity, new Map(), work);
  return { solved: work.solved, shown: { steps: summary.features ?? [], failed: failedWords(summary.failed), notes: summary.notes ?? [], solid: summary.solid ?? null, env, planes, regions, holes: holeMap, sheets: [], mesh: m } };
}

const synced: ((ms: number) => void)[] = [];
/** Called when the page has caught up with the kernel, with how long it took. */
export const onSynced = (f: (ms: number) => void) => { synced.push(f); };

/** How long the areas of the sketches took last, in ms, and from when on the shape doesn't wait for them. */
let areasTook = 0;
const AREAS_WAIT = 120;
/** From how many sketches on a document that's being opened shows its shape before their areas. How long they take isn't known yet. */
const MANY_SKETCHES = 8;
/** What to call once the one being opened is on show. Null if it isn't to be shown before all of it is there. */
let openingLook: { seen?: () => void } | null = null;

/** `whole` isn't broken off, whatever comes next. */
async function syncFrom(r: ToolResult | null, t0: number, known?: ToolResult, whole = false, round = 0): Promise<void> {
  // An imported file's text stays in the kernel and in the blob store: the page keeps a document without it, so an
  // edit after importing a 114 MB file doesn't copy it back, nor into each step of undo.
  const shown = known ?? (await unlessLeft(engine.call('document_show', { omit_texts_over: BIG_TEXT })));
  await learnBlobs(shown.text, async () => (await engine.call('document_show')).text);
  lastGood = shown.text;
  const parsed = JSON.parse(shown.text);
  let rollback = doc.rollback;
  if (rollback !== null && rollback >= parsed.features.length - 1) rollback = null;
  if (rollback !== doc.rollback) setDoc('rollback', rollback);
  let summary = r && rollback === null ? readSummary(r.text) : null;
  if (!summary) {
    try {
      summary = readSummary((await unlessLeft(engine.call('rebuild', rollbackArgs(), !whole && !!making?.breakable))).text);
    } catch (e) {
      if (!(e instanceof BrokenOff)) throw e;
      // The next change goes by the features and variables as they are now. The shape comes with it.
      behind = true;
      batch(() => {
        setDoc('parameters', reconcile(parsed.parameters ?? []));
        setDoc('app', reconcile(parsed.app && typeof parsed.app === 'object' ? parsed.app : {}));
        setDoc('features', reconcile(parsed.features ?? [], { key: 'id' }));
      });
      saveSoon();
      return;
    }
  }
  const solid = summary?.solid, building = performance.now() - t0;
  if (building > SLOW_BUILD) slowToBuild = true;
  // Not measured yet, a part that was built quickly is measured quickly too, unless it was only quick this time.
  // What only stands apart until it's joined isn't measured: that a new shape was quick says nothing of the parts beside it.
  if (solid && !shapeOnly && solid.volume === undefined && !heavyText(shown.text) && (volumeTook === null ? !slowToBuild && building < 150 : volumeTook < AT_ONCE)) {
    const from = performance.now(), m = await volumeOf(engine);
    // Up to the bar it may be a plain block, and the whole a hundred times that.
    if (rollback === null || volumeTook !== null || performance.now() - from >= AT_ONCE) volumeTook = performance.now() - from;
    if (m) {
      Object.assign(solid, { volume: m.volume, area: m.area, bodies: m.bodies });
      summary.notes = [...(summary.notes ?? []), ...(m.notes ?? [])];
    }
  }
  plainRegionErrors(parsed, summary);
  noteIdle(parsed.features ?? [], summary);
  const env = await engine.env();
  // Without plane features or sketches the list is only Top, Front and Right, which never move. Listing them builds the
  // model again, which with a large import is a second's wait on every change.
  const placed = (parsed.features ?? []).some((f: any) => f.type === 'plane' || isSketchFeature(f));
  const listed = !placed && basePlanes ? { ok: true, text: JSON.stringify(basePlanes) } : await unlessLeft(engine.call('planes_list', rollbackArgs()));
  const holeMap = new Map<number, HoleInfo[]>();
  if ((parsed.features ?? []).some((f: any) => f.type === 'hole' && !f.suppressed)) {
    const h = await engine.call('holes_list', rollbackArgs());
    if (h.ok) for (const x of JSON.parse(h.text) as HoleInfo[]) holeMap.set(x.feature, [...(holeMap.get(x.feature) ?? []), x]);
  }
  const planes: PlaneInfo[] = listed.ok ? JSON.parse(listed.text) : [];
  if (listed.ok && !basePlanes) basePlanes = planes.filter((p) => p.plane);
  seekSaved(opens());
  const m = soften(await unlessLeft(engine.mesh(rollback)), fromStl(parsed.features ?? []));
  // With many sketches their areas take longer than the shape, so that's shown before them, with the areas there were. Not
  // where something failed: it may only be an area with another name, which is put right in a moment.
  const first = opens(), early = first ? !!openingLook && !lastTime() && (parsed.features ?? []).filter(isSketchFeature).length >= MANY_SKETCHES : areasTook > AREAS_WAIT;
  if (early && !summary?.failed && !m.error && !sheetParts().length) {
    facesCache = edgesCache = null;
    looking++;
    // What was solved is still another document's, whose sketches can have the same numbers.
    if (first) putSolved({ lines: new Map(), texts: new Map(), entities: new Map() });
    // A copy, as more may be noted on the steps before all of it is shown.
    const { features: steps = [], notes = [] } = JSON.parse(JSON.stringify(summary ?? {}));
    batch(() => {
      show(parsed, { steps, failed: null, notes, solid: solid ?? null, env, planes, regions: first ? new Map() : sketchRegions(), holes: holeMap, sheets: [], mesh: m });
      if (first) { setLastTime(true); setNearlyOpen(true); }
    });
    if (first) openingLook?.seen?.();
  }
  const asked = performance.now();
  const regions = await loadRegions(parsed.features ?? [], env, (regionsFrom = regionPlace(parsed.features ?? [], rollback)), cuttingNow(planes));
  if (round < ROUNDS && (await followAreasNow(parsed.features ?? [], rollback ?? Infinity))) return syncFrom(null, t0, undefined, whole, round + 1);
  noteOpened(parsed.features ?? [], summary, regions, rollback);
  areasTook = performance.now() - asked;
  await blameFillet(parsed.features ?? [], summary, m);
  const sheets = await loadSheetParts(parsed.features ?? [], m.parts ?? [], rollback);
  facesCache = null;
  edgesCache = null;
  looking++;
  behind = lost = false;
  builtText = lastGood;
  batch(() => {
    show(parsed, { steps: summary?.features ?? [], failed: failedWords(summary?.failed), notes: summary?.notes ?? [], solid: summary?.solid ?? null, env, planes, regions, holes: holeMap, sheets, mesh: m });
    setVolumeWanted(solid && !shapeOnly && solid.volume === undefined ? { text: lastGood, upto: rollback, by: engine } : null);
    setDoc('ms', Math.round(performance.now() - t0));
    setLastTime(false);
    setNearlyOpen(false);
    setEdition((n) => n + 1);
  });
  for (const f of synced) f(doc.ms);
  if (m.error) toast(`The solid couldn’t be drawn. ${tidyError(m.error)}`, 'error');
  saveSoon();
}
// Nothing is built again, but what's on show was measured the other way. With an assembly or a drawing open there's nothing
// of a Part Studio on show, and coming back to one asks for it all.
onMeasuring(() => {
  void serial(async () => {
    if (!studios.outside() && lastGood && !opens()) await syncFrom(null, performance.now());
  }).catch(() => { /* A crash is told and put right by itself. */ });
});
function saveSoon() {
  clearTimeout(saveTimer);
  saveTimer = window.setTimeout(write, 400);
}
function write() {
  if (!lastGood || !saveKey || opens() || standsIn() || lastGood === untouched) return;
  standIn = untouched = null;
  // Writing the same again would count as a change, and whoever waits for quiet and looks at the document would never have any.
  const text = lastingText();
  if (storage.get(saveKey) !== text) storage.set(saveKey, text);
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
  forgetAreas();
  // The same thing isn't tried over and over: once with a large import left off, then empty, with what was kept aside.
  if (failed >= 2) {
    const held = lastGood;
    await engine.call('document_new');
    if (held) pushUndo(held);
    // It stays where it's kept, for the next start to try again.
    arriving = held || arriving;
    await syncFrom(null, performance.now());
    standIn = lastGood;
    toast('The model couldn’t be opened again after the kernel crashed, so this Part Studio is empty for now. Undo brings it back to try again.', 'error');
    return;
  }
  // Of several changes built at once it isn't known which it was, so all of them go.
  const several = failed === 1 && behind && !!builtText && builtText !== lastGood;
  if (several) {
    pushUndo(lastGood);
    lastGood = builtText;
    toast('The changes made just before that were undone too, as the kernel crashed on them again. Undo brings them back.', 'error');
  }
  const big = failed === 1 && !several && lastGood ? bigImportIn(lastGood) : null;
  const on = stoppedOn ?? big;
  const stopped = stoppedOn !== null;
  stoppedOn = null;
  const off = on !== null && lastGood ? suppressedIn(lastGood, on) : null;
  if (off) {
    const name = doc.features.find((f) => f.id === on)?.name ?? 'The feature it was on';
    asGiven = false;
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

/** Whether the last restore brought the document back, once it's through. */
let restored: Promise<boolean> = Promise.resolve(false);
// A crash or a stop can come from any call, including the sketch solver, and either one empties the kernel.
const onCrash = (message: string) => {
  // A stop while opening a document is taken care of by the open that was stopped.
  if (message === 'Stopped' && opening !== null) return;
  // A restore that crashes is followed by another, which tries less.
  lost = true;
  restored = queue(null, restore).then(() => !standsIn(), (e) => {
    if (e instanceof EngineCrash) return restored;
    toast(`The model couldn't be restored. ${(e as Error).message}`, 'error');
    return false;
  });
  // An import says what happened in its own card.
  if (message !== 'Stopped' && !importRunning()) toast(`The kernel crashed, so the model went back to its last good state. ${message}`, 'error');
};
listenToEngine({ busy: onBusy, progress: onProgress, crash: onCrash, aside: (tab, p) => { if (arrivals().has(tab)) sayAside(tab, p); } });

/** The kernel's words, without the category it files them under. */
/** With `exact`, the kernel keeps its names for faces and edges and its own word for a fault. */
export function tidyError(text: string, exact = false) {
  let t = plainUnits(text).replace(/^invalid (input|profile): /i, '').replace(/\bon body [\w.]+: (?:invalid (?:input|profile): )?/i, '');
  for (const [what, words] of PLAIN) t = t.replace(what, words as string);
  if (!exact) t = plainWords(t, (id) => doc.features.find((f) => f.id === id)?.name ?? null);
  return t.charAt(0).toUpperCase() + t.slice(1);
}
const place = (x: string, y: string) => `(${Number(Number(x).toFixed(3))}, ${Number(Number(y).toFixed(3))})`;
const sketchName = (id: string) => doc.features.find((f) => f.id === Number(id))?.name ?? 'another sketch';
/** What the kernel says in its own names, as a person would put it: no feature or entity numbers, no JSON, no radians. */
const PLAIN: [RegExp, string | ((...m: string[]) => string)][] = [
  [/(?:(?:invalid input|unsupported): )?free-form surface: it folds over itself near u = [-\d.]+, v = [-\d.]+, which means a pole or a fold, and those aren't supported yet/i, 'a curved surface this needs can’t be made yet. If an edge next to it is rounded, try doing this before the fillet'],
  [/entity \d+ is projected from \{"edge.*, and .*?(?:no longer exists? in the model|that picks 0 edges, where a projection takes one)/i, 'a part’s edge that the sketch follows isn’t where it was any more. Open the sketch: a hole’s rim is found again by itself. If this stays, delete the dashed or purple curve that followed the edge, and pick the edge again'],
  [/entity \d+ is projected from \{"vertex.*, and (?!there's no part).*?(?=\. The solid shown|$)/i, 'a part’s corner that the sketch follows isn’t there any more. Open the sketch, delete the dashed point that followed it, and pick another corner'],
  [/entity \d+ is projected from \{\s*"sketch.*?\}, and (?:invalid input: )?its sketch f(\d+) (is suppressed|did not build)/i, (_, id, how) => `it uses a curve of ${sketchName(id)}, ${/^is/.test(how) ? 'which is suppressed. Turn that on again' : 'which couldn’t be built. Put that right first'}, or open this sketch and delete the curves that follow it`],
  [/entity \d+ is projected from \{\s*"sketch": ?(\d+).*?\}, and (?:invalid input: )?(?:it has no entity \d+|entity \d+ is an? [\w ]+, which has no [\w ]+|\d+ is a text, which can't be projected)/i, (_, id) => `a curve of ${sketchName(id)} that this sketch uses isn’t there any more. Open this sketch, delete the purple or dashed curve that followed it, and use another`],
  [/(?:(?:entity \d+ is projected from \{\s*"sketch.*?\}, and )?)(?:invalid input: )?points and curves are picked from a constrained sketch, and f(\d+) is an? .*?(?=\. The solid shown|$)/i, (_, id) => `${sketchName(id)} wasn’t drawn, so it has no curves that another sketch can use`],
  [/entity \d+ is projected from .*, and there's no part before the sketch/i, 'there’s no part before this sketch any more, and some of it follows a part’s edges or corners. Put the part back before it, or open the sketch and delete the dashed and purple curves'],
  [/entity \d+ is projected from .*, and that picks \d+ edges, where a projection takes one/i, 'a part’s edge that the sketch is tied to is in several pieces now, so it can’t tell which to follow. Open the sketch, delete the dashed or purple curve that followed it, and pick the piece you mean'],
  [/these constraints conflict: no arrangement meeting all of them was found.*?(?=\. The solid shown|$)/i, 'its constraints and dimensions can’t all be met with the part and the variables as they are now. What’s drawn beside a part’s edge has to stay on its side of it. Open the sketch, and change or delete the one that doesn’t fit'],
  [/a tangency (?:with spline|between ellipse) .*: (?:make them coincident first|make an end of one coincident with the other)/i, 'a spline or an ellipse can only be tangent at a point it shares with the other curve. Put an end of one on the other first (Coincident)'],
  [/(?:on body [\w.]+: )?(?:invalid input: )?the wall where this edge ends, at \([^)]*\), crosses the blend's way before the edge gets there/i, 'it runs on along a smooth edge to a slight kink, and can’t end there. Usually a sketch line nearly touches a circle: select both and make them tangent (T), or turn off Tangent propagation'],
  [/(?:invalid input: )?a fillet of radius ([\d.]+) (?:runs into an edge that's to stay as it is|can't keep an edge beside it that's to stay as it is).*/is, 'with a radius of $1 mm it can’t leave the edges beside it as they are. Set “Where it’s tight” to Automatic or Keep round, or try a smaller radius'],
  [/(?:invalid input: )?a fillet of radius ([\d.]+) runs into an edge that's to give way, and that can't be done here.*/is, 'with a radius of $1 mm it can’t stay round, as an edge beside it can’t give way. Set “Where it’s tight” to Automatic or Keep edges, or try a smaller radius'],
  [/(?:unsupported: )?(?:a face that ends part of the way along a fillet can only give way .*|the ball never touches this face, so its edges can't give way.*)/is, 'an edge beside it can’t give way. Set “Where it’s tight” to Automatic or Keep edges, or try a smaller radius'],
  [/(?:invalid input: )?a fillet of radius ([\d.]+) doesn't fit on this edge at \([^)]*\)(?:, on the edge between [\w.:{}#]+ and [\w.:{}#]*[\w{}#])?/i, 'a radius of $1 doesn’t fit here. Try a smaller one. Where it meets an earlier fillet, pick both edges in one Fillet instead: edit that one and click this edge too'],
  // The same for any other reason it has: that it runs off a face, and where. The place is marked in the view.
  [/(?:(?:invalid input|unsupported): )?a (fillet of radius|chamfer of) ([\d.]+) doesn't fit on this edge(: (?:it|where it) (?:runs off|can't ride)[^,(]*)?(?:: [^,(]*)?(?:,? at \([^)]*\))?(?:, on (the edge between \S+ and [^\s,]*[\w{}#\]]))?/i, (_, what, size, off, edge) => `${/^f/i.test(what) ? 'a radius' : 'a chamfer'} of ${size} mm doesn’t fit on ${edge ?? 'this edge'}${off ? ': it would run past the end of a face beside it' : ''}. Try a smaller one, or take this edge off the list`],
  [/(?:(?:invalid input|unsupported): )?a (fillet|chamfer) of this size doesn't fit: (?:both|one) of the faces beside this edge (?:are|is) too short for it(?:,? at \([^)]*\))?(?:, on (the edge between \S+ and [^\s,]*[\w{}#\]]))?/i, (_, what, edge) => `this ${what.toLowerCase()} is too large for ${edge ?? 'its edge'}: the faces beside it are too short for it. Try a smaller size, or take this edge off the list`],
  [/(?:(?:invalid input|unsupported): )?a (fillet|chamfer)(?: of this size runs off the neighbouring| that runs off a neighbouring face)[^,(]*.*/is, 'this $1 runs past the end of a face beside its edge, part of the way along. Try a smaller size, or take that edge off the list'],
  [/(?:(?:invalid input|unsupported): )?part of an edge from [-\d.]+ to [-\d.]+ along it, which goes past its ends: it's ([\d.]+) long(?:,? at \([^)]*\))?(?:, on the edge between [\w.:{}#]+ and [\w.:{}#]*[\w{}#])?/i, 'the part to fillet goes past the end of the edge, which is $1 mm long. Give smaller gaps'],
  [/(?:(?:invalid input|unsupported): )?part of an edge from [-\d.]+ to [-\d.]+ along it, where there's nothing between the two(?:,? at \([^)]*\))?(?:, on the edge between [\w.:{}#]+ and [\w.:{}#]*[\w{}#])?/i, 'the two ends leave nothing to fillet between them. Give smaller gaps, or an end that comes after the start'],
  [/(?:(?:invalid input|unsupported): )?a fillet on part of an edge that's neither straight nor round isn't available yet(?:,? at \([^)]*\))?(?:, on the edge between [\w.:{}#]+ and [\w.:{}#]*[\w{}#])?/i, 'a partial fillet only works on straight and round edges so far. Take the whole edge, or pick another'],
  [/(?:(?:invalid input|unsupported): )?a fillet on part of an edge needs an exact surface there: .*(?:,? at \([^)]*\))?(?:, on the edge between [\w.:{}#]+ and [\w.:{}#]*[\w{}#])?/i, 'a partial fillet can’t be made on this edge yet, because of how its faces meet. Take the whole edge'],
  [/(?:(?:invalid input|unsupported): )?a fillet on part of an edge isn't available on a sheet yet(?:,? at \([^)]*\))?(?:, on the edge between [\w.:{}#]+ and [\w.:{}#]*[\w{}#])?/i, 'a partial fillet isn’t available on a surface yet. Take the whole edge'],
  [/(?:(?:invalid input|unsupported): )?a fillet given by its width, with a radius that isn't the same everywhere, only goes along whole smooth chains of edges, so it has to follow tangent neighbours(?:,? at \([^)]*\))?(?:, on the edge between [\w.:{}#]+ and [\w.:{}#]*[\w{}#])?/i, 'a fillet by its width needs Tangent propagation here. Turn it on'],
  [/(?:(?:invalid input|unsupported): )?a fillet ([\d.]+) wide can't be made where its two faces are nearly in line with each other: its radius would grow without end(?:,? at \([^)]*\))?(?:, on the edge between [\w.:{}#]+ and [\w.:{}#]*[\w{}#])?/i, 'the two faces flatten into each other along this edge, so no radius gives a width of $1 mm there. Measure it by its radius'],
  [/(?:(?:invalid input|unsupported): )?a fillet ([\d.]+) wide doesn't fit on this edge(?:,? at \([^)]*\))?(?:, on the edge between [\w.:{}#]+ and [\w.:{}#]*[\w{}#])?/i, 'a width of $1 mm doesn’t fit here. Try a smaller one'],
  [/(?:(?:invalid input|unsupported): )?a fillet ([\d.]+) wide along an edge where its radius has to change this suddenly isn't available yet(?:,? at \([^)]*\))?(?:, on the edge between [\w.:{}#]+ and [\w.:{}#]*[\w{}#])?/i, 'the angle between the faces changes too suddenly along this edge for a fillet by its width. Measure it by its radius'],
  [/(?:(?:invalid input|unsupported): )?a fillet ([\d.]+) wide would need its radius to jump from [\d.]+ to [\d.]+, as a face beside its edge starts to bend there\. Give it a radius(?:,? at \([^)]*\))?(?:, on the edge between [\w.:{}#]+ and [\w.:{}#]*[\w{}#])?/i, 'a face beside this edge starts to bend, so the radius would have to jump to keep the width. Measure it by its radius'],
  [/(?:(?:invalid input|unsupported): )?blended edges meeting at a corner (?:where \d+ fillets with two radii, or conic ones, end|as fillets with different radii on the face they share), which needs a corner blend this kernel doesn't have yet(?:,? at \([^)]*\))?(?:, on the edge between [\w.:{}#]+ and [\w.:{}#]*[\w{}#])?/i, 'asymmetric fillets, or ones with another section, only meet at this corner with Smooth corners. Turn that on, or take one of its edges off'],
  [/(?:(?:invalid input|unsupported): )?a (?:conic|curvature-continuous) fillet of radius ([\d.]+) doesn't fit on this edge(?:: it [^,(]*)?(?:,? at \([^)]*\))?(?:, on the edge between [\w.:{}#]+ and [\w.:{}#]*[\w{}#])?/i, 'a radius of $1 mm doesn’t fit on this edge. Try a smaller one'],
  [/(?:(?:invalid input|unsupported): )?a fillet of radii ([\d.]+) and ([\d.]+) doesn't fit on this edge(?:: it [^,(]*)?(?:,? at \([^)]*\))?(?:, on the edge between [\w.:{}#]+ and [\w.:{}#]*[\w{}#])?/i, 'radii of $1 and $2 mm don’t fit on this edge. Try smaller ones'],
  [/(?:(?:invalid input|unsupported): )?a fillet's rho has to be from 0\.05, nearly flat, to 0\.95, nearly sharp, and this is ([-\d.]+)(?:,? at \([^)]*\))?(?:, on the edge between [\w.:{}#]+ and [\w.:{}#]*[\w{}#])?/i, 'Rho goes from 0.05 to 0.95, and this is $1'],
  [/(?:(?:invalid input|unsupported): )?a fillet with two radii, (?:or a conic one|a conic one, or [^,]*), where an edge that sticks out meets one that goes in, at one corner, isn't available yet\.[^,(]*(?:,? at \([^)]*\))?(?:, on the edge between [\w.:{}#]+ and [\w.:{}#]*[\w{}#])?/i, 'an outer and an inner edge meet at a corner here, which an asymmetric fillet, or one with another section, only does with Smooth corners. Turn that on, or use a Fillet for each'],
  [/(?:(?:invalid input|unsupported): )?a fillet's curvature has a magnitude from 0, flattest, to 0\.999, sharpest, and this is ([-\d.]+).*/is, 'the magnitude goes from 0 to 0.999, and this is $1'],
  [/(?:(?:invalid input|unsupported): )?an edge picked to go the other way round isn't one this fillet is on(?:,? at \([^)]*\))?(?:, on the edge between [\w.:{}#]+ and [\w.:{}#]*[\w{}#])?/i, 'an edge under “The other way round” isn’t one of this fillet’s edges. Take it off the list, or add it to the edges too'],
  [/(?:(?:invalid input|unsupported): )?no ball touches all three of a full round's faces here(?:,? at \([^)]*\))?(?:, on the edge between [\w.:{}#]+ and [\w.:{}#]*[\w{}#])?/i, 'no round touches all three of these faces'],
  [/(?:(?:invalid input|unsupported): )?a full round here has a radius of ([\d.]+), and would touch .*? past where that face ends(?:,? at \([^)]*\))?(?:, on the edge between [\w.:{}#]+ and [\w.:{}#]*[\w{}#])?/i, (_, r) => `the round needs a radius of ${Number(r)} mm here, and one of the sides is too low for that`],
  [/(?:(?:invalid input|unsupported): )?a full round of a face whose width changes isn't available yet: its radius would go from ([\d.]+) to ([\d.]+)(?:,? at \([^)]*\))?(?:, on the edge between [\w.:{}#]+ and [\w.:{}#]*[\w{}#])?/i, (_, a, b) => `the middle face changes in width, so the radius would go from ${Number(a)} to ${Number(b)} mm. A full round needs the same width all along`],
  [/(?:(?:invalid input|unsupported): )?a full round's middle face doesn't meet the face on its .*? side(?:,? at \([^)]*\))?(?:, on the edge between [\w.:{}#]+ and [\w.:{}#]*[\w{}#])?/i, 'the middle face has to touch both sides. Pick the faces right beside it'],
  [/(?:(?:invalid input|unsupported): )?a full round has the same face in two of its three places(?:,? at \([^)]*\))?(?:, on the edge between [\w.:{}#]+ and [\w.:{}#]*[\w{}#])?/i, 'the same face is in two of the three boxes'],
  [/(?:(?:invalid input|unsupported): )?a full round's two sides run smoothly into each other, so they're one side(?:,? at \([^)]*\))?(?:, on the edge between [\w.:{}#]+ and [\w.:{}#]*[\w{}#])?/i, 'the two sides run smoothly into each other, so there’s nothing to round between them'],
  [/(?:(?:invalid input|unsupported): )?a full round's middle face has to stick out from both sides, or be sunk between them, all along(?:,? at \([^)]*\))?(?:, on the edge between [\w.:{}#]+ and [\w.:{}#]*[\w{}#])?/i, 'the middle face has to stand out from both sides, or lie between them, all along'],
  [/(?:(?:invalid input|unsupported): )?a full round's two sides aren't across from each other anywhere(?:,? at \([^)]*\))?(?:, on the edge between [\w.:{}#]+ and [\w.:{}#]*[\w{}#])?/i, 'the two sides aren’t across from each other'],
  [/(?:(?:invalid input|unsupported): )?a full round doesn't take up all of its middle face, which goes on past where the two sides are across from each other(?:,? at \([^)]*\))?(?:, on the edge between [\w.:{}#]+ and [\w.:{}#]*[\w{}#])?/i, 'the middle face goes on past the end of a side, so the round can’t take all of it'],
  [/(?:(?:invalid input|unsupported): )?a full round where the middle face's edge goes on smoothly past the end of that face isn't available yet(?:,? at \([^)]*\))?(?:, on the edge between [\w.:{}#]+ and [\w.:{}#]*[\w{}#])?/i, 'the middle face’s edge runs on smoothly into another face, which a full round can’t do yet'],
  [/(?:invalid input: )?a chamfer goes ([\d.]+) along an? [\w ]+? beside this edge that isn't that wide\. With two distances both are kept, so it doesn't fit(?:,? at \([^)]*\))?(?:, on the edge between [\w.:{}#]+ and [\w.:{}#]*[\w{}#])?/i, '$1 mm is wider than the face beside this edge. Try a smaller distance, swap the two, or tick Run on past edges'],
  [/(?:(?:invalid input|unsupported): )?a chamfer wider than the wall beside it is high can't keep its angle here: .*?One told to keep the wall's far edge is flatter and ends there(?:,? at \([^)]*\))?(?:, on the edge between [\w.:{}#]+ and [\w.:{}#]*[\w{}#])?/i, 'the wall beside this edge is lower than the chamfer, and the face past it can’t grow to meet it. Choose Keep edges under “Where it’s tight” for a flatter one, or a smaller distance'],
  [/(?:invalid input: )?a chamfer of ([\d.]+) by ([\d.]+) doesn't fit on this edge(?:,? at \([^)]*\))?(?:, on the edge between [\w.:{}#]+ and [\w.:{}#]*[\w{}#])?/i, '$1 by $2 mm doesn’t fit on this edge. Try smaller distances'],
  [/(?:unsupported: )?a chamfer with two distances where an edge that sticks out meets one that goes in, at one corner, isn't available yet\. Chamfer them one after the other(?:,? at \([^)]*\))?(?:, on the edge between [\w.:{}#]+ and [\w.:{}#]*[\w{}#])?/i, 'an outer and an inner edge meet at a corner here, which two distances can’t do together yet. Use a Chamfer for each'],
  [/(?:invalid input: )?an edge picked to go the other way round isn't one this chamfer is on(?:,? at \([^)]*\))?(?:, on the edge between [\w.:{}#]+ and [\w.:{}#]*[\w{}#])?/i, 'an edge under “The other way round” isn’t one of this chamfer’s edges. Take it off that list, or add it to the edges too'],
  [/the face f\d+:[\w.{}#]+ isn't ahead of the sketch, it's ([\d.]+) behind it/i, 'the face picked is $1 mm behind the sketch'],
  [/this edge is smooth: its two faces are already tangent, so there is no corner to blend, at \([^)]*\)(?:, on the edge between [\w.:{}#]+ and [\w.:{}#]*[\w{}#])?/i, 'one of these edges is smooth already, so there’s no corner to round. Take it off the list'],
  [/(?:unsupported: )?a blended edge ending where \d+ edges meet needs a corner blend, which isn't available on these edges yet, at \([^)]*\)/i, 'it ends in a corner that an earlier fillet or chamfer has already rounded. Take all the edges of that corner in one Fillet: edit the earlier one and click this edge too'],
  [/thickening these faces: some of them meet at a sharp edge or corner, and together: .*?(?:the walls standing on|a face would|with a thickness)[^.]*/i, 'these faces can’t be thickened together, because of how they meet. Try a Thicken for each of them'],
  [/(?:(?:outer|inner|hole \d+) wire: )?segment \d+(?: of an open curve)? is too short \([^)]*\)/i, 'two of the sketch’s curves meet so closely that the piece between them is too short to build. Move one of them a little, or trim it where they meet'],
  [/needs a closed region, and the sketch f\d+ has none: the sketch isn't closed: entity \d+ has a free end at \(([-\d.]+), ([-\d.]+)\)/, (_, x, y) => `needs a closed outline, and this sketch has an open end at ${place(x, y)}`],
  [/the sketch isn't closed: entity \d+ has a free end at \(([-\d.]+), ([-\d.]+)\)/, (_, x, y) => `the sketch has an open end at ${place(x, y)}, so it encloses nothing`],
  [/needs a closed region, and the sketch f\d+ has none: the sketch isn't closed: a free end at \(([-\d.]+), ([-\d.]+)\), of the \w+ with id \d+/, (_, x, y) => `needs a closed outline, and this sketch has an open end at ${place(x, y)}`],
  [/the sketch isn't closed: a free end at \(([-\d.]+), ([-\d.]+)\), of the \w+ with id \d+/, (_, x, y) => `the sketch has an open end at ${place(x, y)}, so it encloses nothing`],
  [/number (\d+) of the (\d+) (edges|faces) picked no longer exists in the model, and leaving it out would change what this does without saying: pick it again, or take it off the list/i, 'number $1 of the $2 $3 picked isn’t in the model any more. Take it off the list, and pick another if you need one'],
  // A face goes by the step that made it, under the name it has in the list. Its own name in the kernel says nothing to anyone.
  [/((?:a piece of |a copy of )*)(the end face|the start face|the face [\w ]+?|a face) of feature (\d+) no longer exists in the model/i, (_, of, face, id) => `${of}${/^the face /i.test(face) ? 'a face' : face} of ${doc.features.find((f) => f.id === Number(id))?.name ?? 'a step that’s gone'} isn’t in the model any more`],
  [/a revolve goes round by more than 0 and at most 360 degrees, and this one is [-\d.e]+/i, 'the angle has to be more than 0° and at most 360°. Flip direction turns the other way'],
  [/revolve angle [-\d.e]+ is out of range/i, 'the angle has to be more than 0° and at most 360°. Flip direction turns the other way'],
  [/"([^"]*)" can't be a parameter name(: use letters, digits and _)?/, (_, name) => (/^\d/.test(name) ? `a variable’s name can’t start with a digit, as “${name}” does` : `“${name}” can’t be a variable’s name: use letters, digits and _, starting with a letter`)],
  [/there is no parameter named "([^"]*)"/, 'there is no variable named $1'],
  [/one of the (\d+) (edges|faces) picked, .*?, no longer exists in the model, and leaving it out would change what this does without saying: pick it again, or take it off the list/i, 'one of the $1 $2 picked isn’t in the model any more. Take it off the list, and pick another if you need one'],
  // Moving every face of a part in or out, as a shell and an offset do. What's after a semicolon is another way it tried.
  [/walls of ([\d.]+) don't fit round the opening: they'd be thinner behind the low step beside it, near (\([^)]*\)).*?(?=\. The solid shown|$)/is, 'walls of $1 mm don’t fit beside the opening: next to it, near $2, is a step lower than that, and the wall behind it would be thinner. Use thinner walls, or make the step higher or level with the opening'],
  [/walls of ([\d.]+) don't fit round the opening: they'd be thinner near (\([^)]*\)).*?(?=\. The solid shown|$)/is, 'walls of $1 mm don’t fit round the opening: they’d come out thinner near $2. Use thinner walls'],
  [/walls of ([\d.]+) don't fit: the cavity would reach outside the part near (\([^)]*\)).*?(?=\. The solid shown|$)/is, 'walls of $1 mm don’t fit: the hollow would break through the outside near $2. Use thinner walls'],
  [/(?:taking the part apart to move it left a wall where the part has no face|walls cross) near (\([^)]*\)).*?(?=\. The solid shown|$)/is, 'it can’t be done where two shapes run into each other, near $1. Try another thickness or distance, move one of the two a little, or hollow the part before adding the second one'],
  [/a face only partly gives way near (\([^)]*\)).*?(?=\. The solid shown|$)/is, 'part of the face at $1 would disappear and part of it would stay, which can’t be done yet. Often a step or a gap is smaller than the thickness or distance. Try a smaller one, or make the step larger'],
  [/(?:part of the result (?:went missing|came out (?:too near|wrong near))|taking it apart left part of the result too near) (?:near )?(\([^)]*\)).*?(?=\. The solid shown|$)/is, 'the result would come out wrong near $1, so it wasn’t made. Try another thickness or distance, or move what’s there a little'],
  [/the edge (.*?) shrinks away or turns round: the change is too big for the part's shape/i, 'it’s too much for the part’s shape $1, where an edge would shrink away or turn round'],
  [/(?:entity \d+: )?(?:a spline has \d+ through-points for .*|the parameters of a spline's through-points .*|the first and last of a spline's through-points .*|a spline's through-points don't settle .*|a spline's "through_at" goes with .*|a closed spline can be kept through points if .*)/is, 'a spline’s “through_at” doesn’t go with its curve. It takes one parameter for each control point, rising from the first knot to the last. Without it the spline goes by its control points'],
  [/a closed curve through points needs at least three of them/i, 'a closed spline needs at least three points'],
  [/through-points \d+ and \d+ of a closed curve are in one place.*/i, 'two points of a closed spline in a row are in one place. Give its first point only once, as it goes back there by itself'],
  [/a closed spline needs degree 2 or more and at least .*|a closed spline's weights must all be the same|a closed spline's first and last knots must each .*/i, 'a closed spline needs degree 2 or more, at least three more control points than that, and equal weights. {through: [[…], …], closed: true} makes one through points'],
  [/(?:invalid input: )?hole (\d+) goes at the middle of something round whose axis is ([\d.]+) degrees off square to the holes' plane: choose the flat face it stands on, or a plane square to it/i, 'a hole goes at the middle of something round that no longer stands square on the face it starts from. It’s $2° off. Pick the hole’s place again'],
  [/(?:near-degenerate input: )?two outlines on one plane nearly touch at (\([^)]*\)): they leave it so close together that which is on which side can't be told/i, 'two edges nearly touch at $1, too close to tell which side of each other they’re on. Move or resize one of them a little'],
  [/^(f\d+) \((.+?)\): /, '$2: '],
];
/** What failed, for the corner of the view: the step's name, and why. */
const failedWords = (failed: unknown) => (failed ? tidyError(String(failed).replace(/^f\d+ \((.+?)\): (?:invalid (?:input|profile): )?/i, '$1: ')) : null);

/** A note of the kernel's, but for open curves, which it words like something gone wrong: a rib or a path is made of them. */
export const tidyNote = (n: string) => n.replace(/ is ([\d.]+) deep, and the part ends ([\d.]+) in along its axis, so it goes/, ' is $1 mm deep, and the part ends after $2 mm along its axis, so it goes').replace(/: the curves of entities ([\d, ]+), or parts of them, close no outline, so they add no material\. The outlines that do close were used$/, (_, ids: string) => `: ${ids.includes(',') ? 'entities' : 'entity'} ${ids} ${ids.includes(',') ? 'have' : 'has'} an open end, so no area. That's right for a rib, a thin wall or a path to sweep along, and an extrude of closed areas goes without`);

/**
 * Runs a tool that changes the document, then brings the UI up to date. `called` sees the kernel's answer before that:
 * it can say how things are going, or take the change back in the kernel and throw, and then nothing on the page moves.
 */
export function mutate(tool: string, args: object = {}, called?: (r: ToolResult) => void | Promise<void>, how: How = {}): Promise<ToolResult> {
  return change(() => {
    how.start?.(lastGood);
    return mutateNow(tool, args, called);
  }, kindOf(tool, args, how.whole || !!called));
}
/**
 * `start` is told the document as it is when the change's turn comes. `whole` is for who needs to know what came of it:
 * others may be broken off when the next change makes them outdated, and their result says so.
 */
interface How { start?: (before: string) => void; whole?: boolean }
const kindOf = (tool: string, args: object, whole = false): Kind => ({ touch: touchOf(tool, args), breakable: !whole && BREAKABLE.has(tool) });

/**
 * One step of bringing the kernel's document to another text, as a tool call. `rebuilds` when the tool says how the build
 * went. `adds` is the id a feature had, put back under the id the kernel gives it now.
 */
interface Change { tool: string; args: object; rebuilds: boolean; adds?: number; suppress?: boolean }
const sameJson = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
/**
 * A document as it reads for comparing: the next free id isn't part of what it is, nor is where among its variables the
 * copies of shared ones are.
 */
const comparable = (d: any) => {
  const { next_id: _n, app, features, parameters = [], ...rest } = d;
  const copies = copiesIn(d);
  const isCopy = (p: any) => copies.includes(p.name);
  return JSON.stringify([rest, parameters.filter((p: any) => !isCopy(p)), parameters.filter(isCopy).sort((a: any, b: any) => (a.name < b.name ? -1 : 1)), app ?? null, features]);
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
  const copies = copiesIn(to);
  const own = (names: string[]) => names.filter((n) => !copies.includes(n));
  if (!sameJson(own(order), own(willParams.map((p) => p.name)))) return null;
  const set = (p: any) => steps.push({ tool: 'parameter_set', args: { name: p.name, value: p.value }, rebuilds: true });
  // New ones first, as those that change may use them.
  for (const p of willParams) if (!wasParams.some((x) => x.name === p.name)) set(p);
  for (const p of willParams) if (wasParams.some((x) => x.name === p.name && !sameJson(x.value, p.value))) set(p);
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
      // An edit keeps the parts it doesn't mention, so going back to all of them says so. The same goes for the
      // numbers a hole feature's holes have, and those that are gone. Neither is written while the numbers are only the
      // order, so it's said even if neither text has them.
      const cleared = f.type === 'hole' ? Object.fromEntries(['numbers', 'gone'].filter((k) => !(k in newOp)).map((k) => [k, null])) : {};
      steps.push({ tool: 'feature_edit', args: { id: f.id, feature: { ...newOp, ...cleared, ...(newOp.bodies ? {} : { bodies: [] }) } }, rebuilds: true });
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
export function returnTo(text: string | (() => string), from = -1): Promise<ToolResult> {
  // Shared variables may have changed since it was that. A function is asked once its turn comes, with all before it done.
  return change(() => returnNow(upToDate(typeof text === 'string' ? text : text())), { touch: () => from, breakable: true });
}

/**
 * The steps from one text to another, if that's the quick way. Each step builds what it changed and all after it, so many
 * of them, as a configuration that sets every variable, take longer than opening it, where the kernel builds only what differs.
 */
function quickSteps(from: string, to: string) {
  const found = from ? stepsBetween(from, to) : null;
  return found && found.filter((s) => s.rebuilds).length <= 12 ? found : null;
}

/** Takes an engine's document through some steps. Null if one was refused, or it didn't come out as `text`, nor, if that's given, `alike`. */
async function takeSteps(on: Engine, steps: Change[], text: string, alike?: (shown: string) => boolean, refused?: { id?: number }): Promise<{ last: ToolResult | null; shown: ToolResult } | null> {
  let last: ToolResult | null = null;
  for (const s of steps) {
    const may = on === engine && !!making?.breakable && BREAKABLE.has(s.tool);
    let r = await on.call(s.tool, s.args, may);
    if (r.ok && s.adds !== undefined) {
      // One broken off doesn't say, and is seen by the text in the end.
      const id = r.broken ? s.adds : Number(/\(id (\d+)\)/.exec(r.text)?.[1]);
      // It comes back under the id it had, or not at all.
      if (id !== s.adds) return null;
      if (s.suppress) r = await on.call('feature_suppress', { id, suppressed: true }, may);
    }
    if (!r.ok) { if (refused && /^feature_(add|edit)$/.test(s.tool)) refused.id = s.adds ?? (s.args as { id?: number }).id; return null; }
    // A summary is only good if nothing changed after it.
    last = s.rebuilds && !r.broken ? r : null;
  }
  const shown = await on.call('document_show', { omit_texts_over: BIG_TEXT });
  try {
    return comparable(JSON.parse(shown.text)) === comparable(JSON.parse(text)) || alike?.(shown.text) ? { last, shown } : null;
  } catch {
    return null;
  }
}

/** Whether two texts differ in the folders of the variables, what's written about them, or notes on the model, and nothing else. */
function onlyFolders(a: string, b: string) {
  if (!a || !/"(variable_folders|variable_notes|remarks|onshape)"/.test(a) && !/"(variable_folders|variable_notes|remarks|onshape)"/.test(b)) return false;
  const without = (text: string) => {
    const d = JSON.parse(text);
    delete d.app?.variable_folders;
    delete d.app?.variable_notes;
    delete d.app?.remarks;
    delete d.app?.onshape;
    if (d.app && !Object.keys(d.app).length) delete d.app;
    return comparable(d);
  };
  return without(a) === without(b);
}
/** Takes the open document to a text with other folders. No shape comes from them, so nothing is built or drawn again. */
async function takeFolders(text: string): Promise<ToolResult> {
  const { app } = JSON.parse(text);
  const r = await engine.call('app_set', app ? { app } : {});
  if (!r.ok) throw new ToolError(tidyError(r.text));
  const shown = await engine.call('document_show', { omit_texts_over: BIG_TEXT });
  lastGood = shown.text;
  batch(() => {
    setDoc('app', reconcile(app ?? {}));
    setEdition((n) => n + 1);
  });
  saveSoon();
  return r;
}

/** `selected` keeps what's selected, for a change that leaves every feature there. */
async function returnNow(text: string, selected = false): Promise<ToolResult> {
  forgetAreas();
  const deselect = () => {
    if (selected) return;
    setSelectedFeature(null);
    setSelectedRegions(null);
  };
  if (lastGood && text === lastGood) {
    deselect();
    await syncFrom(null, performance.now());
    return { ok: true, text: '', content: [] };
  }
  if (onlyFolders(lastGood, text)) return takeFolders(text);
  const steps = quickSteps(lastGood, text);
  if (steps) {
    const t0 = performance.now();
    let done;
    try {
      done = await takeSteps(engine, steps, text);
    } catch (e) {
      if (e instanceof EngineCrash) throw new ToolError(e.message === 'Stopped' ? 'Stopped. The model is back to its last good state.' : 'The kernel crashed on this step, so that change was undone.', e.message);
      throw e;
    }
    if (done) {
      // As opening it would: what was selected may be gone.
      deselect();
      await syncFrom(done.last, t0, done.shown);
      return done.last ?? done.shown;
    }
  }
  return mutateNow('document_open', { text });
}

/**
 * The feature a refused document is refused for: the first without which what's above it can be opened. Turned off,
 * features are only read and nothing is built. What's open afterwards is one of those, for the caller to take back. Not
 * looked for in a large document, whose own parts would all have to be built again after it.
 */
async function unreadable(text: string): Promise<number | undefined> {
  const d = JSON.parse(text), all = (d.features ?? []).map((f: any) => ({ ...f, suppressed: true }));
  if (!all.length || all.length > 80) return undefined;
  const opens = async (n: number) => (await engine.call('document_open', { text: JSON.stringify({ ...d, features: all.slice(0, n) }) })).ok;
  if (!(await opens(0)) || (await opens(all.length))) return undefined;
  let [good, bad] = [0, all.length];
  while (bad - good > 1) { const mid = (good + bad) >> 1; if (await opens(mid)) good = mid; else bad = mid; }
  return all[bad - 1].id;
}

/** What a whole new text of the open Part Studio is checked by. `alike` says whether what the kernel made of it is it, however the kernel writes it. */
export interface Written { text: string; alike: (shown: string) => boolean; /** Why it can't stay, from how each feature came out before and with it, or null. */ refuse: (was: Step[], now: Step[]) => string | null; /** What a feature the kernel won't read is called in the text, with its line. */ where: (id: number) => string }
/**
 * Takes the open Part Studio to a text made from the one it has, as one step to undo. Only what differs is built. If that
 * isn't possible, or it's refused, the kernel is taken back before anything on the page has moved. Null if nothing differs.
 */
export function takeWritten(next: (now: string) => Written): Promise<ToolResult | null> {
  return change(async () => {
    const before = lastGood, t0 = performance.now(), { text, alike, refuse, where } = next(before), goal = upToDate(text);
    if (comparable(JSON.parse(goal)) === comparable(JSON.parse(before))) return null;
    try {
      // The page only knows how those above the rollback bar came out.
      const was = doc.rollback === null ? doc.steps : readSummary((await engine.call('rebuild')).text)?.features ?? [], steps = quickSteps(before, goal);
      const refused: { id?: number } = {};
      let done = steps && (await takeSteps(engine, steps, goal, alike, refused)), why: string | null = null;
      if (!done) {
        const last = await engine.call('document_open', { text: goal });
        if (last.ok) done = { last, shown: await engine.call('document_show', { omit_texts_over: BIG_TEXT }) };
        else {
          const id = refused.id ?? (await unreadable(goal));
          why = `${id === undefined ? '' : `${where(id)}: `}${tidyError(last.text)}`;
        }
      }
      const said = done && (done.last ?? (await engine.call('rebuild')));
      const came = readSummary(said?.text ?? '');
      plainRegionErrors(JSON.parse(goal), came);
      why ??= refuse(was, came?.features ?? []);
      if (why !== null) {
        const now = (await engine.call('document_show', { omit_texts_over: BIG_TEXT })).text, back = quickSteps(now, before);
        if (now !== before && !(back && (await takeSteps(engine, back, before)))) await engine.call('document_open', { text: before });
        // The lists for picking are of the model up to the bar.
        if (doc.rollback !== null) await engine.call('rebuild', rollbackArgs());
        throw new ToolError(why);
      }
      const features = JSON.parse(done!.shown.text).features ?? [], bar = doc.rollback === null ? null : doc.features[doc.rollback]?.id;
      if (!features.some((f: any) => f.id === selectedFeature())) setSelectedFeature(null);
      setSelectedRegions(null);
      // The rollback bar stays behind the feature it was behind.
      if (bar !== null) { const at = features.findIndex((f: any) => f.id === bar); setDoc('rollback', at >= 0 ? at : Math.min(doc.rollback!, features.length - 1)); }
      await syncFrom(said, t0, done!.shown);
      pushUndo(before);
      return said;
    } catch (e) {
      if (e instanceof EngineCrash) throw new ToolError(e.message === 'Stopped' ? 'Stopped. The model is back to its last good state.' : 'The kernel crashed on this step, so that change was undone.', e.message);
      throw e;
    }
  });
}

/** An engine set aside is being brought up to date. Its Part Studio waits for that before it opens. */
let catching: Promise<unknown> = Promise.resolve();
/**
 * The engine kept for a Part Studio that isn't open, holding `text`. If a shared variable changed since it was left, its
 * document takes that change here, so only what uses the variable is built. Null if it has none, or it can't be done so.
 */
export async function engineUpToDate(tab: string, text: string): Promise<Engine | null> {
  // One that was left as it was opened has it soon, where another engine would build it all from the start.
  await arrivals().get(tab);
  const run = catching.then(async () => {
    const held = heldEngine(tab);
    if (!held || held.text === null || held.engine.busy) return null;
    if (held.text === text) return held.engine;
    const steps = quickSteps(held.text, text);
    if (!steps) return null;
    // Until it's done, what it holds isn't known.
    held.text = null;
    const done = await takeSteps(held.engine, steps, text).catch(() => null);
    if (!done) return null;
    held.text = text;
    return held.engine;
  });
  catching = run;
  return run;
}

const TAKES_EXPRESSIONS = ['feature_add', 'feature_edit', 'parameter_set', 'bend_edit'];
const DROPS_EXPRESSIONS = ['feature_edit', 'feature_delete', 'parameter_set', 'parameter_remove', 'bend_edit'];

/**
 * Gives the kernel's document the shared variables a change is about to use and it doesn't have yet. Gives back how to take
 * them out again, for a change that's refused, or null when there were none.
 */
async function bringShared(tool: string, args: object): Promise<(() => Promise<void>) | null> {
  if (!shared().length || !TAKES_EXPRESSIONS.includes(tool)) return null;
  const used = namesUsed(tool === 'parameter_set' ? { value: (args as { value: unknown }).value, values: Object.values((args as { values?: object }).values ?? {}) } : tool === 'bend_edit' ? args : { feature: (args as { feature: unknown }).feature });
  const missing = shared().filter((v) => used.has(v.name) && !doc.parameters.some((p) => p.name === v.name));
  if (!missing.length) return null;
  const app = (copies: string[]) => engine.call('app_set', (({ app }) => (app ? { app } : {}))({ app: appNaming(doc.app, copies) }));
  const had = copiesIn(doc);
  for (const v of missing) await engine.call('parameter_set', { name: v.name, value: v.now }, !!making?.breakable);
  await app([...had, ...missing.map((v) => v.name)]);
  return async () => {
    for (const v of missing) await engine.call('parameter_remove', { name: v.name });
    await app(had);
  };
}

/** Takes out the copies of shared variables a change has left unused, so the Part Studio isn't built again for them. */
async function dropShared(tool: string): Promise<ToolResult | undefined> {
  if (!DROPS_EXPRESSIONS.includes(tool) || (!shared().length && !copiesIn(doc).length)) return undefined;
  const shown = await engine.call('document_show', { omit_texts_over: BIG_TEXT });
  const d = JSON.parse(shown.text);
  const gone: string[] = [];
  for (const name of unusedCopies(d)) if ((await engine.call('parameter_remove', { name }, !!making?.breakable)).ok) gone.push(name);
  if (!gone.length) return shown;
  const app = appNaming(d.app, copiesIn(d).filter((n) => !gone.includes(n)));
  await engine.call('app_set', app ? { app } : {});
  return undefined;
}

/** Whether a name in the open Part Studio means the shared variable, rather than one of its own. */
export const isShared = (name: string) => !!sharedByName(name) && (copiesIn(doc).includes(name) || !doc.parameters.some((p) => p.name === name));
/** The open Part Studio's own variables, without its copies of shared ones. */
export const ownParameters = () => {
  const copies = copiesIn(doc);
  return doc.parameters.filter((p) => !copies.includes(p.name));
};
/** What every name an expression here can use comes to, for the sketch solver. */
export const namedValues = (): Record<string, number> => ({ ...Object.fromEntries(shared().map((v) => [v.name, v.now])), ...doc.env });

const listed = (names: string[]) => (names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : names[0]);

/**
 * Changes the shared variables, and takes the open Part Studio to `goal`, a text of its own, with them. The other Part
 * Studios that use what changed have their texts changed here, and are built when they're next needed. It's all or
 * nothing: a variable in use can't go, and a value a Part Studio can't take is refused, before anything has changed.
 */
async function shareNow(ops: SharedOp[], goal: string) {
  // Folders alone change no value and no text.
  const folders = foldersAfter(sharedFolders(), ops, () => {
    if (ops.every(isAside)) throw new ToolError('Their folders have been changed since.');
  });
  const notes = notesAfter(sharedNotes(), ops, () => {
    if (ops.every(isAside)) throw new ToolError('What’s written about it has been changed since.');
  });
  const keepFolders = () => {
    if (JSON.stringify(notes) !== JSON.stringify(sharedNotes())) {
      setSharedNotes(notes);
      if (Object.keys(notes).length) storage.set(NOTES_KEY, JSON.stringify(notes));
      else storage.remove(NOTES_KEY);
    }
    if (sameItems(folders, sharedFolders())) return;
    setSharedFolders(folders);
    if (folders.length) storage.set(FOLDERS_KEY, JSON.stringify(folders));
    else storage.remove(FOLDERS_KEY);
  };
  if (ops.every(isAside)) {
    const text = upToDate(goal);
    if (text !== lastGood) await returnNow(text, true);
    return keepFolders();
  }
  const refuse = (e: unknown): never => { throw e instanceof EngineCrash ? e : new ToolError((e as Error).message); };
  const others = studios.others();
  const texts = [{ name: studios.here(), text: goal }, ...others];
  let next: Shared[];
  try {
    for (const o of ops) {
      if (isAside(o)) continue;
      if (isRename(o)) {
        for (const t of texts) {
          const d = JSON.parse(t.text || '{}');
          if (copiesIn(d).includes(o.rename) && d.parameters.some((p: any) => p.name === o.to)) throw new Error(`${t.name} uses ${o.rename} and has a variable ${o.to} of its own.`);
        }
      } else if (o.to === null) {
        const users = texts.filter((t) => t.text && copiesIn(JSON.parse(upToDate(t.text))).includes(o.name)).map((t) => t.name).concat(assemblies.using(o.name).map((t) => t.name));
        if (users.length) throw new Error(`${o.name} can’t be removed while ${listed(users)} ${users.length > 1 ? 'use' : 'uses'} it.`);
      }
    }
    const list = applied(shared(), ops);
    const now = await evaluate(list);
    // Those that stay the same stay the same objects, so the panel keeps their rows, and where the person is typing.
    next = list.map((v) => {
      const was = sharedByName(v.name), to = { ...v, now: now.get(v.name)! };
      return was && was.value === to.value && was.now === to.now ? was : to;
    });
  } catch (e) {
    return refuse(e);
  }
  const after = texts.map((t) => (t.text ? upToDate(renamed(t.text, ops), next) : t.text));
  for (const [i, text] of after.entries()) {
    if (!text || text === texts[i].text) continue;
    const d = JSON.parse(text);
    if (!ownUsesCopies(d)) continue;
    await evaluate(d.parameters).catch((e) => refuse(e instanceof EngineCrash ? e : new Error(`${texts[i].name} can’t take that: ${(e as Error).message}`)));
  }
  // The open one first: if that's stopped, or the kernel crashes, nothing has changed anywhere.
  if (after[0] !== lastGood) await returnNow(after[0], true);
  setShared(next);
  storage.set(SHARED_KEY, JSON.stringify(next));
  keepFolders();
  others.forEach((s, i) => { if (after[i + 1] !== s.text) s.put(after[i + 1]); });
  renameSteps(ops);
  for (const o of ops) if (isRename(o)) assemblies.renamed(o.rename, o.to);
  flushAutosave();
}

/** What can be asked of the shared variables at once, as one step to undo. `share` takes names of the open Part Studio's own. */
export interface SharedChange { set?: Record<string, Value>; remove?: string[]; share?: string[]; rename?: { from: string; to: string }; /** The open Part Studio's own variables, changed in the same step. */ own?: Record<string, Value>; /** What's written about some of them, or empty. */ notes?: Notes; /** The folders they're in after it all. */ folders?: Item[] }
export function changeShared(c: SharedChange): Promise<void> {
  return change(async () => {
    const before = lastGood;
    const ops: SharedOp[] = [];
    let goal = before;
    // With an assembly or a drawing open it's a step of that tab's.
    const outside = studios.outside(), why = outside?.midway();
    if (why) throw new ToolError(why);
    if (outside && c.share?.length) throw new ToolError(`${studios.here()} has no variables of its own to share. Open the Part Studio that has ${listed(c.share)}.`);
    for (const name of c.share ?? []) {
      const p = ownParameters().find((x) => x.name === name);
      if (!p) throw new ToolError(`This Part Studio has no variable ${name} of its own.`);
      ops.push({ name, from: null, to: p.value });
      // What's written about it goes along, over whatever there was of one of that name before.
      const text = ownNotes()[name] ?? null;
      if (text !== (sharedNotes()[name] ?? null)) ops.push({ note: name, from: sharedNotes()[name] ?? null, to: text });
      goal = madeCopy(goal, name);
    }
    if (c.own && Object.keys(c.own).length) {
      const names = ownParameters().map((p) => p.name), gone = Object.keys(c.own).find((n) => !names.includes(n));
      if (outside || gone) throw new ToolError(`This Part Studio has no variable ${gone ?? listed(Object.keys(c.own))} of its own.`);
      const d = JSON.parse(goal);
      for (const p of d.parameters) if (Object.hasOwn(c.own, p.name)) p.value = c.own[p.name];
      goal = JSON.stringify(d, null, 2);
    }
    for (const [name, to] of Object.entries(c.set ?? {})) {
      const from = sharedByName(name)?.value ?? null;
      if (from !== to) ops.push({ name, from, to });
    }
    for (const name of c.remove ?? []) {
      const v = sharedByName(name);
      if (!v) throw new ToolError(`There’s no shared variable ${name}.`);
      ops.push({ name, from: v.value, to: null });
      if (sharedNotes()[name]) ops.push({ note: name, from: sharedNotes()[name], to: null });
    }
    for (const [name, to] of Object.entries(c.notes ?? {})) if ((sharedNotes()[name] ?? '') !== to) ops.push({ note: name, from: sharedNotes()[name] ?? null, to: to || null });
    if (c.rename && c.rename.from !== c.rename.to) ops.push({ rename: c.rename.from, to: c.rename.to });
    if (c.folders && !sameItems(c.folders, sharedFolders())) ops.push({ folders: c.folders, was: c.rename ? foldersAfter(sharedFolders(), ops, () => {}) : sharedFolders() });
    if (!ops.length && !c.own) return;
    if (ops.some((o) => !isAside(o) && !isRename(o))) await assemblies.remember();
    await shareNow(ops, goal);
    if (outside) await outside.follow(inverse(ops));
    else pushUndo(renamed(before, ops), inverse(ops));
  });
}

/** Has the open Part Studio use the shared variable in place of its own of the same name. */
export function useSharedFor(name: string): Promise<void> {
  return change(async () => {
    const before = lastGood;
    await returnNow(upToDate(madeCopy(before, name)), true);
    pushUndo(before);
  });
}
/** Keeps the promises the open Part Studio is checked for, in its app data, as one step to undo. */
export function keepChecks(list: object[]): Promise<void> {
  return change(async () => {
    const before = lastGood, d = JSON.parse(before);
    const { checks: _, ...app } = d.app ?? {};
    if (list.length) app.checks = list;
    if (Object.keys(app).length) d.app = app;
    else delete d.app;
    await returnNow(upToDate(JSON.stringify(d, null, 2)), true);
    pushUndo(before);
  });
}
/** Keeps the folders the open Part Studio's own variables are in, as one step to undo. */
export const keepOwnFolders = (items: Item[]) => keepAside('variable_folders', (was) => (sameItems(readItems(was), items) ? null : items.length ? items : undefined));
/** What's written about the open Part Studio's own variables. */
export const ownNotes = (): Notes => notesFrom(doc.app?.variable_notes);
/** Writes something about some of them, or nothing where it's empty, as one step to undo. */
export const keepOwnNotes = (texts: Notes) => keepAside('variable_notes', (kept) => {
  const was = notesFrom(kept), names = ownParameters().map((p) => p.name);
  const now = notesFrom(Object.fromEntries(Object.entries({ ...was, ...texts }).filter(([n]) => names.includes(n))));
  return JSON.stringify(now) === JSON.stringify(was) ? null : Object.keys(now).length ? now : undefined;
});
/** Changes the notes on the open Part Studio's model, as one step to undo. */
export const keepRemarks = (next: (list: any[]) => any[]) => keepAside('remarks', (kept) => {
  const was = Array.isArray(kept) ? kept : [], now = next(was);
  return JSON.stringify(now) === JSON.stringify(was) ? null : now.length ? now : undefined;
});
/** Changes what's kept of the import from Onshape, as one step to undo. */
export const keepFaults = (next: (list: any[]) => any[]) => keepAside('onshape', (kept: any) => {
  const was = Array.isArray(kept?.faults) ? kept.faults : [], now = next(was);
  return now.length === was.length ? null : now.length ? { ...kept, faults: now } : undefined;
});
/** Keeps something in the open Part Studio's app data that nothing is built by. `next` gives null to leave it, or undefined to take it out. */
function keepAside(key: 'variable_folders' | 'variable_notes' | 'remarks' | 'onshape', next: (was: unknown) => unknown): Promise<void> {
  return change(async () => {
    const before = lastGood, d = JSON.parse(before);
    const { [key]: was, ...app } = d.app ?? {}, to = next(was);
    if (to === null) return;
    if (to !== undefined) app[key] = to;
    if (Object.keys(app).length) d.app = app;
    else delete d.app;
    await takeFolders(JSON.stringify(d));
    pushUndo(before);
  });
}
export const sharedUsers = (name: string) => usersOf(name, lastGood);

const staysWords = (why: string) => `The shared variables stay as they are. ${why}`;
/** Takes the shared variables a step back or forward for an assembly or a drawing. What undoes that, or null if they had to stay. */
export function returnShared(ops: SharedOp[]): Promise<SharedOp[] | null> {
  return change(async () => {
    try {
      await shareNow(ops, lastGood);
      return inverse(ops);
    } catch (e) {
      if (!(e instanceof ToolError) || e.crash) throw e;
      toast(staysWords(e.message), 'info');
      return null;
    }
  });
}

/** A change's expressions without units, which a person's have lost already and Claude's may have. */
function plainArgs(tool: string, args: object): object {
  if (!TAKES_EXPRESSIONS.includes(tool)) return args;
  const text = JSON.stringify(args);
  if (!/[\d.)]\s*(mm|cm|m|in|inch|deg|[”″°]|\\")(?![\p{Alphabetic}\p{N}_])/iu.test(text)) return args;
  const out = JSON.parse(text);
  const fn = (e: string) => { const plain = withoutUnits(e); return plain === e ? e : (numberOr(plain) as string); };
  if (tool !== 'parameter_set') eachExpression(out, fn);
  else {
    if (typeof out.value === 'string') out.value = fn(out.value);
    for (const [k, v] of Object.entries(out.values ?? {})) if (typeof v === 'string') out.values[k] = fn(v);
  }
  return out;
}

/** These parts as they are now: one that has been joined to another since goes by that one. */
async function presentParts(names: string[]): Promise<string[]> {
  const parts = mesh()?.parts ?? [];
  if (names.every((n) => parts.some((p) => p.name === n))) return names;
  const r = await engine.call('faces_list');
  const faces: FaceInfo[] = r.ok ? JSON.parse(r.text) : [];
  const now = names.flatMap((n) => (parts.some((p) => p.name === n) ? [n] : parts.filter((p) => p.faces.some((i) => faces[i]?.name.startsWith(`${n.split('.')[0]}:`))).map((p) => p.name)));
  return now.length ? [...new Set(now)] : names;
}

async function mutateNow(tool: string, args: object = {}, called?: (r: ToolResult) => void | Promise<void>): Promise<ToolResult> {
  {
    args = plainArgs(tool, args);
    const t0 = performance.now();
    const name = (args as { name?: string }).name;
    if ((tool === 'parameter_set' || tool === 'parameter_remove') && name && copiesIn(doc).includes(name)) throw new ToolError(sharedWords(name));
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
      if (tool === 'document_open' || tool === 'document_new') forgetAreas();
      const takeOut = await bringShared(tool, args);
      const given = args as { id?: number; feature?: any };
      const scope = (tool === 'feature_add' || tool === 'feature_edit') && given.feature ? scopeToGive(given.feature, tool === 'feature_edit' ? doc.features.find((f) => f.id === given.id) : null, doc.features) : undefined;
      // The parts are looked up in the shape on show.
      if (scope && behind) await syncFrom(null, t0, undefined, true);
      if (scope) args = { ...args, feature: { ...given.feature, bodies: await presentParts(scope) } };
      let followed = false;
      try {
        try {
          const call = engine.call(tool, { ...args, ...barAfter(tool, args) }, !called && !!making?.breakable && BREAKABLE.has(tool));
          if (onItsWay && tool === 'document_open') Object.assign(onItsWay, { by: engine, call });
          r = await unlessLeft(call);
        } finally {
          opening = null;
          clearTimeout(slow);
          if (notice !== null) dismissToast(notice);
        }
        if (!r.ok) throw new ToolError(tidyError(r.text), undefined, tidyError(r.text, true));
        await called?.(r);
        if (tool === 'feature_edit' && doc.features.some(copiesFeatures)) {
          const now = JSON.parse((await engine.call('document_show', { omit_texts_over: BIG_TEXT })).text).features ?? [];
          for (const c of copiesToFollow(doc.features, now)) {
            const { bodies: _, ...copy } = opOf(now.find((f: any) => f.id === c.id));
            followed = (await engine.call('feature_edit', { id: c.id, feature: { ...copy, bodies: c.bodies }, ...barAfter('feature_edit', c) }, !called && !!making?.breakable)).ok || followed;
          }
        }
      } catch (e) {
        if (!(e instanceof EngineCrash)) await takeOut?.();
        throw e;
      }
      // Adding at the rollback bar moves the bar past the new feature, and deleting above it keeps it where it was.
      if (tool === 'feature_add' && doc.rollback !== null && ((args as { position?: number }).position ?? Infinity) <= doc.rollback + 1) setDoc('rollback', doc.rollback + 1);
      if (deleting >= 0 && doc.rollback !== null && deleting <= doc.rollback) setDoc('rollback', Math.max(doc.rollback - 1, 0));
      // What's selected on a document's shape of last time is there in the document too.
      if ((tool === 'document_new' || tool === 'document_open') && !lastTime()) {
        setSelectedFeature(null);
        setSelectedRegions(null);
      }
      const upgraded = tool === 'document_open' && [await upgradeHiddenCopies(), await upgradeAxes()].some(Boolean);
      const had = r.broken && tool === 'feature_add' ? new Set(doc.features.map((f) => f.id)) : null;
      await syncFrom(upgraded || followed || r.broken ? null : r, t0, await dropShared(tool));
      // Whoever added a feature goes on with it by its id.
      if (had) r = { ...r, text: `(id ${doc.features.find((f) => !had.has(f.id))?.id})` };
      return behind ? { ...r, broken: true } : { ...r, broken: undefined };
    } catch (e) {
      // Stopped while opening, which a large import makes slow: open it again with the feature it was on suppressed.
      const text = (args as { text?: unknown }).text;
      if (e instanceof EngineCrash && e.message === 'Stopped' && tool === 'document_open' && typeof text === 'string') {
        const on = stoppedOn ?? bigImportIn(text);
        stoppedOn = null;
        const off = on !== null ? suppressedIn(text, on) : null;
        if (off) {
          asGiven = false;
          // The shape of last time has the feature in it that's left off now.
          dropLast();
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

/**
 * The document without what an open dialog has in it, which is what its Cancel goes back to. Changes made beside the
 * dialog go into it too, so they stay. `steps` are those of them that can be undone, and `undone` those that can be redone.
 */
let beside: { text: string; steps: number; undone: number; changed: () => void } | null = null;
/** A dialog opens. `changed` is told of every change made beside it. */
export const besideFrom = (text: string, changed: () => void) => { beside = { text, steps: 0, undone: 0, changed }; };
/** It closes. The document without what it did. */
export function besideDone(): string {
  const text = beside!.text;
  beside = null;
  return text;
}
/** Takes a change that was made beside the dialog into the text its Cancel goes back to. */
export function keepBeside(before: string) {
  if (!beside) return;
  beside.text = upToDate(carried(beside.text, before, lastGood));
  beside.changed();
}

/**
 * Takes back the undo step of a dialog that was closed and opens again, with its feature. Steps made since go back to
 * the document without that feature, and so does the dialog's Cancel, to the text this gives.
 */
export function dropUndo(before: string, id: number): string {
  let at = undoStack.length - 1;
  while (at >= 0 && undoStack[at].text !== before) at--;
  const since = at >= 0 && at < undoStack.length - 1;
  if (at >= 0) undoStack.splice(at, 1);
  if (since) for (const s of undoStack.slice(at)) s.text = upToDate(without(s.text, id));
  setCanUndo(undoStack.length > 0);
  return since ? upToDate(without(lastGood, id)) : before;
}
/** `sharing` is what going back does to the shared variables, for a step that changed them. */
export function pushUndo(before: string, sharing?: SharedOp[]) {
  if (beside) {
    // A shared variable's new name is in the document already, and in `before`.
    beside.text = renamed(beside.text, inverse(sharing ?? []));
    pushStep(undoStack, beside.text, sharing);
    beside.steps++;
    beside.undone = 0;
    keepBeside(before);
  } else pushStep(undoStack, before, sharing);
  redoStack = [];
  setCanUndo(true);
  setCanRedo(false);
}

const sharedWords = (name: string) => `${name} is shared by the whole document, so it’s changed there and not in this Part Studio.`;

/** A change with its own undo step. */
export async function commit(tool: string, args: object = {}, whole = false) {
  // Two of one name by accident would leave this Part Studio with another value than the rest.
  if (tool === 'parameter_set' && isShared((args as { name: string }).name)) throw new ToolError(sharedWords((args as { name: string }).name));
  return change(async () => {
    const before = lastGood;
    const r = await mutateNow(tool, args);
    pushUndo(before);
    return r;
  }, kindOf(tool, args, whole));
}

/** Sets several variables as one change to undo, all or none. They can use each other in any order. Null if they all have those values already. */
export async function setParameters(values: Record<string, number | string>, whole = false): Promise<ToolResult | null> {
  for (const name of Object.keys(values)) if (isShared(name)) throw new ToolError(sharedWords(name));
  return change(async () => {
    const now = new Map(doc.parameters.map((p) => [p.name, String(p.value)]));
    const changed = Object.entries(values).filter(([name, value]) => now.get(name) !== String(value));
    if (!changed.length) return null;
    const before = lastGood;
    const r = await mutateNow('parameter_set', { values: Object.fromEntries(changed) });
    pushUndo(before);
    return r;
  }, kindOf('parameter_set', { values }, whole));
}

/**
 * Configurations, as Onshape's: named sets of the variables' values, kept in the document's app data. Choosing one sets
 * every variable it names, as one change to undo. They're of the Part Studio's own: a shared variable isn't in one, and
 * one shared since stays as it is.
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
  const values = Object.fromEntries(ownParameters().map((p) => [p.name, p.value]));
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
  const before = lastingText();
  for (const [param, value] of Object.entries(c.values)) {
    if (isShared(param)) continue;
    const now = doc.parameters.find((p) => p.name === param);
    if (!now || String(now.value) !== String(value)) await mutate('parameter_set', { name: param, value });
  }
  await mutate('app_set', appWith({ configuration: name }));
  pushUndo(before);
}

/**
 * Goes a step back or forward. Shared variables go back only with the step that changed them, and in every Part Studio;
 * past any other step they stay as they are. One that can't go back, because it's been changed since or another Part
 * Studio uses it, stays, and that's said.
 */
function takeStep(from: () => UndoStep[], to: () => UndoStep[]) {
  return change(async () => {
    const step = from().pop();
    if (!step) return;
    // With a dialog open, only what was done beside it goes back, and what's in the dialog stays.
    const held = beside, now = lastGood;
    const here: UndoStep = { text: held ? held.text : now };
    const goal = (text: string) => (held ? carried(now, held.text, text) : text);
    const arrived = () => {
      if (!held || beside !== held) return;
      const by = from() === undoStack ? 1 : -1;
      held.steps -= by;
      held.undone += by;
      held.text = upToDate(renamed(step.text, step.shared ?? []));
      held.changed();
    };
    to().push(here);
    setCanUndo(undoStack.length > 0);
    setCanRedo(redoStack.length > 0);
    if (step.shared) {
      try {
        await shareNow(step.shared, goal(step.text));
        // Its text took any new name along with the rest of the steps.
        here.shared = inverse(step.shared);
        arrived();
        if (held) return;
        setSelectedFeature(null);
        setSelectedRegions(null);
        return;
      } catch (e) {
        if (!(e instanceof ToolError) || e.crash) throw e;
        toast(staysWords(e.message), 'info');
      }
    }
    const lost = step.text.includes('"shared"') ? copiesIn(JSON.parse(step.text)).filter((n) => !sharedByName(n)) : [];
    if (lost.length) toast(`${listed(lost)} ${lost.length > 1 ? 'aren’t' : 'isn’t'} shared any more, so this Part Studio has its own.`, 'info');
    await returnNow(upToDate(goal(step.text)), !!held);
    arrived();
  }, { touch: ALL, breakable: true });
}

/** With a dialog open, whether something done beside it can be undone, or redone. Null without one. */
export const besideSteps = () => (beside ? { undo: beside.steps > 0, redo: beside.undone > 0 } : null);
export const undo = () => takeStep(() => undoStack, () => redoStack);
export const redo = () => takeStep(() => redoStack, () => undoStack);

/** Takes this Part Studio as another program left it in the file, as a step that can be undone. */
export function takeOutside(text: string) {
  return change(async () => {
    const before = lastGood;
    await returnNow(upToDate(text), true);
    pushUndo(before);
    saveSoon();
  });
}

/** Writes the autosave now, for when the page is about to go away. */
export function flushAutosave() {
  clearTimeout(saveTimer);
  write();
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
export interface DocMemory { text: string | null; rollback: number | null; undo: UndoStep[]; redo: UndoStep[] }
export const rememberDoc = (): DocMemory => ({ text: lastingText(), rollback: doc.rollback, undo: undoStack, redo: redoStack });

const crashed = (e: unknown) => e instanceof EngineCrash || (e instanceof ToolError && !!e.crash);
/** What the engine being brought up to date held before, which isn't the document yet. */
let before: string | null = null;
/**
 * Brings a document up in the kernel. From the start until it's there it counts as being opened, and its shape of last
 * time is shown if it's been kept. If it can't be opened this throws and it still counts so, for whoever asked to put
 * something in its place.
 */
async function bringUp(text: string | null, look: { rollback: number | null; seen?: () => void } | null, run: () => Promise<unknown>) {
  arriving = text;
  standIn = untouched = null;
  before = null;
  asGiven = true;
  setOpens(true);
  openingLook = text ? look : null;
  if (text && look) void showLast(text, look.rollback, look.seen);
  try {
    await queue(null, run);
  } catch (e) {
    // Stopped or crashed after the kernel had it, as while it's drawn, it's opened again by itself.
    if (!crashed(e) || !lastGood || lastGood === before || !(await restored)) {
      dropLast();
      throw e;
    }
  }
  looking++;
  cameFrom = text && asGiven ? { given: text, good: lastGood } : null;
  arriving = null;
  untouched = text;
  setOpens(false);
  saveSoon();
}
/**
 * Has the empty document that's open now stand in for one that couldn't be opened. That stays where it's kept until
 * something is made in this one, and is in a version of its own for after that.
 */
function standInFor(text: string | null) {
  if (!text) return;
  arriving = text;
  standIn = lastGood;
  if (!saveKey || storage.get(`${saveKey}.unopened`) === text) return;
  storage.set(`${saveKey}.unopened`, text);
  void import('./versions').then((v) => v.createVersion(`Before ${studios.here()} couldn’t be opened`, '', true)).catch(() => {});
}
export const NOT_OPENED = 'It’s empty for now, and stays kept as it was until you make something here. After that, Versions has it.';
/** Why something couldn't be opened, for reading. */
export const whyNot = (e: unknown) => (e as Error).message.replace(/ The model is back to its last good state\.$/, '').replace(/^Stopped\.?$/, 'It was stopped.');

/** How long the tab that was left stays in view while another opens without anything to show of it yet. */
const STAYS = 700;
/** What an engine to take the place of the one in use has to have open: the document and where the bar is. */
export const openHere = () => ({ text: lastGood, bar: rollbackArgs() });
/**
 * Goes on in another engine, which has `openHere` open already. The document, what can be undone and what's selected stay as
 * they are. False if it can't now, or the document is another by the time it's its turn.
 */
export const goOnIn = (by: Engine, has: ReturnType<typeof openHere>, may: () => boolean) => queue(null, async () => {
  if (behind || lost || opens() || standsIn() || lastGood !== has.text || rollbackArgs().upto !== has.bar.upto || !may()) return false;
  const measured = doc.solid && doc.solid.volume !== undefined ? { volume: doc.solid.volume, area: doc.solid.area, bodies: doc.solid.bodies } : null, { ms } = doc;
  // The other kernel can list the same faces and edges in another order, and what's selected goes by their places in it.
  const picked = selection();
  let there = picked;
  if (picked.faces.length || picked.edges.length) {
    const lists = async (e: Engine) => {
      const [f, g] = await Promise.all([e.call('faces_list'), e.call('edges_list')]);
      return f.ok && g.ok ? { faces: JSON.parse(f.text) as FaceInfo[], edges: JSON.parse(g.text) as EdgeInfo[] } : null;
    };
    const was = await lists(engine), now = await lists(by);
    if (!was || !now || !may()) return false;
    // The pieces of an edge share a name, and are told apart by where they are.
    const find = <T extends { name: string }>(x: T | undefined, list: T[], middle: (x: T) => V3) => {
      const like = list.flatMap((y, i) => (x && y.name === x.name ? [{ i, d: Math.hypot(...middle(x).map((c, k) => c - middle(y)[k])) }] : []));
      return like.length ? [like.reduce((a, b) => (b.d < a.d ? b : a)).i] : [];
    };
    there = { ...picked, faces: picked.faces.flatMap((i) => find(was.faces[i], now.faces, (x) => x.center)), edges: picked.edges.flatMap((i) => find(was.edges[i], now.edges, (x) => x.midpoint)) };
  }
  replaceEngine(by);
  await syncFrom(null, performance.now(), undefined, true);
  if (there !== picked && selection() === picked) setSelection(there);
  setDoc('ms', ms);
  // It's the same part.
  const job = volumeWanted();
  if (job && measured) giveVolume(job, measured as Measured);
  return true;
});
/**
 * Replaces the open document with a tab's. If it can't be read this throws, and the kernel keeps what it had. `seen` is
 * called when its shape of last time is on show. `instead` is the document this one stands in for.
 */
export function showDoc(m: DocMemory, tab?: string, how: { seen?: () => void; instead?: string | null; /** It throws `Left` if another tab is asked for before it's there. */ leavable?: boolean } = {}) {
  return how.leavable && tab !== undefined && m.text ? leavably(tab, () => showDocNow(m, tab, how)) : showDocNow(m, tab, how);
}
async function showDocNow(m: DocMemory, tab: string | undefined, { seen, instead }: { seen?: () => void; instead?: string | null }) {
  const here = tab === undefined || engineTab() === tab, was = { good: '', rollback: doc.rollback }, built = !here && !!m.text && heldEngine(tab!)?.text === m.text;
  setDoc('rollback', m.rollback);
  const late = here || !m.text ? 0 : window.setTimeout(() => { if (opens() && !lastTime()) clearShown(); }, STAYS);
  try {
    await bringUp(m.text, built ? null : { rollback: m.rollback, seen }, async () => {
      await catching;
      was.good = lastGood;
      // The tab's own engine, if it's been kept, still has its document built: only what changed since is done again.
      const held = tab !== undefined ? useEngine(tab, lastGood || null).text : null;
      lastGood = '';
      if (held !== null && m.text) {
        lastGood = before = held;
        await returnNow(m.text);
      } else await mutateNow(m.text ? 'document_open' : 'document_new', m.text ? { text: m.text } : {});
    });
  } catch (e) {
    if (here && !crashed(e) && !(e instanceof Left)) {
      // The kernel still has what was open here.
      lastGood = was.good;
      untouched = null;
      setDoc('rollback', was.rollback);
      arriving = null;
      setOpens(false);
    }
    throw e;
  } finally {
    clearTimeout(late);
  }
  if (instead) standInFor(instead);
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

export const setRollback = (index: number | null) => change(() => rollTo(index), rolling(() => index));
/** What's after the bar isn't wanted. */
const rolling = (to: () => number | null): Kind => ({ touch: () => { const i = to(); return i === null ? Infinity : i + 1; }, breakable: true });

/** Where the rollback bar is, by feature as well as position, while editing takes it somewhere else for a moment. */
export interface HeldBar { index: number | null; feature: number | null }
export const holdBar = (): HeldBar => ({ index: doc.rollback, feature: doc.rollback === null ? null : doc.features[doc.rollback]?.id ?? null });

/** Puts the bar back on the feature it was on. Hidden sketches coming and going may have moved that feature's position. */
export const returnBar = (held: HeldBar) => change(() => {
  if (held.index === null) return rollTo(null);
  const at = doc.features.findIndex((f) => f.id === held.feature);
  return rollTo(at >= 0 ? at : held.index);
}, { touch: held.index === null ? TO_END : NOTHING, breakable: true });

/**
 * Stops the kernel. The feature it was on is then suppressed, as it would only take as long again, unless it was a change
 * that has to leave everything `asBefore`.
 */
export function stopEngine(asBefore = false) {
  stoppedOn = asBefore ? null : work()?.feature ?? null;
  engine.stop();
}

/** The faces and edges, if they've been asked for since the last rebuild. */
export const listsNow = () => (facesCache && edgesCache ? { faces: facesCache, edges: edgesCache } : null);

export async function faceList(): Promise<FaceInfo[]> {
  if (facesCache) return facesCache;
  // They'd come once the document is open, minutes from now. Whoever asked looks again when the model is there.
  if (lastTime()) return [];
  return serial(async () => {
    // Whoever asked first has had it brought meanwhile.
    if (facesCache) return facesCache;
    const r = await engine.call('faces_list');
    return (facesCache = r.ok ? JSON.parse(r.text) : []);
  });
}

export async function edgeList(): Promise<EdgeInfo[]> {
  if (edgesCache) return edgesCache;
  if (lastTime()) return [];
  return serial(async () => {
    // Whoever asked first has had it brought meanwhile.
    if (edgesCache) return edgesCache;
    const r = await engine.call('edges_list');
    return (edgesCache = r.ok ? JSON.parse(r.text) : []);
  });
}

/** What the kernel finds in the model as it's built now, or before a feature. An empty list if nothing fits, and null if it can't look, or finds another number than `count` says. `wrong` gets why. */
export const findNow = (ask: { edges: unknown } | { faces: unknown }, before?: number | (() => number | undefined), count?: [number, number], wrong?: (why: string) => void): Promise<{ key?: string; select?: unknown; name: string; body?: string; midpoint?: V3; center?: V3 }[] | null> => serial(async () => {
  // Which feature that is can depend on what was changed until its turn came.
  const at = typeof before === 'function' ? before() : before;
  const r = await engine.call('find', { ...ask, ...(at === undefined ? {} : { before: at }), ...(count ? { count } : {}) });
  if (r.ok) return JSON.parse(r.text);
  wrong?.(r.text);
  return null;
});

let volumesCache: { of: MeshData | null; by: Promise<Map<string, number> | null> } | null = null;
/** Each body's volume in what an engine built last. */
export async function volumesIn(e: { call(name: string, args?: object): Promise<ToolResult> }): Promise<Map<string, number> | null> {
  const r = await e.call('bodies_list');
  return r.ok ? new Map(JSON.parse(r.text).map((b: any) => [b.body, b.volume])) : null;
}
/** Works them out by the kernel beside the page's own: `volumes.ts` says how. Null if it couldn't. */
let volumesBeside: (text: string, upto: number | null) => Promise<Map<string, number> | null> = async () => null;
export const onBodyVolumes = (f: typeof volumesBeside) => { volumesBeside = f; };
/**
 * Each body's volume by the kernel, which a mesh's own is a little off. It's asked of the kernel beside the page's own, as
 * working it out can take seconds and nobody should wait for it. Empty if it can't be told.
 */
export async function bodyVolumes(): Promise<Map<string, number>> {
  const of = mesh();
  if (!of || !lastGood) return new Map();
  if (volumesCache?.of !== of) {
    const mine = { of, by: volumesBeside(lastGood, doc.rollback).catch(() => null) };
    volumesCache = mine;
    // What didn't work out is asked again the next time.
    void mine.by.then((by) => { if (!by && volumesCache === mine) volumesCache = null; });
  }
  return (await volumesCache.by) ?? new Map();
}
/** A mass of a part's own with how large the part is now, so that it can be told when that changes. */
export async function massNow(body: string, mass: OwnMass): Promise<OwnMass> {
  const { volume: _, ...own } = mass;
  if (own.grams === undefined) return own;
  // Without it nothing could say later that the part has changed, so if it can't be had beside it's asked for here.
  const volume = (await bodyVolumes()).get(body) ?? (await serial(() => volumesIn(engine)))?.get(body);
  return volume ? { ...own, volume } : own;
}

/** Where in the history an open dialog's feature is or will go, or null without one. */
let dialogPlace: () => number | null = () => null;
export const onDialogPlace = (f: () => number | null) => { dialogPlace = f; };
/** Where what's picked now would be used: a sketch's areas are cut by the edges its face has there. */
const regionPlace = (features: any[], rollback: number | null) => dialogPlace() ?? (rollback === null ? features.length : rollback + 1);
/** The place the areas on show were worked out for. */
let regionsFrom = -1;
/** The sketches on show, whose lines cut each other's areas, and those the areas were worked out with. */
let cutters: number[] = [], cuttersFrom = '';
/** What an open dialog has picked of sketches. */
let dialogRegions: () => RegionPick[] = () => [];
export const onDialogRegions = (f: () => RegionPick[]) => { dialogRegions = f; };
const cutKey = () => (sketchesCut() ? cutters.join() : 'off');
const planesById = (planes: PlaneInfo[]) => new Map(planes.flatMap((p) => (p.id !== undefined && p.origin && p.normal && p.x && p.y ? [[p.id, { origin: p.origin, x: p.x, y: p.y, z: p.normal }] as const] : [])));
function cuttingNow(planes: PlaneInfo[]): Cutting {
  cuttersFrom = cutKey();
  return { shown: cutters, picked: dialogRegions(), planes: planesById(planes) };
}
/** Tells which sketches are on show, so that those in one plane cut each other's areas. */
export function setCutters(ids: number[]) {
  cutters = [...ids].sort((a, b) => a - b);
  if (cutKey() !== cuttersFrom) void refreshRegions();
}
/** Works the sketches' areas out again if they're to be picked from another place in the history, as when a dialog opens. */
export const refreshRegions = (place?: number) => serial(async () => {
  if (!lastGood || opens() || studios.outside()) return;
  const features = JSON.parse(lastGood).features ?? [];
  const at = place ?? regionPlace(features, doc.rollback);
  const cutsSame = cutKey() === cuttersFrom;
  if (at === regionsFrom && cutsSame) return;
  const [from, to] = [Math.min(at, regionsFrom), Math.max(at, regionsFrom)];
  regionsFrom = at;
  // Most of the time nothing between the two places touches a face with a sketch on it.
  if (cutsSame && (!sketchesCut() || cutters.length < 2) && !features.some((f: any, i: number) => f.type === 'constrained_sketch' && f.plane?.on_face && changesSince(features, Math.max(i, from - 1), to))) return;
  setSketchRegions(await loadRegions(features, { ...doc.env }, at, cuttingNow(doc.planes)));
});

/** The model as it stood at one point in the history, to pick from. */
export function snapshotAt(upto: number | null, asks: any[] = []) {
  return serial(async () => {
    await engine.call('rebuild', upto !== null ? { upto } : {});
    const faces = await engine.call('faces_list');
    const edges = await engine.call('edges_list');
    // What the picks that are questions find there. One that finds nothing says why when the feature is built.
    const answers: { ask: any; picks: unknown[] }[] = [];
    // Looking them up is of the whole model unless told otherwise, and there the feature has used up what it's on.
    const next = upto === null ? undefined : doc.features[upto + 1]?.id, before = next === undefined ? {} : { before: next };
    for (const ask of asks) {
      const r = await engine.call('find', { ...('faces' in ask ? { faces: ask.faces } : { edges: ask.query }), ...before });
      if (r.ok) answers.push({ ask, picks: JSON.parse(r.text).map((x: any) => x.key ?? x.select) });
    }
    const m = soften(await engine.mesh(upto), fromStl(doc.features));
    await engine.call('rebuild', rollbackArgs());
    return {
      answers,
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

/** What's typed as a number, or else as an expression, with any units turned into millimetres and degrees. */
export function numberOr(text: string): number | string {
  const t = withoutUnits(text).trim();
  if (t !== '' && Number.isFinite(Number(t))) return Number(t);
  return t;
}

/** `again` opens it once more, if it couldn't be. */
export async function boot(again: () => void) {
  const saved = saveKey ? storage.get(saveKey) : null;
  let ready = false;
  try {
    const run = () => bringUp(saved, { rollback: null }, async () => {
      await engine.ready;
      ready = true;
      await mutateNow(saved ? 'document_open' : 'document_new', saved ? { text: saved } : {});
    });
    await (saved ? leavably(engineTab() ?? '', run) : run());
  } catch (e) {
    if (e instanceof Left) {
      setBooted(true);
      throw e;
    }
    // The kernel itself couldn't be started. What's kept stays as it is.
    if (!ready) throw e;
    await bringUp(null, null, () => mutateNow('document_new'));
    standInFor(saved);
    if (saved) toast(`${studios.here()} couldn't be opened. ${whyNot(e)} ${NOT_OPENED}`, 'error', { label: 'Try again', run: again }, true);
  }
  setBooted(true);
  // Another window's undo may still need some that no kept document names.
  if (desktop?.beside) return;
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
export interface PartLook { name?: string; color?: string; material?: string; /** Instead of a material, a mass or density of its own. */ mass?: OwnMass }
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

/** Gives parts a material, by its name, or a mass or density of their own in place of one, or neither, as one change. */
export async function setPartsMass(bodies: string[], to: { material?: string; mass?: OwnMass }) {
  const app = JSON.parse(JSON.stringify(doc.app ?? {}));
  const parts: Record<string, PartLook> = app.parts && typeof app.parts === 'object' ? app.parts : {};
  for (const body of bodies) {
    const look: PartLook = { ...parts[body] };
    delete look.material;
    delete look.mass;
    if (to.material) look.material = to.material;
    else if (to.mass) look.mass = await massNow(body, to.mass);
    if (Object.keys(look).length) parts[body] = look;
    else delete parts[body];
  }
  if (Object.keys(parts).length) app.parts = parts;
  else delete app.parts;
  await commit('app_set', Object.keys(app).length ? { app } : {});
}

async function deleteOne(id: number, start: Start) {
  const f = doc.features.find((x) => x.id === id);
  // The kernel would refuse a sketch in use too, but it says so by id.
  const takesFrom = (x: any) => x.sketch === id || (Array.isArray(x.sketch?.entities) && x.sketch.entities.some((e: any) => e.from?.sketch === id)) || (Array.isArray(x.sections) && x.sections.some((s: any) => s === id || s?.sketch === id)) || (Array.isArray(x.regions) && x.regions.some((r: any) => r?.sketch === id)) || [x.regions, x.sections].some((list) => Array.isArray(list) && list.some((r: any) => Array.isArray(r?.with) && r.with.includes(id)));
  const users = doc.features.filter((x) => x.id !== id && takesFrom(x)).map((x) => x.name);
  if (users.length) throw new ToolError(`${f?.name} can't be deleted while ${users.join(', ')} ${users.length === 1 ? 'uses' : 'use'} it.`);
  try {
    // The kernel keeps what it built for the last few deleted, so undoing this puts it back at once, a large import too.
    await mutate('feature_delete', { id }, undefined, { start });
    // A picture behind a sketch goes with it, or the file would keep it for good.
    const links = JSON.parse(JSON.stringify(doc.app?.sketch_links ?? {}));
    if (links[id]?.pictures?.length && !doc.features.some((f) => f.id === id)) {
      delete links[id];
      await mutate('app_set', appWith({ sketch_links: Object.keys(links).length ? links : undefined }));
    }
  } catch (e) {
    // The kernel names features by id, as in "f2 can't be deleted while f3 refer to it".
    const named = (e as Error).message.replace(/\b[fF](\d+)\b/g, (all, n) => doc.features.find((x) => x.id === Number(n))?.name ?? all);
    throw new ToolError(named.replace(/ while (.+) refer to it/, (_, who) => ` while ${who} ${who.includes(',') ? 'use' : 'uses'} it`) + (/\.$/.test(named) ? '' : '.'));
  }
}

/** Does something to each of several features as one change to undo. If one is refused, those before it stay done. */
async function toEach(ids: number[], one: (id: number, start: Start) => Promise<unknown>) {
  let before: string | null = null;
  try {
    for (const id of ids) await one(id, (text) => { before ??= text; });
  } finally {
    if (before !== null && lastGood !== before) pushUndo(before);
  }
}
type Start = (before: string) => void;

/** Deletes features, the last first, as each may be used by those after it. */
export const deleteFeatures = (ids: number[]) => toEach(doc.features.filter((f) => ids.includes(f.id)).map((f) => f.id as number).reverse(), deleteOne);
export const deleteFeature = (id: number) => deleteFeatures([id]);

/** Deletes parts with a Delete part feature, as pressing Delete with parts selected does in Onshape. Undo takes it back. */
export async function deleteParts(bodies: string[]) {
  await commit('feature_add', { feature: { type: 'delete_bodies', bodies }, name: nextName('Delete part'), position: insertPosition() });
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
  try {
    await commit('feature_move', { id, position });
  } catch (e) {
    // "moving f1 there would put f2 before f1, which it refers to": f2 uses f1. It may have their names already.
    const m = /moving (.+) there would put (.+) before (.+), which it refers to/i.exec((e as Error).message);
    if (!m) throw new ToolError(byName((e as Error).message));
    const [, moved, user, used] = m;
    throw new ToolError(moved === user ? `${byName(user)} can’t go above ${byName(used)}, which it uses.` : `${byName(used)} can’t go below ${byName(user)}, which uses it.`);
  }
}

/** Turns features off or on. */
export function setSuppressed(ids: number[], suppressed: boolean) {
  const those = doc.features.filter((f) => ids.includes(f.id) && !!f.suppressed !== suppressed).map((f) => f.id as number);
  // Off from the last and on from the first, so none is built without what it uses.
  return toEach(suppressed ? those.reverse() : those, (id, start) => mutate('feature_suppress', { id, suppressed }, undefined, { start }));
}

/** The feature whose name is being typed in the list, by its menu or F2. */
export const [renaming, setRenaming] = createSignal<number | null>(null);
