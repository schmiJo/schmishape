import type { MeshData } from '../engine/client';

/** Flat faces of an STL file that turn less than this at an edge stand for a round one: 25 degrees. */
const SOFT = Math.cos((25 * Math.PI) / 180);

/** The features that came from STL files, by what the kernel calls their bodies. */
export const fromStl = (features: any[]): Set<string> => new Set(features.filter((f) => f.type === 'import_step' && f.app?.stl).map((f) => `f${f.id}`));

/** Numbers places by their coordinates, the same ones the same, for up to so many asked. */
function places(most: number) {
  let size = 1024;
  while (size < most * 2) size *= 2;
  const slots = new Int32Array(size), xyz = new Float32Array(most * 3), bits = new Int32Array(3), as = new Float32Array(bits.buffer);
  let n = 0;
  return (a: Float32Array, i: number) => {
    // Zero is written with and without a minus.
    as[0] = a[i] + 0; as[1] = a[i + 1] + 0; as[2] = a[i + 2] + 0;
    let h = Math.imul(bits[0], 73856093) ^ Math.imul(bits[1], 19349663) ^ Math.imul(bits[2], 83492791);
    h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
    for (let k = (h ^ (h >>> 13)) & (size - 1); ; k = (k + 1) & (size - 1)) {
      const at = slots[k] - 1;
      if (at < 0) { xyz.set(as, n * 3); slots[k] = ++n; return n - 1; }
      if (xyz[at * 3] === as[0] && xyz[at * 3 + 1] === as[1] && xyz[at * 3 + 2] === as[2]) return at;
    }
  };
}

/**
 * Takes the lines between flat pieces of a round shape out of a mesh, for parts from STL files. Drawn, they'd cover it all,
 * and be all there is to hit. The kernel's edges stay as they are, and so do their numbers.
 */
export function soften(m: MeshData, from: Set<string>): MeshData {
  if (!from.size || !m.segmentIds.length) return m;
  const face = new Uint8Array(m.faces), edge = new Uint8Array(m.edges);
  let any = false;
  for (const p of m.parts) if (from.has(p.name.split('.')[0])) { any = true; for (const f of p.faces) face[f] = 1; for (const e of p.edges) edge[e] = 1; }
  if (!any) return m;
  // Corners are written once for each face, in the same digits, so equal numbers are the same place.
  const { positions: p, indices: t, segments: s, segmentIds, faceIds } = m, place = places(p.length / 3 + segmentIds.length * 2);
  const known = new Int32Array(p.length / 3).fill(-1), corner = (v: number) => (known[v] < 0 ? (known[v] = place(p, v * 3)) : known[v]);
  const key = (a: number, b: number) => (a < b ? a * 67108864 + b : b * 67108864 + a);
  /** For each line in question, which it is, and the triangles beside it: the first two, and how many. */
  const sides = new Map<number, number>(), at = new Int32Array(segmentIds.length).fill(-1), beside = new Int32Array(segmentIds.length * 2), many = new Uint8Array(segmentIds.length);
  for (let i = 0; i < segmentIds.length; i++) {
    if (!edge[segmentIds[i]]) continue;
    const k = key(place(s, i * 6), place(s, i * 6 + 3)), had = sides.get(k);
    if (had === undefined) sides.set(k, (at[i] = i)); else at[i] = had;
  }
  for (let i = 0; i < t.length; i += 3) {
    if (!face[faceIds[t[i]]]) continue;
    const a = corner(t[i]), b = corner(t[i + 1]), c = corner(t[i + 2]);
    for (const k of [key(a, b), key(b, c), key(c, a)]) {
      const e = sides.get(k);
      if (e === undefined) continue;
      if (many[e] < 2) beside[e * 2 + many[e]] = i;
      if (many[e] < 3) many[e]++;
    }
  }
  const normal = (i: number) => {
    const [a, b, c] = [t[i] * 3, t[i + 1] * 3, t[i + 2] * 3], u = [0, 1, 2].map((k) => p[b + k] - p[a + k]), v = [0, 1, 2].map((k) => p[c + k] - p[a + k]);
    const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]], l = Math.hypot(...n) || 1;
    return n.map((x) => x / l);
  };
  const keep: number[] = [];
  for (let i = 0; i < segmentIds.length; i++) {
    const e = at[i];
    if (e >= 0 && many[e] === 2) {
      const a = normal(beside[e * 2]), b = normal(beside[e * 2 + 1]);
      if (a[0] * b[0] + a[1] * b[1] + a[2] * b[2] > SOFT) continue;
    }
    keep.push(i);
  }
  if (keep.length === segmentIds.length) return m;
  const segments = new Float32Array(keep.length * 6), ids = new Uint32Array(keep.length);
  keep.forEach((i, k) => { segments.set(s.subarray(i * 6, i * 6 + 6), k * 6); ids[k] = segmentIds[i]; });
  m.segments = segments;
  m.segmentIds = ids;
  return m;
}
