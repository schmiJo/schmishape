import type { MeshData } from '../engine/client';
import { oneEdge, selectText } from '../features/refs';
import type { EdgeInfo, VertexRef } from '../store/doc';
import { dot, sub, type V3 } from '../viewport/math';
import { dist2, toLocal, type Ent, type Plane } from './geometry';

/**
 * The corners and edges of the parts a sketch is drawn against, to pick while sketching, as Onshape lets you pick them
 * to make a sketch point coincident with a corner or put it on an edge. While sketching, the view shows the model as it
 * stood before the sketch, so these are numbered as the view's own edges are.
 */
export interface PartCorner { p: V3; vertex: VertexRef }
export interface PartEdge {
  select: unknown;
  /** The two faces it's between. */
  faces: string[];
  curve: string;
  length: number;
  pts: V3[];
  start: V3;
  end: V3;
  closed: boolean;
  /** The edges that are one with it, itself among them and the lowest first: the kernel keeps a hole's rim as two halves. */
  whole: number[];
  center?: V3;
  radius?: number;
}
export interface PartGeometry { corners: PartCorner[]; edges: PartEdge[]; cornerAt: Map<string, number> }

/** A part's corner is `pv3`, and its edge `pe12`. Neither has a dot or starts with c, so nothing takes them for a sketch's own. */
export const isPartRef = (ref: string) => /^p[ve]\d+$/.test(ref);
export const isPartCorner = (ref: string) => /^pv\d+$/.test(ref);
export const isPartEdge = (ref: string) => /^pe\d+$/.test(ref);
export const partIndex = (ref: string) => Number(ref.slice(2));
/** A curve or point of another sketch is `sk3e5`: entity 5 of sketch 3. */
export const curveRef = (sketch: number, entity: number) => `sk${sketch}e${entity}`;
export const curveMeant = (ref: string) => { const m = /^sk(\d+)e(\d+)$/.exec(ref); return m ? { sketch: Number(m[1]), entity: Number(m[2]) } : null; };

const keyOf = (p: V3) => p.map((c) => c.toFixed(5)).join();
const same = (a: V3, b: V3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) < 1e-7;

export function partGeometry(edges: EdgeInfo[], mesh: MeshData | null): PartGeometry | null {
  if (!mesh || !edges.length) return null;
  const pts = new Map<number, V3[]>();
  const s = mesh.segments;
  for (let k = 0; k < mesh.segmentIds.length; k++) {
    const id = mesh.segmentIds[k];
    const list = pts.get(id) ?? [];
    const a: V3 = [s[k * 6], s[k * 6 + 1], s[k * 6 + 2]], b: V3 = [s[k * 6 + 3], s[k * 6 + 4], s[k * 6 + 5]];
    if (!list.length) list.push(a);
    list.push(b);
    pts.set(id, list);
  }
  const by = new Map<string, number[]>();
  edges.forEach((e, i) => by.set(selectText(e), [...(by.get(selectText(e)) ?? []), i]));
  const out: PartEdge[] = edges.map((e, i) => {
    const alike = by.get(selectText(e))!, whole = alike.length > 1 && oneCurve(alike.map((k) => edges[k])) ? alike : [i];
    return {
      // The pieces of one circle go by the faces it's between, which finds all of it wherever the part has it. Only what
      // the faces don't tell apart has to go by its place.
      select: whole.length > 1 ? e.select : oneEdge(edges, i),
      faces: e.name.split('|'), curve: e.curve, length: e.length, pts: pts.get(i) ?? [], start: e.start, end: e.end, closed: same(e.start, e.end), whole,
      ...(e.center ? { center: e.center } : {}), ...(e.radius !== undefined ? { radius: e.radius } : {}),
    };
  });
  // A corner is where edges meet. Where a circle's halves do, or the seam of a round face that has it on both its sides
  // comes in, there's nothing to see and nothing that stays: that's no corner.
  const meets = new Map<string, Set<number>>();
  edges.forEach((e, i) => { if (out[i].faces[0] !== out[i].faces[1]) for (const p of [e.start, e.end]) meets.set(keyOf(p), (meets.get(keyOf(p)) ?? new Set()).add(out[i].whole[0])); });
  const corners: PartCorner[] = [];
  const cornerAt = new Map<string, number>();
  edges.forEach((e, i) => {
    if (out[i].closed || !out[i].pts.length) return;
    for (const [v, p] of [[e.start_vertex, e.start], [e.end_vertex, e.end]] as const) {
      if (!v || cornerAt.has(keyOf(p)) || (meets.get(keyOf(p))?.size ?? 0) < 2) continue;
      cornerAt.set(keyOf(p), corners.length);
      corners.push({ p, vertex: { faces: v.faces, near: p } });
    }
  });
  return { corners, edges: out, cornerAt };
}

/** Whether edges are pieces of one line, circle or ellipse that run on into each other, which the kernel takes as one. */
function oneCurve(list: EdgeInfo[]) {
  if (!list.every((e) => e.curve === list[0].curve && ['line', 'circle', 'ellipse'].includes(e.curve) && Math.abs((e.radius ?? 0) - (list[0].radius ?? 0)) < 1e-6 && (!e.center || !list[0].center || same(e.center, list[0].center)))) return false;
  const way = (e: EdgeInfo) => e.end.map((c, k) => (c - e.start[k]) / (e.length || 1)), first = way(list[0]);
  if (list[0].curve === 'line' && !list.every((e) => Math.abs(Math.abs(way(e).reduce((t, c, k) => t + c * first[k], 0)) - 1) < 1e-9)) return false;
  const left = list.slice(1), ends = [list[0].start, list[0].end];
  for (let k; left.length && (k = left.findIndex((e) => ends.some((p) => same(p, e.start) || same(p, e.end)))) >= 0;) ends.push(...left.splice(k, 1).flatMap((e) => [e.start, e.end]));
  return !left.length;
}

/** The part of a sketch's own names that says what it's of: `pe12` of `pe12.center`. */
export const partOf = (ref: string) => ref.split('.')[0];
/** Every point of an edge, all its pieces together. */
export const wholePts = (g: PartGeometry, i: number): V3[][] => (g.edges[i]?.whole ?? []).map((k) => g.edges[k].pts);

/**
 * An edge as it comes out in a sketch, seen square to its plane, before it's brought in: a line, a circle, an arc, or a
 * point if it goes straight in. Null for what isn't one of those, such as a tilted circle, whose middle still counts.
 */
export function edgeIn(g: PartGeometry, i: number, plane: Plane): Omit<Ent, 'id'> | null {
  const e = g.edges[i];
  if (!e?.pts.length) return null;
  const flat = (p: V3) => toLocal(plane, p), pts = wholePts(g, i).flat().map(flat), tiny = 1e-6 * Math.max(1, e.length);
  const far = pts.reduce((best, p) => (dist2(p, pts[0]) > dist2(best, pts[0]) ? p : best)), other = pts.reduce((best, p) => (dist2(p, far) > dist2(best, far) ? p : best));
  const size = dist2(far, other);
  if (size < tiny) return { type: 'point', at: pts[0] };
  if (e.curve === 'line') return e.whole.length > 1 ? { type: 'line', start: other, end: far } : { type: 'line', start: flat(e.start), end: flat(e.end) };
  if (pts.every((p) => Math.abs((p[0] - other[0]) * (far[1] - other[1]) - (p[1] - other[1]) * (far[0] - other[0])) / size < tiny)) return { type: 'line', start: other, end: far };
  if (e.curve !== 'circle' || !e.center || !e.radius) return null;
  const center = flat(e.center), radius = e.radius;
  if (!pts.every((p) => Math.abs(dist2(p, center) - radius) < 1e-4 * radius)) return null;
  // All the way round, or an arc, which runs counter-clockwise.
  if (e.closed || wholeRound(g, i)) return { type: 'circle', center, radius };
  if (e.whole.length > 1) return null;
  const mine = e.pts.map(flat), turn = mine.slice(1).reduce((t, p, k) => t + (mine[k][0] - center[0]) * (p[1] - center[1]) - (mine[k][1] - center[1]) * (p[0] - center[0]), 0);
  const [start, end] = turn > 0 ? [flat(e.start), flat(e.end)] : [flat(e.end), flat(e.start)];
  return { type: 'arc', center, radius, start, end };
}
const wholeRound = (g: PartGeometry, i: number) => {
  const e = g.edges[i], long = e.whole.reduce((t, k) => t + g.edges[k].length, 0);
  return e.whole.length > 1 && Math.abs(long - Math.PI * 2 * (e.radius ?? 0)) < 1e-4 * long;
};

/** The edges of a face, each once, without the seam of a round one. */
export const edgesOf = (g: PartGeometry, face: string) => g.edges.flatMap((e, i) => (e.whole[0] === i && e.pts.length && e.faces.includes(face) && e.faces.some((f) => f !== face) ? [i] : []));

/**
 * Of some edges, those that come out as a curve in a sketch, and of any that lie over each other there, only the one in
 * front. The slots on the far side of a bell are right behind those on the near side, and one curve twice closes nothing.
 */
export function seenOnce(g: PartGeometry, list: number[], plane: Plane): number[] {
  const deep = (i: number) => { const d = wholePts(g, i).flat().map((p) => dot(sub(p, plane.origin), plane.z)); return d.reduce((a, b) => a + b, 0) / d.length; };
  const looks = list.map((i) => ({ i, deep: deep(i), as: edgeIn(g, i, plane), long: g.edges[i].whole.reduce((t, k) => t + g.edges[k].length, 0), pts: wholePts(g, i).flat().map((p) => toLocal(plane, p)) })).filter((x) => x.as?.type !== 'point');
  type Look = (typeof looks)[number];
  const gap = (p: [number, number], pts: Look['pts']) => pts.slice(1).reduce((least, b, k) => {
    const a = pts[k], u = [b[0] - a[0], b[1] - a[1]], n = u[0] * u[0] + u[1] * u[1], t = n ? Math.max(0, Math.min(1, ((p[0] - a[0]) * u[0] + (p[1] - a[1]) * u[1]) / n)) : 0;
    return Math.min(least, Math.hypot(p[0] - a[0] - u[0] * t, p[1] - a[1] - u[1] * t));
  }, Infinity);
  const over = (a: Look, b: Look) => {
    const tiny = 1e-5 * Math.max(1, a.long);
    if (a.as?.type === 'circle' && b.as?.type === 'circle') return dist2(a.as.center!, b.as.center!) < tiny && Math.abs(a.as.radius! - b.as.radius!) < tiny;
    const ends = (x: Look) => (x.as?.type === 'line' ? [x.as.start!, x.as.end!] : [x.pts[0], x.pts[x.pts.length - 1]]), [p, q] = ends(a), [r, s] = ends(b);
    if (!(dist2(p, r) < tiny && dist2(q, s) < tiny) && !(dist2(p, s) < tiny && dist2(q, r) < tiny)) return false;
    if (a.as?.type === 'line' || b.as?.type === 'line') return a.as?.type === b.as?.type;
    // The view has them as short straight pieces, not cut at the same places.
    return Math.abs(a.long - b.long) < 1e-4 * a.long && a.pts.every((x) => gap(x, b.pts) < 0.01 * a.long) && b.pts.every((x) => gap(x, a.pts) < 0.01 * a.long);
  };
  const kept: Look[] = [];
  for (const x of [...looks].sort((a, b) => b.deep - a.deep || a.i - b.i)) if (!kept.some((k) => over(k, x))) kept.push(x);
  return kept.map((x) => x.i).sort((a, b) => a - b);
}

/**
 * The edges an offset takes along with one, end to end around a face that lies flat to the sketch: the one the sketch is
 * on if that's one of its two. Alone if neither does.
 */
export function outlineOf(g: PartGeometry, i: number, plane: Plane, on: string | null): number[] {
  const e = g.edges[i], deep = (p: V3) => dot(sub(p, plane.origin), plane.z);
  const flat = (face: string) => { const d = edgesOf(g, face).flatMap((k) => wholePts(g, k).flat()).map(deep); return d.length > 0 && d.every((x) => Math.abs(x - d[0]) < 1e-6); };
  const faces = e.faces.filter(flat), face = faces.find((f) => f === on) ?? faces[0];
  if (!face) return [i];
  const all = edgesOf(g, face), ends = (k: number) => g.edges[k].whole.flatMap((w) => [g.edges[w].start, g.edges[w].end]), out = [g.edges[i].whole[0]];
  for (let n = 0; n < out.length; n++) for (const k of all) if (!out.includes(k) && ends(k).some((p) => ends(out[n]).some((q) => same(p, q)))) out.push(k);
  return out;
}

/** The corner at one end of an edge, if that end is one. */
export const cornerOf = (g: PartGeometry, p: V3) => g.cornerAt.get(keyOf(p)) ?? null;
