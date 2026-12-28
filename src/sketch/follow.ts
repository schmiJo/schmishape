import type { V2 } from './geometry';

/** An area of a sketch as far as it takes to know it again: where it is, and what's round it. */
export interface Area {
  id: string;
  points: V2[];
  triangles: number[];
  /** The curves round its outside, each with the way it runs. */
  round?: string;
}

type Tri = [V2, V2, V2];
interface Shape { tris: Tri[]; area: number; box: [number, number, number, number] }

const twice = ([a, b, c]: Tri) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
const boxOf = (pts: V2[]): Shape['box'] => [Math.min(...pts.map((p) => p[0])), Math.min(...pts.map((p) => p[1])), Math.max(...pts.map((p) => p[0])), Math.max(...pts.map((p) => p[1]))];
const apart = (a: Shape['box'], b: Shape['box']) => a[2] <= b[0] || b[2] <= a[0] || a[3] <= b[1] || b[3] <= a[1];

const shapes = new WeakMap<Area, Shape>();
function shapeOf(r: Area): Shape {
  let s = shapes.get(r);
  if (s) return s;
  const tris: Tri[] = [];
  let area = 0, box: Shape['box'] = [Infinity, Infinity, -Infinity, -Infinity];
  for (let i = 0; i < r.triangles.length; i += 3) {
    let t: Tri = [r.points[r.triangles[i]], r.points[r.triangles[i + 1]], r.points[r.triangles[i + 2]]];
    const size = twice(t);
    if (size < 0) t = [t[0], t[2], t[1]];
    if (!size) continue;
    tris.push(t);
    area += Math.abs(size) / 2;
    const b = boxOf(t);
    box = [Math.min(box[0], b[0]), Math.min(box[1], b[1]), Math.max(box[2], b[2]), Math.max(box[3], b[3])];
  }
  shapes.set(r, (s = { tris, area, box }));
  return s;
}

/** The area two triangles share, both running counter-clockwise. */
function sharedBy(a: Tri, b: Tri): number {
  let poly: V2[] = a;
  for (let k = 0; k < 3 && poly.length; k++) {
    const p = b[k], q = b[(k + 1) % 3], side = (v: V2) => (q[0] - p[0]) * (v[1] - p[1]) - (q[1] - p[1]) * (v[0] - p[0]);
    const next: V2[] = [];
    for (let i = 0; i < poly.length; i++) {
      const u = poly[i], v = poly[(i + 1) % poly.length], su = side(u), sv = side(v);
      if (su >= 0) next.push(u);
      if (su > 0 !== sv > 0 && su !== sv) next.push([u[0] + ((v[0] - u[0]) * su) / (su - sv), u[1] + ((v[1] - u[1]) * su) / (su - sv)]);
    }
    poly = next;
  }
  let sum = 0;
  for (let i = 1; i + 1 < poly.length; i++) sum += twice([poly[0], poly[i], poly[i + 1]]);
  return Math.max(0, sum / 2);
}

/** How much of the plane two areas share. */
export function overlap(a: Area, b: Area): number {
  const p = shapeOf(a), q = shapeOf(b);
  if (apart(p.box, q.box)) return 0;
  const near = q.tris.filter((t) => !apart(boxOf(t), p.box)).map((t) => ({ t, box: boxOf(t) }));
  let sum = 0;
  for (const s of p.tris) {
    const box = boxOf(s);
    for (const { t, box: other } of near) if (!apart(box, other)) sum += sharedBy(s, t);
  }
  return sum;
}

/** Which of `list` has more than half of an area, if one has. */
const most = (r: Area, list: Area[]) => list.find((x) => overlap(r, x) > shapeOf(r).area / 2);

export interface Followed {
  /** What each picked id is now: itself, or the areas that lie where it was. One that's gone or can't be told isn't in it. */
  to: Map<string, string[]>;
  /** Picks whose id is still there but may mean another area than it did, where the right one can't be told. */
  unsure: string[];
}

/**
 * Finds a sketch's picked areas again after a change, from all of its areas before and after.
 *
 * The kernel names an area by the curves round it, and that's what counts as long as the name is there and no other area has
 * the same curves round it: however far a dimension moves it, it's the same one. Without that it's told by where it lies. It
 * has to be the only one that fits, both ways: most of the old one in the new one, and most of the new one in the old one.
 * Where a line now runs through it, all its pieces are taken, which are the same area together. Where it has run together
 * with one that wasn't picked, nothing is.
 */
export function followAreas(picked: string[], before: Area[], after: Area[]): Followed {
  const to = new Map<string, string[]>(), unsure: string[] = [];
  const alike = (r: Area, list: Area[]) => list.filter((x) => x.round === r.round).length;
  const olds = before.filter((r) => picked.includes(r.id)), others = before.filter((r) => !picked.includes(r.id));
  /** For each area now that's mostly of what was picked, the one of those it has the most of. */
  const mains = new Map<Area, Area | null>();
  const main = (n: Area) => {
    if (!mains.has(n)) {
      const parts = olds.map((o) => ({ o, size: overlap(n, o) })).sort((a, b) => b.size - a.size);
      mains.set(n, parts.length && parts.reduce((sum, x) => sum + x.size, 0) > (shapeOf(n).area * (1 + 1e-6)) / 2 ? parts[0].o : null);
    }
    return mains.get(n);
  };
  for (const id of picked) {
    const old = before.find((r) => r.id === id), same = after.find((r) => r.id === id);
    if (!old) continue;
    const named = same && same.round === old.round;
    if (named && alike(old, before) === 1 && alike(same, after) === 1) { to.set(id, [id]); continue; }
    const whole = most(old, after);
    let pieces = after.filter((n) => main(n) === old);
    // It may be part of a larger one now, together with others that were picked too.
    if (!pieces.length && whole && main(whole)) pieces = [whole];
    const kept = pieces.reduce((sum, n) => sum + overlap(old, n), 0) > shapeOf(old).area / 2;
    // One beside it that wasn't picked and is part of the same area now.
    const joined = others.some((o) => pieces.includes(most(o, after)!));
    if (kept && !joined) to.set(id, pieces.map((p) => p.id));
    else if (named) {
      to.set(id, [id]);
      // Among as many as before it's most likely still the same, unless another of them lies where it was.
      if (alike(old, before) !== alike(same, after) || (whole && whole !== same)) unsure.push(id);
    }
  }
  return { to, unsure };
}
