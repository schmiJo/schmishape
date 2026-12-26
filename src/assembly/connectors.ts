import { add, cross, dot, normalize, scale, sub, type V3 } from '../viewport/math';
import type { ConnectorRef } from './model';
import type { EdgeData, FaceData, PartMesh } from './parts';
import { symEig, type Frame } from './solver';

/**
 * Implicit mate connectors, as in Onshape: where one can go on a face or edge, with the direction it takes there.
 * A flat face has them at its centroid, vertices, edge midpoints and arc centers, with Z along its normal. A round face
 * has them along its axis, at the middle and ends. A straight edge has them at its middle and ends, and a round edge at
 * its center.
 */
export interface Spot { kind: 'face' | 'edge'; ref: string; how: string; frame: Frame; /** For one on an edge, the kernel's own selection of it. */ select?: unknown; /** The radii of the circles it's the center of. */ circles?: number[] }

/** A consistent X for a Z, so a connector's sideways direction doesn't depend on anything but the part. */
function sideways(z: V3): V3 {
  const pick: V3 = Math.abs(z[0]) > 0.9 ? [0, 1, 0] : [1, 0, 0];
  return normalize(sub(pick, scale(z, dot(pick, z))));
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
  const spots: Spot[] = [{ kind: 'face', ref, how: 'centroid', frame: frameAt(flatCentroid(part, face), z) }];
  const around = part.edges.filter((e) => e && isBoundary(part, e, face));
  for (const e of around) {
    if (e.curve === 'line') {
      spots.push({ kind: 'face', ref, how: 'edge-mid', frame: frameAt(e.midpoint, z) });
      spots.push({ kind: 'face', ref, how: 'vertex', frame: frameAt(e.start, z) });
      spots.push({ kind: 'face', ref, how: 'vertex', frame: frameAt(e.end, z) });
    } else if (e.center) {
      spots.push({ kind: 'face', ref, how: 'arc-center', frame: frameAt(e.center, z) });
      if (!isWholeCircle(around, e)) {
        spots.push({ kind: 'face', ref, how: 'vertex', frame: frameAt(e.start, z) });
        spots.push({ kind: 'face', ref, how: 'vertex', frame: frameAt(e.end, z) });
        spots.push({ kind: 'face', ref, how: 'edge-mid', frame: frameAt(e.midpoint, z) });
      }
    } else {
      spots.push({ kind: 'face', ref, how: 'edge-mid', frame: frameAt(e.midpoint, z) });
    }
  }
  const made = uniqueSpots(spots);
  for (const s of made) {
    const circles = [...new Set(around.filter((e) => e.center && e.radius && near(e.center, s.frame.o, 1e-5)).map((e) => e.radius!))];
    if (circles.length) s.circles = circles.sort((a, b) => b - a);
  }
  return made;
}

function roundFaceSpots(part: PartMesh, face: number): Spot[] {
  const f = part.faces[face];
  const { points, normals, centroid } = facePoints(part, face);
  if (!points.length) return [];
  const radius = (f as { radius?: number }).radius;
  // The kernel's own numbers wherever it gives them: the mesh's are only good to seven digits.
  const known = f.axis && oneWay(normalize(f.axis.direction));
  const ref = f.key;
  if (f.surface === 'sphere' && radius) {
    // Normals point straight out from the center, or in if it's a hollow.
    const out = add(points[0], scale(normals[0], -radius)), inward = add(points[0], scale(normals[0], radius));
    const other = points[points.length - 1], otherN = normals[normals.length - 1];
    const first = Math.hypot(...sub(out, add(other, scale(otherN, -radius))));
    const second = Math.hypot(...sub(inward, add(other, scale(otherN, radius))));
    const center = add(f.center, scale(f.normal, first <= second ? -radius : radius));
    return [{ kind: 'face', ref, how: 'center', frame: frameAt(near(center, first <= second ? out : inward, 1e-3) ? center : first <= second ? out : inward, [0, 0, 1]) }];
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
      { kind: 'face', ref, how: 'axis-mid', frame: frameAt(at((lo + hi) / 2), axis) },
      { kind: 'face', ref, how: 'axis-start', frame: frameAt(at(lo), axis) },
      { kind: 'face', ref, how: 'axis-end', frame: frameAt(at(hi), axis) },
    ];
  }
  // Anything else round: where its circular edges are centered, and otherwise its middle.
  const around = part.edges.filter((e) => e?.center && isBoundary(part, e, face));
  if (around.length) {
    const z = f.surface === 'cone' ? known ?? axisOf(normals) : roundNormal(part, around[0]);
    return uniqueSpots(around.map((e) => ({ kind: 'face' as const, ref, how: 'arc-center', frame: frameAt(e.center!, z) })));
  }
  const mean: V3 = [0, 0, 0];
  for (const n of normals) for (let k = 0; k < 3; k++) mean[k] += n[k];
  return [{ kind: 'face', ref, how: 'centroid', frame: frameAt(centroid, Math.hypot(...mean) > 1e-6 ? normalize(mean) : f.normal) }];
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
  const ref = e.name;
  if (e.curve === 'line') {
    const along = e.direction ?? normalize(sub(e.end, e.start));
    const flat = planeOfEdge(part, e);
    const z = flat ?? sideways(along);
    return uniqueSpots([
      { kind: 'edge', ref, how: 'mid', frame: frameAt(e.midpoint, z, along) },
      { kind: 'edge', ref, how: 'end', frame: frameAt(e.start, z, along) },
      { kind: 'edge', ref, how: 'end', frame: frameAt(e.end, z, along) },
    ]);
  }
  if (e.center) {
    const z = roundNormal(part, e);
    const spots: Spot[] = [{ kind: 'edge', ref, how: 'center', frame: frameAt(e.center, z) }];
    if (!isWholeCircle(part.edges.filter(Boolean), e)) {
      spots.push({ kind: 'edge', ref, how: 'mid', frame: frameAt(e.midpoint, z) });
      spots.push({ kind: 'edge', ref, how: 'end', frame: frameAt(e.start, z) });
      spots.push({ kind: 'edge', ref, how: 'end', frame: frameAt(e.end, z) });
    }
    return uniqueSpots(spots);
  }
  return uniqueSpots([
    { kind: 'edge', ref, how: 'mid', frame: frameAt(e.midpoint, sideways(normalize(sub(e.end, e.start)))) },
    { kind: 'edge', ref, how: 'end', frame: frameAt(e.start, sideways(normalize(sub(e.end, e.start)))) },
    { kind: 'edge', ref, how: 'end', frame: frameAt(e.end, sideways(normalize(sub(e.end, e.start)))) },
  ]);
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
export const connectorAt = (s: Spot): ConnectorRef => ({ kind: s.kind, ref: s.ref, how: s.how, frame: s.frame, ...(s.select === undefined ? {} : { select: s.select }) });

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
  return x[0] === y[0] && (x.every((p) => y.includes(p)) || y.every((p) => x.includes(p)));
}

const betweenOf = (select: unknown) => (select as { between?: string[] } | null | undefined)?.between;
/** A selection as text, the same whichever of an edge's faces is named first. */
const written = (select: unknown) => { const b = betweenOf(select); return JSON.stringify(b ? { ...(select as object), between: [...b].sort() } : select); };

/**
 * Finds a connector again after its part has changed: the same inference point on the same face or edge. Holes, patterns
 * and mirrors make many that share a name, so it goes by the face's key or the edge's own selection, which tell them
 * apart. Where those have changed, it's the one that can only be it, or that is right where it was. Never one somewhere
 * else: null means the face or edge has gone.
 */
export function findSpot(part: PartMesh, c: ConnectorRef): Frame | null {
  if (c.kind === 'between') {
    const [a, b] = acrossOf(c.ref);
    return betweenFrame(part, a, b);
  }
  return spotAgain(part, c)?.frame ?? null;
}

/** The same with what it's on as it's called now, to keep in place of the connector. */
export function refind(part: PartMesh, c: ConnectorRef): ConnectorRef | null {
  if (c.kind === 'between') {
    const frame = findSpot(part, c);
    return frame && { ...c, frame };
  }
  const s = spotAgain(part, c);
  return s && { ...c, ref: s.ref, frame: s.frame, ...(s.select === undefined ? {} : { select: s.select }) };
}

/** The faces a connector is on: its own, or those its edge is between. */
export function facesAt(part: PartMesh, c: ConnectorRef): FaceData[] {
  const now = refind(part, c);
  if (!now || now.kind === 'between') return [];
  if (now.kind === 'face') return part.faces.filter((f) => f?.key === now.ref);
  return part.edges.filter((e) => e && written(e.select) === written(now.select)).flatMap((e) => adjacentFaces(part, e));
}

function spotAgain(part: PartMesh, c: ConnectorRef): Spot | null {
  const off = (s: Spot) => Math.hypot(...sub(s.frame.o, c.frame.o));
  const spotsOf = (i: number) => {
    const spots = c.kind === 'face' ? faceSpots(part, i) : edgeSpots(part, i), same = spots.filter((s) => s.how === c.how);
    return same.length ? same : spots;
  };
  const nearest = (which: number[]) => which.flatMap(spotsOf).reduce<Spot | null>((a, b) => (a && off(a) <= off(b) ? a : b), null);
  const things: ({ name: string } | undefined)[] = c.kind === 'face' ? part.faces : part.edges;
  const name = c.kind === 'face' ? nameOf(c.ref) : c.ref;
  const named = things.flatMap((x, i) => (x?.name === name ? [i] : []));
  const now = (i: number) => (c.kind === 'face' ? part.faces[i].key : written(part.edges[i].select));
  // One kept before edges had their selection with them was found by its name and its place alone.
  if (c.kind === 'edge' && c.select === undefined) return nearest(named);
  const was = c.kind === 'face' ? c.ref : written(c.select);
  const exact = named.filter((i) => now(i) === was);
  if (exact.length) return nearest(exact);
  const faces = c.kind === 'face' ? [c.ref] : [...new Set(betweenOf(c.select))];
  // A sheet's open edge has only its place to go by.
  if (!faces.length) return nearest(named);
  const fits = named.filter((i) => {
    const own = c.kind === 'face' ? [part.faces[i].key] : [...new Set(adjacentFaces(part, part.edges[i]).map((f) => f.key))];
    return own.length === faces.length && (own.every((k, n) => mayBe(k, faces[n])) || own.every((k, n) => mayBe(k, faces[own.length - 1 - n])));
  });
  if (new Set(fits.map(now)).size === 1) return nearest(fits);
  const here = nearest(named);
  return here && here.how === c.how && off(here) < 1e-4 && dot(here.frame.z, c.frame.z) > 1 - 1e-6 ? here : null;
}
