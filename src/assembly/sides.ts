import { add, cross, quatMul, quatAxis, quatRotate, scale, sub, dot, normalize, type V3 } from '../viewport/math';
import type { PartMesh } from './parts';
import { adjustedFrame, apply, poseFrom, snapPose, type Frame, type MateType, type Pose } from './solver';

/**
 * Which side of its second connector a new mate puts the first part on. Connectors look out of their parts, so with both
 * looking the same way the parts are in the same place, and what's wanted is nearly always the other side. It goes by how
 * much of the two would be in each other, by some points just under their surfaces.
 */

/** Tells quickly whether points are in a part: its triangles sorted into columns along Z, and how many a line up from the point meets. */
const columns = new WeakMap<PartMesh, (p: V3) => boolean>();
function insideOf(part: PartMesh): (p: V3) => boolean {
  const had = columns.get(part);
  if (had) return had;
  const { positions: P, indices: I, min, max } = part, n = Math.max(1, Math.min(64, Math.ceil(Math.sqrt(I.length / 3 / 4)))), cells: number[][] = Array.from({ length: n * n }, () => []);
  // Off by a hair, so that a line doesn't run along an edge or through a corner.
  const off = [1.37e-6, 2.11e-6].map((v) => v * Math.max(part.size, 1)), wide = [0, 1].map((k) => Math.max(1e-9, max[k] - min[k]) / n), cell = (v: number, k: number) => Math.max(0, Math.min(n - 1, Math.floor((v - min[k]) / wide[k])));
  for (let t = 0; t < I.length; t += 3) {
    const [a, b, c] = [I[t] * 3, I[t + 1] * 3, I[t + 2] * 3], [x0, x1] = [Math.min(P[a], P[b], P[c]), Math.max(P[a], P[b], P[c])], [y0, y1] = [Math.min(P[a + 1], P[b + 1], P[c + 1]), Math.max(P[a + 1], P[b + 1], P[c + 1])];
    for (let i = cell(x0, 0); i <= cell(x1, 0); i++) for (let j = cell(y0, 1); j <= cell(y1, 1); j++) cells[i * n + j].push(t);
  }
  const test = (p: V3) => {
    if (p.some((v, k) => v < min[k] || v > max[k])) return false;
    const x = p[0] + off[0], y = p[1] + off[1];
    let met = 0;
    for (const t of cells[cell(p[0], 0) * n + cell(p[1], 1)]) {
      const a = I[t] * 3, b = I[t + 1] * 3, c = I[t + 2] * 3, ax = P[a] - x, ay = P[a + 1] - y, bx = P[b] - x, by = P[b + 1] - y, cx = P[c] - x, cy = P[c + 1] - y;
      const u = bx * cy - cx * by, v = cx * ay - ax * cy, w = ax * by - bx * ay, all = u + v + w;
      if (!all || ((u < 0 || v < 0 || w < 0) && (u > 0 || v > 0 || w > 0))) continue;
      if ((u * P[a + 2] + v * P[b + 2] + w * P[c + 2]) / all > p[2]) met++;
    }
    return met % 2 === 1;
  };
  columns.set(part, test);
  return test;
}

const points = new WeakMap<PartMesh, { deep: number; at: V3[] }>();
const COUNT = 400;
/** Points spread evenly over a part's surface, each a little way into it. The same ones every time. */
function under(part: PartMesh, deep: number): V3[] {
  const had = points.get(part);
  if (had?.deep === deep) return had.at;
  const { positions: P, indices: I } = part, at = (i: number): V3 => [P[I[i] * 3], P[I[i] * 3 + 1], P[I[i] * 3 + 2]];
  const sizes = new Float64Array(I.length / 3);
  let all = 0;
  for (let t = 0; t < sizes.length; t++) { const a = at(t * 3); all += sizes[t] = Math.hypot(...cross(sub(at(t * 3 + 1), a), sub(at(t * 3 + 2), a))); }
  const out: V3[] = [];
  let past = 0;
  for (let t = 0; t < sizes.length && out.length < COUNT; t++) {
    past += sizes[t];
    while (sizes[t] && past > ((out.length + 0.5) / COUNT) * all && out.length < COUNT) {
      const a = at(t * 3), e = sub(at(t * 3 + 1), a), f = sub(at(t * 3 + 2), a), n = out.length + 1;
      let u = (n * 0.7548776662) % 1, v = (n * 0.5698402910) % 1;
      if (u + v > 1) [u, v] = [1 - u, 1 - v];
      out.push(sub(add(a, add(scale(e, u), scale(f, v))), scale(normalize(cross(e, f)), deep)));
    }
  }
  points.set(part, { deep, at: out });
  return out;
}

/** About how much of two parts' surfaces is inside the other, from 0 to 1, where they are. */
export function inEachOther(a: PartMesh, at: Pose, b: PartMesh, to: Pose): number {
  const deep = Math.min(a.size, b.size) * 1e-3, there = poseFrom(to, at), back = poseFrom(at, to), inA = insideOf(a), inB = insideOf(b), mine = under(a, deep), theirs = under(b, deep);
  return (mine.filter((p) => inB(apply(there, p))).length + theirs.filter((p) => inA(apply(back, p))).length) / (mine.length + theirs.length);
}

const SPINS: MateType[] = ['revolute', 'cylindrical', 'pin-slot', 'planar'];

/** Whether it has to be flipped, and whether its Z offset has to count the other way for more of it to take the parts further apart. `keep` leaves the flip. */
export function sideFor(a: { part: PartMesh; frame: Frame }, b: { part: PartMesh; frame: Frame }, type: MateType, quarter: number, keep?: boolean): { flip: boolean; back: boolean; /** They're partly in each other there all the same, at some turn if it's free. */ inside: boolean } {
  const small = Math.min(a.part.size, b.part.size), deep = small * 2e-4, step = small * 2e-3;
  const mine = under(a.part, deep), theirs = under(b.part, deep), inA = insideOf(a.part), inB = insideOf(b.part);
  const turns = SPINS.includes(type) ? [0, 1, 2, 3, 4, 5, 6, 7] : [0];
  /** The share of points that are in the other part, at one side and so far along that side's Z. */
  const shared = (flip: boolean, z: number) => {
    const f = adjustedFrame(b.frame, flip, quarter);
    let n = 0;
    for (const k of turns) {
      const flat = snapPose(a.frame, { ...f, o: add(f.o, scale(f.z, z)) }), q = quatAxis(f.z, (k * Math.PI) / 4);
      const pose: Pose = k ? { q: quatMul(q, flat.q), p: add(f.o, quatRotate(q, sub(flat.p, f.o))) } : flat, back = poseFrom(pose, { p: [0, 0, 0], q: [0, 0, 0, 1] });
      for (const p of mine) if (inB(apply(pose, p))) n++;
      for (const p of theirs) if (inA(apply(back, p))) n++;
    }
    return n / (turns.length * (mine.length + theirs.length));
  };
  let flip = keep ?? false;
  if (keep === undefined) {
    const as = shared(false, 0);
    if (as > 0.002) flip = shared(true, 0) < 0.8 * as;
  }
  const more = shared(flip, step), less = shared(flip, -step);
  // With as much in the way on both sides, it's away from the other part's middle.
  const f = adjustedFrame(b.frame, flip, quarter), at = snapPose(a.frame, f), apart = dot(sub(apply(at, a.part.center), b.part.center), f.z);
  return { flip, back: Math.abs(more - less) > 0.002 ? more > less : apart < -1e-6 * small, inside: shared(flip, 0) > 0.002 };
}
