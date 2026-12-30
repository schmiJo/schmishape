import { copiesIn, dot, into, madeBy, type Frame, type Model, type V3 } from './model';
import type { Json } from './sketch';

type V2 = [number, number];
/** A curve or point as a sketch sees it. */
export type Shape = { type: 'point'; at: V2 } | { type: 'line'; start: V2; end: V2 } | { type: 'circle'; center: V2; radius: number } | { type: 'arc'; center: V2; radius: number; start: V2; end: V2 };
/** What one of a sketch's constraints says of something outside it. */
export interface Use { type: string; own: Shape[]; /** It's the line two things are mirrored about. */ about?: boolean; value?: number; direction?: string }
export interface Link { from: Json; shape: Shape }
interface Candidate extends Link { /** The feature that made it. */ by: number; fixed?: 'origin' | 'x_axis' | 'y_axis' }

const EPS = 2e-5;
const sub = (a: V2, b: V2): V2 => [a[0] - b[0], a[1] - b[1]];
const len = (a: V2) => Math.hypot(a[0], a[1]);
const same = (a: number, b: number, e = EPS) => Math.abs(a - b) < e;
const at = (a: V2, b: V2) => len(sub(a, b)) < EPS;
/** How far a point is off a line that goes on for ever. */
const off = (p: V2, l: { start: V2; end: V2 }) => {
  const d = sub(l.end, l.start), v = sub(p, l.start);
  return Math.abs(d[0] * v[1] - d[1] * v[0]) / len(d);
};
const within = (p: V2, l: { start: V2; end: V2 }) => {
  const d = sub(l.end, l.start), v = sub(p, l.start), t = (d[0] * v[0] + d[1] * v[1]) / (d[0] ** 2 + d[1] ** 2);
  return t > -1e-6 && t < 1 + 1e-6;
};
const turn = (a: { start: V2; end: V2 }, b: { start: V2; end: V2 }) => {
  const [d, e] = [sub(a.end, a.start), sub(b.end, b.start)];
  return Math.abs(d[0] * e[1] - d[1] * e[0]) / (len(d) * len(e));
};
const middle = (s: Shape): V2 | null => (s.type === 'point' ? s.at : s.type === 'line' ? null : s.center);

/** Whether something could be what a constraint means, going by where things are drawn, to within `e`. */
function fits(c: Shape, u: Use, e: number): boolean {
  const same = (p: number, q: number) => Math.abs(p - q) < e, at = (p: V2, q: V2) => len(sub(p, q)) < e;
  const [a, b] = u.own;
  if (!a) return false;
  if (u.about) {
    if (c.type !== 'line' || !b) return false;
    const [p, q] = a.type === 'line' && b.type === 'line' ? [a.start, len(sub(across(a.start, c), b.start)) < len(sub(across(a.start, c), b.end)) ? b.start : b.end] : [middle(a), middle(b)];
    return !!p && !!q && at(across(p, c), q);
  }
  switch (u.type) {
    case 'COINCIDENT':
      if (a.type === 'point') return c.type === 'point' ? at(a.at, c.at) : c.type === 'line' ? off(a.at, c) < e : same(len(sub(a.at, c.center)), c.radius);
      if (a.type === 'line') return c.type === 'point' ? off(c.at, a) < e : c.type === 'line' && off(c.start, a) < e && off(c.end, a) < e;
      return c.type === 'point' && same(len(sub(c.at, a.center)), a.radius);
    case 'MIDPOINT':
      if (a.type === 'point') return c.type === 'line' ? at(a.at, [(c.start[0] + c.end[0]) / 2, (c.start[1] + c.end[1]) / 2]) : false;
      return a.type === 'line' && c.type === 'point' && at(c.at, [(a.start[0] + a.end[0]) / 2, (a.start[1] + a.end[1]) / 2]);
    case 'HORIZONTAL':
    case 'VERTICAL': {
      const p = middle(a), q = middle(c), k = u.type === 'HORIZONTAL' ? 1 : 0;
      return c.type === 'point' && !!p && !!q && same(p[k], q[k]);
    }
    case 'PARALLEL': return a.type === 'line' && c.type === 'line' && turn(a, c) < 1e-6;
    case 'PERPENDICULAR': return a.type === 'line' && c.type === 'line' && turn(a, c) > 1 - 1e-9;
    case 'CONCENTRIC': {
      const p = middle(a), q = middle(c);
      return !!p && !!q && at(p, q);
    }
    case 'EQUAL': return 'radius' in a && 'radius' in c ? same(a.radius, c.radius) : a.type === 'line' && c.type === 'line' && same(len(sub(a.start, a.end)), len(sub(c.start, c.end)));
    case 'TANGENT':
      if (a.type === 'line' && 'radius' in c) return same(off(c.center, a), c.radius);
      if ('radius' in a && c.type === 'line') return same(off(a.center, c), a.radius);
      if ('radius' in a && 'radius' in c) { const d = len(sub(a.center, c.center)); return same(d, a.radius + c.radius) || same(d, Math.abs(a.radius - c.radius)); }
      return false;
    case 'DISTANCE': {
      if (u.value === undefined) return false;
      const v = Math.abs(u.value), [p, q] = [a.type === 'point' ? a.at : null, c.type === 'point' ? c.at : null];
      if (p && q && u.direction === 'HORIZONTAL') return same(Math.abs(p[0] - q[0]), v);
      if (p && q && u.direction === 'VERTICAL') return same(Math.abs(p[1] - q[1]), v);
      return same(apart(a, c), v);
    }
    default: return false;
  }
}
function across(p: V2, l: { start: V2; end: V2 }): V2 {
  const d = sub(l.end, l.start), v = sub(p, l.start), k = (2 * (v[0] * d[0] + v[1] * d[1])) / (d[0] ** 2 + d[1] ** 2);
  return [l.start[0] + k * d[0] - v[0], l.start[1] + k * d[1] - v[1]];
}
/** The distance a dimension between two things says: to a line that goes on for ever, and to the rim of a circle. */
export function apart(a: Shape, b: Shape): number {
  if (a.type === 'line' && b.type === 'line') return turn(a, b) < 1e-6 ? off(a.start, b) : NaN;
  if (a.type === 'line') return apart(b, a);
  const p = middle(a)!, r = 'radius' in a ? a.radius : 0;
  if (b.type === 'line') return Math.abs(off(p, b) - r);
  const d = len(sub(p, middle(b)!)), s = 'radius' in b ? b.radius : 0;
  return d > r + s ? d - r - s : Math.abs(Math.abs(d - Math.max(r, s)) - Math.min(r, s));
}

/** A sketch that's been built: where it is, and its curves as they were solved. */
export interface Placed { id: number; frame: Frame; entities: Json[] }

/**
 * What an Onshape id ends in says what it's of: a corner, an edge, a face or a body. What it starts with is the step that
 * made it. `JXg` and `KXaB` are both of step X.
 */
export const DIGITS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
export function idParts(id: string): { step: string; kind: number } | null {
  const many = { I: [1, 0], J: [1, 1], K: [1, 2], L: [1, 3], Q: [2, 0], R: [2, 1], S: [2, 2], T: [2, 3] }[id[0]];
  if (!many || id.length !== 1 + many[0] + many[1]) return null;
  return { step: id.slice(1, 1 + many[0]), kind: many[1] ? DIGITS.indexOf(id[1 + many[0]]) % 4 : 0 };
}
/** The number of the step an id is of. */
export const stepOf = (id: string): number | null => {
  const s = idParts(id)?.step;
  return s === undefined ? null : [...s].reduce((n, c, i) => n + DIGITS.indexOf(c) * 64 ** i, 0);
};
/** The step before this one, as each sketch takes two: its curves, and then the areas between them. */
export const stepBefore = (step: string) => {
  const n = DIGITS.indexOf(step[0]);
  return n > 0 ? DIGITS[n - 1] + step.slice(1) : null;
};

/** Everything there is outside a sketch that it could hold to, as seen in it. */
export async function outsideOf(model: Model, frame: Frame, sketches: Placed[]): Promise<Candidate[]> {
  const out: Candidate[] = [];
  const see = (p: V3): V2 => { const q = into(frame, p); return [q[0], q[1]]; };
  const origin: V2 = see([0, 0, 0]);
  if (len(origin) < 1e-9) out.push({ from: null, fixed: 'origin', by: 0, shape: { type: 'point', at: [0, 0] } });
  out.push({ from: null, fixed: 'x_axis', by: 0, shape: { type: 'line', start: [0, 0], end: [1, 0] } }, { from: null, fixed: 'y_axis', by: 0, shape: { type: 'line', start: [0, 0], end: [0, 1] } });
  const round = (c: V3, axis: V3, radius: number, ends: [V3, V3] | null, from: Json, by: number) => {
    if (Math.abs(dot(axis, frame.normal)) < 1 - 1e-9) return;
    out.push({ from, by, shape: ends ? { type: 'arc', center: see(c), radius, start: see(ends[0]), end: see(ends[1]) } : { type: 'circle', center: see(c), radius } });
  };
  const straight = (a: V3, b: V3, from: Json, by: number) => {
    const [p, q] = [see(a), see(b)];
    out.push({ from, by, shape: len(sub(p, q)) < 1e-9 ? { type: 'point', at: p } : { type: 'line', start: p, end: q } });
  };
  for (const s of sketches) {
    const up = (p: V2): V3 => [0, 1, 2].map((k) => s.frame.origin[k] + p[0] * s.frame.x[k] + p[1] * s.frame.y[k]) as V3;
    for (const e of s.entities) {
      const g = e.type === 'projected' ? e.geometry : e, whole = { sketch: s.id, entity: e.id };
      if (!g) continue;
      const point = (k: string, p: V2) => out.push({ from: { sketch: s.id, entity: `${e.id}${k}` }, by: s.id, shape: { type: 'point', at: see(up(p)) } });
      if (g.type === 'point') point('', g.at);
      else if (g.type === 'line') straight(up(g.start), up(g.end), whole, s.id);
      else if (g.type === 'circle' || g.type === 'arc') round(up(g.center), s.frame.normal, g.radius, g.type === 'arc' ? [up(g.start), up(g.end)] : null, whole, s.id);
      for (const k of ['start', 'end', 'center']) if (g[k]) point(`.${k}`, g[k]);
    }
  }
  const steps = (keys: Json[]) => Math.max(0, ...keys.flatMap((k) => [madeBy(String(k)), ...copiesIn(String(k)).filter((c) => c.number).map((c) => c.by)]));
  for (const e of await model.edges()) {
    const by = steps(e.select?.between ?? []);
    if (e.curve === 'line' && e.start && e.end) straight(e.start, e.end, { edge: e.select }, by);
    else if (e.curve === 'circle' && e.center && e.radius && e.axis) round(e.center, e.axis, e.radius, e.start && e.end && len(sub(see(e.start), see(e.end))) > 1e-9 ? [e.start, e.end] : null, { edge: e.select }, by);
  }
  for (const c of await model.corners()) out.push({ from: { vertex: c.vertex }, by: steps(c.vertex?.faces ?? []), shape: { type: 'point', at: see(c.at) } });
  return out;
}

const alike = (a: Shape, b: Shape) => a.type === b.type && (a.type === 'point' ? at(a.at, (b as typeof a).at) : a.type === 'line' ? off((b as typeof a).start, a) < EPS && off((b as typeof a).end, a) < EPS : at(a.center, (b as typeof a).center) && same(a.radius, (b as typeof a).radius));

/** How far off things may be in a sketch that Onshape has kept at an older size. */
const OLDER = [0.05, 0.25, 0.6, 1.5];

/**
 * The one thing outside that these constraints can all be about, or null where it's none, or any of several. Onshape draws
 * a sketch as it was last edited, so where nothing's just there but it's known what made it, it's what is nearest.
 */
export function linkFor(all: Candidate[], uses: Use[], kind: number | null, by: number | null): (Link & { fixed?: Candidate['fixed']; near?: boolean }) | null {
  const exact = exactly(all, uses, kind, by, EPS);
  if (exact || kind === null || by === null) return exact;
  const own = all.filter((c) => c.by === by);
  for (const e of OLDER) {
    if (!own.some((c) => uses.every((u) => fits(c.shape, u, e)))) continue;
    const one = exactly(own, uses, kind, by, e);
    return one && { ...one, near: true };
  }
  return null;
}
function exactly(all: Candidate[], uses: Use[], kind: number | null, by: number | null, e: number): (Link & { fixed?: Candidate['fixed'] }) | null {
  if (!uses.length) return null;
  let left = all.filter((c) => uses.every((u) => fits(c.shape, u, e)));
  // A corner is a point. An edge can be a point too, seen end on, and a face seen edge on is a line.
  if (kind === 0) left = left.filter((c) => c.shape.type === 'point');
  else if (kind !== null && left.some((c) => c.shape.type !== 'point')) left = left.filter((c) => c.shape.type !== 'point');
  if (by !== null && left.some((c) => c.by === by)) left = left.filter((c) => c.by === by);
  if (!left.length) return null;
  // A point is more likely on an edge than on where it would go on to.
  const on = left.filter((c) => c.shape.type !== 'line' || uses.every((u) => u.type !== 'COINCIDENT' || u.own[0].type !== 'point' || within(u.own[0].at, c.shape as { start: V2; end: V2 })));
  if (on.length) left = on;
  // With nothing said of what it is, a point that's just there is as good as the curves that go through it.
  if (kind === null && left.some((c) => c.shape.type === 'point')) left = left.filter((c) => c.shape.type === 'point');
  const first = left.find((c) => c.fixed) ?? left[0];
  return left.every((c) => alike(c.shape, first.shape)) ? first : null;
}
