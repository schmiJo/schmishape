import { createSignal } from 'solid-js';
import { assemblyOf } from '../assembly/source';
import { parseAssembly } from '../assembly/model';
import { isPart, knownStudio, loadStudio } from '../assembly/parts';
import { placedParts } from '../assembly/placed';
import { wholeText } from '../engine/blobs';
import { engine, type DrawingResult } from '../engine/client';
import { base64Bytes, saveBlob } from '../files';
import { returnShared, storage } from '../store/doc';
import { activeTabId, drawingHooks, lastStudioTab, tabById, tabDocumentText, tabs } from '../store/tabs';
import { toast } from '../store/ui';
import { isFolders, pushStep, undoStacks, type UndoStep } from '../store/variables';
import { add, scale, type V3 } from '../viewport/math';
import { typedDoubt } from './callout';
import { wrongBalloon, wrongList } from './form';
import { layOut, measuresSame, modelOf, movedCircles, tieDimension, type Before, type DimState, type Laid, type Model } from './follow';
import { extrasOf, listBoxes, noExtras, numberAll, type Extras } from './extras';
import { anyInk, svgWith } from './ink';
import { materialOn, partOn } from './partslist';
import type { PlacedView, V2 } from './place';
import { clashing, crossing, crowded, fileAs, pictureOf, readSheet, says, WRITTEN, type SheetText } from './sheet';
import { kernelWhole, SCREWS } from './uncut';
import { breakSame, tieView, viewSame, type ViewState } from './views';

/**
 * A Drawing tab, as in Onshape: an engineering drawing of a Part Studio, one of its parts, or an assembly, which the
 * kernel lays out each time it's shown, so it follows the model. What's kept is the kernel's own drawing JSON (see
 * FILE_FORMAT.md, Drawings) and where it's from, by tab.
 */
export type ViewType = 'front' | 'back' | 'top' | 'bottom' | 'left' | 'right' | 'iso' | 'section' | 'detail' | 'auxiliary' | 'flat';
/** The views added by their name alone. */
export type PlainView = Exclude<ViewType, 'section' | 'detail' | 'auxiliary'>;
/** Which of an assembly's instances something named is on. */
export type OnInstance = string | number | (string | number)[];
/**
 * A point: a place, or what follows the model: a sketch's point, a part's corner by the faces that meet there, or a whole
 * face, by its key, or edge, by its selection: a round one's middle or a flat one's line.
 */
export type Spot = V3 | { sketch: number; point: string; instance?: OnInstance } | { faces: string[]; near?: V3; instance?: OnInstance } | { face: string; instance?: OnInstance } | { edge: unknown; instance?: OnInstance };
/** A stretch of a view left out, between two model points as the view shows them. */
export interface ViewBreak {
  along: 'horizontal' | 'vertical';
  from: Spot;
  to: Spot;
  /** Where its ends were when it was made, if one is tied to the model. The app's own. */
  made?: { from: V3; to: V3 };
}
export interface DrawingView {
  id: number;
  type: ViewType;
  /** What a section is cut through. */
  point?: Spot;
  normal?: V3;
  letter?: string;
  /** The instances a section of an assembly doesn't cut, and `"screws"` for all standard screws, nuts and washers. */
  whole?: string[];
  at?: [number, number];
  scale?: number;
  hidden?: boolean;
  /** The view a detail or an auxiliary view is taken from. */
  of?: number;
  center?: Spot;
  radius?: number;
  breaks?: ViewBreak[];
  /** Where its point or center was when it was made, and what a section went through the middle of or a detail was round. The app's own. */
  made?: { at: V3; had: string[] };
}
export interface DrawingDim {
  id: number;
  view: number;
  type: 'distance' | 'diameter' | 'radius' | 'angle' | 'chamfer' | 'ordinate';
  a?: Spot;
  b?: Spot;
  /** An angle's corner, or without one, the second point of each of its lines. */
  vertex?: Spot;
  a2?: Spot;
  b2?: Spot;
  /** Another point on the edge a chamfer cuts. */
  edge?: Spot;
  origin?: Spot;
  points?: Spot[];
  near?: Spot;
  along?: 'horizontal' | 'vertical' | 'aligned';
  offset?: number;
  text?: string;
  /** For what isn't tied to the model, what each point was on when it was made, and the number a circle had. The app's own. */
  made?: { was?: Record<string, string>; size?: string };
}
/** A part's number in the parts list, in a circle beside a view of an assembly, with a line to the part. */
export interface DrawingBalloon {
  id: number;
  view: number;
  /** The instance it's on, or a pattern's copy. */
  instance: string;
  /** Its middle from its view's, in millimetres on the sheet, so that it goes along with it, or left to be put clear of the rest. */
  at?: [number, number];
}
export const TITLE_FIELDS = ['title', 'number', 'part', 'material', 'author', 'date', 'company', 'revision'] as const;
export type TitleField = (typeof TITLE_FIELDS)[number];
export interface KernelDrawing {
  sheet: string;
  projection: 'first_angle' | 'third_angle';
  /** What it says itself, such as SECTION and the title block's words, in English or German. */
  language?: 'en' | 'de';
  scale?: number | null;
  auto_dimensions: boolean;
  next_id: number;
  views: DrawingView[];
  dimensions: DrawingDim[];
  title: Partial<Record<TitleField, string>>;
  /** An assembly's parts list on the sheet: over the title block, or with its top left corner at a place. The app draws it, and the balloons. */
  parts_list?: { at?: [number, number] };
  balloons?: DrawingBalloon[];
}
/** A Part Studio's tab and maybe one of its parts, or an assembly's tab. */
export interface DrawingSource { tab: string; body?: string | null }
export interface DrawingData { format: 'schmishape-drawing'; version: 1; source: DrawingSource; drawing: KernelDrawing }

export const SHEETS = ['A4', 'A3', 'A2', 'A1', 'A0', 'ANSI A', 'ANSI B', 'ANSI C', 'ANSI D', 'ANSI E'];
/** Scales offered besides fitting, as drawings write them. */
export const SCALES: [string, number][] = [['5:1', 5], ['2:1', 2], ['1:1', 1], ['1:2', 0.5], ['1:5', 0.2], ['1:10', 0.1], ['1:20', 0.05], ['1:50', 0.02]];
export const VIEW_NAMES: Record<ViewType, string> = { front: 'Front', back: 'Back', top: 'Top', bottom: 'Bottom', left: 'Left', right: 'Right', iso: 'Isometric', section: 'Section', detail: 'Detail', auxiliary: 'Auxiliary', flat: 'Flat pattern' };

const drawingKey = (tab: string) => `schmishape.drawing.${tab}`;

/** Front, top and right, laid out by projection, and an isometric one, with overall sizes and hole diameters. */
export function standardDrawing(): KernelDrawing {
  return {
    sheet: 'A3',
    projection: 'first_angle',
    auto_dimensions: true,
    next_id: 5,
    views: [{ id: 1, type: 'front' }, { id: 2, type: 'top' }, { id: 3, type: 'right' }, { id: 4, type: 'iso' }],
    dimensions: [],
    title: {},
  };
}

export function parseDrawing(text: string | null): DrawingData | null {
  if (!text) return null;
  try {
    const v = JSON.parse(text);
    if (v?.format === 'schmishape-drawing' && v.source && v.drawing && Array.isArray(v.drawing.views)) {
      // What isn't even a view or a dimension goes, and the rest gets a number, so that a wrong one can be deleted.
      const d = v.drawing;
      for (const k of ['views', 'dimensions']) d[k] = (Array.isArray(d[k]) ? d[k] : []).filter((x: unknown) => x && typeof x === 'object' && !Array.isArray(x));
      if (d.balloons !== undefined) d.balloons = (Array.isArray(d.balloons) ? d.balloons : []).filter((x: unknown) => wrongBalloon(x, d.views) === null);
      if (d.parts_list !== undefined && wrongList(d.parts_list) !== null) d.parts_list = {};
      const taken = new Set<unknown>(), all = [...d.views, ...d.dimensions, ...(d.balloons ?? [])];
      let next = 1 + Math.max(0, ...all.map((x: any) => (Number.isInteger(x.id) ? x.id : 0)));
      for (const x of all) { if (!Number.isInteger(x.id) || x.id < 1 || taken.has(x.id)) x.id = next++; taken.add(x.id); }
      if (!d.title || typeof d.title !== 'object') d.title = {};
      return v;
    }
  } catch {
    /* It can't be read, so it's as if there were none. */
  }
  return null;
}

export const [drawingData, setDrawingData] = createSignal<DrawingData | null>(null);
export interface Rendered { url: string; svg: string; scale: string; width: number; height: number; notes: string[]; /** What's drawn and yet doubtful. */ doubts: string[]; views: PlacedView[]; dims: Map<number, DimState>; stands: Map<number, ViewState>; texts: SheetText[]; flat: V3[]; filled: KernelDrawing['title']; extras: Extras }
export const [rendered, setRendered] = createSignal<Rendered | null>(null);
export const [drawingError, setDrawingError] = createSignal<string | null>(null);
export const [drawingBusy, setDrawingBusy] = createSignal(false);
export const [drawingCanUndo, setDrawingCanUndo] = createSignal(false);
export const [drawingCanRedo, setDrawingCanRedo] = createSignal(false);
/** The form open over the sheet: adding a view that needs more than its name, a break or a dimension, or none. */
export type DrawingFormName = 'section' | 'detail' | 'auxiliary' | 'break' | 'dimension' | 'balloon' | 'whole';
/** The section whose uncut parts are being chosen. */
export const [wholeIn, setWholeIn] = createSignal(0);
export const [drawingForm, setDrawingForm] = createSignal<DrawingFormName | null>(null);

let here = '';
const stacks = new Map<string, { undo: UndoStep[]; redo: UndoStep[] }>();
undoStacks.push(() => [...stacks.values()]);
const stack = () => {
  if (!stacks.has(here)) stacks.set(here, { undo: [], redo: [] });
  return stacks.get(here)!;
};
const save = () => {
  const d = drawingData();
  if (here && d) storage.set(drawingKey(here), JSON.stringify(d));
};

/** What a view is called: "Front", "Section A-A" or "Detail B". */
export function viewName(v: DrawingView) {
  if (v.type === 'detail' || v.type === 'auxiliary') return `${VIEW_NAMES[v.type]} ${v.letter ?? ''}`.trim();
  return v.type === 'section' ? `Section ${v.letter ?? ''}-${v.letter ?? ''}` : VIEW_NAMES[v.type] ?? 'View';
}

/** What the source is called: "Part Studio 1", or "Part 2 of Part Studio 1". */
export async function sourceName(s: DrawingSource) {
  const t = tabById(s.tab);
  if (!t) return 'a deleted tab';
  if (!s.body) return t.name;
  const parts = await loadStudio(s.tab, tabDocumentText(s.tab));
  return `${parts.parts.find((p) => isPart(p, s.body!))?.label ?? s.body} of ${t.name}`;
}

/** The kernel knows an instance by a number, and the app by a text with that number in it, such as i3. One in a subassembly, such as i3/i1, is given a number of its own. */
const pathNumbers = new Map<string, number>(), pathOf = new Map<number, string>(), PATHS = 1e6;
function pathNumber(id: string) {
  if (!pathNumbers.has(id)) { const n = PATHS + pathNumbers.size; pathNumbers.set(id, n); pathOf.set(n, id); }
  return pathNumbers.get(id)!;
}
const numbered = (id: unknown): unknown => (Array.isArray(id) ? id.map(numbered) : typeof id === 'string' && /^i\d+(\/i\d+)*$/.test(id) ? (id.includes('/') ? pathNumber(id) : Number(id.slice(1))) : id);
const withInstances = (x: any): any => (Array.isArray(x) ? x.map(withInstances) : x && typeof x === 'object' ? Object.fromEntries(Object.entries(x).map(([k, v]) => [k, k === 'instance' ? numbered(v) : withInstances(v)])) : x);
/** What the kernel says of an assembly's drawing, with the instances as the app calls them. */
const appInstances = (s: string) => s.replace(/("instance": ?|\binstance )(\d+)/g, (_, a, n) => { const id = pathOf.get(Number(n)) ?? `i${n}`; return a.startsWith('"') ? `${a}"${id}"` : `${a}${id}`; });
/** The last sheets laid out, by all that went into them, so that going back to one or undoing doesn't lay it out again. */
const laidOut = new Map<string, DrawingResult & { ok: true }>();
async function lay(d: DrawingData, drawing: object, more: object): Promise<DrawingResult> {
  const args = { ...(await argsFor(d, drawing)), ...more }, key = JSON.stringify(args), kept = laidOut.get(key);
  const r = kept ?? await engine.drawing(args);
  if (r.ok && key.length < 5e6) {
    laidOut.delete(key);
    laidOut.set(key, r);
    if (laidOut.size > 6) laidOut.delete(laidOut.keys().next().value!);
  }
  if (tabById(d.source.tab)?.kind !== 'assembly') return r;
  if (!r.ok) return { ...r, error: appInstances(r.error) };
  return { ...r, notes: r.notes.map(appInstances), warnings: r.warnings?.map((w) => ({ ...w, text: appInstances(w.text) })) };
}

/** The kernel's arguments for drawing this: a Part Studio's whole text, or an assembly's parts where they are now. */
async function argsFor(d: DrawingData, drawing: object): Promise<object> {
  const t = tabById(d.source.tab);
  if (!t) throw new Error('The tab this drawing shows has been deleted. Pick what to draw under Source.');
  if (t.kind === 'part-studio') {
    const text = tabDocumentText(t.id);
    if (!text) throw new Error(`${t.name} has nothing in it to draw yet.`);
    const { body } = d.source, part = body && (await loadStudio(t.id, text)).parts.find((p) => isPart(p, body));
    return { drawing, doc: await wholeText(text), ...(body ? { body: part ? part.kernel : body } : {}) };
  }
  if (t.kind === 'assembly') {
    const a = assemblyOf(t.id);
    const placed = await placedParts(a);
    const parts = placed.uses.map((u) => ({ doc: placed.docs[placed.parts[u.part].doc], body: placed.parts[u.part].body, instance: numbered(u.instance), at: u.at }));
    if (!parts.length) throw new Error(`${t.name} has no parts shown to draw yet.`);
    const laid = withInstances(drawing) as { views?: DrawingView[] };
    const views = laid.views?.map((v) => { const whole = kernelWhole(d.drawing.views.find((x) => x.id === v.id), placed); return whole.length ? { ...v, whole } : v; });
    return { drawing: { ...laid, ...(views ? { views } : {}) }, parts };
  }
  throw new Error(`${t.name} can't be drawn.`);
}

/** The parts a drawing is tied to, which are only read if something of it is, or if it may say something of a thread. */
const modelFor = (d: DrawingData): Promise<Model | null> => {
  const { dimensions, views, auto_dimensions } = d.drawing, t = tabById(d.source.tab);
  const tied = dimensions.length || views.some((v) => v.made || (v.point && !Array.isArray(v.point)) || (v.center && !Array.isArray(v.center)) || (Array.isArray(v.breaks) && v.breaks.some((b) => !Array.isArray(b?.from) || !Array.isArray(b?.to))));
  return tied || (auto_dimensions && (t?.kind === 'assembly' || /"tapped"/.test(tabDocumentText(d.source.tab) ?? ''))) ? modelOf(d.source).catch(() => null) : Promise.resolve(null);
};

/** The names and materials a studio's parts were given, as its file keeps them. */
function looksOf(text: string | null): Record<string, { name?: string; material?: string }> {
  try { return JSON.parse(text ?? '').app?.parts ?? {}; } catch { return {}; }
}

/** What the title block says where it's left empty: what the part is called and made of. */
async function titleFill(d: DrawingData): Promise<KernelDrawing['title']> {
  const { part, material } = d.drawing.title, t = tabById(d.source.tab), text = t?.kind === 'part-studio' ? tabDocumentText(t.id) : null, german = d.drawing.language === 'de';
  const out: KernelDrawing['title'] = part ? {} : { part: t?.name ?? await sourceName(d.source) }, { body } = d.source;
  const looks = looksOf(text);
  if (!t || (part && material) || (!body && !Object.values(looks).some((p) => p?.name || p?.material))) return out;
  const parts = (await loadStudio(t.id, text)).parts.filter((p) => !body || isPart(p, body));
  // A part goes by its own name, as its field is short, and so does the only one of a studio, if it was given one.
  if (!part && parts.length === 1 && (body || looks[parts[0].kernel]?.name)) out.part = partOn(parts[0].label, german);
  // Several parts share the block, so it only says what they're all made of.
  if (!material && parts[0]?.material && parts.every((p) => p.material === parts[0].material)) out.material = materialOn(parts[0].material, german);
  return out;
}

let faces: Promise<boolean> | null = null;
/** Whether the engine takes a face or an edge as a dimension's point: its guide says so where it does, from 2026-12-25 on. */
const namesFaces = () => (faces ??= engine.call('format_guide').then((r) => /"face":/.test(/^## Drawings$[^]*?(?=^## |$(?![^]))/m.exec(r.text)?.[0] ?? ''), () => { faces = null; return false; }));

/** How large each size of sheet is, once one has been laid out. */
const sheetSizes = new Map<string, { width: number; height: number }>();
/** The drawing for the kernel to lay out, with its views kept off the parts list, if the sheet's size is known by now. */
async function clearOf(d: DrawingData, drawing: object): Promise<object> {
  const size = sheetSizes.get(d.drawing.sheet), boxes = size && d.drawing.parts_list ? await listBoxes(d, size) : [];
  return boxes.length ? { ...drawing, keep_clear: boxes.map((b) => [...b[0], ...b[2]]) } : drawing;
}

let generation = 0;
/** What the sheet on show was laid out by, for its files to say the same. */
let lastBefore: Before = { moved: new Map(), scales: new Map(), offsets: new Map() };
/** The offsets the app's own callouts try, one after the other, to be clear of other texts. */
const FARTHER = new Map([[5, 10], [10, 16], [16, 24]]);
/** Laying out again only to put a callout elsewhere isn't worth more than this, in milliseconds. */
const PATIENT = 3000;
/** Lays the drawing out again, from its source as it is now. */
export async function redraw() {
  const d = drawingData();
  if (!d) return;
  const mine = ++generation;
  setDrawingBusy(true);
  try {
    const model = await modelFor(d), filled = await titleFill(d);
    // At a given scale it's known how large each view is before it's drawn.
    const { scale } = d.drawing;
    let before: Before = { moved: new Map(), scales: new Map(scale ? d.drawing.views.map((v) => [v.id, scale * (v.scale ?? 1)]) : []), offsets: new Map() };
    const draw = async () => {
      const at = performance.now(), laid = layOut(d.drawing, model, filled, before, true), sized = sheetSizes.has(d.drawing.sheet);
      let r = await lay(d, await clearOf(d, laid.drawing), { format: 'svg' });
      if (r.ok) sheetSizes.set(d.drawing.sheet, { width: r.width, height: r.height });
      if (r.ok && !sized && d.drawing.parts_list && mine === generation) r = await lay(d, await clearOf(d, laid.drawing), { format: 'svg' });
      if (mine !== generation) return null;
      if (!r.ok) throw new Error(r.error);
      const doubted = d.drawing.views.filter((v) => laid.views.get(v.id)?.why).map((v) => v.letter ?? 'A');
      return { laid, r, ...readSheet(r.data, laid, doubted, r.values), took: performance.now() - at };
    };
    let made = await draw();
    if (!made) return;
    // Only the sheet says which circle a dimension found, how large each view is and what's in a callout's way. What that changes is
    // laid out again.
    const moved = movedCircles(d.drawing, made.laid), scales = new Map((made.r.views ?? []).map((v) => [v.id, v.scale]));
    const callouts = (b: Before) => JSON.stringify([...layOut(d.drawing, model, filled, b, false).own.values()]);
    if (moved.size || callouts({ ...before, scales }) !== callouts(before)) {
      before = { ...before, moved, scales };
      made = await draw();
      if (!made) return;
    }
    for (let k = 0; k < FARTHER.size && made.took < PATIENT; k++) {
      const own: Laid['own'] = made.laid.own, near = clashing(made.texts, new Set(own.keys())), offsets = new Map(before.offsets);
      for (const id of near) { const key = own.get(id)!, to = FARTHER.get(offsets.get(key) ?? 5); if (to) offsets.set(key, to); }
      if (!near.length || [...offsets].every(([key, x]) => before.offsets.get(key) === x)) break;
      before = { ...before, offsets };
      made = await draw();
      if (!made) return;
    }
    const { laid, r, svg, texts } = made, own = new Set(laid.own.keys());
    // What the kernel has to say of a dimension it did draw.
    for (const w of r.warnings ?? []) { const s = laid.states.get(w.dimension); if (s && !s.why) s.why = w.text; }
    for (const n of r.notes) {
      const [, id, why] = /^dimension (\d+): (.*)/s.exec(n) ?? [], s = laid.states.get(Number(id));
      if (s) Object.assign(s, { off: true, why });
    }
    const doubts = [...laid.views].flatMap(([id, s]) => (s.why ? [`view ${id}: ${s.why}`] : []));
    for (const x of d.drawing.dimensions) {
      const s = laid.states.get(x.id);
      if (!s || s.off) continue;
      s.doubt = typedDoubt(x, model, s.value);
      if (s.doubt) doubts.push(`dimension ${x.id}: ${s.doubt}`);
    }
    const letters = (id: number) => { const v = d.drawing.views.find((x) => x.id === id); return !v ? 'another view' : v.letter ? viewName(v).replace(/^[A-Z]/, (c) => c.toLowerCase()) : `the ${viewName(v).toLowerCase()} view`; };
    const extras = await extrasOf(d, { width: r.width, height: r.height, views: r.views ?? [], texts, svg });
    if (mine !== generation) return;
    const whole = model ?? (crossing(r.views ?? [], r.width, extras.list) ? await modelOf(d.source).catch(() => null) : null);
    if (mine !== generation) return;
    const points = () => (whole?.pieces ?? []).flatMap((p) => { const { segments } = p.mesh, out: V3[] = []; for (let i = 0; i < segments.length; i += 3) out.push(p.out([segments[i], segments[i + 1], segments[i + 2]])); return out; });
    for (const x of crowded({ width: r.width, height: r.height, views: r.views ?? [], texts, tables: extras.list }, own, points, letters)) {
      const s = laid.states.get(x.dimension ?? -1);
      if (s) s.doubt ??= x.text;
      doubts.push(`${x.view !== undefined ? `view ${x.view}: ` : x.dimension !== undefined ? `dimension ${x.dimension}: ` : ''}${x.text}`);
    }
    doubts.push(...extras.doubts);
    const old = rendered(), full = svgWith(svg, r.height, extras.ink, WRITTEN);
    if (old) URL.revokeObjectURL(old.url);
    setRendered({ url: URL.createObjectURL(new Blob([full], { type: 'image/svg+xml' })), svg: full, scale: r.scale, width: r.width, height: r.height, notes: [...laid.notes, ...extras.notes, ...r.notes.filter((n) => !own.has(Number(/^dimension (\d+): /.exec(n)?.[1]))).map((n) => n.replaceAll('invalid input: ', ''))], doubts, views: r.views ?? [], dims: laid.states, stands: laid.views, texts, flat: r.flat_places ?? [], filled, extras });
    lastBefore = before;
    setDrawingError(null);
  } catch (e) {
    if (mine !== generation) return;
    setDrawingError((e as Error).message.replace(/^invalid input: /, ''));
  } finally {
    if (mine === generation) setDrawingBusy(false);
  }
}

/** The Part Studio a new drawing shows when none is given: the one last open, or the first. */
function defaultSource(): DrawingSource {
  const studios = tabs().filter((t) => t.kind === 'part-studio');
  return { tab: (studios.find((t) => t.id === lastStudioTab()) ?? studios[0])?.id ?? '' };
}

async function enterDrawing(tab: string) {
  here = tab;
  let d = parseDrawing(storage.get(drawingKey(tab)));
  if (!d) {
    const source = defaultSource();
    d = { format: 'schmishape-drawing', version: 1, source, drawing: { ...standardDrawing(), title: { title: tabById(tab)?.name ?? '' } } };
  }
  setDrawingData(d);
  setRendered(null);
  setDrawingError(null);
  setDrawingForm(null);
  const s = stack();
  setDrawingCanUndo(s.undo.length > 0);
  setDrawingCanRedo(s.redo.length > 0);
  save();
  await redraw();
}

function leaveDrawing() {
  save();
  generation++;
  setDrawingBusy(false);
  setDrawingForm(null);
  here = '';
}

drawingHooks.enter = enterDrawing;
drawingHooks.leave = leaveDrawing;
drawingHooks.copy = (from, to) => {
  const text = storage.get(drawingKey(from));
  if (text) storage.set(drawingKey(to), text);
};
drawingHooks.take = (tab) => {
  const text = storage.get(drawingKey(tab));
  storage.remove(drawingKey(tab));
  return text;
};
drawingHooks.put = (tab, text) => {
  if (text) storage.set(drawingKey(tab), text);
};
drawingHooks.create = (tab, source) => {
  const name = tabById(source.tab)?.name ?? '';
  const standard = standardDrawing();
  const d: DrawingData = { format: 'schmishape-drawing', version: 1, source, drawing: { ...standard, views: standard.views.map((v) => withoutHidden(v, source)), title: { title: name } } };
  storage.set(drawingKey(tab), JSON.stringify(d));
};

/**
 * Changes the drawing, as one step to undo, and draws it again. A change the kernel can't lay out is taken back, and so
 * is one that `refused` finds a reason against among the notes it brought.
 */
export async function changeDrawing(fn: (d: DrawingData) => void, keepIfFails = false, failed = (why: string) => { toast(why, 'error'); }, refused?: (notes: string[]) => string | undefined) {
  const now = drawingData();
  if (!now) return;
  const known = [...(rendered()?.notes ?? [])];
  const before = JSON.stringify(now);
  const next: DrawingData = JSON.parse(before);
  fn(next);
  const after = JSON.stringify(next);
  if (after === before) return;
  setDrawingData(next);
  await redraw();
  const fresh = (rendered()?.notes ?? []).filter((n) => { const i = known.indexOf(n); if (i >= 0) known.splice(i, 1); return i < 0; });
  const why = drawingError() ? (keepIfFails ? null : drawingError()) : refused?.(fresh);
  if (why) {
    setDrawingData(JSON.parse(before));
    await redraw();
    failed(why);
    return false;
  }
  // A circle found by a point is known by its number, which the sheet has only just said.
  const sizes = rendered()?.dims;
  if (next.drawing.dimensions.some((x) => x.made && !x.made.was && x.made.size === undefined && sizes?.get(x.id)?.size)) {
    setDrawingData({ ...next, drawing: { ...next.drawing, dimensions: next.drawing.dimensions.map((x) => (x.made && !x.made.was && x.made.size === undefined ? { ...x, made: { size: sizes?.get(x.id)?.size } } : x)) } });
  }
  const s = stack();
  pushStep(s.undo, before);
  s.redo = [];
  setDrawingCanUndo(true);
  setDrawingCanRedo(false);
  save();
  return true;
}

/** Goes a step back or forward. Shared variables go with the step that changed them, as in a Part Studio. */
async function step(from: UndoStep[], to: UndoStep[]) {
  const now = drawingData();
  if (!from.length || !now) return;
  const { text, shared } = from.pop()!, here: UndoStep = { text: JSON.stringify(now) };
  to.push(here);
  setDrawingData(JSON.parse(text));
  const s = stack();
  setDrawingCanUndo(s.undo.length > 0);
  setDrawingCanRedo(s.redo.length > 0);
  save();
  if (shared) here.shared = (await returnShared(shared)) ?? undefined;
  if (!shared?.every(isFolders)) await redraw();
}
/** A shared variable changed with this drawing open: it's drawn again, and it's a step to undo here. */
drawingHooks.follow = async (undoing) => {
  const s = stack();
  pushStep(s.undo, JSON.stringify(drawingData()), undoing);
  s.redo = [];
  setDrawingCanUndo(true);
  setDrawingCanRedo(false);
  if (!undoing.every(isFolders)) await redraw();
};
export const drawingUndo = () => step(stack().undo, stack().redo);
export const drawingRedo = () => step(stack().redo, stack().undo);

const nextId = (d: DrawingData) => {
  const top = Math.max(0, ...d.drawing.views.map((v) => v.id), ...d.drawing.dimensions.map((x) => x.id), ...(d.drawing.balloons ?? []).map((x) => x.id));
  const id = Math.max(d.drawing.next_id ?? 1, top + 1);
  d.drawing.next_id = id + 1;
  return id;
};

/** The note that says why the kernel left a view off or didn't break it, for one view or any. */
export const viewLeftOff = (notes: string[], id?: number) => notes.find((n) => {
  const m = /^view (\d+): (.*)/s.exec(n);
  // A mark that can't be drawn on another view leaves this one as it should be.
  return !!m && (id === undefined || Number(m[1]) === id) && !/^its (circle|cutting line) isn't drawn/.test(m[2]);
});

const SIX: ViewType[] = ['front', 'back', 'top', 'bottom', 'left', 'right'];
/** A new view of an assembly starts without its hidden lines: they cross all its parts, and take the kernel most of the time. */
export const withoutHidden = (v: DrawingView, source: DrawingSource): DrawingView => (v.hidden === undefined && SIX.includes(v.type) && tabById(source.tab)?.kind === 'assembly' ? { ...v, hidden: false } : v);
/** The parts to tie views to, if any has a place to tie. */
const modelToTie = (d: DrawingData, views: Omit<DrawingView, 'id'>[]) => (views.some((v) => v.point || v.center || v.breaks?.length) ? modelOf(d.source).catch(() => null) : Promise.resolve(null));

/** The views an edit gives, each tied to what its places are on, but for one that's there already and is of the same. Throws, starting with the field. */
export async function tieViews(views: DrawingView[]): Promise<DrawingView[]> {
  const now = drawingData()!, model = await modelToTie(now, views);
  return views.map((v, i) => {
    const was = now.drawing.views.find((x) => x.id === v.id), same = was && viewSame(was, v);
    let out: DrawingView;
    try { out = same && was.made ? { ...v, made: was.made } : withoutHidden(tieView(v, views, model), was ? { tab: '' } : now.source); } catch (e) { throw new Error(`views[${i}]${(e as Error).message}`); }
    if (v.breaks) out.breaks = v.breaks.map((b, k) => was?.breaks?.find((x) => breakSame(x, b)) ?? out.breaks![k]);
    return out;
  });
}

/** Adds a view. One the kernel leaves off, as a section past the part, is refused with its reason. */
async function insertView(view: Omit<DrawingView, 'id'>) {
  const now = drawingData();
  if (!now) return;
  let id = 0, tied: DrawingView;
  try {
    tied = withoutHidden(tieView({ id, ...view }, now.drawing.views, await modelToTie(now, [view])), now.source);
  } catch (e) {
    toast(`That view can't be drawn: ${(e as Error).message.replace(/^\.\S+: /, '')}.`, 'error');
    return false;
  }
  if (JSON.stringify(drawingData()?.source) !== JSON.stringify(now.source)) return;
  return changeDrawing((d) => { id = nextId(d); d.drawing.views.push({ ...tied, id }); }, false, undefined, (notes) => viewLeftOff(notes, id)?.replace(/^view \d+: /, 'That view can\'t be drawn: '));
}

export const addView = (type: PlainView) => insertView({ type });

/** The next view letter not in use: A, B, ..., skipping I and O, which read as numbers. */
export function nextLetter(d: DrawingData | null) {
  const used = new Set(d?.drawing.views.map((v) => v.letter).filter(Boolean));
  return [...'ABCDEFGHJKLMNPQRSTUVWXYZ'].find((l) => !used.has(l)) ?? 'Z';
}

/** A section. An assembly's leaves its screws, nuts and washers whole, as they're drawn. */
export const addSection = (point: Spot, normal: V3, letter: string) => insertView({ type: 'section', point, normal, letter, ...(tabById(drawingData()?.source.tab ?? null)?.kind === 'assembly' ? { whole: [SCREWS] } : {}) });
/** Leaves parts whole in a section, or cuts them again. */
export const leaveWhole = (id: number, ids: string[], on: boolean) => changeDrawing((d) => {
  const v = d.drawing.views.find((x) => x.id === id);
  if (!v) return;
  const left = (v.whole ?? []).filter((x) => !ids.includes(x));
  v.whole = on ? [...left, ...ids] : left;
  if (!v.whole.length) delete v.whole;
});
/** What's within a circle on another view, larger: twice that view's scale, unless it's given one, times the sheet's. */
export const addDetail = (of: number, center: Spot, radius: number, letter: string, scale?: number) => insertView({ type: 'detail', of, center, radius, letter, ...(scale ? { scale } : {}) });
/** The part seen against a direction that goes across another view, such as a slanted face's. */
export const addAuxiliary = (of: number, normal: V3, letter: string) => insertView({ type: 'auxiliary', of, normal, letter });

/** Leaves a stretch out of a view. */
export async function addBreak(id: number, cut: ViewBreak) {
  const now = drawingData();
  if (!now) return;
  const [tied] = tieView({ id, type: 'front', breaks: [cut] }, now.drawing.views, await modelToTie(now, [{ type: 'front', breaks: [cut] }])).breaks!;
  return changeDrawing((d) => {
    const v = d.drawing.views.find((x) => x.id === id);
    if (v) v.breaks = [...(v.breaks ?? []), tied];
  }, false, undefined, (notes) => viewLeftOff(notes, id)?.replace(/^view \d+: its break /, 'That break can\'t be made: it '));
}

export const removeBreak = (id: number, index: number) => changeDrawing((d) => {
  const v = d.drawing.views.find((x) => x.id === id);
  if (!v?.breaks) return;
  v.breaks.splice(index, 1);
  if (!v.breaks.length) delete v.breaks;
});

/** Puts a view's middle at a place on the sheet, in millimetres from its bottom left, or back where the layout has it. */
export const placeView = (id: number, at: V2 | null) => changeDrawing((d) => {
  const v = d.drawing.views.find((x) => x.id === id);
  if (!v) return;
  if (at) v.at = [Number(at[0].toFixed(2)), Number(at[1].toFixed(2))];
  else delete v.at;
});

/** Whether a view has its hidden lines, which a detail takes from the view it's of. */
export function showsHidden(v: DrawingView, views: DrawingView[], deep = 0): boolean {
  if (v.hidden !== undefined) return v.hidden;
  if (v.type !== 'detail') return v.type !== 'iso' && v.type !== 'section' && v.type !== 'auxiliary' && v.type !== 'flat';
  const of = views.find((x) => x.id === v.of);
  return !of || deep > views.length || showsHidden(of, views, deep + 1);
}

/** Why one of these dimensions isn't drawn, as the notes say it. */
export const dimensionLeftOff = (notes: string[], ids: number[]) => notes.find((n) => { const m = /^dimension (\d+): /.exec(n); return !!m && ids.includes(Number(m[1])); });

/**
 * Adds a dimension, tied to what its points are on. One the kernel can't place, as when its point isn't in the view, or
 * whose point is nowhere near the model, is refused with the reason.
 */
export async function addDimension(dim: Omit<DrawingDim, 'id'>) {
  const now = drawingData();
  if (!now) return;
  let id = 0, tied: DrawingDim;
  try {
    tied = tieDimension({ ...dim, id }, now.drawing.views, await modelOf(now.source).catch(() => null), await namesFaces());
  } catch (e) {
    toast(`That dimension can't be drawn: ${(e as Error).message.replace(/^\.\S+: /, '')}.`, 'error');
    return false;
  }
  if (drawingData()?.source !== now.source && JSON.stringify(drawingData()?.source) !== JSON.stringify(now.source)) return;
  return changeDrawing((d) => { id = nextId(d); d.drawing.dimensions.push({ ...tied, id }); }, false, undefined,
    (notes) => dimensionLeftOff(notes, [id])?.replace(/^dimension \d+: /, 'That dimension can\'t be drawn: '));
}

/**
 * The dimensions an edit gives, each tied to what its points are on, but for one that's there already and measures the same:
 * that keeps what it was tied to. Throws, starting with the field, if one is nowhere near the model.
 */
export async function tieDimensions(dims: DrawingDim[], views: DrawingView[]): Promise<{ dims: DrawingDim[]; made: number[] }> {
  const now = drawingData()!, made: number[] = [];
  const model = dims.length ? await modelOf(now.source).catch(() => null) : null, named = !!model && await namesFaces();
  const out = dims.map((d, i) => {
    const was = now.drawing.dimensions.find((x) => x.id === d.id && measuresSame(x, d));
    if (was) return { ...d, ...(was.made ? { made: was.made } : {}) };
    made.push(d.id);
    try { return tieDimension(d, views, model, named); } catch (e) { throw new Error(`dimensions[${i}]${(e as Error).message}`); }
  });
  return { dims: out, made };
}

/** Leaves out the balloons that aren't to stay. */
function keepBalloons(d: DrawingData, stays: (b: DrawingBalloon) => boolean) {
  const left = d.drawing.balloons?.filter(stays);
  if (left?.length) d.drawing.balloons = left;
  else delete d.drawing.balloons;
}

/** Puts the parts list on the sheet, or takes it off. */
export const showPartsList = (on: boolean) => changeDrawing((d) => { if (on) d.drawing.parts_list ??= {}; else delete d.drawing.parts_list; });
const cornerOf = (at: V2): V2 => [Number(at[0].toFixed(2)), Number(at[1].toFixed(2))];
/** Puts its top left corner at a place on the sheet, or the whole list back over the title block. */
export const placePartsList = (at: V2 | null) => changeDrawing((d) => { d.drawing.parts_list = at ? { at: cornerOf(at) } : {}; });
/** Puts a balloon somewhere, from its view's middle, or lets it find a place by itself again. */
export const placeBalloon = (id: number, at: V2 | null) => changeDrawing((d) => {
  const b = d.drawing.balloons?.find((x) => x.id === id);
  if (!b) return;
  if (at) b.at = cornerOf(at);
  else delete b.at;
});
export const addBalloon = (view: number, instance: string) => changeDrawing((d) => { (d.drawing.balloons ??= []).push({ id: nextId(d), view, instance }); });
/** Gives each part of the list that has none a balloon in one of these views, and says which aren't seen in any. `joined`, it's one step to undo with the change before. */
export async function numberParts(among: number[], joined = false): Promise<string[] | null> {
  const now = drawingData(), sheet = rendered();
  if (!now || !sheet) return null;
  const { balloons, unseen } = await numberAll(now, sheet.views, among);
  if (drawingData() !== now) return null;
  if (balloons.length && await changeDrawing((d) => { for (const b of balloons) (d.drawing.balloons ??= []).push({ id: nextId(d), ...b }); }) && joined) stack().undo.pop();
  return unseen;
}

/** Takes out a view, with its dimensions, its balloons and the views taken from it, or a dimension or a balloon. A drawing keeps at least one view. */
export function removeItem(id: number) {
  const d = drawingData();
  if (!d) return;
  const gone = new Set([id]);
  for (let n = 0; n !== gone.size;) {
    n = gone.size;
    for (const v of d.drawing.views) if (v.of !== undefined && gone.has(v.of)) gone.add(v.id);
  }
  if (d.drawing.views.every((v) => gone.has(v.id))) return toast('A drawing needs at least one view.');
  void changeDrawing((x) => {
    x.drawing.views = x.drawing.views.filter((v) => !gone.has(v.id));
    x.drawing.dimensions = x.drawing.dimensions.filter((m) => !gone.has(m.id) && !gone.has(m.view));
    keepBalloons(x, (b) => !gone.has(b.id) && !gone.has(b.view));
  });
}

/** Points a drawing of a Part Studio can name and follow: each sketch's points, by sketch and name. */
export interface NamedPoint { label: string; spot: { sketch: number; point: string }; at: [number, number] }
export function sketchPoints(source: DrawingSource | undefined): NamedPoint[] {
  if (!source || tabById(source.tab)?.kind !== 'part-studio') return [];
  const text = tabDocumentText(source.tab);
  if (!text) return [];
  try {
    const v = JSON.parse(text);
    const out: NamedPoint[] = [];
    for (const f of v.features ?? []) {
      if (f.type !== 'constrained_sketch' || f.suppressed) continue;
      for (const e of f.sketch?.entities ?? []) {
        if (e.type === 'point' && !e.construction) out.push({ label: `${f.name ?? `Sketch ${f.id}`} · point ${e.id}`, spot: { sketch: f.id, point: String(e.id) }, at: e.at });
      }
    }
    return out;
  } catch {
    return [];
  }
}

/** Where a corner is now, by the faces that meet there, if its Part Studio's parts have been read. */
export function cornerAt(source: DrawingSource | undefined, spot: { faces: string[] }): V3 | null {
  const name = JSON.stringify(spot);
  for (const p of knownStudio(source?.tab ?? '')?.parts ?? []) {
    for (const e of p.edges) {
      if (JSON.stringify(e.start_vertex) === name) return e.start;
      if (JSON.stringify(e.end_vertex) === name) return e.end;
    }
  }
  return null;
}

/** Where the source's parts are, roughly, for a section's default place. */
export async function sourceBounds(source: DrawingSource): Promise<{ min: V3; max: V3 } | null> {
  const t = tabById(source.tab);
  if (t?.kind !== 'part-studio') return null;
  const s = await loadStudio(t.id, tabDocumentText(t.id));
  const parts = source.body ? s.parts.filter((p) => isPart(p, source.body!)) : s.parts;
  if (!parts.length) return null;
  const min: V3 = [Infinity, Infinity, Infinity], max: V3 = [-Infinity, -Infinity, -Infinity];
  for (const p of parts) for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k], p.min[k]); max[k] = Math.max(max[k], p.max[k]); }
  return { min, max };
}

/**
 * The source's corners and circles' centers exactly where they are, for a place picked on the sheet, which is only as
 * fine as its lines are written. A Part Studio's corners come by name too, so what's measured from them follows it.
 */
export async function exactPlaces(source: DrawingSource): Promise<{ at: V3; spot: Spot }[]> {
  const out: { at: V3; spot: Spot }[] = [];
  const t = tabById(source.tab);
  if (t?.kind === 'part-studio') {
    const s = await loadStudio(t.id, tabDocumentText(t.id));
    for (const p of s.parts) {
      if (source.body && !isPart(p, source.body)) continue;
      for (const e of p.edges) {
        for (const [at, corner] of [[e.start, e.start_vertex], [e.end, e.end_vertex]] as const) if (at) out.push({ at, spot: corner?.faces?.length ? (corner as Spot) : at });
        if (e.center) out.push({ at: e.center, spot: e.center });
      }
    }
  } else if (t?.kind === 'assembly') {
    const placed = await placedParts(assemblyOf(t.id));
    for (const { part, at: f } of placed.uses) {
      for (const e of placed.parts[part].mesh.edges) {
        for (const p of [e.start, e.end, e.center]) {
          if (!p) continue;
          const at = add(add(f.origin, scale(f.x, p[0])), add(scale(f.y, p[1]), scale(f.z, p[2])));
          out.push({ at, spot: at });
        }
      }
    }
  }
  return out;
}

const FORMATS = { svg: ['image/svg+xml', 'SVG drawing'], pdf: ['application/pdf', 'PDF'], dxf: ['application/dxf', 'DXF drawing'], png: ['image/png', 'PNG image'] } as const;
export type DrawingFormat = keyof typeof FORMATS;

/** The drawing as a file: SVG or DXF text, or a PDF or PNG in base64. */
export async function drawingFile(format: DrawingFormat, dpi = 200): Promise<string> {
  const d = drawingData();
  if (!d) throw new Error('There is no drawing open.');
  const sheet = rendered(), texts = sheet?.texts ?? [], { ink } = sheet?.extras ?? noExtras();
  // The kernel's own picture wouldn't have what's only on the sheet.
  if (format === 'png' && sheet && (says(texts) || anyInk(ink))) return pictureOf(sheet.svg, sheet.width, sheet.height, dpi);
  const laid = layOut(d.drawing, await modelFor(d), await titleFill(d), lastBefore, false);
  const r = await lay(d, await clearOf(d, laid.drawing), { format, dpi });
  if (!r.ok) throw new Error(r.error);
  return format === 'png' ? r.data : fileAs(format, r.data, texts, ink, r.height);
}

/** Writes the drawing as a file to save. PNG at 200 dots per inch. */
export async function exportDrawing(format: DrawingFormat) {
  // Another tab may be open by the time it's made.
  const name = `${(tabById(activeTabId())?.name ?? 'drawing').replace(/[^\w\- ]+/g, '').trim() || 'drawing'}.${format}`;
  try {
    const data = await drawingFile(format);
    const bytes = format === 'pdf' || format === 'png' ? base64Bytes(data) : data;
    await saveBlob(new Blob([bytes], { type: FORMATS[format][0] }), name, FORMATS[format][1], `.${format}`);
  } catch (e) {
    toast(`The drawing couldn't be exported. ${(e as Error).message}`, 'error');
  }
}
