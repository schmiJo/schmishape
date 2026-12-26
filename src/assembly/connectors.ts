import { add, cross, dot, normalize, scale, sub, type V3 } from '../viewport/math';
import type { ConnectorRef, Mark } from './model';
import type { EdgeData, FaceData, PartMesh } from './parts';
import { symEig, type Frame } from './solver';

/**
 * Implicit mate connectors, as in Onshape: where one can go on a face or edge, with the direction it takes there.
 * A flat face has them at its centroid, vertices, edge midpoints and arc centers, with Z along its normal. A round face
 * has them along its axis, at the middle and ends. A straight edge has them at its middle and ends, and a round edge at
 * its center.
 */
export interface Spot {
  kind: 'face' | 'edge';
  ref: string;
  how: string;
  frame: Frame;
  /** For one on an edge, the kernel's own selection of it. */
  select?: unknown;
  /** The radii of the circles it's the center of. */
  circles?: number[];
  /** What tells it from the others of its face or edge that are had the same way. */
  at?: Mark[];
  /** On a round face, whether Z goes along the kernel's own axis of it, or against it. */
  way?: 1 | -1;
  /** For a face's middle that's a circle's center too: that center, which stays with its hole when the face changes. */
  center?: Spot;
}

/** A consistent X for a Z, so a connector's sideways direction doesn't depend on anything but the part. */
function sideways(z: V3): V3 {
  const pick: V3 = Math.abs(z[0]) > 0.9 ? [0, 1, 0] : [1, 0, 0];
  return normalize(sub(pick, scale(z, dot(pick, z))));
}
/** The same from an X of one's own choice, or null where Z runs along that. */
function sidewaysFrom(pick: V3, z: V3): V3 | null {
  const x = sub(pick, scale(z, dot(pick, z)));
  return Math.hypot(...x) > 1e-3 ? normalize(x) : null;
}
const frameAt = (o: V3, z: V3, x?: V3): Frame => {
  const unit = normalize(z);
  const side = x ? sub(x, scale(unit, dot(x, unit))) : null;
  return { o, z: unit, x: side && Math.hypot(side[0], side[1], side[2]) > 1e-6 ? normalize(side) : sideways(unit) };
};

function facePoints(part: PartMesh, face: number) {
  const seen = new Set<number>();
  const points: V3[] = [], normals: V3[] = [];
  let area = 0;
  const centroid: V3 = [0, 0, 0];
  const at = (v: number): V3 => [part.positions[v * 3], part.positions[v * 3 + 1], part.positions[v * 3 + 2]];
  for (let t = 0; t < part.indices.length; t += 3) {
    const a = part.indices[t], b = part.indices[t + 1], c = part.indices[t + 2];
    if (part.faceIds[a] !== face) continue;
    const pa = at(a), pb = at(b), pc = at(c);
    const n = cross(sub(pb, pa), sub(pc, pa));
    const w = Math.hypot(n[0], n[1], n[2]) / 2;
    area += w;
    for (let k = 0; k < 3; k++) centroid[k] += (w * (pa[k] + pb[k] + pc[k])) / 3;
    for (const v of [a, b, c]) {
      if (seen.has(v)) continue;
      seen.add(v);
      points.push(at(v));
      normals.push([part.normals[v * 3], part.normals[v * 3 + 1], part.normals[v * 3 + 2]]);
    }
  }
  return { points, normals, centroid: (area > 0 ? scale(centroid, 1 / area) : centroid) as V3 };
}

const near = (a: V3, b: V3, by: number) => Math.hypot(...sub(a, b)) < by;

/**
 * A flat face's centroid. The mesh has only seven digits, which put a mated part a millionth of a millimetre off: enough
 * that the kernel can't tell whether the two touch. So where the outline is all lines and arcs, it's worked out from
 * those, and otherwise it's the kernel's own. One at a circle's center is that center.
 */
function flatCentroid(part: PartMesh, face: number): V3 {
  const f = part.faces[face];
  const around = part.edges.filter((e) => e && isBoundary(part, e, face));
  const c = outlineCentroid(around, f.normal) ?? f.center;
  return around.find((e) => e.center && near(e.center, c, 1e-5))?.center ?? c;
}

/** The centroid of what lines and arcs enclose, holes left out, or null if they aren't all that or don't close. */
function outlineCentroid(edges: EdgeData[], z: V3): V3 | null {
  if (!edges.length || edges.some((e) => e.curve !== 'line' && !(e.curve === 'circle' && e.center && e.radius))) return null;
  const x = sideways(z), y = cross(z, x), from = edges[0].start;
  const flat = (p: V3) => { const d = sub(p, from); return [dot(d, x), dot(d, y)]; };
  const loops: number[][] = [];
  const left = [...edges];
  while (left.length) {
    // Twice the area and the area times the centroid, by Green's theorem, going round one loop.
    const sum = [0, 0, 0];
    const first = left[0].start;
    let at = first;
    do {
      const i = left.findIndex((e) => near(e.start, at, 1e-5) || near(e.end, at, 1e-5));
      if (i < 0) return null;
      const [e] = left.splice(i, 1);
      const back = !near(e.start, at, 1e-5);
      const [a, b] = back ? [e.end, e.start] : [e.start, e.end];
      const [ax, ay] = flat(a), [bx, by] = flat(b);
      const k = ax * by - bx * ay;
      sum[0] += k;
      sum[1] += ((ax + bx) * k) / 6;
      sum[2] += ((ay + by) * k) / 6;
      if (e.center) {
        // What's between the arc and its chord.
        const [cx, cy] = flat(e.center), [mx, my] = flat(e.midpoint), r = e.radius!;
        const from = Math.atan2(ay - cy, ax - cx);
        const past = (px: number, py: number) => { const t = Math.atan2(py - cy, px - cx) - from; return t - 2 * Math.PI * Math.floor(t / (2 * Math.PI)); };
        const whole = near(a, b, 1e-5), end = whole ? 2 * Math.PI : past(bx, by);
        const t = whole || past(mx, my) < end ? end : end - 2 * Math.PI;
        const piece = (r * r * (t - Math.sin(t))) / 2, out = whole ? 0 : (2 * r ** 3 * Math.sin(t / 2) ** 3) / 3;
        sum[0] += 2 * piece;
        sum[1] += cx * piece + out * Math.cos(from + t / 2);
        sum[2] += cy * piece + out * Math.sin(from + t / 2);
      }
      at = b;
    } while (!near(at, first, 1e-5));
    loops.push(sum);
  }
  // The largest loop is the outside, and the rest are holes in it, whichever way round each was followed.
  loops.sort((a, b) => Math.abs(b[0]) - Math.abs(a[0]));
  const total = [0, 0, 0];
  loops.forEach((l, i) => l.forEach((v, k) => { total[k] += (i ? -1 : 1) * Math.sign(l[0]) * v; }));
  const area = total[0] / 2;
  return area > 1e-9 ? add(from, add(scale(x, total[1] / area), scale(y, total[2] / area))) : null;
}

/** The direction a round face's normals don't vary along. */
function axisOf(normals: V3[]): V3 {
  const mean: V3 = [0, 0, 0];
  for (const n of normals) for (let k = 0; k < 3; k++) mean[k] += n[k] / normals.length;
  const c = new Float64Array(9);
  for (const n of normals) {
    const d = sub(n, mean);
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) c[i * 3 + j] += d[i] * d[j];
  }
  const { values, vectors } = symEig(c, 3);
  let e = 0;
  for (let i = 1; i < 3; i++) if (values[i] < values[e]) e = i;
  const axis: V3 = [vectors[e], vectors[3 + e], vectors[6 + e]];
  return oneWay(axis);
}

/** Either way along an axis is as good, so settle on one. */
function oneWay(axis: V3): V3 {
  let big = 0;
  for (let k = 1; k < 3; k++) if (Math.abs(axis[k]) > Math.abs(axis[big]) + 1e-9) big = k;
  return normalize(axis[big] < 0 ? scale(axis, -1) : axis);
}

/** What a face's key comes from: the name, which copies and pieces of it share. */
const nameOf = (key: string) => key.split(/[@[{~#]/, 1)[0];

const beside = new WeakMap<EdgeData, FaceData[]>();
/**
 * The faces an edge is between. Its selection says them by name alone where the names meet nowhere else, and then a name
 * that several faces have means the one that's really there.
 */
export function adjacentFaces(part: PartMesh, e: EdgeData): FaceData[] {
  let found = beside.get(e);
  if (found) return found;
  const between = (e.select as { between?: string[] } | undefined)?.between ?? e.name.split('|');
  found = between.flatMap((b) => {
    const exact = part.faces.filter((f) => f?.key === b);
    if (exact.length) return exact;
    const named = part.faces.filter((f) => f?.name === b);
    return new Set(named.map((f) => f.key)).size > 1 ? named.filter((f) => touches(part, part.faces.indexOf(f), part.edges.indexOf(e))) : named;
  });
  beside.set(e, found);
  return found;
}

const corners = new WeakMap<PartMesh, Map<number, Set<string>>>();
/** Whether a piece of an edge has both its ends among a face's own points. The mesh gives them the same ones. */
function touches(part: PartMesh, face: number, edge: number): boolean {
  let all = corners.get(part);
  if (!all) {
    corners.set(part, (all = new Map()));
    for (let v = 0; v < part.faceIds.length; v++) {
      let own = all.get(part.faceIds[v]);
      if (!own) all.set(part.faceIds[v], (own = new Set()));
      own.add(part.positions.subarray(v * 3, v * 3 + 3).join());
    }
  }
  const own = all.get(face);
  for (let s = 0; own && s < part.segmentIds.length; s++) {
    if (part.segmentIds[s] === edge && own.has(part.segments.subarray(s * 6, s * 6 + 3).join()) && own.has(part.segments.subarray(s * 6 + 3, s * 6 + 6).join())) return true;
  }
  return false;
}

const isBoundary = (part: PartMesh, e: EdgeData, face: number) => adjacentFaces(part, e).includes(part.faces[face]);

function planeOfEdge(part: PartMesh, e: EdgeData): V3 | null {
  return adjacentFaces(part, e).find((f) => f.surface === 'plane')?.normal ?? null;
}

function roundNormal(part: PartMesh, e: EdgeData): V3 {
  const flat = planeOfEdge(part, e);
  if (flat) return flat;
  const center = e.center ?? e.midpoint;
  const n = cross(sub(e.start, center), sub(e.midpoint, center));
  return Math.hypot(n[0], n[1], n[2]) > 1e-9 ? normalize(n) : [0, 0, 1];
}

function uniqueSpots(spots: Spot[]) {
  const seen = new Set<string>();
  return spots.filter((s) => {
    const key = s.frame.o.map((v) => Math.round(v * 1000)).join();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

const betweenOf = (select: unknown) => (select as { between?: string[] } | null | undefined)?.between;
/** A selection as text, the same whichever of an edge's faces is named first. */
const written = (select: unknown) => { const b = betweenOf(select); return JSON.stringify(b ? { ...(select as object), between: [...b].sort() } : select); };

/**
 * The pieces a selection picks, in order along their curve. A rim is in halves, and a long arc may be: they share a
 * selection, so which of them it is goes by this order. Null where they don't follow on from each other, or go round.
 */
function piecesOf(part: PartMesh, e: EdgeData): EdgeData[] | null {
  const mine = written(e.select), all = part.edges.filter((x) => x && x.name === e.name && written(x.select) === mine);
  if (all.length < 2) return all;
  const out: EdgeData[] = [];
  let next = all.filter((x) => !all.some((y) => y !== x && near(y.end, x.start, 1e-5)));
  while (next.length === 1 && out.length < all.length) {
    const [now] = next;
    out.push(now);
    next = all.filter((x) => !out.includes(x) && near(x.start, now.end, 1e-5));
  }
  return out.length === all.length ? out : null;
}
/** How an edge is remembered: by the kernel's selection of it, and which piece of that it is if there are several. */
function markOf(part: PartMesh, e: EdgeData): Mark {
  const pieces = piecesOf(part, e);
  return { on: e.select ?? { name: e.name }, ...(pieces?.length === 1 ? {} : { piece: pieces ? [pieces.indexOf(e), pieces.length] as [number, number] : null }) };
}
/** The edges that end at a corner, each with which of its ends that is. */
const cornerMarks = (part: PartMesh, edges: EdgeData[], p: V3): Mark[] => edges.flatMap((e) => ([near(e.start, p, 1e-5), near(e.end, p, 1e-5)] as const).flatMap((on, end) => (on ? [{ ...markOf(part, e), end: end as 0 | 1 }] : [])));
/** The circles about a center. A whole one is what's meant there, a hole or a boss, and not a rounded corner that shares it. */
function centerMarks(edges: EdgeData[], c: V3): Mark[] {
  const all = edges.filter((e) => e.center && near(e.center, c, 1e-5)), whole = all.filter((e) => isWholeCircle(all.filter((x) => Math.abs((x.radius ?? 0) - (e.radius ?? 0)) < 1e-6), e));
  return [...new Map((whole.length ? whole : all).map((e) => [written(e.select), { on: e.select ?? { name: e.name } }])).values()];
}

/** Whether the arcs around a center make a whole circle, whose seam points aren't anywhere you'd want a connector. */
function isWholeCircle(edges: EdgeData[], e: EdgeData) {
  const c = e.center!, r = (e as { radius?: number }).radius ?? 0;
  const total = edges.filter((x) => x.center && Math.hypot(x.center[0] - c[0], x.center[1] - c[1], x.center[2] - c[2]) < 1e-6).reduce((t, x) => t + x.length, 0);
  return total > 2 * Math.PI * r * 0.97;
}

function flatFaceSpots(part: PartMesh, face: number): Spot[] {
  const f = part.faces[face];
  const z = f.normal;
  const ref = f.key;
  const around = part.edges.filter((e) => e && isBoundary(part, e, face));
  const corner = (p: V3): Spot => ({ kind: 'face', ref, how: 'vertex', frame: frameAt(p, z), at: cornerMarks(part, around, p) });
  const middle = (e: EdgeData): Spot => ({ kind: 'face', ref, how: 'edge-mid', frame: frameAt(e.midpoint, z), at: [markOf(part, e)] });
  const spots: Spot[] = [{ kind: 'face', ref, how: 'centroid', frame: frameAt(flatCentroid(part, face), z), at: [] }];
  for (const e of around) {
    if (e.curve === 'line') spots.push(middle(e), corner(e.start), corner(e.end));
    else if (e.center) {
      spots.push({ kind: 'face', ref, how: 'arc-center', frame: frameAt(e.center, z), at: centerMarks(around, e.center) });
      if (!isWholeCircle(around, e)) spots.push(corner(e.start), corner(e.end), middle(e));
    } else spots.push(middle(e));
  }
  const made = uniqueSpots(spots);
  for (const s of made) {
    const circles = [...new Set(around.filter((e) => e.center && e.radius && near(e.center, s.frame.o, 1e-5)).map((e) => e.radius!))];
    if (circles.length) s.circles = circles.sort((a, b) => b - a);
  }
  const center = spots.find((s) => s.how === 'arc-center' && near(s.frame.o, made[0].frame.o, 1e-5));
  if (center) made[0].center = { ...center, circles: made[0].circles };
  return made;
}

function roundFaceSpots(part: PartMesh, face: number): Spot[] {
  const f = part.faces[face];
  const { points, normals, centroid } = facePoints(part, face);
  if (!points.length) return [];
  const radius = (f as { radius?: number }).radius;
  // The kernel's own numbers wherever it gives them: the mesh's are only good to seven digits.
  const known = f.axis && oneWay(normalize(f.axis.direction));
  const way = f.axis ? { way: (dot(known!, f.axis.direction) < 0 ? -1 : 1) as 1 | -1 } : {};
  const ref = f.key;
  if (f.surface === 'sphere' && radius) {
    // Normals point straight out from the center, or in if it's a hollow.
    const out = add(points[0], scale(normals[0], -radius)), inward = add(points[0], scale(normals[0], radius));
    const other = points[points.length - 1], otherN = normals[normals.length - 1];
    const first = Math.hypot(...sub(out, add(other, scale(otherN, -radius))));
    const second = Math.hypot(...sub(inward, add(other, scale(otherN, radius))));
    const center = add(f.center, scale(f.normal, first <= second ? -radius : radius));
    return [{ kind: 'face', ref, how: 'center', at: [], frame: frameAt(near(center, first <= second ? out : inward, 1e-3) ? center : first <= second ? out : inward, [0, 0, 1]) }];
  }
  if (f.surface === 'cylinder' && radius) {
    const axis = known ?? axisOf(normals);
    const spread = (sign: number) => {
      const pts = points.map((p, i) => add(p, scale(normals[i], sign * radius)));
      const mean: V3 = [0, 0, 0];
      for (const p of pts) for (let k = 0; k < 3; k++) mean[k] += p[k] / pts.length;
      let s = 0;
      for (const p of pts) {
        const d = sub(p, mean);
        const off = sub(d, scale(axis, dot(d, axis)));
        s += dot(off, off);
      }
      return { mean, s };
    };
    const inner = spread(1), outer = spread(-1);
    const on = f.axis?.point ?? (inner.s < outer.s ? inner.mean : outer.mean);
    let lo = Infinity, hi = -Infinity;
    for (const p of points) {
      const t = dot(sub(p, on), axis);
      lo = Math.min(lo, t);
      hi = Math.max(hi, t);
    }
    // Its ends are where its edges are, if they're level.
    const ends = part.edges.filter((e) => e && isBoundary(part, e, face)).flatMap((e) => [e.start, e.end]).map((p) => dot(sub(p, on), axis));
    const level = (t: number) => ends.find((x) => Math.abs(x - t) < 1e-4) ?? t;
    lo = level(lo);
    hi = level(hi);
    const at = (t: number) => add(on, scale(axis, t));
    return [
      { kind: 'face', ref, how: 'axis-mid', frame: frameAt(at((lo + hi) / 2), axis), at: [], ...way },
      { kind: 'face', ref, how: 'axis-start', frame: frameAt(at(lo), axis), at: [], ...way },
      { kind: 'face', ref, how: 'axis-end', frame: frameAt(at(hi), axis), at: [], ...way },
    ];
  }
  // Anything else round: where its circular edges are centered, and otherwise its middle.
  const around = part.edges.filter((e) => e?.center && isBoundary(part, e, face));
  if (around.length) {
    const z = f.surface === 'cone' ? known ?? axisOf(normals) : roundNormal(part, around[0]);
    return uniqueSpots(around.map((e) => ({ kind: 'face' as const, ref, how: 'arc-center', frame: frameAt(e.center!, z), at: centerMarks(around, e.center!), ...(f.surface === 'cone' ? way : {}) })));
  }
  const mean: V3 = [0, 0, 0];
  for (const n of normals) for (let k = 0; k < 3; k++) mean[k] += n[k];
  return [{ kind: 'face', ref, how: 'centroid', at: [], frame: frameAt(centroid, Math.hypot(...mean) > 1e-6 ? normalize(mean) : f.normal) }];
}

const memo = new WeakMap<PartMesh, Map<string, Spot[]>>();
function remembered(part: PartMesh, key: string, make: () => Spot[]) {
  let m = memo.get(part);
  if (!m) memo.set(part, (m = new Map()));
  let found = m.get(key);
  if (!found) m.set(key, (found = make()));
  return found;
}

export function faceSpots(part: PartMesh, face: number): Spot[] {
  const f = part.faces[face];
  if (!f) return [];
  return remembered(part, `f${face}`, () => (f.surface === 'plane' ? flatFaceSpots(part, face) : roundFaceSpots(part, face)));
}

export function edgeSpots(part: PartMesh, edge: number): Spot[] {
  const e = part.edges[edge];
  if (!e) return [];
  return remembered(part, `e${edge}`, () => spotsAlong(part, e).map((s) => ({ ...s, select: e.select })));
}

function spotsAlong(part: PartMesh, e: EdgeData): Spot[] {
  const ref = e.name, all = part.edges.filter(Boolean);
  const middle = (z: V3, x?: V3): Spot => ({ kind: 'edge', ref, how: 'mid', frame: frameAt(e.midpoint, z, x), at: [markOf(part, e)] });
  // Which end it is goes by what else meets there.
  const end = (p: V3, z: V3, x?: V3): Spot => ({ kind: 'edge', ref, how: 'end', frame: frameAt(p, z, x), at: cornerMarks(part, all, p) });
  if (e.curve === 'line') {
    const along = e.direction ?? normalize(sub(e.end, e.start));
    const flat = planeOfEdge(part, e);
    const z = flat ?? sideways(along);
    return uniqueSpots([middle(z, along), end(e.start, z, along), end(e.end, z, along)]);
  }
  if (e.center) {
    const z = roundNormal(part, e);
    const spots: Spot[] = [{ kind: 'edge', ref, how: 'center', frame: frameAt(e.center, z), at: [] }];
    if (!isWholeCircle(all, e)) spots.push(middle(z), end(e.start, z), end(e.end, z));
    return uniqueSpots(spots);
  }
  const z = sideways(normalize(sub(e.end, e.start)));
  return uniqueSpots([middle(z), end(e.start, z), end(e.end, z)]);
}

/**
 * Midway between two parallel flat faces, as the kernel's `between` connector: the first's centroid moved halfway to the
 * second's plane, Z along the first's normal. For a width mate, across a slot and across a tab.
 */
export function betweenFrame(part: PartMesh, a: string, b: string): Frame | null {
  const ia = part.faces.findIndex((f) => f.key === a), ib = part.faces.findIndex((f) => f.key === b);
  if (ia < 0 || ib < 0 || ia === ib) return null;
  const fa = part.faces[ia], fb = part.faces[ib];
  if (fa.surface !== 'plane' || fb.surface !== 'plane' || Math.abs(dot(fa.normal, fb.normal)) < 1 - 1e-6) return null;
  const ca = flatCentroid(part, ia), cb = fb.center;
  const gap = dot(sub(cb, ca), fa.normal);
  return frameAt(add(ca, scale(fa.normal, gap / 2)), fa.normal);
}

/** The face a connector is on, if it's flat, cylindrical or spherical, as a tangent mate takes it. */
export function shapeOf(part: PartMesh, c: ConnectorRef): { surface: 'plane' | 'cylinder' | 'sphere'; radius: number } | null {
  if (c.kind !== 'face') return null;
  const f = part.faces.find((x) => x.key === c.ref);
  if (!f || !['plane', 'cylinder', 'sphere'].includes(f.surface)) return null;
  if (f.surface !== 'plane' && !f.radius) return null;
  return { surface: f.surface as 'plane' | 'cylinder' | 'sphere', radius: f.radius ?? 0 };
}

/** A connector as an assembly keeps it. */
export const connectorAt = (s: Spot): ConnectorRef => ({ kind: s.kind, ref: s.ref, how: s.how, frame: s.frame, ...kept(s) });
const kept = (s: Spot) => ({ ...(s.select === undefined ? {} : { select: s.select }), at: s.at ?? [], ...(s.way === undefined ? {} : { way: s.way }) });
/** The same for a place someone pointed at. In the middle of a face with a hole there, that's the hole. */
export const pointedAt = (s: Spot): ConnectorRef => connectorAt(s.center ?? s);
/** A face's spots that are had one way, a hole's center in the middle of it too. */
export const spotsHad = (part: PartMesh, face: number, how: string): Spot[] => faceSpots(part, face).flatMap((s) => (s.center ? [s, s.center] : [s])).filter((s) => s.how === how);

/** The two faces a `between` connector's ref names. A key can have a | of its own, in brackets. */
export function acrossOf(ref: string): [string, string] {
  let depth = 0;
  for (let i = 0; i < ref.length; i++) {
    if ('[{'.includes(ref[i])) depth++;
    if (']}'.includes(ref[i])) depth--;
    if (ref[i] === '|' && !depth) return [ref.slice(0, i), ref.slice(i + 1)];
  }
  return [ref, ''];
}

/** A key's parts: `f2:end@f5.1{f6:side.1}` is f2:end, @f5.1 and {f6:side.1}. */
function partsOfKey(key: string): string[] {
  const out = [''];
  let depth = 0;
  for (const c of key) {
    if (!depth && '@[{~#'.includes(c)) out.push('');
    if ('[{'.includes(c)) depth++;
    if (']}'.includes(c)) depth--;
    out[out.length - 1] += c;
  }
  return out;
}

/**
 * Whether two keys may be one face, before and after its part changed: a face gets more to its key when it's copied or
 * split, and less when that's undone. Another copy, or another piece, has something else there.
 */
function mayBe(a: string, b: string) {
  const x = partsOfKey(a), y = partsOfKey(b);
  // What a pattern was of is copy 0. So where only one of them says a copy, any other than that is another face.
  const adds = (more: string[], than: string[]) => more.every((p) => than.includes(p) || !/^@.*\.0*[1-9]\d*$/.test(p));
  return x[0] === y[0] && ((x.every((p) => y.includes(p)) && adds(y, x)) || (y.every((p) => x.includes(p)) && adds(x, y)));
}

/** Whether two lists of keys may be the same faces, whichever is first. */
const mayBeFaces = (a: string[], b: string[]) => a.length === b.length && (a.every((k, n) => mayBe(k, b[n])) || a.every((k, n) => mayBe(k, b[b.length - 1 - n])));

/** Whether two marks are one edge: surely, or as far as can be told when the names have got more or less to them. */
function sameMark(a: Mark, b: Mark, surely: boolean): boolean {
  if (a.piece && b.piece && a.piece[1] === b.piece[1] && a.piece[0] !== b.piece[0]) return false;
  if (written(a.on) === written(b.on)) return !surely || JSON.stringify(a.piece) === JSON.stringify(b.piece);
  if (surely) return false;
  const x = betweenOf(a.on), y = betweenOf(b.on), rest = (on: unknown) => JSON.stringify({ ...(on as object), between: undefined });
  return !!x && !!y && mayBeFaces(x, y) && (rest(a.on) === rest(b.on) || [rest(a.on), rest(b.on)].includes('{}'));
}
/** Whether each of these marks is one of those. */
const allIn = (some: Mark[], of: Mark[], surely: boolean) => some.length > 0 && some.every((a) => of.some((b) => sameMark(a, b, surely)));
const sameEnds = (a: Mark[], b: Mark[]) => a.every((x) => b.some((y) => sameMark(x, y, false) && x.end === y.end));

/** Which of these spots a connector was on, by the edges that make it. Null if none is it, or several could be. */
function byMarks(spots: Spot[], at: Mark[]): Spot | null {
  const both = (s: Spot, surely: boolean) => allIn(at, s.at ?? [], surely) && allIn(s.at ?? [], at, surely);
  const ways: ((s: Spot) => boolean)[] = [(s) => both(s, true), (s) => both(s, false), (s) => allIn(at, s.at ?? [], false) || allIn(s.at ?? [], at, false)];
  for (const fits of ways) {
    const found = spots.filter(fits), ends = found.length > 1 ? found.filter((s) => sameEnds(at, s.at ?? [])) : found;
    if (found.length) return ends.length === 1 ? ends[0] : null;
  }
  return null;
}

/** Those at different places. Both halves of a round face have the same. */
const apart = (spots: Spot[]) => spots.filter((s, i) => spots.findIndex((x) => near(x.frame.o, s.frame.o, 1e-5)) === i);
const stays = (s: Spot, c: ConnectorRef) => near(s.frame.o, c.frame.o, 1e-4) && dot(s.frame.z, c.frame.z) > 1 - 1e-6;

/** Z the way it went along a round face's own axis, whichever way that happens to look now. */
function turnedBack(s: Spot, all: Spot[], c: ConnectorRef): Spot | null {
  if (c.way === undefined || s.way === undefined || c.way === s.way) return s;
  const how = { 'axis-start': 'axis-end', 'axis-end': 'axis-start' }[s.how], other = how ? all.find((x) => x.how === how && x.ref === s.ref && x.way === s.way) : s;
  return other ? { ...other, how: c.how, way: c.way, frame: { ...other.frame, z: scale(other.frame.z, -1) } } : null;
}
/** A connector's X is made from the part's X or Y. It stays the one it was when Z turns, or what's mated there would jump round. */
function sameSide(s: Spot, c: ConnectorRef): Frame {
  const { o, x, z } = s.frame, near = (v: V3 | null, w: V3) => !!v && Math.hypot(...sub(v, w)) < 1e-6;
  if (!near(sideways(z), x)) return s.frame;
  const was = ([[1, 0, 0], [0, 1, 0]] as V3[]).find((pick) => near(sidewaysFrom(pick, c.frame.z), c.frame.x)), side = was && sidewaysFrom(was, z);
  return side ? { o, x: side, z } : s.frame;
}

/**
 * Finds a connector again after its part has changed: the same point of the same face or edge. Holes, patterns and mirrors
 * make many that share a name, so it goes by the face's key or the edge's own selection, which tell them apart, and where
 * a face has several points of a kind, such as the centers of its holes, by the edges that make the point. Where those
 * have changed, it's the one that can only be it, or that is right where it was. Never one somewhere else: null means it
 * has gone, or that it can't be told which it is now. `lostWords` says which.
 */
export function findSpot(part: PartMesh, c: ConnectorRef): Frame | null {
  return refind(part, c)?.frame ?? null;
}

/** The same with what it's on as it's called now, to keep in place of the connector. */
export function refind(part: PartMesh, c: ConnectorRef): ConnectorRef | null {
  if (c.lost) return null;
  if (c.kind === 'between') {
    const [a, b] = acrossOf(c.ref), frame = betweenFrame(part, a, b);
    return frame && { ...c, frame };
  }
  const s = spotAgain(part, c);
  if (!s) return null;
  const { select: _, at: __, way: ___, ...rest } = c;
  return { ...rest, ref: s.ref, frame: sameSide(s, c), ...kept(s), ...(s.select === undefined && c.select !== undefined ? { select: c.select } : {}) };
}

/** Why a connector can't be found again, for the end of a mate it's on, as in "its second connector". */
export function lostWords(part: PartMesh, c: ConnectorRef, whose: string): string {
  if (c.lost) return `Its part was replaced, and where ${whose} goes on the new one can’t be told for certain.`;
  const faces = c.kind === 'between' ? acrossOf(c.ref) : c.kind === 'face' ? [c.ref] : [];
  const there = c.kind === 'edge' ? part.edges.some((e) => e?.name === c.ref) : faces.every((k) => part.faces.some((f) => f && mayBe(f.key, k)));
  const point = { 'arc-center': 'hole or arc', vertex: 'corner', 'edge-mid': 'edge', end: 'end', mid: 'piece' }[c.how];
  if (!there || !point) return `The ${c.kind === 'between' ? 'face' : c.kind} ${whose} was on is gone from its part.`;
  return `Which ${point} ${whose} was on can’t be told any more since its part changed, so it wasn’t put on another.`;
}

/** The faces a connector is on: its own, or those its edge is between. */
export function facesAt(part: PartMesh, c: ConnectorRef): FaceData[] {
  const now = refind(part, c);
  if (!now || now.kind === 'between') return [];
  if (now.kind === 'face') return part.faces.filter((f) => f?.key === now.ref);
  return part.edges.filter((e) => e && written(e.select) === written(now.select)).flatMap((e) => adjacentFaces(part, e));
}

function spotAgain(part: PartMesh, c: ConnectorRef): Spot | null {
  const spotsOf = (i: number) => (c.kind === 'face' ? spotsHad(part, i, c.how) : edgeSpots(part, i).filter((s) => s.how === c.how));
  const things: ({ name: string } | undefined)[] = c.kind === 'face' ? part.faces : part.edges;
  const name = c.kind === 'face' ? nameOf(c.ref) : c.ref;
  const named = things.flatMap((x, i) => (x?.name === name ? [i] : []));
  const now = (i: number) => (c.kind === 'face' ? part.faces[i].key : written(part.edges[i].select));
  /** Which of the points on these it is. One that was told apart is only itself, and one that needn't be is the one there is. */
  const among = (which: number[]) => {
    const all = apart(which.flatMap(spotsOf)), told = c.at?.length ? byMarks(all, c.at) : null;
    const one = told ?? (c.at?.length ? null : all.length === 1 ? all[0] : null);
    return one && turnedBack(one, which.flatMap((i) => (c.kind === 'face' ? faceSpots(part, i) : [])), c);
  };
  const here = () => apart(named.flatMap(spotsOf)).find((s) => stays(s, c)) ?? null;
  // One kept before edges had their selection with them was found by its name and its place alone.
  if (c.kind === 'edge' && c.select === undefined) return here() ?? among(named);
  const was = c.kind === 'face' ? c.ref : written(c.select);
  const exact = named.filter((i) => now(i) === was);
  if (exact.length) return among(exact) ?? here();
  const faces = c.kind === 'face' ? [c.ref] : [...new Set(betweenOf(c.select))];
  // A sheet's open edge has only its place to go by.
  if (!faces.length) return here() ?? among(named);
  const fits = named.filter((i) => mayBeFaces(c.kind === 'face' ? [part.faces[i].key] : [...new Set(adjacentFaces(part, part.edges[i]).map((f) => f.key))], faces));
  return (new Set(fits.map(now)).size === 1 ? among(fits) : null) ?? here();
}
