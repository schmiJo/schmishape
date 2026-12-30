import type { Json, Pattern } from './sketch';

type V2 = [number, number];
const sub = (a: V2, b: V2): V2 => [a[0] - b[0], a[1] - b[1]];
const mean = (l: V2[]): V2 => [l.reduce((n, p) => n + p[0], 0) / l.length, l.reduce((n, p) => n + p[1], 0) / l.length];
const turned = (p: V2, a: number): V2 => [p[0] * Math.cos(a) - p[1] * Math.sin(a), p[0] * Math.sin(a) + p[1] * Math.cos(a)];
const EPS = 1e-6;

/**
 * Where the copies in a sketch's patterns belong once what they're copies of has been solved: Onshape draws them all at the
 * sizes the sketch had last, and here they're only held. Each goes from the first as it was drawn, turned about the pattern's
 * middle or shifted. Nothing for those that are there already. `whereIs` gives a point's place in the solved sketch.
 */
export function copiesMoved(patterns: Pattern[], whereIs: (ref: string) => V2 | null): Map<string, V2> {
  const out = new Map<string, V2>();
  for (const p of patterns) for (const n of new Set(p.copies.map((c) => c.number))) {
    const own = p.copies.filter((c) => c.number === n), [a, b] = [mean(own.map((c) => c.from)), mean(own.map((c) => c.to))];
    let [cos, sin] = [0, 0];
    for (const c of own) { const [u, v] = [sub(c.from, a), sub(c.to, b)]; cos += u[0] * v[0] + u[1] * v[1]; sin += u[0] * v[1] - u[1] * v[0]; }
    // A lone point says nothing of how it's turned.
    if (Math.hypot(cos, sin) < EPS) continue;
    const angle = Math.atan2(sin, cos), shift = sub(b, turned(a, angle)), to = (q: V2, s = shift): V2 => { const t = turned(q, angle); return [t[0] + s[0], t[1] + s[1]]; };
    // As it's drawn it has to be one motion for all of them.
    if (own.some((c) => Math.hypot(...sub(to(c.from), c.to)) > 1e-4)) continue;
    let by = shift;
    if (Math.abs(angle) > EPS) {
      // Round the point that stays where it is, which is the pattern's middle. Where that has moved, it's round there.
      const k = 2 - 2 * Math.cos(angle), m: V2 = [((1 - Math.cos(angle)) * shift[0] - Math.sin(angle) * shift[1]) / k, (Math.sin(angle) * shift[0] + (1 - Math.cos(angle)) * shift[1]) / k];
      const now = (p.middle && whereIs(p.middle)) || m;
      by = sub(now, turned(now, angle));
    }
    for (const c of own) {
      const first = whereIs(c.of), is = whereIs(c.point);
      if (!first || !is) continue;
      const q = to(first, by);
      if (Math.hypot(...sub(q, is)) > EPS) out.set(c.point, q);
    }
  }
  return out;
}

/** A sketch with these points held at, and drawn at, other places. */
export function holdAt(sketch: Json, moved: Map<string, V2>): Json {
  const entities = sketch.entities.map((e: Json) => {
    const own = Object.fromEntries(['start', 'end', 'center'].flatMap((k) => { const q = moved.get(`${e.id}.${k}`); return q ? [[k, q]] : []; })), at = moved.get(`${e.id}`);
    return { ...e, ...own, ...(at && e.type === 'point' ? { at } : {}) };
  });
  return { ...sketch, entities, constraints: sketch.constraints.map((c: Json) => (c.type === 'fix' && moved.has(c.what) ? { ...c, at: moved.get(c.what) } : c)) };
}
