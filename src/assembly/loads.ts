import { add, cross, dot, quatRotate, scale, sub, type V3 } from '../viewport/math';
import { followed, linksAt, type Mechanism } from './mechanism';

/**
 * What each joint of a mechanism has to give to hold its parts still against gravity, for choosing motors by: N m for one
 * that turns, N for one that slides. Only weights are in it: nothing that speeds up, rubs or touches. Pure, so a test can
 * check it against sums done by hand: scripts/test-torques.mjs. Units are metres, kilograms, seconds and radians.
 */
export const G = 9.81;
/** A weight put on a link, at a place in its frame. */
export interface Payload { link: number; at: V3; mass: number }
export interface LoadCase { /** How gravity pulls, in m/s². */ gravity: V3; payload?: Payload | null }

/** What each joint would have to give if it had to hold what hangs on it alone, up being the way its value grows. */
export function weights(m: Mechanism, q: ArrayLike<number>, { gravity, payload }: LoadCase): number[] {
  const at = linksAt(m, q), axis = m.joints.map((j) => quatRotate(at[j.parent].q, j.axis)), out = new Array<number>(m.joints.length).fill(0);
  const hang = (l: number, c: V3, mass: number) => {
    const p = add(at[l].p, quatRotate(at[l].q, c)), f = scale(gravity, mass);
    for (let i = l - 1; i >= 0; i = m.joints[i].parent - 1) {
      const j = m.joints[i];
      if (j.type === 'revolute') out[i] -= dot(axis[i], cross(sub(p, at[i + 1].p), f));
      if (j.type === 'prismatic') out[i] -= dot(axis[i], f);
    }
  };
  // A link with no part is only there between the two ways a cylindrical mate moves, and weighs nothing.
  m.links.forEach((l, i) => { if (i && l.parts.length) hang(i, l.com, l.mass); });
  if (payload) hang(payload.link, payload.at, payload.mass);
  return out;
}

/** A joint that something has to hold: one of its own, or those that relations couple, held at any one of them. */
export interface Held {
  /** The joint the others go by. */
  lead: number;
  /** Every joint that goes along, the lead among them, and how far each goes for one of the lead's. A pattern's copies aren't in it. */
  joints: { joint: number; ratio: number }[];
  /** What adds up to the lead's load, joints times factors. Several for a pattern's copies that each have a motor of their own. */
  sums: { joint: number; by: number }[][];
}
/** A joint whose load can't be told, and why. */
export interface Untold { joint: number; why: 'loop' | 'several' | 'locked' }

/**
 * Which joints have to be held, and what hangs on each. `open` has the ends of the mates that close a loop and which mates
 * are on one: what the joints on the way round share between them can't be told from their weights alone.
 */
export function heldJoints(m: Mechanism, loops: { a: number; b: number }[] = [], loose: ReadonlySet<string> = new Set()): { held: Held[]; untold: Untold[] } {
  const real = (i: number) => m.joints[i].type !== 'fixed', follow = new Map(m.follows.map((f) => [f.joint, f]));
  const related = new Set(m.follows.filter((f) => f.like === undefined).flatMap((f) => [f.joint, ...f.of.map((x) => x.joint)]));
  const inLoop = new Set<number>(m.joints.flatMap((j, i) => (j.mate && loose.has(j.mate) ? [i] : [])));
  for (const { a, b } of loops) for (let x = a, y = b; x !== y;) { if (x > y) { inLoop.add(x - 1); x = m.joints[x - 1].parent; } else { inLoop.add(y - 1); y = m.joints[y - 1].parent; } }
  const held: Held[] = [], untold: Untold[] = [];
  m.joints.forEach((_, lead) => {
    if (!real(lead) || follow.has(lead)) return;
    const along = m.follows.flatMap((f) => { const r = f.of.find((x) => x.joint === lead)?.ratio; return r ? [{ f, ratio: r }] : []; });
    const joints = [{ joint: lead, ratio: 1 }, ...along.filter((x) => x.f.like === undefined).map((x) => ({ joint: x.f.joint, ratio: x.ratio }))];
    // Copies of a joint nothing couples have motors of their own, such as the legs of a table. Those of gears are held by the same one.
    const own = (x: (typeof along)[number]) => x.f.like !== undefined && !related.has(x.f.like);
    const together = [{ joint: lead, by: 1 }, ...along.filter((x) => !own(x)).map((x) => ({ joint: x.f.joint, by: x.ratio }))];
    const all = [...together.map((x) => x.joint), ...along.map((x) => x.f.joint)];
    if (all.some((i) => inLoop.has(i))) { for (const { joint } of joints) if (!untold.some((u) => u.joint === joint)) untold.push({ joint, why: 'loop' }); return; }
    held.push({ lead, joints: joints.filter((x) => (follow.get(x.joint)?.of.length ?? 1) === 1), sums: [together, ...along.filter(own).map((x) => [{ joint: x.f.joint, by: x.ratio }])] });
  });
  for (const f of m.follows) if (f.like === undefined && real(f.joint) && f.of.length !== 1 && !untold.some((u) => u.joint === f.joint)) untold.push({ joint: f.joint, why: f.of.length ? 'several' : 'locked' });
  return { held, untold: untold.sort((x, y) => x.joint - y.joint) };
}

/** What a held joint takes, at its lead, by what hangs on each. Of copies with motors of their own, the one with the most. */
export function needed(h: Held, w: number[]): number {
  let most = 0;
  for (const s of h.sums) { let t = 0; for (const x of s) t += x.by * w[x.joint]; if (Math.abs(t) > Math.abs(most) + 1e-15) most = t; }
  return most;
}

export interface Worst {
  /** At the lead, as `needed` has it. */
  load: number;
  /** Every joint's value there. */
  q: number[];
  /** The leading joints that make a difference to it. */
  by: number[];
  /** Whether it's the most there can be for certain, with every joint free to go. Otherwise it's the most found by trying. */
  sure: boolean;
  /** How many places were tried. */
  tried: number;
}
const TURN = 2 * Math.PI;

/** How far a leading joint can go, with the others where they are: by its own limits and those of what goes along. */
function rangeOf(m: Mechanism, q: number[], k: number): [number, number] | null {
  let least = -Infinity, most = Infinity;
  const within = (j: number, ratio: number, rest: number) => {
    const [a, b] = m.joints[j].limits, ends = [a === null ? -Infinity : a - rest, b === null ? Infinity : b - rest].map((x) => x / ratio);
    least = Math.max(least, Math.min(...ends));
    most = Math.min(most, Math.max(...ends));
  };
  within(k, 1, 0);
  for (const f of m.follows) { const r = f.of.find((x) => x.joint === k)?.ratio; if (r) within(f.joint, r, f.of.reduce((t, x) => t + (x.joint === k ? 0 : x.ratio * q[x.joint]), f.offset)); }
  if (least > most + 1e-9) return null;
  most = Math.max(least, most);
  if (Number.isFinite(least) && Number.isFinite(most)) return [least, most];
  // One that turns without end has been everywhere after the turns that bring all that follows it round, ten at most.
  if (m.joints[k].type !== 'revolute') return null;
  const ratios = m.follows.flatMap((f) => (m.joints[f.joint].type === 'revolute' ? f.of.filter((x) => x.joint === k).map((x) => Math.abs(x.ratio)) : []));
  let turns = 1;
  while (turns < 10 && ratios.some((r) => Math.abs(r * turns - Math.round(r * turns)) > 1e-6)) turns++;
  return Number.isFinite(least) ? [least, least + turns * TURN] : Number.isFinite(most) ? [most - turns * TURN, most] : [q[k] - (turns * TURN) / 2, q[k] + (turns * TURN) / 2];
}

/** Whether a load goes as A + B cos q + C sin q with a leading joint, or as A + B q, so that three places say all of it. */
function plainly(m: Mechanism, k: number): 'turn' | 'slide' | null {
  const along = [k, ...m.follows.filter((f) => f.of.some((x) => x.joint === k && x.ratio)).map((f) => f.joint)], set = new Set(along);
  const type = m.joints[k].type;
  if (type === 'fixed' || along.some((i) => m.joints[i].type !== type)) return null;
  if (type === 'revolute' && m.follows.some((f) => f.of.some((x) => x.joint === k && x.ratio && Math.abs(Math.abs(x.ratio) - 1) > 1e-9))) return null;
  // Two that turn together one on the other turn what's on them twice as far.
  if (type === 'revolute') for (const i of along) for (let p = m.joints[i].parent - 1; p >= 0; p = m.joints[p].parent - 1) if (set.has(p)) return null;
  return type === 'revolute' ? 'turn' : 'slide';
}

/** Numbers that look like chance, and are the same every time. */
function chance(seed: number) { let s = seed >>> 0; return () => { s = (s + 0x6d2b79f5) >>> 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

/**
 * The most each held joint has to give anywhere in the joints' ranges, and where. One joint after the other is put where
 * the load is largest, which for a hinge or a slide can be told exactly, until nothing makes it larger, from many places
 * to start from. If only one joint makes a difference that's the most for certain. Otherwise it's the most that was found.
 * `still` has leading joints to leave where they are. Yields between pieces of work.
 */
export function* worstLoads(m: Mechanism, held: Held[], c: LoadCase, from: number[], more: number[][] = [], still: ReadonlySet<number> = new Set(), starts = 24): Generator<number, { worst: Map<number, Worst>; endless: number[] }> {
  const follow = new Set(m.follows.map((f) => f.joint)), all = m.joints.flatMap((j, i) => (j.type !== 'fixed' && !follow.has(i) && !still.has(i) ? [i] : []));
  const now = followed(m, from), endless = all.filter((k) => rangeOf(m, now, k) === null), free = all.filter((k) => !endless.includes(k));
  const plain = new Map(free.map((k) => [k, plainly(m, k)]));
  /** Everywhere to start from: as it stands, what's given, both ends, the middle, and places by chance. */
  const put = (pick: (k: number, r: [number, number]) => number, base = now) => { const q = [...base]; for (const k of free) { const r = rangeOf(m, q, k); if (r) q[k] = Math.min(r[1], Math.max(r[0], pick(k, r))); } return followed(m, q); };
  const roll = chance(7), begin = [put((k) => now[k]), ...more.map((q) => put((k) => q[k], followed(m, q.map((v, i) => (free.includes(i) || follow.has(i) ? v : now[i]))))), put((_, r) => r[0]), put((_, r) => r[1]), put((_, r) => (r[0] + r[1]) / 2)];
  while (begin.length < starts + more.length && free.length) begin.push(put((_, r) => r[0] + roll() * (r[1] - r[0])));
  const some = begin.map((q) => weights(m, q, c)), worst = new Map<number, Worst>();
  let done = 0;
  for (const h of held) {
    let tried = 0;
    const loadsOf = (w: number[]) => h.sums.map((s) => s.reduce((t, x) => t + x.by * w[x.joint], 0));
    const at = (q: number[]) => { tried++; return loadsOf(weights(m, q, c)); };
    const size = Math.max(1e-9, ...some.flatMap((w) => loadsOf(w).map(Math.abs)));
    // Which joints it goes by at all, told by moving each from a few places. A base that turns about the upright doesn't count.
    const by = free.filter((k) => begin.some((q, n) => { if (n > 11) return false; const r = rangeOf(m, q, k)!, was = loadsOf(some[n]); return [0.21, 0.77].some((u) => { const p = [...q]; p[k] = r[0] + u * (r[1] - r[0]); return at(followed(m, p)).some((x, i) => Math.abs(x - was[i]) > 1e-9 * size); }); }));
    let best = { load: 0, q: begin[0] };
    /** Where along one joint's range a load is largest, either way. */
    const along = (q: number[], k: number, n: number): { v: number; load: number } => {
      const [a, b] = rangeOf(m, q, k)!, f = (v: number) => { const p = [...q]; p[k] = v; return at(followed(m, p))[n]; };
      const places = [a, b, Math.min(b, Math.max(a, q[k]))], kind = plain.get(k);
      if (kind === 'turn') {
        const [x, y, z] = [0, TURN / 4, TURN / 2].map(f), mid = (x + z) / 2, top = Math.atan2(y - mid, (x - z) / 2);
        for (const s of [top, top + TURN / 2]) for (let v = s + TURN * Math.ceil((a - s) / TURN - 1e-12); v <= b; v += TURN) places.push(v);
      } else if (kind === null) {
        const fast = Math.max(1, ...m.follows.flatMap((x) => x.of.filter((o) => o.joint === k && m.joints[x.joint].type === 'revolute').map((o) => Math.abs(o.ratio) * (m.joints[k].type === 'revolute' ? 1 : 0.1))));
        const steps = Math.min(720, Math.max(36, Math.ceil(m.joints[k].type === 'revolute' ? ((b - a) / TURN) * 36 * fast : 36 * fast)));
        let top = 0, most = -1;
        for (let i = 0; i <= steps; i++) { const x = Math.abs(f(a + ((b - a) * i) / steps)); if (x > most) { most = x; top = i; } }
        let [lo, hi] = [a + ((b - a) * Math.max(0, top - 1)) / steps, a + ((b - a) * Math.min(steps, top + 1)) / steps];
        for (let i = 0; i < 40; i++) { const u = lo + (hi - lo) * 0.382, v = lo + (hi - lo) * 0.618; if (Math.abs(f(u)) > Math.abs(f(v))) hi = v; else lo = u; }
        places.push((lo + hi) / 2);
      }
      let out = { v: places[2], load: f(places[2]) };
      for (const v of places) { const x = f(v); if (Math.abs(x) > Math.abs(out.load) + 1e-12 * size) out = { v, load: x }; }
      return out;
    };
    for (const [n] of h.sums.entries()) for (const start of by.length ? (by.length === 1 ? begin.slice(0, 1) : begin) : begin.slice(0, 1)) {
      let q = start, load = at(q)[n];
      for (let round = 0; round < 40; round++) {
        const was = Math.abs(load);
        for (const k of by) {
          const to = along(q, k, n), p = [...q];
          p[k] = to.v;
          q = followed(m, p);
          load = to.load;
        }
        if (Math.abs(load) <= was + 1e-10 * size) break;
      }
      // Of two as large, the one nearest to how it stands, so that it doesn't change from one look to the next.
      if (Math.abs(load) > Math.abs(best.load) + 1e-7 * size) best = { load, q };
      yield done;
    }
    // What makes no difference stays as it is.
    const told = [...best.q];
    for (const k of free) if (!by.includes(k)) told[k] = now[k];
    const q = followed(m, told);
    worst.set(h.lead, { load: by.length ? best.load : needed(h, weights(m, now, c)), q, by, sure: !endless.length && !still.size && (by.length === 0 || (by.length === 1 && plain.get(by[0]) !== null)), tried });
    done++;
    yield done;
  }
  return { worst, endless };
}
