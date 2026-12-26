/**
 * How far apart two parts are, from their display meshes. Pure, so a test can check it without the app.
 *
 * A mesh is off its surface by a little, which each triangle's own normals tell: an arc that turns by θ over a chord L
 * stands about Lθ/8 off it. So the gap comes as the least and the most it can be, with the surfaces that far off their meshes,
 * and half as much again for faces that curve both ways. A flat face is where its mesh is.
 */
import { cross, dot, quatRotate, sub, type Quat, type V3 } from '../viewport/math';
import type { PartMesh } from './parts';
import type { Pose } from './solver';

export interface Gap { least: number; most: number }
type MeshOf = Pick<PartMesh, 'positions' | 'normals' | 'indices'>;

/** Triangles in a tree of boxes. A node's children are at `first` and the one after, or its triangles at `first`, `count` of them. */
interface Tree {
  /** Nine numbers to a triangle, in the tree's order. */
  at: Float64Array;
  /** How far the surface can be from each triangle, for the least a gap can be and for the most. */
  under: Float64Array;
  over: Float64Array;
  box: Float64Array;
  first: Int32Array;
  count: Int32Array;
  nodeUnder: Float64Array;
  /** A point on each piece of its surface that hangs together. */
  pieces: V3[];
}

const LEAF = 4;

const trees = new WeakMap<object, Tree>();
export function treeOf(m: MeshOf): Tree {
  let t = trees.get(m);
  if (!t) trees.set(m, (t = build(m)));
  return t;
}

/** How far off a finer mesh may be, in mm, and how often its triangles are halved for that at most. */
const FINE = 1e-3, HALVED = 6, MOST = 300_000;
const fineTrees = new WeakMap<object, Tree>();
/**
 * The same of a finer mesh, for parts that are too close for the one that's drawn. Its corners are on the surface with the
 * surface's normals, so the middle of an arc between two of them is known: an arc stands Lθ/8 off its chord. On a curve that
 * isn't round the two ends stand unevenly off the chord, and by as much of that height the middle is taken to be unsure.
 */
export function fineTreeOf(m: MeshOf): Tree {
  let t = fineTrees.get(m);
  if (!t) {
    const { mesh, unsure } = finer(m);
    fineTrees.set(m, (t = build(mesh, unsure)));
  }
  return t;
}

interface Edge { a: V3; b: V3; /** Its ends' normals on each face it's in, from `a` to `b`. */ sides: [V3, V3][]; middle?: V3; unsure: number }
const unit = (v: V3): V3 => { const l = Math.hypot(...v) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };
const plus = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];

function finer(m: MeshOf): { mesh: MeshOf; unsure: Float64Array } {
  type Corner = { p: V3; n: V3; key: number };
  const keys = new Map<string, number>();
  const corner = (p: V3, n: V3): Corner => { const k = p.join(); if (!keys.has(k)) keys.set(k, keys.size); return { p, n, key: keys.get(k)! }; };
  const at = (list: Float32Array, v: number): V3 => [list[v * 3], list[v * 3 + 1], list[v * 3 + 2]];
  let all: { c: [Corner, Corner, Corner]; unsure: number }[] = [];
  for (let t = 0; t < m.indices.length; t += 3) all.push({ c: [0, 1, 2].map((k) => corner(at(m.positions, m.indices[t + k]), at(m.normals, m.indices[t + k]))) as [Corner, Corner, Corner], unsure: 0 });
  for (let n = 0; n < HALVED && all.length < MOST; n++) {
    // Both faces at an edge have to put its middle in the same place, or a gap would open between them.
    const edges = new Map<string, Edge>();
    const edgeOf = (a: Corner, b: Corner) => { const k = a.key < b.key ? `${a.key} ${b.key}` : `${b.key} ${a.key}`; let e = edges.get(k); if (!e) edges.set(k, (e = a.key < b.key ? { a: a.p, b: b.p, sides: [], unsure: 0 } : { a: b.p, b: a.p, sides: [], unsure: 0 })); return e; };
    for (const { c } of all) for (let k = 0; k < 3; k++) { const a = c[k], b = c[(k + 1) % 3]; edgeOf(a, b).sides.push(a.key < b.key ? [a.n, b.n] : [b.n, a.n]); }
    let some = false;
    for (const e of edges.values()) {
      const along = sub(e.b, e.a);
      const stands = e.sides.map(([a, b]) => { const turn = sub(b, a), s = Math.hypot(...turn) > 1e-4 ? dot(along, turn) / 8 : 0; return { s, n: unit(plus(a, b)), uneven: s ? Math.min(1, Math.abs(dot(along, plus(a, b)) / (8 * s))) : 0 }; });
      if (!stands.some((x) => Math.abs(x.s) > FINE)) continue;
      some = true;
      const [x, y] = [stands[0], stands.find((o) => dot(o.n, stands[0].n) < 0.98)];
      let move: V3;
      if (!y) move = x.n.map((v) => v * stands.reduce((t, o) => t + o.s, 0) / stands.length) as V3;
      else {
        // Where two faces meet, it's in both.
        const c = dot(x.n, y.n), d = Math.max(0.04, 1 - c * c), i = (x.s - c * y.s) / d, j = (y.s - c * x.s) / d;
        move = [0, 1, 2].map((k) => x.n[k] * i + y.n[k] * j) as V3;
      }
      e.middle = [0, 1, 2].map((k) => (e.a[k] + e.b[k]) / 2 + move[k]) as V3;
      e.unsure = Math.max(...stands.map((o) => Math.abs(o.s) * (0.01 + o.uneven)));
    }
    if (!some) break;
    const next: typeof all = [];
    for (const t of all) {
      const e = [0, 1, 2].map((k) => edgeOf(t.c[k], t.c[(k + 1) % 3]));
      const split = e.map((x, k) => (x.middle ? corner(x.middle, unit(plus(t.c[k].n, t.c[(k + 1) % 3].n))) : null));
      const unsure = t.unsure + Math.max(...e.map((x) => x.unsure)), put = (...c: [Corner, Corner, Corner]) => next.push({ c, unsure });
      const many = split.filter((x) => x).length;
      if (!many) { next.push(t); continue; }
      // Turned so that the edges that are halved come first, or with two of them the whole one last.
      const from = many === 3 ? 0 : many === 1 ? split.findIndex((x) => x) : (split.findIndex((x) => !x) + 1) % 3;
      const [a, b, c] = [0, 1, 2].map((k) => t.c[(from + k) % 3]), [ab, bc, ca] = [0, 1, 2].map((k) => split[(from + k) % 3]);
      if (many === 1) { put(a, ab!, c); put(ab!, b, c); }
      else if (many === 2) { put(ab!, b, bc!); put(a, ab!, bc!); put(a, bc!, c); }
      else { put(a, ab!, ca!); put(ab!, b, bc!); put(ca!, bc!, c); put(ab!, bc!, ca!); }
    }
    all = next;
  }
  const positions = new Float32Array(all.length * 9), normals = new Float32Array(all.length * 9);
  all.forEach((t, i) => t.c.forEach((c, k) => { positions.set(c.p, i * 9 + k * 3); normals.set(c.n, i * 9 + k * 3); }));
  return { mesh: { positions, normals, indices: Uint32Array.from({ length: all.length * 3 }, (_, i) => i) }, unsure: Float64Array.from(all, (t) => t.unsure) };
}

/** A line parts turn about: a point on it, and its direction. */
export interface Axis { o: V3; z: V3 }
/** How far a mesh reaches from an axis, and between where along it. */
export function reachOf(m: MeshOf, { o, z }: Axis): { r: number; from: number; to: number } {
  const off = treeOf(m).nodeUnder[0] ?? 0;
  let r = 0, from = Infinity, to = -Infinity;
  for (let v = 0; v < m.positions.length; v += 3) {
    const p: V3 = [m.positions[v] - o[0], m.positions[v + 1] - o[1], m.positions[v + 2] - o[2]], h = dot(p, z);
    r = Math.max(r, Math.sqrt(Math.max(0, dot(p, p) - h * h)));
    from = Math.min(from, h);
    to = Math.max(to, h);
  }
  return { r: r + off, from: from - off, to: to + off };
}
/** Whether a part is round about an axis wherever another that turns about it could get, so that its turning changes nothing there. */
export function roundWithin(m: MeshOf, { o, z }: Axis, reach: { r: number; from: number; to: number }): boolean {
  for (let t = 0; t < m.indices.length; t += 3) {
    const p = [0, 1, 2].map((k) => { const v = m.indices[t + k] * 3; return [m.positions[v] - o[0], m.positions[v + 1] - o[1], m.positions[v + 2] - o[2]] as V3; });
    const h = p.map((x) => dot(x, z));
    if (Math.min(...h) > reach.to || Math.max(...h) < reach.from) continue;
    // Seen along the axis, how near it comes: 0 if the axis goes through it, and otherwise at one of its edges.
    const flat = p.map((x, k) => [x[0] - z[0] * h[k], x[1] - z[1] * h[k], x[2] - z[2] * h[k]] as V3), side = [0, 1, 2].map((k) => dot(cross(flat[k], flat[(k + 1) % 3]), z));
    const nearest = side.every((x) => x > 0) || side.every((x) => x < 0) ? 0 : Math.min(...[0, 1, 2].map((k) => { const e = sub(flat[(k + 1) % 3], flat[k]), l = dot(e, e), s = l ? Math.max(0, Math.min(1, -dot(flat[k], e) / l)) : 0; return Math.hypot(flat[k][0] + e[0] * s, flat[k][1] + e[1] * s, flat[k][2] + e[2] * s); }));
    if (nearest > reach.r) continue;
    for (let k = 0; k < 3; k++) {
      const v = m.indices[t + k] * 3;
      if (Math.abs(dot(cross(z, p[k]), [m.normals[v], m.normals[v + 1], m.normals[v + 2]])) > 1e-3 * Math.max(Math.hypot(...flat[k]), 1e-2)) return false;
    }
  }
  return true;
}

function build(m: MeshOf, unsure?: Float64Array): Tree {
  const n = m.indices.length / 3;
  const at = new Float64Array(n * 9), off = new Float64Array(n);
  // Corners in the same place are the same corner, whichever face's they are.
  const corner = new Map<string, number>();
  const cornerOf = new Int32Array(m.positions.length / 3);
  for (let v = 0; v < cornerOf.length; v++) {
    const key = `${m.positions[v * 3]} ${m.positions[v * 3 + 1]} ${m.positions[v * 3 + 2]}`;
    let c = corner.get(key);
    if (c === undefined) corner.set(key, (c = corner.size));
    cornerOf[v] = c;
  }
  const up = Int32Array.from({ length: corner.size }, (_, i) => i);
  const find = (i: number) => { while (up[i] !== i) i = up[i] = up[up[i]]; return i; };
  const cornerOff = new Float64Array(corner.size);
  const p = (v: number): V3 => [m.positions[v * 3], m.positions[v * 3 + 1], m.positions[v * 3 + 2]];
  const normal = (v: number): V3 => [m.normals[v * 3], m.normals[v * 3 + 1], m.normals[v * 3 + 2]];
  for (let t = 0; t < n; t++) {
    const v = [m.indices[t * 3], m.indices[t * 3 + 1], m.indices[t * 3 + 2]];
    let most = 0, fewest = Infinity;
    for (let k = 0; k < 3; k++) {
      const a = v[k], b = v[(k + 1) % 3];
      at.set(p(a), t * 9 + k * 3);
      const turn = sub(normal(b), normal(a));
      // Only the way it turns counts, not how long a cylinder is. Single precision leaves flat faces' normals a hair apart.
      const stands = Math.hypot(...turn) > 1e-3 ? Math.abs(dot(sub(p(b), p(a)), turn)) / 8 : 0;
      most = Math.max(most, stands);
      fewest = Math.min(fewest, stands);
      up[find(cornerOf[a])] = find(cornerOf[b]);
    }
    // With an edge that doesn't turn, it's round one way only, as a cylinder is.
    off[t] = (fewest > most * 0.05 ? most * 1.5 : most) + (unsure?.[t] ?? 0);
    for (const c of v) cornerOff[cornerOf[c]] = Math.max(cornerOff[cornerOf[c]], off[t]);
  }
  // A flat face's rim is as far off as the round face beside it.
  const rim = new Float64Array(n);
  const pieces = new Map<number, V3>();
  for (let t = 0; t < n; t++) {
    for (let k = 0; k < 3; k++) rim[t] = Math.max(rim[t], cornerOff[cornerOf[m.indices[t * 3 + k]]]);
    const root = find(cornerOf[m.indices[t * 3]]);
    if (!pieces.has(root)) pieces.set(root, p(m.indices[t * 3]));
  }

  const order = Int32Array.from({ length: n }, (_, i) => i);
  const mid = (t: number, k: number) => at[t * 9 + k] + at[t * 9 + 3 + k] + at[t * 9 + 6 + k];
  const box: number[] = [], first: number[] = [], count: number[] = [], nodeUnder: number[] = [];
  const make = (from: number, to: number) => {
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    let under = 0;
    for (let i = from; i < to; i++) {
      const t = order[i];
      under = Math.max(under, off[t]);
      for (let k = 0; k < 9; k++) { lo[k % 3] = Math.min(lo[k % 3], at[t * 9 + k]); hi[k % 3] = Math.max(hi[k % 3], at[t * 9 + k]); }
    }
    box.push(...lo, ...hi);
    nodeUnder.push(under);
    count.push(to - from);
    return first.push(from) - 1;
  };
  const split: [number, number, number][] = n ? [[make(0, n), 0, n]] : [];
  while (split.length) {
    const [node, from, to] = split.pop()!;
    if (to - from <= LEAF) continue;
    const size = [0, 1, 2].map((k) => box[node * 6 + 3 + k] - box[node * 6 + k]);
    const k = size.indexOf(Math.max(...size));
    order.subarray(from, to).sort((a, b) => mid(a, k) - mid(b, k));
    const half = (from + to) >> 1;
    const left = make(from, half);
    make(half, to);
    first[node] = left;
    count[node] = 0;
    split.push([left, from, half], [left + 1, half, to]);
  }
  // A mesh's places are kept in single precision, so they're off by that much too, along each axis.
  const rounding = m.positions.reduce((w, v) => Math.max(w, Math.abs(v)), 0) * 1.1e-7;
  const sorted = new Float64Array(n * 9), under = new Float64Array(n), over = new Float64Array(n);
  order.forEach((t, i) => {
    sorted.set(at.subarray(t * 9, t * 9 + 9), i * 9);
    under[i] = off[t] + rounding;
    over[i] = rim[t] + rounding;
  });
  return { at: sorted, under, over, box: Float64Array.from(box), first: Int32Array.from(first), count: Int32Array.from(count), nodeUnder: Float64Array.from(nodeUnder, (u) => u + rounding), pieces: [...pieces.values()] };
}

/** A pose as nine numbers of a turn, by rows, and three of a move. */
function matrix({ p, q }: Pose): Float64Array {
  const x = quatRotate(q, [1, 0, 0]), y = quatRotate(q, [0, 1, 0]), z = quatRotate(q, [0, 0, 1]);
  return Float64Array.of(x[0], y[0], z[0], x[1], y[1], z[1], x[2], y[2], z[2], p[0], p[1], p[2]);
}
const conj = (q: Quat): Quat => [-q[0], -q[1], -q[2], q[3]];

/** How far apart a box is from another that's placed by `m`, at least, squared. The other is taken as the box around it. */
function boxesApart(a: ArrayLike<number>, i: number, b: ArrayLike<number>, j: number, m: Float64Array): number {
  let sum = 0;
  for (let k = 0; k < 3; k++) {
    let c = m[9 + k], h = 0;
    for (let n = 0; n < 3; n++) {
      const r = m[k * 3 + n];
      c += (r * (b[j + n] + b[j + 3 + n])) / 2;
      h += (Math.abs(r) * (b[j + 3 + n] - b[j + n])) / 2;
    }
    const d = Math.max(a[i + k] - (c + h), c - h - a[i + 3 + k], 0);
    sum += d * d;
  }
  return sum;
}

/** At least how far apart two parts are, from the boxes round them alone, with `b` placed where it is from `a`. */
export function boxGap(a: Pick<PartMesh, 'min' | 'max'>, b: Pick<PartMesh, 'min' | 'max'>, from: Pose): number {
  const there = matrix(from), q = conj(from.q);
  const back = matrix({ p: quatRotate(q, [-from.p[0], -from.p[1], -from.p[2]]), q });
  const ba = [...a.min, ...a.max], bb = [...b.min, ...b.max];
  return Math.sqrt(Math.max(boxesApart(ba, 0, bb, 0, there), boxesApart(bb, 0, ba, 0, back)));
}

/** A pair that could only bring the least this much closer isn't looked into: the least is said to be what it could be. */
const CLOSE_ENOUGH = 0.98;
/** How many pairs of leaves are looked into only to bring the most down, as two flat faces side by side have thousands alike. */
const TRIES = 400;
/**
 * The gap between two meshes, with `b` placed where it is from `a`, if it can be under `below`: past that the answer is
 * only that it's more. Nothing apart is 0 at least. It says nothing of one being inside the other, which `inside` does.
 */
export function gapBetween(a: Tree, b: Tree, from: Pose, below = Infinity): Gap {
  const m = matrix(from);
  let least = below, most = below, tries = TRIES;
  /** The least that any pair left out could be. */
  let left = Infinity;
  if (!a.count.length || !b.count.length) return { least, most };
  // The other's triangles where they are, each moved when it's first needed.
  const moved = new Float64Array(b.at.length), done = new Uint8Array(b.at.length / 9);
  const place = (t: number) => {
    if (done[t]) return;
    done[t] = 1;
    for (let v = 0; v < 3; v++) for (let k = 0; k < 3; k++) moved[t * 9 + v * 3 + k] = m[k * 3] * b.at[t * 9 + v * 3] + m[k * 3 + 1] * b.at[t * 9 + v * 3 + 1] + m[k * 3 + 2] * b.at[t * 9 + v * 3 + 2] + m[9 + k];
  };
  const size = (box: Float64Array, i: number) => box[i * 6 + 3] - box[i * 6] + box[i * 6 + 4] - box[i * 6 + 1] + box[i * 6 + 5] - box[i * 6 + 2];
  const stack: number[] = [0, 0, Math.sqrt(boxesApart(a.box, 0, b.box, 0, m))];
  while (stack.length) {
    const apart = stack.pop()!, j = stack.pop()!, i = stack.pop()!;
    const bound = apart - a.nodeUnder[i] - b.nodeUnder[j];
    if (!(least > 0 && (bound <= 0 || bound < least * CLOSE_ENOUGH)) && !(apart < most && tries > 0)) {
      left = Math.min(left, bound);
      continue;
    }
    const leafA = a.count[i] > 0, leafB = b.count[j] > 0;
    if (leafA && leafB) {
      tries--;
      for (let y = b.first[j]; y < b.first[j] + b.count[j]; y++) {
        place(y);
        for (let x = a.first[i]; x < a.first[i] + a.count[i]; x++) {
          // Most are told to be too far by the boxes round the two alone.
          const far = boxedApart(a.at, x * 9, moved, y * 9);
          if (far >= most * most && far >= (least + a.under[x] + b.under[y]) ** 2) continue;
          const d = Math.sqrt(trianglesApart(a.at, x * 9, moved, y * 9));
          least = Math.min(least, Math.max(0, d - a.under[x] - b.under[y]));
          most = Math.min(most, d + a.over[x] + b.over[y]);
          if (d === 0) return { least: 0, most };
        }
      }
      continue;
    }
    const next: [number, number, number][] = [];
    if (!leafA && (leafB || size(a.box, i) >= size(b.box, j))) for (const c of [a.first[i], a.first[i] + 1]) next.push([c, j, Math.sqrt(boxesApart(a.box, c * 6, b.box, j * 6, m))]);
    else for (const c of [b.first[j], b.first[j] + 1]) next.push([i, c, Math.sqrt(boxesApart(a.box, i * 6, b.box, c * 6, m))]);
    // The nearer pair is looked at first, so that the other can often be left out.
    if (next[0][2] < next[1][2]) next.reverse();
    for (const x of next) stack.push(...x);
  }
  return { least: Math.max(0, Math.min(least, left)), most };
}

/** Whether any piece of one part is inside the other, or it can't be told, with `b` placed where it is from `a`, and the two known not to touch. */
export function mayBeInside(a: Tree, b: Tree, from: Pose): boolean {
  const q = conj(from.q);
  const toB = (p: V3) => quatRotate(q, sub(p, from.p));
  const toA = (p: V3): V3 => { const r = quatRotate(from.q, p); return [r[0] + from.p[0], r[1] + from.p[1], r[2] + from.p[2]]; };
  return a.pieces.some((p) => within(b, toB(p))) || b.pieces.some((p) => within(a, toA(p)));
}

const WAYS: V3[] = [[0.7431, 0.3819, 0.5496], [-0.2873, 0.8641, -0.4132]];
/** Whether a point is in a solid, by how often a line from it goes through the surface. Two lines that disagree count as yes. */
function within(t: Tree, p: V3): boolean {
  const b = t.box;
  if (!t.count.length || p.some((v, k) => v < b[k] || v > b[k + 3])) return false;
  return new Set(WAYS.map((d) => through(t, p, d) % 2)).size > 1 || through(t, p, WAYS[0]) % 2 === 1;
}
function through(t: Tree, p: V3, d: V3): number {
  let hits = 0;
  const stack = [0];
  while (stack.length) {
    const i = stack.pop()!;
    let from = 0, to = Infinity;
    for (let k = 0; k < 3; k++) {
      const u = (t.box[i * 6 + k] - p[k]) / d[k], v = (t.box[i * 6 + 3 + k] - p[k]) / d[k];
      from = Math.max(from, Math.min(u, v));
      to = Math.min(to, Math.max(u, v));
    }
    if (from > to + 1e-9) continue;
    if (!t.count[i]) {
      stack.push(t.first[i], t.first[i] + 1);
      continue;
    }
    for (let x = t.first[i]; x < t.first[i] + t.count[i]; x++) {
      const v = (k: number): V3 => [t.at[x * 9 + k * 3], t.at[x * 9 + k * 3 + 1], t.at[x * 9 + k * 3 + 2]];
      const o = v(0), e = sub(v(1), o), f = sub(v(2), o), h = cross(d, f), det = dot(e, h);
      if (det === 0) continue;
      const s = sub(p, o), u = dot(s, h) / det, c = cross(s, e), w = dot(d, c) / det;
      if (u >= 0 && w >= 0 && u + w <= 1 && dot(f, c) / det > 0) hits++;
    }
  }
  return hits;
}

function boxedApart(a: Float64Array, i: number, b: Float64Array, j: number): number {
  let sum = 0;
  for (let k = 0; k < 3; k++) {
    const a0 = a[i + k], a1 = a[i + 3 + k], a2 = a[i + 6 + k], b0 = b[j + k], b1 = b[j + 3 + k], b2 = b[j + 6 + k];
    const d = Math.max(Math.min(a0, a1, a2) - Math.max(b0, b1, b2), Math.min(b0, b1, b2) - Math.max(a0, a1, a2), 0);
    sum += d * d;
  }
  return sum;
}

/** How far apart two triangles are, squared: 0 if they cross, and otherwise between two edges, or a corner and the other's inside. */
function trianglesApart(a: Float64Array, i: number, b: Float64Array, j: number): number {
  let best = Infinity;
  for (let u = 0; u < 3; u++) for (let v = 0; v < 3; v++) best = Math.min(best, edgesApart(a, i + u * 3, i + ((u + 1) % 3) * 3, b, j + v * 3, j + ((v + 1) % 3) * 3));
  best = cornersOver(a, i, b, j, best);
  return best > 0 ? cornersOver(b, j, a, i, best) : 0;
}

/** The corners and edges of one triangle against the inside of another: `best`, or less. */
function cornersOver(a: Float64Array, i: number, b: Float64Array, j: number, best: number): number {
  const ox = b[j], oy = b[j + 1], oz = b[j + 2];
  const ex = b[j + 3] - ox, ey = b[j + 4] - oy, ez = b[j + 5] - oz, fx = b[j + 6] - ox, fy = b[j + 7] - oy, fz = b[j + 8] - oz;
  const nx = ey * fz - ez * fy, ny = ez * fx - ex * fz, nz = ex * fy - ey * fx, nn = nx * nx + ny * ny + nz * nz;
  if (!nn) return best;
  const ee = ex * ex + ey * ey + ez * ez, ff = fx * fx + fy * fy + fz * fz, ef = ex * fx + ey * fy + ez * fz;
  /** Whether a point in the triangle's plane is in the triangle. */
  const over = (x: number, y: number, z: number) => {
    const de = x * ex + y * ey + z * ez, df = x * fx + y * fy + z * fz;
    const s = (de * ff - df * ef) / nn, t = (df * ee - de * ef) / nn;
    return s >= 0 && t >= 0 && s + t <= 1;
  };
  const h = [0, 0, 0];
  for (let k = 0; k < 3; k++) {
    const x = a[i + k * 3] - ox, y = a[i + k * 3 + 1] - oy, z = a[i + k * 3 + 2] - oz;
    h[k] = x * nx + y * ny + z * nz;
    const d = (h[k] * h[k]) / nn;
    // Where it is over the plane doesn't change with how far over it is.
    if (d < best && over(x, y, z)) best = d;
  }
  for (let k = 0; k < 3; k++) {
    const l = (k + 1) % 3;
    if (h[k] * h[l] >= 0) continue;
    const t = h[k] / (h[k] - h[l]), c = i + k * 3, e = i + l * 3;
    if (over(a[c] + (a[e] - a[c]) * t - ox, a[c + 1] + (a[e + 1] - a[c + 1]) * t - oy, a[c + 2] + (a[e + 2] - a[c + 2]) * t - oz)) return 0;
  }
  return best;
}

/** How far apart two edges are, squared. */
function edgesApart(a: Float64Array, p: number, q: number, b: Float64Array, r: number, s: number): number {
  const ux = a[q] - a[p], uy = a[q + 1] - a[p + 1], uz = a[q + 2] - a[p + 2];
  const vx = b[s] - b[r], vy = b[s + 1] - b[r + 1], vz = b[s + 2] - b[r + 2];
  const wx = a[p] - b[r], wy = a[p + 1] - b[r + 1], wz = a[p + 2] - b[r + 2];
  const uu = ux * ux + uy * uy + uz * uz, vv = vx * vx + vy * vy + vz * vz, uv = ux * vx + uy * vy + uz * vz;
  const uw = ux * wx + uy * wy + uz * wz, vw = vx * wx + vy * wy + vz * wz;
  const clamp = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
  const det = uu * vv - uv * uv;
  let x = det > 1e-12 * uu * vv ? clamp((uv * vw - uw * vv) / det) : 0;
  let y = vv ? (uv * x + vw) / vv : 0;
  if (y < 0 || y > 1 || !vv) {
    y = clamp(y);
    x = uu ? clamp((uv * y - uw) / uu) : 0;
  }
  const dx = wx + ux * x - vx * y, dy = wy + uy * x - vy * y, dz = wz + uz * x - vz * y;
  return dx * dx + dy * dy + dz * dz;
}
