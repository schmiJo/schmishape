import { parseAssembly } from '../assembly/model';
import { assemblyOf } from '../assembly/source';
import { isPart, knownStudio, loadStudio, type PartMesh, type StudioParts } from '../assembly/parts';
import { placedParts } from '../assembly/placed';
import { storage, type HoleInfo } from '../store/doc';
import { tabById, tabDocumentText } from '../store/tabs';
import { add, cross, dot, length, normalize, scale, sub, type V3 } from '../viewport/math';
import { calloutOf, holeCallouts } from './callout';
import { wrongDimension, wrongView } from './form';
import { isFlat, viewFrame, type Frame } from './place';
import { CHECK, TAG } from './sheet';
import { instanceOf, middle, placeView, type ViewState } from './views';
import type { DrawingDim, DrawingSource, DrawingView, KernelDrawing, Spot } from './store';

/**
 * What ties a drawing's dimensions to the model. When one is made, each of its points is tied to what's there, a corner or a
 * sketch's point, or where the engine takes them, a face or an edge. What can't be tied is remembered by what it was on, and each time the drawing is laid out it's looked at
 * again, so a number that may be out of date is marked.
 */

const SPOT_KEYS = ['a', 'b', 'a2', 'b2', 'vertex', 'edge', 'origin', 'near'] as const;
/** As near as two places are the same one. An AI gives places to two or three decimals. */
export const SAME = 0.006;

/** `studio` is the Part Studio it's from, which has its sketches and holes. */
export interface Piece { mesh: PartMesh; id: string; studio: StudioParts; out: (p: V3) => V3; turn: (d: V3) => V3; back: (p: V3) => V3 }
/** A cylinder at least half round, such as a bore, by its face's key, from one end of its axis to the other. */
export interface Round { piece: Piece; key: string; radius: number; axis: V3; from: V3; to: V3 }
/** A hole that a hole feature made, where it is in the model. */
export interface Hole { info: HoleInfo; round: Round }
interface Circle { center: V3; radius: number; axis: V3; faces: string[]; spot: Spot }
interface Corner { at: V3; faces: string[]; near: boolean; piece: Piece }
interface SketchPoint { at: V3; normal: V3; spot: { sketch: number; point: string } }
export interface Model {
  pieces: Piece[];
  /** Whether its corners and faces can be named: a Part Studio's can, an assembly's can't. */
  named: boolean;
  circles: Circle[];
  corners: Corner[];
  rounds: Round[];
  holes: Hole[];
  sketches: SketchPoint[];
  /** The sketch each feature is made from, by their numbers. */
  makers: Map<number, number>;
  size: number;
}

export const parallel = (a: V3, b: V3) => Math.abs(dot(a, b)) > 1 - 1e-9;
const same = (a: V3, b: V3, tol = SAME) => length(sub(a, b)) < tol;
const offLine = (p: V3, on: V3, dir: V3) => { const d = sub(p, on); return length(sub(d, scale(dir, dot(d, dir)))); };
const vertex = (m: PartMesh, i: number): V3 => [m.positions[i * 3], m.positions[i * 3 + 1], m.positions[i * 3 + 2]];

/** Every stretch of a part's edges, as the mesh has them. */
function eachSegment(m: PartMesh, f: (edge: number, a: V3, b: V3) => void) {
  const s = m.segments;
  for (let i = 0; i < m.segmentIds.length; i++) f(m.segmentIds[i], [s[i * 6], s[i * 6 + 1], s[i * 6 + 2]], [s[i * 6 + 3], s[i * 6 + 4], s[i * 6 + 5]]);
}

function toSegment(p: V3, a: V3, b: V3) {
  const d = sub(b, a), n = dot(d, d);
  return length(sub(p, add(a, scale(d, n ? Math.min(Math.max(dot(sub(p, a), d) / n, 0), 1) : 0))));
}

function toTriangle(p: V3, a: V3, b: V3, c: V3) {
  const n = normalize(cross(sub(b, a), sub(c, a)));
  const within = [[a, b], [b, c], [c, a]].every(([u, v]) => dot(cross(sub(v, u), sub(p, u)), n) >= 0);
  return within && length(n) ? Math.abs(dot(sub(p, a), n)) : Math.min(toSegment(p, a, b), toSegment(p, b, c), toSegment(p, c, a));
}

/** What to call a circle by: the cylinder it's on the end of, which has its size, or else its edge. */
function roundSpot(m: PartMesh, e: PartMesh['edges'][number]): Spot {
  const sides = e.name.split('|'), f = m.faces.find((x) => x?.surface === 'cylinder' && sides.includes(x.name) && Math.abs((x.radius ?? 0) - e.radius!) < 1e-4 && !!x.axis && offLine(e.center!, x.axis.point, x.axis.direction) < 1e-4);
  return f ? { face: f.key } : { edge: e.select };
}

function readPiece(piece: Piece, model: Model) {
  const { mesh, out, turn } = piece;
  const seen = new Set<string>();
  let lines: Map<number, V3[]> | null = null;
  mesh.edges.forEach((e, i) => {
    if (!e) return;
    for (const [at, v] of [[e.start, e.start_vertex], [e.end, e.end_vertex]] as const) {
      const id = at && `${v?.faces.join()} ${at.map((x) => x.toFixed(4))}`;
      if (!id || seen.has(id)) continue;
      seen.add(id);
      model.corners.push({ at: out(at), faces: v?.faces ?? [], near: !!v?.near, piece });
    }
    if (e.curve !== 'circle' || !e.center || !e.radius) return;
    const c = e.center;
    let points = [e.midpoint, e.start, e.end].filter(Boolean), axis = cross(sub(points[0], c), sub(points[1] ?? c, c));
    // A whole circle in one edge starts opposite its middle, so its plane takes a point between them.
    if (length(axis) < 1e-6 * e.radius ** 2) {
      if (!lines) { lines = new Map(); eachSegment(mesh, (k, a) => { const l = lines!.get(k); if (l) l.push(a); else lines!.set(k, [a]); }); }
      points = lines.get(i) ?? points;
      axis = points.map((p) => cross(sub(points[0], c), sub(p, c))).reduce((a, b) => (length(b) > length(a) ? b : a), axis);
    }
    if (!length(axis)) return;
    model.circles.push({ center: out(c), radius: e.radius, axis: normalize(turn(axis)), faces: e.name.split('|'), spot: roundSpot(mesh, e) });
  });
}

/** Its cylinders that go at least half round. One is often several faces with one key. */
function readRounds(piece: Piece, model: Model) {
  const { mesh, out, turn } = piece, found = new Map<string, { axis: { point: V3; direction: V3 }; radius: number; ends: [number, number]; round: number[]; x: V3 }>();
  const at = mesh.faces.map((f) => {
    if (f?.surface !== 'cylinder' || !f.axis || !f.radius) return null;
    let r = found.get(f.key);
    if (!r) {
      const d = f.axis.direction, x = normalize(cross(d, Math.abs(d[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0]));
      found.set(f.key, r = { axis: f.axis, radius: f.radius, ends: [Infinity, -Infinity], round: [], x });
    }
    return Math.abs(r.radius - f.radius) < 1e-6 && offLine(f.axis.point, r.axis.point, r.axis.direction) < 1e-6 ? r : null;
  });
  if (!found.size) return;
  mesh.faceIds.forEach((k, i) => {
    const r = at[k];
    if (!r) return;
    const d = sub(vertex(mesh, i), r.axis.point), t = dot(d, r.axis.direction);
    r.ends = [Math.min(r.ends[0], t), Math.max(r.ends[1], t)];
    r.round.push(Math.atan2(dot(d, cross(r.axis.direction, r.x)), dot(d, r.x)));
  });
  for (const [key, { axis, radius, ends, round }] of found) {
    round.sort((a, b) => a - b);
    const gap = round.reduce((most, a, i) => Math.max(most, (i + 1 < round.length ? round[i + 1] : round[0] + 2 * Math.PI) - a), 0);
    if (!round.length || gap > Math.PI + 0.01) continue;
    const end = (t: number) => out(add(axis.point, scale(axis.direction, t)));
    const r = { piece, key, radius, axis: normalize(turn(axis.direction)), from: end(ends[0]), to: end(ends[1]) };
    model.rounds.push(r);
    for (const info of piece.studio.holes ?? []) if (info.bore === key) model.holes.push({ info, round: r });
  }
}

/** The places in a studio's sketches that a dimension can name, where they are in the model. */
function readSketches(s: StudioParts, model: Pick<Model, 'makers' | 'sketches'>) {
  let features: any[] = [];
  try { features = JSON.parse(s.text ?? '').features ?? []; } catch { /* No sketches to name, then. */ }
  for (const f of features) {
    if (typeof f?.sketch === 'number') model.makers.set(f.id, f.sketch);
    const plane = s.planes?.find((p) => p.id === f?.id);
    if (f?.type !== 'constrained_sketch' || f.suppressed || !plane?.origin || !plane.x || !plane.y || !plane.normal) continue;
    const { origin, x, y, normal } = plane;
    for (const e of f.sketch?.entities ?? []) {
      const places = e.type === 'point' ? [['', e.at]] : [['.center', e.center], ['.start', e.start], ['.end', e.end]];
      for (const [part, at] of places) {
        if (Array.isArray(at) && at.every(Number.isFinite)) model.sketches.push({ at: add(origin, add(scale(x, at[0]), scale(y, at[1]))), normal, spot: { sketch: f.id, point: `${e.id}${part}` } });
      }
    }
  }
}

let last: { of: StudioParts; body: string | null; model: Model } | null = null;
/** What a drawing's source is made of, for tying dimensions to it. Null if it can't be read. */
export async function modelOf(source: DrawingSource): Promise<Model | null> {
  const t = tabById(source.tab), model = emptyModel(t?.kind === 'part-studio');
  if (t?.kind === 'part-studio') {
    const s = await loadStudio(t.id, tabDocumentText(t.id)), body = source.body ?? null;
    if (last?.of === s && last.body === body) return last.model.pieces.length ? last.model : null;
    fillStudio(model, s, body);
    last = { of: s, body, model };
  } else if (t?.kind === 'assembly') {
    const placed = await placedParts(assemblyOf(t.id));
    model.pieces = placed.uses.map(({ part, instance, at: f }) => {
      const turn = (d: V3) => add(scale(f.x, d[0]), add(scale(f.y, d[1]), scale(f.z, d[2])));
      const back = (p: V3): V3 => { const d = sub(p, f.origin); return [dot(d, f.x), dot(d, f.y), dot(d, f.z)]; };
      const of = placed.parts[part];
      return { mesh: of.mesh, id: instance, studio: knownStudio(of.tab) ?? { text: null, parts: [] }, out: (p) => add(f.origin, turn(p)), turn, back };
    });
  }
  return readPieces(model);
}

const emptyModel = (named: boolean): Model => ({ pieces: [], named, circles: [], corners: [], rounds: [], holes: [], sketches: [], makers: new Map(), size: 0 });
function fillStudio(model: Model, s: StudioParts, body: string | null) {
  const still = (p: V3) => p;
  model.pieces = s.parts.filter((p) => !body || isPart(p, body)).map((mesh) => ({ mesh, id: mesh.body, studio: s, out: still, turn: still, back: still }));
  readSketches(s, model);
}
/** The same of a Part Studio's parts that aren't the document's, such as those of a copy. */
export function modelOfParts(s: StudioParts, body: string | null): Model | null {
  const model = emptyModel(true);
  fillStudio(model, s, body);
  return readPieces(model);
}
function readPieces(model: Model): Model | null {
  if (!model.pieces.length) return null;
  const lo: V3 = [Infinity, Infinity, Infinity], hi: V3 = [-Infinity, -Infinity, -Infinity];
  for (const p of model.pieces) {
    readPiece(p, model);
    readRounds(p, model);
    for (let i = 0; i < 8; i++) {
      const q = p.out([0, 1, 2].map((k) => (i & (1 << k) ? p.mesh.max : p.mesh.min)[k]) as V3);
      for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], q[k]); hi[k] = Math.max(hi[k], q[k]); }
    }
  }
  model.size = length(sub(hi, lo));
  return model;
}

/** How far from everything a point can be and still be taken: a twentieth of the model's size. */
const reach = (m: Model) => Math.max(1, m.size / 20);

/** What a place is on, the most telling first, and with nothing there, how far the nearest edge or center is. */
function whatsAt(model: Model, p: V3): { on: string[]; gap: number } {
  const corners: string[] = [], centers: string[] = [], edges = new Set<string>(), faces = new Set<string>();
  let gap = Infinity;
  for (const c of model.circles) { const d = length(sub(c.center, p)); gap = Math.min(gap, d); if (d < SAME && !centers.length) centers.push('center'); }
  if (model.corners.some((c) => same(c.at, p))) corners.push('corner');
  for (const { mesh, id, back } of model.pieces) {
    const q = back(p), of = model.named ? '' : `${id} `;
    eachSegment(mesh, (k, a, b) => {
      const d = toSegment(q, a, b), e = mesh.edges[k];
      gap = Math.min(gap, d);
      if (!e) return;
      const on = e.curve === 'line' ? d < SAME
        : e.center && e.radius ? d < SAME + e.radius / 20 && Math.abs(length(sub(q, e.center)) - e.radius) < SAME
        : d < SAME + mesh.size / 500;
      if (on) edges.add(`edge ${of}${e.name}`);
    });
    if (q.some((x, k) => x < mesh.min[k] - 1 || x > mesh.max[k] + 1)) continue;
    for (let t = 0; t < mesh.indices.length; t += 3) {
      const i = mesh.indices[t], f = mesh.faces[mesh.faceIds[i]];
      if (!f) continue;
      const d = toTriangle(q, vertex(mesh, i), vertex(mesh, mesh.indices[t + 1]), vertex(mesh, mesh.indices[t + 2]));
      const on = f.surface === 'plane' ? d < SAME
        : f.surface === 'cylinder' && f.radius && f.axis ? d < SAME + f.radius / 20 && Math.abs(offLine(q, f.axis.point, f.axis.direction) - f.radius) < SAME
        : d < SAME + mesh.size / 500;
      if (on) faces.add(`face ${of}${f.key}`);
    }
  }
  return { on: [...corners, ...centers, ...edges, ...faces], gap };
}

/** How a view looks: which way, and whether it's cut. */
export interface Sight { frame: Frame; cut: boolean }
export function sightOf(v: DrawingView | undefined, views: DrawingView[], deep = 0): Sight | null {
  if (!v || deep > views.length || isFlat(v, views)) return null;
  const of = v.type === 'detail' ? sightOf(views.find((x) => x.id === v.of), views, deep + 1) : null;
  return of ?? { frame: viewFrame(v, views), cut: v.type === 'section' };
}
/** A place as a view shows it, whose depth doesn't count. */
export const level = (s: Sight, p: V3): V3 => [dot(p, s.frame.right), dot(p, s.frame.up), 0];

/** The circles a view sees face on. */
const facing = (m: Model, s: Sight) => m.circles.filter((c) => parallel(c.axis, s.frame.toward));

export const words = (p: readonly number[]) => `(${p.map((x) => Number(x.toFixed(2)) || 0).join(', ')})`;
/** The corners some faces share, in an order that stays as the part moves or grows. */
function cornersOf(m: Model, faces: string[]) {
  const out: V3[] = [];
  for (const c of m.corners) if (faces.every((f) => c.faces.includes(f)) && !out.some((p) => same(p, c.at, 1e-4))) out.push(c.at);
  return out.sort((a, b) => [0, 1, 2].map((k) => a[k] - b[k]).find((d) => Math.abs(d) > 1e-4) ?? 0);
}
const nearest = (list: V3[], p: V3) => list.reduce((best, q, i) => (length(sub(q, p)) < length(sub(list[best], p)) ? i : best), 0);

/** The round thing a diameter's or radius's point is on, or none where the kernel had better say what it could mean. */
function roundAt(d: DrawingDim, p: V3, s: Sight, m: Model): Spot | null {
  const q = level(s, p), key = (x: Spot) => JSON.stringify(x);
  if (s.cut) {
    // A section has circles of its own, so only a bore's edge that the point is on counts there.
    if (d.type === 'radius') return null;
    const on = new Set<string>();
    for (const { mesh } of m.pieces) {
      for (const [i, f] of mesh.faces.entries()) {
        if (f?.surface !== 'cylinder' || !f.axis || !f.radius || Math.abs(dot(f.axis.direction, s.frame.toward)) > 1e-9) continue;
        const { point, direction } = f.axis, side = cross(direction, s.frame.toward), along = dot(sub(p, point), direction);
        if (Math.abs(Math.abs(dot(sub(p, point), side)) - f.radius) > SAME) continue;
        const ends = [Infinity, -Infinity];
        mesh.faceIds.forEach((k, v) => { if (k !== i) return; const t = dot(sub(vertex(mesh, v), point), direction); ends[0] = Math.min(ends[0], t); ends[1] = Math.max(ends[1], t); });
        if (along > ends[0] - SAME && along < ends[1] + SAME) on.add(f.key);
      }
    }
    return on.size === 1 ? { face: [...on][0] } : null;
  }
  const near = facing(m, s).map((c) => { const at = level(s, c.center), away = length(sub(q, at)); return { c, away, off: Math.min(away, Math.abs(away - c.radius)) }; }).sort((a, b) => a.off - b.off);
  const best = near.filter((x) => x.off < near[0].off + SAME).sort((a, b) => a.c.radius - b.c.radius);
  if (!best.length) return null;
  // Round one middle, the smallest is the hole itself. Anywhere else, two that are as near are a choice to be made.
  const one = best.every((x) => key(x.c.spot) === key(best[0].c.spot) || (Math.abs(x.c.radius - best[0].c.radius) < 1e-4 && same(level(s, x.c.center), level(s, best[0].c.center), 1e-4)));
  return one || best.every((x) => x.away < SAME) ? best[0].c.spot : null;
}

/** Ties a point to what's there. Where it can't be, `was` says what it's on, to look for later. `faces` is the way it's measured, or null, where whole faces will do. */
function tie(m: Model, spot: Spot, s: Sight, faces?: V3 | null): { spot: Spot; was?: string } {
  const which = (c: { faces: string[]; near?: V3 }) => {
    const all = cornersOf(m, c.faces);
    return all.length > 1 && c.near ? { spot: c, was: `${nearest(all, c.near) + 1}/${all.length}` } : { spot: c };
  };
  if (!Array.isArray(spot)) return 'faces' in spot && spot.instance === undefined ? which(spot) : { spot };
  if (m.named) {
    const corner = m.corners.filter((c) => c.faces.length && same(c.at, spot)).sort((a, b) => length(sub(a.at, spot)) - length(sub(b.at, spot)))[0];
    if (corner) return which({ faces: corner.faces, ...(corner.near || cornersOf(m, corner.faces).length > 1 ? { near: corner.at } : {}) });
    const drawn = m.sketches.find((p) => same(p.at, spot));
    if (drawn) return { spot: drawn.spot };
    // The middle of a hole seen face on, wherever along it: the sketch it was made from has it.
    for (const c of m.circles) {
      if (!same(c.center, spot) || !parallel(c.axis, s.frame.toward)) continue;
      const from = c.faces.map((f) => m.makers.get(Number(/^f(\d+)/.exec(f)?.[1])));
      const p = m.sketches.find((q) => from.includes(q.spot.sketch) && parallel(q.normal, c.axis) && offLine(q.at, c.center, c.axis) < SAME);
      if (p) return { spot: p.spot };
    }
    if (faces !== undefined) {
      const c = m.circles.find((x) => same(x.center, spot) && parallel(x.axis, s.frame.toward));
      if (c) return { spot: c.spot };
      // A flat face square to the way it's measured is the same distance off all over.
      const on = faces && whatsAt(m, spot).on;
      const f = on && m.pieces.flatMap((p) => p.mesh.faces).find((x) => x?.surface === 'plane' && parallel(x.normal, faces) && on.includes(`face ${x.key}`));
      if (f) return { spot: { face: f.key } };
    }
  }
  const { on, gap } = whatsAt(m, spot);
  if (on.length) return { spot, was: on[0] };
  // As the view shows it, as a point's depth doesn't matter there.
  const q = level(s, spot);
  let off = Infinity;
  for (const { mesh, out } of m.pieces) eachSegment(mesh, (_, a, b) => { off = Math.min(off, toSegment(q, level(s, out(a)), level(s, out(b)))); });
  for (const c of [...m.circles.map((x) => x.center), ...m.sketches.map((x) => x.at)]) off = Math.min(off, length(sub(q, level(s, c))));
  if (off > reach(m)) {
    const c = m.corners.length ? m.corners[nearest(m.corners.map((x) => x.at), spot)].at : null;
    throw new Error(`${words(spot)} is ${Number(off.toFixed(1))} mm from anything in this view${c ? `. The nearest corner is ${words(c)}` : ''}`);
  }
  return { spot, was: `off ${gap.toFixed(3)}` };
}

/** Refuses a place that's nowhere near a circle the view sees. Where it sees none the kernel says so, and a section has more of its own. */
function nearCircle(p: V3, s: Sight, m: Model) {
  if (s.cut) return;
  const off = (c: Circle) => { const d = length(sub(level(s, p), level(s, c.center))); return Math.min(d, Math.abs(d - c.radius)); };
  const best = facing(m, s).sort((a, b) => off(a) - off(b))[0];
  if (best && off(best) > reach(m)) throw new Error(`${words(p)} is ${Number(off(best).toFixed(1))} mm from any circle this view sees face on. The nearest is \u00d8${Number((2 * best.radius).toFixed(2))} at ${words(best.center)}`);
}

/** Where a point is now, if it can be said here. */
function whereIs(m: Model, spot: Spot): V3 | undefined {
  if (Array.isArray(spot)) return spot;
  if ('sketch' in spot) return m.sketches.find((p) => p.spot.sketch === spot.sketch && p.spot.point === spot.point)?.at;
  if (!('faces' in spot) || spot.instance !== undefined) return undefined;
  const all = cornersOf(m, spot.faces);
  return all[spot.near ? nearest(all, spot.near) : 0];
}

const sameEdge = (a: any, b: any) => JSON.stringify(a) === JSON.stringify(b) || (Array.isArray(a?.between) && Array.isArray(b?.between) && JSON.stringify([...a.between].sort()) === JSON.stringify([...b.between].sort()) && Object.keys(a).length === 1 && Object.keys(b).length === 1);
/** The place that stands for whatever a view's point names: the middle of a round thing's axis, of an edge or of a flat face, a corner or a sketch's point. */
export function knownPlace(m: Model, s: Spot): V3 | undefined {
  if (Array.isArray(s)) return s;
  if (m.named === (s.instance !== undefined)) return undefined;
  if (m.named && ('sketch' in s || 'faces' in s)) return whereIs(m, s);
  const id = instanceOf(s.instance), pieces = m.named ? m.pieces : m.pieces.filter((p) => p.id === id).slice(0, 1);
  for (const p of pieces) {
    if ('face' in s) {
      const r = m.rounds.find((x) => x.piece === p && x.key === s.face);
      if (r) return middle(r);
      const f = p.mesh.faces.find((x) => x?.key === s.face) ?? p.mesh.faces.find((x) => x?.name === s.face);
      if (f) return p.out(f.axis && f.surface === 'cylinder' ? f.axis.point : f.center);
    } else if ('edge' in s) {
      const e = p.mesh.edges.find((x) => x && sameEdge(x.select, s.edge));
      if (e) return p.out(e.center ?? e.midpoint);
    } else if ('faces' in s) {
      const all = m.corners.filter((c) => c.piece === p && s.faces.every((f) => c.faces.includes(f))).map((c) => c.at);
      if (all.length) return all[s.near ? nearest(all, p.out(s.near)) : 0];
    } else {
      const found: Pick<Model, 'makers' | 'sketches'> = { makers: new Map(), sketches: [] };
      readSketches(p.studio, found);
      const at = found.sketches.find((x) => x.spot.sketch === s.sketch && x.spot.point === s.point)?.at;
      if (at) return p.out(at);
    }
  }
  return undefined;
}

/** A dimension's points, each by the name of its field. */
function spotsOf(d: DrawingDim): [string, Spot][] {
  return [...SPOT_KEYS.flatMap((k) => (d[k] === undefined ? [] : [[k, d[k]] as [string, Spot]])), ...(d.points ?? []).map((p, i) => [`points[${i}]`, p] as [string, Spot])];
}
const withSpots = (d: DrawingDim, f: (key: string, s: Spot) => Spot): DrawingDim => {
  const out = { ...d };
  for (const k of SPOT_KEYS) if (d[k] !== undefined) out[k] = f(k, d[k]!);
  if (d.points) out.points = d.points.map((p, i) => f(`points[${i}]`, p));
  return out;
};

/** A new dimension, tied to the model. Throws, starting with the field, if a point is nowhere near it. */
export function tieDimension(d: DrawingDim, views: DrawingView[], m: Model | null, faces: boolean): DrawingDim {
  const on = views.find((v) => v.id === d.view), s = sightOf(on, views), { made: _, ...given } = d;
  // Nothing of the model is where it is on the flat part. A circle is still known by its number.
  if (isFlat(on, views)) return given.near !== undefined ? { ...given, made: {} } : given;
  if (!m || !s) return given;
  const at = <T>(key: string, f: () => T): T => { try { return f(); } catch (e) { throw new Error(`.${key}: ${(e as Error).message}`); } };
  if (given.near !== undefined && !Array.isArray(given.near) && ('face' in given.near || 'edge' in given.near)) return given;
  if (given.near !== undefined) {
    // It's known by its number, which the sheet says once it's drawn.
    return at('near', () => { const p = whereIs(m, given.near!); if (p) nearCircle(p, s, m); const round = faces && m.named && p && roundAt(given, p, s, m); return round ? { ...given, near: round } : { ...given, near: tie(m, given.near!, s).spot, made: {} }; });
  }
  const was: Record<string, string> = {};
  // Horizontal and vertical go the same way whatever's measured, so there a face can stand for its point.
  const along = given.along ?? (given.type === 'ordinate' ? 'horizontal' : undefined);
  const whole = !faces || (given.type !== 'distance' && given.type !== 'ordinate') ? undefined : along === 'horizontal' ? s.frame.right : along === 'vertical' ? s.frame.up : null;
  const tied = withSpots(given, (key, spot) => { const t = at(key, () => tie(m, spot, s, whole)); if (t.was) was[key] = t.was; return t.spot; });
  return Object.keys(was).length ? { ...tied, made: { was } } : tied;
}

/** The fields that say what a dimension measures, not how it's written. */
const MEASURES = ['view', 'type', 'points', 'along', ...SPOT_KEYS] as const;
/** Whether two are the same measurement, so that one given back unchanged isn't tied afresh to what's there now. */
export const measuresSame = (a: DrawingDim, b: DrawingDim) => MEASURES.every((k) => JSON.stringify(a[k]) === JSON.stringify(b[k]));

/**
 * How a dimension stands: why it doesn't follow the model, whether its number may be wrong or it isn't drawn, its fixed points,
 * what it says by itself of a hole, and what else is doubtful about it, such as a typed text that isn't so.
 */
export interface DimState { why?: string; wrong?: boolean; off?: boolean; at?: V3[]; value?: number | string | number[]; size?: string; says?: string; doubt?: string }
/** `own` are the app's own dimensions among the automatic ones, by their numbers. */
export interface Laid { drawing: object; states: Map<number, DimState>; views: Map<number, ViewState>; notes: string[]; tags: { id: number; text?: string }[]; own: Map<number, string> }

/** Why a dimension's points don't follow the model, and whether one isn't where it was. */
function standing(d: DrawingDim, m: Model | null): DimState {
  const at: V3[] = [];
  let why = '', wrong = false;
  for (const [key, spot] of spotsOf(d)) {
    if (!Array.isArray(spot)) continue;
    at.push(spot);
    const was = d.made?.was?.[key], here = m && whatsAt(m, spot), off = was && /^off (.*)/.exec(was);
    const there = !here || (off ? !here.on.length && Math.abs(here.gap - Number(off[1])) < SAME : was ? here.on.includes(was) : here.on.length > 0);
    if (!there && !wrong) { wrong = true; why = `its point ${key}, ${words(spot)}, isn't on the model ${was ? 'as it was when this was made' : 'any more'}, so the number may be wrong`; }
    why ||= `its point ${key}, ${words(spot)}, is a fixed place, so it doesn't follow the model`;
  }
  return why ? { why, wrong, at } : {};
}

/** What was seen on the last sheet that the next one is laid out by: dimensions known to measure another circle, the views' scales, and how far out the app's own callouts go. */
export interface Before { moved: Map<number, string>; scales: Map<number, number>; offsets: Map<string, number> }

/** The drawing as the kernel takes it, and how each view and dimension stands. */
export function layOut(d: KernelDrawing, m: Model | null, fill: KernelDrawing['title'], { moved, scales, offsets }: Before, tagged: boolean): Laid {
  const states = new Map<number, DimState>(), stands = new Map<number, ViewState>(), notes: string[] = [], tags: Laid['tags'] = [], own: Laid['own'] = new Map();
  const views = d.views.flatMap((v) => {
    const why = wrongView(v, d.views);
    if (why) { notes.push(`view ${v.id}: it can't be read. ${why.trim()}`); return []; }
    try {
      const { view, state } = placeView(v, d.views, m);
      stands.set(v.id, state);
      return [view];
    } catch (e) {
      notes.push(`view ${v.id}: ${(e as Error).message}`);
      return [];
    }
  });
  const german = d.language === 'de';
  const dimensions: object[] = [];
  for (const given of d.dimensions) {
    const fail = (why: string) => { states.set(given.id, { why, off: true }); notes.push(`dimension ${given.id}: ${why}`); };
    const bad = wrongDimension(given, d.views);
    if (bad) { fail(`it can't be read. ${bad.trim()}`); continue; }
    if (!views.some((v) => v.id === given.view)) { fail('its view can\'t be read'); continue; }
    let to: DrawingDim = given, state: DimState = {};
    if (given.near !== undefined) {
      const other = moved.get(given.id);
      if (other || Array.isArray(given.near)) state = { why: other ?? 'it takes whichever circle is nearest its point, so it doesn\'t follow the model', wrong: !!other, at: Array.isArray(given.near) ? [given.near] : [] };
    } else {
      const flat = isFlat(d.views.find((v) => v.id === given.view), d.views);
      state = flat ? { why: 'its points are fixed places on the flat pattern, so it doesn\'t follow the model', at: spotsOf(given).flatMap(([, p]) => (Array.isArray(p) ? [p] : [])) } : standing(given, m);
      // A corner that's one of several is told apart by its place among them, as the nearest may be another by now.
      to = withSpots(given, (key, spot) => {
        const was = /^(\d+)\/(\d+)$/.exec(given.made?.was?.[key] ?? '');
        if (!was || !m || Array.isArray(spot) || !('faces' in spot)) return spot;
        const all = cornersOf(m, spot.faces);
        if (all.length === Number(was[2])) return { ...spot, near: all[Number(was[1]) - 1] };
        if (all.length && !same(all[nearest(all, spot.near!)], spot.near!)) state = { ...state, wrong: true, why: `the faces of its point ${key} meet in ${all.length} places now, not ${was[2]}, so it may be at another one` };
        return spot;
      });
    }
    if (state.wrong) notes.push(`dimension ${given.id}: ${state.why}`);
    const says = m ? calloutOf(given, m, german) : undefined;
    if (says !== undefined) state = { ...state, says };
    states.set(given.id, state);
    const text = state.wrong ? `${to.text ?? says ?? '<>'} ${CHECK}` : to.text ?? says;
    // The number goes under a text that doesn't have it once, to be read back.
    const tag = String.fromCharCode(TAG + tags.length) + (text !== undefined && text.split('<>').length !== 2 ? '<>' : '');
    const { made: _, ...plain } = to;
    dimensions.push({ ...plain, ...(tagged ? { text: `${text ?? '<>'}\n${tag}` } : text === undefined ? {} : { text }) });
    if (tagged) tags.push({ id: given.id, text });
  }
  if (m) {
    // Numbers of their own, past any the drawing has.
    let id = Math.max(0, d.next_id ?? 0, ...d.views.map((v) => v.id), ...d.dimensions.map((x) => x.id));
    for (const { key, dim } of holeCallouts(d, m, views, scales, offsets)) {
      own.set(++id, key);
      dimensions.push({ id, ...dim, ...(tagged ? { text: `${dim.text}\n${String.fromCharCode(TAG + tags.length)}` } : {}) });
      if (tagged) tags.push({ id, text: dim.text });
    }
  }
  const title = { ...fill, ...Object.fromEntries(Object.entries(d.title ?? {}).filter(([, v]) => v)) };
  // The parts list and its balloons are the app's own.
  const { parts_list: _, balloons: __, ...kernels } = d;
  return { drawing: { ...kernels, views, dimensions, title }, states, views: stands, notes, tags, own };
}

/** The dimensions whose number isn't the one they were made for: the kernel found them another circle. */
export function movedCircles(d: KernelDrawing, laid: Laid): Map<number, string> {
  const out = new Map<number, string>();
  for (const x of d.dimensions) {
    const s = laid.states.get(x?.id);
    if (s?.size === undefined) continue;
    if (x.made?.size !== undefined && x.made.size !== s.size) out.set(x.id, `it measured ${x.made.size} when it was made and ${s.size} now, so it may be on another circle`);
  }
  return out;
}
