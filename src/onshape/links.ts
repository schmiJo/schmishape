import { copiesIn, dot, into, madeBy, type Frame, type Model, type V3 } from './model';
import type { Json } from './sketch';

type V2 = [number, number];
/** A curve or point as a sketch sees it. */
export type Shape = { type: 'point'; at: V2 } | { type: 'line'; start: V2; end: V2 } | { type: 'circle'; center: V2; radius: number } | { type: 'arc'; center: V2; radius: number; start: V2; end: V2 };
/** What one of a sketch's constraints says of something outside it. */
export interface Use { type: string; own: Shape[]; /** It's the line two things are mirrored about. */ about?: boolean; value?: number; direction?: string; /** It has a side on each of the two, so both are lines. */ lines?: boolean }
export interface Link { from: Json; shape: Shape; /** It's the point halfway along this line that's meant. */ half?: boolean; /** Where a flat face cuts the sketch's plane, which nothing here can follow. */ cut?: boolean; /** It's the point halfway along this arc, where two rounds meet that are one face here. */ seam?: Shape }
interface Candidate extends Link { /** The feature that made it. */ by: number; /** All that had a hand in it. */ of?: number[]; /** And all that its faces' names go back to. */ back?: number[]; fixed?: 'origin' | 'x_axis' | 'y_axis'; /** Two edges in one line that are one in Onshape, and what's where they meet. */ joint?: Link; /** It's a face, seen as the line it cuts the plane in. */ face?: boolean; key?: string }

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
  if (!a || (u.lines && c.type !== 'line')) return false;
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
  const every = (keys: Json[]) => keys.flatMap((k) => [madeBy(String(k)), ...copiesIn(String(k)).filter((c) => c.number).map((c) => c.by)]), steps = (keys: Json[]) => Math.max(0, ...every(keys));
  const named = (keys: Json[]) => keys.flatMap((k) => [...String(k).matchAll(/f(\d+)/g)].map((m) => Number(m[1])));
  for (const e of await model.edges()) {
    const keys = e.select?.between ?? [], by = steps(keys), n = out.length;
    if (e.curve === 'line' && e.start && e.end) straight(e.start, e.end, { edge: e.select }, by);
    else if (e.curve === 'circle' && e.center && e.radius && e.axis) round(e.center, e.axis, e.radius, e.start && e.end && len(sub(see(e.start), see(e.end))) > 1e-9 ? [e.start, e.end] : null, { edge: e.select }, by);
    for (const c of out.slice(n)) [c.of, c.back] = [every(keys), named(keys)];
  }
  // A flat face is the line in which it cuts the sketch's plane. One that's square to that is where its edges are seen.
  const straightEdges = (await model.edges()).filter((e) => e.curve === 'line' && e.start && e.end);
  for (const f of await model.faces()) {
    if (f.surface !== 'plane' || !f.normal || Math.abs(dot(f.normal, frame.normal)) > 1 - 1e-9) continue;
    const o = into(frame, f.center), n = [dot(f.normal, frame.x), dot(f.normal, frame.y), dot(f.normal, frame.normal)], l = Math.hypot(n[0], n[1]);
    const d: V2 = [-n[1] / l, n[0] / l], p: V2 = [o[0] + (n[0] * n[2] * o[2]) / l ** 2, o[1] + (n[1] * n[2] * o[2]) / l ** 2], own = Math.abs(n[2]) > 1e-9 ? undefined : straightEdges.find((e) => e.faces.some((g) => g.key === f.key) && len(sub(see(e.start!), see(e.end!))) > 1e-6);
    const edges = straightEdges.filter((e) => e.faces.some((g) => g.key === f.key)).flatMap((e) => [see(e.start!), see(e.end!)]).map((q) => (q[0] - p[0]) * d[0] + (q[1] - p[1]) * d[1]), ends = edges.length ? [Math.min(...edges), Math.max(...edges)] : [-10, 10];
    const line: Shape = own ? { type: 'line', start: see(own.start!), end: see(own.end!) } : { type: 'line', start: [p[0] + ends[0] * d[0], p[1] + ends[0] * d[1]], end: [p[0] + ends[1] * d[0], p[1] + ends[1] * d[1]] };
    if (len(sub(line.start, line.end)) > 1e-6) out.push({ from: own ? { edge: own.select } : null, ...(own ? {} : { cut: true }), by: steps([f.key]), of: every([f.key]), back: named([f.key]), face: true, key: f.key, shape: line });
  }
  const lines = out.filter((c) => !c.face && c.from?.edge && c.shape.type === 'line') as (Candidate & { shape: { start: V2; end: V2 } })[];
  for (const [i, a] of lines.entries()) for (const b of lines.slice(i + 1)) {
    if (a.by !== b.by || turn(a.shape, b.shape) > 1e-6 || Math.abs(len(sub(a.shape.start, a.shape.end)) - len(sub(b.shape.start, b.shape.end))) > EPS) continue;
    const [m, p, q] = at(a.shape.end, b.shape.start) ? [a.shape.end, a.shape.start, b.shape.end] : at(a.shape.start, b.shape.end) ? [a.shape.start, a.shape.end, b.shape.start] : at(a.shape.end, b.shape.end) ? [a.shape.end, a.shape.start, b.shape.start] : at(a.shape.start, b.shape.start) ? [a.shape.start, a.shape.end, b.shape.end] : [];
    const c = m && len(sub(p!, q!)) > EPS ? (await model.corners()).find((x) => at(see(x.at), m)) : null;
    if (m && c) out.push({ from: a.from, by: a.by, shape: { type: 'line', start: p!, end: q! }, joint: { from: { vertex: c.vertex }, shape: { type: 'point', at: m } } });
  }
  // Two rounds that meet halfway across an end are one half-turn here. In Onshape they're two, with a corner between them. One edge's round is never as much.
  for (const c of out.slice()) {
    const l = c.shape;
    if (l.type !== 'arc' || !c.from?.edge || c.joint || len(sub(l.start, l.end)) < 2 * l.radius - EPS) continue;
    const e = (await model.edges()).find((x) => x.select === c.from.edge), f = e?.faces.find((x) => x.surface === 'cylinder' && model.features.some((y) => y.id === madeBy(x.key) && y.type === 'fillet'));
    if (!f || !e) continue;
    out.push({ from: c.from, by: c.by, of: c.of, back: c.back, seam: l, shape: { type: 'point', at: see(e.midpoint) } });
  }
  for (const c of await model.corners()) out.push({ from: { vertex: c.vertex }, by: steps(c.vertex?.faces ?? []), of: every(c.vertex?.faces ?? []), back: named(c.vertex?.faces ?? []), shape: { type: 'point', at: see(c.at) } });
  return out;
}

/** Part of a circle is as good as all of it. */
export const alike = (a: Shape, b: Shape) => (a.type === b.type || ('radius' in a && 'radius' in b)) && (a.type === 'point' ? at(a.at, (b as typeof a).at) : a.type === 'line' ? off((b as typeof a).start, a) < EPS && off((b as typeof a).end, a) < EPS : at(a.center, (b as typeof a).center) && same(a.radius, (b as typeof a).radius));

/** How far off things may be in a sketch that Onshape has kept at an older size. */
const OLDER = [0.05, 0.25, 0.6, 1.5];

/**
 * The one thing outside that these constraints can all be about, or null where it's none, or any of several. Onshape draws
 * a sketch as it was last edited, so where nothing's just there but it's known what made it, it's what is nearest.
 * `later`: something after `by` has changed it, and so may have had a hand in it here.
 */
export function linkFor(every: Candidate[], uses: Use[], kind: number | null, by: number | null, later = false): (Link & { fixed?: Candidate['fixed']; near?: boolean; /** Settled by more than its nearness. */ held?: boolean }) | null {
  const faces = kind === 2 ? every.filter((c) => c.face) : [];
  if (faces.length && by === null) return exactly(faces.map((c) => ({ ...c, face: false })), uses, 1, null, EPS);
  if (faces.length && by !== null) {
    const own = faces.filter((c) => c.by === by || (later && c.back?.includes(by))).map((c) => ({ ...c, face: false })), one = exactly(own, uses, 1, by, EPS), near = one ? null : nearest(own, uses);
    if (one || near) return one ?? { ...near!, near: true };
  }
  const all = every.filter((c) => !c.joint && !c.face), its = (c: Candidate) => c.by === by || (later && !!c.back?.includes(by!));
  if (kind === 1 && by !== null && uses.length && uses.every((u) => u.type === 'MIDPOINT' && u.own[0]?.type === 'point')) {
    const p = (uses[0].own[0] as { at: V2 }).at;
    const from = (c: Candidate) => { const l = c.shape as { start: V2; end: V2 }; return sub(p, [(l.start[0] + l.end[0]) / 2, (l.start[1] + l.end[1]) / 2]); }, far = (c: Candidate) => len(from(c));
    const own = every.filter((c) => its(c) && c.shape.type === 'line').sort((a, b) => far(a) - far(b));
    // An end that two rounds have used up between them is halfway along the one they are here.
    const met = own.length && far(own[0]) < EPS ? undefined : every.find((c) => c.seam && c.shape.type === 'point' && at(c.shape.at, p));
    if (met) return { from: met.from, shape: met.shape, seam: met.seam };
    // Mostly one size has changed since, so what's straight along from it comes first. It has to be the nearest by far.
    for (const l of [own.filter((c) => from(c).some((x) => Math.abs(x) < EPS)), own]) {
      const [one] = l, d = one ? far(one) : 0;
      if (one && l.every((c) => (alike(c.shape, one.shape) && Math.abs(far(c) - d) < EPS) || far(c) > Math.max(1.2 * d, d + EPS))) return { ...(one.joint ?? { from: one.from, shape: one.shape }), ...(d > EPS ? { near: true } : {}) };
    }
  }
  const exact = exactly(all, uses, kind, by, EPS);
  if (exact || kind === null) return exact;
  // How far something is above or beside a corner is all the same for every corner at that height, so it's the one nearest to it.
  const level = (u: Use) => u.type === 'DISTANCE' && u.value !== undefined && (u.own[0]?.type === 'line' || (u.own[0]?.type === 'point' && ['VERTICAL', 'HORIZONTAL'].includes(u.direction ?? '')));
  if (kind === 0 && uses.length && uses.every(level)) {
    const o = uses[0].own[0] as Json, m: V2 = o.at ?? [(o.start[0] + o.end[0]) / 2, (o.start[1] + o.end[1]) / 2];
    const at = all.filter((c) => c.shape.type === 'point' && c.from?.vertex && uses.every((u) => fits(c.shape, u, EPS))), own_ = by === null ? [] : at.filter(its);
    const [one] = (own_.length ? own_ : at).sort((a, b) => len(sub((a.shape as { at: V2 }).at, m)) - len(sub((b.shape as { at: V2 }).at, m)));
    if (one) return { from: one.from, shape: one.shape, near: true, held: true };
  }
  if (by === null) return exact;
  const own = all.filter(its);
  for (const e of OLDER) {
    if (!own.some((c) => uses.every((u) => fits(c.shape, u, e)))) continue;
    const one = exactly(own, uses, kind, by, e);
    if (one) return { ...one, near: true };
    break;
  }
  const right = (c: Candidate) => (kind === 0 ? c.shape.type === 'point' : c.shape.type !== 'point');
  // What a later feature had a hand in may still be this one's: its faces may have been joined to others here.
  const one = nearest(own.filter(right), uses) ?? nearest(all.filter((c) => c.of?.includes(by) && right(c)), uses);
  return one && { ...one, near: true };
}
/**
 * What's meant where Onshape itself no longer names it: the drawing is kept at an older size, and it's the corner that is
 * nearest, if none other is about as near.
 */
export function cornerNear(every: Candidate[], uses: Use[]): (Link & { near: true }) | null {
  if (!uses.length || !uses.every((u) => u.type === 'COINCIDENT' && u.own[0]?.type === 'point')) return null;
  const one = nearest(every.filter((c) => c.from?.vertex), uses);
  return one && { ...one, near: true };
}
/** How far something is from being what a constraint means. What goes the wrong way isn't it at any distance. */
function farFrom(c: Shape, u: Use): number {
  const [a] = u.own, p = a && middle(a), q = middle(c);
  if (!a || (u.lines && c.type !== 'line')) return Infinity;
  if (u.about) {
    if (c.type !== 'line' || !u.own[1]) return Infinity;
    const [m, n] = u.own.map((x) => (x.type === 'line' ? ([(x.start[0] + x.end[0]) / 2, (x.start[1] + x.end[1]) / 2] as V2) : middle(x)!));
    return len(sub(across(m, c), n));
  }
  const toLine = (x: V2, l: { start: V2; end: V2 }) => { const d = sub(l.end, l.start), v = sub(x, l.start), t = Math.max(0, Math.min(1, (d[0] * v[0] + d[1] * v[1]) / (d[0] ** 2 + d[1] ** 2 || 1))); return len(sub(v, [d[0] * t, d[1] * t])); };
  switch (u.type) {
    case 'MIDPOINT': return a.type === 'point' && c.type === 'line' ? len(sub(a.at, [(c.start[0] + c.end[0]) / 2, (c.start[1] + c.end[1]) / 2])) : Infinity;
    case 'COINCIDENT': return a.type === 'point' ? (c.type === 'point' ? len(sub(a.at, c.at)) : c.type === 'line' ? toLine(a.at, c) : Math.abs(len(sub(a.at, c.center)) - c.radius)) : a.type === 'line' && c.type === 'line' && turn(a, c) < 1e-6 ? toLine(a.start, c) : Infinity;
    case 'CONCENTRIC': return p && q ? len(sub(p, q)) : Infinity;
    case 'HORIZONTAL': case 'VERTICAL': return p && c.type === 'point' ? Math.abs(p[u.type === 'HORIZONTAL' ? 1 : 0] - c.at[u.type === 'HORIZONTAL' ? 1 : 0]) : Infinity;
    case 'DISTANCE': {
      const way = p && q && a.type === 'point' && c.type === 'point' ? ({ HORIZONTAL: 0, VERTICAL: 1 } as Record<string, number>)[u.direction ?? ''] : undefined;
      const d = u.value === undefined ? NaN : Math.abs((way === undefined ? apart(a, c) : Math.abs(p![way] - q![way])) - Math.abs(u.value));
      return Number.isFinite(d) ? d : Infinity;
    }
    default: return fits(c, u, 1e-3) ? 0 : Infinity;
  }
}
/** How far something is off all that's said of it. */
export const offBy = (c: Shape, uses: Use[]) => uses.reduce((n, u) => n + farFrom(c, u), 0);
/** What is nearest to all of these, if nothing else is about as near. */
function nearest(all: Candidate[], uses: Use[]): Link | null {
  const far = all.map((c) => ({ c, d: offBy(c.shape, uses) })).filter((x) => x.d < Infinity).sort((a, b) => a.d - b.d), [one] = far;
  if (!one) return null;
  const says = (u: Use, way: string, size: string) => u.type === way || (u.type === 'DISTANCE' && u.direction === size && u.own[0]?.type === 'point');
  const level = uses.every((u) => says(u, 'HORIZONTAL', 'VERTICAL')) ? 1 : uses.every((u) => says(u, 'VERTICAL', 'HORIZONTAL')) ? 0 : null;
  const first = pick(far, level);
  if (first) return first;
  // Mostly one size has changed since, so of points that are about as near, the one straight along from it is meant.
  const p = uses.length === 1 && ['COINCIDENT', 'CONCENTRIC'].includes(uses[0].type) ? middle(uses[0].own[0]) : null;
  return p && one.c.shape.type === 'point' ? pick(far.filter(({ c }) => c.shape.type === 'point' && sub(c.shape.at, p).some((x) => Math.abs(x) < EPS)), null) : null;
}
function pick(far: { c: Candidate; d: number }[], level: 0 | 1 | null): Link | null {
  const [one] = far;
  if (!one) return null;
  const as = (c: Shape) => alike(c, one.c.shape) || (level !== null && c.type === 'point' && one.c.shape.type === 'point' && same(c.at[level], one.c.shape.at[level]));
  return far.every((x) => as(x.c.shape) || x.d > Math.max(1.5 * one.d, one.d + 0.05)) ? { from: one.c.from, shape: one.c.shape, ...(one.c.cut ? { cut: true } : {}), ...(one.c.seam ? { seam: one.c.seam } : {}) } : null;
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
  if (left.every((c) => alike(c.shape, first.shape))) return first;
  // Whichever of several lines that are level with each other, or circles round one middle, it is, it holds the same.
  const only = (...types: string[]) => uses.every((u) => types.includes(u.type)), one = middle(first.shape);
  if (only('PARALLEL', 'PERPENDICULAR') && left.every((c) => c.shape.type === 'line' && first.shape.type === 'line' && turn(c.shape, first.shape) < 1e-6)) return first;
  return only('CONCENTRIC') && one && left.every((c) => { const p = middle(c.shape); return !!p && at(p, one); }) ? first : null;
}

/** The same, with the sketch's own things moved over by this much. */
export const moveUses = (uses: Use[], [x, y]: V2): Use[] => {
  const m = (p: V2): V2 => [p[0] + x, p[1] + y];
  return uses.map((u) => ({ ...u, own: u.own.map((s) => (s.type === 'point' ? { ...s, at: m(s.at) } : s.type === 'line' ? { ...s, start: m(s.start), end: m(s.end) } : { ...s, center: m(s.center) })) }));
};
