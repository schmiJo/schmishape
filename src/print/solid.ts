/**
 * A part's mesh made ready for the print check: its triangles facing out, fine enough on round faces, and in a tree of
 * boxes for rays. Pure, so a test can use it without the app.
 *
 * The display mesh stands off a round face by up to a few hundredths of a millimetre, as much as a tenth of a thin wall.
 * Its corners are on the surface though, with the surface's own normals, so an edge's middle can be put where a curve
 * through both ends would have it, which comes a hundred times closer. Both triangles at an edge get the same middle, so
 * the mesh stays closed.
 */
import type { V3 } from '../viewport/math';

/** One part's triangles, as MeshData and PartMesh have them. `faceIds` number its faces, by corner. */
export interface PartShape { positions: ArrayLike<number>; normals: ArrayLike<number>; faceIds: ArrayLike<number>; indices: ArrayLike<number> }

/** Where two triangles meet at an angle: its ends, the two triangles, and the surface's normal on each side. */
export interface Crease { a: V3; b: V3; tris: [number, number]; n: [V3, V3]; /** Along each side's face, away from the edge. */ into: [V3, V3]; /** The angle inside the material, in degrees: under 180 an outside edge, over it an inside one. */ inside: number }

export interface Solid {
  count: number;
  /** Nine numbers to a triangle, its corners, wound to face out. */
  at: Float64Array;
  /** The surface's normal at each corner, nine to a triangle. */
  normals: Float64Array;
  /** The triangle's own normal. */
  out: Float64Array;
  face: Uint32Array;
  /** The corners by number, the same number for the same place, three to a triangle. */
  corners: Uint32Array;
  places: Float64Array;
  /** How far the surface can be from its triangle, in mm. */
  off: Float64Array;
  /** What single precision leaves open, in mm. */
  rounding: number;
  min: V3;
  max: V3;
  size: number;
  creases: Crease[];
  box: Float64Array;
  first: Int32Array;
  leaf: Int32Array;
  order: Int32Array;
}

/** An arc this far off its chord, in mm, is halved, or this much of the part's size if that's more, */
const CLOSE = 0.004, CLOSE_OF = 6e-5;
/** as long as there are no more triangles than this. */
const MOST = 250_000;
/** Faces that turn by more than this over an edge meet at a crease. */
const CREASE = Math.cos((15 * Math.PI) / 180);

const key = (a: number, b: number) => (a < b ? a * 67108864 + b : b * 67108864 + a);

/** `faces` leaves out the rest, as for one part of a whole Part Studio's mesh. */
export function solidOf(m: PartShape, faces?: ReadonlySet<number>, close = 0): Solid {
  // Corners in the same place are the same corner, whichever face's they are.
  const places: number[] = [], known = new Map<string, number>();
  const cornerOf = new Int32Array(m.positions.length / 3).fill(-1);
  const corner = (v: number) => {
    if (cornerOf[v] >= 0) return cornerOf[v];
    const x = m.positions[v * 3], y = m.positions[v * 3 + 1], z = m.positions[v * 3 + 2], k = `${x} ${y} ${z}`;
    let c = known.get(k);
    if (c === undefined) { known.set(k, (c = places.length / 3)); places.push(x, y, z); }
    return (cornerOf[v] = c);
  };
  const normals: number[] = Array.from(m.normals);
  let tri: number[] = [], nor: number[] = [], face: number[] = [];
  // Which way a face's triangles wind, by all of it: a sliver's own normals can say the wrong thing. Normals point out.
  const winds = new Map<number, number>();
  for (let t = 0; t + 2 < m.indices.length; t += 3) {
    const v = [m.indices[t], m.indices[t + 1], m.indices[t + 2]], f = m.faceIds[v[0]];
    if (faces && !faces.has(f)) continue;
    const [a, b, c] = v.map(corner);
    if (a === b || b === c || a === c) continue;
    const g = across(places, a, b, c);
    let d = 0;
    for (let k = 0; k < 3; k++) d += g[k] * (normals[v[0] * 3 + k] + normals[v[1] * 3 + k] + normals[v[2] * 3 + k]);
    winds.set(f, (winds.get(f) ?? 0) + d);
    tri.push(a, b, c);
    nor.push(v[0], v[1], v[2]);
    face.push(f);
  }
  for (let t = 0; t < face.length; t++) if (winds.get(face[t])! < 0) for (const l of [tri, nor]) [l[t * 3 + 1], l[t * 3 + 2]] = [l[t * 3 + 2], l[t * 3 + 1]];

  if (!close) {
    const size = [0, 1, 2].map((k) => { let lo = Infinity, hi = -Infinity; for (let i = k; i < places.length; i += 3) { lo = Math.min(lo, places[i]); hi = Math.max(hi, places[i]); } return hi - lo; });
    close = Math.max(CLOSE, Math.hypot(...size) * CLOSE_OF);
  }

  const walls = boundsOf(places, normals, tri, nor, face);
  // Edges that stand off are halved until none does.
  let stands = new Map<number, number>();
  for (let round = 0; ; round++) {
    const sides = new Map<number, number[]>();
    for (let i = 0; i < tri.length; i++) {
      const j = i % 3 === 2 ? i - 2 : i + 1, k = key(tri[i], tri[j]), s = sides.get(k);
      // The normals at the lower numbered end first.
      const pair = tri[i] < tri[j] ? [nor[i], nor[j]] : [nor[j], nor[i]];
      if (s) s.push(...pair);
      else sides.set(k, pair);
    }
    stands = new Map();
    const middle = new Map<number, number>();
    let more = 0;
    const room = round < 7 && face.length < MOST;
    for (const [k, s] of sides) {
      const a = Math.floor(k / 67108864), b = k % 67108864;
      const mid = midOf(places, normals, a, b, s);
      if (!mid) continue;
      if (mid.off > close && room && face.length + more < MOST) {
        middle.set(k, places.length / 3);
        places.push(...kept(mid.at, walls));
        more += 2;
      } else stands.set(k, mid.off);
    }
    if (!middle.size) break;
    const t2: number[] = [], n2: number[] = [], f2: number[] = [];
    for (let t = 0; t < face.length; t++) {
      const c = [tri[t * 3], tri[t * 3 + 1], tri[t * 3 + 2]], n = [nor[t * 3], nor[t * 3 + 1], nor[t * 3 + 2]];
      const mid = [0, 1, 2].map((k) => middle.get(key(c[k], c[(k + 1) % 3])) ?? -1);
      const nm = mid.map((x, k) => (x < 0 ? -1 : midNormal(places, normals, c[k], c[(k + 1) % 3], n[k], n[(k + 1) % 3])));
      const add = (...x: [number, number][]) => { for (const [p, q] of x) { t2.push(p); n2.push(q); } f2.push(face[t]); };
      const C = (k: number): [number, number] => [c[k % 3], n[k % 3]], M = (k: number): [number, number] => [mid[k % 3], nm[k % 3]];
      const cut = [0, 1, 2].filter((k) => mid[k] >= 0);
      if (!cut.length) add(C(0), C(1), C(2));
      else if (cut.length === 1) { const k = cut[0]; add(C(k), M(k), C(k + 2)); add(M(k), C(k + 1), C(k + 2)); }
      else if (cut.length === 3) { for (let k = 0; k < 3; k++) add(C(k), M(k), M(k + 2)); add(M(0), M(1), M(2)); }
      else {
        // The two halved edges meet at a corner, which is cut off, and the four-sided rest by its shorter diagonal.
        const k = mid[(cut[0] + 1) % 3] >= 0 ? cut[0] : cut[1];
        add(M(k), C(k + 1), M(k + 1));
        if (apart(places, mid[k], c[(k + 2) % 3]) < apart(places, c[k], mid[(k + 1) % 3])) { add(M(k), M(k + 1), C(k + 2)); add(M(k), C(k + 2), C(k)); }
        else { add(C(k), M(k), M(k + 1)); add(C(k), M(k + 1), C(k + 2)); }
      }
    }
    tri = t2; nor = n2; face = f2;
  }

  const count = face.length, min: V3 = [Infinity, Infinity, Infinity], max: V3 = [-Infinity, -Infinity, -Infinity];
  const at = new Float64Array(count * 9), at2 = new Float64Array(count * 9), out = new Float64Array(count * 3), off = new Float64Array(count);
  for (let t = 0; t < count; t++) {
    let most = 0, fewest = Infinity;
    for (let c = 0; c < 3; c++) {
      const s = stands.get(key(tri[t * 3 + c], tri[t * 3 + ((c + 1) % 3)])) ?? 0;
      most = Math.max(most, s);
      fewest = Math.min(fewest, s);
      for (let k = 0; k < 3; k++) {
        const x = places[tri[t * 3 + c] * 3 + k];
        at[t * 9 + c * 3 + k] = x;
        at2[t * 9 + c * 3 + k] = normals[nor[t * 3 + c] * 3 + k];
        if (x < min[k]) min[k] = x;
        if (x > max[k]) max[k] = x;
      }
    }
    // With an edge that doesn't stand off it's round one way only.
    off[t] = fewest > most * 0.05 ? most * 1.5 : most;
    const g = across(places, tri[t * 3], tri[t * 3 + 1], tri[t * 3 + 2]), l = Math.hypot(...g);
    for (let k = 0; k < 3; k++) out[t * 3 + k] = l > 0 ? g[k] / l : at2[t * 9 + k];
  }
  const s: Solid = {
    count, at, normals: at2, out, face: Uint32Array.from(face), corners: Uint32Array.from(tri), places: Float64Array.from(places), off,
    rounding: Math.max(...min.map(Math.abs), ...max.map(Math.abs), 1e-3) * 2.4e-7, min, max, size: Math.hypot(max[0] - min[0], max[1] - min[1], max[2] - min[2]),
    creases: [], ...treeOver(at, count),
  };
  s.creases = creasesOf(s);
  return s;
}

/** A flat face with the whole part on one side: which way it faces, and how far out it is. */
type Bound = [number, number, number, number];
/** The flat faces that the part ends at, leaving out slivers. */
function boundsOf(p: number[], n: number[], tri: number[], nor: number[], face: number[]): Bound[] {
  const flat = new Map<number, { n: Bound; area: number } | null>();
  let all = 0;
  for (let t = 0; t < face.length; t++) {
    const g = across(p, tri[t * 3], tri[t * 3 + 1], tri[t * 3 + 2]), area = Math.hypot(...g) / 2, had = flat.get(face[t]);
    all += area;
    if (had === null) continue;
    const i = nor[t * 3] * 3, a = tri[t * 3] * 3, f = had ?? { n: [n[i], n[i + 1], n[i + 2], n[i] * p[a] + n[i + 1] * p[a + 1] + n[i + 2] * p[a + 2]] as Bound, area: 0 };
    f.area += area;
    flat.set(face[t], [0, 1, 2].every((c) => { const j = nor[t * 3 + c] * 3; return n[j] * f.n[0] + n[j + 1] * f.n[1] + n[j + 2] * f.n[2] > 1 - 2e-7; }) ? f : null);
  }
  return [...flat.values()].filter((f) => f && f.area > all / 500).sort((a, b) => b!.area - a!.area).slice(0, 200).map((f) => f!.n)
    .filter(([x, y, z, d]) => { for (let i = 0; i < p.length; i += 3) if (x * p[i] + y * p[i + 1] + z * p[i + 2] > d + 1e-4) return false; return true; });
}
/**
 * A curve's middle, held within the flat faces the part ends at. Where a fillet runs out into one, a long edge beside it
 * bends as the fillet does and would come out past it by a few hundredths, and the part would stand on that.
 */
function kept(at: V3, bounds: Bound[]): V3 {
  for (const [x, y, z, d] of bounds) {
    const past = x * at[0] + y * at[1] + z * at[2] - d;
    if (past > 0) at = [at[0] - x * past, at[1] - y * past, at[2] - z * past];
  }
  return at;
}

function across(p: ArrayLike<number>, a: number, b: number, c: number): V3 {
  const ux = p[b * 3] - p[a * 3], uy = p[b * 3 + 1] - p[a * 3 + 1], uz = p[b * 3 + 2] - p[a * 3 + 2];
  const vx = p[c * 3] - p[a * 3], vy = p[c * 3 + 1] - p[a * 3 + 1], vz = p[c * 3 + 2] - p[a * 3 + 2];
  return [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
}
const apart = (p: ArrayLike<number>, a: number, b: number) => Math.hypot(p[a * 3] - p[b * 3], p[a * 3 + 1] - p[b * 3 + 1], p[a * 3 + 2] - p[b * 3 + 2]);

/**
 * The middle of the curve an edge stands for. `s` has the numbers of the normals at both ends, for each side of it. Where
 * the sides meet at an angle the curve runs along both faces, and otherwise as straight as the surface lets it.
 */
function midOf(p: number[], n: ArrayLike<number>, a: number, b: number, s: number[]): { at: V3; off: number } | null {
  const c = [p[b * 3] - p[a * 3], p[b * 3 + 1] - p[a * 3 + 1], p[b * 3 + 2] - p[a * 3 + 2]], l = Math.hypot(c[0], c[1], c[2]);
  if (!(l > 1e-5)) return null;
  const way = (end: number): V3 | null => {
    const i = s[end] * 3, j = (s.length > 2 ? s[2 + end] : s[end]) * 3;
    let t: V3 = [n[i + 1] * n[j + 2] - n[i + 2] * n[j + 1], n[i + 2] * n[j] - n[i] * n[j + 2], n[i] * n[j + 1] - n[i + 1] * n[j]];
    if (Math.hypot(...t) < 0.1) {
      const m = [n[i] + n[j], n[i + 1] + n[j + 1], n[i + 2] + n[j + 2]], mm = m[0] * m[0] + m[1] * m[1] + m[2] * m[2];
      // A hair's thickness of a sheet: the sides face opposite ways.
      if (mm < 0.1) return null;
      const d = (c[0] * m[0] + c[1] * m[1] + c[2] * m[2]) / mm;
      t = [c[0] - m[0] * d, c[1] - m[1] * d, c[2] - m[2] * d];
    }
    const d = t[0] * c[0] + t[1] * c[1] + t[2] * c[2], k = Math.sign(d) / Math.hypot(...t);
    // One that sets off far from where it's going isn't a curve to be trusted.
    return Math.abs(d) * Math.abs(k) >= 0.75 * l ? [t[0] * k, t[1] * k, t[2] * k] : null;
  };
  const u = way(0), v = way(1);
  if (!u || !v) return null;
  const turn = Math.acos(Math.min(1, u[0] * v[0] + u[1] * v[1] + u[2] * v[2]));
  const h = l / (3 * Math.cos(turn / 4) ** 2), d = [0, 1, 2].map((k) => (3 * h * (u[k] - v[k])) / 8);
  const off = Math.hypot(d[0], d[1], d[2]);
  // Single precision leaves flat faces' normals a hair apart.
  return off < 1e-6 * l ? null : { at: [0, 1, 2].map((k) => (p[a * 3 + k] + p[b * 3 + k]) / 2 + d[k]) as V3, off };
}

/** The normal halfway along an edge of one face, added to the list. */
function midNormal(p: number[], n: number[], a: number, b: number, i: number, j: number) {
  const e = [0, 1, 2].map((k) => p[b * 3 + k] - p[a * 3 + k]), s = [0, 1, 2].map((k) => n[i * 3 + k] + n[j * 3 + k]);
  const ee = e[0] * e[0] + e[1] * e[1] + e[2] * e[2], v = ee ? (2 * (e[0] * s[0] + e[1] * s[1] + e[2] * s[2])) / ee : 0;
  const h = s.map((x, k) => x - v * e[k]), l = Math.hypot(...h) || 1;
  const m = s.map((x, k) => x / 4 + h[k] / l / 2), k = Math.hypot(...m) || 1;
  n.push(m[0] / k, m[1] / k, m[2] / k);
  return n.length / 3 - 1;
}

function creasesOf(s: Solid): Crease[] {
  const sides = new Map<number, number>(), found: Crease[] = [];
  const n = (t: number, c: number): V3 => [s.normals[t * 9 + c * 3], s.normals[t * 9 + c * 3 + 1], s.normals[t * 9 + c * 3 + 2]];
  const p = (t: number, c: number): V3 => [s.at[t * 9 + c * 3], s.at[t * 9 + c * 3 + 1], s.at[t * 9 + c * 3 + 2]];
  for (let i = 0; i < s.count * 3; i++) {
    const t = Math.floor(i / 3), c = i % 3, d = (c + 1) % 3, k = key(s.corners[i], s.corners[t * 3 + d]), other = sides.get(k);
    if (other === undefined) { sides.set(k, i); continue; }
    const t0 = Math.floor(other / 3), c0 = other % 3, d0 = (c0 + 1) % 3;
    const mean = (x: V3, y: V3): V3 => { const m: V3 = [x[0] + y[0], x[1] + y[1], x[2] + y[2]], l = Math.hypot(...m) || 1; return [m[0] / l, m[1] / l, m[2] / l]; };
    const n0 = mean(n(t0, c0), n(t0, d0)), n1 = mean(n(t, c), n(t, d)), cos = dot3(n0, n1);
    if (cos > CREASE) continue;
    const a = p(t0, c0), b = p(t0, d0), e: V3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], l = Math.hypot(...e);
    if (!l) continue;
    // The triangle is to the left of its edge, seen from outside. The other has the edge the other way round.
    const into = (m: V3, k: number): V3 => [((m[1] * e[2] - m[2] * e[1]) * k) / l, ((m[2] * e[0] - m[0] * e[2]) * k) / l, ((m[0] * e[1] - m[1] * e[0]) * k) / l];
    const f0 = into(n0, 1), f1 = into(n1, -1), turn = (Math.acos(Math.max(-1, Math.min(1, cos))) * 180) / Math.PI;
    found.push({ a, b, tris: [t0, t], n: [n0, n1], into: [f0, f1], inside: dot3(f1, n0) < 0 ? 180 - turn : 180 + turn });
  }
  return found;
}
const dot3 = (a: ArrayLike<number>, b: ArrayLike<number>) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

const LEAF = 4;
function treeOver(at: Float64Array, n: number): Pick<Solid, 'box' | 'first' | 'leaf' | 'order'> {
  const order = Int32Array.from({ length: n }, (_, i) => i), room = Math.max(1, n * 2);
  const box = new Float64Array(room * 6), first = new Int32Array(room), leaf = new Int32Array(room);
  const mid = (t: number, k: number) => at[t * 9 + k] + at[t * 9 + 3 + k] + at[t * 9 + 6 + k];
  let nodes = 0;
  const make = (from: number, to: number) => {
    const b = nodes * 6;
    for (let k = 0; k < 3; k++) { box[b + k] = Infinity; box[b + 3 + k] = -Infinity; }
    for (let i = from; i < to; i++) for (let k = 0, o = order[i] * 9; k < 9; k++) {
      const x = at[o + k], a = k % 3;
      if (x < box[b + a]) box[b + a] = x;
      if (x > box[b + 3 + a]) box[b + 3 + a] = x;
    }
    first[nodes] = from;
    leaf[nodes] = to - from;
    return nodes++;
  };
  const split: number[] = [make(0, n), 0, n];
  while (split.length) {
    const to = split.pop()!, from = split.pop()!, node = split.pop()!;
    if (to - from <= LEAF) continue;
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (let i = from; i < to; i++) for (let k = 0; k < 3; k++) { const x = mid(order[i], k); if (x < lo[k]) lo[k] = x; if (x > hi[k]) hi[k] = x; }
    const wide = [hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]], k = wide.indexOf(Math.max(...wide)), cut = (lo[k] + hi[k]) / 2;
    let half = from;
    for (let i = from; i < to; i++) if (mid(order[i], k) < cut) { const x = order[i]; order[i] = order[half]; order[half++] = x; }
    // Lopsided halves would make a deep tree.
    if (half - from < (to - from) / 16 || to - half < (to - from) / 16) {
      half = (from + to) >> 1;
      order.subarray(from, to).sort((a, b) => mid(a, k) - mid(b, k));
    }
    const left = make(from, half);
    make(half, to);
    first[node] = left;
    leaf[node] = 0;
    split.push(left, from, half, left + 1, half, to);
  }
  return { box, first, leaf, order };
}

/** The triangle a ray meets, and how far along. */
export interface Hit { t: number; tri: number }
const stack = new Int32Array(256);
/** How far along a ray gets into a box, or Infinity if it doesn't. */
function enter(box: Float64Array, b: number, ox: number, oy: number, oz: number, ix: number, iy: number, iz: number, least: number, most: number): number {
  let lo = least, hi = most;
  // A direction along an axis divides by zero, and a start on the box's side then gives no number: that counts as in it.
  let u = (box[b] - ox) * ix, v = (box[b + 3] - ox) * ix;
  if (u > v) { const w = u; u = v; v = w; }
  if (u > lo) lo = u;
  if (v < hi) hi = v;
  u = (box[b + 1] - oy) * iy; v = (box[b + 4] - oy) * iy;
  if (u > v) { const w = u; u = v; v = w; }
  if (u > lo) lo = u;
  if (v < hi) hi = v;
  u = (box[b + 2] - oz) * iz; v = (box[b + 5] - oz) * iz;
  if (u > v) { const w = u; u = v; v = w; }
  if (u > lo) lo = u;
  if (v < hi) hi = v;
  return lo <= hi + 1e-9 * (1 + Math.abs(hi)) ? lo : Infinity;
}
/**
 * The first triangle a ray meets within `most`, or null. `way` 1 takes only those it leaves the part through, -1 only
 * those it goes in through, and 0 either. The direction has to be of length one.
 */
export function ray(s: Solid, o: V3, d: V3, most = Infinity, way: -1 | 0 | 1 = 0, least = 0): Hit | null {
  if (!s.count) return null;
  const { at, box, out } = s, [ox, oy, oz] = o, [dx, dy, dz] = d, ix = 1 / dx, iy = 1 / dy, iz = 1 / dz;
  let best = most, tri = -1, top = 0;
  if (enter(box, 0, ox, oy, oz, ix, iy, iz, least, best) === Infinity) return null;
  stack[top++] = 0;
  while (top) {
    const i = stack[--top], n = s.leaf[i];
    if (!n) {
      const l = s.first[i], a = enter(box, l * 6, ox, oy, oz, ix, iy, iz, least, best), b = enter(box, l * 6 + 6, ox, oy, oz, ix, iy, iz, least, best);
      if (a <= b) { if (b < Infinity) stack[top++] = l + 1; if (a < Infinity) stack[top++] = l; }
      else { if (a < Infinity) stack[top++] = l; stack[top++] = l + 1; }
      continue;
    }
    for (let x = s.first[i]; x < s.first[i] + n; x++) {
      const t = s.order[x], q = t * 9;
      const facing = dx * out[t * 3] + dy * out[t * 3 + 1] + dz * out[t * 3 + 2];
      if (way ? facing * way <= 1e-9 : facing === 0) continue;
      const ex = at[q + 3] - at[q], ey = at[q + 4] - at[q + 1], ez = at[q + 5] - at[q + 2], fx = at[q + 6] - at[q], fy = at[q + 7] - at[q + 1], fz = at[q + 8] - at[q + 2];
      const hx = dy * fz - dz * fy, hy = dz * fx - dx * fz, hz = dx * fy - dy * fx, det = ex * hx + ey * hy + ez * hz;
      if (det === 0) continue;
      const sx = ox - at[q], sy = oy - at[q + 1], sz = oz - at[q + 2], u = (sx * hx + sy * hy + sz * hz) / det;
      // A little past its edges, so that no ray slips through between two triangles.
      if (u < -1e-7 || u > 1 + 1e-7) continue;
      const cx = sy * ez - sz * ey, cy = sz * ex - sx * ez, cz = sx * ey - sy * ex, w = (dx * cx + dy * cy + dz * cz) / det;
      if (w < -1e-7 || u + w > 1 + 1e-7) continue;
      const far = (fx * cx + fy * cy + fz * cz) / det;
      if (far > least && far < best) { best = far; tri = t; }
    }
  }
  return tri < 0 ? null : { t: best, tri };
}

/** The surface's normal at a point of a triangle, from those at its corners. */
export function normalAt(s: Solid, t: number, p: V3): V3 {
  const a = s.at, n = s.normals, q = t * 9;
  const ex = a[q + 3] - a[q], ey = a[q + 4] - a[q + 1], ez = a[q + 5] - a[q + 2], fx = a[q + 6] - a[q], fy = a[q + 7] - a[q + 1], fz = a[q + 8] - a[q + 2];
  const px = p[0] - a[q], py = p[1] - a[q + 1], pz = p[2] - a[q + 2];
  const ee = ex * ex + ey * ey + ez * ez, ff = fx * fx + fy * fy + fz * fz, ef = ex * fx + ey * fy + ez * fz, pe = px * ex + py * ey + pz * ez, pf = px * fx + py * fy + pz * fz;
  const den = ee * ff - ef * ef;
  if (!(den > 0)) return [n[q], n[q + 1], n[q + 2]];
  const u = Math.max(0, Math.min(1, (pe * ff - pf * ef) / den)), v = Math.max(0, Math.min(1 - u, (pf * ee - pe * ef) / den)), w = 1 - u - v;
  const x = w * n[q] + u * n[q + 3] + v * n[q + 6], y = w * n[q + 1] + u * n[q + 4] + v * n[q + 7], z = w * n[q + 2] + u * n[q + 5] + v * n[q + 8], l = Math.hypot(x, y, z);
  return l > 0 ? [x / l, y / l, z / l] : [n[q], n[q + 1], n[q + 2]];
}

/** Cuts a triangle by its longest side until none is longer than `span`, and gives each piece's corners to `each`. */
export function pieces(c: ArrayLike<number>, span: number, each: (c: number[], area: number) => void) {
  const todo: number[][] = [Array.from(c)];
  while (todo.length) {
    const q = todo.pop()!;
    let long = 0, side = 0;
    for (let k = 0; k < 3; k++) {
      const i = k * 3, j = ((k + 1) % 3) * 3, l = (q[i] - q[j]) ** 2 + (q[i + 1] - q[j + 1]) ** 2 + (q[i + 2] - q[j + 2]) ** 2;
      if (l > long) { long = l; side = k; }
    }
    if (long <= span * span) {
      const ux = q[3] - q[0], uy = q[4] - q[1], uz = q[5] - q[2], vx = q[6] - q[0], vy = q[7] - q[1], vz = q[8] - q[2];
      each(q, Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2);
      continue;
    }
    const i = side * 3, j = ((side + 1) % 3) * 3, o = ((side + 2) % 3) * 3;
    const m = [(q[i] + q[j]) / 2, (q[i + 1] + q[j + 1]) / 2, (q[i + 2] + q[j + 2]) / 2], a = q.slice(i, i + 3), b = q.slice(j, j + 3), e = q.slice(o, o + 3);
    todo.push([...a, ...m, ...e], [...m, ...b, ...e]);
  }
}

/** The span that cuts a part's surface into about `most` pieces, or `fine` if that makes fewer. */
export function spanFor(s: Solid, fine: number, most: number): number {
  let span = fine;
  for (; ; span *= 1.3) {
    let n = 0;
    for (let t = 0; t < s.count; t++) {
      const q = t * 9, a = s.at;
      const long = Math.max(Math.hypot(a[q] - a[q + 3], a[q + 1] - a[q + 4], a[q + 2] - a[q + 5]), Math.hypot(a[q + 3] - a[q + 6], a[q + 4] - a[q + 7], a[q + 5] - a[q + 8]), Math.hypot(a[q + 6] - a[q], a[q + 7] - a[q + 1], a[q + 8] - a[q + 2]));
      n += Math.max(1, (long / span) * Math.max(1.5, (2.5 * areaOf(s, t)) / long / span));
    }
    if (n <= Math.max(most, s.count * 1.6)) return span;
  }
}
export function areaOf(s: Solid, t: number) {
  const a = s.at, q = t * 9, ux = a[q + 3] - a[q], uy = a[q + 4] - a[q + 1], uz = a[q + 5] - a[q + 2], vx = a[q + 6] - a[q], vy = a[q + 7] - a[q + 1], vz = a[q + 8] - a[q + 2];
  return Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2;
}
