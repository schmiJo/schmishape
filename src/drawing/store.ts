import { createSignal } from 'solid-js';
import { parseAssembly } from '../assembly/model';
import { knownStudio, loadStudio } from '../assembly/parts';
import { placedParts } from '../assembly/placed';
import { wholeText } from '../engine/blobs';
import { engine } from '../engine/client';
import { base64Bytes, saveBlob } from '../files';
import { storage } from '../store/doc';
import { activeTabId, drawingHooks, lastStudioTab, tabById, tabDocumentText, tabs } from '../store/tabs';
import { toast } from '../store/ui';
import { add, scale, type V3 } from '../viewport/math';
import type { PlacedView, V2 } from './place';

/**
 * A Drawing tab, as in Onshape: an engineering drawing of a Part Studio, one of its parts, or an assembly, which the
 * kernel lays out each time it's shown, so it follows the model. What's kept is the kernel's own drawing JSON (see
 * FILE_FORMAT.md, Drawings) and where it's from, by tab.
 */
export type ViewType = 'front' | 'back' | 'top' | 'bottom' | 'left' | 'right' | 'iso' | 'section' | 'detail' | 'auxiliary';
/** The views added by their name alone. */
export type PlainView = Exclude<ViewType, 'section' | 'detail' | 'auxiliary'>;
/** A point: a place, or a sketch's point or a part's corner by the faces that meet there, which follow the model. */
export type Spot = V3 | { sketch: number; point: string } | { faces: string[]; near?: V3 };
/** A stretch of a view left out, between two model points as the view shows them. */
export interface ViewBreak { along: 'horizontal' | 'vertical'; from: V3; to: V3 }
export interface DrawingView {
  id: number;
  type: ViewType;
  point?: V3;
  normal?: V3;
  letter?: string;
  at?: [number, number];
  scale?: number;
  hidden?: boolean;
  /** The view a detail or an auxiliary view is taken from. */
  of?: number;
  center?: V3;
  radius?: number;
  breaks?: ViewBreak[];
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
}
export const TITLE_FIELDS = ['title', 'number', 'part', 'material', 'author', 'date', 'company', 'revision'] as const;
export type TitleField = (typeof TITLE_FIELDS)[number];
export interface KernelDrawing {
  sheet: string;
  projection: 'first_angle' | 'third_angle';
  scale?: number | null;
  auto_dimensions: boolean;
  next_id: number;
  views: DrawingView[];
  dimensions: DrawingDim[];
  title: Partial<Record<TitleField, string>>;
}
/** A Part Studio's tab and maybe one of its parts, or an assembly's tab. */
export interface DrawingSource { tab: string; body?: string | null }
export interface DrawingData { format: 'schmishape-drawing'; version: 1; source: DrawingSource; drawing: KernelDrawing }

export const SHEETS = ['A4', 'A3', 'A2', 'A1', 'A0', 'ANSI A', 'ANSI B', 'ANSI C', 'ANSI D', 'ANSI E'];
/** Scales offered besides fitting, as drawings write them. */
export const SCALES: [string, number][] = [['5:1', 5], ['2:1', 2], ['1:1', 1], ['1:2', 0.5], ['1:5', 0.2], ['1:10', 0.1], ['1:20', 0.05], ['1:50', 0.02]];
export const VIEW_NAMES: Record<ViewType, string> = { front: 'Front', back: 'Back', top: 'Top', bottom: 'Bottom', left: 'Left', right: 'Right', iso: 'Isometric', section: 'Section', detail: 'Detail', auxiliary: 'Auxiliary' };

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
    if (v?.format === 'schmishape-drawing' && v.source && v.drawing && Array.isArray(v.drawing.views)) return v;
  } catch {
    /* It can't be read, so it's as if there were none. */
  }
  return null;
}

export const [drawingData, setDrawingData] = createSignal<DrawingData | null>(null);
export interface Rendered { url: string; svg: string; scale: string; width: number; height: number; notes: string[]; views: PlacedView[] }
export const [rendered, setRendered] = createSignal<Rendered | null>(null);
export const [drawingError, setDrawingError] = createSignal<string | null>(null);
export const [drawingBusy, setDrawingBusy] = createSignal(false);
export const [drawingCanUndo, setDrawingCanUndo] = createSignal(false);
export const [drawingCanRedo, setDrawingCanRedo] = createSignal(false);
/** The form open over the sheet: adding a view that needs more than its name, a break or a dimension, or none. */
export type DrawingFormName = 'section' | 'detail' | 'auxiliary' | 'break' | 'dimension';
export const [drawingForm, setDrawingForm] = createSignal<DrawingFormName | null>(null);

let here = '';
const stacks = new Map<string, { undo: string[]; redo: string[] }>();
const stack = () => {
  if (!stacks.has(here)) stacks.set(here, { undo: [], redo: [] });
  return stacks.get(here)!;
};
const save = () => {
  const d = drawingData();
  if (here && d) storage.set(drawingKey(here), JSON.stringify(d));
};

/** What the source is called: "Part Studio 1", or "Part 2 of Part Studio 1". */
export async function sourceName(s: DrawingSource) {
  const t = tabById(s.tab);
  if (!t) return 'a deleted tab';
  if (!s.body) return t.name;
  const parts = await loadStudio(s.tab, tabDocumentText(s.tab));
  return `${parts.parts.find((p) => p.body === s.body)?.label ?? s.body} of ${t.name}`;
}

/** The kernel's arguments for drawing this: a Part Studio's whole text, or an assembly's parts where they are now. */
async function argsFor(d: DrawingData): Promise<object> {
  const t = tabById(d.source.tab);
  if (!t) throw new Error('The tab this drawing shows has been deleted. Pick what to draw under Source.');
  if (t.kind === 'part-studio') {
    const text = tabDocumentText(t.id);
    if (!text) throw new Error(`${t.name} has nothing in it to draw yet.`);
    return { drawing: d.drawing, doc: await wholeText(text), ...(d.source.body ? { body: d.source.body } : {}) };
  }
  if (t.kind === 'assembly') {
    const a = parseAssembly(storage.get(`schmishape.assembly.${t.id}`));
    const placed = await placedParts(a);
    const parts = placed.uses.map((u) => ({ doc: placed.docs[placed.parts[u.part].doc], body: placed.parts[u.part].body, at: u.at }));
    if (!parts.length) throw new Error(`${t.name} has no parts shown to draw yet.`);
    return { drawing: d.drawing, parts };
  }
  throw new Error(`${t.name} can't be drawn.`);
}

let generation = 0;
/** Lays the drawing out again, from its source as it is now. */
export async function redraw() {
  const d = drawingData();
  if (!d) return;
  const mine = ++generation;
  setDrawingBusy(true);
  try {
    const r = await engine.drawing({ ...(await argsFor(d)), format: 'svg' });
    if (mine !== generation) return;
    if (!r.ok) throw new Error(r.error);
    const old = rendered();
    if (old) URL.revokeObjectURL(old.url);
    setRendered({ url: URL.createObjectURL(new Blob([r.data], { type: 'image/svg+xml' })), svg: r.data, scale: r.scale, width: r.width, height: r.height, notes: r.notes.map((n) => n.replaceAll('invalid input: ', '')), views: r.views ?? [] });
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
    d = { format: 'schmishape-drawing', version: 1, source, drawing: { ...standardDrawing(), title: { title: tabById(tab)?.name ?? '', part: await sourceName(source) } } };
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
  const d: DrawingData = { format: 'schmishape-drawing', version: 1, source, drawing: { ...standardDrawing(), title: { title: name } } };
  storage.set(drawingKey(tab), JSON.stringify(d));
  void sourceName(source).then((part) => {
    const kept = parseDrawing(storage.get(drawingKey(tab)));
    if (!kept || kept.drawing.title.part) return;
    kept.drawing.title.part = part;
    storage.set(drawingKey(tab), JSON.stringify(kept));
    if (here === tab) setDrawingData(kept);
  });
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
  const s = stack();
  s.undo.push(before);
  s.redo = [];
  setDrawingCanUndo(true);
  setDrawingCanRedo(false);
  save();
  return true;
}

function step(from: string[], to: string[]) {
  const text = from.pop();
  const now = drawingData();
  if (!text || !now) return;
  to.push(JSON.stringify(now));
  setDrawingData(JSON.parse(text));
  const s = stack();
  setDrawingCanUndo(s.undo.length > 0);
  setDrawingCanRedo(s.redo.length > 0);
  save();
  void redraw();
}
export const drawingUndo = () => step(stack().undo, stack().redo);
export const drawingRedo = () => step(stack().redo, stack().undo);

const nextId = (d: DrawingData) => {
  const top = Math.max(0, ...d.drawing.views.map((v) => v.id), ...d.drawing.dimensions.map((x) => x.id));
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

/** Adds a view. One the kernel leaves off, as a section past the part, is refused with its reason. */
async function insertView(view: Omit<DrawingView, 'id'>) {
  let id = 0;
  return changeDrawing((d) => { id = nextId(d); d.drawing.views.push({ id, ...view }); }, false, undefined, (notes) => viewLeftOff(notes, id)?.replace(/^view \d+: /, 'That view can\'t be drawn: '));
}

export const addView = (type: PlainView) => insertView({ type });

/** The next view letter not in use: A, B, ..., skipping I and O, which read as numbers. */
export function nextLetter(d: DrawingData | null) {
  const used = new Set(d?.drawing.views.map((v) => v.letter).filter(Boolean));
  return [...'ABCDEFGHJKLMNPQRSTUVWXYZ'].find((l) => !used.has(l)) ?? 'Z';
}

export const addSection = (point: V3, normal: V3, letter: string) => insertView({ type: 'section', point, normal, letter });
/** What's within a circle on another view, larger: twice that view's scale, unless it's given one, times the sheet's. */
export const addDetail = (of: number, center: V3, radius: number, letter: string, scale?: number) => insertView({ type: 'detail', of, center, radius, letter, ...(scale ? { scale } : {}) });
/** The part seen against a direction that goes across another view, such as a slanted face's. */
export const addAuxiliary = (of: number, normal: V3, letter: string) => insertView({ type: 'auxiliary', of, normal, letter });

/** Leaves a stretch out of a view. */
export const addBreak = (id: number, cut: ViewBreak) => changeDrawing((d) => {
  const v = d.drawing.views.find((x) => x.id === id);
  if (v) v.breaks = [...(v.breaks ?? []), cut];
}, false, undefined, (notes) => viewLeftOff(notes, id)?.replace(/^view \d+: its break /, 'That break can\'t be made: it '));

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
  if (v.type !== 'detail') return v.type !== 'iso' && v.type !== 'section' && v.type !== 'auxiliary';
  const of = views.find((x) => x.id === v.of);
  return !of || deep > views.length || showsHidden(of, views, deep + 1);
}

/** Adds a dimension. One the kernel can't place, as when its point isn't in the view, is refused with its reason. */
export function addDimension(dim: Omit<DrawingDim, 'id'>) {
  let id = 0;
  return changeDrawing((d) => { id = nextId(d); d.drawing.dimensions.push({ ...dim, id }); }, false, undefined,
    (notes) => notes.find((n) => n.startsWith(`dimension ${id}: `))?.replace(/^dimension \d+: /, 'That dimension can\'t be drawn: '));
}

/** Takes out a view, with its dimensions and the views taken from it, or a dimension. A drawing keeps at least one view. */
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
  const parts = source.body ? s.parts.filter((p) => p.body === source.body) : s.parts;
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
      if (source.body && p.body !== source.body) continue;
      for (const e of p.edges) {
        for (const [at, corner] of [[e.start, e.start_vertex], [e.end, e.end_vertex]] as const) if (at) out.push({ at, spot: corner?.faces?.length ? (corner as Spot) : at });
        if (e.center) out.push({ at: e.center, spot: e.center });
      }
    }
  } else if (t?.kind === 'assembly') {
    const placed = await placedParts(parseAssembly(storage.get(`schmishape.assembly.${t.id}`)));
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
  const r = await engine.drawing({ ...(await argsFor(d)), format, dpi });
  if (!r.ok) throw new Error(r.error);
  return r.data;
}

/** Writes the drawing as a file to save. PNG at 200 dots per inch. */
export async function exportDrawing(format: DrawingFormat) {
  try {
    const data = await drawingFile(format);
    const bytes = format === 'pdf' || format === 'png' ? base64Bytes(data) : data;
    const name = `${(tabById(activeTabId())?.name ?? 'drawing').replace(/[^\w\- ]+/g, '').trim() || 'drawing'}.${format}`;
    await saveBlob(new Blob([bytes], { type: FORMATS[format][0] }), name, FORMATS[format][1], `.${format}`);
  } catch (e) {
    toast(`The drawing couldn't be exported. ${(e as Error).message}`, 'error');
  }
}
