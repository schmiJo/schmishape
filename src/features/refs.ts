import { drawn, pointsOf, polyline, toWorld, type V2 } from '../sketch/geometry';
import { entitiesOf } from '../sketch/regions';
import { doc, namedValues, numberOr, type EdgeInfo, type FaceInfo } from '../store/doc';
import { valueOf, workedOut } from '../store/worked';
import { DEFAULT_PLANES, sketchPlane } from '../store/planes';
import { add, cross, dot, normalize, scale, sub, type V3 } from '../viewport/math';
import { answered } from './asked';
import { edgeWord, faceWord, fmtNum } from './words';

/**
 * Points, lines and planes as the kernel names them wherever a feature takes one, found under the pointer, and put
 * into words for the dialog's boxes.
 */

export interface PointSpot { ref: unknown; at: V3 }
export interface LineSpot { ref: unknown; a: V3; b: V3 }

const sketchName = (id: number) => doc.features.find((f) => f.id === id)?.name ?? `Sketch ${id}`;
const nameOf = (id: number) => doc.features.find((f) => f.id === id)?.name ?? `Feature ${id}`;
const fmtPoint = (p: number[]) => `(${p.map((c) => fmtNum(c)).join(', ')})`;

/** The points of the sketches on show that a plane can go through: line and arc ends, centres, and points. */
export function sketchPointSpots(sketches: any[]): PointSpot[] {
  const out: PointSpot[] = [];
  for (const f of sketches) {
    const plane = sketchPlane(f);
    for (const e of entitiesOf(f)) {
      for (const p of pointsOf(e)) {
        // Only what constraints can name: a point, or a curve's start, end or centre.
        if (!/^\d+(\.(start|end|center))?$/.test(p.ref)) continue;
        out.push({ ref: { sketch: f.id, point: p.ref }, at: toWorld(plane, p.p) });
      }
    }
  }
  return out;
}

/** The straight lines of the sketches on show. */
export function sketchLineSpots(sketches: any[]): LineSpot[] {
  const out: LineSpot[] = [];
  for (const f of sketches) {
    const plane = sketchPlane(f);
    for (const e of entitiesOf(f)) {
      const d = drawn(e);
      if (d.type === 'line' && d.start && d.end) out.push({ ref: { sketch: f.id, line: e.id }, a: toWorld(plane, d.start), b: toWorld(plane, d.end) });
    }
  }
  return out;
}

/** A sketch's curves in the part, as pieces of line, each with the curve it's from: what a sweep path takes. */
export function sketchCurveSegments(f: any, only?: number[]): { entity: number; a: V3; b: V3 }[] {
  const plane = sketchPlane(f);
  const out: { entity: number; a: V3; b: V3 }[] = [];
  for (const e of entitiesOf(f).map(drawn)) {
    if (e.type === 'point' || e.type === 'none' || (only ? !only.includes(e.id) : e.construction)) continue;
    const pts = polyline(e);
    for (let i = 0; i + 1 < pts.length; i++) out.push({ entity: e.id, a: toWorld(plane, pts[i]), b: toWorld(plane, pts[i + 1]) });
  }
  return out;
}

/** A sketch's curves as a sweep's path: all of them, or those with these ids. */
export type SketchPath = { sketch: number; curves?: number[] };
export const isSketchPath = (x: unknown): x is SketchPath => !!x && typeof x === 'object' && typeof (x as any).sketch === 'number' && Object.keys(x).every((k) => k === 'sketch' || k === 'curves');

/** A sweep path in words: a sketch's curves, or an edge. */
export function pathWords(ref: any, edges?: EdgeInfo[]): { name: string; size: string } {
  if (isSketchPath(ref)) {
    const f = doc.features.find((x) => x.id === ref.sketch);
    const length = f ? sketchCurveSegments(f, ref.curves).reduce((t, s) => t + Math.hypot(s.b[0] - s.a[0], s.b[1] - s.a[1], s.b[2] - s.a[2]), 0) : 0;
    return { name: `${!ref.curves ? 'Curves' : ref.curves.length === 1 ? 'Curve' : `${ref.curves.length} curves`} of ${sketchName(ref.sketch)}`, size: length ? `${fmtNum(length)} mm` : '' };
  }
  return edgeWords(ref, edges);
}

/** A part's corners, once each, with the faces that meet there and where. */
const cornerCache = new WeakMap<EdgeInfo[], PointSpot[]>();
export function corners(edges: EdgeInfo[]): (PointSpot & { faces: string[] })[] {
  const had = cornerCache.get(edges);
  if (had) return had as (PointSpot & { faces: string[] })[];
  const seen = new Map<string, PointSpot & { faces: string[] }>();
  for (const e of edges) {
    for (const [v, at] of [[e.start_vertex, e.start], [e.end_vertex, e.end]] as const) {
      if (!v || !at) continue;
      const key = at.map((c) => c.toFixed(5)).join(',');
      if (!seen.has(key)) seen.set(key, { ref: { faces: v.faces, near: at }, at, faces: v.faces });
    }
  }
  const list = [...seen.values()];
  cornerCache.set(edges, list);
  return list;
}

/** The middle of a round edge: of a whole circle, whose ends are one point, or of an arc. */
export function roundCenter(e: EdgeInfo): V3 | null {
  if (e.curve !== 'circle' || !e.start || !e.midpoint || !e.end) return null;
  const u = sub(e.midpoint, e.start), v = sub(e.end, e.start), n = cross(u, v), nn = dot(n, n);
  if (Math.hypot(...v) < 1e-6 || nn < 1e-18) return scale(add(e.start, e.midpoint), 0.5);
  const c = add(scale(cross(v, n), dot(u, u)), scale(cross(n, u), dot(v, v)));
  return add(e.start, scale(c, 1 / (2 * nn)));
}

/** A flat face's plane as the kernel counts coordinates on it: from where the origin falls on it, along the model's own axes. */
function faceFrame(f: FaceInfo) {
  const z = normalize(f.normal), level = Math.hypot(z[0], z[1]);
  const x = normalize(Math.abs(z[2]) > level ? sub([1, 0, 0], scale(z, z[0])) : cross([0, 0, 1], z));
  return { origin: scale(z, dot(f.center, z)), x, y: cross(z, x), z };
}
const onFaceEdge = (e: EdgeInfo, f: FaceInfo) => e.name.split('|').some((n) => n === f.name || n === f.key);

/**
 * The centre a hole can go in at, of what's round: a flat face with a round outline, such as a boss's end, or a round
 * edge of a flat face. Clicked on its round side, or on the seam where two fillets make one round end, it's the end
 * facing whoever looks, `toward` them. It goes by the round side or edge itself, so the hole follows when that moves, and
 * only where neither can be named is it a place on the face, in its coordinates.
 */
export function centerSpot(hit: { kind: string; id: number }, faces: FaceInfo[], edges: EdgeInfo[], nameOf: (face: number) => string | null, toward?: V3): PointSpot | null {
  let face = -1, at: V3 | null = null, round: EdgeInfo | null = null;
  const seam = hit.kind === 'edge' && edges[hit.id]?.curve !== 'circle' ? faces.filter((f) => onFaceEdge(edges[hit.id], f)) : hit.kind === 'face' ? [faces[hit.id]] : [];
  if (toward && seam.length && seam.every((f) => f?.surface === 'cylinder' && Math.abs(f.radius! - seam[0].radius!) < 1e-6)) {
    let best = 0.02;
    for (const e of edges) {
      if (e.curve !== 'circle' || !seam.some((f) => onFaceEdge(e, f))) continue;
      const i = faces.findIndex((f) => f.surface === 'plane' && onFaceEdge(e, f)), faced = i < 0 ? 0 : dot(normalize(faces[i].normal), toward);
      if (faced > best) { best = faced; face = i; at = roundCenter(e); round = e; }
    }
  } else if (hit.kind === 'edge') {
    const e = edges[hit.id];
    face = e ? faces.findIndex((f) => f.surface === 'plane' && onFaceEdge(e, f)) : -1;
    at = e ? roundCenter(e) : null;
    round = e ?? null;
  } else if (hit.kind === 'face' && faces[hit.id]?.surface === 'plane') {
    const f = faces[(face = hit.id)];
    // The outline is the widest of its round edges, if the face lies within it: a plate with a hole in it doesn't.
    const rim = edges.filter((e) => e.curve === 'circle' && e.radius && onFaceEdge(e, f)).reduce<EdgeInfo | null>((a, b) => (a && a.radius! >= b.radius! ? a : b), null);
    if (rim && f.area <= Math.PI * rim.radius! ** 2 * (1 + 1e-6)) { at = roundCenter(rim); round = rim; }
    // Nor does a corner that's only rounded.
    if (at && Math.abs(edges.filter((e) => e.curve === 'circle' && onFaceEdge(e, f) && Math.abs((e.radius ?? 0) - rim!.radius!) < 1e-6 && Math.hypot(...sub(roundCenter(e)!, at!)) < 1e-4).reduce((t, e) => t + e.length, 0) / (2 * Math.PI * rim!.radius!) - 1) > 1e-4) at = null;
  }
  const plane = face >= 0 && at ? nameOf(face) : null;
  if (!plane || !at) return null;
  // A round side that turns about that very middle, square to the face, says it as well as the edge does.
  const n = normalize(faces[face].normal), about = (f: FaceInfo) => { if (!f.axis || !onFaceEdge(round!, f)) return false; const d = normalize(f.axis.direction), o = sub(at, f.axis.point); return Math.abs(dot(d, n)) > 1 - 1e-9 && Math.hypot(...cross(o, d)) < 1e-4; };
  const side = faces.findIndex(about), named = side < 0 ? null : nameOf(side);
  if (named) return { ref: { plane, axis_of: named }, at };
  if (edges.filter((e) => selectText(e) === selectText(round!)).length === 1) return { ref: { plane, axis_of: round!.select }, at };
  const { origin, x, y } = faceFrame(faces[face]), off = sub(at, origin), short = (v: number) => Number(v.toFixed(6)) + 0;
  return { ref: { plane, at: [short(dot(off, x)), short(dot(off, y))] }, at };
}

/** What a coordinate typed as a number or an expression comes to. */
const coordinate = (c: unknown): number | null => {
  if (typeof c === 'number') return c;
  workedOut();
  const n = numberOr(String(c));
  return typeof n === 'number' ? n : n ? valueOf(n, namedValues()) ?? null : null;
};
/** The place on a flat face at a point of it, by coordinates from where the origin falls on it. They're the sort a hand would type. */
export function faceSpot(f: FaceInfo, plane: string, p: V3): PointSpot {
  const { origin, x, y } = faceFrame(f), off = sub(p, origin), short = (v: number) => Math.round(v * 10) / 10 + 0, at = [short(dot(off, x)), short(dot(off, y))];
  return { ref: { plane, at }, at: add(origin, add(scale(x, at[0]), scale(y, at[1]))) };
}

/** Where a point reference is, for drawing it. */
export function pointWhere(ref: any, faces?: FaceInfo[], edges?: EdgeInfo[]): V3 | null {
  if (ref?.axis_of !== undefined) {
    // Where the axis of what's round goes through the plane.
    const f = facesNamed(faces, ref.plane)[0], of = ref.axis_of, s = of && typeof of.sketch === 'number' ? doc.features.find((x) => x.id === of.sketch) : null;
    if (s) { const c = entitiesOf(s).find((e: any) => e.id === of.line) as any; return Array.isArray(c?.center) ? toWorld(sketchPlane(s), c.center) : null; }
    const e = typeof of === 'string' ? null : edgeOf(edges, of);
    const axis = typeof of === 'string' ? facesNamed(faces, of)[0]?.axis : null, p = axis?.point ?? (e ? roundCenter(e) : null);
    if (!p) return null;
    const n = f && normalize(f.normal), d = axis?.direction ?? n;
    return f && n && d && Math.abs(dot(n, d)) > 1e-6 ? add(p, scale(d, dot(sub(faceFrame(f).origin, p), n) / dot(d, n))) : p;
  }
  if (ref && typeof ref.plane === 'string' && Array.isArray(ref.at)) {
    const [u, v] = ref.at.map(coordinate);
    if (u === null || v === null) return null;
    const f = faces?.find((x) => x.surface === 'plane' && (x.name === ref.plane || x.key === ref.plane));
    if (!f) return null;
    const { origin, x, y } = faceFrame(f);
    return add(origin, add(scale(x, u), scale(y, v)));
  }
  if (ref === 'origin') return [0, 0, 0];
  if (Array.isArray(ref) && ref.length === 3 && ref.every((c) => typeof c === 'number')) return ref as V3;
  if (ref && Array.isArray(ref.near)) return ref.near as V3;
  if (ref && typeof ref.sketch === 'number' && typeof ref.point === 'string') {
    const f = doc.features.find((x) => x.id === ref.sketch);
    if (!f) return null;
    for (const e of entitiesOf(f)) {
      const p = pointsOf(e).find((q) => q.ref === ref.point);
      if (p) return toWorld(sketchPlane(f), p.p);
    }
  }
  return null;
}

/** Where a sketch line reference is, for drawing it. */
export function lineWhere(ref: any): [V3, V3] | null {
  if (!ref || typeof ref.sketch !== 'number' || typeof ref.line !== 'number') return null;
  const f = doc.features.find((x) => x.id === ref.sketch);
  const e = f && entitiesOf(f).find((x: any) => x.id === ref.line);
  const d = e && drawn(e);
  return d?.start && d.end ? [toWorld(sketchPlane(f), d.start as V2), toWorld(sketchPlane(f), d.end as V2)] : null;
}

const facesNamed = (faces: FaceInfo[] | undefined, ref: unknown) => faces?.filter((x) => x.name === ref || x.key === ref) ?? [];
const area = (list: FaceInfo[]) => (list.length ? `${fmtNum(list.reduce((t, f) => t + f.area, 0))} mm²` : '');

/** A plane reference in words, with a size or place beside it. */
export function planeWords(ref: any, faces?: FaceInfo[]): { name: string; size: string } {
  const i = DEFAULT_PLANES.indexOf(ref);
  if (i >= 0) return { name: `${['Top', 'Front', 'Right'][i]} plane`, size: '' };
  if (typeof ref === 'number') return { name: nameOf(ref), size: '' };
  if (typeof ref === 'string') {
    const list = facesNamed(faces, ref);
    return { name: faceWord(list[0]?.surface ?? 'plane'), size: area(list) };
  }
  if (ref && Array.isArray(ref.normal)) return { name: 'Plane', size: `through ${fmtPoint(ref.point ?? [0, 0, 0])}` };
  return { name: 'Plane', size: '' };
}

const POINT_PART: Record<string, string> = { start: 'Start', end: 'End', center: 'Center' };

/** A point reference in words. */
export function pointWords(ref: any, faces?: FaceInfo[], edges?: EdgeInfo[]): { name: string; size: string } {
  if (ref === 'origin') return { name: 'Origin', size: '' };
  if (Array.isArray(ref)) return { name: 'Point', size: fmtPoint(ref) };
  if (ref?.axis_of !== undefined) {
    const of = ref.axis_of, r = typeof of === 'string' ? facesNamed(faces, of)[0]?.radius : typeof of?.sketch === 'number' ? 0 : edgeOf(edges, of)?.radius;
    return { name: 'Centre', size: r ? `⌀${fmtNum(2 * r)}` : typeof of?.sketch === 'number' ? sketchName(of.sketch) : '' };
  }
  if (ref && Array.isArray(ref.at)) return { name: 'Fixed place', size: `(${ref.at.map((c: unknown) => (typeof c === 'number' ? fmtNum(c) : c)).join(', ')})` };
  if (ref && Array.isArray(ref.faces)) return { name: 'Vertex', size: ref.near ? fmtPoint(ref.near) : '' };
  if (ref && typeof ref.sketch === 'number') {
    const part = String(ref.point ?? '').split('.')[1];
    return { name: `${part ? `${POINT_PART[part] ?? 'Point'} of a curve` : 'Sketch point'}`, size: sketchName(ref.sketch) };
  }
  return { name: 'Point', size: '' };
}

/** A reference as text, the same for the same thing: an edge between two faces is that edge whichever is named first. */
export const canonical = (v: unknown) => JSON.stringify(v, (k, x) => (k === 'between' && Array.isArray(x) ? [...x].sort() : x));

/** An edge's own selection as that text, worked out once: a big part's edges are asked about over and over. */
const selects = new WeakMap<EdgeInfo, string>();
export function selectText(e: EdgeInfo) {
  let text = selects.get(e);
  if (text === undefined) selects.set(e, (text = canonical(e.select)));
  return text;
}

/**
 * A selection of this edge alone, for what takes one. Two faces can meet at more than one edge, and then the names of
 * the faces don't say which: it's also the one about here, by a distance wide enough for the part to change in size.
 */
const alike = new WeakMap<EdgeInfo[], Map<string, number[]>>();
export function oneEdge(edges: EdgeInfo[], i: number): unknown {
  let by = alike.get(edges);
  if (!by) {
    alike.set(edges, (by = new Map()));
    edges.forEach((e, k) => { if (e) { const t = selectText(e), had = by!.get(t); if (had) had.push(k); else by!.set(t, [k]); } });
  }
  const e = edges[i];
  const away = Math.min(...(by.get(selectText(e)) ?? []).filter((k) => k !== i).map((k) => Math.hypot(...edges[k].midpoint.map((v, a) => v - e.midpoint[a]))));
  return away < Infinity && away > 0 ? { both: [e.select, { near: e.midpoint, tolerance: away * 0.45 }] } : e.select;
}

/** An edge selection's edge, by the selection it was picked with. */
function edgeOf(edges: EdgeInfo[] | undefined, sel: unknown) {
  const c = canonical(sel);
  return edges?.find((e) => e && selectText(e) === c) ?? ((sel as any)?.both && edges ? edges[edgesPicked(sel, edges)[0]] : undefined);
}

/**
 * The edges a selection picks, by their place in the list. A click makes one for each edge; a file or an AI can ask for
 * every edge, a face's, or those of a radius, along a direction or in a place.
 */
export function edgesPicked(sel: any, edges: EdgeInfo[]): number[] {
  const c = canonical(sel);
  const same = edges.flatMap((e, i) => (e && selectText(e) === c ? [i] : []));
  if (same.length) return same;
  const faces = (e: EdgeInfo) => [...e.name.split('|'), ...((e.select as any)?.between ?? [])];
  const where = (fits: (e: EdgeInfo) => boolean) => edges.flatMap((e, i) => (e && fits(e) ? [i] : []));
  if (sel === 'all') return where(() => true);
  if (!sel || typeof sel !== 'object') return [];
  const asked = answered(sel, edges);
  if (asked) return where((e) => asked.has(selectText(e)));
  if (Array.isArray(sel.any)) return [...new Set<number>(sel.any.flatMap((x: any) => edgesPicked(x, edges)))];
  if (Array.isArray(sel.both)) return sel.both.map((x: any) => edgesPicked(x, edges)).reduce((a: number[], b: number[]) => a.filter((i) => b.includes(i)));
  if (Array.isArray(sel.between)) return where((e) => sel.between.every((f: string) => faces(e).includes(f)));
  if (typeof sel.on_face === 'string') return where((e) => faces(e).includes(sel.on_face));
  if (typeof sel.radius === 'number') return where((e) => e.radius !== undefined && Math.abs(e.radius - sel.radius) < 1e-6);
  if (Array.isArray(sel.near)) return where((e) => Math.hypot(...e.midpoint.map((v, k) => v - sel.near[k])) <= (sel.tolerance ?? 1e-3));
  if (Array.isArray(sel.in_box)) return where((e) => e.midpoint.every((v, k) => v >= Math.min(sel.in_box[0][k], sel.in_box[1][k]) && v <= Math.max(sel.in_box[0][k], sel.in_box[1][k])));
  if (Array.isArray(sel.parallel)) {
    const n = Math.hypot(...(sel.parallel as V3));
    return where((e) => e.curve === 'line' && Math.abs(e.end.reduce((t, v, k) => t + (v - e.start[k]) * sel.parallel[k], 0)) > (1 - 1e-6) * n * e.length);
  }
  return [];
}

/** The faces a pick finds, by their place in the list: those of a name or key, or what a question found. */
export function facesPicked(ref: unknown, faces: FaceInfo[]): number[] {
  const asked = answered(ref, faces);
  return faces.flatMap((f, i) => (f && (asked ? asked.has(f.key) : f.name === ref || f.key === ref) ? [i] : []));
}

/** A line reference in words. */
export function lineWords(ref: any, faces?: FaceInfo[], edges?: EdgeInfo[]): { name: string; size: string } {
  if (ref && typeof ref.sketch === 'number' && typeof ref.line === 'number') {
    const at = lineWhere(ref);
    return { name: 'Sketch line', size: at ? `${sketchName(ref.sketch)}, ${fmtNum(Math.hypot(at[1][0] - at[0][0], at[1][1] - at[0][1], at[1][2] - at[0][2]))} mm` : sketchName(ref.sketch) };
  }
  if (ref && 'axis_of' in ref) {
    const of = ref.axis_of;
    if (typeof of === 'string') return { name: `Axis of ${faceWord(facesNamed(faces, of)[0]?.surface).toLowerCase()}`, size: '' };
    const e = edgeOf(edges, of);
    return { name: `Axis of ${edgeWord(e?.curve).toLowerCase()}`, size: e?.radius ? `R ${fmtNum(e.radius)} mm` : '' };
  }
  if (ref && Array.isArray(ref.direction)) return { name: 'Line', size: `along ${fmtPoint(ref.direction)}` };
  return edgeWords(ref && 'edge' in ref ? ref.edge : ref, edges);
}

/** An edge in words. Of a question's, a round edge in two halves is one, as the kernel counts it. */
export function edgeWords(sel: unknown, edges?: EdgeInfo[]): { name: string; size: string } {
  const e = edgeOf(edges, sel);
  const picked = e || !edges ? [] : edgesPicked(sel, edges);
  if (picked.length > 1) return { name: sel === 'all' ? 'Every edge' : sel && typeof sel === 'object' && 'on_face' in sel ? 'Edges of a face' : 'Edges', size: String(answered(sel, edges)?.size ?? picked.length) };
  const one = e ?? edges?.[picked[0]];
  return { name: edgeWord(one?.curve), size: one ? `${fmtNum(one.length)} mm` : '' };
}

/** The sketches a dialog's points and lines come from, so they stay on show while it's open. */
export function sketchesIn(value: unknown): number[] {
  const out: number[] = [];
  const walk = (v: any) => {
    if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === 'object') {
      if (typeof v.sketch === 'number' && ('point' in v || 'line' in v || isSketchPath(v))) out.push(v.sketch);
    }
  };
  walk(value);
  return out;
}
