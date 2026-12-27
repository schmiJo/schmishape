import { add, dot, scale, sub, type V3 } from '../viewport/math';

/**
 * Works out an exploded view from where the parts are. Parts are taken off one after another, the way an assembly comes
 * apart: small ones before what they hold, each along its mate's axis or the way that's shortest out of what it's in. How
 * far each goes is then found the other way round, from the last one taken off to the first, so that every part ends clear
 * of those further in and of their way out. It's all by bounding boxes. Plain data, no meshes and nothing left to chance.
 */

export type Box = [V3, V3];
export interface ExplodePart {
  id: string;
  /** The same for equal parts. */
  kind: string;
  fixed: boolean;
  /** Where it is in the assembly, and then its copies, which go along with it. */
  boxes: Box[];
  /** Some of its points, to tell which of its ends is the wider one, such as a screw's head. */
  points: Float32Array;
}
/** Two parts that a mate joins, and the way they come apart by it, if it has one. */
export interface ExplodeLink { a: string; b: string; axis: V3 | null }
export interface ExplodeStep { instances: string[]; shift: V3 }

interface Unit { at: number; ids: string[]; kind: string; fixed: boolean; boxes: Box[]; points: Float32Array[]; min: V3; max: V3; middle: V3; size: V3; volume: number }
/** What's in the way along a direction: from `lo` to `hi` mm on, a unit would be in the same place as `other`. */
interface InWay { other: number; lo: number; hi: number }

const AXES: V3[] = [[1, 0, 0], [0, -1, 0], [0, 0, 1], [-1, 0, 0], [0, 1, 0], [0, 0, -1]];
const hull = (boxes: Box[]): Box => [0, 1].map((e) => [0, 1, 2].map((k) => (e ? Math.max : Math.min)(...boxes.map((b) => b[e][k])))) as Box;

/** Lists of ids joined wherever they share one. */
export function joined(ids: string[], lists: string[][]): string[][] {
  const root = new Map(ids.map((id) => [id, id]));
  const find = (id: string): string => { let r = id; while (root.get(r) !== r) r = root.get(r)!; root.set(id, r); return r; };
  for (const list of lists) {
    const here = list.filter((id) => root.has(id));
    for (const id of here.slice(1)) root.set(find(id), find(here[0]));
  }
  const out = new Map<string, string[]>();
  for (const id of ids) { const r = find(id); out.set(r, [...(out.get(r) ?? []), id]); }
  return [...out.values()];
}

function unitOf(parts: ExplodePart[], at: number): Unit {
  const [min, max] = hull(parts.map((p) => p.boxes[0]));
  const size = sub(max, min);
  return {
    at, ids: parts.map((p) => p.id), kind: parts.map((p) => p.kind).sort().join('+'), fixed: parts.some((p) => p.fixed), boxes: parts.flatMap((p) => p.boxes), points: parts.map((p) => p.points), min, max,
    middle: scale(add(min, max), 0.5), size, volume: parts.reduce((t, p) => { const s = sub(p.boxes[0][1], p.boxes[0][0]); return t + s[0] * s[1] * s[2]; }, 0),
  };
}

/** From where to where along `d` a box is in the same place as another, or null if it never is. */
function meets(a: Box, b: Box, d: V3, slack: number): [number, number] | null {
  let lo = -Infinity, hi = Infinity;
  for (let k = 0; k < 3; k++) {
    const near = b[0][k] - a[1][k] + slack, far = b[1][k] - a[0][k] - slack;
    if (Math.abs(d[k]) < 1e-9) {
      if (near >= 0 || far <= 0) return null;
    } else {
      const s = near / d[k], t = far / d[k];
      lo = Math.max(lo, Math.min(s, t));
      hi = Math.min(hi, Math.max(s, t));
    }
  }
  return lo < hi ? [lo, hi] : null;
}
/** Boxes that only touch, or overlap by a hair, aren't in each other's way. A thin part is still something. */
const slackOf = (a: Box, b: Box, all: number) => Math.min(all, ...[a, b].map(([lo, hi]) => 0.1 * Math.max(1e-6, Math.min(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]))));

/** The first place from `start` on with nothing nearer than `gap`. */
function clear(way: { lo: number; hi: number }[], start: number, gap: number): number {
  let at = start;
  for (let again = true; again;) {
    again = false;
    for (const w of way) if (at > w.lo - gap + 1e-9 && at < w.hi + gap - 1e-9) { at = w.hi + gap; again = true; }
  }
  return at;
}

/** Whether a unit's end towards `d` is wider than its other one, 1, or narrower, -1, seen from its own middle. */
function widerEnd(u: Unit, d: V3): number {
  let lo = Infinity, hi = -Infinity;
  const each = (f: (along: number, off: number) => void) => {
    for (const p of u.points) for (let i = 0; i < p.length; i += 3) {
      const v: V3 = [p[i] - u.middle[0], p[i + 1] - u.middle[1], p[i + 2] - u.middle[2]], along = dot(v, d);
      f(along, dot(v, v) - along * along);
    }
  };
  each((a) => { lo = Math.min(lo, a); hi = Math.max(hi, a); });
  const quarter = (hi - lo) / 4;
  let first = 0, last = 0;
  each((a, off) => { if (a < lo + quarter) first = Math.max(first, off); if (a > hi - quarter) last = Math.max(last, off); });
  [first, last] = [Math.sqrt(first), Math.sqrt(last)];
  return last > first * 1.12 ? 1 : first > last * 1.12 ? -1 : 0;
}

/** A number of mm that reads well and is no less. */
function rounded(v: number, whole: number) {
  const step = whole > 400 ? 5 : whole > 30 ? 1 : 0.1;
  return Number((Math.ceil(v / step - 1e-9) * step).toFixed(3));
}

/**
 * The steps that take the parts apart. With `only`, just those move and the rest are in their way where they are. `together`
 * has the parts that go as one. What's fixed stays, and where nothing is, or everything, the largest does.
 */
export function workOutSteps(parts: ExplodePart[], links: ExplodeLink[], together: string[][], only?: ReadonlySet<string>): ExplodeStep[] {
  const byId = new Map(parts.map((p) => [p.id, p]));
  const moving = parts.filter((p) => !only || only.has(p.id)), rest = parts.filter((p) => only && !only.has(p.id));
  let lists = joined(moving.map((p) => p.id), together);
  // If it's all one piece, it's that piece that's to come apart.
  if (lists.length === 1 && !rest.length) lists = moving.map((p) => [p.id]);
  const units = lists.map((ids, i) => unitOf(ids.map((id) => byId.get(id)!), i));
  if (!units.length) return [];
  let stay = new Set(units.filter((u) => u.fixed).map((u) => u.at));
  if (!only && (!stay.size || stay.size === units.length)) stay = new Set([units.reduce((a, b) => (b.volume > a.volume * (1 + 1e-6) ? b : a)).at]);
  const movers = units.filter((u) => !stay.has(u.at));
  if (!movers.length) return [];
  for (const p of rest) units.push(unitOf([p], units.length));

  const [min, max] = hull(units.flatMap((u) => u.boxes)), whole = Math.hypot(...sub(max, min)), slack = Math.min(0.05, whole * 0.002);
  const middle = scale(add(min, max), 0.5);
  const unitWith = new Map(units.flatMap((u) => u.ids.map((id) => [id, u.at] as const)));
  const axesOf: V3[][] = units.map(() => []), linked = new Set<string>();
  for (const l of links) {
    const a = unitWith.get(l.a), b = unitWith.get(l.b);
    if (a === undefined || b === undefined || a === b) continue;
    linked.add(`${a} ${b}`).add(`${b} ${a}`);
    if (!l.axis) continue;
    // One that's an axis of the assembly but for rounding is that axis.
    const z = AXES.find((x) => dot(x, l.axis!) > 0.99999) ?? l.axis;
    for (const u of [a, b]) if (!axesOf[u].some((x) => Math.abs(dot(x, z)) > 0.9999)) axesOf[u].push(z);
  }

  const meet = (u: Unit, o: Unit, d: V3): [number, number][] => u.boxes.flatMap((a) => o.boxes.flatMap((b) => { const m = meets(a, b, d, slackOf(a, b, slack)); return m ? [m] : []; }));
  /** How deep two are in each other, by the way they're least so: below zero they're apart. */
  const depth = (a: Unit, b: Unit) => { const by = [0, 1, 2].map((k) => Math.min(a.max[k] - b.min[k], b.max[k] - a.min[k])), least = Math.min(...by); return { least, axis: by.indexOf(least) }; };
  const overlap = (a: Unit, b: Unit) => a.boxes.some((x) => b.boxes.some((y) => { const s = slackOf(x, y, slack); return [0, 1, 2].every((k) => x[1][k] - y[0][k] > s && y[1][k] - x[0][k] > s); }));
  const inside = (a: Unit, b: Unit) => [0, 1, 2].every((k) => a.min[k] >= b.min[k] - slack && a.max[k] <= b.max[k] + slack);

  // Which have to be gone before which: what's in or through something larger, or else a cover before what's under it.
  const before: Set<number>[] = units.map(() => new Set());
  for (const v of movers) for (const u of movers) {
    if (v === u || !(v.volume < u.volume || (v.volume === u.volume && v.at < u.at)) || !overlap(v, u)) continue;
    const covered = inside(v, u) && !linked.has(`${v.at} ${u.at}`) && units.some((o) => o !== v && o !== u && (linked.has(`${v.at} ${o.at}`) || depth(v, o).least > -slack));
    if (covered) before[v.at].add(u.at);
    else before[u.at].add(v.at);
  }

  /** The ways a unit could go, with what each has against it, in mm, and what's in the way at the start. */
  const ways = new Map(movers.map((u) => {
    const long = Math.max(...u.size), sorted = [0, 1, 2].sort((a, b) => u.size[a] - u.size[b]);
    // The largest thing it sits in or on.
    const host = units.filter((o) => o !== u && depth(u, o).least > -2 * slack - 1e-6).sort((a, b) => b.volume - a.volume || a.at - b.at)[0];
    const within = !!host && overlap(u, host);
    // What's long leaves along its length and what's flat across it, as a screw or a washer does.
    const [thin, mid, most] = sorted.map((k) => Math.max(1e-6, u.size[k])), rod = most / mid, plate = mid / thin;
    const own = Math.max(rod, plate) < 1.8 ? -1 : rod >= plate ? sorted[2] : sorted[0];
    const off = sub(u.middle, host && !within ? host.middle : middle), far = Math.hypot(...off);
    const against = (d: V3, mated: boolean) => {
      const away = far > 1e-6 * whole ? 1 - dot(off, d) / far : 0;
      let cost = 0.1 * long * away + (widerEnd(u, d) < 0 ? 1.5 * long : 0);
      if (mated) return cost;
      if (within) cost += own >= 0 && Math.abs(d[own]) < 0.99 ? 1.5 * long : 0;
      else if (host) { const k = depth(u, host).axis; cost += Math.abs(d[k]) > 0.99 && d[k] * off[k] > 0 ? 0 : 0.5 * long; }
      else cost += 0.5 * long * away;
      return cost + (axesOf[u.at].length ? 2 * long : 0);
    };
    const facing = (d: V3) => d[0] - d[1] + d[2] > 0;
    const mated = axesOf[u.at].flatMap((z) => (facing(z) ? [z, scale(z, -1)] : [scale(z, -1), z]) as V3[]);
    const list = [...mated.map((d) => ({ d, mated: true })), ...AXES.filter((d) => !mated.some((x) => dot(x, d) > 0.9999)).map((d) => ({ d, mated: false }))];
    return [u.at, list.map((w) => ({ ...w, against: against(w.d, w.mated), way: units.flatMap((o): InWay[] => (o === u ? [] : meet(u, o, w.d).filter(([, hi]) => hi > 0).map(([lo, hi]) => ({ other: o.at, lo, hi })))) }))] as const;
  }));
  const gapOf = (u: Unit, d: V3) => Math.min(0.12 * whole, Math.max(0.05 * whole, 0.5 * Math.abs(dot(u.size, d.map(Math.abs) as V3))));

  // Taken off one after another.
  const left = new Set(movers.map((u) => u.at)), order: { units: Unit[]; d: V3 }[] = [];
  /** The best way for a unit now. Its rank is 0 for one that's as it should be, 1 for a makeshift and 2 for one through something it isn't in. */
  const best = (u: Unit) => ways.get(u.at)!.map((w) => {
    const way = w.way.filter((x) => !movers.includes(units[x.other]) || left.has(x.other));
    const t = clear(way, gapOf(u, w.d), 0);
    const blocked = way.some((x) => x.lo >= -1e-6 && x.lo < t);
    return { d: w.d, t, rank: blocked ? 2 : w.against > 0.35 * Math.max(...u.size) ? 1 : 0, cost: t + w.against + (blocked ? 100 * whole : 0) };
  }).reduce((a, b) => (b.cost < a.cost - 1e-6 * whole ? b : a));
  while (left.size) {
    const all = [...left].map((at) => units[at]), ready = all.filter((u) => ![...before[u.at]].some((v) => left.has(v)));
    const could = (ready.length ? ready : all).map((u) => ({ u, ...best(u) }));
    const next = could.reduce((a, b) => (a.rank !== b.rank ? (b.rank > a.rank ? a : b) : b.u.volume < a.u.volume * (1 - 1e-6) ? b : a));
    // Equal ones that go the same way about as far leave in the same step.
    const same = could.filter((x) => x === next || (x.u.kind === next.u.kind && x.rank === next.rank && dot(x.d, next.d) > 0.9999 && Math.max(x.t, next.t) <= 2 * Math.min(x.t, next.t) + 0.05 * whole));
    order.push({ units: same.map((x) => x.u), d: next.d });
    for (const x of same) left.delete(x.u.at);
  }

  // How far, from the last to the first. What's placed already counts with all of its way out.
  const placed: { boxes: Box[] }[] = units.filter((u) => !movers.includes(u)).map((u) => ({ boxes: u.boxes }));
  const steps: ExplodeStep[] = [];
  for (const { units: go, d } of order.reverse()) {
    const way = go.flatMap((u) => placed.flatMap((o) => u.boxes.flatMap((a) => o.boxes.flatMap((b) => { const m = meets(a, b, d, slackOf(a, b, slack)); return m && m[1] > 0 ? [{ lo: m[0], hi: m[1] }] : []; }))));
    const gap = Math.max(...go.map((u) => gapOf(u, d))), t = rounded(clear(way, gap, gap), whole);
    const shift = d.map((v) => Number((v * t).toFixed(2)) + 0) as V3;
    for (const u of go) placed.push({ boxes: u.boxes.map((b) => hull([b, [add(b[0], shift), add(b[1], shift)]])) });
    steps.unshift({ instances: go.flatMap((u) => u.ids), shift });
  }
  return steps;
}
