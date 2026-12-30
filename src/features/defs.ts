import { createSignal } from 'solid-js';
import { closesItself, regionId, regionJson, sameRegions, sketchLines, wholeSketch, type RegionPick } from '../sketch/regions';
import { engine } from '../engine/client';
import { doc, isHidden, numberOr, serial, sketchRegions, tidyError, tidyNote } from '../store/doc';
import { planeFromNumbers, sketchPlane } from '../store/planes';
import { isSheetMetalFeature, sheetParts } from '../store/sheetmetal';
import { asList, fromList } from './asked';
import { canonical, edgesPicked, isSketchPath } from './refs';
import type { EdgeInfo, FaceInfo } from '../store/doc';
import type { V2 } from '../sketch/geometry';

export type FieldKind =
  | 'expr' | 'segment' | 'tabs' | 'check' | 'group' | 'select' | 'sketch' | 'sketches' | 'steps'
  | 'edges' | 'faces' | 'face' | 'part' | 'parts' | 'vertex' | 'regions' | 'sections' | 'axis' | 'features'
  | 'plane' | 'planes' | 'point' | 'points' | 'line' | 'edge' | 'path' | 'places';
/** Fields filled by clicking in the view. One at a time takes the clicks, as in Onshape. */
export const PICK_KINDS = new Set<FieldKind>(['edges', 'faces', 'face', 'part', 'parts', 'vertex', 'regions', 'sections', 'axis', 'features', 'plane', 'planes', 'point', 'points', 'line', 'edge', 'path', 'places']);
/**
 * References the way the kernel names them wherever a feature takes one: a plane (Top, Front, Right, a plane feature or a
 * flat face), a point (the origin, a part's corner or a sketch's point), a line (a straight edge, a sketch's line or the
 * axis of something round), or one edge.
 */
export const REF_KINDS = new Set<FieldKind>(['plane', 'planes', 'point', 'points', 'line', 'edge', 'path']);
/** Fields holding one thing rather than a list. */
export const SINGLE_KINDS = new Set<FieldKind>(['face', 'part', 'vertex', 'plane', 'point', 'line', 'edge']);
export interface FieldDef {
  key: string;
  label: string;
  kind: FieldKind;
  unit?: string;
  options?: { value: string; label: string; disabled?: (v: Values) => boolean }[];
  hint?: string;
  /** Only shown when this says so. */
  when?: (v: Values) => boolean;
  /** Greyed out when this says so. */
  disabled?: (v: Values) => boolean;
  /** Positive numbers only, when dragged. */
  scrub?: number;
  /** For an expr or a select: the value a flip button beside it turns on and off, and when that button is off limits. */
  flip?: { key: string; label: string; disabled?: (v: Values) => boolean };
  /** For a group: what's inside it. */
  fields?: FieldDef[];
  /** For a group: it has a checkbox, setting its key, that turns its contents on. */
  checkable?: boolean;
  /** Takes the dialog's whole width, with its label only for screen readers, as Onshape's Result row does. */
  bare?: boolean;
  /** For regions: a part's flat faces can go in too, as extrude takes them. */
  takesFaces?: boolean;
  /** For regions: only one at a time, so another takes its place. */
  single?: boolean;
  /** For regions: a sketch's open curves will do too, whatever the dialog makes. */
  takesOpen?: boolean;
  /** For a face: a plane can stand in for one, as Up to face takes them. */
  takesPlanes?: boolean;
  /** For a plane: a click on one goes in here even while the box for parts or features takes the clicks, which has no use for a plane. */
  aside?: boolean;
  /** Seldom needed, so it doesn't take the clicks when it comes into view: only once it's clicked itself. */
  waits?: boolean;
  /** For a list of points or planes: how many it takes. */
  max?: number;
  /** For a face: only its surface matters, a plane or an axis, so a name covering several pieces of it will do. */
  surface?: boolean;
  /** For points or a path: only a sketch's, not the origin, or a part's corners or edges. */
  sketchOnly?: boolean;
  /** For faces: one whose name covers others too goes in by its own key, so a click never takes more than was clicked. */
  keyed?: boolean;
  /** For a group without a checkbox: it starts open when this says so, as when something in it is set. */
  opens?: (v: Values) => boolean;
  /** For an expr: it can be left empty, and this says in the box what that means. */
  blank?: string;
}
export type Values = Record<string, any>;

export interface FeatureDef {
  id: string;
  title: string;
  icon: string;
  namePrefix: string;
  fields: FieldDef[];
  defaults(): Values;
  /** The feature's JSON, or null if it isn't complete yet. */
  make(v: Values): any | null;
  read(f: any): Values;
  /** What's still needed before it can be added, if anything. */
  missing?(v: Values): string | null;
  /** Needs a solid before it, to pick from or to act on. */
  needsBody?: boolean;
  /** Writes all of its feature's app data, so an edit that leaves it out means there's none left. */
  ownsApp?: boolean;
  /** Looks at the model before it, as a tab finds the wall its sketch is on, though nothing is picked from it. */
  needsModel?: boolean;
  /** The box that takes clicks first, though it starts filled, as a hole's points do. */
  startPick?: string;
}

/** Whether there's a solid before this feature for it to act on. Set when the dialog opens, so nothing moves as the preview makes one. */
export const [hasBase, setHasBase] = createSignal(true);
const needsBase = () => !hasBase();

const surface = (v: Values) => v.body === 'surface';
const MODE: FieldDef = {
  key: 'mode',
  label: 'Result',
  kind: 'segment',
  bare: true,
  when: (v) => !surface(v),
  options: [
    { value: 'new_body', label: 'New' },
    { value: 'add', label: 'Add', disabled: needsBase },
    { value: 'remove', label: 'Remove', disabled: needsBase },
    { value: 'intersect', label: 'Intersect', disabled: needsBase },
  ],
};
/** Onshape's Solid and Surface. A surface is a sheet of its own, with no inside, so it has no Result. */
const CREATION: FieldDef = {
  key: 'body',
  label: 'Creation type',
  kind: 'tabs',
  options: [{ value: 'solid', label: 'Solid' }, { value: 'surface', label: 'Surface' }],
};
/**
 * Onshape's merge scope: which parts an Add, Remove or Intersect acts on. It's all of them until "… with all" is turned
 * off, and then the parts picked in the view. The words follow the Result, so a cut says what it cuts.
 */
const SCOPE_WORDS: Record<string, [string, string, string]> = {
  add: ['Merge with all', 'Parts to merge with', 'Click the parts to merge with'],
  remove: ['Remove from all', 'Parts to remove from', 'Click the parts to remove from'],
  intersect: ['Intersect with all', 'Parts to intersect with', 'Click the parts to intersect with'],
};
const scoped = (v: Values) => !surface(v) && v.mode in SCOPE_WORDS;
/** Only the picked parts, rather than all of them. */
const someParts = (v: Values) => scoped(v) && !v.mergeAll;
const SCOPE: FieldDef[] = Object.entries(SCOPE_WORDS).flatMap(([mode, [all, some]]): FieldDef[] => [
  { key: 'mergeAll', label: all, kind: 'check', when: (v) => !surface(v) && v.mode === mode },
  { key: 'scope', label: some, kind: 'parts', when: (v) => !surface(v) && v.mode === mode && !v.mergeAll },
]);
const readScope = (f: any): Values => (Array.isArray(f.bodies) && f.bodies.length && f.mode !== 'new_body' && f.mode !== 'surface' ? { mergeAll: false, scope: [...f.bodies] } : { mergeAll: true, scope: [] });

/**
 * Gives a feature with a Result its merge scope, at the bottom of its dialog as in Onshape. The kernel reads no `bodies`,
 * and an empty list, as all of them. So with none picked yet, what's to be joined shows as a part of its own, a cut or an
 * intersection shows nothing, as a part of its own is the opposite of it, and both wait for a pick.
 */
function withScope(def: FeatureDef): FeatureDef {
  return {
    ...def,
    fields: [...def.fields, ...SCOPE],
    defaults: () => ({ ...def.defaults(), mergeAll: true, scope: [] }),
    read: (f) => ({ ...def.read(f), ...readScope(f) }),
    missing: (v) => def.missing?.(v) ?? (someParts(v) && !v.scope?.length ? SCOPE_WORDS[v.mode][2] : null),
    make(v) {
      const json = def.make(v);
      if (!json) return null;
      delete json.bodies;
      if (!someParts(v)) return json;
      if (v.scope?.length) return { ...json, bodies: [...v.scope] };
      return v.mode === 'add' ? { ...json, mode: 'new_body' } : null;
    },
  };
}

/**
 * Saves back what a feature already said in its own words, such as a region that's all of its sketch, a size's spelling or
 * a default written out, for whatever the dialog didn't change.
 */
function keepsWords(def: FeatureDef): FeatureDef {
  return {
    ...def,
    read: (f) => ({ ...def.read(f), was: JSON.stringify(f) }),
    make(v) {
      const json = def.make(v);
      if (!json || !v.was) return json;
      const { id, name, suppressed, app, ...was } = JSON.parse(v.was);
      const read = def.read({ ...was, id });
      // With no part before it, the dialog shows Add as New.
      if (!hasBase() && read.mode === 'add') read.mode = 'new_body';
      const same = def.make(read);
      if (!same) return json;
      const text = (x: unknown) => JSON.stringify(x);
      if (text(json) === text(same)) return was;
      return Object.fromEntries(Object.entries(json).flatMap(([k, x]) => (text(x) !== text(same[k]) ? [[k, x]] : k in was ? [[k, was[k]]] : [])));
    },
  };
}

const modeOf = (v: Values) => (surface(v) ? 'surface' : v.mode);
const readMode = (f: any): Values => (f.mode === 'surface' ? { body: 'surface', mode: 'new_body' } : { body: 'solid', mode: f.mode ?? 'add' });

const num = numberOr;
const str = (v: unknown) => String(v ?? '');
const POSITION: FieldDef[] = [
  { key: 'x', label: 'X', kind: 'expr', unit: 'mm', scrub: 1 },
  { key: 'y', label: 'Y', kind: 'expr', unit: 'mm', scrub: 1 },
  { key: 'z', label: 'Z', kind: 'expr', unit: 'mm', scrub: 1 },
];

function solidDef(shape: string, title: string, dims: FieldDef[], defaults: Values): FeatureDef {
  return {
    id: shape,
    title,
    icon: shape,
    namePrefix: title,
    fields: [MODE, ...dims, ...POSITION],
    defaults: () => ({ ...defaults, x: '0', y: '0', z: '0', mode: 'add' }),
    make(v) {
      const out: any = { type: 'solid', shape, mode: v.mode };
      for (const d of dims) out[d.key] = num(v[d.key]);
      const at = [num(v.x), num(v.y), num(v.z)];
      if (at.some((c) => c !== 0)) out.at = { origin: at };
      return out;
    },
    read(f) {
      const v: Values = { mode: f.mode ?? 'add', x: str(f.at?.origin?.[0] ?? 0), y: str(f.at?.origin?.[1] ?? 0), z: str(f.at?.origin?.[2] ?? 0) };
      for (const d of dims) v[d.key] = str(f[d.key]);
      return v;
    },
  };
}

const dim = (key: string, label: string): FieldDef => ({ key, label, kind: 'expr', unit: 'mm', scrub: 0.5 });
const angle = (key: string, label: string): FieldDef => ({ key, label, kind: 'expr', unit: '°', scrub: 1 });

/** The last sketch, or with `closed`, the last that has a closed region. */
export const lastSketchId = (closed = false) => {
  for (let i = doc.features.length - 1; i >= 0; i--) {
    const f = doc.features[i];
    if (closed && !sketchRegions().get(f.id)?.length) continue;
    if ((f.type === 'constrained_sketch' || f.type === 'sketch') && !isHidden(f) && !f.suppressed) return f.id as number;
  }
  return null;
};

function pathJson(picked: unknown[]) {
  const sketch = picked.find(isSketchPath);
  return sketch ? { ...sketch } : { edges: edgeField(picked) };
}
function readPath(path: any): Values {
  if (Array.isArray(path)) return { pathBy: 'steps', pathPick: [], path: path.map(readStep) };
  const pathPick = path && typeof path.sketch === 'number' ? [{ sketch: path.sketch, ...(Array.isArray(path.curves) ? { curves: [...path.curves] } : {}) }] : path?.edges ? edgeList(path.edges) : [];
  return { pathBy: 'curves', pathPick, path: [newStep('line'), newStep('bend')] };
}

type AxisName = 'x' | 'y' | 'z';
const AXES: Record<AxisName, [number, number, number]> = { x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] };
const axisName = (v?: number[]): AxisName => (!v ? 'z' : Math.abs(v[0]) > 0.5 ? 'x' : Math.abs(v[1]) > 0.5 ? 'y' : 'z');
const AXIS_FIELD = (key: string, label: string): FieldDef => ({ key, label, kind: 'segment', options: [{ value: 'x', label: 'X' }, { value: 'y', label: 'Y' }, { value: 'z', label: 'Z' }] });
const point = (v: Values, keys: [string, string, string]) => keys.map((k) => num(v[k]));
/** Three numbers or expressions, rather than something named. */
const isVector = (v: unknown) => Array.isArray(v) && v.length === 3 && v.every((c) => typeof c === 'number' || typeof c === 'string');
const isOrigin = (p: unknown[]) => p.every((c) => c === 0);

const picks = (v: Values) => (v.regions ?? []) as RegionPick[];
/** A part's flat faces, picked in the same box as regions, as Onshape's Extrude takes them. */
const pickedFaces = (v: Values) => (v.faces ?? []) as string[];
/** Whether a sketch's open curves will do, for a surface, a thin wall or sheet metal. */
const openWill = (v: Values) => v.body === 'surface' || !!v.thinOn;
/**
 * Whether something is picked: regions, faces, or a sketch with no regions on record, which stays chosen for the kernel
 * to say why it can't build.
 */
export const regionsChosen = (v: Values) =>
  picks(v).length > 0 || pickedFaces(v).length > 0 || (v.sketch !== null && v.sketch !== undefined && !(openWill(v) ? closesItself(sketchRegions().get(Number(v.sketch))) : sketchRegions().get(Number(v.sketch))?.length));

/**
 * The sketch and regions an extrude takes. All of one sketch is just that sketch, so it keeps up as regions come and go.
 * Anything else lists them: plainly for the first sketch, and with their sketch for the others.
 */
function regionsJson(v: Values): { sketch?: number; regions?: unknown[] } {
  const list = picks(v);
  // Faces alone need no sketch at all.
  if (!list.length) return v.sketch === null || v.sketch === undefined || pickedFaces(v).length ? {} : { sketch: Number(v.sketch) };
  const first = list[0].sketch;
  if (list.every((p) => p.sketch === first) && sameRegions(list.map((p) => p.id), wholeSketch(sketchRegions().get(first)))) return { sketch: first };
  return { sketch: first, regions: list.map((p) => regionJson(p, first)) };
}

/** All of a sketch, as a dialog taking regions starts with it. */
const allOf = (sketch: number | null): Values => ({ sketch, regions: sketch === null ? [] : wholeSketch(sketchRegions().get(sketch)).map((id) => ({ sketch, id })), faces: [] });

/** What an extrude takes, as the dialog picks it. Regions that have gone from their sketch are left for picking again. */
function readRegions(f: any): { sketch: number | null; regions: RegionPick[]; faces: string[] } {
  const faces = Array.isArray(f.faces) ? [...f.faces] : [];
  if (f.sketch === undefined) return { sketch: null, regions: [], faces };
  return { ...readSketchRegions(f), faces };
}

function readSketchRegions(f: any): { sketch: number; regions: RegionPick[] } {
  const there = (p: RegionPick) => (sketchRegions().get(p.sketch) ?? []).some((r) => r.id === p.id);
  if (Array.isArray(f.regions) && f.regions.length) {
    const list = f.regions.map((r: any): RegionPick => (typeof r === 'string' ? { sketch: f.sketch, id: r } : { sketch: r.sketch, id: regionId(r) }));
    return { sketch: f.sketch ?? list[0].sketch, regions: list.filter(there) };
  }
  return { sketch: f.sketch, regions: wholeSketch(sketchRegions().get(f.sketch)).map((id) => ({ sketch: f.sketch, id })) };
}

type Amount = number | string;
const neg = (v: Amount): Amount => (typeof v === 'number' ? (v === 0 ? 0 : -v) : `-(${v})`);
const half = (v: Amount): Amount => (typeof v === 'number' ? v / 2 : `(${v}) / 2`);
const plus = (a: Amount, b: Amount): Amount => {
  if (typeof a === 'number' && typeof b === 'number') return a + b;
  if (b === 0) return a;
  if (a === 0) return b;
  return `(${a}) + (${b})`;
};
const minus = (a: Amount, b: Amount): Amount => (a === 0 ? neg(b) : b === 0 ? a : typeof a === 'number' && typeof b === 'number' ? a - b : `(${a}) - (${b})`);

/**
 * Where a blind extrude's options put it along the sketch's normal, as a start and a length: the depth runs from the
 * starting offset, the flip reverses it, the second end reaches back the other way, and symmetric centres the depth on
 * the start. This is how flipped extrudes have always been written, so their end faces keep their names.
 */
function extent(v: Values): { start: Amount; length: Amount } {
  const depth = num(v.length);
  const offset = v.offsetOn ? num(v.offset) : 0;
  if (v.symmetric) return { start: minus(offset, half(depth)), length: depth };
  const second = v.secondOn ? num(v.second) : 0;
  const length = plus(depth, second);
  return { start: v.flip ? neg(plus(offset, depth)) : minus(offset, second), length };
}

/** Two amounts as the kernel might hand them back, which can tidy up brackets and fold constants. */
const bare = (v: unknown) => String(v ?? '').replace(/[\s()]/g, '');

const EXTRUDE_OPTIONS = { flip: false, symmetric: false, offsetOn: false, offset: '5', secondOn: false, second: '10', end: 'blind', endFace: null, endPart: null, endVertex: null, keepOpposite: false, both: false };
/**
 * Through all both ways is a cut from further behind the sketch than any part reaches, 10 m, as the kernel's through all
 * goes one way from where it starts.
 */
const BEHIND = -10000;
const END_TYPES = [
  { value: 'blind', label: 'Blind' },
  { value: 'up_to_next', label: 'Up to next' },
  { value: 'up_to_face', label: 'Up to face' },
  { value: 'up_to_part', label: 'Up to part' },
  { value: 'up_to_vertex', label: 'Up to vertex' },
  { value: 'through_all', label: 'Through all' },
];
const endType = (v: Values) => (surface(v) ? 'blind' : v.end ?? 'blind');
const blind = (v: Values) => endType(v) === 'blind';
/** Only a cut can go through all both ways: material would be added all the way from there. */
const mayGoBoth = (v: Values) => endType(v) === 'through_all' && (v.mode === 'remove' || v.mode === 'intersect');
const goesBoth = (v: Values) => mayGoBoth(v) && !!v.both;

/** Where an extrude stops when it isn't blind, or null while what it stops at isn't picked yet. */
function endJson(v: Values): unknown | null {
  switch (endType(v)) {
    case 'up_to_face': return v.endFace ? { type: 'up_to_face', face: v.endFace } : null;
    case 'up_to_part': return v.endPart ? { type: 'up_to_part', part: v.endPart } : null;
    case 'up_to_vertex': return v.endVertex ? { type: 'up_to_vertex', vertex: v.endVertex } : null;
    default: return endType(v);
  }
}

/**
 * What the dialog showed for an extrude. Its own record is used only if it still describes the feature, since a file or
 * an AI can change a feature without knowing about it. Otherwise this works it out, and anything it can't name becomes
 * a starting offset, so opening a feature never changes its shape.
 */
function readExtent(f: any): Values {
  const base = { ...EXTRUDE_OPTIONS, length: str(f.length) };
  const start = f.start ?? 0;
  const end = typeof f.end === 'string' ? f.end : f.end?.type ?? 'blind';
  if (end !== 'blind' || f.opposite) {
    if (end === 'through_all' && start === BEHIND) return { ...base, end, both: true, flip: false };
    const ends = { end, endFace: f.end?.face ?? null, endPart: f.end?.part ?? null, endVertex: f.end?.vertex ?? null };
    return { ...base, ...ends, flip: !!f.opposite, keepOpposite: end === 'blind', offsetOn: start !== 0, offset: start !== 0 ? str(start) : base.offset };
  }
  const said = f.app?.dialog;
  if (said) {
    const v = { ...base, ...said };
    const e = extent(v);
    if (bare(e.start) === bare(start) && bare(e.length) === bare(f.length)) return v;
  }
  if (start === 0) return base;
  if (typeof start === 'number' && typeof f.length === 'number') {
    if (Math.abs(start + f.length) < 1e-9) return { ...base, flip: true };
    if (Math.abs(start * 2 + f.length) < 1e-9) return { ...base, symmetric: true };
  } else {
    const s = bare(start), l = bare(f.length);
    if (s === `-${l}`) return { ...base, flip: true };
    if (s === `-${l}/2`) return { ...base, symmetric: true };
  }
  return { ...base, offsetOn: true, offset: str(start) };
}

const edgeList = (edges: any): any[] => (edges && typeof edges === 'object' && Array.isArray(edges.any) ? edges.any : edges ? [edges] : []);
export const edgeField = (edges: any[]) => (edges.length === 1 ? edges[0] : { any: edges });

/** A revolve's axis, or '' for none yet: the sketch's own axes, the old way round its normal, one of its lines, or any line the kernel can name. */
export const AXIS_CHOICES = { y: 'y_axis', x: 'x_axis', normal: 'normal' } as const;
const lineChoice = (choice: string) => Number(/^line:(\d+)$/.exec(choice)?.[1] ?? NaN);

/** As the file has it: undefined is round the normal, and null is nothing to turn around. A line is named, so the revolve follows it. */
export function axisJson(sketchId: number, choice: string, custom?: unknown): unknown | null | undefined {
  const line = lineChoice(choice);
  if (choice === 'custom') return custom ?? null;
  if (!Number.isNaN(line)) return sketchLines(sketchId).some((l) => l.id === line) ? { sketch: sketchId, line } : null;
  return axisLine(sketchId, choice);
}

/** Where an axis is in its sketch's plane, to draw it. Null when it isn't known there, as for a part's edge. */
export function axisLine(sketchId: number, choice: string, custom?: any): { point: V2; direction: V2 } | null | undefined {
  if (choice === 'y_axis') return { point: [0, 0], direction: [0, 1] };
  if (choice === 'x_axis') return { point: [0, 0], direction: [1, 0] };
  if (choice === 'normal') return undefined;
  if (choice === 'custom') return custom?.point ? custom : null;
  const line = sketchLines(sketchId).find((l) => l.id === lineChoice(choice));
  return line ? { point: line.start, direction: [line.end[0] - line.start[0], line.end[1] - line.start[1]] } : null;
}

/** Whether two axes are one line, which needs the same direction either way and a point of one on the other. */
function sameAxis(a: any, b: any) {
  if (!a || !b) return false;
  const [ax, ay] = a.direction, [bx, by] = b.direction;
  const la = Math.hypot(ax, ay), lb = Math.hypot(bx, by);
  if (la < 1e-12 || lb < 1e-12) return false;
  if (Math.abs(ax * by - ay * bx) / (la * lb) > 1e-9) return false;
  const dx = b.point[0] - a.point[0], dy = b.point[1] - a.point[1];
  return Math.abs(dx * ay - dy * ax) / la < 1e-6;
}

function readAxis(f: any): { axis: string; customAxis?: unknown } {
  if (!f.axis) return { axis: 'normal' };
  const own = f.sketch ?? f.regions?.[0]?.sketch;
  if (f.axis.line !== undefined && f.axis.sketch === own) return { axis: `line:${f.axis.line}` };
  if (!f.axis.point) return { axis: 'custom', customAxis: f.axis };
  for (const choice of ['y_axis', 'x_axis']) if (sameAxis(f.axis, axisLine(own, choice))) return { axis: choice };
  const line = sketchLines(own).find((l) => sameAxis(f.axis, axisLine(own, `line:${l.id}`)));
  return line ? { axis: `line:${line.id}` } : { axis: 'custom', customAxis: f.axis };
}

/** One profile of a loft: a whole sketch holding one outline, or one region of a sketch. */
export interface Section { sketch: number; id?: string; /** Where on its outline it starts, for a profile past those the dialog has fields for. */ start?: unknown }
/** A region that's all of its sketch is written as the sketch, as lofts always were. */
const sectionJson = (s: Section, start: unknown = s.start) => {
  const region = !s.id || sameRegions([s.id], wholeSketch(sketchRegions().get(s.sketch))) ? {} : regionJson({ sketch: s.sketch, id: s.id! }) as { region: string; imprint?: boolean | 'here'; with?: number[] };
  return 'region' in region || has(start) ? { sketch: s.sketch, ...region, ...(has(start) ? { start } : {}) } : s.sketch;
};
const readSection = (s: any): Section => (typeof s === 'number' ? { sketch: s } : { sketch: s.sketch, ...(s.region !== undefined ? { id: regionId(s) } : {}), ...(s.start !== undefined ? { start: s.start } : {}) });
/** How many of a loft's profiles have a field for where they start. */
export const LOFT_STARTS = 6;
const loftStarts = Array.from({ length: LOFT_STARTS }, (_, i) => `at${i}`);

/** How a loft leaves its first profile or comes into its last, as Onshape's end conditions: free, square to it, or round over a point. */
const loftEnds = (point: 'startPoint' | 'endPoint') => [
  { value: 'free', label: 'Free' },
  { value: 'normal', label: 'Normal', disabled: (v: Values) => !!v[point] },
  { value: 'round', label: 'Round', disabled: (v: Values) => !v[point] },
];

const ring = (v: Values) => v.internal === 'ring';

/** One step of a sweep's path, as the dialog edits it. */
export interface PathStep { kind: 'line' | 'bend'; length: string; radius: string; degrees: string; toward: string }
export const newStep = (kind: PathStep['kind']): PathStep => ({ kind, length: '30', radius: '20', degrees: '90', toward: '0' });
const stepJson = (s: PathStep) => (s.kind === 'line' ? { line: num(s.length) } : { arc_radius: num(s.radius), degrees: num(s.degrees), toward_degrees: num(s.toward) });
const readStep = (s: any): PathStep => ('line' in s ? { ...newStep('line'), length: str(s.line) } : { ...newStep('bend'), radius: str(s.arc_radius), degrees: str(s.degrees), toward: str(s.toward_degrees ?? 0) });

/** How a sweep's profile turns along its path, as Onshape's Profile control and Twist. The kernel takes one of them. */
const turning = (...kinds: string[]) => (v: Values) => kinds.includes(v.turn);
const TURNING: FieldDef[] = [
  {
    key: 'turn', label: 'Profile control', kind: 'select',
    options: [{ value: 'none', label: 'Follow the path' }, { value: 'keep', label: 'Keep profile orientation' }, { value: 'twist', label: 'Twist' }, { value: 'guide', label: 'Follow a guide sketch' }, { value: 'face', label: 'Keep to a face' }],
  },
  { key: 'twistBy', label: 'Twist by', kind: 'segment', when: turning('twist'), options: [{ value: 'degrees', label: 'Angle' }, { value: 'turns', label: 'Turns' }] },
  { key: 'twistDegrees', label: 'Twist', kind: 'expr', unit: '°', scrub: 5, when: (v) => v.turn === 'twist' && v.twistBy !== 'turns' },
  { key: 'twistTurns', label: 'Turns', kind: 'expr', scrub: 0.25, when: (v) => v.turn === 'twist' && v.twistBy === 'turns' },
  { key: 'guidePick', label: 'Guide sketch', kind: 'path', sketchOnly: true, when: turning('guide'), hint: 'Smooth curves that start on the profile’s outline and run alongside the path. The profile turns and grows to keep to them.' },
  { key: 'keepFace', label: 'Face to keep to', kind: 'face', when: turning('face'), hint: 'A face the path runs along. The profile keeps its angle to it.' },
];
const TURN_DEFAULTS = { turn: 'none', twistBy: 'degrees', twistDegrees: '90', twistTurns: '1', guidePick: [], keepFace: null };
const turnMissing = (v: Values) => (v.turn === 'guide' && !v.guidePick?.length ? 'Click the guide sketch’s curves' : v.turn === 'face' && !v.keepFace ? 'Click the face to keep to' : null);
function turnJson(v: Values) {
  switch (v.turn) {
    case 'keep': return { orientation: 'keep' };
    case 'twist': return v.twistBy === 'turns' ? { twist_turns: num(v.twistTurns) } : { twist_degrees: num(v.twistDegrees) };
    case 'guide': return { guide: v.guidePick[0].sketch };
    case 'face': return { keep_to_face: v.keepFace };
    default: return {};
  }
}
function readTurn(f: any): Values {
  if (f.orientation === 'keep') return { ...TURN_DEFAULTS, turn: 'keep' };
  if (f.twist_degrees !== undefined) return { ...TURN_DEFAULTS, turn: 'twist', twistDegrees: str(f.twist_degrees) };
  if (f.twist_turns !== undefined) return { ...TURN_DEFAULTS, turn: 'twist', twistBy: 'turns', twistTurns: str(f.twist_turns) };
  if (f.guide !== undefined) return { ...TURN_DEFAULTS, turn: 'guide', guidePick: [{ sketch: f.guide }] };
  if (f.keep_to_face !== undefined) return { ...TURN_DEFAULTS, turn: 'face', keepFace: f.keep_to_face };
  return { ...TURN_DEFAULTS };
}

const readOther = (f: any, ...keys: string[]) => {
  const out = { ...(f.app ?? {}) };
  for (const k of keys) delete out[k];
  return out;
};

/** Fillet and chamfer follow smoothly joined edges unless this is off, as Onshape's Tangent propagation does. */
const TANGENT: FieldDef = { key: 'propagate', label: 'Tangent propagation', kind: 'check' };
const propagation = (v: Values) => (v.propagate === false ? { propagate: false } : {});

/**
 * What a mirror or pattern copies, as Onshape's Part and Feature types: parts, which with none picked means every
 * part, as it always has, or features picked in the list or by a face they made.
 */
function copyOf(title: string, verb: string): FieldDef[] {
  return [
    { key: 'copyType', label: `${title} type`, kind: 'select', options: [{ value: 'part', label: `Part ${verb}` }, { value: 'feature', label: `Feature ${verb}` }] },
    { key: 'bodies', label: `Parts to ${verb}`, kind: 'parts', when: (v) => v.copyType !== 'feature', hint: verb === 'mirror' ? 'None picked means every part.' : undefined },
    { key: 'apart', label: 'Keep copies apart', kind: 'check', when: (v) => v.copyType !== 'feature', hint: 'Every copy is a part of its own, even where it touches the first one. Otherwise they become one part there.' },
    { key: 'of', label: `Features to ${verb}`, kind: 'features', when: (v) => v.copyType === 'feature' },
  ];
}
const COPY_DEFAULTS = { copyType: 'part', bodies: [], of: [], every: false, apart: false };
const copyMissing = (verb: string) => (v: Values) => (v.copyType === 'feature' && !v.of?.length ? `Click the features to ${verb}, in the list or in the view` : null);
/**
 * A mirror waits for its plane anyway, but a pattern would start on every part as soon as it's opened, which can take long.
 * So it waits for a pick, unless it's one that was made to take every part.
 */
const patternMissing = (v: Values) => copyMissing('pattern')(v) ?? (v.copyType !== 'feature' && !v.bodies?.length && !v.every ? 'Click the parts to pattern' : null);
const copyJson = (v: Values) => (v.copyType === 'feature' ? { of: [...v.of] } : { ...(v.bodies?.length ? { bodies: [...v.bodies] } : {}), ...(v.apart ? { mode: 'new_body' } : {}) });
// The kernel writes a copy of the whole part with an empty `of`.
/** `every` is a copy of all there is, with nothing picked. */
const readCopy = (f: any): Values => (Array.isArray(f.of) && f.of.length ? { copyType: 'feature', of: [...f.of], bodies: [], apart: false } : { copyType: 'part', of: [], bodies: f.bodies ?? [], every: !f.bodies?.length, apart: f.mode === 'new_body' });

/** Onshape's plane types, in its order. */
export const PLANE_TYPES = [
  { value: 'offset', label: 'Offset' },
  { value: 'plane_point', label: 'Plane point' },
  { value: 'line_angle', label: 'Line angle' },
  { value: 'point_normal', label: 'Point normal' },
  { value: 'three_point', label: 'Three point' },
  { value: 'mid_plane', label: 'Mid plane' },
  { value: 'curve_point', label: 'Curve point' },
  { value: 'tangent', label: 'Tangent plane' },
];
const typeIs = (...types: string[]) => (v: Values) => types.includes(v.planeType);
const has = (x: unknown) => x !== null && x !== undefined;
const PLANE_DEFAULTS = {
  planeType: 'offset', plane: null, point: null, line: null, points: [], planes: [], edge: null, face: null, reference: null,
  midBy: 'planes', curveBy: 'fraction', tangentBy: 'angle', distance: '20', degrees: '0', fraction: '0.5', flip: false,
  sizeOn: false, size: '50', otherApp: {},
};

/**
 * Onshape's Plane feature: a plane, not a part, worked out again at every rebuild from what it's made from, so it
 * follows them. Each type picks what it needs, and switching type keeps whatever the new one can use.
 */
const PLANE_DEF: FeatureDef = {
  id: 'plane',
  title: 'Plane',
  icon: 'plane',
  namePrefix: 'Plane',
  ownsApp: true,
  fields: [
    { key: 'planeType', label: 'Plane type', kind: 'select', options: PLANE_TYPES, flip: { key: 'flip', label: 'Flip normal' } },
    { key: 'midBy', label: 'Between', kind: 'segment', options: [{ value: 'planes', label: 'Two planes' }, { value: 'points', label: 'Two points' }], when: typeIs('mid_plane') },
    { key: 'plane', label: 'Plane or flat face', kind: 'plane', when: typeIs('offset', 'plane_point') },
    { key: 'planes', label: 'Planes or flat faces', kind: 'planes', max: 2, when: (v) => v.planeType === 'mid_plane' && v.midBy !== 'points' },
    { key: 'points', label: 'Points', kind: 'points', max: 3, when: typeIs('three_point'), hint: 'The plane starts at the first, its x runs toward the second, and it faces the side they go round counter-clockwise from.' },
    { key: 'points', label: 'Points', kind: 'points', max: 2, when: (v) => v.planeType === 'mid_plane' && v.midBy === 'points' },
    { key: 'edge', label: 'Edge', kind: 'edge', when: typeIs('curve_point') },
    { key: 'face', label: 'Round face', kind: 'face', surface: true, when: typeIs('tangent'), hint: 'A cylinder, cone or sphere.' },
    { key: 'curveBy', label: 'Where', kind: 'segment', options: [{ value: 'fraction', label: 'Along the edge' }, { value: 'point', label: 'At a point' }], when: typeIs('curve_point') },
    { key: 'tangentBy', label: 'Where', kind: 'segment', options: [{ value: 'angle', label: 'By angle' }, { value: 'point', label: 'At a point' }], when: typeIs('tangent') },
    { key: 'point', label: 'Point', kind: 'point', when: (v) => ['plane_point', 'point_normal'].includes(v.planeType) || (v.planeType === 'curve_point' && v.curveBy === 'point') || (v.planeType === 'tangent' && v.tangentBy === 'point') },
    { key: 'line', label: 'Line or axis', kind: 'line', when: typeIs('line_angle', 'point_normal') },
    { ...dim('distance', 'Distance'), when: typeIs('offset') },
    { ...angle('degrees', 'Angle'), when: (v) => v.planeType === 'line_angle' || (v.planeType === 'tangent' && v.tangentBy !== 'point') },
    { key: 'fraction', label: 'Along', kind: 'expr', scrub: 0.05, when: (v) => v.planeType === 'curve_point' && v.curveBy !== 'point', hint: 'From 0 at the edge’s start to 1 at its end.' },
    { key: 'reference', label: 'Reference plane', kind: 'plane', when: typeIs('line_angle'), hint: 'At 0° the plane comes nearest to parallel with this one. Without one, it goes by Top, Front and Right.' },
    // How big it's drawn changes nothing in the model, so it's kept in the feature's app data, as Onshape keeps its own.
    { key: 'sizeOn', label: 'Display size', kind: 'group', checkable: true, fields: [{ ...dim('size', 'Size'), hint: 'How big the plane is drawn. Unticked, it goes by the size of the model.' }] },
  ],
  defaults: () => ({ ...PLANE_DEFAULTS }),
  missing(v) {
    switch (v.planeType) {
      case 'offset': return has(v.plane) ? null : 'Click a plane or a flat face';
      case 'plane_point': return !has(v.plane) ? 'Click a plane or a flat face' : !has(v.point) ? 'Click a point for it to go through' : null;
      case 'line_angle': return has(v.line) ? null : 'Click a line, an edge or something round for its axis';
      case 'point_normal': return !has(v.point) ? 'Click a point' : !has(v.line) ? 'Click a line for it to be square to' : null;
      case 'three_point': return (v.points?.length ?? 0) < 3 ? `Click ${3 - (v.points?.length ?? 0)} more point${v.points?.length === 2 ? '' : 's'}` : null;
      case 'mid_plane':
        if (v.midBy === 'points') return (v.points?.length ?? 0) < 2 ? 'Click two points' : null;
        return (v.planes?.length ?? 0) < 2 ? 'Click two planes or flat faces' : null;
      case 'curve_point': return !has(v.edge) ? 'Click an edge' : v.curveBy === 'point' && !has(v.point) ? 'Click a point on or near the edge' : null;
      case 'tangent': return !has(v.face) ? 'Click a round face' : v.tangentBy === 'point' && !has(v.point) ? 'Click a point on or near the face' : null;
      default: return 'Choose a plane type';
    }
  },
  make(v) {
    if (PLANE_DEF.missing!(v)) return null;
    const out: any = { type: 'plane', plane_type: v.planeType };
    switch (v.planeType) {
      case 'offset': Object.assign(out, { plane: v.plane, distance: num(v.distance) }); break;
      case 'plane_point': Object.assign(out, { plane: v.plane, point: v.point }); break;
      case 'line_angle': Object.assign(out, { line: v.line, degrees: num(v.degrees) }, has(v.reference) ? { reference: v.reference } : {}); break;
      case 'point_normal': Object.assign(out, { point: v.point, line: v.line }); break;
      case 'three_point': out.points = v.points.slice(0, 3); break;
      case 'mid_plane': if (v.midBy === 'points') out.points = v.points.slice(0, 2); else out.planes = v.planes.slice(0, 2); break;
      case 'curve_point': Object.assign(out, { edge: v.edge }, v.curveBy === 'point' ? { point: v.point } : { fraction: num(v.fraction) }); break;
      case 'tangent': Object.assign(out, { face: v.face }, v.tangentBy === 'point' ? { point: v.point } : { degrees: num(v.degrees) }); break;
    }
    if (v.flip) out.flip = true;
    const size = Number(num(str(v.size)));
    const app = { ...v.otherApp, ...(v.sizeOn && size > 0 ? { size } : {}) };
    if (Object.keys(app).length) out.app = app;
    return out;
  },
  read(f) {
    const t = f.plane_type ?? 'offset';
    const size = Number(f.app?.size);
    const v: Values = { ...PLANE_DEFAULTS, planeType: t, flip: !!f.flip, sizeOn: size > 0, size: size > 0 ? str(size) : PLANE_DEFAULTS.size, otherApp: readOther(f, 'size') };
    for (const k of ['plane', 'point', 'line', 'edge', 'face', 'reference']) if (has(f[k])) v[k] = f[k];
    if (Array.isArray(f.points)) v.points = f.points;
    if (Array.isArray(f.planes)) v.planes = f.planes;
    if (t === 'mid_plane') v.midBy = Array.isArray(f.points) ? 'points' : 'planes';
    if (t === 'curve_point') v.curveBy = has(f.point) ? 'point' : 'fraction';
    if (t === 'tangent') v.tangentBy = has(f.point) ? 'point' : 'angle';
    if (has(f.distance)) v.distance = str(f.distance);
    if (has(f.degrees)) v.degrees = str(f.degrees);
    if (has(f.fraction)) v.fraction = str(f.fraction);
    return v;
  },
};

/** A plane, or what can stand for one, picked in the view or the list: Top, Front, Right, a plane feature or a flat face. */
const planeField = (key: string, label: string, extra: Partial<FieldDef> = {}): FieldDef => ({ key, label, kind: 'plane', ...extra });
/** What a feature that takes a plane read before it could take any: a point and a normal. */
const readPlane = (f: any, signed: boolean) => (has(f.plane) ? f.plane : planeFromNumbers(f.normal, f.point, signed));

/** A pattern's direction or axis: X, Y or Z, or along a line picked in the view, which it then follows. */
const DIRECTION_OPTIONS = [{ value: 'x', label: 'X' }, { value: 'y', label: 'Y' }, { value: 'z', label: 'Z' }, { value: 'line', label: 'Line' }];
const lineOr = (v: Values, key: string, line: string) => (v[key] === 'line' ? v[line] : AXES[v[key] as AxisName]);

/** The model before the feature in the dialog, for a tab to find the wall it's drawn on. The dialog hands it over. */
interface ModelBefore { faces: FaceInfo[]; edges: EdgeInfo[]; parts: { name: string; sheet: boolean; faces: number[]; edges: number[] }[] }
let modelBefore: () => ModelBefore | null = () => null;
export const setModelBefore = (fn: typeof modelBefore) => { modelBefore = fn; };
/** No sheet is among the parts, once they're known. */
const noSurfaces = () => { const b = modelBefore(); return !!b && !b.parts.some((p) => p.sheet); };

/** A dialog's values as text, for telling whether anything has been changed. */
function settled(v: Values) {
  const { was: _was, ...rest } = JSON.parse(JSON.stringify(v));
  return JSON.stringify(Object.entries(rest).sort(([a], [b]) => (a < b ? -1 : 1)));
}

/**
 * The bends a flange, a hem or a converted part numbers, in the kernel's order, each by what it's on: an edge, two faces
 * or a round face. Edges count in the model's order, and a converted part's by where their faces are in its list.
 */
function bendOrder(f: any, base: ModelBefore): string[] {
  const picked = (sel: unknown) => edgesPicked(sel, base.edges).sort((a, b) => a - b);
  if (f.type === 'flange' || f.type === 'hem') {
    const on = f.bodies?.length ? new Set(base.parts.filter((p) => f.bodies.includes(p.name)).flatMap((p) => p.edges)) : null;
    return picked(f.edges).filter((e) => !on || on.has(e)).map(String);
  }
  if (f.type !== 'convert') return [];
  const faces: string[] = f.faces ?? [];
  const named = (ref: string) => base.faces.find((x) => x.name === ref || x.key === ref);
  const pairs = picked(f.bend_edges ?? { any: [] }).map((e) => base.edges[e].name.split('|').map((name) => faces.findIndex((ref) => named(ref)?.name === name)).sort((a, b) => a - b));
  const joined = pairs.filter((p) => p[0] >= 0).sort((a, b) => a[0] - b[0] || a[1] - b[1]).map((p) => p.map((i) => faces[i]).join('|'));
  return [...new Set(joined), ...faces.filter((ref) => (named(ref)?.surface ?? 'plane') !== 'plane')];
}

/**
 * What goes by the picks, once they've changed. A part one is newly on joins the parts the feature acts on, if it lists
 * them, and what's said about one bend or corner stays with it when others come and go, though its number changes.
 */
function followPicks(now: any, was: any): any {
  const base = modelBefore();
  if (!base) return now;
  const key = now.type === 'convert' ? 'faces' : 'edges';
  const out = { ...now };
  if (now.bodies?.length && canonical(now[key]) !== canonical(was[key])) {
    const bodies = new Set<string>(now.bodies);
    for (const pick of key === 'faces' ? now.faces : edgeList(now.edges)) {
      const at = key === 'faces' ? base.faces.flatMap((x, i) => (x.name === pick || x.key === pick ? [i] : [])) : edgesPicked(pick, base.edges);
      const on = base.parts.filter((p) => at.some((i) => p[key].includes(i))).map((p) => p.name);
      if (!on.some((name) => bodies.has(name))) for (const name of on) bodies.add(name);
    }
    out.bodies = [...bodies];
  }
  if (!now.bends && !now.corners) return out;
  const before = bendOrder(was, base), after = bendOrder(out, base);
  if (!before.length || before.join() === after.join()) return out;
  const moved = (n: number) => after.indexOf(before[n]);
  if (now.bends) {
    out.bends = now.bends.map((b: any) => ({ ...b, bend: moved(b.bend) })).filter((b: any) => b.bend >= 0).sort((a: any, b: any) => a.bend - b.bend);
    if (!out.bends.length) delete out.bends;
  }
  if (now.corners) {
    // Another feature's bend goes by its name, which stays.
    const to = (n: unknown) => (typeof n === 'number' ? moved(n) : n);
    out.corners = now.corners.map((c: any) => ({ ...c, between: c.between.map(to), ...('over' in c ? { over: to(c.over) } : {}) })).filter((c: any) => !c.between.includes(-1));
    if (!out.corners.length) delete out.corners;
  }
  return out;
}

/**
 * Keeps what a feature had in the file: opened and saved with nothing edited it's written just as it was, and an edit
 * changes only what it touches. So a size left to its default stays so, and what the dialog doesn't show, such as one
 * bend's own radius, isn't lost. Fields in one of `together` say one thing between them, and change as one.
 */
function keeping(def: FeatureDef, together: string[][] = []): FeatureDef {
  const untouched = (v: Values) => !!v.was && settled(v) === JSON.parse(v.was).values;
  return {
    ...def,
    missing: (v) => (untouched(v) ? null : def.missing?.(v) ?? null),
    read(f) {
      const { id: _id, name: _name, suppressed: _off, ...fields } = JSON.parse(JSON.stringify(f));
      const v = def.read(f);
      return { ...v, was: JSON.stringify({ fields, made: def.make(v), values: settled(v) }) };
    },
    make(v) {
      if (!v.was) return def.make(v);
      const { fields, made } = JSON.parse(v.was);
      if (untouched(v)) return fields;
      const now = def.make(v);
      if (!now) return null;
      const out: any = {};
      for (const key of new Set([...Object.keys(fields), ...Object.keys(now)])) {
        const same = (together.find((t) => t.includes(key)) ?? [key]).every((k) => canonical(made?.[k]) === canonical(now[k]));
        const value = (same ? fields : now)[key];
        if (value !== undefined) out[key] = value;
      }
      return followPicks(out, fields);
    },
  };
}

/** The last feature that set a sheet metal part's sizes, which those after it go by. */
const modelSheet = () => [...doc.features].reverse().find(isSheetMetalFeature);
const modelThickness = () => str(modelSheet()?.thickness ?? 2);

/**
 * What's cut out of a wall beside a bend that stops partway along it, and at a corner between two bends. `unset` is
 * what not asking for a bend relief means here, and with `model` a corner relief can be left to the part too.
 */
const reliefSized = (v: Values) => v.relief === 'rectangle' || v.relief === 'obround';
const cornerSized = (v: Values) => v.cornerRelief === 'square' || v.cornerRelief === 'round';
const BEND_RELIEF = (unset: string): FieldDef[] => [
  { key: 'relief', label: 'Bend', kind: 'select', options: [{ value: 'unset', label: unset }, { value: 'rectangle', label: 'Rectangle' }, { value: 'obround', label: 'Obround' }, { value: 'tear', label: 'Tear' }] },
  { key: 'reliefAuto', label: 'Sized by the thickness', kind: 'check', when: reliefSized },
  { ...dim('reliefWidth', 'Width'), when: (v) => reliefSized(v) && !v.reliefAuto },
  { ...dim('reliefDepth', 'Depth'), when: (v) => reliefSized(v) && !v.reliefAuto, hint: 'How far into the wall it goes past the start of the bend.' },
];
const RELIEFS = (unset: string, model: boolean): FieldDef => ({
  key: 'reliefs',
  label: 'Reliefs',
  kind: 'group',
  opens: (v) => v.relief !== 'unset' || v.cornerRelief !== (model ? 'model' : 'simple'),
  fields: [
    ...BEND_RELIEF(unset),
    { key: 'cornerRelief', label: 'Corner', kind: 'select', options: [...(model ? [{ value: 'model', label: unset }] : []), { value: 'simple', label: 'Simple' }, { value: 'square', label: 'Square' }, { value: 'round', label: 'Round' }] },
    { key: 'cornerAuto', label: 'Sized by the bend radius', kind: 'check', when: cornerSized },
    { ...dim('cornerSize', 'Size'), when: (v) => cornerSized(v) && !v.cornerAuto, hint: 'A square’s side, or a round one’s diameter.' },
  ],
});
const bendReliefDefaults = () => ({ relief: 'unset', reliefAuto: true, reliefWidth: modelThickness(), reliefDepth: modelThickness() });
const reliefDefaults = (model: boolean) => ({ ...bendReliefDefaults(), cornerRelief: model ? 'model' : 'simple', cornerAuto: true, cornerSize: '6' });
const bendReliefJson = (v: Values) =>
  v.relief === 'unset' ? {} : { relief: reliefSized(v) && !v.reliefAuto ? { type: v.relief, width: num(v.reliefWidth), depth: num(v.reliefDepth) } : v.relief };
const reliefJson = (v: Values, model: boolean) => ({
  ...bendReliefJson(v),
  ...(v.cornerRelief === (model ? 'model' : 'simple') ? {} : { corner_relief: cornerSized(v) && !v.cornerAuto ? { type: v.cornerRelief, size: num(v.cornerSize) } : v.cornerRelief }),
});
/** A relief is its name, or that with sizes, of which one left out is the sheet's thickness. */
function readBendRelief(f: any): Values {
  const r = typeof f.relief === 'string' ? { type: f.relief } : f.relief;
  const d = bendReliefDefaults();
  return r ? { relief: r.type, reliefAuto: !has(r.width) && !has(r.depth), reliefWidth: str(r.width ?? d.reliefWidth), reliefDepth: str(r.depth ?? d.reliefDepth) } : d;
}
function readReliefs(f: any, model: boolean): Values {
  const c = typeof f.corner_relief === 'string' ? { type: f.corner_relief } : f.corner_relief;
  const d = reliefDefaults(model);
  return { ...readBendRelief(f), cornerRelief: c?.type ?? d.cornerRelief, cornerAuto: !has(c?.size), cornerSize: str(c?.size ?? d.cornerSize) };
}

/** Onshape's Partial flange: how much of each edge a flange or hem takes, by how far it stays from its ends or how wide it is. */
const spanTakes = (...by: string[]) => (v: Values) => by.includes(v.spanBy);
const SPAN = (label: string): FieldDef => ({
  key: 'spanOn',
  label,
  kind: 'group',
  checkable: true,
  fields: [
    { key: 'spanBy', label: 'Extent', kind: 'select', options: [{ value: 'ends', label: 'In from each end' }, { value: 'width', label: 'Width, centered' }, { value: 'left', label: 'Width from the left' }, { value: 'right', label: 'Width from the right' }] },
    { ...dim('spanLeft', 'From left'), when: spanTakes('ends', 'left') },
    { ...dim('spanRight', 'From right'), when: spanTakes('ends', 'right') },
    { ...dim('spanWidth', 'Width'), when: spanTakes('width', 'left', 'right'), hint: 'Left and right are as seen from outside the part, with the side it bends toward up.' },
  ],
});
const SPAN_DEFAULTS = { spanOn: false, spanBy: 'ends', spanLeft: '5', spanRight: '5', spanWidth: '20' };
function spanJson(v: Values) {
  if (!v.spanOn) return {};
  const takes = (...by: string[]) => spanTakes(...by)(v);
  return { span: { ...(takes('ends', 'left') ? { left: num(v.spanLeft) } : {}), ...(takes('ends', 'right') ? { right: num(v.spanRight) } : {}), ...(takes('ends') ? {} : { width: num(v.spanWidth) }) } };
}
function readSpan(f: any): Values {
  const s = f.span;
  if (!s) return { ...SPAN_DEFAULTS };
  const spanBy = !has(s.width) ? 'ends' : has(s.left) ? 'left' : has(s.right) ? 'right' : 'width';
  return { spanOn: true, spanBy, spanLeft: str(s.left ?? 0), spanRight: str(s.right ?? 0), spanWidth: str(s.width ?? SPAN_DEFAULTS.spanWidth) };
}

/** A part's sheet metal sizes, which what comes after goes by, whichever way the part was made. */
const SHEET_FIELDS: FieldDef[] = [
  { ...dim('thickness', 'Thickness'), flip: { key: 'flip', label: 'Thicken the other side' } },
  dim('bendRadius', 'Bend radius'),
  { key: 'kFactor', label: 'K factor', kind: 'expr', scrub: 0.01, hint: 'Where the neutral line lies across the sheet, 0 at the inside of a bend and 1 at the outside.' },
  {
    key: 'corner',
    label: 'Flange corners',
    kind: 'segment',
    options: [{ value: 'open', label: 'Open' }, { value: 'closed', label: 'Closed' }],
    hint: 'Where two flanges of one feature meet: Open leaves the corner open, Closed runs one wall over the other’s end, for 90° flanges.',
  },
  { ...dim('minimalGap', 'Minimal gap'), scrub: 0.05, hint: 'Between walls that close a corner, and between hems that meet at one.' },
  RELIEFS('Automatic', false),
];
const sheetDefaults = () => ({ thickness: '2', flip: false, bendRadius: '2', kFactor: '0.45', corner: 'open', minimalGap: '0.2', ...reliefDefaults(false), reliefWidth: '2', reliefDepth: '2' });
const sheetJson = (v: Values) => ({
  thickness: num(v.thickness),
  bend_radius: num(v.bendRadius),
  k_factor: num(v.kFactor),
  ...(v.flip ? { flip: true } : {}),
  minimal_gap: num(v.minimalGap),
  ...(v.corner === 'closed' ? { corner: 'closed' } : {}),
  ...reliefJson(v, false),
});
/** A bend radius and gap left out go by the thickness, so changing that writes them as the dialog shows them. */
const SHEET_TOGETHER = ['thickness', 'bend_radius', 'minimal_gap'];
const readSheet = (f: any): Values => ({
  thickness: str(f.thickness ?? 2), flip: !!f.flip, bendRadius: str(f.bend_radius ?? f.thickness ?? 2), kFactor: str(f.k_factor ?? 0.45), corner: f.corner ?? 'open',
  minimalGap: str(f.minimal_gap ?? (typeof f.thickness === 'number' ? Math.round(f.thickness * 100) / 1000 : 0.2)), ...readReliefs(f, false),
});

/**
 * Onshape's Sheet metal model, from a sketch: a closed outline makes a flat plate, and a chain of lines and arcs makes
 * walls as deep as Depth, with a bend at each corner and arc. The part keeps its thickness, bend radius and K factor for
 * the flanges and the flat pattern after it.
 */
const chainSketch = (v: Values) => has(v.sketch) && !picks(v).length && !closesItself(sketchRegions().get(Number(v.sketch)));
const SHEET_METAL_DEF: FeatureDef = {
  id: 'sheet-metal',
  title: 'Sheet metal model',
  icon: 'sheet-metal',
  namePrefix: 'Sheet metal',
  fields: [
    { key: 'regions', label: 'Sketch region or chain of lines', kind: 'regions', single: true, takesOpen: true, hint: 'A closed outline makes a flat plate. A chain of lines and arcs makes walls, with a bend at each corner and arc.' },
    { ...dim('depth', 'Depth'), when: chainSketch },
    ...SHEET_FIELDS,
  ],
  defaults: () => ({ ...allOf(lastSketchId()), depth: '30', ...sheetDefaults() }),
  missing: (v) => (regionsChosen(v) || chainSketch(v) ? null : 'Click a region or a chain of lines'),
  make(v) {
    if (this.missing!(v)) return null;
    return {
      type: 'sheet_metal',
      ...regionsJson(v),
      ...(chainSketch(v) ? { depth: num(v.depth) } : {}),
      ...sheetJson(v),
    };
  },
  read: (f) => ({ ...readRegions(f), depth: str(f.depth ?? 30), ...readSheet(f) }),
};

/**
 * Onshape's Convert, turning a part into sheet metal by the faces kept: each becomes a wall, with a bend along the edges
 * picked between them, and the rest of the part goes.
 */
const CONVERT_DEF: FeatureDef = {
  id: 'convert',
  title: 'Convert to sheet metal',
  icon: 'convert',
  namePrefix: 'Convert',
  needsBody: true,
  fields: [
    { key: 'faces', label: 'Faces to keep as walls', kind: 'faces', keyed: true, hint: 'Where two meet without a bend, the one picked first keeps its edge. A round face between two is a bend.' },
    { key: 'bendEdges', label: 'Edges to bend', kind: 'edges', hint: 'Edges between those faces. The others are ripped open.' },
    ...SHEET_FIELDS,
  ],
  defaults: () => ({ faces: [], bendEdges: [], ...sheetDefaults() }),
  missing: (v) => (v.faces.length ? null : 'Click the faces to keep'),
  make(v) {
    if (this.missing!(v)) return null;
    return { type: 'convert', faces: [...v.faces], ...(v.bendEdges.length ? { bend_edges: edgeField(v.bendEdges) } : {}), ...sheetJson(v) };
  },
  read: (f) => ({ faces: f.faces ?? [], bendEdges: edgeList(f.bend_edges), ...readSheet(f) }),
};

/**
 * Where a tab goes: the sheet metal wall face its sketch lies on, the part that face is on, and which way into the sheet
 * from the sketch, so the tab is exactly as thick as the wall and in line with it.
 */
function tabWall(v: Values): { body: string; inward: boolean; thickness: unknown } | null {
  const sketchId = picks(v)[0]?.sketch ?? (has(v.sketch) ? Number(v.sketch) : null);
  const f = sketchId !== null ? doc.features.find((x) => x.id === sketchId) : null;
  const base = modelBefore();
  if (!f || !base) return null;
  const plane = sketchPlane(f);
  const n = plane.z;
  const dot = (a: number[], b: number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  for (const [i, face] of base.faces.entries()) {
    if (face.surface !== 'plane') continue;
    const len = Math.hypot(...face.normal) || 1;
    const along = dot(face.normal, n) / len;
    if (Math.abs(Math.abs(along) - 1) > 1e-6) continue;
    if (Math.abs(dot([face.center[0] - plane.origin[0], face.center[1] - plane.origin[1], face.center[2] - plane.origin[2]], n)) > 1e-6) continue;
    const body = base.parts.find((p) => p.faces.includes(i))?.name;
    const sheet = sheetParts().find((p) => p.body === body);
    if (!body || !sheet?.flat) continue;
    // The sheet is behind its face: the tab goes the way the face looks away from.
    const made = doc.features.find((x) => x.id === Number(/^f(\d+)/.exec(body)?.[1]) && x.type === 'sheet_metal');
    return { body, inward: along < 0, thickness: made?.thickness ?? sheet.flat.thickness };
  }
  return null;
}

/**
 * Onshape's Tab: regions sketched on a sheet metal wall's face, added to the wall as thick as the sheet, so they're in
 * its flat pattern too.
 */
const TAB_DEF: FeatureDef = {
  id: 'tab',
  title: 'Tab',
  icon: 'tab',
  namePrefix: 'Tab',
  needsBody: true,
  needsModel: true,
  fields: [
    { key: 'regions', label: 'Tab profiles', kind: 'regions', hint: 'Regions of a sketch drawn on a flat wall of sheet metal, touching the wall.' },
    { key: 'reliefs', label: 'Reliefs', kind: 'group', when: (v) => !regionsJson(v).regions, opens: (v) => v.relief !== 'unset', fields: BEND_RELIEF('As the model says') },
  ],
  defaults: () => ({ sketch: null, regions: [], faces: [], ...bendReliefDefaults() }),
  missing(v) {
    if (!regionsChosen(v)) return 'Click regions sketched on a wall';
    return tabWall(v) ? null : 'Sketch the tab on a flat face of a sheet metal wall';
  },
  make(v) {
    if (this.missing!(v)) return null;
    const json = regionsJson(v);
    // The kernel's own tab takes a whole sketch, and follows the sheet's thickness. Some of a sketch's regions are an extrude.
    if (!json.regions) return { type: 'tab', ...json, ...bendReliefJson(v), ...(Object.keys(v.otherApp ?? {}).length ? { app: v.otherApp } : {}) };
    const wall = tabWall(v)!;
    const t = wall.thickness as number | string;
    return { type: 'extrude', ...json, start: wall.inward ? 0 : typeof t === 'number' ? -t : `-(${t})`, length: t, mode: 'add', bodies: [wall.body], app: { ...v.otherApp, tab: true } };
  },
  read: (f) => ({ ...readRegions(f), ...readBendRelief(f), otherApp: readOther(f, 'tab') }),
};

/** The bend radius a flange takes when it has none of its own: the last sheet metal model's. */
function modelBendRadius(): string {
  const f = modelSheet();
  return str(f?.bend_radius ?? f?.thickness ?? 2);
}

/**
 * Onshape's Flange: a bend and a wall along each edge picked, where a wall's face meets its side. Its length is from
 * the outer virtual sharp, and Alignment says where the bend goes.
 */
const FLANGE_DEF: FeatureDef = {
  id: 'flange',
  title: 'Flange',
  icon: 'flange',
  namePrefix: 'Flange',
  needsBody: true,
  fields: [
    { key: 'edges', label: 'Edges to flange', kind: 'edges', hint: 'Edges along the side of a wall. Flanges that meet at a corner go in one feature.' },
    {
      key: 'alignment',
      label: 'Alignment',
      kind: 'segment',
      options: [{ value: 'outer', label: 'Outer' }, { value: 'inner', label: 'Inner' }, { value: 'bend', label: 'Bend' }],
      hint: 'Outer keeps the part’s outside size, Inner puts the flange’s inside on the edge, and Bend starts the bend there.',
    },
    { ...dim('length', 'Length'), flip: { key: 'flip', label: 'Flip direction' } },
    angle('degrees', 'Angle'),
    { key: 'modelRadius', label: 'Use model bend radius', kind: 'check' },
    { ...dim('bendRadius', 'Bend radius'), when: (v) => !v.modelRadius },
    {
      key: 'corner',
      label: 'Corners',
      kind: 'select',
      options: [{ value: 'model', label: 'As the model says' }, { value: 'open', label: 'Open' }, { value: 'closed', label: 'Closed' }],
      hint: 'Where two of its flanges meet. Closed runs one wall over the other’s end, for 90° flanges at an outside corner.',
    },
    { key: 'modelGap', label: 'Use model minimal gap', kind: 'check' },
    { ...dim('gap', 'Minimal gap'), scrub: 0.05, when: (v) => !v.modelGap },
    SPAN('Partial flange'),
    RELIEFS('As the model says', true),
  ],
  defaults: () => ({ edges: [], alignment: 'outer', length: '20', flip: false, degrees: '90', modelRadius: true, bendRadius: modelBendRadius(), corner: 'model', modelGap: true, gap: modelGap(), ...SPAN_DEFAULTS, ...reliefDefaults(true) }),
  missing: (v) => (v.edges.length ? null : 'Click edges along the side of a wall'),
  make(v) {
    if (this.missing!(v)) return null;
    return {
      type: 'flange',
      edges: edgeField(v.edges),
      length: num(v.length),
      degrees: num(v.degrees),
      alignment: v.alignment,
      ...(v.flip ? { flip: true } : {}),
      ...(v.modelRadius ? {} : { bend_radius: num(v.bendRadius) }),
      ...(v.corner === 'model' ? {} : { corner: v.corner }),
      ...(v.modelGap ? {} : { gap: num(v.gap) }),
      ...spanJson(v),
      ...reliefJson(v, true),
    };
  },
  read: (f) => ({
    edges: edgeList(f.edges), alignment: f.alignment ?? 'outer', length: str(f.length), flip: !!f.flip, degrees: str(f.degrees ?? 90),
    modelRadius: f.bend_radius === undefined, bendRadius: str(f.bend_radius ?? modelBendRadius()), corner: f.corner ?? 'model',
    modelGap: f.gap === undefined, gap: str(f.gap ?? modelGap()), ...readSpan(f), ...readReliefs(f, true),
  }),
};

/** The minimal gap a hem takes when it has none of its own: the last sheet metal model's, or a tenth of its thickness. */
function modelGap(): string {
  const f = modelSheet();
  if (f?.minimal_gap !== undefined) return str(f.minimal_gap);
  return typeof f?.thickness === 'number' ? str(Math.round(f.thickness * 100) / 1000) : '0.2';
}

const HEM_DEGREES: Record<string, string> = { teardrop: '225', rolled: '270' };
const hemKind = (...kinds: string[]) => (v: Values) => kinds.includes(v.kind);

/**
 * Onshape's Hem: an edge of a wall folded back over it. Straight leaves a gap and runs on, Rounded does the same round
 * a bend radius, Teardrop turns further and leans back, and Rolled is a curl with nothing after it.
 */
const HEM_DEF: FeatureDef = {
  id: 'hem',
  title: 'Hem',
  icon: 'hem',
  namePrefix: 'Hem',
  needsBody: true,
  fields: [
    { key: 'edges', label: 'Edges to hem', kind: 'edges', hint: 'Edges along the side of a wall. Hems that meet at a corner go in one feature.' },
    { key: 'kind', label: 'Hem type', kind: 'tabs', options: [{ value: 'straight', label: 'Straight' }, { value: 'rounded', label: 'Rounded' }, { value: 'teardrop', label: 'Teardrop' }, { value: 'rolled', label: 'Rolled' }] },
    {
      key: 'alignment',
      label: 'Alignment',
      kind: 'segment',
      options: [{ value: 'outer', label: 'Outer' }, { value: 'inner', label: 'Inner' }, { value: 'bend', label: 'Bend' }],
      hint: 'Outer keeps the part’s outside size, Inner puts the fold’s inside on the edge, and Bend starts the fold there.',
    },
    { ...dim('length', 'Length'), when: (v) => v.kind !== 'rolled', flip: { key: 'flip', label: 'Flip direction' } },
    // A teardrop turns 225° and a roll 270° unless told otherwise, each kept apart so switching keeps both.
    { ...angle('teardropDegrees', 'Angle'), when: hemKind('teardrop'), hint: 'How far round it turns: more than 180°.' },
    { ...angle('rolledDegrees', 'Angle'), when: hemKind('rolled'), hint: 'How far round it turns: more than 180° and less than 360°.' },
    { key: 'flip', label: 'Fold the other way', kind: 'check', when: hemKind('rolled') },
    { key: 'shut', label: 'Fold it shut', kind: 'check', when: hemKind('straight') },
    { key: 'modelGap', label: 'Use model minimal gap', kind: 'check', when: (v) => v.kind === 'straight' && !v.shut },
    { ...dim('gap', 'Gap'), when: (v) => v.kind === 'straight' && !v.shut && !v.modelGap, hint: 'Between the wall and what folds back over it.' },
    { key: 'modelRadius', label: 'Use model bend radius', kind: 'check', when: (v) => v.kind !== 'straight' },
    { ...dim('bendRadius', 'Bend radius'), when: (v) => v.kind !== 'straight' && !v.modelRadius },
    SPAN('Partial hem'),
    RELIEFS('As the model says', true),
  ],
  defaults: () => ({ edges: [], kind: 'straight', alignment: 'outer', length: '10', flip: false, teardropDegrees: HEM_DEGREES.teardrop, rolledDegrees: HEM_DEGREES.rolled, shut: false, modelGap: true, gap: modelGap(), modelRadius: true, bendRadius: modelBendRadius(), ...SPAN_DEFAULTS, ...reliefDefaults(true) }),
  missing: (v) => (v.edges.length ? null : 'Click edges along the side of a wall'),
  make(v) {
    if (this.missing!(v)) return null;
    const out: any = { type: 'hem', edges: edgeField(v.edges), kind: v.kind, alignment: v.alignment };
    if (v.kind !== 'rolled') out.length = num(v.length);
    if (v.kind === 'teardrop') out.degrees = num(v.teardropDegrees);
    if (v.kind === 'rolled') out.degrees = num(v.rolledDegrees);
    // Folded shut is a gap of nothing: what comes back over the wall lies on it.
    if (v.kind === 'straight' && (v.shut || !v.modelGap)) out.gap = v.shut ? 0 : num(v.gap);
    if (v.kind !== 'straight' && !v.modelRadius) out.bend_radius = num(v.bendRadius);
    if (v.flip) out.flip = true;
    return { ...out, ...spanJson(v), ...reliefJson(v, true) };
  },
  read: (f) => {
    const kind = f.kind ?? 'straight';
    return {
      edges: edgeList(f.edges), kind, alignment: f.alignment ?? 'outer', length: str(f.length ?? 10), flip: !!f.flip,
      teardropDegrees: kind === 'teardrop' && f.degrees !== undefined ? str(f.degrees) : HEM_DEGREES.teardrop,
      rolledDegrees: kind === 'rolled' && f.degrees !== undefined ? str(f.degrees) : HEM_DEGREES.rolled, shut: f.gap === 0, modelGap: !f.gap, gap: str(f.gap || modelGap()),
      modelRadius: f.bend_radius === undefined, bendRadius: str(f.bend_radius ?? modelBendRadius()), ...readSpan(f), ...readReliefs(f, true),
    };
  },
};

/**
 * Onshape's Bend: a sheet metal part folded along a line sketched on one of its walls. The strip the bend takes is
 * part of the wall it was, so the flat pattern stays as it was.
 */
const BEND_DEF: FeatureDef = {
  id: 'bend',
  title: 'Bend',
  icon: 'bend',
  namePrefix: 'Bend',
  needsBody: true,
  fields: [
    { key: 'sketch', label: 'Bend line', kind: 'sketch', hint: 'A sketch with one line, drawn on a wall’s face and going right across it.' },
    { ...angle('degrees', 'Angle'), flip: { key: 'flip', label: 'Flip direction' } },
    {
      key: 'position',
      label: 'Bend position',
      kind: 'segment',
      options: [{ value: 'center', label: 'Centered on line' }, { value: 'start', label: 'Starts at line' }],
    },
    { key: 'otherSide', label: 'Move the other side', kind: 'check', hint: 'Which side of the line stays put. The side that moves takes its flanges with it.' },
    { key: 'modelRadius', label: 'Use model bend radius', kind: 'check' },
    { ...dim('bendRadius', 'Bend radius'), when: (v) => !v.modelRadius },
  ],
  defaults: () => ({ sketch: lastSketchId(), degrees: '90', flip: false, position: 'center', otherSide: false, modelRadius: true, bendRadius: modelBendRadius() }),
  missing: (v) => (has(v.sketch) ? null : 'Choose a sketch with one line across a wall'),
  make(v) {
    if (this.missing!(v)) return null;
    return {
      type: 'bend', sketch: Number(v.sketch), degrees: num(v.degrees),
      ...(v.position === 'start' ? { position: 'start' } : {}),
      ...(v.otherSide ? { moves: 'right' } : {}),
      ...(v.flip ? { flip: true } : {}),
      ...(v.modelRadius ? {} : { bend_radius: num(v.bendRadius) }),
    };
  },
  read: (f) => ({
    sketch: f.sketch, degrees: str(f.degrees ?? 90), flip: !!f.flip, position: f.position ?? 'center', otherSide: f.moves === 'right',
    modelRadius: f.bend_radius === undefined, bendRadius: str(f.bend_radius ?? modelBendRadius()),
  }),
};

/**
 * Onshape's Make joint, as a bend: two walls, of one part or of two, carried on or cut back to meet in a bend, and one
 * part from then on. Walls in line with each other are joined flat.
 */
const JOIN_DEF: FeatureDef = {
  id: 'join',
  title: 'Join walls',
  icon: 'join',
  namePrefix: 'Join',
  needsBody: true,
  fields: [
    { key: 'edges', label: 'Edges to join', kind: 'edges', hint: 'One at the end of each of two walls, parallel to each other.' },
    { key: 'modelRadius', label: 'Use model bend radius', kind: 'check' },
    { ...dim('bendRadius', 'Bend radius'), when: (v) => !v.modelRadius },
  ],
  defaults: () => ({ edges: [], modelRadius: true, bendRadius: modelBendRadius() }),
  missing: (v) => (v.edges.length > 1 ? null : v.edges.length ? 'Click an edge at the end of the other wall' : 'Click an edge at the end of each wall'),
  make(v) {
    if (this.missing!(v)) return null;
    return { type: 'join', edges: edgeField(v.edges), ...(v.modelRadius ? {} : { bend_radius: num(v.bendRadius) }) };
  },
  read: (f) => ({ edges: edgeList(f.edges), modelRadius: f.bend_radius === undefined, bendRadius: str(f.bend_radius ?? modelBendRadius()) }),
};

/** Onshape's Rip: a slit through a wall along lines sketched on it, such as to open a tube so that it can be laid flat. */
const RIP_DEF: FeatureDef = {
  id: 'rip',
  title: 'Rip',
  icon: 'rip',
  namePrefix: 'Rip',
  needsBody: true,
  fields: [
    { key: 'sketch', label: 'Rip lines', kind: 'sketch', hint: 'A sketch of straight lines, drawn on a wall’s face. Each goes down the middle of the slit.' },
    { key: 'modelGap', label: 'Use model minimal gap', kind: 'check' },
    { ...dim('gap', 'Gap'), scrub: 0.05, when: (v) => !v.modelGap },
  ],
  defaults: () => ({ sketch: lastSketchId(), modelGap: true, gap: modelGap() }),
  missing: (v) => (has(v.sketch) ? null : 'Choose a sketch with lines on a wall'),
  make(v) {
    if (this.missing!(v)) return null;
    return { type: 'rip', sketch: Number(v.sketch), ...(v.modelGap ? {} : { gap: num(v.gap) }) };
  },
  read: (f) => ({ sketch: f.sketch, modelGap: f.gap === undefined, gap: str(f.gap ?? modelGap()) }),
};

/** Onshape's Extend surface: edges of a surface's boundary moved along it, by a distance or until they meet something. */
const EXTEND_DEF: FeatureDef = {
  id: 'extend',
  title: 'Extend surface',
  icon: 'extend-surface',
  namePrefix: 'Extend',
  needsBody: true,
  fields: [
    { key: 'edges', label: 'Edges to extend', kind: 'edges', hint: 'Edges round the outside of a surface, or round a hole in it.' },
    { key: 'end', label: 'Extend', kind: 'select', options: [{ value: 'distance', label: 'By a distance' }, { value: 'up_to_face', label: 'Up to face' }, { value: 'up_to_part', label: 'Up to part' }] },
    { ...dim('distance', 'Distance'), when: (v) => v.end === 'distance', hint: 'Along the surface. A negative one pulls the edges back in.' },
    { key: 'endFace', label: 'Up to face', kind: 'face', takesPlanes: true, when: (v) => v.end === 'up_to_face' },
    { key: 'endPart', label: 'Up to part', kind: 'part', when: (v) => v.end === 'up_to_part', hint: 'A solid, or another surface.' },
  ],
  defaults: () => ({ edges: [], end: 'distance', distance: '10', endFace: null, endPart: null }),
  missing: (v) => (!v.edges.length ? 'Click edges round a surface' : v.end === 'up_to_face' && !has(v.endFace) ? 'Click the face to go up to' : v.end === 'up_to_part' && !v.endPart ? 'Click the part to go up to' : null),
  make(v) {
    if (this.missing!(v)) return null;
    const to = v.end === 'up_to_face' ? { up_to_face: v.endFace } : v.end === 'up_to_part' ? { up_to_part: v.endPart } : { distance: num(v.distance) };
    return { type: 'extend', edges: edgeField(v.edges), ...to };
  },
  read: (f) => ({
    edges: edgeList(f.edges), end: has(f.up_to_face) ? 'up_to_face' : has(f.up_to_part) ? 'up_to_part' : 'distance',
    distance: str(f.distance ?? 10), endFace: f.up_to_face ?? null, endPart: f.up_to_part ?? null,
  }),
};

/** Onshape's Mutual trim: two crossing surfaces cut by each other, and one side of each joined into one surface. */
const SIDES = [{ value: 'outside', label: 'Outside' }, { value: 'inside', label: 'Inside' }];
const MUTUAL_TRIM_DEF: FeatureDef = {
  id: 'mutual-trim',
  title: 'Mutual trim',
  icon: 'mutual-trim',
  namePrefix: 'Mutual trim',
  needsBody: true,
  fields: [
    { key: 'first', label: 'First surface', kind: 'part' },
    { key: 'keep', label: 'Keep of it', kind: 'segment', options: SIDES },
    { key: 'tool', label: 'Second surface', kind: 'part', hint: 'Outside is in front of the other surface, the way its faces face.' },
    { key: 'keepTool', label: 'Keep of it', kind: 'segment', options: SIDES },
  ],
  defaults: () => ({ first: null, keep: 'outside', tool: null, keepTool: 'outside' }),
  // With no first surface, as a file can leave it out, it's the only other one there is.
  missing: (v) => (!v.first && !v.was ? 'Click the first surface' : !v.tool ? 'Click the second surface' : null),
  make(v) {
    if (this.missing!(v)) return null;
    return { type: 'mutual_trim', tool: v.tool, keep: v.keep, keep_tool: v.keepTool, ...(v.first ? { bodies: [v.first] } : {}) };
  },
  read: (f) => ({ first: f.bodies?.[0] ?? null, keep: f.keep ?? 'outside', tool: f.tool ?? null, keepTool: f.keep_tool ?? 'outside' }),
};

/**
 * Onshape's Thin: a wall along the sketch's outlines, and its open curves, in place of the regions, `thickness` thick,
 * into each region, out of it, or half each way. A surface has no wall to make.
 */
const THIN: FieldDef = {
  key: 'thinOn',
  label: 'Thin',
  kind: 'group',
  checkable: true,
  when: (v) => !surface(v),
  fields: [
    dim('thinThickness', 'Thickness'),
    { key: 'thinSide', label: 'Side', kind: 'segment', options: [{ value: 'inside', label: 'Inside' }, { value: 'outside', label: 'Outside' }, { value: 'both', label: 'Both' }], hint: 'Inside goes into each region, or to the left of an open curve as it was drawn.' },
  ],
};
const THIN_DEFAULTS = { thinOn: false, thinThickness: '2', thinSide: 'inside' };
const thinOn = (v: Values) => !!v.thinOn && !surface(v);
const thinJson = (v: Values) => (thinOn(v) ? { thin: { thickness: num(v.thinThickness), side: v.thinSide ?? 'inside' } } : {});
const readThin = (f: any): Values => (f.thin ? { thinOn: true, thinThickness: str(f.thin.thickness), thinSide: f.thin.side ?? 'inside' } : { ...THIN_DEFAULTS });
/** With Thin on, a whole sketch will do with no regions picked, as one of open curves has none to pick. */
const THIN_SKETCH: FieldDef = { key: 'sketch', label: 'Sketch', kind: 'sketch', when: (v) => thinOn(v) && !picks(v).length, hint: 'With no regions picked, the wall follows every curve of this sketch, open ones too.' };
const thinSketchChosen = (v: Values) => thinOn(v) && !picks(v).length && has(v.sketch);

/** The metric sizes the kernel's hole tables have. */
export const HOLE_SIZES = ['M1.6', 'M2', 'M2.5', 'M3', 'M4', 'M5', 'M6', 'M8', 'M10', 'M12', 'M14', 'M16', 'M20', 'M24', 'M30', 'M36'];
/** Its inch sizes, each with the threads per inch of its coarse thread and its fine one, where there's one. */
const INCH_SIZES: [string, string | null, string | null][] = [
  ['#0', null, '80'], ['#1', '64', '72'], ['#2', '56', '64'], ['#3', '48', '56'], ['#4', '40', '48'], ['#5', '40', '44'], ['#6', '32', '40'], ['#8', '32', '36'],
  ['#10', '24', '32'], ['#12', '24', '28'], ['1/4', '20', '28'], ['5/16', '18', '24'], ['3/8', '16', '24'], ['7/16', '14', '20'], ['1/2', '13', '20'],
  ['9/16', '12', '18'], ['5/8', '11', '18'], ['3/4', '10', '16'], ['7/8', '9', '14'], ['1', '8', '12'], ['1 1/8', '7', '12'], ['1 1/4', '7', '12'],
  ['1 3/8', '6', '12'], ['1 1/2', '6', '12'], ['1 3/4', '5', null], ['2', '4.5', null],
];
/** Its pipe threads: American taper, and Whitworth parallel for a gasket (G) or for sealing on the thread (Rp). */
const PIPE_SIZES = [
  ...['1/8', '1/4', '3/8', '1/2', '3/4', '1', '1 1/4', '1 1/2', '2', '2 1/2', '3', '3 1/2', '4'].map((x) => `${x} NPT`),
  ...['1/8', '1/4', '3/8', '1/2', '5/8', '3/4', '7/8', '1', '1 1/4', '1 1/2', '1 3/4', '2'].map((x) => `G ${x}`),
  ...['1/8', '1/4', '3/8', '1/2', '3/4', '1', '1 1/4', '1 1/2', '2'].map((x) => `Rp ${x}`),
];
const custom = (v: Values) => v.standard === 'custom';
const sized = (v: Values) => !custom(v);
const inchRow = (v: Values) => INCH_SIZES.find(([name]) => name === v.inchSize);
/** An inch size with only one thread has that one, whatever was chosen for another. */
const bothThreads = (v: Values) => !!inchRow(v)?.[1] && !!inchRow(v)?.[2];
const inchThread = (v: Values) => (bothThreads(v) ? v.inchThread : inchRow(v)?.[1] ? 'UNC' : 'UNF');
/** A pipe thread is only for a tapped hole. */
const tappedHole = (v: Values) => v.standard === 'pipe' || (sized(v) && !!v.tapped);

/** Whether the kernel takes a metric size as an expression, `{"metric": "screw_d"}`: its guide to holes says so if it does. */
const [sizeByExpression, setSizeByExpression] = createSignal(false);
let askedSize = false;
function askSize() {
  if (askedSize) return;
  askedSize = true;
  serial(() => engine.call('format_guide')).then((r) => setSizeByExpression(/"metric"\s*:/.test(/^## Holes$[^]*?(?=^## |$(?![^]))/m.exec(r.text)?.[0] ?? '')), () => { askedSize = false; });
}
const byExpression = (v: Values) => v.standard === 'metric' && v.sizeBy === 'expression';

/** The size as the kernel names it: an inch one with its thread if it's tapped, and a metric one maybe as an expression. */
function sizeJson(v: Values): string | { metric: number | string } {
  if (v.standard === 'pipe') return v.pipeSize;
  if (byExpression(v)) return { metric: num(v.sizeExpr) };
  if (v.standard !== 'inch') return v.size;
  const thread = inchThread(v);
  return v.tapped ? `${v.inchSize}-${inchRow(v)?.[thread === 'UNF' ? 2 : 1]} ${thread}` : v.inchSize;
}

/** A size in any of the ways the kernel reads one, such as "1/4-28", "1-1/4 UNC" or "1/4-18 NPT". */
function readSize(text: string | { metric: unknown }): Values {
  if (typeof text !== 'string') return { standard: 'metric', sizeBy: 'expression', sizeExpr: str(text.metric) };
  const t = text.trim().toUpperCase();
  const npt = /^(\d+(?:[ -]\d+\/\d+|\/\d+)?)(?:\s*-\s*[\d. /]+)?\s*NPT$/.exec(t);
  if (npt) return { standard: 'pipe', pipeSize: `${npt[1].replace('-', ' ')} NPT` };
  const pipe = /^(G|RP)\s*(\d.*)$/.exec(t);
  if (pipe) return { standard: 'pipe', pipeSize: `${pipe[1] === 'G' ? 'G' : 'Rp'} ${pipe[2].replace('-', ' ')}` };
  const inch = /^(#?\d+(?:[ -]\d+\/\d+|\/\d+)?)(?:\s*-\s*([\d.]+))?.*?(UNC|UNF)?$/.exec(t);
  if (!inch) return { standard: 'metric', size: t };
  const inchSize = inch[1].replace('-', ' ');
  return { standard: 'inch', inchSize, inchThread: inch[3] ?? (inch[2] && INCH_SIZES.find(([name]) => name === inchSize)?.[2] === inch[2] ? 'UNF' : 'UNC') };
}

/**
 * A point of a sketch, as a hole takes one: a point entity's id, or a curve's end or centre such as "9.center". Or a
 * place on a plane, which a file or an AI can give by its coordinates.
 */
interface HolePoint { sketch?: number; point?: string; plane?: unknown; at?: unknown[]; /** The middle of something round, which the hole follows. */ axis_of?: unknown }
const holeOn = (p: HolePoint) => JSON.stringify(p.plane ?? p.sketch);
/** Every point entity of a sketch, construction ones too, as a hole with no points listed takes them. */
function sketchPointsOf(sketch: number | null, drawnOnly = false): HolePoint[] {
  const f = sketch === null ? null : doc.features.find((x) => x.id === sketch);
  return (f?.sketch?.entities ?? []).filter((e: any) => e.type === 'point' && !(drawnOnly && e.construction)).map((e: any) => ({ sketch: sketch!, point: String(e.id) }));
}

/** The points drawn as points in a sketch that's picked for a hole: not the middle of a rectangle drawn from its centre. */
export const pointsForHoles = (sketch: number) => sketchPointsOf(sketch, true);

const HOLE_AT = /^Hole (\d+) at \(/i;
/** The kernel counts points it was given from 0, and calls those of a whole sketch by their ids. */
function holeAt(n: string, f?: any, at?: HolePoint[]): string {
  const row = f?.type !== 'hole' ? -1 : Array.isArray(f.points) ? Number(n) : (at ?? sketchPointsOf(f.sketch ?? null)).findIndex((p) => p.point === n);
  return row >= 0 ? `The hole at point ${row + 1}, (` : 'The hole at (';
}
/** What the kernel noted of a feature, in the same words. */
export const noteWords = (note: string, f?: any): string => {
  const t = tidyNote(note).replace(HOLE_AT, (_, n) => holeAt(n, f));
  return t.charAt(0).toUpperCase() + t.slice(1);
};

/** What a kernel's error about a feature says to a person, with the dialog's names for things: its points and its buttons. */
export function failureWords(error: string, f?: any, at?: HolePoint[]): string {
  const flip = `Flip direction, beside ${f?.type === 'hole' ? 'Termination' : 'End type'}, goes the other way.`;
  if (f?.type === 'rib' && /runs on past the parts without meeting them/.test(error)) return 'The rib doesn’t meet the part. Flip direction, or draw its line so that the part closes it in.';
  // The round just touches the plane of the face it replaces, and the last digits of the numbers decide whether the kernel sees that.
  if (f?.type === 'full_round' && /outlines on one plane nearly touch/.test(error)) return 'The app can’t tell whether this round just touches the end of the part or just misses it. That’s a fault of the app, not of your model. A Fillet on the two edges, with half the distance between the sides as its radius, gives the same shape.';
  return tidyError(error)
    .replace(/^It’s too much for the part’s shape (.*?), where an edge would shrink away or turn round/, (whole, at) => (f?.type === 'shell' ? `The wall is too thick for the part’s shape ${at}. Try a thinner one` : whole))
    .replace(/^The new surfaces no longer meet at the corner (near \([^)]*\))/, (whole, at) => (f?.type === 'shell' ? `The wall is too thick for the corner ${at}. Try a thinner one` : whole))
    // What the kernel can't build of a shell, however it words it: only a thinner wall or another opening helps.
    .replace(/^(?:Walls cross|A face only partly gives way|Part of the result went missing) (near \([^)]*\)).*$/s, (whole, at) => (f?.type === 'shell' ? `The walls can’t be worked out ${at}. Try a thinner wall, or open another face too` : whole))
    .replace(/: "opposite" goes the other way\.?/, `. ${flip}`)
    .replace(HOLE_AT, (_, n) => holeAt(n, f, at));
}

const HOLE_DEFAULTS = {
  style: 'simple', on: 'sketch', sketch: null as number | null, at: [] as HolePoint[], face: null as string | null, places: [] as HolePlace[],
  standard: 'metric', sizeBy: 'table', sizeExpr: '6', size: 'M6', inchSize: '1/4', inchThread: 'UNC', pipeSize: '1/4 NPT', fit: 'normal', tapped: false, pitch: '', threadDepth: '',
  diameter: '6', cboreDiameter: '11', cboreDepth: '6', csinkDiameter: '13', csinkAngle: '90', spotDepth: '', cdrillDiameter: '11', cdrillDepth: '5', cdrillAngle: '118',
  ownDiameter: '', ownCboreDiameter: '', ownCboreDepth: '', ownCsinkDiameter: '', ownCsinkAngle: '',
  end: 'blind', endFace: null, endPart: null, endVertex: null, depth: '10', flat: false, tipAngle: '118', opposite: false, fromSketch: false, bodies: [] as string[],
};
/** A place on a round face: how far along its axis, and how many degrees round it, as the kernel counts them. */
export interface HolePlace { along: string; around: string }
const onFace = (v: Values) => v.on === 'face';
/** A dimension typed for a custom hole, or for a sized one left empty to come from the size's table. */
const holeDim = (field: FieldDef, own: string, style?: string[]): FieldDef[] => {
  const fits = (v: Values) => !style || style.includes(v.style);
  return [{ ...field, when: (v) => custom(v) && fits(v) }, { ...field, key: own, blank: 'Standard', when: (v) => sized(v) && fits(v) }];
};
/**
 * Onshape's Hole: a hole at each point of a sketch, or at places on a round face, cut from the parts it reaches. A size
 * fills in the clearance, tap drill, counterbore and countersink from the kernel's tables; Custom takes the sizes typed.
 */
const HOLE_DEF: FeatureDef = {
  id: 'hole',
  title: 'Hole',
  icon: 'hole',
  namePrefix: 'Hole',
  needsBody: true,
  startPick: 'at',
  fields: [
    { key: 'style', label: 'Style', kind: 'select', options: [{ value: 'simple', label: 'Simple' }, { value: 'counterbore', label: 'Counterbore' }, { value: 'countersink', label: 'Countersink' }, { value: 'spot_face', label: 'Spot face' }, { value: 'counterdrill', label: 'Counterdrill' }] },
    { key: 'on', label: 'Holes at', kind: 'segment', options: [{ value: 'sketch', label: 'Points' }, { value: 'face', label: 'Round side' }] },
    { key: 'places', label: 'Places on a round face', kind: 'places', when: onFace, hint: 'Along its axis and round it. Each hole goes in square to the face.' },
    { key: 'at', label: 'Points', kind: 'points', sketchOnly: true, when: (v) => !onFace(v), hint: 'A place on a flat face: X and Y are from the model’s origin, and take variables. A boss’s round face or its rim: the hole goes in at its centre, and goes along when that moves. Or points of one sketch, circle centres, line ends, or the sketch in the list for all its points.' },
    { key: 'standard', label: 'Standard', kind: 'segment', options: [{ value: 'metric', label: 'Metric' }, { value: 'inch', label: 'Inch' }, { value: 'pipe', label: 'Pipe' }, { value: 'custom', label: 'Custom' }] },
    { key: 'sizeBy', label: 'Size by', kind: 'segment', when: (v) => v.standard === 'metric' && (sizeByExpression() || byExpression(v)), options: [{ value: 'table', label: 'Table' }, { value: 'expression', label: 'Expression' }] },
    { ...dim('sizeExpr', 'Metric size'), when: byExpression, hint: 'The number after the M, such as a variable that’s 6 for M6. It has to come to a size in the table.' },
    { key: 'size', label: 'Size', kind: 'select', when: (v) => v.standard === 'metric' && !byExpression(v), options: HOLE_SIZES.map((x) => ({ value: x, label: x })) },
    { key: 'inchSize', label: 'Size', kind: 'select', when: (v) => v.standard === 'inch', options: INCH_SIZES.map(([x]) => ({ value: x, label: x.startsWith('#') ? x : `${x} in` })) },
    { key: 'pipeSize', label: 'Size', kind: 'select', when: (v) => v.standard === 'pipe', options: PIPE_SIZES.map((x) => ({ value: x, label: x })) },
    { key: 'tapped', label: 'Tapped', kind: 'check', when: (v) => v.standard === 'metric' || v.standard === 'inch', hint: 'Drilled at the tap drill. The thread is noted, not modelled.' },
    { key: 'inchThread', label: 'Thread', kind: 'segment', when: (v) => v.standard === 'inch' && !!v.tapped && bothThreads(v), options: [{ value: 'UNC', label: 'UNC, coarse' }, { value: 'UNF', label: 'UNF, fine' }] },
    { ...dim('pitch', 'Pitch'), scrub: 0.05, blank: 'Coarse', when: (v) => v.standard === 'metric' && !!v.tapped },
    { ...dim('threadDepth', 'Thread depth'), blank: 'As deep as the hole', when: tappedHole },
    { key: 'fit', label: 'Fit', kind: 'segment', when: (v) => sized(v) && !tappedHole(v), options: [{ value: 'close', label: 'Close' }, { value: 'normal', label: 'Normal' }, { value: 'loose', label: 'Loose' }] },
    ...holeDim(dim('diameter', 'Hole diameter'), 'ownDiameter'),
    ...holeDim(dim('cboreDiameter', 'Counterbore diameter'), 'ownCboreDiameter', ['counterbore']),
    ...holeDim(dim('cboreDepth', 'Counterbore depth'), 'ownCboreDepth', ['counterbore']),
    ...holeDim(dim('csinkDiameter', 'Countersink diameter'), 'ownCsinkDiameter', ['countersink']),
    ...holeDim(angle('csinkAngle', 'Countersink angle'), 'ownCsinkAngle', ['countersink']),
    ...holeDim(dim('cboreDiameter', 'Spot face diameter'), 'ownCboreDiameter', ['spot_face']),
    { ...dim('spotDepth', 'Spot face depth'), blank: 'Until it’s flat', when: (v) => v.style === 'spot_face' },
    { ...dim('cdrillDiameter', 'Counterdrill diameter'), when: (v) => v.style === 'counterdrill' },
    { ...dim('cdrillDepth', 'Counterdrill depth'), when: (v) => v.style === 'counterdrill' },
    { ...angle('cdrillAngle', 'Counterdrill angle'), when: (v) => v.style === 'counterdrill' },
    {
      key: 'end',
      label: 'Termination',
      kind: 'select',
      options: END_TYPES,
      flip: { key: 'opposite', label: 'Flip direction' },
    },
    { key: 'endFace', label: 'Up to face', kind: 'face', takesPlanes: true, when: (v) => v.end === 'up_to_face' },
    { key: 'endPart', label: 'Up to part', kind: 'part', when: (v) => v.end === 'up_to_part' },
    { key: 'endVertex', label: 'Up to vertex', kind: 'vertex', when: (v) => v.end === 'up_to_vertex' },
    { ...dim('depth', 'Depth'), when: (v) => v.end === 'blind' },
    { ...angle('tipAngle', 'Drill point'), when: (v) => v.end === 'blind' && !v.flat },
    { key: 'flat', label: 'Flat bottom', kind: 'check', when: (v) => v.end === 'blind' },
    { key: 'fromSketch', label: 'Start from sketch plane', kind: 'check', when: (v) => !onFace(v) },
    { key: 'bodies', label: 'Parts to cut', kind: 'parts', hint: 'None picked means every part it reaches.' },
  ],
  defaults: () => {
    askSize();
    return { ...HOLE_DEFAULTS };
  },
  missing: (v) => {
    const stop = endJson(v) === null ? `Click ${v.end === 'up_to_vertex' ? 'near the end of an edge' : v.end === 'up_to_part' ? 'a part' : 'a face or a plane'} to stop at` : null;
    if (onFace(v)) return !v.face ? 'Click a round face where the holes go' : v.places.length ? stop : 'Add a place on the face';
    const at = (v.at ?? []) as HolePoint[];
    if (!at.length) return 'Click where a hole goes: a flat or round face, or points of a sketch';
    if (new Set(at.map(holeOn)).size === 1) return stop;
    return at.some((p) => p.plane !== undefined) ? 'These points aren’t all on one face or in one sketch. Remove the others, or add a hole for each.' : 'A hole takes the points of one sketch. Remove the others, or add a hole for each sketch.';
  },
  make(v) {
    if (this.missing!(v)) return null;
    const at = (onFace(v) ? [] : v.at) as HolePoint[];
    const sketch = at[0]?.sketch;
    const out: any = { type: 'hole', style: v.style };
    // Every point of the sketch is the sketch by itself, so points drawn later get holes too, and none renumber.
    const all = sketchPointsOf(sketch ?? null).map((p) => p.point);
    const names = at.map((p) => p.point);
    if (onFace(v)) Object.assign(out, { face: v.face, points: (v.places as HolePlace[]).map((p) => [num(p.along), num(p.around)]) });
    else if (sketch === undefined) Object.assign(out, { plane: at[0].plane, points: at.map((p) => (p.axis_of === undefined ? p.at?.map((c) => num(String(c))) : p.axis_of && typeof (p.axis_of as any).sketch === 'number' ? p.axis_of : { axis_of: p.axis_of })) });
    else out.sketch = sketch;
    if (sketch !== undefined && !(names.length === all.length && all.every((n) => names.includes(n)))) out.points = names;
    // One left empty is the kernel's to say, from the size's table or from the face.
    const say = (list: [string, string][]) => { for (const [key, from] of list) if (str(v[from]).trim() !== '') out[key] = num(v[from]); };
    const own = (key: string) => (custom(v) ? key : `own${key[0].toUpperCase()}${key.slice(1)}`);
    if (sized(v)) {
      out.size = sizeJson(v);
      out.fit = v.fit;
      if (tappedHole(v)) {
        const thread: any = {};
        if (v.standard === 'metric' && str(v.pitch).trim() !== '') thread.pitch = num(v.pitch);
        if (str(v.threadDepth).trim() !== '') thread.depth = num(v.threadDepth);
        out.tapped = Object.keys(thread).length ? thread : true;
      }
    }
    say([['diameter', own('diameter')]]);
    if (v.style === 'counterbore') say([['cbore_diameter', own('cboreDiameter')], ['cbore_depth', own('cboreDepth')]]);
    if (v.style === 'countersink') say([['csink_diameter', own('csinkDiameter')], ['csink_angle', own('csinkAngle')]]);
    if (v.style === 'spot_face') say([['cbore_diameter', own('cboreDiameter')], ['cbore_depth', 'spotDepth']]);
    if (v.style === 'counterdrill') say([['cbore_diameter', 'cdrillDiameter'], ['cbore_depth', 'cdrillDepth'], ['csink_angle', 'cdrillAngle']]);
    out.end = endJson(v);
    if (v.end === 'blind') {
      out.depth = num(v.depth);
      if (v.flat) out.tip_angle = 180;
      else if (num(v.tipAngle) !== 118) out.tip_angle = num(v.tipAngle);
    }
    if (v.opposite) out.opposite = true;
    if (v.fromSketch && !onFace(v)) out.from_sketch = true;
    if (v.bodies?.length) out.bodies = [...v.bodies];
    return out;
  },
  read(f) {
    askSize();
    const at: HolePoint[] = f.plane !== undefined && f.plane !== null && Array.isArray(f.points) ? f.points.map((p: any) => (Array.isArray(p) ? { plane: f.plane, at: p } : { plane: f.plane, axis_of: p?.axis_of ?? p }))
      : f.face ? [] : Array.isArray(f.points) ? f.points.map((p: unknown) => ({ sketch: f.sketch, point: String(p) })) : sketchPointsOf(f.sketch ?? null);
    const v: Values = { ...HOLE_DEFAULTS, sketch: f.sketch ?? null, at, style: f.style ?? 'simple', opposite: !!f.opposite, fromSketch: !!f.from_sketch, bodies: f.bodies ?? [] };
    Object.assign(v, { end: typeof f.end === 'string' ? f.end : f.end?.type ?? 'blind', endFace: f.end?.face ?? null, endPart: f.end?.part ?? null, endVertex: f.end?.vertex ?? null });
    if (f.face) Object.assign(v, { on: 'face', face: f.face, places: (f.points ?? []).map((p: unknown[]): HolePlace => ({ along: str(p[0]), around: str(p[1]) })) });
    if (f.size) Object.assign(v, readSize(f.size), { tapped: !!f.tapped, pitch: str(f.tapped?.pitch), threadDepth: str(f.tapped?.depth) });
    else v.standard = 'custom';
    v.fit = f.fit ?? 'normal';
    const dims = f.size ? [['ownDiameter', 'diameter'], ['ownCboreDiameter', 'cbore_diameter'], ['ownCboreDepth', 'cbore_depth'], ['ownCsinkDiameter', 'csink_diameter'], ['ownCsinkAngle', 'csink_angle']]
      : [['diameter', 'diameter'], ['cboreDiameter', 'cbore_diameter'], ['cboreDepth', 'cbore_depth'], ['csinkDiameter', 'csink_diameter'], ['csinkAngle', 'csink_angle']];
    const top = f.style === 'counterdrill' ? [['cdrillDiameter', 'cbore_diameter'], ['cdrillDepth', 'cbore_depth'], ['cdrillAngle', 'csink_angle']] : f.style === 'spot_face' ? [['spotDepth', 'cbore_depth']] : [];
    for (const [k, key] of [...dims, ...top, ['depth', 'depth']]) if (has(f[key])) v[k] = str(f[key]);
    v.flat = Number(f.tip_angle) === 180;
    if (has(f.tip_angle) && !v.flat) v.tipAngle = str(f.tip_angle);
    return v;
  },
};

/**
 * Onshape's Rib: a wall along each of a sketch's open curves, running until it meets the parts and joined to them,
 * across the sketch's plane (a gusset) or along its normal.
 */
const RIB_DEF: FeatureDef = {
  id: 'rib',
  title: 'Rib',
  icon: 'rib',
  namePrefix: 'Rib',
  needsBody: true,
  fields: [
    { key: 'sketch', label: 'Sketch', kind: 'sketch', hint: 'Open curves, such as a line across the corner of a bracket.' },
    { ...dim('thickness', 'Thickness'), flip: { key: 'flip', label: 'Flip direction' } },
    {
      key: 'direction',
      label: 'Rib extrusion direction',
      kind: 'segment',
      options: [{ value: 'parallel', label: 'Parallel to sketch' }, { value: 'normal', label: 'Normal to sketch' }],
      hint: 'Parallel fills between each line and the part. Normal runs out of the sketch plane, as a rib down to a floor.',
    },
    { key: 'extend', label: 'Extend profiles to part', kind: 'check' },
    { key: 'bodies', label: 'Parts', kind: 'parts', hint: 'None picked means every part it meets.' },
  ],
  defaults: () => ({ sketch: lastSketchId(), thickness: '2', flip: false, direction: 'parallel', extend: true, bodies: [] }),
  missing: (v) => (has(v.sketch) ? null : 'Choose a sketch'),
  make(v) {
    if (this.missing!(v)) return null;
    return {
      type: 'rib', sketch: Number(v.sketch), thickness: num(v.thickness), direction: v.direction,
      ...(v.flip ? { flip: true } : {}), ...(v.extend ? {} : { extend: false }), ...(v.bodies?.length ? { bodies: [...v.bodies] } : {}),
    };
  },
  read: (f) => ({ sketch: f.sketch, thickness: str(f.thickness), flip: !!f.flip, direction: f.direction ?? 'parallel', extend: f.extend !== false, bodies: f.bodies ?? [] }),
};

/** Onshape's Split: parts cut into pieces, each a part of its own, by a plane, along a face's whole surface, or by a part. */
const SPLIT_DEF: FeatureDef = {
  id: 'split',
  startPick: 'plane',
  title: 'Split',
  icon: 'split',
  namePrefix: 'Split',
  needsBody: true,
  fields: [
    { key: 'bodies', label: 'Parts to split', kind: 'parts', hint: 'None picked means every part it reaches.' },
    { key: 'by', label: 'Split with', kind: 'select', options: [{ value: 'plane', label: 'A plane' }, { value: 'face', label: 'A face' }, { value: 'part', label: 'A part' }] },
    planeField('plane', 'Plane', { when: (v) => v.by === 'plane', aside: true }),
    { key: 'face', label: 'Face', kind: 'face', when: (v) => v.by === 'face', hint: 'Cuts along the whole surface the face is on, carried on past its edges.' },
    { key: 'tool', label: 'Part', kind: 'part', when: (v) => v.by === 'part', hint: 'A solid, or a surface that goes right through.' },
    { key: 'keepTool', label: 'Keep tool', kind: 'check', when: (v) => v.by === 'part' },
  ],
  defaults: () => ({ bodies: [], by: 'plane', plane: null, face: null, tool: null, keepTool: true }),
  missing: (v) => (v.by === 'plane' && !has(v.plane) ? 'Click a plane or a flat face' : v.by === 'face' && !has(v.face) ? 'Click a face to split along' : v.by === 'part' && !has(v.tool) ? 'Click the part to split with' : null),
  make(v) {
    if (this.missing!(v)) return null;
    const out: any = { type: 'split' };
    if (v.by === 'plane') out.plane = v.plane;
    else if (v.by === 'face') out.face = v.face;
    else Object.assign(out, { tool: v.tool, ...(v.keepTool ? {} : { keep_tool: false }) });
    if (v.bodies?.length) out.bodies = [...v.bodies];
    return out;
  },
  read: (f) => ({
    bodies: f.bodies ?? [], by: f.tool ? 'part' : f.face ? 'face' : 'plane', plane: has(f.plane) ? f.plane : 'right', face: f.face ?? null,
    tool: f.tool ?? null, keepTool: f.keep_tool !== false,
  }),
};

// ----- A fillet's own choices -----

const byWidth = (v: Values) => v.measure === 'width';
/** Two radii, another section or smooth corners, which go with neither a width, a piece of the edges nor a changing radius. */
const shaped = (v: Values) => !!(v.uneven || v.smooth || v.section !== 'round');
const plainFillet = (v: Values) => !v.variable && !v.partial && !byWidth(v);
const EVEN = { uneven: false, radius1: '3', radius2: '6', flip: false, flipped: [], section: 'round', rho: '0.5', magnitude: '0.5', smooth: false };
const evenRead = (f: any) => ({
  uneven: f.radius2 !== undefined, radius1: str(f.radius ?? 3), radius2: str(f.radius2 ?? 6), flip: !!f.flip, flipped: edgeList(f.flipped),
  section: f.rho !== undefined ? 'conic' : f.curvature !== undefined ? 'curved' : 'round', rho: str(f.rho ?? 0.5), magnitude: str(f.curvature ?? 0.5), smooth: !!f.smooth_corners,
});
const percent = (key: string, label: string): FieldDef => ({ key, label, kind: 'expr', unit: '%', scrub: 1 });
/** The kernel's share from 0 to 1 is shown in percent, as an expression too. */
const inPercent = (share: unknown) => (typeof share === 'number' ? String(Number((share * 100).toPrecision(12))) : /^\((.*)\) \/ 100$/.exec(String(share))?.[1] ?? `(${share}) * 100`);
const asShare = (text: string) => { const n = num(text); return typeof n === 'number' ? Number((n / 100).toPrecision(12)) : /^\((.*)\) \* 100$/.exec(n)?.[1] ?? `(${n}) / 100`; };
const WHOLE = { partial: false, partBy: 'gap', gapStart: '5', gapEnd: '5', partFrom: '20', partTo: '80', partKept: null };
/** Which piece of its edges it's on. Ends given in another way than the dialog has are kept until one of its ways is chosen. */
function partOf(v: Values) {
  const start = v.partKept?.start ? { start: v.partKept.start } : {};
  if (v.partBy === 'gap') return { from: { from_start: num(v.gapStart) }, to: { from_end: num(v.gapEnd) }, ...start };
  return v.partBy === 'share' ? { from: asShare(v.partFrom), to: asShare(v.partTo), ...start } : v.partKept;
}
function partRead(part: any) {
  if (!part) return WHOLE;
  const kept = { ...WHOLE, partial: true, partKept: part }, plain = (x: unknown) => typeof x === 'number' || typeof x === 'string';
  if (has(part.from?.from_start) && has(part.to?.from_end)) return { ...kept, gapStart: str(part.from.from_start), gapEnd: str(part.to.from_end) };
  return plain(part.from) && plain(part.to) ? { ...kept, partBy: 'share', partFrom: inPercent(part.from), partTo: inPercent(part.to) } : { ...kept, partBy: '' };
}

export const DEFS: FeatureDef[] = ([
  solidDef('box', 'Box', [dim('dx', 'Width'), dim('dy', 'Depth'), dim('dz', 'Height')], { dx: '40', dy: '30', dz: '20' }),
  solidDef('cylinder', 'Cylinder', [dim('radius', 'Radius'), dim('height', 'Height')], { radius: '15', height: '30' }),
  solidDef('cone', 'Cone', [dim('r0', 'Base radius'), dim('r1', 'Top radius'), dim('height', 'Height')], { r0: '15', r1: '5', height: '30' }),
  solidDef('sphere', 'Sphere', [dim('radius', 'Radius')], { radius: '15' }),
  solidDef('torus', 'Torus', [dim('major', 'Ring radius'), dim('minor', 'Tube radius')], { major: '20', minor: '5' }),
  PLANE_DEF,
  {
    id: 'extrude',
    title: 'Extrude',
    icon: 'extrude',
    namePrefix: 'Extrude',
    fields: [
      CREATION,
      MODE,
      { key: 'regions', label: 'Faces and sketch regions to extrude', kind: 'regions', takesFaces: true },
      {
        key: 'end',
        label: 'End type',
        kind: 'select',
        options: END_TYPES.map((o) => ({ ...o, disabled: o.value === 'blind' ? undefined : surface })),
        flip: { key: 'flip', label: 'Flip direction', disabled: (v) => (blind(v) && !!v.symmetric) || goesBoth(v) },
      },
      { key: 'both', label: 'Both directions', kind: 'check', when: mayGoBoth },
      { key: 'endFace', label: 'Up to face', kind: 'face', takesPlanes: true, when: (v) => endType(v) === 'up_to_face' },
      { key: 'endPart', label: 'Up to part', kind: 'part', when: (v) => endType(v) === 'up_to_part' },
      { key: 'endVertex', label: 'Up to vertex', kind: 'vertex', when: (v) => endType(v) === 'up_to_vertex' },
      { ...dim('length', 'Depth'), when: blind },
      { key: 'symmetric', label: 'Symmetric', kind: 'check', when: blind },
      { key: 'offsetOn', label: 'Starting offset', kind: 'group', checkable: true, when: (v) => !goesBoth(v), fields: [{ ...dim('offset', 'Offset'), scrub: 0.5 }] },
      { key: 'secondOn', label: 'Second end position', kind: 'group', checkable: true, when: blind, disabled: (v) => !!v.symmetric, fields: [dim('second', 'Depth')] },
      THIN,
      THIN_SKETCH,
    ],
    defaults: () => ({ sketch: null, regions: [], faces: [], length: '20', mode: 'add', body: 'solid', ...EXTRUDE_OPTIONS, ...THIN_DEFAULTS }),
    missing(v) {
      if (thinOn(v) && pickedFaces(v).length) return 'A thin extrude takes sketch regions or a sketch, not faces';
      if (!regionsChosen(v) && !thinSketchChosen(v)) return thinOn(v) ? 'Click regions in the view, or choose a sketch' : 'Click faces or regions in the view';
      if (endJson(v) === null) return `Click ${endType(v) === 'up_to_vertex' ? 'near the end of an edge' : 'a face'} to stop at`;
      return null;
    },
    make(v) {
      if (this.missing!(v)) return null;
      const out: any = { type: 'extrude', ...regionsJson(v), ...(pickedFaces(v).length ? { faces: pickedFaces(v) } : {}), mode: modeOf(v) };
      const offset = v.offsetOn ? num(v.offset) : 0;
      if (goesBoth(v)) Object.assign(out, { start: BEHIND, length: num(v.length), end: 'through_all' });
      else if (!blind(v)) Object.assign(out, { start: offset, length: num(v.length), end: endJson(v), opposite: !!v.flip });
      // A feature from a file or an AI can be flipped the kernel's way, which names its end faces the other way round.
      else if (v.keepOpposite && v.flip && !v.symmetric && !v.secondOn) Object.assign(out, { start: offset, length: num(v.length), opposite: true });
      else Object.assign(out, extent(v));
      Object.assign(out, thinJson(v));
      const dialog = { length: str(num(v.length)), flip: !!v.flip, symmetric: !!v.symmetric, offsetOn: !!v.offsetOn, offset: str(num(v.offset)), secondOn: !!v.secondOn, second: str(num(v.second)) };
      out.app = { ...v.otherApp, dialog };
      return out;
    },
    read(f) {
      return { ...readRegions(f), ...readMode(f), otherApp: readOther(f, 'dialog'), ...readExtent(f), ...readThin(f) };
    },
  },
  {
    id: 'revolve',
    title: 'Revolve',
    icon: 'revolve',
    namePrefix: 'Revolve',
    fields: [
      CREATION,
      MODE,
      { key: 'regions', label: 'Sketch regions to revolve', kind: 'regions' },
      { key: 'axis', label: 'Revolve axis', kind: 'axis', hint: 'A line, an edge, something round for its middle, or an axis of the sketch.' },
      angle('degrees', 'Angle'),
      THIN,
      THIN_SKETCH,
    ],
    // The last sketch, all of it, as before regions could be picked: the usual revolve is of a sketch just drawn.
    defaults: () => {
      const sketch = lastSketchId();
      return { sketch, regions: sketch === null ? [] : wholeSketch(sketchRegions().get(sketch)).map((id) => ({ sketch, id })), faces: [], axis: '', degrees: '360', mode: 'add', body: 'solid', ...THIN_DEFAULTS };
    },
    missing: (v) => (!regionsChosen(v) && !thinSketchChosen(v) ? 'Click regions in the view' : axisJson(Number(v.sketch), v.axis, v.customAxis) === null ? 'Click a line to turn around' : null),
    make(v) {
      if (this.missing!(v)) return null;
      const axis = axisJson(Number(v.sketch), v.axis, v.customAxis);
      return { type: 'revolve', ...regionsJson(v), degrees: num(v.degrees), mode: modeOf(v), ...(axis ? { axis } : {}), ...thinJson(v), ...(v.otherApp && Object.keys(v.otherApp).length ? { app: v.otherApp } : {}) };
    },
    read: (f) => ({ ...readRegions(f), degrees: str(f.degrees ?? 360), ...readMode(f), ...readAxis(f), ...readThin(f), otherApp: readOther(f, 'axis') }),
  },
  {
    id: 'sweep',
    title: 'Sweep',
    icon: 'sweep',
    namePrefix: 'Sweep',
    fields: [
      CREATION,
      MODE,
      { key: 'regions', label: 'Sketch regions to sweep', kind: 'regions' },
      { key: 'pathPick', label: 'Sweep path', kind: 'path', when: (v) => v.pathBy !== 'steps', hint: 'A sketch’s curves, or a part’s edges, end to end: lines, arcs, splines and corners. It starts in the profile’s plane.' },
      { key: 'path', label: 'Path', kind: 'steps', when: (v) => v.pathBy === 'steps', hint: 'The path starts at the sketch, heading straight out of it, and each step carries on from the last.' },
      ...TURNING,
      THIN,
    ],
    // The profile is a closed outline, and the path is usually the open sketch drawn for it.
    defaults: () => ({ ...allOf(lastSketchId(true) ?? lastSketchId()), pathBy: 'curves', pathPick: [], path: [newStep('line'), newStep('bend')], ...TURN_DEFAULTS, mode: 'add', body: 'solid', ...THIN_DEFAULTS }),
    missing: (v) => (!regionsChosen(v) ? 'Click regions in the view' : v.pathBy === 'steps' ? (!v.path?.length ? 'Add a step to the path' : null) : !v.pathPick?.length ? 'Click the path: a sketch’s curves or a part’s edges' : turnMissing(v)),
    make(v) {
      if (this.missing!(v)) return null;
      return { type: 'sweep', ...regionsJson(v), path: v.pathBy === 'steps' ? (v.path as PathStep[]).map(stepJson) : pathJson(v.pathPick), ...turnJson(v), mode: modeOf(v), ...thinJson(v) };
    },
    read: (f) => ({ ...readRegions(f), ...readPath(f.path), ...readTurn(f), ...readMode(f), ...readThin(f) }),
  },
  {
    id: 'helix',
    title: 'Helix',
    icon: 'helix',
    namePrefix: 'Helix',
    fields: [
      CREATION,
      MODE,
      { key: 'regions', label: 'Sketch regions to sweep', kind: 'regions', hint: 'They go round the axis, like a spring or a thread.' },
      { key: 'axis', label: 'Axis', kind: 'segment', options: DIRECTION_OPTIONS },
      { key: 'axisLine', label: 'Axis line', kind: 'line', when: (v) => v.axis === 'line', hint: 'An edge, a sketch line or something round. The helix follows it.' },
      dim('pitch', 'Pitch'),
      { key: 'turns', label: 'Turns', kind: 'expr', scrub: 0.25 },
      { key: 'left', label: 'Left-handed', kind: 'check' },
      { key: 'moved', label: 'Axis position', kind: 'group', when: (v) => v.axis !== 'line', fields: [dim('px', 'X'), dim('py', 'Y'), dim('pz', 'Z')] },
    ],
    defaults: () => ({ ...allOf(lastSketchId()), axis: 'z', axisLine: null, pitch: '10', turns: '4', left: false, px: '0', py: '0', pz: '0', mode: 'add', body: 'solid' }),
    missing: (v) => (!regionsChosen(v) ? 'Click regions in the view' : v.axis === 'line' && !has(v.axisLine) ? 'Click a line for the axis' : null),
    make(v) {
      if (this.missing!(v)) return null;
      const at = point(v, ['px', 'py', 'pz']);
      // A line gives where the axis is too, so there's no point with one.
      const around = v.axis === 'line' ? { axis: v.axisLine } : { axis: AXES[v.axis as AxisName], ...(isOrigin(at) ? {} : { point: at }) };
      return { type: 'helix', ...regionsJson(v), pitch: num(v.pitch), turns: num(v.turns), ...around, left_handed: !!v.left, mode: modeOf(v) };
    },
    read: (f) => ({
      sketch: f.sketch, ...(isVector(f.axis) || !has(f.axis) ? { axis: axisName(f.axis), axisLine: null } : { axis: 'line', axisLine: f.axis }),
      pitch: str(f.pitch), turns: str(f.turns), left: !!f.left_handed,
      px: str(f.point?.[0] ?? 0), py: str(f.point?.[1] ?? 0), pz: str(f.point?.[2] ?? 0), ...readMode(f),
    }),
  },
  {
    id: 'gear',
    title: 'Gear',
    icon: 'relation-gear',
    namePrefix: 'Gear',
    fields: [
      MODE,
      { key: 'internal', label: 'Gear type', kind: 'segment', options: [{ value: 'outside', label: 'Outside' }, { value: 'ring', label: 'Ring' }] },
      planeField('plane', 'Plane', { hint: 'The teeth start on it.' }),
      { key: 'opposite', label: 'Opposite direction', kind: 'check' },
      { ...dim('module', 'Module'), scrub: 0.1, hint: 'The pitch diameter is this times the teeth. Gears that mesh have the same.' },
      { key: 'teeth', label: 'Teeth', kind: 'expr', scrub: 1 },
      dim('width', 'Width'),
      { key: 'ringBy', label: 'Outside', kind: 'segment', options: [{ value: 'rim', label: 'Rim' }, { value: 'outer', label: 'Diameter' }], when: ring },
      { ...dim('rim', 'Rim'), when: (v) => ring(v) && v.ringBy === 'rim', hint: 'How thick the ring is outside its teeth.' },
      { ...dim('outer', 'Outer diameter'), when: (v) => ring(v) && v.ringBy === 'outer' },
      { key: 'boreOn', label: 'Bore', kind: 'group', checkable: true, when: (v) => !ring(v), fields: [dim('bore', 'Diameter')] },
      { ...dim('backlash', 'Backlash'), scrub: 0.01, hint: 'How much thinner each tooth is along the pitch circle. A pair’s play is both gears’ together.' },
      { ...angle('phase', 'Phase'), hint: 'Turns the teeth. At 0 the middle of a tooth is on the plane’s X axis, or of a gap in a ring.' },
      { key: 'centerOn', label: 'Center', kind: 'group', checkable: true, fields: [dim('cx', 'X'), dim('cy', 'Y')] },
      { key: 'helixOn', label: 'Helical', kind: 'group', checkable: true, fields: [angle('helix', 'Helix angle'), { key: 'hand', label: 'Hand', kind: 'segment', options: [{ value: 'right', label: 'Right' }, { value: 'left', label: 'Left' }], hint: 'Two outside gears that mesh have opposite hands, a ring and its planet the same.' }] },
      {
        key: 'shapeOn', label: 'Tooth shape', kind: 'group', checkable: true,
        fields: [
          angle('pressure', 'Pressure angle'),
          { key: 'shift', label: 'Profile shift', kind: 'expr', scrub: 0.05, hint: 'In modules. Moves the teeth out, which strengthens a gear with few of them.' },
          { key: 'addendum', label: 'Addendum', kind: 'expr', scrub: 0.05, hint: 'How far a tooth goes out from the pitch circle, in modules. Empty takes 1, or for a ring what clears its planet.' },
          { key: 'dedendum', label: 'Dedendum', kind: 'expr', scrub: 0.05, hint: 'How far the gap goes in, in modules. Empty takes 1.25.' },
          { ...dim('root', 'Root fillet'), hint: 'Empty takes the usual size.' },
        ],
      },
    ],
    defaults: () => ({
      mode: 'new_body', body: 'solid', internal: 'outside', plane: 'top', opposite: false, module: '1', teeth: '24', width: '8', ringBy: 'rim', rim: '3', outer: '60', boreOn: false, bore: '5', backlash: '0', phase: '0',
      centerOn: false, cx: '0', cy: '0', helixOn: false, helix: '15', hand: 'right', shapeOn: false, pressure: '20', shift: '0', addendum: '', dedendum: '', root: '',
    }),
    missing: (v) => (!has(v.plane) ? 'Click a plane or a flat face' : null),
    make(v) {
      if (this.missing!(v)) return null;
      const out: any = { type: 'gear', plane: v.plane, module: num(v.module), teeth: num(v.teeth), width: num(v.width), mode: modeOf(v) };
      // What's the kernel's own is left out.
      const given = (key: string, text: unknown, own: number | null) => { const t = str(text).trim(); if (t && num(t) !== own) out[key] = num(t); };
      if (ring(v)) { out.internal = true; if (v.ringBy === 'rim') out.rim = num(v.rim); else out.outer_diameter = num(v.outer); }
      else if (v.boreOn) out.bore = num(v.bore);
      if (v.opposite) out.opposite = true;
      given('backlash', v.backlash, 0);
      given('phase', v.phase, 0);
      if (v.centerOn) out.center = [num(v.cx), num(v.cy)];
      if (v.helixOn) { given('helix_angle', v.helix, 0); if (v.hand === 'left') out.hand = 'left'; }
      if (v.shapeOn) {
        given('pressure_angle', v.pressure, 20);
        given('profile_shift', v.shift, 0);
        given('addendum', v.addendum, null);
        given('dedendum', v.dedendum, null);
        given('root_fillet', v.root, null);
      }
      return out;
    },
    read: (f) => ({
      ...readMode(f), internal: f.internal ? 'ring' : 'outside', plane: f.plane ?? 'top', opposite: !!f.opposite, module: str(f.module), teeth: str(f.teeth), width: str(f.width),
      ringBy: has(f.outer_diameter) ? 'outer' : 'rim', rim: str(f.rim ?? 3), outer: str(f.outer_diameter ?? 60), boreOn: has(f.bore), bore: str(f.bore ?? 5), backlash: str(f.backlash ?? 0), phase: str(f.phase ?? 0),
      centerOn: has(f.center), cx: str(f.center?.[0] ?? 0), cy: str(f.center?.[1] ?? 0), helixOn: has(f.helix_angle), helix: str(f.helix_angle ?? 15), hand: f.hand ?? 'right',
      shapeOn: ['pressure_angle', 'profile_shift', 'addendum', 'dedendum', 'root_fillet'].some((k) => has(f[k])),
      pressure: str(f.pressure_angle ?? 20), shift: str(f.profile_shift ?? 0), addendum: str(f.addendum), dedendum: str(f.dedendum), root: str(f.root_fillet),
    }),
  },
  {
    id: 'fillet',
    title: 'Fillet',
    icon: 'fillet',
    namePrefix: 'Fillet',
    needsBody: true,
    fields: [
      { key: 'edges', label: 'Edges to fillet', kind: 'edges' },
      { key: 'measure', label: 'Measured by', kind: 'segment', options: [{ value: 'radius', label: 'Radius' }, { value: 'width', label: 'Width' }], when: (v) => !v.variable && !v.partial && !shaped(v) },
      { ...dim('radius', 'Radius'), when: (v) => !v.variable && !byWidth(v) && !v.uneven },
      { ...dim('radius1', 'Radius 1'), when: (v) => !v.variable && !byWidth(v) && v.uneven, flip: { key: 'flip', label: 'Swap the two sides' } },
      { ...dim('radius2', 'Radius 2'), when: (v) => !v.variable && !byWidth(v) && v.uneven },
      { ...dim('width', 'Width'), when: (v) => !v.variable && byWidth(v), hint: 'Straight across, from one rim of the fillet to the other. It stays the same where the angle between the faces changes.' },
      { key: 'flipped', label: 'The other way round', kind: 'edges', waits: true, when: (v) => !v.variable && !byWidth(v) && v.uneven, hint: 'Edges of this fillet that have the two radii swapped. Edges that run on smoothly go along.' },
      { ...TANGENT, when: (v) => !v.variable && !v.partial && !shaped(v) },
      {
        key: 'overflow', label: 'Where it’s tight', kind: 'segment', options: [{ value: '', label: 'Automatic' }, { value: 'keep', label: 'Keep edges' }, { value: 'move', label: 'Keep round' }], when: (v) => plainFillet(v) && !shaped(v),
        hint: 'What gives way where the fillet reaches past a neighbouring edge. Keep edges leaves that edge where it is and bends the fillet. Keep round lets the edge move.',
      },
      { key: 'uneven', label: 'Asymmetric', kind: 'check', when: plainFillet, hint: 'Reaches further along one of the two faces than along the other.' },
      {
        key: 'section', label: 'Section', kind: 'segment', options: [{ value: 'round', label: 'Round' }, { value: 'conic', label: 'Conic' }, { value: 'curved', label: 'Curvature' }], when: plainFillet,
        hint: 'Conic is flatter or sharper than a round. Curvature runs into the faces beside it as curved as they are, so reflections pass over without a kink.',
      },
      { key: 'magnitude', label: 'Magnitude', kind: 'expr', scrub: 0.01, when: (v) => plainFillet(v) && v.section === 'curved', hint: 'From 0, the flattest, to 0.999, the sharpest.' },
      { key: 'rho', label: 'Rho', kind: 'expr', scrub: 0.01, when: (v) => plainFillet(v) && v.section === 'conic', hint: 'From 0.05, nearly flat, to 0.95, nearly sharp. On a square edge 0.414 is the plain round.' },
      { key: 'smooth', label: 'Smooth corners', kind: 'check', when: plainFillet, hint: 'Fills a corner where every edge is rounded with one smooth surface in place of a ball. The fillets stop a little earlier to make room for it. If it can’t be made, try it without.' },
      {
        key: 'partial', label: 'Partial fillet', kind: 'group', checkable: true, when: (v) => !v.variable && !byWidth(v) && !shaped(v),
        fields: [
          { key: 'partBy', label: 'Given by', kind: 'segment', options: [{ value: 'gap', label: 'Distance' }, { value: 'share', label: 'Percent' }], hint: 'It stops square at both ends. Edges that run on smoothly count as one.' },
          { ...dim('gapStart', 'Gap at start'), when: (v) => v.partBy === 'gap' },
          { ...dim('gapEnd', 'Gap at end'), when: (v) => v.partBy === 'gap' },
          { ...percent('partFrom', 'From'), when: (v) => v.partBy === 'share' },
          { ...percent('partTo', 'To'), when: (v) => v.partBy === 'share' },
        ],
      },
      {
        key: 'variable', label: 'Variable radius', kind: 'group', checkable: true, when: (v) => !v.partial && !byWidth(v) && !shaped(v),
        fields: [
          dim('r0', 'At start'),
          { key: 'midOn', label: 'Halfway', kind: 'check', hint: 'Round a closed chain, such as a whole rim, the end is back at the start: give them the same radius and set one halfway.' },
          { ...dim('rMid', 'Halfway'), when: (v) => !!v.midOn },
          dim('r1', 'At end'),
        ],
      },
    ],
    defaults: () => ({ edges: [], measure: 'radius', radius: '3', width: '4', ...EVEN, ...WHOLE, overflow: '', variable: false, r0: '2', midOn: false, rMid: '4', r1: '5', propagate: true }),
    missing: (v) => (v.edges.length ? null : 'Click edges in the view'),
    make(v) {
      if (!v.edges.length) return null;
      if (plainFillet(v) && shaped(v)) {
        const sides = v.uneven ? { radius: num(v.radius1), radius2: num(v.radius2), ...(v.flip ? { flip: true } : {}), ...(v.flipped?.length ? { flipped: edgeField(v.flipped) } : {}) } : { radius: num(v.radius) };
        return { type: 'fillet', edges: edgeField(v.edges), ...sides, ...(v.section === 'conic' ? { rho: num(v.rho) } : v.section === 'curved' ? { curvature: num(v.magnitude) } : {}), ...(v.smooth ? { smooth_corners: true } : {}), propagate: true };
      }
      if (!v.variable) {
        const size = byWidth(v) ? { width: num(v.width) } : { radius: num(v.radius), ...(plainFillet(v) && v.overflow ? { overflow: v.overflow } : {}) };
        return { type: 'fillet', edges: edgeField(v.edges), ...size, ...(v.partial && !byWidth(v) ? { part: partOf(v), propagate: true } : propagation(v)) };
      }
      const mid = v.midOn ? [{ at: 0.5, radius: num(v.rMid) }] : [];
      return { type: 'fillet_radii', sets: [{ edges: edgeField(v.edges), along: [{ at: 0, radius: num(v.r0) }, ...mid, { at: 1, radius: num(v.r1) }] }] };
    },
    read(f) {
      if (f.type !== 'fillet_radii') return { edges: edgeList(f.edges), measure: f.width === undefined ? 'radius' : 'width', radius: str(f.radius ?? 3), width: str(f.width ?? 4), ...evenRead(f), ...partRead(f.part), overflow: f.overflow ?? '', variable: false, r0: '2', midOn: false, rMid: '4', r1: '5', propagate: f.propagate !== false };
      const set = f.sets[0];
      const along = set.along ?? [{ radius: set.radius }, { radius: set.radius }];
      const mid = along.length > 2 ? along[Math.floor(along.length / 2)] : null;
      return { edges: edgeList(set.edges), measure: 'radius', radius: str(along[0].radius), width: '4', ...EVEN, ...WHOLE, overflow: '', variable: !!set.along, r0: str(along[0].radius), midOn: !!mid, rMid: str(mid?.radius ?? 4), r1: str(along[along.length - 1].radius), propagate: true };
    },
  },
  {
    id: 'full-round',
    title: 'Full round',
    icon: 'full-round',
    namePrefix: 'Full round',
    needsBody: true,
    fields: [
      { key: 'side1', label: 'Side 1', kind: 'faces', hint: 'One face is enough: faces that run on smoothly go along.' },
      { key: 'middle', label: 'Middle', kind: 'faces', hint: 'The face that gives way to the round, such as the top of a rib or the bottom of a slot. The radius follows from how far the sides are apart.' },
      { key: 'side2', label: 'Side 2', kind: 'faces' },
    ],
    defaults: () => ({ side1: [], middle: [], side2: [] }),
    missing: (v) => (!v.side1.length ? 'Click the face on one side' : !v.middle.length ? 'Click the Middle box, then the face to round over' : !v.side2.length ? 'Click the Side 2 box, then the face on the other side' : null),
    make(v) { return this.missing!(v) ? null : { type: 'full_round', side1: v.side1, middle: v.middle, side2: v.side2 }; },
    read: (f) => ({ side1: f.side1 ?? [], middle: f.middle ?? [], side2: f.side2 ?? [] }),
  },
  {
    id: 'chamfer',
    title: 'Chamfer',
    icon: 'chamfer',
    namePrefix: 'Chamfer',
    needsBody: true,
    fields: [
      { key: 'edges', label: 'Edges to chamfer', kind: 'edges' },
      { key: 'sizes', label: 'Chamfer type', kind: 'segment', options: [{ value: 'one', label: 'Equal' }, { value: 'two', label: 'Two distances' }] },
      { ...dim('distance', 'Distance'), when: (v) => v.sizes !== 'two' },
      { ...dim('distance1', 'Distance 1'), when: (v) => v.sizes === 'two', flip: { key: 'flip', label: 'Swap the two sides' } },
      { ...dim('distance2', 'Distance 2'), when: (v) => v.sizes === 'two' },
      { key: 'flipped', label: 'The other way round', kind: 'edges', waits: true, when: (v) => v.sizes === 'two', hint: 'Edges of this chamfer that have the two distances swapped. Edges that run on smoothly go along.' },
      TANGENT,
      {
        key: 'overflow', label: 'Where it’s tight', kind: 'segment', options: [{ value: '', label: 'Automatic' }, { value: 'keep', label: 'Keep edges' }, { value: 'move', label: 'Keep angle' }], when: (v) => v.sizes !== 'two',
        hint: 'What gives way where a wall is lower than the chamfer. Automatic keeps the angle there and lets the face past the wall grow. Keep angle does the same with any other edge in the way. Keep edges leaves the wall’s far edge where it is and makes the chamfer flatter.',
      },
      { key: 'runOn', label: 'Run on past edges', kind: 'check', when: (v) => v.sizes === 'two', hint: 'Where a face is narrower than its distance, the chamfer keeps its angle and the face past that one grows to meet it.' },
    ],
    defaults: () => ({ edges: [], sizes: 'one', distance: '2', distance1: '2', distance2: '4', flip: false, flipped: [], overflow: '', runOn: false, propagate: true }),
    missing: (v) => (v.edges.length ? null : 'Click edges in the view'),
    make(v) {
      if (!v.edges.length) return null;
      const sizes = v.sizes !== 'two' ? { distance: num(v.distance), ...(v.overflow ? { overflow: v.overflow } : {}) }
        : { distance: num(v.distance1), distance2: num(v.distance2), ...(v.flip ? { flip: true } : {}), ...(v.flipped?.length ? { flipped: edgeField(v.flipped) } : {}), ...(v.runOn ? { overflow: 'move' } : {}) };
      return { type: 'chamfer', edges: edgeField(v.edges), ...sizes, ...propagation(v) };
    },
    read: (f) => ({
      edges: edgeList(f.edges), sizes: f.distance2 === undefined ? 'one' : 'two', distance: str(f.distance), distance1: str(f.distance), distance2: str(f.distance2 ?? f.distance),
      flip: !!f.flip, flipped: edgeList(f.flipped), overflow: f.distance2 === undefined ? (f.overflow ?? '') : '', runOn: f.distance2 !== undefined && f.overflow === 'move', propagate: f.propagate !== false,
    }),
  },
  {
    id: 'shell',
    title: 'Shell',
    icon: 'shell',
    namePrefix: 'Shell',
    needsBody: true,
    fields: [
      { key: 'open', label: 'Faces to open', kind: 'faces', when: (v) => !v.hollow },
      dim('thickness', 'Wall'),
      { key: 'hollow', label: 'Hollow', kind: 'check', hint: 'Closed all round, with no opening.' },
    ],
    defaults: () => ({ open: [], thickness: '2', hollow: false }),
    missing: (v) => (v.hollow || v.open.length ? null : 'Click the faces to open'),
    make: (v) => (v.hollow || v.open.length ? { type: 'shell', open: v.hollow ? [] : v.open, thickness: num(v.thickness) } : null),
    read: (f) => ({ open: f.open ?? [], thickness: str(f.thickness), hollow: !f.open?.length }),
  },
  {
    id: 'loft',
    title: 'Loft',
    icon: 'loft',
    namePrefix: 'Loft',
    fields: [
      CREATION,
      MODE,
      { key: 'sections', label: 'Profiles', kind: 'sections', hint: 'In the order the loft passes through them: regions in the view, or sketches in the list. A surface or a thin wall can go between open curves.' },
      { key: 'closed', label: 'Closed loft', kind: 'check', hint: 'Goes on from the last profile back round to the first, as a ring, with no ends. Three profiles or more.' },
      { key: 'startPoint', label: 'Start at a point', kind: 'check', when: (v) => !v.closed },
      { key: 'from', label: 'Start point', kind: 'point', when: (v) => !v.closed && v.startPoint, hint: 'Before the first profile, as a cone starts at its tip: a sketch point, a part’s corner or the origin.' },
      { key: 'endPoint', label: 'End at a point', kind: 'check', when: (v) => !v.closed },
      { key: 'to', label: 'End point', kind: 'point', when: (v) => !v.closed && v.endPoint, hint: 'After the last profile.' },
      { key: 'guides', label: 'Guides', kind: 'sketches', hint: 'Sketches of curves, each running through every profile and any point, or all the way round a closed loft. The sides follow them.' },
      { key: 'align', label: 'Set where profiles start', kind: 'check', when: (v) => !v.guides?.length, hint: 'Corners are matched by themselves. To turn the loft, pick the point on each profile that should meet the others’.' },
      ...loftStarts.map((key, i): FieldDef => ({ key, label: `Profile ${i + 1} from`, kind: 'point', when: (v) => v.align && !v.guides?.length && v.sections.length > i, hint: 'A point on its outer outline, such as a corner. Nothing picked leaves it to match by itself.' })),
      { key: 'start', label: 'Start', kind: 'segment', options: loftEnds('startPoint'), when: (v) => !v.closed },
      { key: 'startPull', label: 'Start pull', kind: 'expr', scrub: 0.1, when: (v) => !v.closed && v.start !== 'free', hint: 'How hard the end pulls: at 1, as fast as going straight from end to end.' },
      { key: 'end', label: 'End', kind: 'segment', options: loftEnds('endPoint'), when: (v) => !v.closed },
      { key: 'endPull', label: 'End pull', kind: 'expr', scrub: 0.1, when: (v) => !v.closed && v.end !== 'free' },
      THIN,
    ],
    defaults: () => ({ sections: [], mode: 'add', body: 'solid', closed: false, startPoint: false, from: null, endPoint: false, to: null, guides: [], align: false, ...Object.fromEntries(loftStarts.map((k) => [k, null])), start: 'free', startPull: '1', end: 'free', endPull: '1', ...THIN_DEFAULTS }),
    missing(v) {
      const ends = v.closed ? 0 : (v.startPoint ? 1 : 0) + (v.endPoint ? 1 : 0);
      if (!v.closed && v.startPoint && !has(v.from)) return 'Click the point to start at';
      if (!v.closed && v.endPoint && !has(v.to)) return 'Click the point to end at';
      if (v.closed && v.sections.length < 3) return 'A closed loft goes through three profiles or more';
      if (!v.sections.length || v.sections.length + ends < 2) return ends ? 'Click a profile' : 'Click two profiles or more';
      if (!v.closed && v.start === 'normal' && v.startPoint) return 'A point has no plane to be square to: round over it, or leave it free';
      if (!v.closed && v.end === 'normal' && v.endPoint) return 'A point has no plane to be square to: round over it, or leave it free';
      if (!v.closed && v.start === 'round' && !v.startPoint) return 'Round goes over a point: start at a point, or pick another start';
      if (!v.closed && v.end === 'round' && !v.endPoint) return 'Round goes over a point: end at a point, or pick another end';
      return null;
    },
    make(v) {
      if (this.missing!(v)) return null;
      const out: any = { type: 'loft', sections: (v.sections as Section[]).map((s, i) => sectionJson(s, !v.align || v.guides?.length ? null : i < LOFT_STARTS ? v[loftStarts[i]] : s.start)), mode: modeOf(v), ...thinJson(v) };
      if (v.guides?.length) out.guides = v.guides;
      if (v.closed) return { ...out, closed: true };
      if (v.startPoint) out.from = v.from;
      if (v.endPoint) out.to = v.to;
      // A pull of 1 is the kernel's own, so it's left out.
      const end = (kind: string, pull: string) => { const n = num(pull); return n === 1 ? kind : { [kind]: n }; };
      if (v.start !== 'free') out.start = end(v.start, v.startPull);
      if (v.end !== 'free') out.end = end(v.end, v.endPull);
      return out;
    },
    read(f) {
      const end = (e: any): [string, string] => (!e || e === 'free' ? ['free', '1'] : typeof e === 'string' ? [e, '1'] : [Object.keys(e)[0], str(Object.values(e)[0])]);
      const [start, startPull] = end(f.start), [stop, endPull] = end(f.end);
      return {
        sections: (f.sections ?? []).map(readSection), ...readMode(f), ...readThin(f),
        closed: !!f.closed, startPoint: f.from !== undefined, from: f.from ?? null, endPoint: f.to !== undefined, to: f.to ?? null,
        guides: f.guides ?? [], align: (f.sections ?? []).some((s: any) => s?.start !== undefined), ...Object.fromEntries(loftStarts.map((k, i) => [k, f.sections?.[i]?.start ?? null])), start, startPull, end: stop, endPull,
      };
    },
  },
  {
    id: 'draft',
    title: 'Draft',
    icon: 'draft',
    namePrefix: 'Draft',
    needsBody: true,
    fields: [
      planeField('neutral', 'Neutral plane', { hint: 'The faces stay put where they cross it, and its normal is the pull.' }),
      { key: 'faces', label: 'Faces to draft', kind: 'faces' },
      { key: 'degrees', label: 'Angle', kind: 'expr', unit: '°', scrub: 0.5, hint: 'A positive angle narrows the part along the pull, a negative one widens it.' },
    ],
    defaults: () => ({ faces: [], degrees: '3', neutral: 'top' }),
    missing: (v) => (!has(v.neutral) ? 'Click the neutral plane' : v.faces.length ? null : 'Click faces in the view'),
    make(v) {
      if (this.missing!(v)) return null;
      return { type: 'draft', faces: v.faces, degrees: num(v.degrees), neutral: v.neutral };
    },
    // Before it took a plane, a draft had a point on the neutral plane and a pull, which is that plane's normal.
    read: (f) => ({ faces: f.faces ?? [], degrees: str(f.degrees), neutral: has(f.neutral) && !isVector(f.neutral) ? f.neutral : planeFromNumbers(f.pull ?? [0, 0, 1], f.neutral, true) }),
  },
  {
    id: 'offset',
    title: 'Offset',
    icon: 'offset',
    namePrefix: 'Offset',
    fields: [{ key: 'distance', label: 'Distance', kind: 'expr', unit: 'mm', scrub: 0.1, hint: 'Every face moves out, or in if negative.' }],
    defaults: () => ({ distance: '1' }),
    make: (v) => ({ type: 'offset', distance: num(v.distance) }),
    read: (f) => ({ distance: str(f.distance) }),
  },
  {
    id: 'thicken',
    title: 'Thicken',
    icon: 'thicken',
    namePrefix: 'Thicken',
    needsBody: true,
    fields: [MODE, { key: 'faces', label: 'Faces to thicken', kind: 'faces' }, dim('thickness', 'Thickness')],
    defaults: () => ({ faces: [], thickness: '2', mode: 'add' }),
    missing: (v) => (v.faces.length ? null : 'Click faces in the view'),
    make: (v) => (v.faces.length ? { type: 'thicken', faces: v.faces, thickness: num(v.thickness), mode: v.mode } : null),
    read: (f) => ({ faces: f.faces ?? [], thickness: str(f.thickness), mode: f.mode ?? 'add' }),
  },
  {
    id: 'delete-face',
    title: 'Delete face',
    icon: 'delete-face',
    namePrefix: 'Delete face',
    needsBody: true,
    fields: [{ key: 'faces', label: 'Faces to delete', kind: 'faces', hint: 'The faces around them grow to close the gap.' }],
    defaults: () => ({ faces: [] }),
    missing: (v) => (v.faces.length ? null : 'Click faces in the view'),
    make: (v) => (v.faces.length ? { type: 'delete_face', faces: v.faces } : null),
    read: (f) => ({ faces: f.faces ?? [] }),
  },
  {
    id: 'mirror',
    title: 'Mirror',
    icon: 'mirror',
    namePrefix: 'Mirror',
    fields: [...copyOf('Mirror', 'mirror'), planeField('plane', 'Mirror plane', { aside: true })],
    defaults: () => ({ ...COPY_DEFAULTS, plane: null }),
    missing: (v) => copyMissing('mirror')(v) ?? (has(v.plane) ? null : 'Click a plane to mirror across. For a flat face, click the Mirror plane box first.'),
    make(v) {
      if (this.missing!(v)) return null;
      return { type: 'mirror', ...copyJson(v), plane: v.plane };
    },
    // Which way a mirror plane faces makes no difference to the mirror.
    read: (f) => ({ ...readCopy(f), plane: readPlane(f, false) }),
  },
  {
    id: 'pattern-linear',
    title: 'Linear pattern',
    icon: 'pattern-linear',
    namePrefix: 'Pattern',
    fields: [
      ...copyOf('Pattern', 'pattern'),
      { key: 'direction', label: 'Direction', kind: 'segment', options: DIRECTION_OPTIONS },
      { key: 'directionLine', label: 'Direction line', kind: 'line', when: (v) => v.direction === 'line', hint: 'An edge, a sketch line or the axis of something round. The copies follow it.' },
      { key: 'count', label: 'Count', kind: 'expr', scrub: 1 },
      dim('spacing', 'Spacing'),
    ],
    defaults: () => ({ ...COPY_DEFAULTS, direction: 'x', directionLine: null, count: '3', spacing: '40' }),
    missing: (v) => patternMissing(v) ?? (v.direction === 'line' && !has(v.directionLine) ? 'Click a line for the direction' : null),
    make(v) {
      if (this.missing!(v)) return null;
      return { type: 'pattern', ...copyJson(v), direction: lineOr(v, 'direction', 'directionLine'), count: num(v.count), spacing: num(v.spacing) };
    },
    read: (f) => ({ ...readCopy(f), ...(isVector(f.direction) ? { direction: axisName(f.direction), directionLine: null } : { direction: 'line', directionLine: f.direction }), count: str(f.count), spacing: str(f.spacing) }),
  },
  {
    id: 'pattern-circular',
    title: 'Circular pattern',
    icon: 'pattern-circular',
    namePrefix: 'Pattern',
    fields: [
      ...copyOf('Pattern', 'pattern'),
      { key: 'axis', label: 'Around', kind: 'segment', options: DIRECTION_OPTIONS },
      { key: 'axisLine', label: 'Axis', kind: 'line', when: (v) => v.axis === 'line', hint: 'Something round for its axis, an edge or a sketch line. The copies go round it.' },
      { key: 'count', label: 'Count', kind: 'expr', scrub: 1 },
      { key: 'degrees', label: 'Angle', kind: 'expr', unit: '°', scrub: 5 },
    ],
    defaults: () => ({ ...COPY_DEFAULTS, axis: 'z', axisLine: null, count: '4', degrees: '360' }),
    missing: (v) => patternMissing(v) ?? (v.axis === 'line' && !has(v.axisLine) ? 'Click something round, or a line, to go around' : null),
    make(v) {
      if (this.missing!(v)) return null;
      // A line gives the center too, so there's none with one.
      const around = v.axis === 'line' ? { axis: v.axisLine } : { axis: AXES[v.axis as AxisName], ...(v.center ? { center: v.center } : {}) };
      return { type: 'pattern', ...copyJson(v), ...around, count: num(v.count), degrees: num(v.degrees) };
    },
    read: (f) => ({ ...readCopy(f), ...(isVector(f.axis) || !has(f.axis) ? { axis: axisName(f.axis), axisLine: null } : { axis: 'line', axisLine: f.axis }), count: str(f.count), degrees: str(f.degrees ?? 360), center: f.center ?? null }),
  },
  {
    id: 'transform',
    title: 'Transform',
    icon: 'transform',
    namePrefix: 'Transform',
    needsBody: true,
    fields: [
      { key: 'bodies', label: 'Parts to transform', kind: 'parts' },
      {
        key: 'motion',
        label: 'Type',
        kind: 'select',
        options: [
          { value: 'translate', label: 'Translate by XYZ' },
          { value: 'rotate', label: 'Rotate' },
          { value: 'scale', label: 'Scale uniformly' },
          { value: 'stretch', label: 'Scale along a direction' },
          { value: 'frames', label: 'From one place to another', disabled: () => true },
        ],
      },
      { ...dim('dx', 'X'), when: (v) => v.motion === 'translate' },
      { ...dim('dy', 'Y'), when: (v) => v.motion === 'translate' },
      { ...dim('dz', 'Z'), when: (v) => v.motion === 'translate' },
      { key: 'axis', label: 'Axis', kind: 'segment', options: DIRECTION_OPTIONS, when: (v) => v.motion === 'rotate' || v.motion === 'stretch' },
      { key: 'axisLine', label: 'Axis line', kind: 'line', when: (v) => (v.motion === 'rotate' || v.motion === 'stretch') && v.axis === 'line', hint: 'An edge, a sketch line or something round.' },
      { ...angle('degrees', 'Angle'), when: (v) => v.motion === 'rotate' },
      { key: 'factor', label: 'Scale', kind: 'expr', scrub: 0.1, when: (v) => v.motion === 'scale' || v.motion === 'stretch', hint: 'How many times as big: 25.4 takes a part drawn in inches to millimetres.' },
      { key: 'center', label: 'About point', kind: 'point', when: (v) => v.motion === 'scale', hint: 'What stays put. Nothing picked means the origin.' },
      { key: 'moved', label: 'Axis position', kind: 'group', when: (v) => v.motion === 'rotate' && v.axis !== 'line', fields: [dim('px', 'X'), dim('py', 'Y'), dim('pz', 'Z')] },
      // The kernel takes a stretch's point as numbers only.
      { key: 'stays', label: 'Point that stays', kind: 'group', when: (v) => v.motion === 'stretch' && v.axis !== 'line', fields: [dim('px', 'X'), dim('py', 'Y'), dim('pz', 'Z')] },
      { key: 'copy', label: 'Copy part', kind: 'check' },
    ],
    defaults: () => ({ bodies: [], motion: 'translate', dx: '0', dy: '0', dz: '20', axis: 'z', axisLine: null, degrees: '90', factor: '2', center: null, px: '0', py: '0', pz: '0', copy: false }),
    missing: (v) => (!v.bodies.length ? 'Click parts in the view' : (v.motion === 'rotate' || v.motion === 'stretch') && v.axis === 'line' && !has(v.axisLine) ? 'Click a line for the axis' : null),
    make(v) {
      if (this.missing!(v)) return null;
      const byLine = v.axis === 'line';
      const about = has(v.center) ? { point: v.center } : {};
      let motion: any;
      if (v.motion === 'frames') motion = v.frames;
      else if (v.motion === 'rotate') motion = byLine ? { type: 'rotate', axis: v.axisLine, degrees: num(v.degrees) } : { type: 'rotate', point: point(v, ['px', 'py', 'pz']), axis: AXES[v.axis as AxisName], degrees: num(v.degrees) };
      else if (v.motion === 'scale') motion = { type: 'scale', factor: num(v.factor), ...about };
      else if (v.motion === 'stretch') motion = byLine ? { type: 'stretch', axis: v.axisLine, factor: num(v.factor) } : { type: 'stretch', axis: AXES[v.axis as AxisName], factor: num(v.factor), point: point(v, ['px', 'py', 'pz']) };
      else motion = { type: 'translate', by: point(v, ['dx', 'dy', 'dz']) };
      return { type: 'transform', bodies: v.bodies, motion, copy: !!v.copy };
    },
    read(f) {
      const m = f.motion ?? {};
      const v: Values = { bodies: f.bodies ?? [], motion: m.type ?? 'translate', copy: !!f.copy, dx: '0', dy: '0', dz: '0', axis: 'z', axisLine: null, degrees: '90', factor: '2', center: null, px: '0', py: '0', pz: '0' };
      const axis = (a: any) => (isVector(a) ? { axis: axisName(a), axisLine: null } : { axis: 'line', axisLine: a });
      if (m.type === 'translate') Object.assign(v, { dx: str(m.by[0]), dy: str(m.by[1]), dz: str(m.by[2]) });
      if (m.type === 'rotate') Object.assign(v, axis(m.axis), { degrees: str(m.degrees), px: str(m.point?.[0] ?? 0), py: str(m.point?.[1] ?? 0), pz: str(m.point?.[2] ?? 0) });
      if (m.type === 'scale') Object.assign(v, { factor: str(m.factor), center: m.point ?? null });
      if (m.type === 'stretch') Object.assign(v, axis(m.axis), { factor: str(m.factor), px: str(m.point?.[0] ?? 0), py: str(m.point?.[1] ?? 0), pz: str(m.point?.[2] ?? 0) });
      if (m.type === 'frames') v.frames = m;
      return v;
    },
  },
  {
    id: 'boolean',
    title: 'Boolean',
    icon: 'boolean',
    namePrefix: 'Boolean',
    needsBody: true,
    fields: [
      { key: 'operation', label: 'Operation', kind: 'tabs', options: [{ value: 'union', label: 'Union' }, { value: 'subtract', label: 'Subtract' }, { value: 'intersect', label: 'Intersect' }] },
      { key: 'tools', label: 'Tools', kind: 'parts' },
      { key: 'targets', label: 'Targets', kind: 'parts', when: (v) => v.operation === 'subtract' },
      { key: 'keep', label: 'Keep tools', kind: 'check' },
    ],
    defaults: () => ({ operation: 'union', tools: [], targets: [], keep: false }),
    missing(v) {
      if (v.operation !== 'subtract') return v.tools.length >= 2 ? null : 'Click two parts or more';
      return !v.tools.length ? 'Click the parts to cut with' : !v.targets.length ? 'Click the parts to cut' : null;
    },
    make(v) {
      if (this.missing!(v)) return null;
      const keep = !!v.keep;
      if (v.operation === 'subtract') return { type: 'boolean', operation: 'subtract', bodies: v.targets, tools: v.tools, keep_tools: keep };
      return { type: 'boolean', operation: v.operation, bodies: v.tools.slice(0, 1), tools: v.tools.slice(1), keep_tools: keep };
    },
    read(f) {
      const subtract = f.operation === 'subtract';
      return { operation: f.operation, tools: subtract ? f.tools ?? [] : [...(f.bodies ?? []), ...(f.tools ?? [])], targets: subtract ? f.bodies ?? [] : [], keep: !!f.keep_tools };
    },
  },
  {
    id: 'delete-bodies',
    title: 'Delete part',
    icon: 'delete-part',
    namePrefix: 'Delete part',
    needsBody: true,
    fields: [{ key: 'bodies', label: 'Parts to delete', kind: 'parts' }],
    defaults: () => ({ bodies: [] }),
    missing: (v) => (v.bodies.length ? null : 'Click parts in the view'),
    make: (v) => (v.bodies.length ? { type: 'delete_bodies', bodies: v.bodies } : null),
    read: (f) => ({ bodies: f.bodies ?? [] }),
  },
  {
    id: 'fill',
    title: 'Fill',
    icon: 'fill',
    namePrefix: 'Fill',
    fields: [{ key: 'regions', label: 'Sketch regions to fill', kind: 'regions', hint: 'Each becomes a flat surface.' }],
    defaults: () => allOf(lastSketchId()),
    missing: (v) => (regionsChosen(v) ? null : 'Click regions in the view'),
    make: (v) => (regionsChosen(v) ? { type: 'fill', ...regionsJson(v) } : null),
    read: (f) => readRegions(f),
  },
  {
    id: 'copy-faces',
    title: 'Copy faces',
    icon: 'copy-faces',
    namePrefix: 'Copy faces',
    needsBody: true,
    fields: [{ key: 'faces', label: 'Faces to copy', kind: 'faces', hint: 'They become a surface of their own. The part stays as it is.' }],
    defaults: () => ({ faces: [] }),
    missing: (v) => (v.faces.length ? null : 'Click faces in the view'),
    make: (v) => (v.faces.length ? { type: 'copy_faces', faces: v.faces } : null),
    read: (f) => ({ faces: f.faces ?? [] }),
  },
  {
    id: 'sew',
    title: 'Sew',
    icon: 'sew',
    namePrefix: 'Sew',
    needsBody: true,
    fields: [
      { key: 'bodies', label: 'Surfaces to sew', kind: 'parts', hint: 'None picked means every surface. If nothing is left open, they become a solid.' },
      { key: 'tolOn', label: 'Tolerance', kind: 'group', checkable: true, fields: [{ ...dim('tolerance', 'Gap'), scrub: 0.001 }] },
    ],
    defaults: () => ({ bodies: [], tolOn: false, tolerance: '0.01' }),
    missing: (v) => (v.bodies.length || !noSurfaces() ? null : 'There’s no surface here to sew'),
    make: (v) => (!v.bodies.length && noSurfaces() ? null : { type: 'sew', ...(v.bodies.length ? { bodies: v.bodies } : {}), ...(v.tolOn ? { tolerance: num(v.tolerance) } : {}) }),
    read: (f) => ({ bodies: f.bodies ?? [], tolOn: f.tolerance !== undefined, tolerance: str(f.tolerance ?? '0.01') }),
  },
  keeping({
    id: 'trim',
    title: 'Trim surface',
    icon: 'trim-surface',
    namePrefix: 'Trim',
    needsBody: true,
    fields: [
      { key: 'bodies', label: 'Surfaces to trim', kind: 'parts', hint: 'None picked means every surface.' },
      { key: 'by', label: 'Trim with', kind: 'select', options: [{ value: 'part', label: 'A part' }, { value: 'plane', label: 'A plane' }, { value: 'sketch', label: 'A sketch' }] },
      { key: 'tool', label: 'Part', kind: 'part', when: (v) => v.by === 'part', hint: 'A solid, or another surface.' },
      { key: 'extend', label: 'Extend the surface to cut across', kind: 'check', when: (v) => v.by === 'part' },
      planeField('plane', 'Plane', { when: (v) => v.by === 'plane', aside: true }),
      { key: 'sketch', label: 'Sketch', kind: 'sketch', when: (v) => v.by === 'sketch', hint: 'Cuts straight through along the sketch’s normal.' },
      { key: 'keep', label: 'Keep', kind: 'segment', options: [{ value: 'outside', label: 'Outside' }, { value: 'inside', label: 'Inside' }, { value: 'both', label: 'Both' }] },
    ],
    defaults: () => ({ bodies: [], by: 'plane', tool: null, extend: false, plane: null, sketch: lastSketchId(), keep: 'outside' }),
    missing: (v) => (v.by === 'part' && !v.tool ? 'Click the part to trim with' : v.by === 'sketch' && (v.sketch === null || v.sketch === undefined) ? 'Choose a sketch' : v.by === 'plane' && !has(v.plane) ? 'Click a plane or a flat face' : null),
    make(v) {
      if (this.missing!(v)) return null;
      const out: any = { type: 'trim', keep: v.keep, ...(v.bodies.length ? { bodies: v.bodies } : {}) };
      if (v.by === 'part') Object.assign(out, { tool: v.tool }, v.extend ? { extend: true } : {});
      else if (v.by === 'sketch') out.sketch = Number(v.sketch);
      else out.plane = v.plane;
      return out;
    },
    read(f) {
      const by = f.tool ? 'part' : f.sketch !== undefined ? 'sketch' : 'plane';
      // Which side is outside depends on which way the plane faces, so only a plane facing the same way will do.
      return { bodies: f.bodies ?? [], by, tool: f.tool ?? null, extend: !!f.extend, plane: by === 'plane' ? readPlane(f, true) : 'top', sketch: f.sketch ?? lastSketchId(), keep: f.keep ?? 'outside' };
    },
  }, [['tool', 'extend', 'plane', 'point', 'normal', 'sketch']]),
  keeping(EXTEND_DEF, [['distance', 'up_to_face', 'up_to_part']]),
  keeping(MUTUAL_TRIM_DEF),
  HOLE_DEF,
  RIB_DEF,
  SPLIT_DEF,
  keeping(SHEET_METAL_DEF, [['sketch', 'bodies'], SHEET_TOGETHER]),
  keeping(CONVERT_DEF, [SHEET_TOGETHER]),
  keeping(FLANGE_DEF),
  keeping(HEM_DEF),
  keeping(TAB_DEF, [['sketch', 'bodies']]),
  keeping(BEND_DEF, [['sketch', 'bodies']]),
  keeping(JOIN_DEF),
  keeping(RIP_DEF, [['sketch', 'bodies']]),
] as FeatureDef[]).map((d) => (['sweep', 'loft', 'hole'].includes(d.id) ? keepsWords(d) : d)).map((d) => (d.fields.includes(MODE) ? withScope(d) : d))
  .map((d): FeatureDef => ({ ...d, read: (f) => d.read(asList(f)), make: (v) => fromList(d.make(v)) }));

export const defById = (id: string) => DEFS.find((d) => d.id === id);

/** The dialog for a feature in the history, if it has one. */
export function defForFeature(f: any): FeatureDef | undefined {
  if (f.type === 'solid') return defById(f.shape);
  if (f.type === 'pattern') return defById(f.direction ? 'pattern-linear' : 'pattern-circular');
  if (f.type === 'delete_face') return defById('delete-face');
  if (f.type === 'full_round') return defById('full-round');
  if (f.type === 'delete_bodies') return defById('delete-bodies');
  if (f.type === 'copy_faces') return defById('copy-faces');
  if (f.type === 'sheet_metal') return defById('sheet-metal');
  if (f.type === 'mutual_trim') return defById('mutual-trim');
  if (f.type === 'extrude' && f.app?.tab) return defById('tab');
  // Only what the Fillet dialog writes: one set of edges, at one radius or going from one to another, maybe by one halfway.
  const along = f.sets?.[0]?.along;
  const ours = !along || along.length === 2 || (along.length === 3 && along[1].at === 0.5);
  if (f.type === 'fillet_radii') return f.sets?.length === 1 && ours ? defById('fillet') : undefined;
  if (f.type === 'transform' && f.motion?.type === 'frames') return undefined;
  if (f.type === 'revolve' && readAxis(f).axis === 'custom') return defById('revolve');
  return defById(f.type);
}
