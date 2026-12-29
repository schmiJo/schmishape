import { createSignal } from 'solid-js';
import { engine } from '../engine/client';
import { namedValues, numberOr, tidyError } from '../store/doc';
import { snapsOn, toast } from '../store/ui';
import type { Camera } from '../viewport/camera';
import type { V3 } from '../viewport/math';
import { bareExpression, defaultPlace, dimLabelText, dimName, dimValueText, fmt, layoutDimension, SIGNED } from './dimension';
import { holesOf, runsThrough } from './rims';
import { cornerOf, curveMeant, curveRef, edgeIn, edgesOf, seenOnce, isPartCorner, isPartEdge, isPartRef, outlineOf, partIndex, partOf, wholePts, type PartGeometry } from './parts';
import { textOutlinesOf, type SketchText } from './text';
import { joinAtCut, joinTouching } from './touching';
import { boxFrom, crossesAny, holds } from '../viewport/boxed';
import { arcPoints, ccw, circleThrough, crossings, angleOf, closestOnEntity, dist2, drawn, isProjected, pointsOf, polyline, segPoints, splinePoints, toLocal, toWorld, type Con, type Ent, type Plane, type SketchData, type V2 } from './geometry';
import { alongAxes, axesOf, chordSpots, closedBy, closedThrough, closingAt, curveOf, ellipseAt, ellipseParam, handleSpots, heldRound, isDrawn, isElliptic, joined, listOf, moveThrough, nearestOn, OFFSET_TOL, plainRound, recut, keptAs, keptAt, keptRef, knottedAs, roundSpots, settledAt, settles, shapeOf, sparesOf, splineAt, splineRound, splineThrough, withoutPoint, withPoint, withSpares, type Hold, type Shape } from './curves';
import { applyTies, conHidden, fixesOf, letGo, noLinks, tidyLinks, holdsOn, type SketchLinks, type Spots } from './links';
import { acrossOf, chainsOf, heldBy, isFree, offsetAt, offsetBuild, offsetChain, turnOf, type Built, type Chain } from './offset';
import { patternable, patternBuild, patternPreview, type PatternSetup } from './pattern';
import { PictureTool } from './pictures';
import { keysOf } from '../shortcuts';

export type Tool = 'select' | 'picture' | 'line' | 'rect' | 'rect-center' | 'circle' | 'circle-3pt' | 'arc' | 'arc-center' | 'arc-tangent' | 'slot' | 'polygon' | 'ellipse' | 'spline' | 'point' | 'trim' | 'extend' | 'sketch-fillet' | 'offset' | 'mirror' | 'sketch-linear' | 'sketch-circular' | 'dimension' | 'text' | 'use';

export interface Snap {
  p: V2;
  /** Lands on this point. */
  ref?: string;
  /** Lands on this curve. */
  edge?: string;
  /** And on this one too, where the two cross. */
  cross?: string;
  /** Lands on the middle of this line. */
  mid?: string;
  h?: boolean;
  v?: boolean;
  /** At right angles to this line. */
  perp?: string;
  /** In line with this line. */
  para?: string;
  /** Tangent to this curve. */
  tangent?: string;
  /** Lined up with this point, one above the other or side by side. */
  alignX?: string;
  alignY?: string;
  /** A right angle to mark, at this corner, and the line it's against. */
  corner?: { at: V2; along: V2 };
  /** Back on the first point of the spline being drawn, which closes it. */
  closes?: boolean;
}
/** What the sketch holds twice over. One that's half held already, as a midpoint of a point that's level with it, still does its other half. */
export const heldTwice = (a: Analysis) => a.redundant.filter((r) => !r.partial);
export interface Analysis { dof: number; free: string[]; redundant: { constraint: number; partial: boolean; with: number[] }[] }

type Draft =
  | { kind: 'line'; start: V2; snap: Snap; chain?: string; pressed: [number, number] | null }
  | { kind: 'rect'; a: V2; snap: Snap; pressed: [number, number] | null }
  | { kind: 'circle'; c: V2; snap: Snap; pressed: [number, number] | null }
  | { kind: 'rect-center'; c: V2; snap: Snap; pressed: [number, number] | null }
  | { kind: 'arc'; a: V2; snap: Snap; b?: V2; bSnap?: Snap }
  | { kind: 'arc-center'; c: V2; snap: Snap; s?: V2; sSnap?: Snap }
  | { kind: 'slot'; a: V2; snap: Snap; b?: V2; bSnap?: Snap }
  | { kind: 'polygon'; c: V2; snap: Snap }
  | { kind: 'ellipse'; c: V2; snap: Snap; m?: V2; mSnap?: Snap }
  | { kind: 'spline'; pts: V2[]; snaps: Snap[] }
  | { kind: 'circle-3pt'; pts: V2[]; snaps: Snap[] }
  | { kind: 'arc-tangent'; start: V2; ref: string; off: Ent; tangent: V2 }
  | { kind: 'dim'; first: string; second?: string; pressed: [number, number] | null }
  | { kind: 'dimdrag'; id: number; press: [number, number]; moved: boolean; editOnClick: boolean; tapped?: () => void; pulled?: () => void }
  | { kind: 'drag'; grab: string | { edge: number }; last: V2; press: [number, number]; moved: boolean; tapped: () => void; pulled: () => void; /** From the pointer to the center, for a circle held by its rim whose size is set. */ /** The sketch as it was when this was taken hold of. */ base?: string; /** And as undo has it. */ was?: string; /** Where round an ellipse it's held. */ at?: number; rim?: V2 }
  | { kind: 'box'; a: [number, number]; b: [number, number] }
  | { kind: 'offset'; chains: Chain[]; d: number };

type Dragging = Extract<Draft, { kind: 'drag' }>;
/** Where a curve is cut, by which other one, and at which of its parameters. */
interface Cut { p: V2; by: string; t: number }

/** A size what was just drawn can be given: its dimension, the point of the shape its box is beside, and which way out. */
interface Size { con: Omit<Con, 'id'>; label: string; now: number; at: V2; out: V2; text: string }
export interface Sizing { items: Size[]; hold: string; begun: number | null }

export interface Clash {
  /** The size typed fits, but says what others say already. */
  extra: boolean;
  rows: { id: number; name: string; text: string; typed: boolean }[];
  /** Does the change after all, with something else changed as well. */
  retry: (also: (d: SketchData) => void) => Promise<boolean>;
}

/** A label on screen, and for a dimension what it says and what that comes to. */
export interface LabelRect { key: string; x: number; y: number; w: number; h: number; text?: string; worked?: string }

const POINT_HIT = 9;
/** What was copied in a sketch, kept while the app is open so it can go into another sketch. */
let sketchClipboard: { ents: Ent[]; cons: Con[]; texts: SketchText[]; middle?: V2; splines?: Record<string, Spots>; copies?: SketchLinks['copies'] } | null = null;
/** Nothing else can have been copied since, as the window wasn't left. */
let copiedLast = false;
if (typeof window !== 'undefined') window.addEventListener('blur', () => { copiedLast = false; });
export const copiedHere = () => copiedLast;
/** How many picks a constraint tool takes before it knows they can't make that constraint. */
const CONSTRAINT_PICKS: Record<string, number> = { symmetric: 3, fix: 1 };
/** What each constraint tool takes, for when the picks don't fit. */
export const CONSTRAINT_NEEDS: Record<string, string> = {
  coincident: 'Coincident takes two points, or a point and a curve',
  horizontal: 'Horizontal takes a line, or two points',
  vertical: 'Vertical takes a line, or two points',
  parallel: 'Parallel takes two lines',
  perpendicular: 'Perpendicular takes two lines',
  equal: 'Equal takes two lines, or two circles or arcs',
  tangent: 'Tangent takes a line and a curve, or two curves',
  concentric: 'Concentric takes two circles or arcs, or one and a point',
  midpoint: 'Midpoint takes a point and a line',
  symmetric: 'Symmetric takes two points, then the line they mirror about',
  fix: 'Fix takes a point, a line, a circle or an arc',
};
const EDGE_HIT = 7;
/** What can be offset. */
const OFFSETS = ['line', 'arc', 'circle', 'spline', 'ellipse', 'elliptical_arc'];

export const isConstraintKey = (s: string) => s.startsWith('c');
export const conIdOf = (s: string) => Number(s.slice(1));
export const isPointRef = (s: string) => s === 'origin' || s.includes('.');
export { fmt };

/** A height that reads as a number: 1, 2 or 5 times a power of ten. */
function niceHeight(h: number) {
  const p = 10 ** Math.floor(Math.log10(h));
  return [1, 2, 5, 10].map((k) => k * p).find((x) => x >= h * 0.7) ?? 10 * p;
}

/** An ellipse's numbers, in the order a fix takes them. */
const fixedAt = (e: Ent): number[] => [...e.center!, ...(e.major as V2), e.minor as number, ...(e.start ? [...e.start, ...e.end!] : [])];

/** Where a point named by its entity is, such as `3.end`. */
export function pointIn(entity: (id: number) => Ent | undefined, ref: string): V2 | null {
  if (ref === 'origin') return [0, 0];
  const [id, part] = ref.split('.');
  const e = entity(Number(id));
  if (!e) return null;
  if (e.type === 'point' && !part) return e.at!;
  if (e.type === 'spline' && part) {
    const pts: V2[] = e.points ?? [];
    if (part === 'start') return pts[0] ?? null;
    if (part === 'end') return pts[pts.length - 1] ?? null;
    const t = /^t(\d+)$/.exec(part), u = t && keptAt(e)?.[Number(t[1])];
    if (typeof u === 'number') return splineAt(shapeOf(e)!, u).p;
    const m = /^p(\d+)$/.exec(part);
    return m ? pts[Number(m[1])] ?? null : null;
  }
  return (part && (e as any)[part]) || null;
}

export class SketchSession {
  data: SketchData;
  regions: any[] = [];
  draft: Draft | null = null;
  snap: Snap | null = null;
  cursor: V2 = [0, 0];
  hover: string | null = null;
  labels: LabelRect[] = [];

  readonly tool = createSignal<Tool>('line');
  /** The line the mirror tool mirrors about, once it's been clicked, and what was selected when the tool was taken up. */
  readonly mirrorLine = createSignal<number | null>(null);
  private mirrorPending: number[] = [];
  /** How many sides the polygon tool draws, as Onshape's asks: + and − change it while drawing. */
  readonly polygonSides = createSignal(6);
  readonly selection = createSignal<string[]>([]);
  /** A constraint tool waiting for its picks, as Onshape's wait when nothing that suits them was selected first. */
  readonly constraintTool = createSignal<string | null>(null);
  readonly analysis = createSignal<Analysis>({ dof: 0, free: [], redundant: [] });
  readonly editing = createSignal<{ id: number; x: number; y: number; text: string; fresh: boolean } | null>(null);
  /** The sizes of what was just drawn, open for a number to be typed. Drawing on, or Esc, leaves it without. */
  readonly sizing = createSignal<Sizing | null>(null);
  /** Sizes that don't fit together, from a change that was taken back for it. */
  readonly clash = createSignal<Clash | null>(null);
  /** Where the boxes for those are on screen. */
  readonly sizeSpots = createSignal<[number, number][]>([]);
  /** Where the pointer was last. */
  private pointer: [number, number] | null = null;
  /** A text whose words are being typed, where its box sits on screen. */
  readonly textEditing = createSignal<{ id: number; x: number; y: number; text: string; fresh: boolean } | null>(null);
  /** Each text's outlines, by its id, as the kernel sets them in its font: what's drawn and what a click finds. */
  textOutlines = new Map<number, V2[][]>();
  readonly canUndo = createSignal(false);
  readonly canRedo = createSignal(false);

  private history: string[] = [];
  private future: string[] = [];
  private queue: Promise<unknown> = Promise.resolve();
  private nextEntity = 1;
  private nextConstraint = 1;
  /** Where each dimension's label sits, in sketch coordinates. */
  places: Map<number, V2>;
  private lastLabelClick = { key: '', at: 0 };
  /** The piece a click would trim, while hovering. */
  trimming: V2[] | null = null;
  /** Shift is held, so snapping stands aside for now. */
  private free = false;
  /** New geometry comes out as construction lines. */
  readonly constructing = createSignal(false);
  private dragBusy = false;
  private dragNext: V2 | null = null;
  private dragLast: { d: Dragging; to: V2 } | null = null;
  private dragging: Promise<void> = Promise.resolve();
  /** The corners and edges of the parts before this sketch, to pick while the select tool is out. */
  part: PartGeometry | null = null;
  /** What the view has under a point on screen, which knows what's hidden behind a face. */
  pickModel: ((sx: number, sy: number) => { kind: string; id: number } | null) | null = null;
  edgeNear: ((sx: number, sy: number, reach: number) => number | null) | null = null;
  /**
   * Where the sketch sits, for the kernel to put geometry projected from a part: its plane, and its place in the history,
   * so only what comes before it counts.
   */
  context: { plane: unknown; position: number } | null = null;
  /**
   * What the file says the sketch is on, when that's more than its numbers: a plane feature, `{"on_plane": 7}`, which it
   * then follows, or whatever an edited sketch already had. Null writes the plane as numbers.
   */
  placement: unknown = null;

  /** What ties offsets and patterns to their originals, and what of them stays out of sight. */
  links: SketchLinks = noLinks();
  /** A pattern being set up: what it copies, how many and how far apart. */
  readonly pattern = createSignal<PatternSetup | null>(null);
  /** The pictures behind it, to draw over. */
  readonly pictures = new PictureTool(this);
  /** The curves the offset tool would take, under the pointer. */
  offsetHover: number[] = [];
  /** Where the extend tool would take a curve's end, under the pointer. */
  extending: V2[] | null = null;

  constructor(
    public readonly featureId: number | null,
    public readonly plane: Plane,
    public readonly name: string,
    initial: SketchData,
    public readonly camera: Camera,
    private invalidate: () => void,
    places: Map<number, V2> = new Map(),
    links: SketchLinks = noLinks(),
  ) {
    this.places = places;
    this.links = links;
    this.data = initial;
    this.nextEntity = Math.max(0, ...initial.entities.map((e) => e.id), ...((initial.texts ?? []) as SketchText[]).map((t) => t.id), (initial.next_entity ?? 1) - 1) + 1;
    this.nextConstraint = Math.max(0, ...initial.constraints.map((c) => c.id), (initial.next_constraint ?? 1) - 1) + 1;
    if (featureId !== null) this.tool[1]('select');
    this.enqueue(async () => {
      await this.joinHalves();
      const was = JSON.stringify(this.data);
      const kept = this.keepOld(), more = joinTouching(this.data) || kept;
      this.spareForTangents(this.data);
      const spared = this.spared.size > 0;
      this.spared.clear();
      if (!(await this.solve()).ok && (more || spared)) {
        this.data = JSON.parse(was);
        await this.solve();
      }
      await this.refreshRegions();
      this.invalidate();
    });
  }

  /** Whether something made from this sketch, or placed on that, goes by the name of this curve. Set where one is opened. */
  namedElsewhere: (id: number) => boolean = () => false;
  /** Rims of holes that were two halves, each held at its place, and are one circle since this was opened. */
  healed = 0;
  /**
   * A hole's rim used to come in as two half circles, each found by about where it was, and was lost once the hole moved.
   * The two are made the one circle they are, which goes by the faces it's between. Where it is stays as it was, and it's
   * left alone if something goes by the name of one half or hangs on where they meet.
   */
  private async joinHalves() {
    const was = JSON.stringify(this.data), d = this.data;
    const sel = (e: Ent) => { const both = (e.from as any)?.edge?.both; return e.type === 'projected' && Array.isArray(both) && both.length === 2 && Array.isArray(both[1]?.near) && (e.geometry?.type === 'arc') ? both[0] : null; };
    const rims: number[] = [];
    for (const e of [...d.entities]) {
      const own = sel(e);
      if (!own || !d.entities.includes(e)) continue;
      const g = e.geometry, twins = d.entities.filter((x) => x !== e && JSON.stringify(sel(x)) === JSON.stringify(own) && (x.construction !== false) === (e.construction !== false)
        && dist2(x.geometry.center, g.center) < 1e-6 && Math.abs(x.geometry.radius - g.radius) < 1e-6);
      // One half alone that the drawing uses is what's wanted of it, and a circle in its place would be another drawing.
      if (twins.length > 1 || (!twins.length && e.construction === false)) continue;
      const ids = [e, ...twins].map((x) => x.id), ends = ids.flatMap((id) => [`${id}.start`, `${id}.end`]);
      if (twins.length && (dist2(twins[0].geometry.start, g.end) > 1e-6 || dist2(twins[0].geometry.end, g.start) > 1e-6)) continue;
      if (d.constraints.some((c) => Object.values(c).some((v) => ends.includes(v as string))) || (d.texts ?? []).length && (d.texts as SketchText[]).some((t) => ids.includes(t.at)) || ids.some((id) => this.namedElsewhere(id))) continue;
      const keep = Math.min(...ids), gone = ids.find((id) => id !== keep), kept = d.entities.find((x) => x.id === keep)!;
      kept.from = { edge: own };
      kept.geometry = { type: 'circle', center: g.center, radius: g.radius };
      if (gone !== undefined) {
        d.entities = d.entities.filter((x) => x.id !== gone);
        for (const c of d.constraints) for (const k of Object.keys(c)) if (typeof c[k] === 'string' && (c[k] === `${gone}` || c[k] === `${gone}.center`)) c[k] = c[k].replace(`${gone}`, `${keep}`);
        // The same said of both halves is now said twice.
        const seen = new Set<string>();
        d.constraints = d.constraints.filter((c) => { const { id, ...rest } = c, t = JSON.stringify(rest); return id >= 0 && !seen.has(t) && !!seen.add(t); });
      }
      rims.push(keep);
    }
    if (!rims.length) return;
    const ask = async (sketch: SketchData): Promise<SketchData | null> => { const r = await engine.call('sketch_solve', { sketch, parameters: namedValues(), ...this.where() }); return r.ok ? JSON.parse(r.text).sketch : null; };
    const before = await ask(JSON.parse(was)), after = await ask(d);
    const circle = (s: SketchData, id: number) => s.entities.find((x) => x.id === id)?.geometry;
    // What it was is the measure, unless that's lost already: then it's found again.
    const moved = !!before && !!after && (rims.some((id) => { const a = circle(before, id), b = circle(after, id); return b?.type !== 'circle' || dist2(a.center, b.center) > 1e-6 || Math.abs(a.radius - b.radius) > 1e-6; })
      || after.entities.some((e) => { const x = before.entities.find((q) => q.id === e.id); return !!x && e.type !== 'projected' && pointsOf(e).some(({ p }, i) => dist2(p, pointsOf(x)[i]?.p ?? p) > 1e-6); }));
    if (!after || moved) this.data = JSON.parse(was);
    else this.healed = rims.length;
  }

  private enqueue<T>(work: () => Promise<T>): Promise<T> {
    const fn = async () => { try { return await work(); } finally { this.spared.clear(); } };
    const run = this.queue.then(fn, fn);
    this.queue = run.catch(() => {});
    return run;
  }

  /** Whether anything drawn is other than it was when the sketch was opened, and not only the pictures behind it. */
  drawnAnew() {
    return !this.history.length || JSON.stringify(JSON.parse(this.history[0]).d) !== JSON.stringify(this.data);
  }

  redraw() { this.invalidate(); }

  /** The variables have other values now, and what goes by them moves. That's no step of the sketch's own. */
  follow() {
    return this.enqueue(async () => {
      await this.solve();
      await this.refreshRegions();
      this.invalidate();
    });
  }

  /** Waits for everything queued, then gives the sketch as it stands. */
  settled() {
    return this.enqueue(async () => this.data);
  }

  /** An entity as it's drawn and measured. One projected from a part is the line, arc or point it projects to. */
  entity = (id: number) => {
    const e = this.data.entities.find((x) => x.id === id);
    return e ? drawn(e) : undefined;
  };

  /** What a name stands for, drawn here or an edge or corner of a part, as it would come in. Undefined for a point of either. */
  thing(k: string): Ent | undefined {
    if (!isPartRef(k)) return k.includes('.') ? undefined : this.entity(Number(k));
    const i = partIndex(k), c = isPartCorner(k) ? this.part?.corners[i] : null;
    const e = c ? { type: 'point', at: toLocal(this.plane, c.p) } : this.part && isPartEdge(k) ? edgeIn(this.part, i, this.plane) : null;
    return e ? ({ ...e, id: -1 - i, projected: true, construction: true } as unknown as Ent) : undefined;
  }

  /** The sketch tools need to know where the sketch is once it has anything projected from a part in it. */
  private where() {
    return this.context && this.data.entities.some((e) => e.type === 'projected') ? { context: this.context } : {};
  }
  screen = (p: V2) => this.camera.project(toWorld(this.plane, p));
  local(sx: number, sy: number): V2 {
    const w = this.camera.onPlane(sx, sy, this.plane.origin, this.plane.z);
    return w ? toLocal(this.plane, w) : this.cursor;
  }

  pointAt(ref: string): V2 | null {
    if (isPartRef(partOf(ref))) {
      const e = this.thing(partOf(ref)), middle = this.part?.edges[partIndex(partOf(ref))]?.center;
      if (ref.endsWith('.center')) return middle ? toLocal(this.plane, middle) : null;
      return e?.type === 'point' && !ref.includes('.') ? e.at! : null;
    }
    const through = /^(\d+)\.t(\d+)$/.exec(ref);
    if (through) {
      const e = this.entity(Number(through[1])), s = e?.type === 'spline' ? shapeOf(e) : null, t = s && this.spots(e!)[Number(through[2])];
      return s && t !== null && t !== undefined ? splineAt(s, t).p : null;
    }
    return pointIn(this.entity, ref);
  }

  /** What a control point or a point kept is called, for all those of a spline that say where it is. A closed one's end follows from the rest. */
  private partsOf(e: Ent): string[] {
    const u = keptAt(e), n = u?.length ?? e.points!.length, count = e.closed ? (u ? n - 1 : n - Math.min(3, e.degree ?? 3)) : this.closed(e) ? n - 1 : n;
    return Array.from({ length: count }, (_, i) => (i === 0 ? 'start' : i === n - 1 ? 'end' : `${u ? 't' : 'p'}${i}`));
  }
  /** A spline's parameter at each of the points it goes through. */
  private spots(e: Ent, links = this.links): number[] {
    const s = shapeOf(e);
    return keptAt(e) ?? (s ? handleSpots(s, links.splines[e.id]?.u) : []);
  }

  /**
   * An entity's points to see and take hold of. A spline's are those it goes through, such as `3.t1` for the second, and
   * not its control points, which lie off it where nobody put them.
   */
  handles(e: Ent): { ref: string; p: V2 }[] {
    const s = e.type === 'spline' ? shapeOf(e) : null;
    if (!s) return pointsOf(e);
    const u = this.spots(e), round = closedBy(s, u);
    // A closed one's last point is its first.
    return (round ? u.slice(0, -1) : u).map((t, i) => (i === 0 ? { ref: `${e.id}.start`, p: s.points[0] } : i === u.length - 1 && !round ? { ref: `${e.id}.end`, p: s.points[s.points.length - 1] } : { ref: `${e.id}.t${i}`, p: splineAt(s, t).p }));
  }
  /** Whether a spline was drawn through its points, which then always show. */
  drawnThrough = (id: number) => !!keptAt(this.data.entities.find((e) => e.id === id) ?? { id, type: '' }) || String(id) in this.links.splines && !Object.values(this.links.offsets).some((o) => o.links.some((l) => l.copy === id));

  /** A spline with those it's a copy of or that are copies of it, which all have the same points. */
  private linked(id: number): number[] {
    const all = new Set([id]);
    for (let n = 0; n < all.size;) { n = all.size; for (const [k, c] of Object.entries(this.links.copies)) if (all.has(Number(k)) || all.has(c.of)) all.add(Number(k)).add(c.of); }
    return [...all];
  }
  /** Whether the app makes this spline again as the offset of another, with as many control points as that takes. */
  private isOffset = (id: number) => Object.values(this.links.offsets).some((o) => o.links.some((l) => l.copy === id));

  /**
   * Has the solver keep a spline through its points from here on, which leaves the curve as it is. What held one of them
   * by a point of the sketch on the curve holds the point itself. Its copies, and what it's a copy of, go with it. Not an
   * offset, nor one the app holds closed that something else hangs on by its control points, as copies do.
   */
  private keepOn(id: number, d: SketchData): boolean {
    this.closeOn(id, d);
    const own = this.linked(id).map((k) => {
      const e = d.entities.find((x) => x.id === k), s = e?.type === 'spline' ? shapeOf(e) : null, u = s && this.spots(e!);
      return e && s && u && (s.closed || !this.closed(e)) && !this.isOffset(k) && settles(s, u) ? { e, s, u } : null;
    });
    if (own.some((x) => !x)) return false;
    for (const { e, s, u } of own as { e: Ent; s: Shape; u: number[] }[]) {
      if (keptAt(e)) continue;
      for (const [k, ref] of this.pinsOf(e.id, d)) for (const c of d.constraints) if (holdsOn(c, ref, `${e.id}`)) c[c.a === ref ? 'b' : 'a'] = keptRef(e.id, k, u.length);
      delete e.through;
      Object.assign(e, keptAs(s, [...u]));
    }
    return true;
  }
  /** Hands a spline the app holds closed over to the solver, where nothing hangs on its control points. It's the same curve. */
  private closeOn(id: number, d: SketchData): boolean {
    const e = d.entities.find((x) => x.id === id), s = e && shapeOf(e), u = this.links.splines[id]?.u;
    if (!e || !s || !heldRound(s, u) || this.linked(id).length > 1 || this.isOffset(id) || this.heldAlong(id, d).inner) return false;
    const shape = closedThrough(u, u.map((t) => splineAt(s, t).p)), wide = u[u.length - 1] - u[0];
    if (!settles(shape, u) || Array.from({ length: 101 }, (_, i) => u[0] + (wide * i) / 100).some((t) => dist2(splineAt(s, t).p, splineAt(shape, t).p) > 1e-6)) return false;
    const gone = new Set(this.closingOf(id, d).map((c) => c.id)), pins = this.pinsOf(id, d);
    const hidden = new Set(d.constraints.filter((c) => gone.has(c.id)).flatMap((c) => [c.a, c.b, c.line]).map((r) => String(r).split('.')[0]).filter((h) => this.links.helpers[h]?.[0] === id));
    d.constraints = d.constraints.filter((c) => !gone.has(c.id));
    d.entities = d.entities.filter((x) => !hidden.has(String(x.id)));
    for (const h of hidden) delete this.links.helpers[h];
    this.links.hiddenCons = this.links.hiddenCons.filter((c) => !gone.has(c));
    for (const [k, ref] of pins) for (const c of d.constraints) if (holdsOn(c, ref, `${id}`)) c[c.a === ref ? 'b' : 'a'] = keptRef(id, k, u.length);
    // It ends where it starts, so what's held there goes by one name.
    for (const c of d.constraints) for (const k of ['a', 'b', 'of', 'about', 'point', 'line', 'what'] as const) if (c[k] === `${id}.end`) c[k] = `${id}.start`;
    delete this.links.splines[id];
    Object.assign(e, keptAs(shape, u));
    return true;
  }
  /** Splines drawn through points before the solver could keep them there. */
  private keepOld() {
    const old = Object.keys(this.links.splines).map(Number).filter((id) => { const e = this.data.entities.find((x) => x.id === id); return e?.points && !keptAt(e) && this.links.splines[id].u.length === e.points.length; });
    return old.filter((id) => this.keepOn(id, this.data)).length > 0;
  }

  /** The points of the sketch a spline is held on, by which of the points it goes through. */
  private pinsOf(id: number, d = this.data): [number, string][] {
    return Object.entries(this.links.splines[id]?.pins ?? {}).filter(([, ref]) => pointIn((x) => d.entities.find((e) => e.id === x), ref) && d.constraints.some((c) => holdsOn(c, ref, `${id}`))).map(([k, ref]) => [Number(k), ref]);
  }
  /** What else holds a spline somewhere along it: a tangent, a point on it, or anything on its control points. */
  private heldAlong(id: number, d = this.data) {
    const pins = this.pinsOf(id, d).map(([, ref]) => ref), inner = new RegExp(`^${id}\\.p\\d+$`), own = new Set([...this.closingOf(id, d), ...this.mirrorCons(id, d), ...this.copiedLegs(id, d)]);
    const refs = (c: Con) => [c.a, c.b, c.of, c.about, c.point, c.line, c.what].filter((r): r is string => typeof r === 'string');
    const cons = d.constraints.filter((c) => !own.has(c) && !pins.some((ref) => holdsOn(c, ref, `${id}`)));
    return { along: cons.some((c) => refs(c).some((r) => r === `${id}` || inner.test(r))), inner: cons.some((c) => refs(c).some((r) => inner.test(r))) };
  }

  /** What ties the control point of a spline left to a tangent to the same one of a patterned copy, or to that copy's hidden line. */
  private copiedLegs(id: number, d: SketchData): Con[] {
    const e = d.entities.find((x) => x.id === id), u = e && keptAt(e);
    if (!u || u.length >= e.points!.length || this.linked(id).length < 2) return [];
    const with_ = new Set(this.linked(id).map(String)), own = (r: unknown) => String(r).split('.')[0], legs = [`${id}.p1`, `${id}.p${e.points!.length - 2}`];
    return d.constraints.filter((c) => [c.a, c.b].some((r) => legs.includes(r!)) && [c.a, c.b].every((r) => with_.has(own(r)) || !!this.links.helpers[own(r)]));
  }
  /** At which of its ends a spline is tangent to something: the one that's held on that, or the nearer one. */
  private tangentEnd(id: number, c: Con, d: SketchData): 'start' | 'end' | null {
    const other = c.a === `${id}` ? c.b : c.a, own = (r: unknown) => String(r).split('.')[0], e = d.entities.find((x) => x.id === id), raw = d.entities.find((x) => `${x.id}` === other);
    if (!e?.points || !raw) return null;
    const met = d.constraints.flatMap((x) => (x.type !== 'coincident' ? [] : own(x.b) === other ? [x.a!] : own(x.a) === other ? [x.b!] : [])).flatMap((r) => /^(\d+)\.(start|end)$/.exec(r)?.slice(1).join() ?? []);
    const [start, end] = ['start', 'end'].map((x) => met.includes(`${id},${x}`));
    if (start !== end) return start ? 'start' : 'end';
    const far = (p: V2) => { const q = closestOnEntity(raw, p); return q ? dist2(q, p) : Infinity; };
    return far(e.points[0]) < far(e.points[e.points.length - 1]) ? 'start' : 'end';
  }
  private tangentEnds(id: number, d: SketchData): ('start' | 'end')[] {
    const of = d.constraints.filter((c) => c.type === 'tangent' && (c.a === `${id}` || c.b === `${id}`)).map((c) => this.tangentEnd(id, c, d));
    return (['start', 'end'] as const).filter((x) => of.includes(x));
  }
  /** Splines that a change gave a control point more or less, as they were with that and before anything was solved. */
  private spared = new Map<number, Ent>();
  /**
   * Leaves a control point of each spline kept through its points to every tangent at an end of it, so the tangent turns
   * that end and all its points stay where they are. Without one, every control point goes by a point on the curve again.
   * Mirrored copies have what their original has. A pattern's keep what they were made with, as they're tied by it.
   */
  private spareForTangents(d: SketchData) {
    const seen = new Set<number>();
    for (const { id } of d.entities.filter((e) => keptAt(e) && !e.closed)) {
      if (seen.has(id)) continue;
      const all = this.linked(id), of = all.map((k) => d.entities.find((x) => x.id === k));
      for (const k of all) seen.add(k);
      if (all.some((k) => this.isOffset(k) || (this.links.copies[k] && this.links.copies[k].about === undefined)) || of.some((e) => !e || !keptAt(e))) continue;
      const ends = new Set(all.flatMap((k) => this.tangentEnds(k, d))), want: [boolean, boolean] = [ends.has('start'), ends.has('end')], more = Number(want[0]) + Number(want[1]);
      const e = of[0]!, u = keptAt(e)!, s = shapeOf(e)!, has = sparesOf(s, u);
      // With one, a curve that wasn't drawn through its points doesn't say at which end it is, and either is right if it fits.
      const same = e.points!.length - u.length === more && (more !== 1 || has[0] === want[0] || (!isDrawn(s, u, has) && settles(s, u, want)));
      if (!same) {
        const made = of.map((x) => { const at = keptAt(x!)!, shape = withSpares(shapeOf(x!)!, at, want); return shape && keptAs(shape, at); });
        if (made.some((x) => !x)) continue;
        of.forEach((x, i) => { Object.assign(x!, made[i]); this.spared.set(x!.id, JSON.parse(JSON.stringify(x))); });
      }
      const n = e.points!.length, legs = [...(want[0] ? ['p1'] : []), ...(want[1] ? [`p${n - 2}`] : [])];
      for (const k of all) {
        const c = this.links.copies[k], ties = c ? this.mirrorCons(k, d).filter((x) => String(x.b).startsWith(`${k}.p`)) : [];
        if (!c || (ties.length === legs.length && legs.every((p) => ties.some((x) => x.b === `${k}.${p}`)))) continue;
        const gone = new Set(ties.map((x) => x.id));
        d.constraints = d.constraints.filter((x) => !gone.has(x.id));
        this.links.hiddenCons = this.links.hiddenCons.filter((x) => !gone.has(x));
        for (const p of legs) {
          const tie = { id: this.nextConstraint++, type: 'symmetric', a: `${c.of}.${p}`, b: `${k}.${p}`, about: `${c.about}` } as Con;
          d.constraints.push(tie);
          this.links.hiddenCons.push(tie.id);
        }
      }
    }
  }

  /** Whether a spline goes round to where it began, and on smoothly there: held so by the solver, or by the app before there was that. */
  private closed(e: Ent) {
    const s = shapeOf(e);
    return !!s && closedBy(s, this.links.splines[e.id]?.u);
  }
  /** What keeps a closed spline closed in the solver: its ends in one place, in the middle of the hidden line between the control points beside them. */
  private closingOf(id: number, d: SketchData): Con[] {
    const e = d.entities.find((x) => x.id === id), n = e?.points?.length ?? 0;
    if (!e || e.closed || !this.closed(e)) return [];
    const met = d.constraints.filter((c) => c.type === 'coincident');
    const on = (a: string, b: string) => met.find((c) => (c.a === a && c.b === b) || (c.a === b && c.b === a));
    const line = Object.keys(this.links.helpers).find((h) => on(`${h}.start`, `${id}.p${n - 2}`) && on(`${h}.end`, `${id}.p1`));
    const marks = met.filter((c) => c.b === `${id}` && this.links.helpers[c.a!]?.[0] === id);
    return [on(`${id}.start`, `${id}.end`), ...marks, ...(line ? [on(`${line}.start`, `${id}.p${n - 2}`), on(`${line}.end`, `${id}.p1`), d.constraints.find((c) => c.type === 'midpoint' && c.point === `${id}.start` && c.line === line)] : [])].filter((c): c is Con => !!c);
  }
  /**
   * Closes a spline that the solver doesn't hold closed by itself, as an offset or a copy from before it could, so that it's still smooth there however the solver moves its control points. All
   * of that is out of sight. A copy follows its original, which has the line already, or the app: a mirrored one and an
   * offset only need their ends together, and a pattern's has them tied. The solver takes a spline whose ends are in one
   * place for one that has shrunk to nothing unless there's a point on it, so each has one.
   */
  private closeUp(e: Ent, d: SketchData, how: 'own' | 'follows' | 'tied' = 'own') {
    if (e.closed) return;
    const n = e.points!.length, con = (a: string, b: string, more: object = { type: 'coincident', a, b }) => {
      const c = { id: this.nextConstraint++, ...more } as Con;
      d.constraints.push(c);
      this.links.hiddenCons.push(c.id);
    };
    const mark = this.nextEntity++;
    d.entities.push({ id: mark, type: 'point', at: this.halfway(e), construction: true });
    this.links.helpers[String(mark)] = [e.id];
    con(`${mark}`, `${e.id}`);
    if (how === 'tied') return;
    con(`${e.id}.start`, `${e.id}.end`);
    if (how === 'follows') return;
    const line = this.nextEntity++;
    d.entities.push({ id: line, type: 'line', start: [...e.points![n - 2]] as V2, end: [...e.points![1]] as V2, construction: true });
    this.links.helpers[String(line)] = [e.id];
    con(`${line}.start`, `${e.id}.p${n - 2}`);
    con(`${line}.end`, `${e.id}.p1`);
    con('', '', { type: 'midpoint', point: `${e.id}.start`, line: `${line}` });
  }
  private halfway(e: Ent): V2 {
    const c = curveOf(e)!;
    return c.at((c.t0 + c.t1) / 2).p;
  }
  /** Those hidden lines and points go with their splines when the app has moved them. */
  private alignClosings(d: SketchData) {
    for (const [h, [of]] of Object.entries(this.links.helpers)) {
      const mark = d.entities.find((x) => x.id === Number(h)), e = mark?.type === 'point' && d.entities.find((x) => x.id === of);
      if (e && !e.closed && this.closed(e)) mark.at = this.halfway(e);
    }
    for (const key of Object.keys(this.links.splines)) {
      const e = d.entities.find((x) => x.id === Number(key)), on = e && this.closingOf(e.id, d).find((c) => /\.start$/.test(c.a!) && /\.p\d+$/.test(c.b!));
      const line = on && d.entities.find((x) => x.id === Number(on.a!.split('.')[0]));
      if (line) { line.start = [...e!.points![e!.points!.length - 2]] as V2; line.end = [...e!.points![1]] as V2; }
    }
  }

  /** What ties a spline to its mirrored copies, and it to what it's a mirrored copy of. */
  private mirrorCons(id: number, d: SketchData): Con[] {
    const pairs = Object.entries(this.links.copies).filter(([k, c]) => c.about !== undefined && (Number(k) === id || c.of === id)).map(([k, c]) => ({ copy: k, of: `${c.of}`, about: `${c.about}` }));
    const own = (r: unknown) => String(r).split('.')[0];
    return !pairs.length ? [] : d.constraints.filter((c) => c.type === 'symmetric' && pairs.some((p) => c.about === p.about && own(c.a) === p.of && own(c.b) === p.copy));
  }
  /** Mirrors a point about a line of the sketch. */
  private flipper(about: number, d = this.data): ((v: V2) => V2) | null {
    const axis = d.entities.find((x) => x.id === about);
    if (axis?.type !== 'line') return null;
    const p = axis.start!, q = axis.end!, len = dist2(p, q) || 1, dir: V2 = [(q[0] - p[0]) / len, (q[1] - p[1]) / len];
    return (v) => {
      const t = (v[0] - p[0]) * dir[0] + (v[1] - p[1]) * dir[1];
      return [2 * (p[0] + dir[0] * t) - v[0], 2 * (p[1] + dir[1] * t) - v[1]];
    };
  }
  /** Puts the mirrored copies of a spline where it now is, and theirs. */
  private mirrorOn(id: number, d: SketchData) {
    const e = d.entities.find((x) => x.id === id);
    for (const [k, c] of Object.entries(this.links.copies)) {
      const copy = c.of === id && c.about !== undefined && d.entities.find((x) => x.id === Number(k)), flip = copy && this.flipper(c.about!, d);
      if (!e || !copy || !flip) continue;
      Object.assign(copy, { points: e.points!.map(flip), knots: e.knots && [...e.knots], degree: e.degree, ...(keptAt(e) ? { through_at: [...e.through_at] } : {}) });
      if (this.links.splines[id] && this.links.splines[k]) this.links.splines[k].u = [...this.links.splines[id].u];
      this.mirrorOn(copy.id, d);
    }
  }
  /** A copy has the knots of what it's a copy of, or it would be another curve through the same control points. Whichever changed says. */
  private matchCopies(before: SketchData) {
    const was = (e: Ent) => JSON.stringify(before.entities.find((x) => x.id === e.id)?.knots);
    for (let again = true, i = 0; again && i < 9; i++) {
      again = false;
      for (const [k, c] of Object.entries(this.links.copies)) {
        const copy = this.entity(Number(k)), of = this.entity(c.of);
        if (!copy?.points || !of?.points || copy.points.length !== of.points.length || JSON.stringify(copy.knots) === JSON.stringify(of.knots)) continue;
        const [to, from] = JSON.stringify(copy.knots) !== was(copy) && JSON.stringify(of.knots) === was(of) ? [of, copy] : [copy, of];
        const u = keptAt(from), at = u && keptAt(to) && pointsOf(to).map((q) => q.p), points = at && (to.closed ? closedThrough(u, [...at, at[0]]).points : knottedAs(shapeOf(to)!, from.knots, u, at));
        if (points) Object.assign(to, { points, through_at: [...from.through_at] });
        to.knots = from.knots && [...from.knots];
        if (this.links.splines[to.id] && this.links.splines[from.id]) this.links.splines[to.id].u = [...this.links.splines[from.id].u];
        again = true;
      }
    }
  }

  /** What each offset the app keeps was last made from. */
  private followed = new Map<string, string>();
  /**
   * Makes the offsets of splines and ellipses again, where what they're of or their distance has changed. Says why if one
   * can't be, and then nothing is to be kept. `moved` when some were, and what hangs on them has to be solved for.
   */
  private remakeOffsets(): { moved: boolean; why?: string } {
    let moved = false;
    for (const [lead, o] of Object.entries(this.links.offsets)) {
      const c = this.data.constraints.find((x) => x.id === Number(lead)), line = this.data.entities.find((e) => e.id === o.line);
      const of = o.links.map((l) => this.entity(l.of)), copies = o.links.map((l) => this.data.entities.find((e) => e.id === l.copy));
      if (!c || !line || of.some((e) => !e) || copies.some((e) => !e)) continue;
      if (typeof c.value === 'string' && Object.keys(namedValues()).some((name) => new RegExp(`(^|[^\\w.])${name.replace(/[^\w]/g, '\\$&')}(?!\\w)`).test(c.value as string))) {
        return { moved, why: 'This distance has to be a number. The offset of a spline or an ellipse is fitted by the sketch while it’s open, so it couldn’t follow a variable once the sketch is closed.' };
      }
      const d = dist2(line.start!, line.end!) * o.side, chain: Chain = { links: o.links.map((l, i) => ({ e: of[i]!, rev: l.rev })), closed: o.closed };
      const plain = (e: Ent) => [e.start, e.end, e.center, e.radius, e.major, e.minor, e.points, e.knots, e.weights];
      const key = () => JSON.stringify([d.toPrecision(12), chain.links.map((l) => plain(l.e)), copies.map((e) => plain(e!))]);
      if (this.followed.get(lead) === key()) continue;
      const pieces = offsetChain(chain, d, copies as Ent[]);
      if (typeof pieces === 'string') return { moved, why: pieces };
      const flat = (e: object) => (JSON.stringify(plain(e as Ent)).match(/-?\d[\d.e+-]*/g) ?? []).map(Number), now = pieces.flatMap((p) => flat(p.ent)), then = copies.flatMap((e) => flat(e!));
      if (now.length === then.length && now.every((x, i) => Math.abs(x - then[i]) < 1e-9)) { this.followed.set(lead, key()); continue; }
      moved = true;
      const fixes = fixesOf(this.data, this.links, o), gone = new Set(fixes.map((x) => x.id)), across = acrossOf(chain, d);
      pieces.forEach((p, i) => {
        const e = copies[i]!, count = e.points?.length;
        Object.assign(e, p.ent);
        delete e.through_at;
        // With another number of points, what was on them would be on others.
        if (count !== e.points?.length) {
          const lost = this.data.constraints.filter((x) => !gone.has(x.id) && [x.a, x.b].some((ref) => new RegExp(`^${e.id}\\.p\\d+$`).test(String(ref))));
          for (const x of lost) gone.add(x.id);
          for (const [k, v] of Object.entries(this.links.copies)) if (v.of === e.id || Number(k) === e.id) delete this.links.copies[k];
          if (lost.length) toast('Copies of that offset no longer follow it, as it needs another number of points now.');
        }
      });
      const round = o.closed && o.links.length === 1, held = new Map(pieces.flatMap((_, i) => heldBy(copies[i]!, round)));
      if (round) this.links.splines[copies[0]!.id] = { u: roundSpots(copies[0]!.knots), pins: {} };
      this.alignClosings(this.data);
      for (const f of fixes) if (held.has(f.what!)) { f.at = held.get(f.what!); held.delete(f.what!); gone.delete(f.id); }
      this.data.constraints = this.data.constraints.filter((x) => !gone.has(x.id));
      for (const [what, at] of held) {
        const f = { id: this.nextConstraint++, type: 'fix', what, at } as Con;
        this.data.constraints.push(f);
        this.links.hiddenCons.push(f.id);
      }
      line.start = [...across[0]];
      line.end = [...across[1]];
      for (const x of this.data.constraints) {
        if (x.type === 'fix' && x.what === `${o.line}.start`) x.at = [...across[0]];
        if (x.type === 'angle' && x.a === `${o.line}` && !x.b) x.value = turnOf(across);
      }
      this.stampIds();
      this.followed.set(lead, key());
    }
    return { moved };
  }
  /** Follows with offsets after a change, and solves for what hangs on them. Says why if that can't be. */
  private async followOffsets(): Promise<string | null> {
    for (let i = 0; i < 3; i++) {
      const { moved, why } = this.remakeOffsets();
      if (why) return why;
      if (!moved) return null;
      const r = await this.solve();
      if (!r.ok) return r.message!;
    }
    return null;
  }

  /**
   * What holds a spline along it, as its own fit can keep to it: points on it, where they are, and tangents at its ends.
   * Read from a sketch where all that is so. None if there's anything else.
   */
  private holdsOf(id: number, d: SketchData, s: Shape): Hold[] | null {
    const curve = curveOf({ id, type: 'spline', ...s })!, pins = this.pinsOf(id, d).map(([, ref]) => ref), out: Hold[] = [];
    const entity = (x: number) => d.entities.find((e) => e.id === x), n = s.points.length;
    for (const c of d.constraints) {
      if (![c.a, c.b, c.of, c.about, c.point, c.line, c.what].includes(`${id}`)) continue;
      const other = c.a === `${id}` ? c.b : c.a;
      if (other === undefined || c.a === c.b) return null;
      if (c.type === 'coincident') {
        if (pins.includes(other)) continue;
        const p = pointIn(entity, other);
        if (!p) return null;
        out.push({ t: nearestOn(curve, p).t, at: p });
      } else if (c.type === 'tangent') {
        const end = this.tangentEnd(id, c, d) ?? 'start', [p, q] = end === 'start' ? [0, 1] : [n - 2, n - 1];
        out.push({ end, way: [s.points[q][0] - s.points[p][0], s.points[q][1] - s.points[p][1]] });
      } else return null;
    }
    return out;
  }

  /** The points of a spline that nothing may move: its ends, and those held on something. */
  private firm = (id: number, n: number, d = this.data) => new Set([0, n - 1, ...this.pinsOf(id, d).map(([k]) => k), ...this.heldPoints(id, n, d)]);
  /** Which of the points a spline is kept through anything names. What ties it to a mirrored copy doesn't count. */
  private heldPoints(id: number, n: number, d = this.data) {
    const out = new Set<number>(), own = new Set(this.mirrorCons(id, d));
    for (const c of d.constraints) for (const r of own.has(c) ? [] : [c.a, c.b, c.of, c.about, c.point, c.line, c.what]) {
      const m = typeof r === 'string' ? /^(\d+)\.(start|end|t(\d+))$/.exec(r) : null;
      if (m && Number(m[1]) === id) out.add(m[2] === 'start' ? 0 : m[2] === 'end' ? n - 1 : Number(m[3]));
    }
    // A closed one's first point is its last as well.
    if (d.entities.find((e) => e.id === id)?.closed && (out.has(0) || out.has(n - 1))) out.add(0).add(n - 1);
    return out;
  }

  /**
   * This sketch without what keeps points on splines that go through them: the fit afterwards does that, and the solver
   * would bend the whole curve for it. A new tangent at the end of a spline kept through its points throws the others far
   * off, so one that's held along it goes by its control points first too, unless something names a point of it.
   */
  private unpinned(): SketchData {
    const loose = new Set(this.data.entities.filter((e) => {
      const u = keptAt(e), n = u?.length ?? 0, with_ = u && !e.closed ? this.linked(e.id) : [];
      // Where a control point is left to it, a tangent throws nothing off.
      const eased = (k: number) => (n < e.points!.length ? this.data.constraints.some((c) => c.type === 'coincident' && (c.a === `${k}` || c.b === `${k}`)) : this.heldAlong(k).along);
      return with_.length > 0 && with_.every((k) => ![...this.heldPoints(k, n)].some((i) => i > 0 && i < n - 1)) && with_.some(eased);
    }).map((e) => e.id));
    const d = loose.size ? { ...this.data, entities: this.data.entities.map((e) => { if (!loose.has(e.id)) return e; const { through_at: _, ...rest } = e; return rest; }) } : this.data;
    return this.withoutPins(d);
  }
  private withoutPins(d: SketchData): SketchData {
    const pins = Object.keys(this.links.splines).flatMap((k) => this.pinsOf(Number(k)).map(([, ref]) => [ref, k]));
    return pins.length ? { ...d, constraints: d.constraints.filter((c) => !pins.some(([ref, k]) => holdsOn(c, ref, k))) } : d;
  }
  /** Takes where things are from a sketch solved without them. */
  private takePlaces(d: SketchData) {
    const kept = new Map(this.data.entities.map((e) => [e.id, keptAt(e)]));
    for (const e of d.entities) if (kept.get(e.id) && !e.through_at) e.through_at = listOf(kept.get(e.id)!, e.closed);
    this.data = d.constraints.length === this.data.constraints.length ? d : { ...d, constraints: this.data.constraints.map((c) => d.constraints.find((x) => x.id === c.id) ?? c) };
  }

  /** Splines being carried on, as they are then: that's what they're to stay, and not what they were before. */
  private carried = new Map<number, Ent>();

  /**
   * After the solver has moved an end of a spline, or a point it's held on, takes the spline through the rest of its
   * points as they were. The solver moves control points, so by itself it lets the curve leave the points it was drawn
   * through. One that moved as a whole stays as it is, and so does `moved`, which was dragged along by itself.
   */
  private async keepThrough({ d: before, l }: { d: SketchData; l: SketchLinks }, moved?: number, grabbed?: string, base?: SketchData) {
    const kept = JSON.stringify(this.data), links = JSON.stringify(this.links);
    let again = this.stretchKept(base ?? before, moved, grabbed, !!base);
    for (const key of Object.keys(this.links.splines)) {
      // A mirrored copy goes by its original, and one the solver keeps there is seen to already.
      if (this.links.copies[key]?.about !== undefined || keptAt(this.data.entities.find((x) => x.id === Number(key)) ?? { id: 0, type: '' })) continue;
      const id = Number(key), was = this.carried.get(id) ?? before.entities.find((e) => e.id === id), e = this.data.entities.find((x) => x.id === id);
      const from = was && shapeOf(was), now = e && shapeOf(e);
      if (!was || !e || !from || !now || from.points.length !== now.points.length) continue;
      const shift = now.points.map((p, i): V2 => [p[0] - from.points[i][0], p[1] - from.points[i][1]]);
      const held = this.heldAlong(id);
      if (held.inner) continue;
      const u = handleSpots(from, (this.carried.has(id) ? this.links.splines[key] : l.splines[key] ?? this.links.splines[key]).u), round = closedBy(from, u), mirrored = Object.values(this.links.copies).some((c) => c.of === id && c.about !== undefined), is = u.map((t) => splineAt(now, t).p);
      // Moved as a whole, with the points it's held on, it's still as it was drawn.
      if (shift.every((v) => dist2(v, shift[0]) < 1e-9) && this.pinsOf(id).every(([k, ref]) => !is[k] || dist2(is[k], this.pointAt(ref)!) < 1e-9)) continue;
      const to = id === moved ? is.map((p) => [...p] as V2) : u.map((t) => splineAt(from, t).p);
      to[0] = [...now.points[0]];
      to[to.length - 1] = [...now.points[round ? 0 : now.points.length - 1]];
      for (const [k, ref] of this.pinsOf(id)) if (k > 0 && k < to.length - 1) to[k] = [...this.pointAt(ref)!] as V2;
      // A closed one can go through them all and still not run on as smoothly where it closes, so that's looked at too.
      if (to.every((p, i) => dist2(p, is[i]) < 1e-10) && (!round || shift.every((v) => Math.hypot(...v) < 1e-10))) continue;
      const holds = held.along && !round ? this.holdsOf(id, this.data, now) : [];
      const next = (holds?.length && moveThrough(from, u, to, holds, this.firm(id, to.length))) || moveThrough(from, u, to);
      if (!next) continue;
      Object.assign(e, { points: next.shape.points, knots: next.shape.knots, degree: next.shape.degree });
      this.links.splines[key].u = next.u;
      this.mirrorOn(id, this.data);
      if (held.along || mirrored) again = true;
    }
    this.matchCopies(before);
    this.alignClosings(this.data);
    if (again && !(await this.solve()).ok) {
      this.data = JSON.parse(kept);
      this.links = JSON.parse(links);
      await this.solve();
    }
  }

  /**
   * The solver keeps these on their points, but with the parameters they had, so a point taken far off leaves the curve
   * hurrying one way and dawdling the other. Those are stretched here as the points move apart, as if it had been drawn
   * where they are now. Points nothing moved are put back to the last digit, so many small steps don't add up to one.
   * Says whether what else holds them has to be solved for again. While dragging, `before` is how it was when it was taken
   * hold of, so dragging back brings back the same curve.
   */
  private stretchKept(before: SketchData, moved?: number, grabbed?: string, dragging = false) {
    let again = false;
    for (const e of this.data.entities) {
      const u = keptAt(e), id = e.id, was = u && (this.carried.get(id) ?? this.spared.get(id) ?? before.entities.find((x) => x.id === id)), old = was && keptAt(was);
      if (!u || !was || !old || this.links.copies[id]?.about !== undefined || old.length !== u.length) continue;
      const same = JSON.stringify([old, was.knots]) === JSON.stringify([u, e.knots]);
      if (!same && !dragging) continue;
      const from = shapeOf(was)!, now = shapeOf(e)!, n = u.length;
      const shift = now.points.map((p, i): V2 => [p[0] - from.points[i][0], p[1] - from.points[i][1]]);
      if (same && shift.every((v) => dist2(v, shift[0]) < 1e-9)) continue;
      const held = this.heldAlong(id), with_ = this.linked(id), named = new Set(with_.flatMap((k) => [...this.heldPoints(k, n)])), then = old.map((t) => splineAt(from, t).p);
      if (held.inner) continue;
      u.forEach((_, i) => { if (with_.some((k) => keptRef(k, i, n) === grabbed)) named.add(i); });
      // By its parameters as it was, as that's what it's stretched from.
      const back = (t: number) => { let i = 0; while (i < n - 2 && t >= u[i + 1]) i++; return old[i] + ((t - u[i]) * (old[i + 1] - old[i])) / (u[i + 1] - u[i]); };
      const holds = held.along ? (now.closed ? null : this.holdsOf(id, this.data, now))?.map((h) => ('t' in h ? { ...h, t: back(h.t) } : h)) ?? null : [];
      const goes = (i: number) => !holds || with_.includes(moved!) || named.has(i);
      const to = u.map((t, i): V2 => {
        const p: V2 = i === 0 || i === n - 1 ? [...now.points[i ? now.points.length - 1 : 0]] : splineAt(now, t).p, far = dist2(p, then[i]);
        if (!goes(i)) return then[i];
        // One that's held shares a hair of what else moves. Put back, what holds it has its say again; a drag does that at its next step.
        if (far >= 1e-5 || with_.includes(moved!) || with_.some((k) => keptRef(k, i, n) === grabbed)) return p;
        if (far > 1e-9 && !dragging) again = true;
        return then[i];
      });
      const fits = (exact: Iterable<number>) => (holds?.length ? moveThrough(from, old, to, holds, new Set([...this.firm(id, n), ...exact])) : null);
      if (now.closed) to[n - 1] = [...to[0]];
      const next = fits(named) ?? fits([]) ?? moveThrough(from, old, to);
      if (!next || next.u.length !== n || !settles(next.shape, next.u, sparesOf(next.shape, next.u, this.tangentEnds(id, this.data)))) continue;
      Object.assign(e, keptAs(next.shape, next.u));
      this.mirrorOn(id, this.data);
      if (held.along || Object.values(this.links.copies).some((c) => c.of === id)) again = true;
    }
    return again;
  }

  /**
   * Drags a point a spline goes through: it's there, and the curve still goes through all the others. Always worked out
   * from how it was when it was taken hold of, so dragging back brings back the same curve.
   */
  private async dragThrough(d: Dragging, id: number, k: number, to: V2) {
    d.base ??= this.snapshot();
    const base = JSON.parse(d.base) as { d: SketchData; l: SketchLinks };
    // A mirrored copy is dragged by its original, the other way round.
    for (let c = this.links.copies[id]; c?.about !== undefined; c = this.links.copies[id]) {
      const flip = this.flipper(c.about, base.d);
      if (!flip) break;
      to = flip(to);
      id = c.of;
    }
    const e = base.d.entities.find((x) => x.id === id), s = e && shapeOf(e);
    if (!e || !s) return;
    const u = this.spots(e, base.l), at = u.map((t) => splineAt(s, t).p);
    at[k] = [...to];
    const held = this.heldAlong(id, base.d), holds = held.along && !held.inner && !closedBy(s, u) ? this.holdsOf(id, base.d, s) : null;
    const fitted = holds?.length ? moveThrough(s, u, at, holds, this.firm(id, at.length, base.d).add(k)) : null;
    const next = fitted ?? moveThrough(s, u, at);
    if (!next) return;
    Object.assign(e, { points: next.shape.points, knots: next.shape.knots, degree: next.shape.degree });
    const spots: Spots = { u: next.u, pins: base.l.splines[id]?.pins ?? {} };
    if (id in this.links.splines) this.links.splines[id].u = next.u;
    this.mirrorOn(id, base.d);
    this.alignClosings(base.d);
    let found: SketchData | null = fitted ? await this.solvedWith(base.d, [], []) : base.d;
    if (!found || (held.along && !fitted)) {
      const T = 2_000_000_000, on = { ent: { id: T, type: 'point', at: [...to] } as Ent, cons: [{ id: T, type: 'fix', what: `${T}`, at: [...to] }, { id: T + 1, type: 'coincident', a: `${T}`, b: `${id}` }] as Con[] };
      const whole = pointsOf(e).map(({ ref, p }, i) => ({ id: T + 2 + i, type: 'fix', what: ref, at: [...p] }) as Con);
      // What hangs on its control points follows, as a pattern's copies do. Otherwise what else holds it has its say, with
      // the curve going through the pointer if it can.
      found = (held.inner && (await this.solvedWith(base.d, [], whole))) || (await this.solvedWith(base.d, [on.ent], on.cons)) || (await this.solvedWith(base.d, [], []));
      const now = found?.entities.find((x) => x.id === id), c = now && curveOf(now);
      if (c) {
        const near = nearestOn(c, to);
        if (dist2(near.p, to) < 1e-6 && near.t > spots.u[k - 1] && near.t < spots.u[k + 1]) spots.u = spots.u.map((x, i) => (i === k ? near.t : x));
      }
    }
    if (!found) return;
    this.data = found;
    this.links.splines[id] = spots;
    this.matchCopies(base.d);
  }

  /** The sketch solved with some more in it for the moment, or null if that can't be. */
  private async solvedWith(d: SketchData, ents: Ent[], cons: Con[]): Promise<SketchData | null> {
    const r = await engine.call('sketch_solve', { sketch: { ...d, entities: [...d.entities, ...ents], constraints: [...d.constraints, ...cons] }, parameters: namedValues(), ...this.where() });
    if (!r.ok) return null;
    const out = JSON.parse(r.text).sketch as SketchData, gone = new Set([...ents, ...cons].map((x) => x.id));
    out.entities = out.entities.filter((e) => !gone.has(e.id));
    out.constraints = out.constraints.filter((c) => !gone.has(c.id));
    for (const key of ['next_entity', 'next_constraint']) if (key in d) out[key] = d[key];
    return out;
  }

  /** A point a spline goes through, as a point of the sketch on it that a constraint can name. */
  private pinTo(ref: string, d: SketchData): string | null {
    const [id, k] = [Number(ref.split('.')[0]), Number(ref.split('.t')[1])], p = this.pointAt(ref), e = d.entities.find((x) => x.id === id);
    // The solver can keep it there by itself.
    if (!p || !e || this.keepOn(id, d)) return null;
    const spots = (this.links.splines[id] ??= { u: this.spots(e), pins: {} });
    const have = this.pinsOf(id, d).find(([i]) => i === k);
    if (have) return have[1];
    const pin = `${this.nextEntity++}`;
    d.entities.push({ id: Number(pin), type: 'point', at: [...p] });
    d.constraints.push({ id: this.nextConstraint++, type: 'coincident', a: pin, b: `${id}` });
    spots.pins[k] = pin;
    return pin;
  }

  private async solve(): Promise<{ ok: boolean; message?: string; clash?: number[] }> {
    const r = await engine.call('sketch_solve', { sketch: this.data, parameters: namedValues(), ...this.where() });
    if (!r.ok) {
      let message = r.text;
      try {
        const said = JSON.parse(r.text);
        message = said.message;
        if (said.kind === 'bad_spline') return { ok: false, message: 'The spline’s points would come too close together there.' };
        if (said.kind === 'conflict') return { ok: false, message: 'This doesn’t fit the constraints that are there already.', clash: said.constraints };
      } catch { /* It wasn't structured, so say it as it came. */ }
      return { ok: false, message: tidyError(message.replace(/^c\d+ \(\w+\): /, '')) };
    }
    const v = JSON.parse(r.text);
    this.data = v.sketch;
    // The ends of a spline kept through points go by the names every other curve's have.
    const ends = new Map(this.data.entities.flatMap((e) => (keptAt(e) ? [[`${e.id}.t0`, `${e.id}.start`], [`${e.id}.t${keptAt(e)!.length - 1}`, `${e.id}.end`]] : []) as [string, string][]));
    this.analysis[1]({ ...v.analysis, free: [...new Set((v.analysis.free as string[]).map((r) => ends.get(r) ?? r))] });
    return { ok: true };
  }

  private async refreshRegions() {
    const r = await engine.call('sketch_arrangement', { sketch: this.data, ...this.where() });
    this.regions = r.ok ? JSON.parse(r.text).regions : [];
    this.textOutlines = textOutlinesOf(this.data, this.regions);
  }

  /** The texts there are, each placed by two of the sketch's points. */
  texts(): SketchText[] {
    return (this.data.texts ?? []) as SketchText[];
  }
  textOf = (id: number) => this.texts().find((t) => t.id === id);

  /** A text's box on screen, around its outlines, or its two points while it has none. */
  textBox(t: SketchText): { x0: number; y0: number; x1: number; y1: number } | null {
    const pts = (this.textOutlines.get(t.id) ?? []).flat();
    for (const ref of [`${t.at}`, `${t.up}`]) {
      const p = this.pointAt(ref);
      if (p) pts.push(p);
    }
    if (!pts.length) return null;
    const scr = pts.map((p) => this.screen(p));
    const xs = scr.map((q) => q[0]), ys = scr.map((q) => q[1]);
    return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
  }

  /** What's typed while a new text's box is still on its way. */
  private ahead: string | null = null;
  typeAhead(key: string): boolean {
    if (this.ahead === null || (key.length !== 1 && key !== 'Backspace')) return false;
    this.ahead = key.length === 1 ? this.ahead + key : this.ahead.slice(0, -1);
    return true;
  }
  /** Hands that over to the box, once it's there. */
  takeAhead() {
    const t = this.ahead;
    this.ahead = null;
    return t || null;
  }

  /** Opens the box for typing a text's words, just under its start. */
  openTextEditor(id: number, fresh = false) {
    const t = this.textOf(id);
    const at = t && this.pointAt(`${t.at}`);
    if (!t || !at) return;
    const [x, y] = this.screen(at);
    this.textEditing[1]({ id, x, y: y + 6, text: t.text, fresh });
  }

  /** New words for a text. With none, the text goes, and its points with it. */
  setText(id: number, words: string) {
    const was = this.textEditing[0]();
    this.textEditing[1](null);
    const t = this.textOf(id);
    if (!t) return;
    if (!words.trim()) {
      this.selection[1]([String(id)]);
      this.deleteSelection();
      return;
    }
    if (words === t.text && !was?.fresh) return;
    void this.change((d) => {
      const found = ((d.texts ?? []) as SketchText[]).find((x) => x.id === id);
      if (found) found.text = words;
    });
  }

  /** Places a text: its baseline starts at the click, a capital as tall as a few dozen pixels, upright, then the words are typed. */
  private placeText(sx: number, sy: number) {
    this.ahead = '';
    const s = this.makeSnap(sx, sy);
    const h = niceHeight(this.camera.worldPerPixel * 28);
    const at = this.newEnt({ type: 'point', at: [...s.p] as V2 });
    const up = this.newEnt({ type: 'point', at: [s.p[0], s.p[1] + h] });
    const id = this.nextEntity++;
    const hard = [
      { type: 'vertical', a: `${at.id}`, b: `${up.id}` },
      { type: 'distance', a: `${at.id}`, b: `${up.id}`, value: h },
    ].map((c) => ({ ...c, id: this.nextConstraint++ }) as Con);
    void this.editWithHints((d) => {
      d.entities.push(at, up);
      d.constraints.push(...hard);
      d.texts = [...((d.texts ?? []) as SketchText[]), { id, at: at.id, up: up.id, text: 'Text', font: 'sans' }];
    }, this.snapCons(`${at.id}`, s)).then((ok) => {
      if (!ok) return void (this.ahead = null);
      this.selection[1]([String(id)]);
      this.openTextEditor(id, true);
      this.invalidate();
    });
  }

  /** The sketch and its links, as one step to go back to. */
  snapshot() {
    return JSON.stringify({ d: this.data, l: this.links });
  }
  private restore(text: string) {
    const v = JSON.parse(text);
    this.data = v.d;
    this.links = v.l;
    this.pictures.changed();
  }

  /** Whether an entity is a helper, kept out of sight. */
  hidden = (id: number) => String(id) in this.links.helpers;
  /** Whether a constraint is kept out of sight. */
  conHidden = (c: Con) => conHidden(this.links, c);
  /** The entities there are to see and pick: all but the helpers. */
  shown() {
    return this.data.entities.filter((e) => !this.hidden(e.id));
  }

  remember(before: string) {
    this.undone = this.future;
    this.history.push(before);
    this.future = [];
    this.canUndo[1](true);
    this.canRedo[1](false);
  }

  /** What could be redone before the last step, for when that turns out to be none. */
  private undone: string[] = [];
  /** Takes back a step that was remembered as it began. */
  private forget() {
    const was = this.history.pop();
    if (was) this.restore(was);
    this.future = this.undone;
    this.canUndo[1](this.history.length > 0);
    this.canRedo[1](this.future.length > 0);
  }
  /** Whether anything is somewhere else than it was then, by more than the solver's last digits. */
  private movedSince(before: string) {
    const was = JSON.parse(before).d as SketchData;
    const same = (a: unknown, b: unknown): boolean => {
      if (typeof a === 'number' && typeof b === 'number') return Math.abs(a - b) < 1e-7;
      if (a && b && typeof a === 'object' && typeof b === 'object') {
        const keys = Object.keys(a);
        return keys.length === Object.keys(b).length && keys.every((k) => same((a as any)[k], (b as any)[k]));
      }
      return a === b;
    };
    return !same(was.entities, this.data.entities) || !same(was.constraints, this.data.constraints);
  }

  private stampIds() {
    this.data.next_entity = this.nextEntity;
    this.data.next_constraint = this.nextConstraint;
  }

  /**
   * Solves with some entities held where they are, so what's tied to them moves instead. Then they're let go, and the
   * solve after starts from there. Without it, a big change, such as a pattern's angle, can swing the originals round
   * to meet their copies, and drag loose geometry elsewhere with them.
   */
  private async solveHolding(ids: (number | string)[]) {
    const kept = this.data.constraints;
    const fixes: Con[] = [];
    let n = 0;
    const fix = (what: string, at: number[]) => fixes.push({ id: 2_000_000_000 + n++, type: 'fix', what, at });
    for (const id of ids) {
      if (typeof id === 'string') {
        const p = this.pointAt(id);
        if (p) fix(id, [...p]);
        continue;
      }
      const e = this.data.entities.find((x) => x.id === id);
      if (!e || isProjected(e)) continue;
      if (e.type === 'line') fix(`${id}`, [...e.start!, ...e.end!]);
      else if (e.type === 'circle') fix(`${id}`, [...e.center!, e.radius!]);
      else if (e.type === 'arc') fix(`${id}`, [...e.center!, e.radius!, ...e.start!, ...e.end!]);
      else if (isElliptic(e)) fix(`${id}`, fixedAt(e));
      else if (e.type === 'point') fix(`${id}`, [...e.at!]);
      else for (const { ref, p } of pointsOf(e)) fix(ref, [...p]);
    }
    if (!fixes.length) return;
    this.data.constraints = [...kept, ...fixes];
    const r = await engine.call('sketch_solve', { sketch: this.data, parameters: namedValues(), ...this.where() });
    const solved = r.ok ? (JSON.parse(r.text).sketch as SketchData) : null;
    this.data.constraints = kept;
    if (solved) {
      // Only where things are comes from the held solve: the constraints stay as they were.
      this.data.entities = solved.entities;
      for (const c of kept) {
        const v = solved.constraints.find((x) => x.id === c.id);
        if (v && c.reference) c.value = v.value;
      }
    }
  }

  /** Any part corner or edge a constraint names becomes the linked entity it means, so it follows the part. */
  private resolveLinks(d: SketchData) {
    for (const c of d.constraints) {
      for (const k of Object.keys(c) as (keyof Con)[]) {
        const v = c[k];
        // An edge itself, or the center of a round one.
        const [ref, spot] = typeof v === 'string' ? v.split('.') : [''];
        if (spot && /^t\d+$/.test(spot)) { const pin = this.pinTo(v as string, d); if (pin) (c as any)[k] = pin; }
        if (isPartRef(ref)) { const id = this.linkTo(ref, d); if (id) (c as any)[k] = spot ? `${id}.${spot}` : id; }
      }
    }
  }

  /** The dimensions among constraints that don't fit together, as they were typed, with the one just typed first. */
  private clashOf(ids: number[], was: SketchData, extra: boolean): Omit<Clash, 'retry'> | null {
    const rows = ids.map((id) => this.data.constraints.find((c) => c.id === id)).filter((c): c is Con => !!c && c.value !== undefined && !c.reference && !this.conHidden(c)).map((c) => {
      const old = was.constraints.find((x) => x.id === c.id);
      return { id: c.id, name: dimName(c), text: dimLabelText(c), typed: !old || String(old.value) !== String(c.value) };
    });
    if (!rows.length) return null;
    rows.sort((a, b) => Number(b.typed) - Number(a.typed));
    return { extra, rows };
  }
  /** Settles sizes that don't fit together: this one goes, or only follows the others, and what was typed is then done. */
  settleClash(id: number, how: 'delete' | 'drive') {
    const c = this.clash[0]();
    this.clash[1](null);
    void c?.retry((d) => {
      if (how === 'delete') d.constraints = d.constraints.filter((x) => x.id !== id);
      else for (const x of d.constraints) if (x.id === id) x.reference = true;
    });
  }

  /** A change the solver has to accept, or it's taken back with the reason. */
  change(edit: (d: SketchData) => void, opts: { refuseRedundant?: string; hold?: (number | string)[]; /** It isn't told why it was refused, as something else is tried next. */ quiet?: boolean; /** What's added once the part's edges that came in with the change are where they belong. */ then?: (d: SketchData) => string | void } = {}): Promise<boolean> {
    return this.enqueue(async () => {
      const before = this.snapshot();
      const redundantBefore = heldTwice(this.analysis[0]()).length;
      const analysisBefore = this.analysis[0]();
      edit(this.data);
      joinTouching(this.data);
      tidyLinks(this.data, this.links);
      applyTies(this.data, this.links);
      this.resolveLinks(this.data);
      this.spareForTangents(this.data);
      this.stampIds();
      if (opts.then) {
        const placed = await this.solve(), why = placed.ok ? opts.then(this.data) : placed.message!;
        if (why) {
          this.restore(before);
          this.analysis[1](analysisBefore);
          toast(why);
          this.invalidate();
          return false;
        }
        this.resolveLinks(this.data);
        this.spareForTangents(this.data);
        this.stampIds();
      }
      if (opts.hold?.length) await this.solveHolding(opts.hold);
      const loose = this.unpinned();
      if (loose !== this.data) {
        const first = await this.solvedWith(loose, [], []);
        if (first) {
          this.takePlaces(first);
          await this.keepThrough(JSON.parse(before));
        }
      }
      const res = await this.solve();
      const extra = res.ok && opts.refuseRedundant && heldTwice(this.analysis[0]()).length > redundantBefore ? heldTwice(this.analysis[0]()).at(-1)! : null;
      const clash = this.clashOf(res.clash ?? (extra ? [extra.constraint, ...extra.with] : []), JSON.parse(before).d, !!extra);
      const refuse = !res.ok ? res.message! : opts.refuseRedundant && heldTwice(this.analysis[0]()).length > redundantBefore ? opts.refuseRedundant : null;
      if (refuse) {
        this.restore(before);
        this.analysis[1](analysisBefore);
        if (opts.quiet) { /* Something else is tried next. */ }
        else if (clash) this.clash[1]({ ...clash, retry: (also) => this.change((d) => { edit(d); also(d); }, opts) });
        else toast(refuse, res.ok ? 'info' : 'error');
        this.invalidate();
        return false;
      }
      this.clash[1](null);
      await this.keepThrough(JSON.parse(before));
      const why = await this.followOffsets();
      if (why) {
        this.restore(before);
        this.analysis[1](analysisBefore);
        if (!opts.quiet) toast(why);
        this.invalidate();
        return false;
      }
      this.remember(before);
      await this.bringRims();
      this.invalidate();
      return true;
    });
  }

  /** An edit with what was inferred along with it. Inferences are hints: each goes in only if it fits. */
  private editWithHints(edit: (d: SketchData) => void, soft: Omit<Con, 'id'>[]) {
    const softCons = soft.map((c) => ({ ...c, id: this.nextConstraint++ }) as Con), asked = [...soft];
    return this.enqueue(async () => {
      const before = this.snapshot();
      // It can take one out of them again, if that turns out to be held already.
      edit(this.data);
      tidyLinks(this.data, this.links);
      this.resolveLinks(this.data);
      this.spareForTangents(this.data);
      this.stampIds();
      const res = await this.solve();
      if (!res.ok) {
        this.restore(before);
        toast(res.message!, 'error');
        this.invalidate();
        return false;
      }
      for (const c of softCons.filter((_, i) => soft.includes(asked[i]))) {
        const known = this.analysis[0]().redundant.length;
        const kept = JSON.stringify(this.data);
        this.data.constraints.push(c);
        this.resolveLinks(this.data);
        this.spareForTangents(this.data);
        this.stampIds();
        const r = await this.solve();
        if (!r.ok || this.analysis[0]().redundant.length > known) {
          this.data = JSON.parse(kept);
          await this.solve();
        }
      }
      await this.keepThrough(JSON.parse(before));
      const why = await this.followOffsets();
      if (why) {
        this.restore(before);
        await this.solve();
        toast(why);
        this.invalidate();
        return false;
      }
      this.remember(before);
      await this.bringRims();
      this.invalidate();
      return true;
    });
  }

  /** `also` is told the constraints as they went in, for what the links say about them. */
  private addDrawn(ents: Ent[], hard: Omit<Con, 'id'>[], soft: Omit<Con, 'id'>[], also?: (cons: Con[], d: SketchData) => void) {
    const hardCons = hard.map((c) => ({ ...c, id: this.nextConstraint++ }) as Con);
    return this.editWithHints((d) => {
      d.entities.push(...ents);
      d.constraints.push(...hardCons);
      also?.(hardCons, d);
    }, soft);
  }

  undo() {
    this.sizing[1](null);
    this.clash[1](null);
    return this.enqueue(async () => {
      const prev = this.history.pop();
      if (prev === undefined) return;
      this.future.push(this.snapshot());
      this.restore(prev);
      this.canUndo[1](this.history.length > 0);
      this.canRedo[1](true);
      await this.solve();
      await this.refreshRegions();
      this.selection[1]([]);
      this.invalidate();
    });
  }

  redo() {
    this.sizing[1](null);
    return this.enqueue(async () => {
      const next = this.future.pop();
      if (next === undefined) return;
      this.history.push(this.snapshot());
      this.restore(next);
      this.canUndo[1](true);
      this.canRedo[1](this.future.length > 0);
      await this.solve();
      await this.refreshRegions();
      this.invalidate();
    });
  }

  private step() {
    return 10 ** Math.ceil(Math.log10(this.camera.worldPerPixel * 3));
  }

  /**
   * Where the pointer lands, and what that implies. It's just where the pointer is, unless there's something to hold on
   * to within a few pixels, and then it's exactly there: no grid, and no jump that doesn't leave a constraint. Lands on
   * things first, then on the angles a line can make from where it started, then lines up with points.
   */
  private makeSnap(sx: number, sy: number, from?: V2, ignore?: string): Snap {
    const raw = this.local(sx, sy);
    if (this.free || !snapsOn()) return { p: raw };
    const px = this.camera.worldPerPixel;
    const away = (p: V2) => {
      const s = this.screen(p);
      return Math.hypot(s[0] - sx, s[1] - sy);
    };
    const begun = this.begun();
    // Holding on to where the shape begins, or a rectangle to a side of that, would leave nothing of it.
    const flat = (p: V2, q: V2) => {
      const [x, y] = [Math.abs(p[0] - q[0]), Math.abs(p[1] - q[1])];
      return (begun!.box ? Math.min(x, y) : Math.hypot(x, y)) < px * 3;
    };
    const spoils = (p: V2) => !!begun && begun.at.some((q) => flat(p, q) && !flat(raw, q));
    // A circle's rim is only as far out as it's put, so nothing through its middle says where that is.
    const skip = (e: Ent) => ignore?.split('.')[0] === String(e.id) || (!!begun?.rim && e.type !== 'point' && ((c) => !!c && dist2(c, begun.at[0]) < 1e-6)(closestOnEntity(e, begun.at[0])));

    let best: Snap | null = null;
    let bestD = POINT_HIT;
    const consider = (ref: string, p: V2) => {
      if (ref === ignore || spoils(p)) return;
      const d = away(p);
      if (d < bestD) { bestD = d; best = { p, ref }; }
    };
    consider('origin', [0, 0]);
    for (const e of this.shown()) for (const { ref, p } of this.handles(e)) consider(ref, p);
    if (best) return best;

    // A part's corner, as Onshape snaps to it: what's drawn there stays on it, wherever the part goes.
    const corner = this.partHit(sx, sy, true);
    if (corner && isPartCorner(corner)) {
      const c = this.part!.corners[partIndex(corner)], p = c && toLocal(this.plane, c.p);
      if (p && !spoils(p)) return { p, ref: corner };
    }

    // Middles of lines.
    bestD = POINT_HIT - 1;
    for (const e of this.shown()) {
      if (e.type !== 'line' || skip(e)) continue;
      const m: V2 = [(e.start![0] + e.end![0]) / 2, (e.start![1] + e.end![1]) / 2];
      const d = away(m);
      if (d < bestD && !spoils(m)) { bestD = d; best = { p: m, mid: String(e.id) }; }
    }
    if (best) return best;
    // And of a part's straight edge, which comes along as a link.
    const straight = corner && isPartEdge(corner) ? this.thing(corner) : undefined;
    if (straight?.type === 'line') {
      const m: V2 = [(straight.start![0] + straight.end![0]) / 2, (straight.start![1] + straight.end![1]) / 2];
      if (away(m) < bestD && !spoils(m)) return { p: m, mid: corner! };
    }

    // Where two curves cross.
    bestD = POINT_HIT - 1;
    const close = this.shown().filter((e) => {
      const c = e.type === 'point' || skip(e) ? null : closestOnEntity(e, raw);
      return !!c && away(c) < POINT_HIT;
    });
    close.forEach((a, i) => close.slice(i + 1).forEach((b) => {
      for (const p of crossings(a, b)) {
        const d = away(p);
        if (d < bestD && !spoils(p)) { bestD = d; best = { p, edge: String(a.id), cross: String(b.id) }; }
      }
    }));
    if (best) return best;

    const ways = from ? this.waysFrom(from, ignore) : [];
    /** A curve's own end, or another point, is what's meant right beside it: anything else would miss it by too little to see. */
    const orPoint = (hit: Snap): Snap => {
      let near = POINT_HIT, at: Snap | null = null;
      const h = this.screen(hit.p);
      for (const e of this.shown()) for (const { ref, p } of this.handles(e)) {
        if (ref === ignore || spoils(p)) continue;
        const q = this.screen(p), d = Math.hypot(q[0] - h[0], q[1] - h[1]);
        if (d < near) { near = d; at = { p, ref }; }
      }
      return at ?? hit;
    };

    if (from) {
      // The point on a curve where a line from here would just touch it.
      bestD = 9;
      for (const e of this.shown()) {
        if ((e.type !== 'circle' && e.type !== 'arc') || skip(e)) continue;
        const c = e.center!, r = e.radius!;
        const d = dist2(from, c);
        if (d <= r + 1e-9) continue;
        const base = angleOf(c, from), off = Math.acos(r / d);
        for (const a of [base + off, base - off]) {
          const t: V2 = [c[0] + r * Math.cos(a), c[1] + r * Math.sin(a)];
          const near = closestOnEntity(e, t);
          if (!near || dist2(near, t) > 1e-6) continue;
          const dd = away(t);
          if (dd < bestD) { bestD = dd; best = { p: t, edge: String(e.id), tangent: String(e.id) }; }
        }
      }
      if (best) return best;
    }

    let edgeD = EDGE_HIT;
    for (const e of this.shown()) {
      if (skip(e)) continue;
      const c = closestOnEntity(e, raw);
      if (!c) continue;
      const d = away(c);
      if (d < edgeD && !spoils(c)) { edgeD = d; best = { p: c, edge: String(e.id) }; }
    }
    // The way it goes and what it comes by both pull. Where they meet is best, and otherwise the one nearer the pointer.
    const lateral = (dir: V2) => {
      const t = (raw[0] - from![0]) * dir[0] + (raw[1] - from![1]) * dir[1];
      return { t, d: away([from![0] + dir[0] * t, from![1] + dir[1] * t]) };
    };
    const wayD = Math.min(8, ...ways.map((w) => lateral(w.dir)).filter(({ t }) => Math.abs(t) >= px * 14).map(({ d }) => d));
    const wayWins = (d: number) => wayD < 8 && wayD < d;
    /** Level, upright or square to where it came from, exactly where that meets the curve. */
    const meeting = (curve: Ent | undefined, edge: string): Snap | null => {
      if (!from || !curve) return null;
      const far = dist2(from, raw) + px * 40;
      let nearest = 9, met: Snap | null = null;
      for (const { dir, tag } of ways) {
        const ray = { id: -1, type: 'line', start: from, end: [from[0] + dir[0] * far, from[1] + dir[1] * far] } as Ent;
        const back = { ...ray, end: [from[0] - dir[0] * far, from[1] - dir[1] * far] } as Ent;
        for (const p of [...crossings(ray, curve), ...crossings(back, curve)]) {
          const d = away(p);
          if (d < nearest - 1e-3 && dist2(p, from) > px * 14) { nearest = d; met = { p, edge, ...tag }; }
        }
      }
      return met;
    };
    if (best) {
      const hit: Snap = best;
      // The top, bottom, left and right of a circle are what's meant close by: a level line from just beside one would
      // miss touching the circle by too little to see.
      const round = hit.edge ? this.entity(Number(hit.edge)) : undefined;
      if (round?.type === 'circle' || round?.type === 'arc') {
        for (const [x, y] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const q: V2 = [round.center![0] + round.radius! * x, round.center![1] + round.radius! * y];
          const on = away(q) < 9 && closestOnEntity(round, q);
          if (on && dist2(on, q) < 1e-6) return orPoint({ p: q, edge: hit.edge, [x ? 'alignY' : 'alignX']: `${hit.edge}.center` });
        }
      }
      // Coming off a line at a right angle to this one is what's usually meant, near its foot.
      const line = from && hit.edge ? this.entity(Number(hit.edge)) : undefined;
      if (from && line?.type === 'line') {
        const u: V2 = [line.end![0] - line.start![0], line.end![1] - line.start![1]];
        const t = ((from[0] - line.start![0]) * u[0] + (from[1] - line.start![1]) * u[1]) / (u[0] * u[0] + u[1] * u[1]);
        const foot: V2 = [line.start![0] + u[0] * t, line.start![1] + u[1] * t];
        if (t >= 0 && t <= 1 && away(foot) < 9 && dist2(foot, from) > px * 8) return orPoint({ p: foot, edge: hit.edge, perp: hit.edge, corner: { at: foot, along: u } });
      }
      const met = hit.edge ? meeting(this.entity(Number(hit.edge)), hit.edge) : null;
      if (met) return orPoint(met);
      if (!wayWins(edgeD)) return orPoint(hit);
    }

    // An edge of a part, as its corners: what's drawn there stays on it, wherever the part goes.
    const side = corner && isPartEdge(corner) ? this.onPartEdge(corner, raw) : null;
    const through = side && begun?.rim ? this.onPartEdge(corner!, begun.at[0]) : null;
    if (side && away(side) < POINT_HIT && !(through && dist2(through, begun!.at[0]) < 1e-6)) {
      const met = meeting(this.thing(corner!), corner!);
      if (met) return met;
      if (!wayWins(away(side)) && !spoils(side)) return { p: side, edge: corner! };
    }

    const others: { ref: string; p: V2 }[] = [{ ref: 'origin', p: [0, 0] }];
    for (const e of this.shown()) if (!skip(e)) others.push(...this.handles(e).filter((q) => q.ref !== ignore));
    const align = 6 * px;
    if (from) {
      const MAGNET = 8;
      const relative = ways.filter((w) => !w.tag.h && !w.tag.v);
      let pick: { dir: V2; tag: Partial<Snap>; t: number } | null = null;
      let pickD = MAGNET;
      for (const c of ways) {
        const { t, d } = lateral(c.dir);
        if (Math.abs(t) < px * 14) continue;
        // A true right angle reads as one even when it also happens to be horizontal or vertical.
        if (d < pickD - 1e-3 || (pick && d <= pickD + 1e-3 && !pick.tag.h && !pick.tag.v && (c.tag.h || c.tag.v))) {
          pickD = d;
          pick = { ...c, t };
        }
      }
      if (pick) {
        const out: Snap = { p: [from[0] + pick.dir[0] * pick.t, from[1] + pick.dir[1] * pick.t], ...pick.tag };
        // A level line ends right above or below another point, and an upright one level with it.
        const along = out.h ? 0 : out.v ? 1 : null;
        if (along !== null) {
          let near = align;
          for (const o of others) {
            const d = Math.abs(raw[along] - o.p[along]);
            if (d >= near || Math.abs(o.p[along] - from[along]) < px * 14) continue;
            near = d;
            out.p[along] = o.p[along];
            out[along ? 'alignY' : 'alignX'] = o.ref;
          }
        }
        if ((out.h || out.v) && !out.corner) {
          for (const r of relative) {
            if (r.tag.corner && Math.abs(r.dir[0] * pick.dir[1] - r.dir[1] * pick.dir[0]) < 1e-6) out.corner = r.tag.corner;
          }
        }
        return out;
      }
    }

    // Lining up with other points, and with the origin, which is the same as landing on an axis.
    const snap: Snap = { p: [...raw] as V2 };
    // For a circle's rim that would say nothing.
    if (begun?.rim) return snap;
    let dx = align, dy = align;
    for (const o of others) {
      if (Math.abs(raw[0] - o.p[0]) < dx) { dx = Math.abs(raw[0] - o.p[0]); snap.p[0] = o.p[0]; snap.alignX = o.ref; }
      if (Math.abs(raw[1] - o.p[1]) < dy) { dy = Math.abs(raw[1] - o.p[1]); snap.p[1] = o.p[1]; snap.alignY = o.ref; }
    }
    // Lined up both ways with where it begins, it would be there. The nearer of the two is what's meant, unless even that leaves nothing.
    if (spoils(snap.p) && snap.alignX && snap.alignY) {
      if (dx > dy) { snap.p[0] = raw[0]; delete snap.alignX; } else { snap.p[1] = raw[1]; delete snap.alignY; }
    }
    return spoils(snap.p) ? { p: raw } : snap;
  }

  /** Where what's being drawn begins, which its next point has to be off: beside it both ways for a rectangle. `rim` when that point only says how big a circle is. */
  private begun(): { at: V2[]; box?: boolean; rim?: boolean } | null {
    const d = this.draft;
    switch (d?.kind) {
      case 'line': case 'arc-tangent': return { at: [d.start] };
      case 'rect': return { at: [d.a], box: true };
      case 'rect-center': return { at: [d.c], box: true };
      case 'circle': return { at: [d.c], rim: true };
      case 'polygon': case 'arc-center': return { at: [d.c] };
      case 'arc': return { at: d.b ? [d.a, d.b] : [d.a] };
      case 'slot': return { at: d.b ? [d.a, d.b] : [d.a] };
      case 'ellipse': return { at: [d.c] };
      case 'circle-3pt': return { at: d.pts };
      case 'spline': return { at: d.pts.slice(-1) };
    }
    return null;
  }

  /** The ways a line can go from here that say something: level, upright, and as what it comes off lies. */
  private waysFrom(from: V2, ignore?: string): { dir: V2; tag: Partial<Snap> }[] {
    const ways: { dir: V2; tag: Partial<Snap> }[] = [{ dir: [1, 0], tag: { h: true } }, { dir: [0, 1], tag: { v: true } }];
    for (const e of this.connectedAt(from, ignore)) {
      if (e.type === 'line') {
        const a = dist2(e.start!, from) < dist2(e.end!, from) ? e.end! : e.start!;
        const len = dist2(a, from) || 1;
        const u: V2 = [(from[0] - a[0]) / len, (from[1] - a[1]) / len];
        ways.push({ dir: [-u[1], u[0]], tag: { perp: String(e.id), corner: { at: from, along: u } } });
        ways.push({ dir: u, tag: { para: String(e.id) } });
      } else if (e.type === 'arc') {
        const a = angleOf(e.center!, from);
        ways.push({ dir: [-Math.sin(a), Math.cos(a)], tag: { tangent: String(e.id) } });
      }
    }
    return ways;
  }

  /** The point on a part's edge closest to one in the sketch, seen square to the sketch. None on an edge that only goes into it. */
  private onPartEdge(ref: string, to: V2): V2 | null {
    let best: V2 | null = null;
    for (const piece of this.part ? wholePts(this.part, partIndex(ref)) : []) for (let i = 1, pts = piece.map((p) => toLocal(this.plane, p)); i < pts.length; i++) {
      const [a, b] = [pts[i - 1], pts[i]], u: V2 = [b[0] - a[0], b[1] - a[1]], n = u[0] * u[0] + u[1] * u[1];
      if (n < 1e-12) continue;
      const t = Math.max(0, Math.min(1, ((to[0] - a[0]) * u[0] + (to[1] - a[1]) * u[1]) / n));
      const p: V2 = [a[0] + u[0] * t, a[1] + u[1] * t];
      if (!best || dist2(p, to) < dist2(best, to)) best = p;
    }
    return best;
  }

  /** Lines and arcs that end at a point. */
  private connectedAt(p: V2, ignore?: string): Ent[] {
    const tol = this.camera.worldPerPixel * 1.5;
    return this.shown().filter((e) => {
      if (ignore?.split('.')[0] === String(e.id) || (e.type !== 'line' && e.type !== 'arc')) return false;
      return dist2(e.start!, p) < tol || dist2(e.end!, p) < tol;
    });
  }

  setPart(g: PartGeometry | null) {
    this.part = g;
    this.invalidate();
    void this.enqueue(async () => {
      const face = this.faceOn();
      this.holes = g && face ? holesOf(g.edges, face) : [];
      if (this.featureId === null) return;
      // An area that already went over a hole when the sketch was opened was meant to, or its rim was deleted.
      this.taken = new Set(this.holes.filter((h) => runsThrough(this.regions, this.rim(h))).map(String));
    });
  }

  /** Set where a feature is made from this sketch already, whose areas then stay as they are. */
  inUse = false;
  /** The holes of the face this is on, as its edges' numbers, and those that have been brought in once, or left out. */
  private holes: number[][] = [];
  private taken = new Set<string>();
  private faceOn(): string | null {
    const p = this.placement as { on_face?: unknown; on_plane?: unknown } | null;
    const on = p?.on_face ?? p?.on_plane;
    return typeof on === 'string' ? on : null;
  }
  private rim = (hole: number[]): V2[] => hole.flatMap((i) => this.part!.edges[i].pts.map((p) => toLocal(this.plane, p)));

  /**
   * After each change, the rim of a hole that a closed area goes over is brought in, as Onshape does, so the area leaves
   * the hole out and the hole can be picked by itself.
   */
  private async bringRims() {
    await this.refreshRegions();
    if (this.inUse || !this.part) return;
    for (const hole of this.holes) {
      const key = String(hole);
      if (this.taken.has(key) || !runsThrough(this.regions, this.rim(hole))) continue;
      this.taken.add(key);
      const kept = this.snapshot(), areas = this.regions.length;
      for (const i of hole) this.linkTo(`pe${i}`, this.data, false);
      this.stampIds();
      const res = await this.solve();
      if (res.ok) await this.refreshRegions();
      if (res.ok && this.regions.length > areas) continue;
      this.restore(kept);
      await this.solve();
      await this.refreshRegions();
    }
  }

  /** A part's corner or edge under the pointer, if it can be seen there. A corner is an end of an edge close by. */
  private partHit(sx: number, sy: number, anyTool = false): string | null {
    const tool = this.tool[0](), taking = tool === 'dimension' || tool === 'offset' || tool === 'use' || !!this.constraintTool[0]();
    if ((!anyTool && !taking && tool !== 'select') || !this.part || !this.pickModel) return null;
    // Drawing pulls to edges from as far off as to the sketch's own points, and a tool that waits for one nearly so.
    // Selecting takes what's under the pointer.
    const reach = anyTool ? POINT_HIT : taking ? EDGE_HIT : 0;
    const h = reach && this.edgeNear ? this.edgeNear(sx, sy, reach) : ((q) => (q?.kind === 'edge' ? q.id : null))(this.pickModel(sx, sy));
    const e = h !== null ? this.part.edges[h] : null;
    if (!e || !e.pts.length) return null;
    if (!e.closed && tool !== 'offset' && tool !== 'use' && !this.wantsCurves()) {
      for (const p of [e.start, e.end]) {
        const q = this.camera.project(p);
        const corner = Math.hypot(q[0] - sx, q[1] - sy) < POINT_HIT ? cornerOf(this.part, p) : null;
        if (corner !== null) return `pv${corner}`;
      }
    }
    // The pieces of one circle go by the first of them.
    return `pe${e.whole[0]}`;
  }

  /** A constraint that only lines and curves can have, so a click by an end means what ends there. */
  private wantsCurves = () => ['parallel', 'perpendicular', 'equal'].includes(this.constraintTool[0]() ?? '');

  /** The middle of a part's hole or round edge under the pointer, for a tool that measures or ties to it, if its rim is in sight. */
  private middleHit(sx: number, sy: number): string | null {
    const g = this.part, tool = this.constraintTool[0]() ?? this.tool[0]();
    if (!g || !this.edgeNear || !['dimension', 'coincident', 'concentric', 'horizontal', 'vertical', 'midpoint', 'symmetric'].includes(tool)) return null;
    let best: string | null = null, bestD = POINT_HIT;
    g.edges.forEach((e, i) => {
      if (e.curve !== 'circle' || !e.center || e.whole[0] !== i || !e.pts.length) return;
      const q = this.camera.project(e.center), d = Math.hypot(q[0] - sx, q[1] - sy);
      if (d >= bestD || !['circle', 'arc'].includes(this.thing(`pe${i}`)?.type ?? '')) return;
      const [x, y] = this.camera.project(e.pts[Math.floor(e.pts.length / 2)]), seen = this.edgeNear!(x, y, 3);
      if (seen === null || !e.whole.includes(seen)) return;
      bestD = d;
      best = `pe${i}.center`;
    });
    return best;
  }

  /** What's under the pointer: a dimension or glyph, then a point, then an edge. */
  hit(sx: number, sy: number): string | null {
    const on = (l: LabelRect) => sx >= l.x && sx <= l.x + l.w && sy >= l.y && sy <= l.y + l.h;
    // A size's label comes before the small signs beside it, which it's drawn over.
    const label = this.labels.find((l) => 'text' in l && on(l));
    if (label) return label.key;
    // A sign is there to be selected, so only for that, and not where a curve or an edge runs right under it.
    const sign = this.tool[0]() === 'select' && !this.constraintTool[0]() ? this.labels.find((l) => !('text' in l) && on(l)) : undefined;
    if (!sign) return this.hitDrawn(sx, sy);
    const h = this.hitDrawn(sx, sy, 3);
    return h && h !== 'x_axis' && h !== 'y_axis' && !this.textOf(Number(h)) ? h : sign.key;
  }

  private hitDrawn(sx: number, sy: number, within = Infinity): string | null {
    let best: string | null = null;
    let bestD = Math.min(POINT_HIT, within);
    const consider = (ref: string, p: V2) => {
      const s = this.screen(p);
      const d = Math.hypot(s[0] - sx, s[1] - sy);
      if (d < bestD) { bestD = d; best = ref; }
    };
    // Centers are made one with each other by their circles, so the end of an arc means the arc.
    const round = this.constraintTool[0]() === 'concentric';
    if (!this.wantsCurves()) for (const e of this.shown()) for (const { ref, p } of this.handles(e)) if (!round || drawn(e).type !== 'arc' || ref.endsWith('.center')) consider(ref, p);
    if (!this.wantsCurves()) consider('origin', [0, 0]);
    if (best) return best;
    // The sketch's own points come first, then a part's corners, then the sketch's curves, then a part's edges.
    const part = this.partHit(sx, sy) ?? this.middleHit(sx, sy);
    if (part && (isPartCorner(part) || part.includes('.'))) return part;
    let edgeD = Math.min(EDGE_HIT, within);
    const raw = this.local(sx, sy);
    for (const e of this.shown()) {
      if (e.type === 'point') continue;
      const c = closestOnEntity(e, raw);
      if (!c) continue;
      const s = this.screen(c);
      const d = Math.hypot(s[0] - sx, s[1] - sy);
      if (d < edgeD) { edgeD = d; best = String(e.id); }
    }
    if (best) return best;
    // A text is picked anywhere in its box, as its letters are too thin to aim at.
    for (const t of this.texts()) {
      const b = this.textBox(t);
      if (b && sx >= b.x0 - 3 && sx <= b.x1 + 3 && sy >= b.y0 - 3 && sy <= b.y1 + 3) return String(t.id);
    }
    if (part) return part;
    const k = this.camera.worldPerPixel * 5;
    if (Math.abs(raw[0]) < k) return 'y_axis';
    if (Math.abs(raw[1]) < k) return 'x_axis';
    return null;
  }

  private snapCons(ref: string, snap: Snap): Omit<Con, 'id'>[] {
    const out: Omit<Con, 'id'>[] = [];
    if (snap.ref) out.push({ type: 'coincident', a: ref, b: snap.ref });
    else if (snap.mid) out.push({ type: 'midpoint', point: ref, line: snap.mid });
    else if (snap.edge) out.push({ type: 'coincident', a: ref, b: snap.edge });
    if (snap.cross) out.push({ type: 'coincident', a: ref, b: snap.cross });
    if (snap.alignX) out.push({ type: 'vertical', a: ref, b: snap.alignX });
    if (snap.alignY) out.push({ type: 'horizontal', a: ref, b: snap.alignY });
    return out;
  }

  private newEnt(e: Omit<Ent, 'id'>): Ent {
    const made = { ...e, id: this.nextEntity++ } as unknown as Ent;
    if (this.constructing[0]() && e.type !== 'point') made.construction = true;
    return made;
  }

  /** What a line's end, snapped to a direction, says about the line. */
  private directionCons(id: number, end: Snap): Omit<Con, 'id'>[] {
    const out: Omit<Con, 'id'>[] = [];
    if (end.h) out.push({ type: 'horizontal', a: `${id}` });
    if (end.v) out.push({ type: 'vertical', a: `${id}` });
    if (end.perp) out.push({ type: 'perpendicular', a: `${id}`, b: end.perp });
    if (end.para) out.push({ type: 'parallel', a: `${id}`, b: end.para });
    if (end.tangent) out.push({ type: 'tangent', a: `${id}`, b: end.tangent });
    return out;
  }

  /** The middle of a line, and the way out from it: up, or to the left of an upright one. */
  private beside(a: V2, b: V2) {
    const len = dist2(a, b) || 1;
    let out: V2 = [-(b[1] - a[1]) / len, (b[0] - a[0]) / len];
    if (out[1] < -1e-9 || (Math.abs(out[1]) <= 1e-9 && out[0] > 0)) out = [-out[0], -out[1]];
    return { at: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] as V2, out };
  }

  /**
   * Opens boxes for the sizes of what was just drawn, as Onshape does. They wait for a number to be typed, and the first
   * one takes it. `hold` is the point that was clicked first, which stays where it is as the rest takes its size.
   */
  private offerSizes(added: Promise<boolean>, hold: string, items: Omit<Size, 'text'>[]) {
    const mine: Sizing = { items: items.map((x) => ({ ...x, text: '' })), hold, begun: null };
    this.sizing[1](mine);
    this.placeSizes();
    void added.then((ok) => { if (!ok && this.sizing[0]()?.items[0].con === mine.items[0].con) this.sizing[1](null); });
  }

  /** Puts the boxes beside what they size, wherever the view has it now. */
  placeSizes() {
    const s = this.sizing[0]();
    if (!s) return;
    const spots = s.items.map(({ at, out }): [number, number] => {
      const p = this.screen(at), q = this.screen([at[0] + out[0] * this.camera.worldPerPixel * 50, at[1] + out[1] * this.camera.worldPerPixel * 50]);
      const n = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1, u = [(q[0] - p[0]) / n, (q[1] - p[1]) / n];
      const far = 10 + 34 * Math.abs(u[0]) + 13 * Math.abs(u[1]);
      return [Math.round(p[0] + u[0] * far), Math.round(p[1] + u[1] * far)];
    });
    if (String(spots) !== String(this.sizeSpots[0]())) this.sizeSpots[1](spots);
  }

  /** A number was begun with this key. It goes to the first size of what was drawn last, or of what's being drawn, which ends at the pointer. */
  beginSize(key: string): boolean {
    if (!this.sizing[0]() && this.draft && this.pointer) this.commitAt(...this.pointer);
    const s = this.sizing[0]();
    if (!s) return false;
    this.sizing[1]({ ...s, items: s.items.map((x, i) => (i ? x : { ...x, text: key })), begun: 0 });
    this.invalidate();
    return true;
  }
  /** Goes to one of the sizes. */
  focusSize(i: number) {
    const s = this.sizing[0]();
    if (s && s.begun !== i) this.sizing[1]({ ...s, begun: i });
  }
  typeSize(i: number, text: string) {
    const s = this.sizing[0]();
    // The boxes read what they have themselves, so nothing has to be drawn again.
    if (s) s.items[i].text = text;
  }

  /** Makes dimensions of the sizes that were typed. One that can't be is left open. */
  async setSizes() {
    const s = this.sizing[0]();
    this.sizing[1](null);
    if (!s) return;
    for (const x of s.items) {
      const typed = numberOr(x.text);
      if (typed === '') continue;
      const con = { ...x.con, id: this.nextConstraint++, value: typeof typed === 'number' ? Math.abs(typed) : typed } as Con;
      const ok = await this.change((d) => d.constraints.push(con), { hold: [s.hold], refuseRedundant: `The ${x.label.toLowerCase()} is already set by other constraints.` });
      if (!ok && this.clash[0]()) break;
      if (!ok) {
        const left = s.items.slice(s.items.indexOf(x));
        if (!this.sizing[0]() && this.data.entities.some((e) => s.hold.split('.')[0] === String(e.id))) this.sizing[1]({ ...s, items: left, begun: 0 });
        break;
      }
    }
    // A chain of lines goes on from where the last one now ends.
    if (this.draft?.kind === 'line' && this.draft.chain) {
      const p = this.pointAt(this.draft.chain);
      if (p) this.draft = { ...this.draft, start: [...p] as V2, snap: { p: [...p] as V2 } };
    }
    this.invalidate();
  }

  /** Finishes what's being drawn with its last point here, if it only needs that one. */
  private commitAt(sx: number, sy: number) {
    const d = this.draft;
    switch (d?.kind) {
      case 'line': return this.commitLine(this.makeSnap(sx, sy, d.start));
      case 'rect': return this.commitRect(this.makeSnap(sx, sy));
      case 'circle': return this.commitCircle(this.makeSnap(sx, sy));
      case 'rect-center': return this.commitRectCenter(this.makeSnap(sx, sy));
      case 'polygon': return this.commitPolygon(this.makeSnap(sx, sy));
      case 'arc': return d.b && this.commitArc(this.makeSnap(sx, sy).p);
      case 'ellipse': return d.m && this.commitEllipse(this.makeSnap(sx, sy));
      case 'arc-center': return d.s && this.commitArcCenter(this.makeSnap(sx, sy));
      case 'slot': return d.b && this.commitSlot(this.makeSnap(sx, sy).p);
    }
  }

  /**
   * A line that starts or ends on a circle and all but touches it there is meant to be tangent. Left as it is, it would cut
   * a sliver off the circle, too thin to see, and leave a kink in what's extruded that a fillet can't get past.
   */
  private touching(line: Ent, from?: string, to?: string): Omit<Con, 'id'>[] {
    const len = dist2(line.start!, line.end!);
    const u: V2 = [(line.end![0] - line.start![0]) / len, (line.end![1] - line.start![1]) / len];
    const out: Omit<Con, 'id'>[] = [];
    for (const [edge, p] of [[from, line.start!], [to, line.end!]] as [string | undefined, V2][]) {
      const e = edge ? this.entity(Number(edge)) : undefined;
      if ((e?.type !== 'circle' && e?.type !== 'arc') || out.some((c) => c.b === edge)) continue;
      const slant = Math.abs(u[0] * (p[0] - e.center![0]) + u[1] * (p[1] - e.center![1])) / e.radius!;
      // Either next to no angle, or a gap no wider than the lines are drawn.
      const gap = e.radius! * (1 - Math.sqrt(Math.max(0, 1 - slant * slant)));
      if (slant < Math.sin((3 * Math.PI) / 180) || gap < this.camera.worldPerPixel * 1.5) out.push({ type: 'tangent', a: `${line.id}`, b: edge });
    }
    return out;
  }

  private commitLine(end: Snap) {
    const d = this.draft;
    if (d?.kind !== 'line') return;
    if (dist2(d.start, end.p) < this.camera.worldPerPixel * 3) return;
    const e = this.newEnt({ type: 'line', start: [...d.start] as V2, end: [...end.p] as V2 });
    const hard = d.chain ? [{ type: 'coincident', a: `${e.id}.start`, b: d.chain }] : this.snapCons(`${e.id}.start`, d.snap);
    const soft = [...this.snapCons(`${e.id}.end`, end), ...this.touching(e, d.chain ? undefined : d.snap.edge, end.tangent ? undefined : end.edge), ...this.directionCons(e.id, end)];
    const len = dist2(d.start, end.p);
    this.offerSizes(this.addDrawn([e], hard, soft), `${e.id}.start`, [{ con: { type: 'distance', a: `${e.id}` }, label: 'Length', now: len, ...this.beside(d.start, end.p) }]);
    // Landing on an existing point finishes the chain, as it usually closes a loop.
    this.draft = end.ref && end.ref !== 'origin' ? null : { kind: 'line', start: end.p, snap: { p: end.p }, chain: `${e.id}.end`, pressed: null };
  }

  private commitRect(b: Snap) {
    const d = this.draft;
    if (d?.kind !== 'rect') return;
    const x0 = Math.min(d.a[0], b.p[0]), x1 = Math.max(d.a[0], b.p[0]);
    const y0 = Math.min(d.a[1], b.p[1]), y1 = Math.max(d.a[1], b.p[1]);
    if (x1 - x0 < 1e-6 || y1 - y0 < 1e-6) return;
    const corners: V2[] = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
    const ents = corners.map((c, i) => this.newEnt({ type: 'line', start: c, end: corners[(i + 1) % 4] }));
    const hard: Omit<Con, 'id'>[] = ents.map((e, i) => ({ type: 'coincident', a: `${e.id}.end`, b: `${ents[(i + 1) % 4].id}.start` }));
    ents.forEach((e, i) => hard.push({ type: i % 2 ? 'vertical' : 'horizontal', a: `${e.id}` }));
    const which = (p: V2) => corners.findIndex((c) => c[0] === p[0] && c[1] === p[1]);
    const soft: Omit<Con, 'id'>[] = [];
    const ia = which(d.a), ib = which(b.p);
    if (ia >= 0) soft.push(...this.snapCons(`${ents[ia].id}.start`, d.snap));
    if (ib >= 0) soft.push(...this.snapCons(`${ents[ib].id}.start`, b));
    this.offerSizes(this.addDrawn(ents, hard, soft), `${ents[Math.max(0, ia)].id}.start`, this.rectSizes(ents, corners));
    this.draft = null;
  }

  /** A rectangle's width and height, from its bottom and its right side. */
  private rectSizes(ents: Ent[], [a, , c]: V2[]): Omit<Size, 'text'>[] {
    return [
      { con: { type: 'distance', a: `${ents[2].id}` }, label: 'Width', now: c[0] - a[0], at: [(a[0] + c[0]) / 2, c[1]], out: [0, 1] },
      { con: { type: 'distance', a: `${ents[1].id}` }, label: 'Height', now: c[1] - a[1], at: [c[0], (a[1] + c[1]) / 2], out: [1, 0] },
    ];
  }

  /** A circle's or an arc's one size, its box out from this point on it. */
  private roundSize(e: Ent, type: 'diameter' | 'radius', way: number): Omit<Size, 'text'>[] {
    const out: V2 = [Math.cos(way), Math.sin(way)], r = e.radius!;
    return [{ con: { type, of: `${e.id}` }, label: type === 'radius' ? 'Radius' : 'Diameter', now: type === 'radius' ? r : r * 2, at: [e.center![0] + out[0] * r, e.center![1] + out[1] * r], out }];
  }
  private arcSize(e: Ent) {
    const from = angleOf(e.center!, e.start!);
    return this.roundSize(e, 'radius', from + ccw(from, angleOf(e.center!, e.end!)) / 2);
  }

  private commitCircle(b: Snap) {
    const d = this.draft;
    if (d?.kind !== 'circle') return;
    const r = dist2(d.c, b.p);
    if (r < 1e-6) return;
    const e = this.newEnt({ type: 'circle', center: [...d.c] as V2, radius: r });
    this.offerSizes(this.addDrawn([e], [], this.snapCons(`${e.id}.center`, d.snap)), `${e.id}.center`, this.roundSize(e, 'diameter', Math.PI / 4));
    this.draft = null;
  }

  private commitRectCenter(b: Snap) {
    const d = this.draft;
    if (d?.kind !== 'rect-center') return;
    const w = Math.abs(b.p[0] - d.c[0]), h = Math.abs(b.p[1] - d.c[1]);
    if (w < 1e-6 || h < 1e-6) return;
    const [cx, cy] = d.c;
    const corners: V2[] = [[cx - w, cy - h], [cx + w, cy - h], [cx + w, cy + h], [cx - w, cy + h]];
    const ents = corners.map((c, i) => this.newEnt({ type: 'line', start: c, end: corners[(i + 1) % 4] }));
    const center = { ...this.newEnt({ type: 'point', at: [cx, cy] as V2 }), construction: true };
    const across = { ...this.newEnt({ type: 'line', start: corners[0], end: corners[2] }), construction: true };
    const down = { ...this.newEnt({ type: 'line', start: corners[1], end: corners[3] }), construction: true };
    const hard: Omit<Con, 'id'>[] = ents.map((e, i) => ({ type: 'coincident', a: `${e.id}.end`, b: `${ents[(i + 1) % 4].id}.start` }));
    ents.forEach((e, i) => hard.push({ type: i % 2 ? 'vertical' : 'horizontal', a: `${e.id}` }));
    hard.push(
      { type: 'coincident', a: `${across.id}.start`, b: `${ents[0].id}.start` },
      { type: 'coincident', a: `${across.id}.end`, b: `${ents[2].id}.start` },
      { type: 'coincident', a: `${down.id}.start`, b: `${ents[1].id}.start` },
      { type: 'coincident', a: `${down.id}.end`, b: `${ents[3].id}.start` },
      { type: 'midpoint', point: `${center.id}`, line: `${across.id}` },
    );
    this.offerSizes(this.addDrawn([...ents, across, down, center], hard, this.snapCons(`${center.id}`, d.snap)), `${center.id}`, this.rectSizes(ents, corners));
    this.draft = null;
  }

  /** A slot's outline from its centre line and a point its side passes: two sides and two round ends, with how wide. */
  slotShape(a: V2, b: V2, at: V2) {
    const len = dist2(a, b);
    if (len < 1e-9) return null;
    const d: V2 = [(b[0] - a[0]) / len, (b[1] - a[1]) / len];
    const n: V2 = [-d[1], d[0]];
    const r = Math.abs((at[0] - a[0]) * n[0] + (at[1] - a[1]) * n[1]);
    if (r < 1e-9) return null;
    const off = (p: V2, k: number): V2 => [p[0] + n[0] * r * k, p[1] + n[1] * r * k];
    return { r, n, a1: off(a, 1), a2: off(a, -1), b1: off(b, 1), b2: off(b, -1) };
  }

  /**
   * Onshape's straight slot: a construction centre line, two sides and two round ends, tangent where they meet, the ends
   * the same size and centred on the line's ends, so it stays a slot when it's dragged or dimensioned.
   */
  private commitSlot(at: V2) {
    const d = this.draft;
    if (d?.kind !== 'slot' || !d.b) return;
    const shape = this.slotShape(d.a, d.b, at);
    if (!shape) return;
    const { r, a1, a2, b1, b2 } = shape;
    const centre = { ...this.newEnt({ type: 'line', start: [...d.a] as V2, end: [...d.b] as V2 }), construction: true };
    const side1 = this.newEnt({ type: 'line', start: a1, end: b1 });
    const endB = this.newEnt({ type: 'arc', center: [...d.b] as V2, radius: r, start: b2, end: b1 });
    const side2 = this.newEnt({ type: 'line', start: b2, end: a2 });
    const endA = this.newEnt({ type: 'arc', center: [...d.a] as V2, radius: r, start: a1, end: a2 });
    const hard: Omit<Con, 'id'>[] = [
      { type: 'coincident', a: `${side1.id}.start`, b: `${endA.id}.start` },
      { type: 'coincident', a: `${side1.id}.end`, b: `${endB.id}.end` },
      { type: 'coincident', a: `${side2.id}.start`, b: `${endB.id}.start` },
      { type: 'coincident', a: `${side2.id}.end`, b: `${endA.id}.end` },
      { type: 'coincident', a: `${endA.id}.center`, b: `${centre.id}.start` },
      { type: 'coincident', a: `${endB.id}.center`, b: `${centre.id}.end` },
      { type: 'tangent', a: `${side1.id}`, b: `${endA.id}` },
      { type: 'tangent', a: `${side1.id}`, b: `${endB.id}` },
      { type: 'tangent', a: `${side2.id}`, b: `${endA.id}` },
      { type: 'tangent', a: `${side2.id}`, b: `${endB.id}` },
      { type: 'equal', a: `${endA.id}`, b: `${endB.id}` },
    ];
    const soft = [...this.snapCons(`${centre.id}.start`, d.snap), ...this.snapCons(`${centre.id}.end`, d.bSnap!), ...this.directionCons(centre.id, d.bSnap!)];
    const beside = this.beside(d.a, d.b), len = dist2(d.a, d.b);
    const along: V2 = [(d.b[0] - d.a[0]) / len, (d.b[1] - d.a[1]) / len];
    this.offerSizes(this.addDrawn([centre, side1, endB, side2, endA], hard, soft), `${centre.id}.start`, [
      { con: { type: 'distance', a: `${centre.id}` }, label: 'Length', now: len, at: [beside.at[0] + beside.out[0] * r, beside.at[1] + beside.out[1] * r], out: beside.out },
      { con: { type: 'diameter', of: `${endB.id}` }, label: 'Width', now: r * 2, at: [d.b[0] + along[0] * r, d.b[1] + along[1] * r], out: along },
    ]);
    this.draft = null;
  }

  /** A regular polygon's corners, from its centre and one corner. */
  polygonCorners(c: V2, corner: V2, sides: number): V2[] {
    const r = dist2(c, corner);
    const t0 = angleOf(c, corner);
    return Array.from({ length: sides }, (_, i) => [c[0] + r * Math.cos(t0 + (2 * Math.PI * i) / sides), c[1] + r * Math.sin(t0 + (2 * Math.PI * i) / sides)] as V2);
  }

  /**
   * Onshape's inscribed polygon: its sides equal and its corners on a construction circle, so it stays regular, and
   * turns, grows and moves as a whole.
   */
  private commitPolygon(corner: Snap) {
    const d = this.draft;
    if (d?.kind !== 'polygon') return;
    const n = this.polygonSides[0]();
    if (dist2(d.c, corner.p) < this.camera.worldPerPixel * 3) return;
    const pts = this.polygonCorners(d.c, corner.p, n);
    const ring = { ...this.newEnt({ type: 'circle', center: [...d.c] as V2, radius: dist2(d.c, corner.p) }), construction: true };
    const sides = pts.map((p, i) => this.newEnt({ type: 'line', start: p, end: pts[(i + 1) % n] }));
    const hard: Omit<Con, 'id'>[] = sides.map((e, i) => ({ type: 'coincident', a: `${e.id}.end`, b: `${sides[(i + 1) % n].id}.start` }));
    for (const e of sides) hard.push({ type: 'coincident', a: `${e.id}.start`, b: `${ring.id}` });
    for (let i = 1; i < n; i++) hard.push({ type: 'equal', a: `${sides[0].id}`, b: `${sides[i].id}` });
    const soft = [...this.snapCons(`${ring.id}.center`, d.snap), ...this.snapCons(`${sides[0].id}.start`, corner)];
    this.offerSizes(this.addDrawn([ring, ...sides], hard, soft), `${ring.id}.center`, this.roundSize(ring, 'diameter', Math.PI / 4));
    this.draft = null;
  }

  /**
   * Onshape's sketch mirror: click the line to mirror about, then each curve to mirror, or have them selected first. The
   * copies are tied to the originals by symmetric constraints, so they follow when the originals change.
   */
  private mirrorClick(sx: number, sy: number) {
    // A point a spline goes through is as good as the spline.
    const h = this.hit(sx, sy)?.replace(/^(\d+)\.t\d+$/, '$1');
    if (!h || !/^\d+$/.test(h)) return;
    const id = Number(h);
    const line = this.mirrorLine[0]();
    if (line === null) {
      const e = this.data.entities.find((x) => x.id === id);
      if (e?.type !== 'line') {
        toast('Click a line to mirror about first.');
        return;
      }
      this.mirrorLine[1](id);
      this.selection[1]([String(id)]);
      const pending = this.mirrorPending.filter((x) => x !== id);
      this.mirrorPending = [];
      if (pending.length) void this.mirrorEntities(pending, id);
      this.invalidate();
      return;
    }
    if (id !== line) void this.mirrorEntities([id], line);
  }

  private mirrorEntities(ids: number[], about: number) {
    const flip = this.flipper(about);
    if (!flip) return;
    const ents: Ent[] = [];
    const hard: Omit<Con, 'id'>[] = [];
    const sym = (a: string, b: string) => hard.push({ type: 'symmetric', a, b, about: `${about}` } as any);
    let skipped = 0;
    const splines: { of: number; copy: Ent; from: number; to: number }[] = [];
    for (const id of ids) {
      const e = this.data.entities.find((x) => x.id === id) as any;
      if (!e || isProjected(e)) { skipped++; continue; }
      const keep = e.construction ? { construction: true } : {};
      let c: any = null;
      if (e.type === 'line') {
        c = { ...this.newEnt({ type: 'line', start: flip(e.start), end: flip(e.end) } as any), ...keep };
        sym(`${e.id}.start`, `${c.id}.start`);
        sym(`${e.id}.end`, `${c.id}.end`);
      } else if (e.type === 'circle') {
        c = { ...this.newEnt({ type: 'circle', center: flip(e.center), radius: e.radius } as any), ...keep };
        sym(`${e.id}.center`, `${c.id}.center`);
        hard.push({ type: 'equal', a: `${e.id}`, b: `${c.id}` });
      } else if (e.type === 'arc') {
        // A mirror runs the other way round, so the copy's start is the original's end.
        c = { ...this.newEnt({ type: 'arc', center: flip(e.center), radius: e.radius, start: flip(e.end), end: flip(e.start) } as any), ...keep };
        sym(`${e.id}.center`, `${c.id}.center`);
        sym(`${e.id}.start`, `${c.id}.end`);
        sym(`${e.id}.end`, `${c.id}.start`);
      } else if (isElliptic(e)) {
        const ends = e.type === 'ellipse' ? {} : { start: flip(e.end), end: flip(e.start) };
        c = { ...this.newEnt({ type: e.type, center: flip(e.center), major: flip(e.major), minor: e.minor, ...ends } as any), ...keep };
        sym(`${e.id}.center`, `${c.id}.center`);
        sym(`${e.id}.major`, `${c.id}.major`);
        hard.push({ type: 'equal', a: `${e.id}`, b: `${c.id}` });
        if (e.start) {
          sym(`${e.id}.start`, `${c.id}.end`);
          sym(`${e.id}.end`, `${c.id}.start`);
        }
      } else if (e.type === 'point') {
        c = { ...this.newEnt({ type: 'point', at: flip(e.at) } as any), ...keep };
        sym(`${e.id}`, `${c.id}`);
      } else if (e.type === 'spline' && shapeOf(e)) {
        // The same knots and each control point mirrored: exactly the same curve the other way round.
        const s = shapeOf(e)!, from = hard.length, u = keptAt(e);
        c = { ...this.newEnt({ type: 'spline', points: s.points.map(flip), degree: s.degree, knots: [...s.knots], ...(s.weights ? { weights: [...s.weights] } : {}), ...(s.closed ? { closed: true } : {}), ...(u ? { through_at: [...e.through_at] } : {}) } as any), ...keep };
        const spare = u && !e.closed ? sparesOf(s, u, this.tangentEnds(e.id, this.data)) : [false, false];
        for (const part of [...this.partsOf(e), ...(spare[0] ? ['p1'] : []), ...(spare[1] ? [`p${s.points.length - 2}`] : [])]) sym(`${e.id}.${part}`, `${c.id}.${part}`);
        splines.push({ of: e.id, copy: c, from, to: hard.length });
      } else skipped++;
      // As its original is, whether or not what's drawn next is to be construction.
      if (c && !e.construction) delete c.construction;
      if (c) ents.push(c);
    }
    if (skipped) toast(`${skipped === 1 ? 'One curve' : `${skipped} curves`} couldn’t be mirrored: only lines, arcs, circles, ellipses, splines and points can be.`);
    if (ents.length) return this.addDrawn(ents, hard, [], (cons, d) => {
      for (const { of, copy, from, to } of splines) {
        const round = this.closed(d.entities.find((e) => e.id === of)!), u = this.links.splines[of]?.u;
        // One of them shows, at its start, for them all.
        this.links.hiddenCons.push(...cons.slice(from + 1, to).map((c) => c.id));
        this.links.copies[copy.id] = { of, about };
        if (u) this.links.splines[copy.id] = { u: [...u], pins: {} };
        if (round) this.closeUp(copy, d, 'follows');
      }
    });
  }

  /** Gives a spline's points other names, in all that names one. None for one that's gone, and what was on it goes too. Says how much did. */
  private rename(id: number, d: SketchData, was: number, to: (i: number) => string | null): number {
    const name = new RegExp(`^${id}\\.(start|end|t(\\d+))$`), before = d.constraints.length;
    d.constraints = d.constraints.filter((c) => (['a', 'b', 'of', 'about', 'point', 'line', 'what'] as const).every((k) => {
      const m = name.exec(String(c[k])), now = m && to(m[1] === 'start' ? 0 : m[1] === 'end' ? was - 1 : Number(m[2]));
      if (m && now) c[k] = now;
      return !m || !!now;
    }));
    return before - d.constraints.length;
  }
  private setShape(e: Ent, shape: Shape, u: number[]) {
    delete e.closed;
    Object.assign(e, keptAs(shape, u));
  }
  /** Puts one more point into a spline kept through its points, at a parameter of it. The curve stays as it is. */
  private pointInto(id: number, t: number, d: SketchData): number | null {
    const e = d.entities.find((x) => x.id === id), s = e && shapeOf(e), u = e && keptAt(e), more = s && u && withPoint(s, u, t);
    if (!more) return null;
    const { shape, u: next, k } = more;
    this.rename(id, d, u.length, (i) => keptRef(id, i < k ? i : i + 1, next.length));
    this.setShape(e, shape, next);
    return k;
  }
  /** The spline that's all of the selection, and which of its points if it's one of those. */
  private oneSpline(): { e: Ent; k: number | null } | null {
    const keys = this.selection[0]().filter((k) => !isConstraintKey(k)), m = keys.length === 1 && /^(\d+)(\.(?:start|end|t\d+))?$/.exec(keys[0]);
    const e = m ? this.entity(Number(m[1])) : undefined;
    if (!m || e?.type !== 'spline' || isProjected(e)) return null;
    const k = m[2] ? this.handles(e).findIndex(({ ref }) => ref === keys[0]) : null;
    return k === -1 ? null : { e, k };
  }
  /** Why a spline's points can't be put in or taken out, if they can't. */
  private fixedPoints(id: number): string | null {
    if (this.isOffset(id)) return 'It’s kept as the offset of another curve, so its points are that one’s.';
    return this.linked(id).length > 1 ? 'It’s tied to its mirrored or patterned copies point by point, so points can’t be added or removed any more.' : null;
  }
  /** What a right click on a spline offers for its points: one more here, this one gone, and closing one whose ends meet. */
  splineMenu(sx: number, sy: number): { label: string; run: () => void }[] {
    const one = this.oneSpline();
    if (!one) return [];
    const { e, k } = one, id = e.id, u = this.spots(e), s = shapeOf(e)!, round = this.closed(e), raw = this.local(sx, sy), items: { label: string; run: () => void }[] = [];
    const doing = (edit: (d: SketchData) => string | null | void) => {
      const why = this.fixedPoints(id);
      if (why) return void toast(why);
      let no: string | null | void = null;
      void this.change((d) => { no = this.keepOn(id, d) ? edit(d) : 'It wasn’t drawn through points, so there are none to add or remove.'; }).then((ok) => { if (no) toast(no); if (ok) this.selection[1]([]); });
    };
    if (k === null) items.push({ label: 'Add a point here', run: () => doing((d) => {
      const x = d.entities.find((q) => q.id === id)!;
      return this.pointInto(id, nearestOn(curveOf(x)!, raw).t, d) === null ? 'There’s no room for another point there.' : null;
    }) });
    else if (u.length > (round ? 4 : 2)) items.push({ label: 'Remove this point', run: () => doing((d) => {
      const x = d.entities.find((q) => q.id === id)!, was = keptAt(x)!, less = withoutPoint(shapeOf(x)!, was, k);
      if (!less) return 'The curve can’t do without that point.';
      const m = was.length - 1, n = less.u.length;
      const gone = this.rename(id, d, was.length, (i) => (x.closed && i === m ? (k === 0 ? null : `${id}.start`) : i === k ? null : keptRef(id, i < k ? i : i - 1, n)));
      this.setShape(x, less.shape, less.u);
      if (gone) toast(gone === 1 ? 'The constraint on that point went with it.' : `The ${gone} constraints on that point went with it.`, 'info');
    }) });
    // Its ends dragged onto each other are as near as a hand gets them.
    const [first, last] = [s.points[0], s.points[s.points.length - 1]].map((p) => this.screen(p));
    if (!round && u.length > 3 && Math.hypot(first[0] - last[0], first[1] - last[1]) < 10) items.push({ label: 'Close smoothly', run: () => doing((d) => {
      const x = d.entities.find((q) => q.id === id)!, was = keptAt(x)!, open = shapeOf(x)!, loop = splineRound(was.slice(0, -1).map((t) => splineAt(open, t).p));
      if (!loop) return 'It can’t be closed smoothly.';
      this.rename(id, d, was.length, (i) => (i === was.length - 1 ? `${id}.start` : keptRef(id, i, was.length)));
      // What held one end on the other says nothing any more, and what held both on something says it twice.
      const said = new Set<string>();
      d.constraints = d.constraints.filter((c) => {
        const { id: _, ...rest } = c, key = JSON.stringify(rest);
        if ((c.a !== undefined && c.a === c.b) || (c.type === 'coincident' && said.has(key))) return false;
        said.add(key);
        return true;
      });
      this.setShape(x, loop.shape, loop.u);
    }) });
    return items;
  }
  /**
   * The solver has a closed spline tangent only where it closes, so it's closed where it meets the other curve: it's the
   * same curve wherever that is. A place on it between its points becomes one.
   */
  private closeWhereTangent(touch: Con, d: SketchData) {
    for (const [id, other] of [[touch.a!, touch.b!], [touch.b!, touch.a!]]) {
      const e = d.entities.find((x) => `${x.id}` === id), own = (r: unknown) => String(r).split('.')[0];
      if (!e?.closed || !keptAt(e)) continue;
      const met = d.constraints.map((c) => (c.type !== 'coincident' ? null : own(c.a) === id && own(c.b) === other ? { c, mine: 'a' as const, theirs: c.b! } : own(c.b) === id && own(c.a) === other ? { c, mine: 'b' as const, theirs: c.a! } : null)).find((x) => x);
      if (!met) continue;
      let k = this.handles(e).findIndex(({ ref }) => ref === met.c[met.mine]);
      const more = met.c[met.mine] === id && this.linked(e.id).length === 1 ? pointIn((x) => d.entities.find((q) => q.id === x), met.theirs) : null;
      const near = more && nearestOn(curveOf(e)!, more).t, there = more ? this.handles(e).findIndex(({ p }) => dist2(p, more) < 1e-6) : -1;
      if (k === 0 || there === 0) { met.c[met.mine] = `${id}.start`; continue; }
      if (k < 0 && !more) continue;
      if (d.constraints.some((c) => c !== touch && c.type === 'tangent' && (c.a === id || c.b === id))) continue;
      if (more) {
        k = there > 0 ? there : this.pointInto(e.id, near!, d) ?? -1;
        if (k < 0) continue;
        met.c[met.mine] = `${id}.t${k}`;
      }
      for (const one of this.linked(e.id)) {
        const x = d.entities.find((q) => q.id === one)!, u = keptAt(x), m = u ? u.length - 1 : 0;
        if (!u || !x.closed) continue;
        const next = closingAt(shapeOf(x)!, u, k);
        this.rename(one, d, u.length, (i) => keptRef(one, (i - k + m) % m, m + 1));
        this.setShape(x, next.shape, next.u);
      }
    }
  }
  /** Says so where a closed spline would be tangent at a second of its points. */
  private tangentElsewhere(touch: Con, join?: Con): string | null {
    for (const [id, other] of [[touch.a!, touch.b!], [touch.b!, touch.a!]]) {
      if (!this.thing(id)?.closed || !this.data.constraints.some((c) => c.type === 'tangent' && (c.a === id || c.b === id))) continue;
      const own = (r: unknown) => String(r).split('.')[0], met = [...this.data.constraints, ...(join ? [join] : [])].find((c) => c.type === 'coincident' && ((own(c.a) === id && own(c.b) === other) || (own(c.b) === id && own(c.a) === other)));
      const ref = met && (own(met.a) === id ? met.a : met.b);
      if (ref && !/\.(start|end)$/.test(ref)) return 'A closed spline can be tangent at one of its points only, and it’s tangent at another already.';
    }
    return null;
  }

  /** Adds or takes away a side from the polygon being drawn. */
  morePolygonSides(by: number) {
    const [n, set] = this.polygonSides;
    set(Math.max(3, Math.min(32, n() + by)));
    this.invalidate();
  }

  /** The arc a 3-point draft would make, running counter-clockwise from its start, as arcs do. */
  arcThrough(a: V2, b: V2, on: V2) {
    const circle = circleThrough(a, b, on);
    if (!circle) return null;
    const { center, radius } = circle;
    const forward = ccw(angleOf(center, a), angleOf(center, on)) <= ccw(angleOf(center, a), angleOf(center, b));
    return { center, radius, start: forward ? a : b, end: forward ? b : a, forward };
  }

  private commitArc(on: V2) {
    const d = this.draft;
    if (d?.kind !== 'arc' || !d.b) return;
    const arc = this.arcThrough(d.a, d.b, on);
    if (!arc) return;
    const e = this.newEnt({ type: 'arc', center: arc.center, radius: arc.radius, start: [...arc.start] as V2, end: [...arc.end] as V2 });
    const soft = [...this.snapCons(`${e.id}.${arc.forward ? 'start' : 'end'}`, d.snap), ...this.snapCons(`${e.id}.${arc.forward ? 'end' : 'start'}`, d.bSnap!)];
    this.offerSizes(this.addDrawn([e], [], soft), `${e.id}.${arc.forward ? 'start' : 'end'}`, this.arcSize(e));
    this.draft = null;
  }

  private commitArcCenter(endSnap: Snap) {
    const d = this.draft;
    if (d?.kind !== 'arc-center' || !d.s) return;
    const r = dist2(d.c, d.s);
    const a = angleOf(d.c, endSnap.p);
    const end: V2 = [d.c[0] + r * Math.cos(a), d.c[1] + r * Math.sin(a)];
    if (dist2(end, d.s) < 1e-6) return;
    const e = this.newEnt({ type: 'arc', center: [...d.c] as V2, radius: r, start: [...d.s] as V2, end });
    const soft = [...this.snapCons(`${e.id}.center`, d.snap), ...this.snapCons(`${e.id}.start`, d.sSnap!), ...this.snapCons(`${e.id}.end`, endSnap)];
    this.offerSizes(this.addDrawn([e], [], soft), `${e.id}.center`, this.arcSize(e));
    this.draft = null;
  }

  private commitCircle3(last: Snap) {
    const d = this.draft;
    if (d?.kind !== 'circle-3pt' || d.pts.length !== 2) return;
    const circle = circleThrough(d.pts[0], d.pts[1], last.p);
    if (!circle) return;
    const e = this.newEnt({ type: 'circle', center: circle.center, radius: circle.radius });
    const on = (s: Snap): Omit<Con, 'id'>[] => (s.ref ? [{ type: 'coincident', a: s.ref, b: `${e.id}` }] : []);
    this.offerSizes(this.addDrawn([e], [], [...on(d.snaps[0]), ...on(d.snaps[1]), ...on(last)]), `${e.id}.center`, this.roundSize(e, 'diameter', Math.PI / 4));
    this.draft = null;
  }

  /** The arc leaving a point along a direction and arriving at another point, or null if they're in line. */
  tangentArc(start: V2, along: V2, end: V2) {
    const dx = end[0] - start[0], dy = end[1] - start[1];
    const n: V2 = [-along[1], along[0]];
    const side = dx * n[0] + dy * n[1];
    if (Math.abs(side) < 1e-9) return null;
    const rho = (dx * dx + dy * dy) / (2 * side);
    const center: V2 = [start[0] + n[0] * rho, start[1] + n[1] * rho];
    return { center, radius: Math.abs(rho), start: rho > 0 ? start : end, end: rho > 0 ? end : start, forward: rho > 0 };
  }

  private beginTangentArc(s: Snap) {
    const off = this.connectedAt(s.p)[0];
    if (!off) return toast('Start a tangent arc from the end of a line or an arc.');
    const isStart = dist2(off.start!, s.p) < dist2(off.end!, s.p);
    let tangent: V2;
    if (off.type === 'line') {
      const a = isStart ? off.end! : off.start!;
      const n = dist2(a, s.p) || 1;
      tangent = [(s.p[0] - a[0]) / n, (s.p[1] - a[1]) / n];
    } else {
      // An arc runs counter-clockwise, so leaving from its end carries on that way, and from its start goes back.
      const a = angleOf(off.center!, s.p);
      tangent = isStart ? [Math.sin(a), -Math.cos(a)] : [-Math.sin(a), Math.cos(a)];
    }
    this.draft = { kind: 'arc-tangent', start: s.p, ref: `${off.id}.${isStart ? 'start' : 'end'}`, off, tangent };
  }

  private commitTangentArc(end: Snap) {
    const d = this.draft;
    if (d?.kind !== 'arc-tangent') return;
    const arc = this.tangentArc(d.start, d.tangent, end.p);
    if (!arc) return;
    const e = this.newEnt({ type: 'arc', center: arc.center, radius: arc.radius, start: [...arc.start] as V2, end: [...arc.end] as V2 });
    const near = arc.forward ? 'start' : 'end', far = arc.forward ? 'end' : 'start';
    const hard: Omit<Con, 'id'>[] = [{ type: 'coincident', a: `${e.id}.${near}`, b: d.ref }];
    const soft: Omit<Con, 'id'>[] = [{ type: 'tangent', a: `${e.id}`, b: `${d.off.id}` }, ...this.snapCons(`${e.id}.${far}`, end)];
    this.offerSizes(this.addDrawn([e], hard, soft), `${e.id}.${near}`, this.arcSize(e));
    this.draft = null;
  }

  /** Whether the pointer is back on the first point of the spline being drawn, with enough of them to go round. */
  private closing(sx: number, sy: number): Snap | null {
    const d = this.draft;
    if (d?.kind !== 'spline' || d.pts.length < 3) return null;
    const first = this.screen(d.pts[0]);
    return Math.hypot(first[0] - sx, first[1] - sy) < POINT_HIT ? { p: [...d.pts[0]] as V2, closes: true } : null;
  }

  private commitSpline(round = false) {
    const d = this.draft;
    this.draft = null;
    if (d?.kind !== 'spline' || d.pts.length < 2) return;
    const loop = round ? splineRound(d.pts) : null;
    if (loop) {
      const e = this.newEnt({ type: 'spline', ...keptAs(loop.shape, loop.u) });
      void this.editWithHints((data) => { data.entities.push(e); }, this.snapCons(`${e.id}.start`, d.snaps[0]));
      return;
    }
    const s = splineThrough(d.pts), u = chordSpots(d.pts), keeps = !!s && settles(s, u);
    const e = this.newEnt({ type: 'spline', ...(keeps ? keptAs(s, u) : { through: d.pts.map((p) => [...p] as V2) }) });
    const soft = [...this.snapCons(`${e.id}.start`, d.snaps[0]), ...this.snapCons(`${e.id}.end`, d.snaps[d.snaps.length - 1])];
    void this.editWithHints((data) => {
      data.entities.push(e);
      if (!keeps) this.links.splines[e.id] = { u, pins: {} };
    }, soft);
  }

  /** An ellipse's second radius, for a third click here: how far that is from the first one's line. One on something goes just through it. */
  ellipseMinor(c: V2, m: V2, end: Snap): { minor: number; on: boolean } {
    const e = { id: -1, type: 'ellipse', center: c, major: m, minor: 1 } as Ent, a = dist2(c, m), [x, y] = alongAxes(e, end.p);
    const on = !!(end.ref || end.edge || end.mid) && Math.abs(x) < a * 0.98;
    return { minor: Math.abs(y) / (on ? Math.sqrt(1 - (x / a) ** 2) : 1), on };
  }

  private commitEllipse(end: Snap) {
    const d = this.draft;
    if (d?.kind !== 'ellipse' || !d.m) return;
    const { minor, on } = this.ellipseMinor(d.c, d.m, end);
    if (minor < 1e-6) return;
    const e = this.newEnt({ type: 'ellipse', center: [...d.c] as V2, major: [...d.m] as V2, minor });
    const soft = [...this.snapCons(`${e.id}.center`, d.snap), ...this.snapCons(`${e.id}.major`, d.mSnap!)];
    // Its first radius level or upright, as it was drawn.
    if (d.mSnap!.h) soft.push({ type: 'horizontal', a: `${e.id}.center`, b: `${e.id}.major` });
    if (d.mSnap!.v) soft.push({ type: 'vertical', a: `${e.id}.center`, b: `${e.id}.major` });
    if (on && end.ref) soft.push({ type: 'coincident', a: end.ref, b: `${e.id}` });
    const { a, u } = axesOf(e), side = alongAxes(e, end.p)[1] < 0 ? -1 : 1, up: V2 = [-u[1] * side, u[0] * side];
    this.offerSizes(this.addDrawn([e], [], soft), `${e.id}.center`, [
      { con: { type: 'major_radius', of: `${e.id}` }, label: 'First radius', now: a, at: [...d.m] as V2, out: u },
      { con: { type: 'minor_radius', of: `${e.id}` }, label: 'Second radius', now: minor, at: [d.c[0] + up[0] * minor, d.c[1] + up[1] * minor], out: up },
    ]);
    this.draft = null;
  }

  /** Enter finishes whatever takes open-ended clicks. */
  enterKey() {
    this.sizing[1](null);
    if (this.draft?.kind === 'spline') this.commitSpline();
    if (this.pattern[0]()?.ids.length) this.commitPattern();
    this.invalidate();
  }

  /** The piece of a curve that trimming here would take away: between its neighbouring crossings, or all of it. */
  trimPiece(sx: number, sy: number) {
    const raw = this.local(sx, sy);
    let target: Ent | null = null;
    let bestD = EDGE_HIT + 2;
    for (const e of this.shown()) {
      if (e.type === 'point') continue;
      const c = closestOnEntity(e, raw);
      if (!c) continue;
      const q = this.screen(c);
      // What was drawn on a part's edge covers it, so that's what is seen there and goes first.
      const d = Math.hypot(q[0] - sx, q[1] - sy) + (isProjected(e) ? 1 : 0);
      if (d < bestD) { bestD = d; target = e; }
    }
    if (!target) return null;
    const e: Ent = target;
    const cuts: { p: V2; by: string }[] = [];
    for (const o of this.shown()) {
      if (o.id === e.id || o.type === 'point') continue;
      // Where it ends on this curve is where that's cut, exactly. Coming in all but along it, it'd be found beside that, twice or not at all.
      const ends = this.handles(o).filter(({ ref }) => /\.(start|end|t\d+)$/.test(ref)).flatMap(({ p }) => { const q = closestOnEntity(e, p); return q && dist2(p, q) < 1e-6 ? [q] : []; });
      for (const p of [...ends, ...crossings(e, o).filter((x) => !ends.some((q) => dist2(x, q) < 1e-4))]) cuts.push({ p, by: String(o.id) });
    }
    const c = closestOnEntity(e, raw)!;
    if (e.type === 'line') {
      const u: V2 = [e.end![0] - e.start![0], e.end![1] - e.start![1]];
      const len = Math.hypot(u[0], u[1]) || 1;
      const param = (p: V2) => ((p[0] - e.start![0]) * u[0] + (p[1] - e.start![1]) * u[1]) / (len * len);
      const ts = cuts.map((k) => ({ ...k, t: param(k.p) })).filter((k) => k.t > 1e-6 && k.t < 1 - 1e-6).sort((a, b) => a.t - b.t);
      const at = param(c);
      const before = [...ts].reverse().find((k) => k.t < at), after = ts.find((k) => k.t > at);
      const from = before?.p ?? e.start!, to = after?.p ?? e.end!;
      return { e, before, after, polyline: [from, to] as V2[] };
    }
    if (e.type === 'circle' || e.type === 'arc') {
      const center = e.center!;
      const base = e.type === 'arc' ? angleOf(center, e.start!) : 0;
      const whole = e.type === 'arc' ? ccw(base, angleOf(center, e.end!)) : Math.PI * 2;
      const param = (p: V2) => ccw(base, angleOf(center, p));
      const ts = cuts.map((k) => ({ ...k, t: param(k.p) })).filter((k) => (e.type === 'circle' ? true : k.t > 1e-6 && k.t < whole - 1e-6)).sort((a, b) => a.t - b.t);
      const at = param(c);
      const before = [...ts].reverse().find((k) => k.t < at), after = ts.find((k) => k.t > at);
      if (e.type === 'circle') {
        if (ts.length < 2) return { e, before: undefined, after: undefined, polyline: arcPoints(center, e.radius!, 0, Math.PI * 2), keep: ts.length === 1 };
        const lo = before ?? ts[ts.length - 1], hi = after ?? ts[0];
        return { e, before: lo, after: hi, polyline: arcPoints(center, e.radius!, angleOf(center, lo.p), angleOf(center, hi.p)) };
      }
      const a0 = before ? angleOf(center, before.p) : base, a1 = after ? angleOf(center, after.p) : angleOf(center, e.end!);
      return { e, before, after, polyline: arcPoints(center, e.radius!, a0, a1) };
    }
    if (isElliptic(e)) {
      const whole = curveOf(e)!, param = (p: V2) => whole.t0 + ccw(whole.t0, ellipseParam(e, p));
      const ts = cuts.map((k) => ({ ...k, t: param(k.p) })).filter((k) => e.type === 'ellipse' || (k.t > whole.t0 + 1e-6 && k.t < whole.t1 - 1e-6)).sort((a, b) => a.t - b.t);
      const at = param(c), before = [...ts].reverse().find((k) => k.t < at), after = ts.find((k) => k.t > at);
      const piece = (from: V2, to: V2) => polyline({ ...e, type: 'elliptical_arc', start: from, end: to });
      if (e.type === 'ellipse') {
        if (ts.length < 2) return { e, before: undefined, after: undefined, polyline: polyline(e), keep: ts.length === 1 };
        const lo = before ?? ts[ts.length - 1], hi = after ?? ts[0];
        return { e, before: lo, after: hi, polyline: piece(lo.p, hi.p) };
      }
      return { e, before, after, polyline: piece(before?.p ?? e.start!, after?.p ?? e.end!) };
    }
    const curve = e.type === 'spline' ? curveOf(e) : null;
    if (curve) {
      const s = shapeOf(e)!, round = this.closed(e), start = s.points[0], end = s.points[s.points.length - 1];
      const ts = cuts.map((k) => ({ ...k, t: nearestOn(curve, k.p).t })).filter((k) => round || (dist2(k.p, start) > 1e-6 && dist2(k.p, end) > 1e-6)).sort((a, b) => a.t - b.t);
      const at = nearestOn(curve, raw).t, before = [...ts].reverse().find((k) => k.t < at), after = ts.find((k) => k.t > at);
      const piece = (from: number, to: number) => splinePoints(s.points, s.degree, s.knots, s.weights, from, to);
      if (!round) return { e, before, after, polyline: piece(before?.t ?? curve.t0, after?.t ?? curve.t1) };
      if (ts.length < 2) return { e, before: undefined, after: undefined, polyline: polyline(e), keep: ts.length === 1 };
      const lo = before ?? ts[ts.length - 1], hi = after ?? ts[0];
      return { e, before: lo, after: hi, polyline: lo.t < hi.t ? piece(lo.t, hi.t) : [...(lo.t < curve.t1 ? piece(lo.t, curve.t1) : []), ...(hi.t > curve.t0 ? piece(curve.t0, hi.t) : [])] };
    }
    return { e, before: undefined, after: undefined, polyline: polyline(e) };
  }

  /** How many trims and extensions are still being solved. Until then the curves are as before, and nothing is outlined. */
  private cutsLeft = 0;
  /** The piece clicked away or added is no longer outlined, though the pointer is still where it was. */
  private wasCut(solving: Promise<unknown> | undefined) {
    if (!solving) return;
    this.trimming = this.extending = null;
    this.cutsLeft++;
    void solving.finally(() => { this.cutsLeft--; });
  }

  /** Lets go of the offsets the app makes from any of these or that they're copies in, as what they were is changed by hand. */
  private letGoOf(id: number, d: SketchData) {
    let any = false;
    for (const [lead, o] of Object.entries(this.links.offsets)) if (o.links.some((l) => l.of === id || l.copy === id)) { letGo(d, this.links, lead); any = true; }
    return any;
  }

  /** Takes a piece out of a spline: what's left is exactly the curve it was, as one piece or two. */
  private trimSpline(e: Ent, before: Cut | undefined, after: Cut | undefined) {
    const round = this.closed(e), s = round ? plainRound(shapeOf(e)!) : shapeOf(e)!, id = `${e.id}`, n = s.points.length, t0 = s.knots[s.degree], t1 = s.knots[n];
    /** The points it went through that are on what's left still are, with as many more as that needs. */
    const drawnAt = this.spots(e), wide = t1 - t0, pins = new Map(this.pinsOf(e.id).map(([k, ref]) => [ref, k]));
    type Part = { id: number; shape: Shape; has: (t: number) => boolean; from: boolean; to: boolean; u: number[] | null };
    const parts: Part[] = [], spare = round ? [false, false] : sparesOf(s, drawnAt, this.tangentEnds(e.id, this.data));
    // An end that's still there still has the control point its tangent takes.
    const pieceAt = (shape: Shape, at: number[], left: [boolean, boolean]) => settledAt(shape, at, left) ?? settledAt(shape, at);
    const add = (shape: Shape | null, has: Part['has'], from: boolean, to: boolean) => { if (shape) parts.push({ id: parts.length ? this.nextEntity++ : e.id, shape, has, from, to, u: this.isOffset(e.id) ? null : pieceAt(shape, inPiece(shape, has), [from && spare[0], to && spare[1]]) }); };
    // A closed one cut open can run on past where it was closed, and its first point is its last as well.
    const inPiece = (shape: Shape, has: Part['has']) => [...new Set((round ? drawnAt.slice(0, -1) : drawnAt).filter(has).map((t) => (t < shape.knots[shape.degree] ? t + wide : t)))].sort((x, y) => x - y);
    /** Where one of those points is now, by name. */
    const pointOn = (k: number) => {
      for (const p of parts) for (const t of [drawnAt[k], drawnAt[k] + wide]) {
        const i = p.u?.findIndex((x) => Math.abs(x - t) < 1e-6 * wide) ?? -1;
        if (i >= 0) return keptRef(p.id, i, p.u!.length);
      }
      return null;
    };
    let seam = false;
    if (round) {
      const a = after!.t, b = before!.t;
      seam = a > b;
      const [first, last] = [recut(s, a, seam ? t1 : b), seam ? recut(s, t0, b) : null];
      add(first && last ? joined(first, last) : first ?? last, seam ? (t) => t >= a || t <= b : (t) => t >= a && t <= b, false, false);
    } else {
      if (before) add(recut(s, t0, before.t), (t) => t <= before.t, true, false);
      if (after) add(recut(s, after.t, t1), (t) => t >= after.t, false, true);
    }
    if (!parts.length) return;
    const curve = curveOf(e)!, tol = 1e-9 * (t1 - t0), closing = new Set(this.closingOf(e.id, this.data));
    const soft: Omit<Con, 'id'>[] = round || !(before && after)
      ? [...(after ? [{ type: 'coincident', a: `${id}.start`, b: after.by }] : []), ...(before ? [{ type: 'coincident', a: `${id}.end`, b: before.by }] : [])]
      : [{ type: 'coincident', a: `${id}.end`, b: before!.by }, { type: 'coincident', a: `${parts[parts.length - 1].id}.start`, b: after!.by }];
    let loose = false, freed = false;
    const REFS = ['a', 'b', 'of', 'about', 'point', 'line', 'what'] as const;
    return this.editWithHints((d) => {
      loose = this.letGoOf(e.id, d);
      const partners = new Set(Object.entries(this.links.copies).flatMap(([k, c]) => (Number(k) === e.id ? [`${c.of}`] : c.of === e.id ? [k] : [])));
      for (const k of Object.keys(this.links.copies)) if (Number(k) === e.id || this.links.copies[k].of === e.id) { delete this.links.copies[k]; freed = true; }
      for (const [h, owners] of Object.entries(this.links.helpers)) if (owners.length === 1 && owners[0] === e.id) { d.entities = d.entities.filter((x) => x.id !== Number(h)); delete this.links.helpers[h]; }
      delete this.links.splines[id];
      const own = (r: unknown) => String(r).split('.')[0], there = (r: string) => pointIn((x) => d.entities.find((q) => q.id === x), r);
      const partAt = (t: number) => parts.find((p) => p.has(t) || p.has(t - tol) || p.has(t + tol));
      // Where a closed one was closed is now somewhere along it. What held it there holds a point on the curve.
      let mark: string | null = null;
      const seamRef = () => {
        if (!mark) {
          mark = `${this.nextEntity++}`;
          d.entities.push({ id: Number(mark), type: 'point', at: [...s.points[0]] });
          more.push({ id: this.nextConstraint++, type: 'coincident', a: mark, b: id });
        }
        return mark;
      };
      const more: Con[] = [];
      const kept = d.constraints.filter((c) => {
        const mine = REFS.filter((k) => typeof c[k] === 'string' && own(c[k]) === id);
        if (!mine.length) return true;
        if (closing.has(c) || REFS.some((k) => typeof c[k] === 'string' && partners.has(own(c[k])))) return false;
        for (const k of mine) {
          const part = (c[k] as string).split('.')[1];
          if (part === 'start' || part === 'end') {
            if (seam) { c[k] = (part === 'start' || e.closed ? pointOn(0) : null) ?? seamRef(); continue; }
            const p = parts.find((x) => (part === 'start' ? x.from : x.to));
            if (!p) return false;
            c[k] = `${p.id}.${part}`;
          } else if (part) {
            const now = /^t\d+$/.test(part) ? pointOn(Number(part.slice(1))) : null;
            if (!now) return false;
            c[k] = now;
          }
          else {
            const other = c.a === id ? c.b : c.a;
            if (c.type === 'coincident') {
              const pin = pins.get(other ?? ''), drawn = pin === undefined ? null : pointOn(pin);
              if (drawn) { c[k] = drawn; continue; }
              const at = other && there(other), p = at && partAt(nearestOn(curve, at).t);
              if (!p) return false;
              // What it was cut at can end right on it. Then the new end is that point, and holding it on the other curve as well would be twice.
              const ends = p.shape.points, tip = dist2(ends[0], at!) < 1e-6 ? 'start' : dist2(ends[ends.length - 1], at!) < 1e-6 ? 'end' : null;
              c[k] = tip ? `${p.id}.${tip}` : `${p.id}`;
              const i = tip ? soft.findIndex((x) => x.a === c[k] && x.b === own(other)) : -1;
              if (i >= 0) soft.splice(i, 1);
            } else if (c.type === 'tangent') {
              const o = d.entities.find((x) => x.id === Number(other)), off = (q: V2) => { const m = o && closestOnEntity(o, q); return m ? dist2(m, q) : Infinity; };
              const p = parts.find((x) => (off(s.points[0]) < off(s.points[n - 1]) ? x.from : x.to));
              if (!p) return false;
              c[k] = `${p.id}`;
            } else return false;
          }
        }
        return true;
      });
      d.constraints = [...kept, ...more];
      const x = d.entities.find((v) => v.id === e.id)!;
      parts.forEach((p, i) => {
        const { points, knots, degree, weights } = p.shape, made = { points, knots, degree, ...(weights ? { weights } : {}), ...(p.u ? { through_at: p.u } : {}) };
        if (i) d.entities.push({ id: p.id, type: 'spline', ...made, ...(e.construction ? { construction: true } : {}) });
        else { delete x.through; delete x.through_at; delete x.closed; Object.assign(x, made); }
      });
    }, soft).then((ok) => {
      if (ok && freed) toast('It’s no longer tied to its mirrored or patterned copies, as they have all of the curve.');
      else if (ok && loose) toast('The offset of it no longer follows, as it’s of the whole curve.');
      return ok;
    });
  }

  /** Takes away the piece of a curve here. Gives what's then being solved, or nothing where nothing goes. */
  private trimAt(sx: number, sy: number): Promise<unknown> | undefined {
    const piece = this.trimPiece(sx, sy);
    if (!piece) return;
    const { e, before, after } = piece;
    const id = String(e.id);
    const uses = (c: Con, ref: string) => [c.a, c.b, c.of, c.about, c.point, c.line, c.what].includes(ref);
    const touches = (c: Con, prefix: string) => [c.a, c.b, c.of, c.about, c.point, c.line, c.what].some((r) => typeof r === 'string' && (r === prefix || r.startsWith(`${prefix}.`)));
    if (!before && !after) {
      if ((piece as { keep?: boolean }).keep) return void toast(`${e.type === 'ellipse' ? 'An ellipse' : e.type === 'spline' ? 'A closed spline' : 'A circle'} needs crossing in two places to trim it.`);
      return this.change((d) => {
        d.entities = d.entities.filter((x) => x.id !== e.id);
        d.constraints = d.constraints.filter((c) => !touches(c, id));
      });
    }
    if (e.type === 'spline') return this.trimSpline(e, before as Cut | undefined, after as Cut | undefined);
    const free = Object.values(this.links.offsets).some((o) => o.links.some((l) => l.of === e.id || l.copy === e.id));
    const soft: Omit<Con, 'id'>[] = [];
    // What was held on it at the cut is joined to its new end, and then that needn't be held on what it was cut at too.
    const join = (d: SketchData, ref: string, cut: { p: V2; by: string }) => {
      if (!joinAtCut(d, id, ref, cut.p, cut.by)) return;
      const i = soft.findIndex((c) => c.a === ref && c.b === cut.by);
      if (i >= 0) soft.splice(i, 1);
    };
    // Its offset is of all of it, and a copy cut by hand is no longer that offset.
    const cutting = (edit: (d: SketchData) => void) => this.editWithHints((d) => { this.letGoOf(e.id, d); edit(d); }, soft).then((ok) => {
      if (ok && free) toast('The offset no longer follows, as it’s of the whole curve.');
      return ok;
    });
    if (e.type === 'circle' || e.type === 'ellipse') {
      soft.push({ type: 'coincident', a: `${id}.start`, b: after!.by }, { type: 'coincident', a: `${id}.end`, b: before!.by });
      return cutting((d) => {
        const x = d.entities.find((v) => v.id === e.id)!;
        x.type = e.type === 'circle' ? 'arc' : 'elliptical_arc';
        x.start = [...after!.p] as V2;
        x.end = [...before!.p] as V2;
        join(d, `${id}.start`, after!);
        join(d, `${id}.end`, before!);
      });
    }
    if (before && after) {
      // A piece out of the middle leaves two: this one up to the cut, and a new one carrying on after it.
      const twin = { ...JSON.parse(JSON.stringify(e)), id: this.nextEntity++ } as Ent;
      twin.start = [...after.p] as V2;
      soft.push({ type: 'coincident', a: `${id}.end`, b: before.by }, { type: 'coincident', a: `${twin.id}.start`, b: after.by });
      if (e.type === 'line') soft.push({ type: 'coincident', a: `${twin.id}.start`, b: id }, { type: 'coincident', a: `${twin.id}.end`, b: id });
      else soft.push({ type: 'concentric', a: `${twin.id}`, b: id }, { type: 'equal', a: `${twin.id}`, b: id });
      if (isElliptic(e)) {
        // The two lie the same way too: with the rest, one of across and up says so.
        const { u } = axesOf(e);
        soft.push({ type: Math.abs(u[0]) > Math.abs(u[1]) ? 'horizontal' : 'vertical', a: `${twin.id}.major`, b: `${id}.major` });
      }
      return cutting((d) => {
        const x = d.entities.find((v) => v.id === e.id)!;
        x.end = [...before.p] as V2;
        d.entities.push(twin);
        const lengths = (c: Con) => c.type === 'distance' && c.a === id && !c.b;
        d.constraints = d.constraints.filter((c) => !lengths(c));
        for (const c of d.constraints) {
          for (const key of ['a', 'b', 'of', 'about', 'point', 'line', 'what']) if (c[key] === `${id}.end`) c[key] = `${twin.id}.end`;
        }
        join(d, `${id}.end`, before);
        join(d, `${twin.id}.start`, after);
      });
    }
    const cut = (before ?? after)!;
    const end = before ? 'end' : 'start';
    soft.push({ type: 'coincident', a: `${id}.${end}`, b: cut.by });
    return cutting((d) => {
      const x = d.entities.find((v) => v.id === e.id)!;
      x[end] = [...cut.p] as V2;
      d.constraints = d.constraints.filter((c) => !uses(c, `${id}.${end}`) && !(c.type === 'distance' && c.a === id && !c.b));
      join(d, `${id}.${end}`, cut);
    });
  }

  /** The radius typed last for a corner. */
  private lastRadius: number | null = null;
  /**
   * Rounds the corner where two lines meet. The sharp corner stays on as a construction point, so everything that
   * measured to it still does, and the sketch doesn't move.
   */
  private filletCorner(sx: number, sy: number) {
    const h = this.hit(sx, sy);
    if (!h || !isPointRef(h) || h === 'origin') return toast('Click the corner where two lines meet.');
    const at = this.pointAt(h)!;
    const tol = this.camera.worldPerPixel;
    const lines = this.shown().filter((e) => e.type === 'line' && !e.construction && (dist2(e.start!, at) < tol || dist2(e.end!, at) < tol));
    if (lines.length !== 2) return toast('Click the corner where two lines meet.');
    const [l1, l2] = lines;
    const endOf = (l: Ent) => (dist2(l.start!, at) < tol ? 'start' : 'end');
    const e1 = endOf(l1), e2 = endOf(l2);
    const far = (l: Ent, end: string): V2 => (end === 'start' ? l.end! : l.start!);
    const u1: V2 = (() => { const f = far(l1, e1), n = dist2(f, at); return [(f[0] - at[0]) / n, (f[1] - at[1]) / n]; })();
    const u2: V2 = (() => { const f = far(l2, e2), n = dist2(f, at); return [(f[0] - at[0]) / n, (f[1] - at[1]) / n]; })();
    const cos = u1[0] * u2[0] + u1[1] * u2[1];
    const half = Math.acos(Math.max(-1, Math.min(1, cos))) / 2;
    if (half < 0.02 || half > Math.PI / 2 - 0.02) return toast('These two lines run straight on, so there is no corner to round.');
    const room = Math.min(dist2(far(l1, e1), at), dist2(far(l2, e2), at)) * 0.3;
    const step = this.step();
    // The radius of the last corner, where it fits, as a plate's corners are mostly all alike.
    const fits = this.lastRadius !== null && this.lastRadius / Math.tan(half) < Math.min(dist2(far(l1, e1), at), dist2(far(l2, e2), at)) * 0.95;
    const r = fits ? this.lastRadius! : Math.max(step, Math.round((room * Math.tan(half)) / step) * step);
    const reach = r / Math.tan(half);
    const p1: V2 = [at[0] + u1[0] * reach, at[1] + u1[1] * reach], p2: V2 = [at[0] + u2[0] * reach, at[1] + u2[1] * reach];
    const b = (() => { const v: V2 = [u1[0] + u2[0], u1[1] + u2[1]]; const n = Math.hypot(v[0], v[1]); return [v[0] / n, v[1] / n] as V2; })();
    const center: V2 = [at[0] + b[0] * (r / Math.sin(half)), at[1] + b[1] * (r / Math.sin(half))];
    const turn = u1[0] * u2[1] - u1[1] * u2[0];
    const [start, end, startRef, endRef] = turn > 0 ? [p2, p1, `${l2.id}.${e2}`, `${l1.id}.${e1}`] : [p1, p2, `${l1.id}.${e1}`, `${l2.id}.${e2}`];
    const arc = this.newEnt({ type: 'arc', center, radius: r, start, end });
    const corner = { ...this.newEnt({ type: 'point', at: [...at] as V2 }), construction: true };
    const ref1 = `${l1.id}.${e1}`, ref2 = `${l2.id}.${e2}`;
    const radius = { id: this.nextConstraint++, type: 'radius', of: `${arc.id}`, value: r } as Con;
    const added: Con[] = [
      { type: 'coincident', a: `${corner.id}`, b: `${l1.id}` },
      { type: 'coincident', a: `${corner.id}`, b: `${l2.id}` },
      { type: 'coincident', a: `${arc.id}.start`, b: startRef },
      { type: 'coincident', a: `${arc.id}.end`, b: endRef },
      { type: 'tangent', a: `${arc.id}`, b: `${l1.id}` },
      { type: 'tangent', a: `${arc.id}`, b: `${l2.id}` },
    ].map((c) => ({ ...c, id: this.nextConstraint++ }) as Con);
    this.draft = null;
    // Nothing but the corner itself moves, though without sizes the sides could.
    void this.change((d) => {
      const x1 = d.entities.find((v) => v.id === l1.id)!, x2 = d.entities.find((v) => v.id === l2.id)!;
      x1[e1] = [...p1] as V2;
      x2[e2] = [...p2] as V2;
      d.entities.push(arc, corner);
      const kept: Con[] = [];
      for (const c of d.constraints) {
        // The two ends no longer meet. What held the corner now holds the point that stands in for it.
        if (c.type === 'coincident' && [c.a, c.b].includes(ref1) && [c.a, c.b].includes(ref2)) continue;
        for (const key of ['a', 'b', 'of', 'about', 'point', 'line', 'what']) if (c[key] === ref1 || c[key] === ref2) c[key] = `${corner.id}`;
        if (c.type === 'distance' && !c.b && (c.a === String(l1.id) || c.a === String(l2.id))) {
          const line = c.a === String(l1.id) ? l1 : l2;
          const end2 = line === l1 ? e1 : e2;
          c.b = `${corner.id}`;
          c.a = `${line.id}.${end2 === 'start' ? 'end' : 'start'}`;
        }
        kept.push(c);
      }
      d.constraints = [...kept, ...added, radius];
    }, { hold: [corner.id, `${l1.id}.${e1 === 'start' ? 'end' : 'start'}`, `${l2.id}.${e2 === 'start' ? 'end' : 'start'}`] }).then((ok) => {
      if (ok) this.openEditor(radius.id, true);
    });
  }


  /** For the radius of a rounded corner: the sharp corner and the far ends of its two lines, which stay put as it changes. */
  private roundedCorner(id: number): string[] | undefined {
    const c = this.data.constraints.find((x) => x.id === id);
    if (c?.type !== 'radius' || this.entity(Number(c.of))?.type !== 'arc') return undefined;
    const on = (a: unknown, b: unknown) => this.data.constraints.some((x) => x.type === 'coincident' && ((x.a === a && x.b === b) || (x.a === b && x.b === a)));
    const lines = this.data.constraints.filter((x) => x.type === 'tangent' && [x.a, x.b].includes(c.of)).map((x) => String(x.a === c.of ? x.b : x.a)).filter((k) => this.entity(Number(k))?.type === 'line');
    const corner = lines.length === 2 && this.data.entities.find((e) => e.type === 'point' && e.construction && lines.every((l) => on(`${e.id}`, l)));
    if (!corner) return undefined;
    const far = lines.map((l) => ['start', 'end'].map((end) => `${l}.${end}`).find((ref) => !on(ref, `${c.of}.start`) && !on(ref, `${c.of}.end`)));
    return [`${corner.id}`, ...far.filter((x): x is string => !!x)];
  }

  /** Adds what a tool built, with its links, as one change. */
  private addBuilt(b: Built) {
    return this.change((d) => this.putBuilt(b, d));
  }
  private putBuilt(b: Built, d: SketchData) {
      d.entities.push(...b.ents);
      d.constraints.push(...b.cons);
      Object.assign(this.links.helpers, b.helpers);
      this.links.hiddenCons.push(...b.hidden);
      this.links.ties.push(...b.ties);
      Object.assign(this.links.offsets, b.following);
      for (const [copy, of] of b.copies ?? []) {
        this.links.copies[copy] = { of };
        const at = this.links.splines[of];
        if (at) this.links.splines[copy] = { u: [...at.u], pins: {} };
        const e = d.entities.find((x) => x.id === copy)!;
        if (at && this.closed(e)) this.closeUp(e, d, 'tied');
      }
      for (const o of Object.values(b.following ?? {})) for (const { copy } of o.closed && o.links.length === 1 ? o.links : []) {
        const e = d.entities.find((x) => x.id === copy)!;
        this.links.splines[copy] = { u: roundSpots(e.knots), pins: {} };
        this.closeUp(e, d, 'follows');
      }
  }

  /** The chain of curves the offset tool would take from the one under the pointer: all it runs into end to end. */
  private chainAt(sx: number, sy: number): Chain[] {
    const h = this.hit(sx, sy)?.replace(/^(\d+)\.t\d+$/, '$1');
    if (h && isPartEdge(h)) return this.partChains([h]);
    const e = h && /^\d+$/.test(h) ? this.entity(Number(h)) : undefined;
    if (!e || !OFFSETS.includes(e.type)) return [];
    const like = this.shown().map(drawn).filter((x) => !!x.construction === !!e.construction);
    return chainsOf(like, this.camera.worldPerPixel * 0.5).filter((c) => c.links.some((l) => l.e.id === e.id));
  }
  /** The same of a part's edges, on around the face they're on. They only come into the sketch once the offset is placed. */
  private partChains(keys: string[], alone = false): Chain[] {
    const g = this.part!, all = new Set(keys.flatMap((k) => (alone ? [partIndex(k)] : outlineOf(g, partIndex(k), this.plane, this.faceOn()))));
    const ents = [...all].map((i) => this.thing(`pe${i}`)).filter((e): e is Ent => !!e && OFFSETS.includes(e.type));
    const mine = keys.map((k) => -1 - partIndex(k));
    return chainsOf(ents, 1e-5).filter((c) => c.links.some((l) => mine.includes(l.e.id)));
  }

  /** The offset as far out as the pointer. */
  private offsetTo(chains: Chain[]) {
    return offsetAt(chains, this.cursor);
  }

  /** The offset's copies as they'd be now, for the preview, or why there can't be any. */
  offsetPreview(): { ents: Omit<Ent, 'id'>[]; d: number } | string | null {
    const d = this.draft;
    if (d?.kind !== 'offset' || !d.d) return null;
    const ents: Omit<Ent, 'id'>[] = [];
    for (const c of d.chains) {
      const pieces = offsetChain(c, d.d);
      if (typeof pieces === 'string') return pieces;
      ents.push(...pieces.map((p) => p.ent));
    }
    return { ents, d: d.d };
  }

  /**
   * Onshape's offset: click a curve, or have some selected, and every curve it runs into end to end comes along. Then the
   * pointer sets how far and to which side, and a click places it, with its distance open to type.
   */
  private offsetClick(sx: number, sy: number) {
    const d = this.draft;
    if (d?.kind === 'offset') {
      if (!d.d) return;
      const edges = d.chains.flatMap((c) => c.links.map((l) => l.e.id)).filter((id) => id < 0);
      if (edges.length) return this.offsetPart(edges.map((id) => `pe${-1 - id}`), d.d);
      const built = offsetBuild(d.chains, d.d, { ent: () => this.nextEntity++, con: () => this.nextConstraint++ });
      if (typeof built === 'string') return toast(built);
      this.draft = null;
      this.offsetHover = [];
      void this.addBuilt(built).then((ok) => {
        if (ok && built.lead !== null) this.openEditor(built.lead, true);
        if (ok && built.following) toast(`An offset of a spline or an ellipse isn’t exactly a spline: this one is within ${OFFSET_TOL} mm of it.`);
      });
      return;
    }
    const chains = this.chainAt(sx, sy);
    if (!chains.length) return toast('Click a line or a curve to offset.');
    this.draft = { kind: 'offset', chains, d: 0 };
  }

  /** An offset of a part's edges: they come in as dashed lines that follow the part, and the copy hangs on them. */
  private offsetPart(edges: string[], far: number) {
    const cursor: V2 = [...this.cursor];
    let ids: number[] = [], built: Built | string = '';
    this.draft = null;
    this.offsetHover = [];
    this.partHover = [];
    void this.change((d) => { ids = edges.map((k) => Number(this.linkTo(k, d))); }, { then: (d) => {
      const chains = chainsOf(ids.map((id) => this.entity(id)).filter((e): e is Ent => !!e), 1e-5), side = offsetAt(chains, cursor) < 0 ? -1 : 1;
      built = offsetBuild(chains, Math.abs(far) * side, { ent: () => this.nextEntity++, con: () => this.nextConstraint++ });
      if (typeof built === 'string') return built;
      this.putBuilt(built, d);
    } }).then((ok) => {
      if (ok && typeof built !== 'string' && built.lead !== null) this.openEditor(built.lead, true);
    });
  }

  /** Starts an offset of what's selected, if any of it can be. */
  private offsetSelection(): boolean {
    const ids = new Set(this.selection[0]().filter((k) => /^\d+$/.test(k)).map(Number));
    const picked = this.shown().map(drawn).filter((e) => ids.has(e.id) && OFFSETS.includes(e.type));
    const edges = this.selection[0]().filter(isPartEdge);
    if (!picked.length && !edges.length) return false;
    // The part's edges by themselves are those selected, and with none joined to one the whole outline would be too much.
    this.draft = { kind: 'offset', chains: picked.length ? chainsOf(picked, this.camera.worldPerPixel * 0.5) : this.partChains(edges, true), d: 0 };
    this.selection[1]([]);
    return true;
  }

  /**
   * Where extending the end of a curve nearest the pointer takes it: on to the first thing it meets. A line carries
   * straight on, an arc round its circle or ellipse, and a spline as its last piece goes, until that turns back.
   */
  extendPiece(sx: number, sy: number) {
    const raw = this.local(sx, sy);
    let target: Ent | null = null;
    let bestD = EDGE_HIT + 2;
    for (const e of this.shown()) {
      if (!['line', 'arc', 'elliptical_arc', 'spline'].includes(e.type) || isProjected(e) || (e.type === 'spline' && (!e.points || this.closed(e)))) continue;
      const c = closestOnEntity(e, raw);
      if (!c) continue;
      const q = this.screen(c);
      const d = Math.hypot(q[0] - sx, q[1] - sy);
      if (d < bestD) { bestD = d; target = e; }
    }
    if (!target) return null;
    const e: Ent = target;
    const ends = e.type === 'spline' ? { start: e.points![0] as V2, end: e.points![e.points!.length - 1] as V2 } : { start: e.start!, end: e.end! };
    const end: 'start' | 'end' = dist2(raw, ends.start) < dist2(raw, ends.end) ? 'start' : 'end';
    const from = ends[end];
    const tiny = this.camera.worldPerPixel * 0.5;
    let ray: Ent;
    if (e.type === 'line') {
      const other = end === 'end' ? e.start! : e.end!;
      const l = dist2(from, other) || 1;
      const u: V2 = [(from[0] - other[0]) / l, (from[1] - other[1]) / l];
      const far = this.camera.worldPerPixel * 1e5;
      ray = { id: -1, type: 'line', start: [from[0] + u[0] * tiny, from[1] + u[1] * tiny], end: [from[0] + u[0] * far, from[1] + u[1] * far] };
    } else if (e.type === 'spline') {
      const on = this.carriedOn(e, end);
      if (!on) return { e, end, to: null, polyline: [] as V2[] };
      ray = on;
    } else if (e.type === 'elliptical_arc') ray = { ...e, id: -1, start: e.end, end: e.start };
    else {
      // The rest of its circle, the way it would grow.
      ray = { id: -1, type: 'arc', center: e.center, radius: e.radius, start: e.end, end: e.start };
    }
    const c = e.center;
    const along = e.type === 'spline' ? curveOf(ray)! : null;
    const howFar = (p: V2) => (e.type === 'line' ? dist2(from, p) : along ? (end === 'end' ? nearestOn(along, p).t - along.t0 : along.t1 - nearestOn(along, p).t) : isElliptic(e) ? (end === 'end' ? ccw(ellipseParam(e, from), ellipseParam(e, p)) : ccw(ellipseParam(e, p), ellipseParam(e, from))) : end === 'end' ? ccw(angleOf(c!, from), angleOf(c!, p)) : ccw(angleOf(c!, p), angleOf(c!, from)));
    let best: { p: V2; by: string; t: number } | null = null;
    for (const o of this.shown()) {
      if (o.id === e.id || o.type === 'point') continue;
      for (const p of crossings(ray, o)) {
        const t = howFar(p);
        if (dist2(p, from) < tiny * 2) continue;
        if (!best || t < best.t) best = { p, by: String(o.id), t };
      }
    }
    if (!best) return { e, end, to: null, polyline: [] as V2[] };
    const line = e.type === 'line' ? [from, best.p] : along ? splinePoints(ray.points!, ray.degree, ray.knots, ray.weights, end === 'end' ? along.t0 : along.t1 - best.t, end === 'end' ? along.t0 + best.t : along.t1)
      : isElliptic(e) ? polyline({ ...e, start: end === 'end' ? from : best.p, end: end === 'end' ? best.p : from }) : end === 'end' ? arcPoints(c!, e.radius!, angleOf(c!, from), angleOf(c!, best.p)) : arcPoints(c!, e.radius!, angleOf(c!, best.p), angleOf(c!, from));
    return { e, end, to: best, polyline: line };
  }

  /** What a spline goes on as beyond one of its ends: no further than it's long, and not once it has turned a quarter round. */
  private carriedOn(e: Ent, end: 'start' | 'end'): Ent | null {
    const s = shapeOf(e)!, { t0, t1, at } = curveOf(e)!, from = end === 'end' ? t1 : t0, way = end === 'end' ? 1 : -1, step = (t1 - t0) / 100;
    const pts = polyline(e), long = pts.reduce((sum, p, i) => sum + (i ? dist2(p, pts[i - 1]) : 0), 0), d0 = at(from).d;
    let k = 0, gone = 0;
    for (let p = at(from).p; k < 400; k++) {
      const next = at(from + way * step * (k + 1));
      gone += dist2(p, next.p);
      if (gone > long || next.d[0] * d0[0] + next.d[1] * d0[1] <= 0) break;
      p = next.p;
    }
    const to = from + way * step * k, on = k ? recut(s, Math.min(from, to), Math.max(from, to)) : null;
    return on && { id: -1, type: 'spline', ...on };
  }

  private extendAt(sx: number, sy: number): Promise<unknown> | undefined {
    const piece = this.extendPiece(sx, sy);
    if (!piece) {
      const e = this.entity(Number(this.hit(sx, sy)?.split('.')[0]));
      return void (e?.type === 'spline' && this.closed(e) && toast('A closed spline has no end to extend.'));
    }
    const { e, end, to } = piece;
    if (!to) return void toast('Nothing is in the way of that end to extend it to.');
    const ref = `${e.id}.${end}`;
    const isPoint = (r: unknown) => typeof r === 'string' && (r === 'origin' || r.includes('.') || this.entity(Number(r))?.type === 'point' || isPartCorner(r));
    const tied = this.data.constraints.some((c) => c.type === 'coincident' && ((c.a === ref && isPoint(c.b)) || (c.b === ref && isPoint(c.a))));
    if (tied) return void toast('That end is joined to another, so it can’t be extended. Trim or delete what it’s joined to first.');
    const uses = (c: Con) => [c.a, c.b, c.of, c.about, c.point, c.line, c.what].includes(ref);
    const copied = Object.entries(this.links.copies).filter(([k, c]) => Number(k) === e.id || c.of === e.id);
    if (e.type === 'spline' && copied.some(([k, c]) => Number(k) === e.id || c.about === undefined)) return void toast('It’s tied to copies of it, so it can’t be extended by itself. A mirrored one goes with its original.');
    const copyOf = Object.values(this.links.offsets).some((o) => o.links.some((l) => l.copy === e.id));
    const s = e.type === 'spline' ? shapeOf(e)! : null, { t0, t1 } = s ? curveOf(e)! : { t0: 0, t1: 0 };
    const longer = s && recut(s, end === 'end' ? t0 : t0 - to.t, end === 'end' ? t1 + to.t : t1);
    if (s && longer?.points.length !== s.points.length) return void toast('That end can’t be extended to it.');
    // Its last point is just further along it, and where that's too far for the points to say what the curve is, one more is.
    const kept = longer && keptAt(e), further = kept && kept.map((t, i) => (end === 'end' && i === kept.length - 1 ? t1 + to.t : end === 'start' && !i ? t0 - to.t : t));
    const held = !!kept && this.data.constraints.some((c) => [c.a, c.b, c.of, c.about, c.point, c.line, c.what].some((r) => String(r).startsWith(`${e.id}.t`)));
    const left = kept ? sparesOf(s!, kept, this.tangentEnds(e.id, this.data)) : undefined;
    const more = further && !settles(longer, further, left) && !copied.length ? recut(s!, end === 'end' ? t0 : t0 - to.t, end === 'end' ? t1 + to.t : t1, [end === 'end' ? t1 + to.t / 2 : t0 - to.t / 2]) : null;
    const moreAt = more && settledAt(more, kept!, left), goes = moreAt ? more : longer, goesAt = moreAt ?? (further && settles(longer!, further, left) ? further : null);
    // Those names count from the start.
    const later = moreAt && end === 'start' ? 1 : 0;
    if (kept && !goesAt && (held || copied.length)) return void toast('That end can’t be extended so far while points of the spline are held. Delete those constraints first.');
    return this.editWithHints((d) => {
      const x = d.entities.find((v) => v.id === e.id)!;
      // One that's an offset's copy is a curve of its own from here on.
      for (const [lead, o] of Object.entries(this.links.offsets)) if (o.links.some((l) => l.copy === e.id)) letGo(d, this.links, lead);
      if (longer) {
        // The curve is as it was, and goes on: its last point is just further along it.
        delete x.through_at;
        Object.assign(x, { points: goes!.points, knots: goes!.knots, degree: goes!.degree, ...(goes!.weights ? { weights: goes!.weights } : {}), ...(goesAt ? { through_at: goesAt } : {}) });
        const name = new RegExp(`^${e.id}\\.t(\\d+)$`);
        if (later) for (const c of d.constraints) for (const k of ['a', 'b', 'of', 'about', 'point', 'line', 'what'] as const) if (name.test(String(c[k]))) c[k] = `${e.id}.t${Number(name.exec(c[k]!)![1]) + later}`;
        const spots = this.links.splines[e.id];
        if (spots) { spots.u = [...spots.u]; spots.u[end === 'end' ? spots.u.length - 1 : 0] = end === 'end' ? t1 + to.t : t0 - to.t; }
        this.mirrorOn(e.id, d);
        this.carried.set(e.id, JSON.parse(JSON.stringify(x)));
      } else x[end] = [...to.p] as V2;
      // Whatever held the end where it was, and a line's length, would hold it back.
      d.constraints = d.constraints.filter((c) => !uses(c) && !(c.type === 'distance' && c.a === String(e.id) && !c.b) && !(c.type === 'angle' && c.a === String(e.id) && !c.b && e.type === 'arc'));
    }, [{ type: 'coincident', a: ref, b: to.by }]).then((ok) => {
      this.carried.delete(e.id);
      if (ok && copyOf) toast('It’s no longer kept as an offset, as it’s longer than one.');
      return ok;
    });
  }

  /** The curves a pattern can take from what's selected. */
  private patternIds(keys: string[]) {
    return keys.filter((k) => /^\d+$/.test(k)).map(Number).filter((id) => {
      const e = this.data.entities.find((x) => x.id === id);
      return !!e && !this.hidden(id) && patternable(e);
    });
  }

  /** A pattern's settings for what it copies, keeping any already set. */
  private patternFor(kind: 'linear' | 'circular', ids: number[], was: PatternSetup | null): PatternSetup {
    if (was && was.kind === kind) return { ...was, ids };
    const pts = ids.flatMap((id) => polyline(this.entity(id)!)).concat(ids.flatMap((id) => pointsOf(this.entity(id)!).map((q) => q.p)));
    const xs = pts.map((p) => p[0]);
    const width = xs.length ? Math.max(...xs) - Math.min(...xs) : 0;
    const step = this.step();
    const dx = Math.max(step, Math.round((width * 1.5 || step * 10) / step) * step);
    return { kind, ids, count: kind === 'linear' ? 3 : 4, dx, dy: 0, angle: 360, center: 'origin', centerAt: [0, 0] };
  }

  /** Whether the next click picks a circular pattern's center rather than more curves. */
  readonly pickingCenter = createSignal(false);

  /** In a pattern tool: a click adds or takes away a curve, or picks the center when that's asked for. */
  private patternClick(sx: number, sy: number) {
    const setup = this.pattern[0]();
    if (!setup) return;
    let h = this.hit(sx, sy);
    if (this.pickingCenter[0]()) {
      // The origin never moves, so it wins over anything else that happens to be on it.
      const o = this.screen([0, 0]);
      if (Math.hypot(o[0] - sx, o[1] - sy) < POINT_HIT) h = 'origin';
      const at = h ? this.pointAt(h) ?? (this.entity(Number(h))?.type === 'point' ? this.entity(Number(h))!.at! : null) : null;
      if (!h || !at || isPartRef(h)) return toast('Click a point to turn the copies about: the origin, a point, an end or a center.');
      this.pattern[1]({ ...setup, center: h, centerAt: [...at] as V2 });
      this.pickingCenter[1](false);
      return;
    }
    if (!h || !/^\d+$/.test(h)) return;
    const id = Number(h);
    const e = this.entity(id);
    if (!e || !patternable(this.data.entities.find((x) => x.id === id)!)) return toast('Lines, arcs, circles, points and splines can be patterned.');
    const ids = setup.ids.includes(id) ? setup.ids.filter((x) => x !== id) : [...setup.ids, id];
    this.pattern[1](this.patternFor(setup.kind, ids, setup.ids.length ? setup : null));
    this.selection[1](ids.map(String));
  }

  /** Changes the pattern being set up. */
  setPattern(patch: Partial<PatternSetup>) {
    const p = this.pattern[0]();
    if (p) this.pattern[1]({ ...p, ...patch, count: Math.max(2, Math.min(100, Math.round(patch.count ?? p.count))) });
    this.invalidate();
  }

  /** The copies the pattern would make, for the preview. */
  patternCopies(): Omit<Ent, 'id'>[] {
    const p = this.pattern[0]();
    if (!p?.ids.length) return [];
    return patternPreview(p.ids.map((id) => this.entity(id)!).filter(Boolean), p);
  }

  /** Makes the pattern, and leaves the tool ready for another. */
  commitPattern() {
    const p = this.pattern[0]();
    if (!p?.ids.length) return;
    const ents = p.ids.map((id) => this.data.entities.find((x) => x.id === id)!).filter(Boolean);
    const built = patternBuild(ents, p, { ent: () => this.nextEntity++, con: () => this.nextConstraint++ });
    if (typeof built === 'string') return toast(built);
    this.pattern[1]({ ...p, ids: [] });
    this.selection[1]([]);
    void this.addBuilt(built);
  }

  pointerDown(sx: number, sy: number, shift: boolean, at = performance.now()) {
    this.sizing[1](null);
    // With a constraint tool on, each click picks one thing for it, and nothing gets dragged or boxed.
    if (this.constraintTool[0]()) {
      const h = this.hit(sx, sy);
      if (h && !isConstraintKey(h)) {
        this.toggleSelect(h);
        this.tryConstraint();
      }
      return;
    }
    const tool = this.tool[0]();
    this.free = shift && tool !== 'select';
    switch (tool) {
      case 'picture':
        this.pictures.down(sx, sy);
        break;
      case 'use': {
        const refs = this.usable(sx, sy);
        if (refs.length) this.bringIn(refs);
        else toast(`Click ${this.part ? 'an edge of the part, a face for all of its edges, or a curve of another sketch' : 'a curve of another sketch'}.`);
        break;
      }
      case 'select': {
        const h = this.hit(sx, sy);
        if (!h) {
          if (!shift) this.selection[1]([]);
          this.draft = { kind: 'box', a: [sx, sy], b: [sx, sy] };
          break;
        }
        // Each click adds to what's selected, and one on something selected takes it out, once it's let go without a
        // drag. A drag leaves the selection as it was.
        const had = this.selection[0]().includes(h);
        const out = () => { this.selection[1](this.selection[0]().filter((k) => k !== h)); };
        const tapped = had ? out : () => {}, pulled = had ? () => {} : out;
        if (!had) this.toggleSelect(h);
        if (isConstraintKey(h) && this.data.constraints.find((c) => c.id === conIdOf(h))?.value !== undefined) {
          // Twice quickly edits it, by when the clicks were made: a busy computer can be late to get to them. Otherwise it can be dragged somewhere better.
          const twice = this.lastLabelClick.key === h && at - this.lastLabelClick.at < 400;
          this.lastLabelClick = { key: h, at };
          if (twice) {
            // Its size is being typed, so it isn't left selected for Delete to take along later.
            out();
            this.openEditor(conIdOf(h));
          } else this.draft = { kind: 'dimdrag', id: conIdOf(h), press: [sx, sy], moved: false, editOnClick: false, tapped, pulled };
          break;
        }
        // A text: twice quickly types new words, and a drag moves it by its start, its other point following.
        const text = /^\d+$/.test(h) ? this.textOf(Number(h)) : undefined;
        if (text) {
          const twice = this.lastLabelClick.key === h && at - this.lastLabelClick.at < 400;
          this.lastLabelClick = { key: h, at };
          if (twice) {
            out();
            this.openTextEditor(text.id);
          } else this.draft = { kind: 'drag', grab: `${text.at}`, last: this.local(sx, sy), press: [sx, sy], moved: false, tapped, pulled };
          break;
        }
        // A part's corners and edges, and what's projected from them, stay where the part puts them.
        if (!isConstraintKey(h) && !isPartRef(h) && !isProjected(this.entity(Number(h.split('.')[0]))) && h !== 'origin' && h !== 'x_axis' && h !== 'y_axis') {
          const grab = isPointRef(h) || this.entity(Number(h))?.type === 'point' ? h : { edge: Number(h) };
          this.draft = { kind: 'drag', grab, last: this.local(sx, sy), press: [sx, sy], moved: false, tapped, pulled };
        } else tapped();
        break;
      }
      case 'line': {
        const d = this.draft;
        if (d?.kind === 'line') this.commitLine(this.makeSnap(sx, sy, d.start));
        else {
          const s = this.makeSnap(sx, sy);
          this.draft = { kind: 'line', start: s.p, snap: s, pressed: [sx, sy] };
        }
        break;
      }
      case 'rect': {
        const d = this.draft;
        if (d?.kind === 'rect') this.commitRect(this.makeSnap(sx, sy));
        else {
          const s = this.makeSnap(sx, sy);
          this.draft = { kind: 'rect', a: s.p, snap: s, pressed: [sx, sy] };
        }
        break;
      }
      case 'circle': {
        const d = this.draft;
        if (d?.kind === 'circle') this.commitCircle(this.makeSnap(sx, sy));
        else {
          const s = this.makeSnap(sx, sy);
          this.draft = { kind: 'circle', c: s.p, snap: s, pressed: [sx, sy] };
        }
        break;
      }
      case 'rect-center': {
        const d = this.draft;
        if (d?.kind === 'rect-center') this.commitRectCenter(this.makeSnap(sx, sy));
        else {
          const s = this.makeSnap(sx, sy);
          this.draft = { kind: 'rect-center', c: s.p, snap: s, pressed: [sx, sy] };
        }
        break;
      }
      case 'circle-3pt': {
        const d = this.draft;
        const s = this.makeSnap(sx, sy);
        if (d?.kind !== 'circle-3pt') this.draft = { kind: 'circle-3pt', pts: [s.p], snaps: [s] };
        else if (d.pts.length < 2) { d.pts.push(s.p); d.snaps.push(s); }
        else this.commitCircle3(s);
        break;
      }
      case 'arc-tangent': {
        const d = this.draft;
        const s = this.makeSnap(sx, sy);
        if (d?.kind === 'arc-tangent') this.commitTangentArc(s);
        else this.beginTangentArc(s);
        break;
      }
      case 'arc': {
        const d = this.draft;
        const s = this.makeSnap(sx, sy);
        if (d?.kind !== 'arc') this.draft = { kind: 'arc', a: s.p, snap: s };
        else if (!d.b) { d.b = s.p; d.bSnap = s; }
        else this.commitArc(s.p);
        break;
      }
      case 'arc-center': {
        const d = this.draft;
        const s = this.makeSnap(sx, sy);
        if (d?.kind !== 'arc-center') this.draft = { kind: 'arc-center', c: s.p, snap: s };
        else if (!d.s) { d.s = s.p; d.sSnap = s; }
        else this.commitArcCenter(s);
        break;
      }
      case 'slot': {
        const d = this.draft;
        const s = this.makeSnap(sx, sy, d?.kind === 'slot' && !d.b ? d.a : undefined);
        if (d?.kind !== 'slot') this.draft = { kind: 'slot', a: s.p, snap: s };
        else if (!d.b) { if (dist2(d.a, s.p) > this.camera.worldPerPixel * 3) { d.b = s.p; d.bSnap = s; } }
        else this.commitSlot(s.p);
        break;
      }
      case 'polygon': {
        const d = this.draft;
        const s = this.makeSnap(sx, sy);
        if (d?.kind !== 'polygon') this.draft = { kind: 'polygon', c: s.p, snap: s };
        else this.commitPolygon(s);
        break;
      }
      case 'ellipse': {
        const d = this.draft;
        const s = this.makeSnap(sx, sy, d?.kind === 'ellipse' && !d.m ? d.c : undefined);
        if (d?.kind !== 'ellipse') this.draft = { kind: 'ellipse', c: s.p, snap: s };
        else if (!d.m) { if (dist2(d.c, s.p) > this.camera.worldPerPixel * 3) { d.m = s.p; d.mSnap = s; } }
        else this.commitEllipse(s);
        break;
      }
      case 'spline': {
        const d = this.draft;
        if (this.closing(sx, sy)) { this.commitSpline(true); break; }
        const s = this.makeSnap(sx, sy, undefined);
        if (d?.kind !== 'spline') this.draft = { kind: 'spline', pts: [s.p], snaps: [s] };
        else {
          // Clicking the same spot twice finishes, as does landing back on a point.
          const last = this.screen(d.pts[d.pts.length - 1]);
          if (Math.hypot(last[0] - sx, last[1] - sy) < 4) this.commitSpline();
          else {
            d.pts.push(s.p);
            d.snaps.push(s);
            if (s.ref) this.commitSpline();
          }
        }
        break;
      }
      case 'trim':
        this.wasCut(this.trimAt(sx, sy));
        break;
      case 'mirror':
        this.mirrorClick(sx, sy);
        break;
      case 'sketch-fillet':
        this.filletCorner(sx, sy);
        break;
      case 'offset':
        this.offsetClick(sx, sy);
        break;
      case 'extend':
        this.wasCut(this.extendAt(sx, sy));
        break;
      case 'sketch-linear':
      case 'sketch-circular':
        this.patternClick(sx, sy);
        break;
      case 'text':
        this.placeText(sx, sy);
        break;
      case 'point': {
        const s = this.makeSnap(sx, sy);
        const e = this.newEnt({ type: 'point', at: [...s.p] as V2 });
        void this.addDrawn([e], [], this.snapCons(`${e.id}`, s));
        break;
      }
      case 'dimension':
        this.dimensionClick(sx, sy);
        break;
    }
    this.invalidate();
  }

  /** The mark of what the next click would take goes with the pointer, unless something's being drawn to it. */
  pointerLeft() {
    if (this.draft) return;
    this.snap = null;
    this.hover = null;
    this.invalidate();
  }
  /** Whether the view has been moved under the pointer since: then the mark isn't where the pointer is any more. */
  pointerOff() {
    if (!this.pointer) return false;
    const [x, y] = this.screen(this.cursor);
    return Math.hypot(x - this.pointer[0], y - this.pointer[1]) > 2;
  }

  pointerMove(sx: number, sy: number, shift = false) {
    this.cursor = this.local(sx, sy);
    this.pointer = [sx, sy];
    this.free = shift && this.tool[0]() !== 'select';
    const d = this.draft;
    const tool = this.tool[0]();
    if (d?.kind === 'drag') {
      // A hand that shakes a little on a click doesn't move what it clicks.
      if (!d.moved && Math.hypot(sx - d.press[0], sy - d.press[1]) <= 3) return;
      if (!d.moved) this.remember((d.was = this.snapshot()));
      d.moved = true;
      this.dragTo(this.cursor);
    } else if (d?.kind === 'dimdrag') {
      if (Math.hypot(sx - d.press[0], sy - d.press[1]) > 3) d.moved = true;
      if (d.moved) this.places.set(d.id, [...this.cursor] as V2);
    } else if (d?.kind === 'box') {
      d.b = [sx, sy];
    } else if (tool === 'picture') {
      this.pictures.move(sx, sy);
    } else if (tool === 'select' || tool === 'dimension' || tool === 'sketch-fillet') {
      this.hover = this.hit(sx, sy);
    } else if (tool === 'mirror') {
      const h = this.hit(sx, sy);
      this.hover = h && /^\d+$/.test(h) ? h : null;
    } else if (tool === 'trim') {
      this.trimming = this.cutsLeft ? null : this.trimPiece(sx, sy)?.polyline ?? null;
    } else if (tool === 'extend') {
      const piece = this.cutsLeft ? null : this.extendPiece(sx, sy);
      this.extending = piece?.polyline.length ? piece.polyline : null;
      this.hover = piece ? String(piece.e.id) : null;
    } else if (tool === 'offset') {
      if (d?.kind === 'offset') {
        d.d = this.offsetTo(d.chains);
        this.offsetHover = [];
      } else this.offsetHover = this.chainAt(sx, sy).flatMap((c) => c.links.map((l) => l.e.id));
      this.partHover = this.offsetHover.filter((id) => id < 0).map((id) => `pe${-1 - id}`);
    } else if (tool === 'use') {
      this.partHover = this.usable(sx, sy);
    } else if (tool === 'sketch-linear' || tool === 'sketch-circular') {
      const h = this.hit(sx, sy);
      this.hover = h && (this.pickingCenter[0]() ? h === 'origin' || isPointRef(h) || this.entity(Number(h))?.type === 'point' : /^\d+$/.test(h)) ? h : null;
    } else {
      const from = d?.kind === 'line' ? d.start : d?.kind === 'slot' && !d.b ? d.a : d?.kind === 'ellipse' && !d.m ? d.c : undefined;
      this.snap = this.closing(sx, sy) ?? this.makeSnap(sx, sy, from);
      this.hover = null;
    }
    this.invalidate();
  }

  pointerUp(sx: number, sy: number) {
    this.pictures.up();
    const d = this.draft;
    if (!d) return;
    if (d.kind === 'drag') {
      this.endDrag(d);
      this.draft = null;
      (d.moved ? d.pulled : d.tapped)();
    } else if (d.kind === 'dimdrag') {
      this.draft = null;
      (d.moved ? d.pulled : d.tapped)?.();
      if (!d.moved && d.editOnClick) this.openEditor(d.id);
    } else if (d.kind === 'dim') {
      // Press, pull and release places it in one go.
      const pressed = d.pressed;
      d.pressed = null;
      if (pressed && Math.hypot(sx - pressed[0], sy - pressed[1]) > 5) this.placeDimension();
    } else if (d.kind === 'box') {
      this.boxSelect(d.a, d.b);
      this.draft = null;
    } else if ('pressed' in d && d.pressed) {
      // Press, drag, release draws in one go. A plain click leaves the tool waiting for the next click.
      const moved = Math.hypot(sx - d.pressed[0], sy - d.pressed[1]) > 5;
      d.pressed = null;
      if (moved) {
        if (d.kind === 'line') this.commitLine(this.makeSnap(sx, sy, d.start));
        if (d.kind === 'rect') this.commitRect(this.makeSnap(sx, sy));
        if (d.kind === 'circle') this.commitCircle(this.makeSnap(sx, sy));
        if (d.kind === 'rect-center') this.commitRectCenter(this.makeSnap(sx, sy));
      }
    }
    this.invalidate();
  }

  private dragTo(to: V2) {
    const d = this.draft;
    if (d?.kind !== 'drag') return;
    if (this.dragBusy) this.dragNext = to;
    else this.dragging = this.drag(d, to);
  }

  /**
   * Drags an ellipse by its rim, which sets its radii so that the rim is at the pointer: near the end of an axis only that
   * one, elsewhere both. False once they're all set, and then `rim` says how far its center is, for it to be moved by that.
   */
  private async dragOval(d: Dragging, id: number, to: V2): Promise<boolean> {
    d.base ??= this.snapshot();
    const data = (JSON.parse(d.base) as { d: SketchData }).d, e = data.entities.find((x) => x.id === id)!;
    const { c, a, b, u } = axesOf(e), held = d.last, t = (d.at ??= ellipseParam(e, held)), co = Math.cos(t), si = Math.sin(t);
    const [x, y] = alongAxes(e, to), least = 1e-3 * Math.min(a, b);
    // The two ends of an elliptical arc stay where they are around it.
    const ends = e.type === 'ellipse' ? [] : [e.start!, e.end!].map((p) => ellipseParam(e, p));
    const sized = async (na: number, nb: number, fixed: boolean) => {
      const n: Ent = { ...e, major: [c[0] + u[0] * na, c[1] + u[1] * na], minor: nb };
      if (ends.length) { n.start = ellipseAt(n, ends[0]).p; n.end = ellipseAt(n, ends[1]).p; }
      const out = await this.solvedWith({ ...data, entities: data.entities.map((q) => (q.id === id ? n : q)) }, [], fixed ? [{ id: 2_000_000_000, type: 'fix', what: `${id}`, at: fixedAt(n) }] : []);
      const got = out?.entities.find((q) => q.id === id), now = got && axesOf(got);
      if (!out || !now || Math.abs(now.a - na) + Math.abs(now.b - nb) > 1e-6 * (na + nb)) return false;
      this.data = out;
      this.invalidate();
      return true;
    };
    const na = Math.abs(co) < 0.35 ? a : Math.max(least, x / co), nb = Math.abs(si) < 0.35 ? b : Math.max(least, y / si);
    // With one of them set, the other goes on by itself.
    const only = (free: 'a' | 'b') => {
      const cos = Math.min(0.94, Math.abs(x / a)), sin = Math.min(0.94, Math.abs(y / b));
      return free === 'b' ? sized(a, Math.max(least, Math.abs(y) / Math.sqrt(1 - cos * cos)), true) : sized(Math.max(least, Math.abs(x) / Math.sqrt(1 - sin * sin)), b, true);
    };
    if ((await sized(na, nb, true)) || (await sized(na, nb, false))) return true;
    const first = Math.abs(co) > Math.abs(si) ? 'a' : 'b';
    if ((await only(first)) || (await only(first === 'a' ? 'b' : 'a'))) return true;
    d.rim ??= [c[0] - held[0], c[1] - held[1]];
    return false;
  }

  private async drag(d: Dragging, to: V2): Promise<void> {
    this.dragBusy = true;
    d.base ??= this.snapshot();
    const ask = (grab: unknown, to: V2, sketch = this.data) => engine.call('sketch_drag', { sketch, grab, to, parameters: namedValues(), ...this.where() });
    const byCenter = (edge: number, [x, y]: V2) => ask(`${edge}.center`, [to[0] + x, to[1] + y]);
    try {
      let r: Awaited<ReturnType<typeof ask>> | null;
      // One held on a point of the sketch goes by that.
      const pinned = typeof d.grab === 'string' && /\.t\d+$/.test(d.grab) ? this.pinsOf(Number(d.grab.split('.')[0])).find(([k]) => d.grab === `${(d.grab as string).split('.')[0]}.t${k}`) : undefined;
      if (pinned) d.grab = pinned[1];
      const before = { d: this.data, l: JSON.parse(JSON.stringify(this.links)) as SketchLinks }, inside = typeof d.grab === 'string' ? /^(\d+)\.t(\d+)$/.exec(d.grab) : null;
      const kept = !!inside && !!keptAt(this.data.entities.find((e) => e.id === Number(inside[1]))!), through = kept ? null : inside;
      const oval = typeof d.grab === 'string' || d.rim ? undefined : this.data.entities.find((e) => e.id === (d.grab as { edge: number }).edge && isElliptic(e));
      if (through) {
        await this.dragThrough(d, Number(through[1]), Number(through[2]), to);
        r = null;
        d.last = to;
        this.invalidate();
      } else if (oval) {
        const got = await this.dragOval(d, oval.id, to);
        r = got ? null : await byCenter(oval.id, d.rim!);
      } else if (typeof d.grab === 'string') {
        r = await ask(d.grab, to, kept ? this.withoutPins(this.data) : this.unpinned());
      }
      else if (d.rim) r = await byCenter(d.grab.edge, d.rim);
      else {
        const edge = d.grab.edge, round = (this.data.entities.find((e) => e.id === edge) ?? {}) as { center?: V2; radius?: number };
        r = await ask({ edge, at: d.last }, to);
        // A rim sets the size, and where that's set already it takes the whole circle along instead.
        if (r.ok && round.center && round.radius !== undefined) {
          const { center, radius } = round, tiny = 1e-6 * Math.max(1, radius);
          const got = JSON.parse(r.text).sketch.entities.find((e: any) => e.id === edge)?.radius ?? radius;
          const wanted = Math.hypot(to[0] - center[0], to[1] - center[1]);
          // Along the rim there's no telling yet, and nothing has moved: the place it was taken by stays the one to go from.
          if (Math.abs(got - radius) <= tiny) {
            const along = Math.abs(wanted - radius) <= 1e-3 * radius;
            if (!along) d.rim = [center[0] - d.last[0], center[1] - d.last[1]];
            r = d.rim ? await byCenter(edge, d.rim) : null;
          }
        }
      }
      if (r?.ok) {
        this.takePlaces(JSON.parse(r.text).sketch);
        await this.keepThrough(before, typeof d.grab === 'string' ? undefined : d.grab.edge, typeof d.grab === 'string' ? d.grab : undefined, this.data.entities.some(keptAt) ? (JSON.parse(d.base) as { d: SketchData }).d : undefined);
        d.last = to;
        this.invalidate();
      }
      // An offset of what's dragged goes along where it can. Whether it can is settled once it's let go.
      this.remakeOffsets();
    } catch (e) {
      this.dragLast = this.dragNext = null;
      throw e;
    } finally {
      this.dragBusy = false;
    }
    // Where it was let go comes before anything dragged since.
    const last = this.dragLast, next = this.dragNext;
    this.dragLast = null;
    if (last) return this.drag(last.d, last.to);
    this.dragNext = null;
    if (next) this.dragTo(next);
  }

  /** Lets go. What the solver hasn't answered yet still counts, or a quick drag would stop short of where it was let go. */
  private endDrag(d: Dragging) {
    if (this.dragBusy && this.dragNext) this.dragLast = { d, to: this.dragNext };
    this.dragNext = null;
    void this.enqueue(async () => {
      await this.dragging.catch(() => {});
      await this.solve();
      const why = d.moved ? await this.followOffsets() : null;
      if (why || (d.moved && !this.movedSince(d.was!))) {
        this.forget();
        await this.solve();
        if (why) toast(why);
      }
      await this.refreshRegions();
      this.invalidate();
    });
  }

  private toggleSelect(key: string) {
    this.boxed.delete(key);
    const [get, set] = this.selection;
    set(get().includes(key) ? get().filter((k) => k !== key) : [...get(), key]);
  }

  /** Points a box took along, which stand back where they'd be in the way of what else it took. */
  private boxed = new Set<string>();
  /** What's selected, without those points, unless there's nothing else. */
  private meant(): string[] {
    const all = this.selection[0](), own = all.filter((k) => !this.boxed.has(k));
    return own.length ? own : all;
  }

  /**
   * From left to right a box takes what's all inside it, from right to left whatever it touches, as in Onshape. Ends and
   * centers in it are taken too, but for those of a curve that's in it whole, which goes for them.
   */
  private boxSelect(a: [number, number], b: [number, number]) {
    const box = boxFrom(a, b);
    if (box.w < 4 && box.h < 4) return;
    const inBox = (p: V2) => holds(box, this.screen(p));
    const curves: string[] = [], points: string[] = [];
    const joined = (x: string, y: string) => this.data.constraints.some((c) => c.type === 'coincident' && ((c.a === x && c.b === y) || (c.a === y && c.b === x)));
    for (const e of this.shown()) {
      const line = polyline(e);
      if (!line.length) {
        const own = this.handles(e);
        if (own.length && own.every((q) => inBox(q.p))) curves.push(String(e.id));
        continue;
      }
      const whole = line.every(inBox);
      if (whole || (box.touch && crossesAny(box, line.map((p) => this.screen(p))))) curves.push(String(e.id));
      if (!whole) for (const { ref, p } of this.handles(e)) if (inBox(p) && !points.some((x) => joined(x, ref))) points.push(ref);
    }
    const had = this.selection[0](), fresh = points.filter((k) => !had.includes(k));
    this.boxed = new Set([...[...this.boxed].filter((k) => had.includes(k)), ...fresh]);
    this.selection[1]([...new Set([...had, ...curves, ...points])]);
  }

  setTool(t: Tool) {
    this.sizing[1](null);
    // Mirror takes what's selected as what to mirror, once the line is clicked.
    this.mirrorPending = t === 'mirror' ? this.selection[0]().filter((r) => /^\d+$/.test(r)).map(Number) : [];
    this.mirrorLine[1](null);
    if (t === 'mirror') this.selection[1]([]);
    this.draft = null;
    this.snap = null;
    this.trimming = null;
    this.extending = null;
    this.offsetHover = [];
    this.partHover = [];
    this.hover = null;
    const chosen = this.meant();
    this.constraintTool[1](null);
    this.pickingCenter[1](false);
    // A pattern starts from what's selected, and the selection then shows what it copies.
    if (t === 'sketch-linear' || t === 'sketch-circular') {
      const ids = this.patternIds(this.selection[0]());
      this.pattern[1](this.patternFor(t === 'sketch-linear' ? 'linear' : 'circular', ids, null));
      this.selection[1](ids.map(String));
    } else this.pattern[1](null);
    if (this.tool[0]() === 'picture') this.pictures.end();
    this.tool[1](t);
    if (t === 'picture') { this.selection[1]([]); this.pictures.begin(); }
    // Offset takes what's selected, and goes straight to how far.
    if (t === 'offset') this.offsetSelection();
    if (t === 'dimension') this.dimensionSelection(chosen);
    this.invalidate();
  }

  /** One step back: the drawing in progress, then the tool, then the selection. False when there's nothing left to step back from. */
  /** Stops what's going on, and leaves nothing selected either way. False when there was nothing to stop or clear. */
  escape(): boolean {
    const had = this.selection[0]().length > 0, did = this.stopOne();
    if (had) this.selection[1]([]);
    return did || had;
  }

  private stopOne(): boolean {
    this.sizing[1](null);
    if (this.clash[0]()) {
      this.clash[1](null);
      return true;
    }
    this.snap = null;
    this.invalidate();
    if (this.pictures.stop()) return true;
    if (this.tool[0]() === 'mirror' && this.mirrorLine[0]() !== null) {
      this.mirrorLine[1](null);
      this.selection[1]([]);
      return true;
    }
    if (this.editing[0]()) {
      this.editing[1](null);
      return true;
    }
    if (this.textEditing[0]()) {
      this.textEditing[1](null);
      return true;
    }
    if (this.pickingCenter[0]()) {
      this.pickingCenter[1](false);
      return true;
    }
    const pattern = this.pattern[0]();
    if (pattern?.ids.length) {
      this.pattern[1]({ ...pattern, ids: [] });
      this.selection[1]([]);
      return true;
    }
    if (this.draft) {
      if (this.draft.kind === 'spline') this.commitSpline();
      else this.draft = null;
      return true;
    }
    if (this.constraintTool[0]()) {
      this.constraintTool[1](null);
      this.selection[1]([]);
      return true;
    }
    if (this.selection[0]().length) {
      this.selection[1]([]);
      return true;
    }
    if (this.tool[0]() !== 'select') {
      this.setTool('select');
      return true;
    }
    return false;
  }

  selectAll() {
    if (this.tool[0]() !== 'select') this.setTool('select');
    this.selection[1]([...this.shown(), ...this.texts()].map((e) => String(e.id)));
    this.invalidate();
  }

  /** Selects what a right click lands on, unless it's selected already: the menu is about all that is. */
  selectAt(sx: number, sy: number) {
    if (this.tool[0]() !== 'select' || this.constraintTool[0]()) return;
    const key = this.hit(sx, sy);
    // Beside everything it's about what's selected, if anything is: the axes run right across the view, so they're beside.
    const chosen = this.selection[0](), beside = !key || (chosen.length > 0 && (key === 'x_axis' || key === 'y_axis'));
    if (!beside && !chosen.includes(key!)) this.selection[1]([key!]);
    this.invalidate();
  }

  deleteSelection() {
    if (this.tool[0]() === 'picture') return this.pictures.remove();
    const keys = this.meant();
    if (!keys.length) return;
    const cons = new Set(keys.filter(isConstraintKey).map(conIdOf));
    const ents = new Set(keys.filter((k) => !isConstraintKey(k) && !k.includes('.') && /^\d+$/.test(k)).map(Number));
    // Selecting one end of a line or a circle's center means the whole thing, when deleting.
    for (const k of keys) if (k.includes('.')) ents.add(Number(k.split('.')[0]));
    // A text goes with either of its points, and they with it.
    for (const t of this.texts()) if (ents.has(t.id) || ents.has(t.at) || ents.has(t.up)) [t.id, t.at, t.up].forEach((x) => ents.add(x));
    if (!cons.size && !ents.size) return;
    const uses = (c: Con) =>
      [c.a, c.b, c.of, c.about, c.point, c.line, c.what].some((r) => typeof r === 'string' && ents.has(Number(r.split('.')[0])));
    void this.change((d) => {
      d.entities = d.entities.filter((e) => !ents.has(e.id));
      d.constraints = d.constraints.filter((c) => !cons.has(c.id) && !uses(c));
      if (d.texts) d.texts = (d.texts as SketchText[]).filter((t) => !ents.has(t.id));
    });
    this.selection[1]([]);
  }

  /**
   * Copies what's selected, with the constraints and dimensions between those things, for pasting into this sketch or
   * another, as Onshape's sketch copy does. A point or end selected brings its whole curve.
   */
  copySelection(): boolean {
    const keys = this.meant();
    const ids = new Set<number>();
    for (const k of keys) if (/^\d+(\.\w+)?$/.test(k)) ids.add(Number(k.split('.')[0]));
    // A text comes with the two points that place it, and either point brings its text.
    const texts = this.texts().filter((t) => ids.has(t.id) || ids.has(t.at) || ids.has(t.up));
    for (const t of texts) ids.add(t.at).add(t.up);
    const ents = this.data.entities.filter((e) => ids.has(e.id) && !isProjected(e));
    if (!ents.length) return false;
    const kept = new Set(ents.map((e) => e.id));
    const REF_FIELDS = ['a', 'b', 'of', 'about', 'point', 'line', 'what'] as const;
    // Only constraints that are wholly among what's copied: one to the origin or a part would pin the copy back.
    const own = new Set(ents.flatMap((e) => (e.type === 'spline' ? this.closingOf(e.id, this.data) : [])).concat(Object.values(this.links.offsets).flatMap((o) => fixesOf(this.data, this.links, o))));
    const copies = Object.fromEntries(Object.entries(this.links.copies).filter(([k, c]) => kept.has(Number(k)) && kept.has(c.of) && c.about !== undefined && kept.has(c.about)));
    const cons = this.data.constraints.filter((c) => {
      if (own.has(c)) return false;
      const refs = REF_FIELDS.map((f) => c[f]).filter((r): r is string => typeof r === 'string');
      return refs.length > 0 && refs.every((r) => /^\d+(\.\w+)?$/.test(r) && kept.has(Number(r.split('.')[0])));
    });
    // Its middle as it shows, letters and all, for a paste to centre on the pointer.
    const shown = [...ents.flatMap((e) => pointsOf(e).map((p) => p.p)), ...texts.flatMap((t) => (this.textOutlines.get(t.id) ?? []).flat())];
    const xs = shown.map((p) => p[0]), ys = shown.map((p) => p[1]);
    const middle: V2 = [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2];
    sketchClipboard = JSON.parse(JSON.stringify({ ents, cons, texts, middle, splines: Object.fromEntries(Object.entries(this.links.splines).filter(([k]) => kept.has(Number(k)))), copies }));
    const placing = new Set(texts.flatMap((t) => [t.at, t.up]));
    const curves = ents.filter((e) => !placing.has(e.id)).length;
    const what = [curves ? (curves === 1 ? 'one curve' : `${curves} curves`) : '', texts.length ? (texts.length === 1 ? 'one text' : `${texts.length} texts`) : ''].filter(Boolean).join(' and ');
    copiedLast = true;
    toast(`Copied ${what}. Ctrl V pastes ${curves + texts.length === 1 ? 'it' : 'them'} at the pointer.`);
    return true;
  }

  /** Pastes what was copied, centred on the pointer, with new ids, and selects it so it can be dragged into place. */
  pasteClipboard(): boolean {
    const clip = sketchClipboard;
    if (!clip) return false;
    const pts = clip.ents.flatMap((e) => pointsOf(e).map((p) => p.p));
    if (!pts.length) return false;
    const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
    const middle = clip.middle ?? [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2];
    const dx = this.cursor[0] - middle[0];
    const dy = this.cursor[1] - middle[1];
    const move = (v: unknown) => (Array.isArray(v) && v.length === 2 && v.every((n) => typeof n === 'number') ? [v[0] + dx, v[1] + dy] : v);
    const ids = new Map<number, number>();
    const ents = clip.ents.map((e) => {
      const copy: any = { ...JSON.parse(JSON.stringify(e)), id: this.nextEntity++ };
      ids.set(e.id, copy.id);
      for (const k of ['start', 'end', 'center', 'major', 'at']) if (k in copy) copy[k] = move(copy[k]);
      if (Array.isArray(copy.points)) copy.points = copy.points.map(move);
      return copy as Ent;
    });
    const remap = (r: unknown) => {
      if (typeof r !== 'string') return r;
      const [id, part] = r.split('.');
      return `${ids.get(Number(id)) ?? id}${part ? `.${part}` : ''}`;
    };
    const cons = clip.cons.map((c) => {
      const copy: any = { ...JSON.parse(JSON.stringify(c)), id: this.nextConstraint++ };
      for (const k of ['a', 'b', 'of', 'about', 'point', 'line', 'what']) if (k in copy) copy[k] = remap(copy[k]);
      return copy as Con;
    });
    const texts = (clip.texts ?? []).map((t) => ({ ...t, id: this.nextEntity++, at: ids.get(t.at) ?? t.at, up: ids.get(t.up) ?? t.up }));
    const placing = new Set(texts.flatMap((t) => [t.at, t.up]));
    void this.change((d) => {
      d.entities.push(...ents);
      d.constraints.push(...cons);
      if (texts.length) d.texts = [...((d.texts ?? []) as SketchText[]), ...texts];
      for (const [k, c] of Object.entries(clip.copies ?? {})) {
        const copy = ids.get(Number(k))!, of = ids.get(c.of)!, about = ids.get(c.about!)!;
        this.links.copies[copy] = { of, about };
        this.links.hiddenCons.push(...this.mirrorCons(copy, d).filter((x) => !/\.start$/.test(x.a!)).map((x) => x.id));
      }
      for (const [k, v] of Object.entries(clip.splines ?? {})) this.links.splines[ids.get(Number(k))!] = { u: v.u, pins: Object.fromEntries(Object.entries(v.pins).map(([i, ref]) => [i, String(remap(ref))])) };
      for (const e of ents) if (e.type === 'spline' && this.closed(e)) this.closeUp(e, d, e.id in this.links.copies ? 'follows' : 'own');
    }).then(() => this.selection[1]([...ents.filter((e) => !placing.has(e.id)).map((e) => String(e.id)), ...texts.map((t) => String(t.id))]));
    return true;
  }

  /** Turns what's selected into construction geometry or back, or with nothing selected, whether new lines come out that way. */
  toggleConstruction() {
    const ids = this.selection[0]().filter((k) => /^\d+$/.test(k)).map(Number);
    if (!ids.length) {
      this.constructing[1](!this.constructing[0]());
      return;
    }
    void this.change((d) => {
      for (const e of d.entities) {
        if (ids.includes(e.id)) {
          if (e.construction) delete e.construction;
          else e.construction = true;
        }
      }
    });
  }

  /** What the selection is made of, so the toolbar can offer only constraints that apply. */
  picks(chosen = this.selection[0]()) {
    const keys = chosen.filter((k) => !isConstraintKey(k));
    const points = keys.filter((k) => isPointRef(k) || isPartCorner(k) || this.thing(k)?.type === 'point');
    const edges = keys.filter((k) => !points.includes(k));
    const lines = edges.filter((k) => k === 'x_axis' || k === 'y_axis' || this.thing(k)?.type === 'line');
    const curves = edges.filter((k) => ['circle', 'arc', 'ellipse', 'elliptical_arc'].includes(this.thing(k)?.type ?? ''));
    return { points, lines, curves, edges, count: keys.length };
  }

  /** Each constraint this selection allows, as the constraints it would add. */
  constraintsFor(type: string): Omit<Con, 'id'>[] | null {
    const chosen = this.selection[0](), made = this.constraintsOf(type, chosen);
    if (made || !chosen.some((k) => this.boxed.has(k))) return made;
    // With what a box took it's about its curves, or, for joining, about the two ends in it.
    const ends = chosen.filter((k) => this.boxed.has(k));
    return type === 'coincident' ? (ends.length === 2 ? this.constraintsOf(type, ends) : null) : this.constraintsOf(type, this.meant());
  }
  private constraintsOf(type: string, chosen: string[]): Omit<Con, 'id'>[] | null {
    const { points, lines, curves, edges, count } = this.picks(chosen);
    const onlyLines = lines.length === count;
    const realLines = lines.filter((l) => /^\d+$/.test(l)), anyLines = lines.filter((l) => !l.endsWith('_axis'));
    switch (type) {
      case 'horizontal':
      case 'vertical':
        if (realLines.length === count && count >= 1) return realLines.map((a) => ({ type, a }));
        if (points.length === 2 && count === 2) return [{ type, a: points[0], b: points[1] }];
        return null;
      case 'coincident':
        if (points.length >= 2 && points.length === count) return points.slice(1).map((b) => ({ type, a: points[0], b }));
        if (points.length === 1 && edges.length === 1 && count === 2) return [{ type, a: points[0], b: edges[0] }];
        return null;
      case 'parallel':
        return onlyLines && count >= 2 ? lines.slice(1).map((b) => ({ type, a: lines[0], b })) : null;
      case 'perpendicular':
        return onlyLines && count === 2 ? [{ type, a: lines[0], b: lines[1] }] : null;
      case 'equal':
        if (anyLines.length === count && count >= 2) return anyLines.slice(1).map((b) => ({ type, a: anyLines[0], b }));
        if (curves.length === count && count >= 2) return curves.slice(1).map((b) => ({ type, a: curves[0], b }));
        return null;
      case 'tangent':
        return count === 2 ? this.tangentFor([...points, ...edges]) : null;
      case 'concentric': {
        // A part's round edge counts as well, and a point goes to the center, as in Onshape.
        const round = edges.filter((k) => curves.includes(k) || (isPartEdge(k) && this.part?.edges[partIndex(k)]?.curve === 'circle'));
        if (count !== 2 || !round.length) return null;
        if (round.length === 2) return [{ type, a: round[0], b: round[1] }];
        return points.length === 1 && points[0] !== `${round[0]}.center` ? [{ type: 'coincident', a: points[0], b: `${round[0]}.center` }] : null;
      }
      case 'midpoint':
        return count === 2 && points.length === 1 && anyLines.length === 1 ? [{ type, point: points[0], line: anyLines[0] }] : null;
      case 'symmetric':
        return count === 3 && points.length === 2 && lines.length === 1 ? [{ type, a: points[0], b: points[1], about: lines[0] }] : null;
      case 'fix': {
        if (count !== 1) return null;
        const k = chosen.find((s) => !isConstraintKey(s))!;
        if (k === 'origin' || k === 'x_axis' || k === 'y_axis') return null;
        const p = this.pointAt(k);
        if (p) return [{ type, what: k, at: [...p] }];
        const e = this.entity(Number(k));
        if (e?.type === 'line') return [{ type, what: k, at: [...e.start!, ...e.end!] }];
        if (e?.type === 'circle') return [{ type, what: k, at: [...e.center!, e.radius!] }];
        if (e?.type === 'arc') return [{ type, what: k, at: [...e.center!, e.radius!, ...e.start!, ...e.end!] }];
        if (e && isElliptic(e)) return [{ type, what: k, at: fixedAt(e) }];
        return null;
      }
    }
    return null;
  }

  /** The curves a pick can mean: itself, or for an end of one, that one and whatever else ends there. */
  private curvesAt(k: string): string[] {
    if (!/\.(start|end|t\d+)$/.test(k)) return this.pointAt(k) ? [] : [k];
    const own = k.split('.')[0], p = this.pointAt(k);
    return !p ? [] : [own, ...this.shown().filter((e) => String(e.id) !== own && this.handles(e).some(({ ref, p: q }) => /\.(start|end)$/.test(ref) && dist2(p, q) < 1e-6)).map((e) => String(e.id))];
  }
  /**
   * What makes two curves tangent. A spline is only ever that at an end that's on the other's end or on the curve, so the
   * nearest one is joined to it as well if it isn't.
   */
  private tangentFor(keys: string[]): Omit<Con, 'id'>[] | null {
    const type = 'tangent', kind = (k: string) => (this.isText(k) ? undefined : this.thing(k)?.type), curved = (k: string) => ['circle', 'arc', 'ellipse', 'elliptical_arc', 'spline'].includes(kind(k) ?? '');
    const [one, two] = keys.map((k) => this.curvesAt(k));
    for (const x of one) for (const y of two) {
      if (x === y || !kind(x) || !kind(y) || (!curved(x) && !curved(y)) || ![x, y].every((k) => curved(k) || kind(k) === 'line')) continue;
      const [a, b] = curved(x) && !curved(y) ? [y, x] : [x, y];
      if (kind(a) !== 'spline' && kind(b) !== 'spline') return [{ type, a, b }];
      const join = this.joinFor(a, b);
      return join ? [...(join === true ? [] : [join]), { type, a, b }] : null;
    }
    return null;
  }
  private isText = (k: string) => !!this.textOf(Number(k));
  /** How a spline's end comes onto another curve: already, by a constraint, or not at all. A closed one can meet it at any of its points. */
  private joinFor(a: string, b: string): Omit<Con, 'id'> | true | null {
    const px = this.camera.worldPerPixel, ends = (k: string) => { const e = this.thing(k); return e && !isPartRef(k) && (e.type !== 'spline' || e.closed || !this.closed(e)) ? this.handles(e).filter(({ ref }) => /\.(start|end)$/.test(ref) || (e.type === 'spline' && e.closed)) : []; };
    const of = (k: string) => this.thing(k)?.type === 'spline', ea = ends(a), eb = ends(b);
    // An end held on a closed one between its points is there already.
    if ([a, b].some((k) => this.thing(k)?.closed) && this.saysJoined(a, b)) return true;
    let best: { d: number; con: Omit<Con, 'id'> } | null = null;
    // An end on an end wins over one on the curve beside it by a little, as that's how things are joined.
    for (const p of ea) for (const q of eb) if (of(a) || of(b)) { const d = dist2(p.p, q.p); if (!best || d < best.d) best = { d, con: { type: 'coincident', a: p.ref, b: q.ref } }; }
    for (const [mine, other] of [[a, b], [b, a]]) if (of(mine)) for (const p of mine === a ? ea : eb) {
      const e = this.thing(other), q = e && closestOnEntity(e, p.p);
      if (!q) continue;
      const d = dist2(p.p, q);
      if (!best || d < best.d - 12 * px) best = { d, con: { type: 'coincident', a: p.ref, b: other } };
    }
    return !best ? null : best.d < 1e-6 && this.saysJoined(a, b) ? true : best.con;
  }
  private saysJoined(a: string, b: string) {
    const id = (x: unknown) => String(x ?? '').split('.')[0];
    return this.data.constraints.some((c) => c.type === 'coincident' && ((id(c.a) === a && id(c.b) === b) || (id(c.a) === b && id(c.b) === a)));
  }

  /**
   * A part's corner or edge, or another sketch's curve, as the sketch entity that links to it: one already in the sketch, or
   * a new one, projected along the sketch's normal and kept there by the kernel as the part or that sketch changes.
   */
  private linkTo(ref: string, d: SketchData, construction = true): string | null {
    const g = this.part, other = curveMeant(ref);
    if (!g && !other) return null;
    const from = other ?? (isPartCorner(ref) ? { vertex: g!.corners[partIndex(ref)]?.vertex } : isPartEdge(ref) ? { edge: g!.edges[partIndex(ref)]?.select } : null);
    if (!from || Object.values(from)[0] === undefined) return null;
    const key = JSON.stringify(from), says = (e: Ent) => { const f = e.from as any; return other ? f?.sketch === other.sketch && String(f.entity) === String(other.entity) : JSON.stringify(f) === key; };
    // What the drawing uses already does to hold on to as well, and a dashed one is used from now on if that's asked for.
    const alike = d.entities.filter((e) => e.type === 'projected' && says(e));
    const have = alike.find((e) => (e.construction !== false) === construction) ?? alike[0];
    if (have && !construction) have.construction = false;
    if (have) return String(have.id);
    const id = this.nextEntity++;
    d.entities.push({ id, type: 'projected', from, ...(construction ? {} : { construction: false }) } as Ent);
    return String(id);
  }

  addConstraint(type: string, refused?: () => void) {
    const list = this.constraintsFor(type);
    if (!list) return;
    const made = list.map((c) => ({ ...c, id: this.nextConstraint++ }) as Con);
    // Two points that are level already, as centers snapped to the origin are, only have to be above each other too: the
    // solver takes that for half said already, and would refuse all of it.
    const isPoint = (r: unknown) => !!this.pointAt(String(r));
    if (type === 'tangent' && list.length === 2) {
      const [join, touch] = made, onEnd = this.pointAt(join.a!), to = this.pointAt(join.b!) ?? closestOnEntity(this.thing(join.b!)!, onEnd!), there = !!to && dist2(onEnd!, to) < 1e-6;
      void (async () => {
        const refuse = 'That is already held by other constraints.';
        // They can be joined already by way of something else, which is as good.
        if (there && (await this.change((d) => { d.constraints.push(touch); void this.closeWhereTangent(touch, d); }, { refuseRedundant: refuse, quiet: true }))) return this.selection[1]([]);
        const held = this.tangentElsewhere(touch, join);
        if (held) { toast(held); return refused?.(); }
        if (!(await this.change((d) => { d.constraints.push(join, touch); this.closeWhereTangent(touch, d); }, { refuseRedundant: refuse }))) return refused?.();
        this.selection[1]([]);
        if (!there) toast('The spline’s end is joined to it as well, as it can only be tangent there.', 'info');
      })();
      return;
    }
    const [one] = list, ends = list.length !== 1 ? null : one.type === 'concentric' ? [`${one.a}.center`, `${one.b}.center`] : one.type === 'coincident' && isPoint(one.a) && isPoint(one.b) ? [String(one.a), String(one.b)] : null;
    const at = ends?.map((r) => this.pointAt(r));
    // The solver takes an open spline whose ends meet for one that has shrunk to nothing.
    const own = ends?.map((r) => /^(\d+)\.(start|end)$/.exec(r)?.[1]);
    if (own?.[0] && own[0] === own[1] && this.thing(own[0])?.type === 'spline') {
      toast('The two ends of a spline can’t be held together. Drag one onto the other, then right-click the curve and choose Close smoothly.');
      return refused?.();
    }
    if (at?.[0] && at[1] && dist2(at[0], at[1]) > 1e-9) {
      void (async () => {
        const [dx, dy] = [0, 1].map((i) => Math.abs(at[0]![i] - at[1]![i])), half = [...(dy < 1e-6 ? ['vertical'] : []), ...(dx < 1e-6 ? ['horizontal'] : [])];
        for (const next of [made, ...half.map((t) => [{ type: t, a: ends![0], b: ends![1], id: this.nextConstraint++ } as Con])]) {
          if (await this.change((d) => { d.constraints.push(...next); }, { refuseRedundant: 'That is already held by other constraints.', quiet: true })) {
            const now = ends!.map((r) => this.pointAt(r)!);
            if (dist2(now[0], now[1]) < 1e-6) return this.selection[1]([]);
          }
        }
        toast('That is already held by other constraints.', 'info');
        refused?.();
      })();
      return;
    }
    if (type === 'tangent') {
      const held = this.tangentElsewhere(made[0]);
      if (held) { toast(held); return refused?.(); }
    }
    // A part's corners and edges come in as linked entities as the change goes in, so the constraint follows the part.
    void this.change((d) => {
      d.constraints.push(...made);
      if (type === 'tangent') this.closeWhereTangent(made[0], d);
    }, { refuseRedundant: 'That is already held by other constraints.' }).then((ok) => {
      if (ok) this.selection[1]([]);
      else refused?.();
    });
  }

  /**
   * A constraint button or key. With what it needs already selected it's added at once. Otherwise the tool stays on and
   * takes clicks, adding the constraint each time the picks make one, until Esc or another tool, as Onshape's does.
   */
  useConstraint(type: string) {
    if (this.fits(type)) {
      this.addConstraint(type);
      return;
    }
    const picked = this.selection[0]().filter((k) => !isConstraintKey(k)), wrong = picked.length >= (CONSTRAINT_PICKS[type] ?? 2);
    if (wrong) toast(`${CONSTRAINT_NEEDS[type] ?? 'Those can’t take that constraint'}.`);
    // A curve's own points add nothing to it.
    const keep = wrong ? picked.filter((k) => picked.some((o) => o.startsWith(`${k}.`))).slice(0, 1) : picked;
    this.setTool('select');
    this.constraintTool[1](type);
    this.selection[1](keep);
    this.invalidate();
  }

  /**
   * Whether what's selected can have this constraint. A curve can't be tied to a point of its own, so where one was picked
   * and another point is under the same click, that one was meant.
   */
  private fits(type: string): boolean {
    if (this.constraintsFor(type)) return true;
    const had = this.selection[0](), own = ['coincident', 'concentric', 'midpoint'].includes(type) ? had.find((k) => k.includes('.') && had.includes(k.split('.')[0])) : undefined;
    const p = own && this.pointAt(own);
    if (!p) return false;
    const off = (q: V2) => dist2(p, q) / this.camera.worldPerPixel;
    const others = [{ ref: 'origin', p: [0, 0] as V2 }, ...this.shown().filter((e) => String(e.id) !== own.split('.')[0]).flatMap((e) => this.handles(e))].filter((o) => off(o.p) < POINT_HIT).sort((a, b) => off(a.p) - off(b.p));
    for (const o of others) {
      this.selection[1](had.map((k) => (k === own ? o.ref : k)));
      if (this.constraintsFor(type)) return true;
    }
    this.selection[1](had);
    return false;
  }

  /** In a constraint tool, after a pick: add the constraint if the picks make one, or start again if they can't. */
  private tryConstraint() {
    const type = this.constraintTool[0]();
    if (!type) return;
    if (this.fits(type)) {
      this.addConstraint(type, () => this.selection[1]([]));
      return;
    }
    const picked = this.selection[0]().filter((k) => !isConstraintKey(k));
    if (picked.length >= (CONSTRAINT_PICKS[type] ?? 2)) {
      toast(`${CONSTRAINT_NEEDS[type] ?? 'Those can’t take that constraint'}.`);
      this.selection[1](picked.slice(-1));
    }
  }

  /**
   * Onshape's Use: the part's edges and corners selected come into the sketch as its own curves, still following the part.
   * With none selected it waits for clicks, each on an edge, on a face, which brings all of its edges, or on a curve of
   * another sketch.
   */
  useSelection() {
    const refs = this.selection[0]().filter(isPartRef);
    if (refs.length) return this.bringIn(refs);
    if (!this.part && !this.otherSketches().length) return toast('There’s nothing before this sketch to use: no part, and no other sketch on show.');
    this.setTool('use');
  }
  private bringIn(refs: string[]) {
    // An edge that goes straight in is a point, and that's no curve to draw with.
    void this.change((d) => {
      for (const ref of refs) this.linkTo(ref, d, false);
    }).then((ok) => {
      if (ok) this.selection[1]([]);
    });
  }
  /** The name of a face by its number in the view, as the edges beside it have it. */
  faceKey: (id: number) => string | null = () => null;
  /** What Use would bring in from here: the edge or the other sketch's curve under the pointer, or all edges of the face. */
  usable(sx: number, sy: number): string[] {
    const edge = this.partHit(sx, sy), other = this.curveOfOther(sx, sy);
    // Where both are in reach, the nearer one is meant, and the part's own if one lies on the other.
    if (other && (!edge || (other.off > 1 && this.edgeNear?.(sx, sy, other.off - 1) == null))) return [other.ref];
    if (edge) return [edge];
    const h = this.part && this.pickModel?.(sx, sy), face = h?.kind === 'face' ? this.faceKey(h.id) : null;
    if (!face) return [];
    // The pointer moves over the same face for a while.
    if (this.faceSeen?.face !== face || this.faceSeen.part !== this.part) this.faceSeen = { face, part: this.part!, edges: seenOnce(this.part!, edgesOf(this.part!, face), this.plane).map((i) => `pe${i}`) };
    return this.faceSeen.edges;
  }
  private faceSeen: { face: string; part: PartGeometry; edges: string[] } | null = null;
  /** The other sketches on show, as they're drawn in the view, to know when one of their curves is meant. */
  otherSketches: () => { id: number; plane: Plane; entities: Ent[] }[] = () => [];
  /** Where a curve or point of another sketch lies in the model. */
  otherCurve(ref: string): V3[] | null {
    const of = curveMeant(ref), s = of && this.otherSketches().find((x) => x.id === of.sketch), e = s?.entities.find((x) => x.id === of!.entity);
    return s && e ? this.inModel(s.plane, e) : null;
  }
  private flat = new WeakMap<Ent, V3[]>();
  private inModel(plane: Plane, e: Ent): V3[] {
    let pts = this.flat.get(e);
    if (!pts) { const is = drawn(e); this.flat.set(e, (pts = (is.type === 'point' ? [is.at!] : polyline(is)).map((p) => toWorld(plane, p)))); }
    return pts;
  }
  /** The curve or point of another sketch under the pointer, and how far off it is on the screen. A point comes before what goes through it. */
  private curveOfOther(sx: number, sy: number): { ref: string; off: number } | null {
    let best: { ref: string; off: number } | null = null, point = false;
    for (const { id, plane, entities } of this.otherSketches()) for (const e of entities) {
      const pts = this.inModel(plane, e).map((p) => this.camera.project(p)), one = pts.length === 1;
      if (point && !one) continue;
      let off = one ? Math.hypot(sx - pts[0][0], sy - pts[0][1]) : Infinity;
      for (let i = 1; i < pts.length; i++) {
        const [a, b] = [pts[i - 1], pts[i]], u = [b[0] - a[0], b[1] - a[1]], n = u[0] * u[0] + u[1] * u[1], t = n ? Math.max(0, Math.min(1, ((sx - a[0]) * u[0] + (sy - a[1]) * u[1]) / n)) : 0;
        off = Math.min(off, Math.hypot(sx - a[0] - u[0] * t, sy - a[1] - u[1] * t));
      }
      if (off < (one ? POINT_HIT : EDGE_HIT) && (!best || (one && !point) || off < best.off)) { best = { ref: curveRef(id, e.id), off }; point = one; }
    }
    return best;
  }
  /** What a click would take of the part or of another sketch, under the pointer. */
  partHover: string[] = [];

  hasPartPicked = () => this.selection[0]().some(isPartRef);

  /** The dimension for what's picked, measured from the geometry as it stands. */
  measureFor(a: string, b: string | null, cursor?: V2): Omit<Con, 'id'> | null {
    const isPoint = (k: string) => isPointRef(k) || this.thing(k)?.type === 'point';
    const lineOf = (k: string): [V2, V2] | null => {
      if (k === 'x_axis') return [[-1, 0], [1, 0]];
      if (k === 'y_axis') return [[0, -1], [0, 1]];
      const e = this.thing(k);
      return e?.type === 'line' ? [e.start!, e.end!] : null;
    };
    if (!b) {
      const e = this.thing(a);
      if (!e) return null;
      if (e.type === 'line') {
        // A slanted line can be measured along itself, or across or up, depending which way the dimension is pulled.
        const slanted = Math.abs(e.end![0] - e.start![0]) > 1e-6 && Math.abs(e.end![1] - e.start![1]) > 1e-6;
        const across = slanted && cursor ? this.measureFor(`${a}.start`, `${a}.end`, cursor) : null;
        if (across && across.type !== 'distance') return across;
        return { type: 'distance', a, value: dist2(e.start!, e.end!) };
      }
      if (e.type === 'circle') return { type: 'diameter', of: a, value: e.radius! * 2 };
      if (e.type === 'arc') return { type: 'radius', of: a, value: e.radius! };
      if (isElliptic(e)) {
        // The radius that the dimension is pulled out along.
        const { a: major, b: minor } = axesOf(e), [x, y] = cursor ? alongAxes(e, cursor) : [1, 0];
        return Math.abs(x) / major >= Math.abs(y) / minor ? { type: 'major_radius', of: a, value: major } : { type: 'minor_radius', of: a, value: minor };
      }
      return null;
    }
    if (isPoint(a) && isPoint(b)) {
      const pa = this.pointAt(a)!, pb = this.pointAt(b)!;
      const dx = Math.abs(pb[0] - pa[0]), dy = Math.abs(pb[1] - pa[1]);
      // Past the box the two points span, the dimension is the one you're pulling it out along.
      let kind: 'distance' | 'horizontal_distance' | 'vertical_distance' = 'distance';
      if (dy < 1e-9) kind = 'horizontal_distance';
      else if (dx < 1e-9) kind = 'vertical_distance';
      else if (cursor) {
        const x0 = Math.min(pa[0], pb[0]), x1 = Math.max(pa[0], pb[0]), y0 = Math.min(pa[1], pb[1]), y1 = Math.max(pa[1], pb[1]);
        if (cursor[1] > y1 || cursor[1] < y0) if (cursor[0] >= x0 && cursor[0] <= x1) kind = 'horizontal_distance';
        if (cursor[0] > x1 || cursor[0] < x0) if (cursor[1] >= y0 && cursor[1] <= y1) kind = 'vertical_distance';
      }
      if (kind === 'horizontal_distance') {
        const [l, r] = pa[0] <= pb[0] ? [a, b] : [b, a];
        return { type: kind, a: l, b: r, value: dx };
      }
      if (kind === 'vertical_distance') {
        const [l, r] = pa[1] <= pb[1] ? [a, b] : [b, a];
        return { type: kind, a: l, b: r, value: dy };
      }
      return { type: kind, a, b, value: dist2(pa, pb) };
    }
    const la = lineOf(a), lb = lineOf(b);
    if (la && lb) {
      const ua: V2 = [la[1][0] - la[0][0], la[1][1] - la[0][1]];
      const ub: V2 = [lb[1][0] - lb[0][0], lb[1][1] - lb[0][1]];
      const cross = ua[0] * ub[1] - ua[1] * ub[0];
      const dotv = ua[0] * ub[0] + ua[1] * ub[1];
      const parallel = Math.abs(cross) < 1e-6 * Math.hypot(...ua) * Math.hypot(...ub);
      if (!parallel) return { type: 'angle', a, b, value: (Math.atan2(cross, dotv) * 180) / Math.PI };
      const mid: V2 = [(la[0][0] + la[1][0]) / 2, (la[0][1] + la[1][1]) / 2];
      const n = Math.hypot(...ub);
      return { type: 'distance', a, b, value: Math.abs((mid[0] - lb[0][0]) * ub[1] - (mid[1] - lb[0][1]) * ub[0]) / n };
    }
    const pointKey = isPoint(a) ? a : isPoint(b) ? b : null;
    const other = pointKey === a ? b : a;
    if (pointKey && lineOf(other)) {
      const [p, q] = lineOf(other)!;
      const u: V2 = [q[0] - p[0], q[1] - p[1]];
      const v = this.pointAt(pointKey)!;
      return { type: 'distance', a: pointKey, b: other, value: Math.abs((v[0] - p[0]) * u[1] - (v[1] - p[1]) * u[0]) / Math.hypot(...u) };
    }
    const circ = (k: string) => {
      const e = this.thing(k);
      return e && (e.type === 'circle' || e.type === 'arc') ? e : null;
    };
    if (pointKey && circ(other)) {
      const e = circ(other)!;
      return { type: 'distance', a: pointKey, b: other, value: Math.abs(dist2(this.pointAt(pointKey)!, e.center!) - e.radius!) };
    }
    if (circ(a) && circ(b)) {
      const ea = circ(a)!, eb = circ(b)!;
      return { type: 'distance', a, b, value: Math.abs(dist2(ea.center!, eb.center!) - ea.radius! - eb.radius!) };
    }
    if ((circ(a) && lineOf(b)) || (circ(b) && lineOf(a))) {
      const c = circ(a) ?? circ(b)!;
      const [p, q] = lineOf(circ(a) ? b : a)!;
      const u: V2 = [q[0] - p[0], q[1] - p[1]];
      const d = Math.abs((c.center![0] - p[0]) * u[1] - (c.center![1] - p[1]) * u[0]) / Math.hypot(...u);
      return { type: 'distance', a, b, value: Math.abs(d - c.radius!) };
    }
    return null;
  }

  /** What a pick is measured to beside another. A hole or a round edge of a part goes by its middle, as in Onshape. */
  private measuredBy = (k: string) => (['circle', 'arc'].includes(this.thing(k)?.type ?? '') && this.thing(k)!.projected ? `${k}.center` : k);
  private measured(a: string, b: string | null) {
    return b ? this.measureFor(this.measuredBy(a), this.measuredBy(b), this.cursor) : this.measureFor(a, null, this.cursor);
  }
  /** Whether a pick is where the part, or the sketch itself, has it, so that no size can move it. */
  private stays = (k: string) => k === 'origin' || k.endsWith('_axis') || isPartRef(partOf(k)) || isProjected(this.entity(Number(partOf(k))));

  private dimensionClick(sx: number, sy: number) {
    const h = this.hit(sx, sy);
    const d = this.draft;
    if (d?.kind === 'dim') {
      // A second thing to measure against, or a place to put it.
      if (!d.second && h && !isConstraintKey(h) && h !== d.first && this.measured(d.first, h)) {
        d.second = h;
        this.selection[1]([d.first, h]);
      } else this.placeDimension();
      return;
    }
    if (!h) return;
    if (isConstraintKey(h)) {
      this.draft = { kind: 'dimdrag', id: conIdOf(h), press: [sx, sy], moved: false, editOnClick: true };
      return;
    }
    this.cursor = this.local(sx, sy);
    this.draft = { kind: 'dim', first: h, pressed: [sx, sy] };
    this.selection[1]([h]);
  }
  /** Two things selected before the tool was taken up are what it measures between. */
  private dimensionSelection(keys: string[]) {
    const [first, second] = keys;
    if (keys.length !== 2 || keys.some(isConstraintKey) || !this.measured(first, second)) return;
    this.draft = { kind: 'dim', first, second, pressed: null };
    this.selection[1](keys);
  }

  /** What the dimension tool would make right now, for the preview. */
  dimensionPreview(): Omit<Con, 'id'> | null {
    const d = this.draft;
    if (d?.kind !== 'dim') return null;
    const near = !d.second && this.hover && this.hover !== d.first && !isConstraintKey(this.hover) ? this.hover : null;
    const m = this.measured(d.first, d.second ?? near) ?? this.measured(d.first, d.second ?? null);
    return m?.value === 0 ? null : m;
  }

  private placeDimension() {
    const d = this.draft;
    if (d?.kind !== 'dim') return;
    const m = this.measured(d.first, d.second ?? null);
    if (!m || m.value === 0) {
      // A point by itself has no size, and neither have two things in one place.
      toast(d.second ? `These two lie on each other, so there’s nothing to measure. A coincident constraint${keysOf('constraint.coincident') ? ` (${keysOf('constraint.coincident')})` : ''} keeps them there.` : 'Click a second thing to measure this against.');
      return;
    }
    this.draft = null;
    this.selection[1]([]);
    const id = this.nextConstraint++, picks = [d.first, ...(d.second ? [d.second] : [])].map((k) => (d.second ? this.measuredBy(k) : k)), cursor: V2 = [...this.cursor];
    this.places.set(id, cursor);
    // What only the part decides is there to be read.
    const driven = picks.every(this.stays);
    let edit = (data: SketchData) => { data.constraints.push({ ...m, id, ...(driven ? { reference: true } : {}) } as Con); }, then: ((data: SketchData) => string | void) | undefined;
    if (picks.some((k) => isPartRef(partOf(k)))) {
      // The part's edge comes in first and is measured then, as the kernel says which way it runs and so an angle's sign.
      let names: string[] = [];
      edit = (data) => { names = picks.map((k) => (isPartRef(partOf(k)) ? `${this.linkTo(partOf(k), data)}${k.slice(partOf(k).length)}` : k)); };
      then = (data) => {
        const now = this.measureFor(names[0], names[1] ?? null, cursor);
        if (!now || now.value === 0) return 'That can’t be measured from this side.';
        data.constraints.push({ ...now, id, ...(driven ? { reference: true } : {}) } as Con);
      };
    }
    void this.change(edit, { then, refuseRedundant: 'That dimension is already set by other constraints.' }).then((ok) => {
      if (!ok) this.places.delete(id);
      else if (driven) toast('This size is in brackets: the part sets it, and here it only shows.', 'info');
      else this.openEditor(id, true);
    });
  }

  /** Where a dimension's label is, placed or by default. */
  placeOf(c: Con): V2 | null {
    return this.places.get(c.id) ?? defaultPlace(this, c);
  }

  openEditor(id: number, fresh = false) {
    const c = this.data.constraints.find((x) => x.id === id);
    if (!c || c.value === undefined) return;
    const place = this.placeOf(c);
    const layout = place ? layoutDimension(this, c, place) : null;
    const at = layout ? this.screen(layout.label) : ([this.camera.width / 2, this.camera.height / 2] as [number, number]);
    this.editing[1]({ id, x: at[0], y: at[1], text: dimValueText(c), fresh });
    this.invalidate();
  }

  /** Closes the size being typed without taking it, and draws its label again. */
  closeEditor() {
    this.editing[1](null);
    this.invalidate();
  }

  setDimension(id: number, text: string) {
    this.editing[1](null);
    const typed = numberOr(text);
    // Emptied, it stays as it was, and its label is drawn again.
    if (typed === '') return this.invalidate();
    const corner = this.roundedCorner(id);
    if (corner && typeof typed === 'number' && typed) this.lastRadius = Math.abs(typed);
    const hold = this.links.ties.find((t) => t.lead === id)?.hold ?? corner;
    void this.change((d) => {
      const c = d.constraints.find((x) => x.id === id);
      if (!c) return;
      delete c.reference;
      // Only the size means anything to you. The direction the geometry already has stays as it is, so 90 on
      // something at -90 keeps it there, and so does typing -90.
      const sign = SIGNED.has(c.type) && (typeof c.value === 'number' ? c.value < 0 : String(c.value).startsWith('-')) ? -1 : 1;
      if (typeof typed === 'number') c.value = Math.abs(typed) * sign;
      else {
        const size = bareExpression(typed.replace(/^-\s*(?=[\w(])/, ''));
        c.value = sign < 0 ? `-(${size})` : size;
      }
    }, { hold });
  }
}
