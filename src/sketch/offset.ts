// Onshape's sketch offset: a copy of a chain of lines and arcs, or of a circle, a set distance to one side. Each copy runs
// alongside its original, its corners meet where the copies cross, and where the original turns smoothly the copy does too.
//
// Splines and ellipses go along too, but the offset of one isn't a spline or an ellipse: it's a spline fitted to it, never
// further off than OFFSET_TOL. No constraint can say that, so the app makes such an offset again whenever its original changes.
import { crossesItself, type Con, type Ent, type V2 } from './geometry';
import { bendAt, curveOf, fitted, isElliptic, nearestOn, OFFSET_TOL, roundSpots, roundThrough, splineAt, type Curve, type Shape } from './curves';
import type { Following, Tie } from './links';

/** One curve of a chain, and whether the chain runs along it backwards, from its end to its start. */
export interface Link { e: Ent; rev: boolean }
export interface Chain { links: Link[]; closed: boolean }

const TAU = Math.PI * 2;
const sub = (a: V2, b: V2): V2 => [a[0] - b[0], a[1] - b[1]];
const len = (a: V2) => Math.hypot(a[0], a[1]);
const unit = (a: V2): V2 => { const l = len(a) || 1; return [a[0] / l, a[1] / l]; };
const left = (u: V2): V2 => [-u[1], u[0]];
const cross = (a: V2, b: V2) => a[0] * b[1] - a[1] * b[0];
const dot = (a: V2, b: V2) => a[0] * b[0] + a[1] * b[1];
const along = (p: V2, u: V2, t: number): V2 => [p[0] + u[0] * t, p[1] + u[1] * t];
const angle = (c: V2, p: V2) => Math.atan2(p[1] - c[1], p[0] - c[0]);
const ccw = (from: number, to: number) => (((to - from) % TAU) + TAU) % TAU;

/** Whether a curve's offset has to be fitted. */
export const isFree = (e: { type: string }) => e.type === 'spline' || e.type === 'ellipse' || e.type === 'elliptical_arc';
const startOf = (e: Ent): V2 => (e.type === 'spline' ? e.points![0] : e.start!);
const endOf = (e: Ent): V2 => (e.type === 'spline' ? e.points![e.points!.length - 1] : e.end!);
/** Where a link starts and ends, the way the chain runs. */
export const fromOf = (l: Link): V2 => (l.rev ? endOf(l.e) : startOf(l.e));
export const toOf = (l: Link): V2 => (l.rev ? startOf(l.e) : endOf(l.e));
/** The ends' names, the way the chain runs. */
export const fromRef = (l: Link) => `${l.e.id}.${l.rev ? 'end' : 'start'}`;
export const toRef = (l: Link) => `${l.e.id}.${l.rev ? 'start' : 'end'}`;

/** The direction a link runs at a point on it. */
function heading(l: Link, p: V2): V2 {
  if (l.e.type === 'line') return unit(l.rev ? sub(l.e.start!, l.e.end!) : sub(l.e.end!, l.e.start!));
  if (isFree(l.e)) {
    const c = curveOf(l.e)!, d = unit(c.at(nearestOn(c, p).t).d);
    return l.rev ? [-d[0], -d[1]] : d;
  }
  const r = unit(sub(p, l.e.center!));
  // An arc runs counter-clockwise, which is to the left of the way out from its center.
  return l.rev ? [r[1], -r[0]] : [-r[1], r[0]];
}

/**
 * The lines and arcs among `ents` put into chains, each running end to end: a closed loop, or an open run. A circle is a
 * chain on its own. Curves that branch, where three meet at a point, end a run there.
 */
export function chainsOf(ents: Ent[], tol: number): Chain[] {
  const same = (a: V2, b: V2) => len(sub(a, b)) < tol;
  const round = (e: Ent) => e.type === 'circle' || e.type === 'ellipse' || (e.type === 'spline' && !!e.points && same(startOf(e), endOf(e)));
  const curves = ents.filter((e) => !round(e) && (e.type === 'line' || e.type === 'arc' || e.type === 'elliptical_arc' || (e.type === 'spline' && !!e.points)));
  const used = new Set<number>();
  const at = (p: V2, not: number) => curves.filter((e) => e.id !== not && !used.has(e.id) && (same(startOf(e), p) || same(endOf(e), p)));
  const meeting = (p: V2) => curves.filter((e) => same(startOf(e), p) || same(endOf(e), p)).length;
  const out: Chain[] = ents.filter(round).map((e) => ({ links: [{ e, rev: false }], closed: true }));
  for (const first of curves) {
    if (used.has(first.id)) continue;
    used.add(first.id);
    const links: Link[] = [{ e: first, rev: false }];
    // Onward from its end, then back from its start.
    for (;;) {
      const p = toOf(links[links.length - 1]);
      const next = meeting(p) === 2 ? at(p, links[links.length - 1].e.id)[0] : undefined;
      if (!next) break;
      used.add(next.id);
      links.push({ e: next, rev: !same(startOf(next), p) });
    }
    for (;;) {
      const p = fromOf(links[0]);
      const prev = meeting(p) === 2 ? at(p, links[0].e.id)[0] : undefined;
      if (!prev) break;
      used.add(prev.id);
      links.unshift({ e: prev, rev: same(startOf(prev), p) });
    }
    const closed = links.length > 1 && same(toOf(links[links.length - 1]), fromOf(links[0]));
    out.push({ links, closed });
  }
  return out;
}

/** The nearest point on a link to `p`, and which side of it `p` is: positive on the left, the way the chain runs. */
function sideOf(l: Link, p: V2): { d: number; signed: number } {
  const e = l.e;
  if (e.type === 'line') {
    const a = e.start!, b = e.end!;
    const u = sub(b, a);
    const t = Math.max(0, Math.min(1, dot(sub(p, a), u) / (dot(u, u) || 1)));
    const q = along(a, u, t);
    const d = len(sub(p, q));
    const s = Math.sign(cross(u, sub(p, a))) * (l.rev ? -1 : 1);
    return { d, signed: d * (s || 1) };
  }
  if (isFree(e)) {
    const c = curveOf(e)!, near = nearestOn(c, p), d = len(sub(p, near.p));
    return { d, signed: d * (Math.sign(cross(c.at(near.t).d, sub(p, near.p))) * (l.rev ? -1 : 1) || 1) };
  }
  const c = e.center!, r = e.radius!;
  let d = Math.abs(len(sub(p, c)) - r);
  if (e.type === 'arc') {
    const a0 = angle(c, e.start!), a1 = angle(c, e.end!);
    if (ccw(a0, angle(c, p)) > ccw(a0, a1)) d = Math.min(len(sub(p, e.start!)), len(sub(p, e.end!)));
  }
  // Inside is to the left of an arc running counter-clockwise.
  const inside = len(sub(p, c)) < r;
  return { d, signed: d * ((inside ? 1 : -1) * (l.rev ? -1 : 1)) };
}

/** How far from the chains a point is, and to which side, from the curve it's nearest. */
export function offsetAt(chains: Chain[], p: V2): number {
  let best = { d: Infinity, signed: 0 };
  for (const c of chains) for (const l of c.links) {
    const s = sideOf(l, p);
    if (s.d < best.d) best = s;
  }
  return best.signed;
}

/** A link's copy as a whole line or circle, `d` to its left. */
type Carrier = { kind: 'line'; p: V2; u: V2 } | { kind: 'circle'; c: V2; r: number };
function carrier(l: Link, d: number): Carrier | null {
  const e = l.e;
  if (e.type === 'line') {
    const u = unit(l.rev ? sub(e.start!, e.end!) : sub(e.end!, e.start!));
    return { kind: 'line', p: along(fromOf(l), left(u), d), u };
  }
  const r = e.type === 'circle' || !l.rev ? e.radius! - d : e.radius! + d;
  return r > 1e-9 ? { kind: 'circle', c: e.center!, r } : null;
}

function meet(a: Carrier, b: Carrier): V2[] {
  if (a.kind === 'line' && b.kind === 'line') {
    const det = cross(a.u, b.u);
    if (Math.abs(det) < 1e-12) return [];
    const t = cross(sub(b.p, a.p), b.u) / det;
    return [along(a.p, a.u, t)];
  }
  if (a.kind === 'circle' && b.kind === 'circle') {
    const d = len(sub(b.c, a.c));
    if (d < 1e-12 || d > a.r + b.r + 1e-9 || d < Math.abs(a.r - b.r) - 1e-9) return [];
    const x = (d * d + a.r * a.r - b.r * b.r) / (2 * d);
    const h = Math.sqrt(Math.max(0, a.r * a.r - x * x));
    const u = unit(sub(b.c, a.c));
    const base = along(a.c, u, x);
    return [along(base, left(u), h), along(base, left(u), -h)];
  }
  const line = (a.kind === 'line' ? a : b) as Extract<Carrier, { kind: 'line' }>;
  const circ = (a.kind === 'circle' ? a : b) as Extract<Carrier, { kind: 'circle' }>;
  const t0 = dot(sub(circ.c, line.p), line.u);
  const foot = along(line.p, line.u, t0);
  const h2 = circ.r * circ.r - len(sub(foot, circ.c)) ** 2;
  if (h2 < -1e-9) return [];
  const h = Math.sqrt(Math.max(0, h2));
  return [along(foot, line.u, h), along(foot, line.u, -h)];
}

/** Where two links meet, and whether the chain turns smoothly there or makes a corner. */
export function smoothAt(a: Link, b: Link): boolean {
  const p = toOf(a);
  const ha = heading(a, p), hb = heading(b, p);
  return Math.abs(cross(ha, hb)) < 1e-6 && dot(ha, hb) > 0;
}

/** A free-form link's true offset, by its own parameter, going its own way. Beyond its ends it goes on as the curve would. */
function beside(l: Link, d: number) {
  const c = curveOf(l.e)!, by = l.rev ? -d : d;
  const at = (t: number) => {
    const { p, d: v } = c.at(t), left_ = left(unit(v)), slow = 1 - by * bendAt(c, t);
    return { p: along(p, left_, by), d: [v[0] * slow, v[1] * slow] as V2 };
  };
  return { c, by, at };
}

/** Where a free-form copy meets the one next to it, from where both would end by themselves, as the parameter on it and on the other if that's one too. */
function meetFree(f: ReturnType<typeof beside>, t: number, other: Carrier | { free: ReturnType<typeof beside>; t: number }): { t: number; s: number; p: V2 } | null {
  let s = 'free' in other ? other.t : 0;
  for (let i = 0; i < 60; i++) {
    const a = f.at(t);
    let step: number, back = 0, miss: number;
    if ('free' in other) {
      const b = other.free.at(s), gap = sub(b.p, a.p), det = cross(a.d, b.d);
      miss = len(gap);
      if (Math.abs(det) < 1e-9 * len(a.d) * len(b.d)) return null;
      step = cross(gap, b.d) / det;
      back = cross(gap, a.d) / det;
    } else {
      const off = other.kind === 'line' ? cross(other.u, sub(a.p, other.p)) : len(sub(a.p, other.c)) - other.r;
      const rate = other.kind === 'line' ? cross(other.u, a.d) : dot(unit(sub(a.p, other.c)), a.d);
      miss = Math.abs(off);
      if (Math.abs(rate) < 1e-9 * len(a.d)) return null;
      step = -off / rate;
    }
    if (miss < 1e-12) return { t, s, p: a.p };
    // Not in leaps: the first place they meet is the one wanted.
    const most = (f.c.t1 - f.c.t0) * 0.1, least = 'free' in other ? (other.free.c.t1 - other.free.c.t0) * 0.1 : 1;
    const k = Math.min(1, most / Math.max(1e-300, Math.abs(step)), least / Math.max(1e-300, Math.abs(back)));
    t += step * k;
    s += back * k;
    if (i === 59 && miss < 1e-9) return { t, s, p: a.p };
  }
  return null;
}

/** The spline that stands in for a free-form copy between two parameters, or why there's none. `like` is the copy as it was. */
function standIn(l: Link, d: number, a: number, b: number, whole: boolean, like?: Ent): Omit<Ent, 'id'> | string {
  const { c, by, at } = beside(l, d), n = c.steps * 4;
  let tightest = 0;
  for (let i = 0; i <= n; i++) tightest = Math.max(tightest, bendAt(c, a + ((b - a) * i) / n) * by);
  const FOLDS = 'That offset is too big for this shape: ';
  if (tightest > 0.995) return `${FOLDS}where the curve bends tightest, to a radius of ${Number((Math.abs(by) / tightest).toFixed(2))}, it would fold over itself.`;
  const between = (list: number[]) => [a, ...list.filter((t, i, all) => t > a + (b - a) * 1e-4 && t < b - (b - a) * 1e-4 && t !== all[i - 1]), b];
  const first = Math.ceil((a * 8) / TAU);
  const own = isElliptic(l.e) ? Array.from({ length: 17 }, (_, i) => ((first + i) * TAU) / 8) : (l.e.knots as number[] ?? []);
  let breaks = between(own);
  // The same number of points as before, if that still does, so whatever is on them stays on them.
  const was = like?.type === 'spline' && like.degree === 3 && Array.isArray(like.knots) ? (whole ? roundSpots(like.knots) : (like.knots as number[]).slice(3, -3)) : null;
  const made = (s: Shape): Omit<Ent, 'id'> => {
    if (!whole) return { type: 'spline', ...s };
    const u = s.knots.slice(3, -3);
    return { type: 'spline', ...roundThrough(u, u.map((t) => splineAt(s, t).p)) };
  };
  if (was && was.length > 2) {
    const from = was[0], to = was[was.length - 1], kept = was.map((t) => a + ((t - from) * (b - a)) / (to - from));
    kept[kept.length - 1] = b;
    const s = fitted(at, kept, whole, OFFSET_TOL);
    if (s?.points.length === kept.length + 2) return made(s);
  }
  if (breaks.length < 4) breaks = [0, 1, 2, 3].map((i) => (i === 3 ? b : a + ((b - a) * i) / 3));
  const s = fitted(at, breaks, whole, OFFSET_TOL);
  return s ? made(s) : `${FOLDS}no smooth curve follows it closely enough there.`;
}

/** One copy: the curve it copies, the new curve with its ends in the original's own order, and how its ends were found. */
export interface OffsetPiece { link: Link; ent: Omit<Ent, 'id'> }

/**
 * The copies of a chain `d` to its left (negative is to the right), or why there can't be. Corners meet where the copies
 * cross, nearest where the corner would have moved to.
 */
export function offsetChain(chain: Chain, d: number, like: (Ent | undefined)[] = []): OffsetPiece[] | string {
  const { links, closed } = chain;
  if (isFree(links[0].e) && links.length === 1 && closed) {
    const { t0, t1 } = curveOf(links[0].e)!, ent = standIn(links[0], d, t0, t1, true, like[0]);
    if (typeof ent === 'string') return ent;
    const out = [{ link: links[0], ent }];
    return foldsOver(chain, out) ?? out;
  }
  const free = links.map((l) => (isFree(l.e) ? beside(l, d) : null));
  const carriers = links.map((l, i) => (free[i] ? null : carrier(l, d)));
  if (carriers.some((c, i) => !c && !free[i])) return 'That offset is bigger than an arc’s radius, so the arc would vanish.';
  const n = links.length;
  if (links[0].e.type === 'circle') {
    const c = carriers[0] as Extract<Carrier, { kind: 'circle' }>;
    return [{ link: links[0], ent: { type: 'circle', center: [...c.c] as V2, radius: c.r } }];
  }
  const pointOn = (i: number, p: V2): V2 => {
    const l = links[i];
    return along(p, left(heading(l, p)), d);
  };
  // Where each copy starts and ends, the way the chain runs.
  const starts: V2[] = links.map((l, i) => pointOn(i, fromOf(l)));
  const ends: V2[] = links.map((l, i) => pointOn(i, toOf(l)));
  // And for a free-form one, from which of its parameters to which, its own way round.
  const cuts = free.map((f) => (f ? [f.c.t0, f.c.t1] : [0, 0]));
  const APART = 'The copies at a corner don’t meet at that distance.';
  for (let i = 0; i < (closed ? n : n - 1); i++) {
    const j = (i + 1) % n;
    if (smoothAt(links[i], links[j])) continue;
    if (free[i] || free[j]) {
      const outEnd = links[i].rev ? 0 : 1, inEnd = links[j].rev ? 1 : 0, f = free[i], g = free[j];
      const met = f ? meetFree(f, cuts[i][outEnd], g ? { free: g, t: cuts[j][inEnd] } : carriers[j]!) : meetFree(g!, cuts[j][inEnd], carriers[i]!);
      if (!met || len(sub(met.p, ends[i])) > 20 * Math.abs(d)) return APART;
      if (f) cuts[i][outEnd] = met.t;
      if (g) cuts[j][inEnd] = f ? met.s : met.t;
      ends[i] = starts[j] = met.p;
      continue;
    }
    const near = ends[i], near2 = starts[j];
    const goal: V2 = [(near[0] + near2[0]) / 2, (near[1] + near2[1]) / 2];
    const hits = meet(carriers[i]!, carriers[j]!);
    if (!hits.length) return APART;
    const p = hits.reduce((best, h) => (len(sub(h, goal)) < len(sub(best, goal)) ? h : best));
    ends[i] = p;
    starts[j] = p;
  }
  const out: OffsetPiece[] = [];
  for (let i = 0; i < n; i++) {
    const l = links[i];
    const [s, t] = l.rev ? [ends[i], starts[i]] : [starts[i], ends[i]];
    if (free[i]) {
      const [a, b] = cuts[i], whole = free[i]!.c.t1 - free[i]!.c.t0;
      if (b - a <= 1e-6 * whole) return 'That offset is too big for this shape: a side would turn inside out.';
      const ent = standIn(l, d, a, b, false, like[i]);
      if (typeof ent === 'string') return ent;
      ent.points![0] = [...s];
      ent.points![ent.points!.length - 1] = [...t];
      out.push({ link: l, ent });
      continue;
    }
    if (l.e.type === 'line') {
      // A copy that would run backwards has been squeezed out of existence.
      const was = sub(l.e.end!, l.e.start!);
      if (dot(sub(t, s), was) <= 1e-9) return 'That offset is too big for this shape: a side would turn inside out.';
      out.push({ link: l, ent: { type: 'line', start: s, end: t } });
    } else {
      const c = carriers[i] as Extract<Carrier, { kind: 'circle' }>;
      const sweep = ccw(angle(l.e.center!, l.e.start!), angle(l.e.center!, l.e.end!));
      const now = ccw(angle(c.c, s), angle(c.c, t));
      if (Math.abs(now - sweep) > Math.PI) return 'That offset is too big for this shape: an arc would turn inside out.';
      out.push({ link: l, ent: { type: 'arc', center: [...c.c] as V2, radius: c.r, start: s, end: t } });
    }
  }
  return (free.some(Boolean) && foldsOver(chain, out)) || out;
}

/** Why the copies can't be, where they'd run across each other and the originals don't. */
function foldsOver(chain: Chain, pieces: OffsetPiece[]): string | null {
  const run = (list: { e: Ent; rev: boolean }[]) => crossesItself(list.map(({ e, rev }) => ({ e, rev })), chain.closed);
  return run(pieces.map((p) => ({ e: p.ent as Ent, rev: p.link.rev }))) && !run(chain.links) ? 'That offset is too big for this shape: the copy would run across itself.' : null;
}

/** New ids, as the sketch hands them out. */
export interface Ids { ent(): number; con(): number }
/** What a tool adds to a sketch: curves, constraints, and the links that keep them together out of sight. */
export interface Built { ents: Ent[]; cons: Con[]; helpers: Record<string, number[]>; hidden: number[]; ties: Tie[]; lead: number | null; following?: Record<string, Following>; copies?: [number, number][] }

/**
 * Offsets chains as constraints, so the copies follow their originals: each copy runs parallel or concentric to its
 * original at the distance, every distance the one shown first. Corners join where they meet. Where the chain turns
 * smoothly, both copies end on a hidden line out from the arc's center, which a plain join can't do without saying the
 * same thing twice.
 */
export function offsetBuild(chains: Chain[], d: number, ids: Ids): Built | string {
  const out: Built = { ents: [], cons: [], helpers: {}, hidden: [], ties: [], lead: null };
  const con = (c: Omit<Con, 'id'>, hide = true) => {
    const made = { ...c, id: ids.con() } as Con;
    out.cons.push(made);
    if (hide) out.hidden.push(made.id);
    return made.id;
  };
  const distances: number[] = [];
  for (const chain of chains) {
    const pieces = offsetChain(chain, d);
    if (typeof pieces === 'string') return pieces;
    if (chain.links.some((l) => isFree(l.e))) {
      followBuild(chain, pieces, d, ids, out);
      continue;
    }
    const made = pieces.map((p) => {
      const e = { ...p.ent, id: ids.ent() } as Ent;
      // A part's edge comes in as construction, but its offset is what was wanted to draw with.
      if (p.link.e.construction && !p.link.e.projected) e.construction = true;
      out.ents.push(e);
      return e;
    });
    // Ends of each copy the way the chain runs.
    const from = (i: number) => `${made[i].id}.${pieces[i].link.rev ? 'end' : 'start'}`;
    const to = (i: number) => `${made[i].id}.${pieces[i].link.rev ? 'start' : 'end'}`;
    pieces.forEach((p, i) => {
      const o = p.link.e, e = made[i];
      if (o.type === 'line') con({ type: 'parallel', a: `${e.id}`, b: `${o.id}` });
      else con({ type: 'concentric', a: `${e.id}`, b: `${o.id}` });
      distances.push(con({ type: 'distance', a: o.type === 'circle' ? `${o.id}` : `${o.id}.start`, b: `${e.id}`, value: Math.abs(d) }));
    });
    const n = pieces.length;
    for (let i = 0; i < (chain.closed && n > 1 ? n : n - 1); i++) {
      const j = (i + 1) % n;
      const a = chain.links[i], b = chain.links[j];
      if (!smoothAt(a, b)) {
        con({ type: 'coincident', a: to(i), b: from(j) }, false);
        continue;
      }
      const arc = a.e.type === 'arc' ? a.e : b.e.type === 'arc' ? b.e : null;
      const corner = toOf(a);
      const h = ids.ent();
      out.helpers[String(h)] = [made[i].id, made[j].id];
      if (arc) {
        out.ents.push({ id: h, type: 'line', start: [...arc.center!] as V2, end: [...corner] as V2, construction: true });
        con({ type: 'coincident', a: `${h}.start`, b: `${arc.id}.center` });
        con({ type: 'coincident', a: `${h}.end`, b: toRef(a) });
        con({ type: 'coincident', a: to(i), b: `${h}` });
      } else {
        // Two lines running straight on: the line across them at the joint, out to where the copy ends.
        const end = toOf({ e: made[i], rev: a.rev });
        out.ents.push({ id: h, type: 'line', start: [...corner] as V2, end: [...end] as V2, construction: true });
        con({ type: 'coincident', a: `${h}.start`, b: toRef(a) });
        con({ type: 'perpendicular', a: `${h}`, b: `${a.e.id}` });
        con({ type: 'coincident', a: `${h}.end`, b: to(i) });
      }
      con({ type: 'coincident', a: from(j), b: `${h}` });
    }
    // An open run's two ends stay square across from the original's.
    if (!chain.closed && chain.links[0].e.type !== 'circle') {
      for (const [i, end] of [[0, 'from'], [n - 1, 'to']] as const) {
        const l = chain.links[i];
        const ref = end === 'from' ? fromRef(l) : toRef(l);
        const there = end === 'from' ? fromOf(l) : toOf(l);
        const copyRef = end === 'from' ? from(i) : to(i);
        const copyAt = end === 'from' ? fromOf({ e: made[i], rev: l.rev }) : toOf({ e: made[i], rev: l.rev });
        const h = ids.ent();
        out.helpers[String(h)] = [made[i].id];
        if (l.e.type === 'arc') {
          out.ents.push({ id: h, type: 'line', start: [...l.e.center!] as V2, end: [...there] as V2, construction: true });
          con({ type: 'coincident', a: `${h}.start`, b: `${l.e.id}.center` });
          con({ type: 'coincident', a: `${h}.end`, b: ref });
          con({ type: 'coincident', a: copyRef, b: `${h}` });
        } else {
          out.ents.push({ id: h, type: 'line', start: [...there] as V2, end: [...copyAt] as V2, construction: true });
          con({ type: 'coincident', a: `${h}.start`, b: ref });
          con({ type: 'perpendicular', a: `${h}`, b: `${l.e.id}` });
          con({ type: 'coincident', a: `${h}.end`, b: copyRef });
        }
      }
    }
  }
  if (distances.length) {
    out.lead ??= distances[0];
    out.hidden = out.hidden.filter((id) => id !== distances[0]);
    const hold = [...new Set(chains.filter((c) => !c.links.some((l) => isFree(l.e))).flatMap((c) => c.links.map((l) => l.e.id)))];
    out.ties.push({ lead: distances[0], follow: distances.slice(1).map((id) => [id, 1]), hold });
  }
  return out;
}

/** What holds a copy where the app put it, by what each fix holds. One that's `round` has its end on its start already. */
export function heldBy(e: Ent, round = false): [string, number[]][] {
  if (e.type === 'line') return [[`${e.id}`, [...e.start!, ...e.end!]]];
  if (e.type === 'arc') return [[`${e.id}`, [...e.center!, e.radius!, ...e.start!, ...e.end!]]];
  const last = e.points!.length - 1;
  return e.points!.slice(0, round ? -1 : undefined).map((p: V2, i: number): [string, number[]] => [`${e.id}.${i === 0 ? 'start' : i === last ? 'end' : `p${i}`}`, [...p]]);
}

/** The line its distance is measured along: straight across from the middle of the first free-form curve of a chain. */
export function acrossOf(chain: Chain, d: number): [V2, V2] {
  const l = chain.links.find((x) => isFree(x.e))!, c: Curve = curveOf(l.e)!, { p, d: v } = c.at((c.t0 + c.t1) / 2), u = left(unit(v));
  return [p, along(p, u, l.rev ? -d : d)];
}
export const turnOf = ([a, b]: [V2, V2]) => (Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI;

/**
 * An offset with a free-form curve in it. Its copies are fixed where they belong, and the distance is the length of a
 * hidden line across, which nothing else hangs on: a solver that knows nothing of the offset can't pull the copy out of shape.
 */
function followBuild(chain: Chain, pieces: OffsetPiece[], d: number, ids: Ids, out: Built) {
  const con = (c: Omit<Con, 'id'>) => { const made = { ...c, id: ids.con() } as Con; out.cons.push(made); out.hidden.push(made.id); return made.id; };
  const made = pieces.map((p) => ({ ...p.ent, id: ids.ent(), ...(p.link.e.construction && !p.link.e.projected ? { construction: true } : {}) }) as Ent);
  out.ents.push(...made);
  for (const e of made) for (const [what, at] of heldBy(e, chain.closed && made.length === 1)) con({ type: 'fix', what, at });
  const line = ids.ent(), across = acrossOf(chain, d);
  out.ents.push({ id: line, type: 'line', start: across[0], end: across[1], construction: true });
  out.helpers[String(line)] = [...new Set([...made.map((e) => e.id), ...chain.links.map((l) => l.e.id)])];
  con({ type: 'fix', what: `${line}.start`, at: [...across[0]] });
  con({ type: 'angle', a: `${line}`, value: turnOf(across) });
  const lead = con({ type: 'distance', a: `${line}`, value: Math.abs(d) });
  out.hidden = out.hidden.filter((id) => id !== lead);
  out.lead ??= lead;
  (out.following ??= {})[String(lead)] = { line, side: d < 0 ? -1 : 1, closed: chain.closed, links: chain.links.map((l, i) => ({ of: l.e.id, rev: l.rev, copy: made[i].id })) };
}
