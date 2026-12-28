import { add, dot, scale, sub, type V3 } from '../viewport/math';
import { boxSolid, WaysOut, type Solid } from './wayout';

/**
 * Works out an exploded view from where the parts are. Parts are taken off one after another, the way an assembly comes
 * apart: small ones before what they hold, each along its mate's axis if that way is free, or else another that is. Where
 * nothing is free, it's the way with the least in it. How far each goes is then found the other way round, from the last one
 * taken off to the first, so that every part ends clear of those further in and of their way out. Both go by the parts' real
 * shapes, or by their boxes once that would take too long. Nothing is left to chance.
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
  /** Its triangles in each of its places. Without them, its boxes are taken for its shape. */
  solids?: Solid[];
  /** The way its own X, Y and Z point, if that's not along the assembly's. */
  axes?: V3[];
}
/** Two parts that a mate joins, and the way they come apart by it, if it has one. */
export interface ExplodeLink { a: string; b: string; axis: V3 | null }
export interface ExplodeStep { instances: string[]; shift: V3 }

interface Unit { at: number; ids: string[]; kind: string; fixed: boolean; boxes: Box[]; solids: Solid[]; axes: V3[]; points: Float32Array[]; min: V3; max: V3; middle: V3; size: V3; volume: number }

const AXES: V3[] = [[1, 0, 0], [0, -1, 0], [0, 0, 1], [-1, 0, 0], [0, 1, 0], [0, 0, -1]];
/** The one of an axis's two ways that's taken first where nothing speaks for either: up, right or to the front. */
const facing = (d: V3) => d[0] - d[1] + d[2] > 0;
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
    at, ids: parts.map((p) => p.id), kind: parts.map((p) => p.kind).sort().join('+'), fixed: parts.some((p) => p.fixed), boxes: parts.flatMap((p) => p.boxes), solids: parts.flatMap((p) => p.solids ?? p.boxes.map(boxSolid)), axes: parts[0].axes ?? [], points: parts.map((p) => p.points), min, max,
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
 * has the parts that go as one. What's fixed stays, and where nothing is, or everything, the largest does. What hangs on a
 * part by its mates goes along with it, so that a chain comes apart joint by joint and can still be read as one.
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
  const larger = (a: Unit, b: Unit) => (b.volume > a.volume * (1 + 1e-6) ? b : a);
  if (!only && (!stay.size || stay.size === units.length)) stay = new Set([units.reduce(larger).at]);
  const movers = units.filter((u) => !stay.has(u.at));
  if (!movers.length) return [];
  for (const p of rest) { units.push(unitOf([p], units.length)); stay.add(units.length - 1); }

  const [min, max] = hull(units.flatMap((u) => u.boxes)), whole = Math.hypot(...sub(max, min)), slack = Math.min(0.05, whole * 0.002);
  const middle = scale(add(min, max), 0.5);
  const unitWith = new Map(units.flatMap((u) => u.ids.map((id) => [id, u.at] as const)));
  /** The ways each two come apart by their mates. */
  const joints: Map<number, V3[]>[] = units.map(() => new Map());
  for (const l of links) {
    const a = unitWith.get(l.a), b = unitWith.get(l.b);
    if (a === undefined || b === undefined || a === b) continue;
    const axes = joints[a].get(b) ?? [];
    joints[a].set(b, axes);
    joints[b].set(a, axes);
    // One that's an axis of the assembly but for rounding is that axis, and both ways along one are the same one.
    const near = l.axis && AXES.find((x) => dot(x, l.axis!) > 0.99999), z = near ?? l.axis;
    if (z && !axes.some((x) => Math.abs(dot(x, z)) > 0.9999)) axes.push(facing(z) ? z : scale(z, -1));
  }
  for (const m of joints) for (const axes of m.values()) axes.sort((a, b) => b[2] - a[2] || b[0] - a[0] || b[1] - a[1]);

  // What each hangs on: the one it's mated to that's nearer to what stays.
  const parent: (number | null)[] = units.map(() => null), children: number[][] = units.map(() => []), met = new Set(stay);
  for (let ring = [...stay]; met.size < units.length;) {
    const next = units.filter((u) => !met.has(u.at) && ring.some((r) => joints[u.at].has(r)));
    // Not mated to any of those, it's by itself, with whatever is mated to it.
    if (!next.length) next.push(units.filter((u) => !met.has(u.at)).reduce(larger));
    for (const u of next) {
      const on = ring.filter((r) => joints[u.at].has(r)).map((r) => units[r]);
      if (on.length) { const p = on.sort((a, b) => a.at - b.at).reduce(larger).at; parent[u.at] = p; children[p].push(u.at); }
      met.add(u.at);
    }
    ring = next.map((u) => u.at);
  }
  const family = (at: number): number[] => [at, ...children[at].flatMap(family)];

  const meet = (u: Unit, o: Unit, d: V3): [number, number][] => u.boxes.flatMap((a) => o.boxes.flatMap((b) => { const m = meets(a, b, d, slackOf(a, b, slack)); return m ? [m] : []; }));
  /** How deep two are in each other, by the way they're least so: below zero they're apart. */
  const depth = (a: Unit, b: Unit) => { const by = [0, 1, 2].map((k) => Math.min(a.max[k] - b.min[k], b.max[k] - a.min[k])), least = Math.min(...by); return { least, axis: by.indexOf(least) }; };
  const overlap = (a: Unit, b: Unit) => a.boxes.some((x) => b.boxes.some((y) => { const s = slackOf(x, y, slack); return [0, 1, 2].every((k) => x[1][k] - y[0][k] > s && y[1][k] - x[0][k] > s); }));
  const inside = (a: Unit, b: Unit) => [0, 1, 2].every((k) => a.min[k] >= b.min[k] - slack && a.max[k] <= b.max[k] + slack);

  /** The ways a unit could go, the best first, with what each has against it: as many times its own length. */
  interface Way { d: V3; against: number; far: number; mated: boolean; /** Everything before this one is out of the way, and it isn't. */ at: number }
  const waysOf = (u: Unit): Way[] => {
    const long = Math.max(...u.size), sorted = [0, 1, 2].sort((a, b) => u.size[a] - u.size[b]), on = parent[u.at];
    // The largest thing it sits in or on.
    const host = units.filter((o) => o !== u && depth(u, o).least > -2 * slack - 1e-6).sort((a, b) => b.volume - a.volume || a.at - b.at)[0];
    const within = !!host && overlap(u, host), mated = on === null ? [] : joints[u.at].get(on)!;
    // What's long leaves along its length and what's flat across it, as a screw or a washer does.
    const [thin, mid, most] = sorted.map((k) => Math.max(1e-6, u.size[k])), rod = most / mid, plate = mid / thin;
    const own = Math.max(rod, plate) < 1.8 ? -1 : rod >= plate ? sorted[2] : sorted[0];
    const off = sub(u.middle, on !== null ? units[on].middle : host && !within ? host.middle : middle), far = Math.hypot(...off);
    const against = (d: V3) => {
      const away = far > 1e-6 * whole ? 1 - dot(off, d) / far : 0, back = widerEnd(u, d) < 0 ? 0.15 : 0;
      if (mated.some((z) => Math.abs(dot(z, d)) > 0.9999)) return 0.2 * away + back;
      const askew = AXES.some((x) => dot(x, d) > 0.9999) ? 0 : 0.2;
      if (mated.length) return 2 + 0.5 * away + askew;
      const cost = 0.1 * away + back + askew;
      if (within) return cost + (own >= 0 && Math.abs(d[own]) < 0.99 ? 1.5 : 0);
      if (host) { const k = depth(u, host).axis; return cost + (Math.abs(d[k]) > 0.99 && d[k] * off[k] > 0 ? 0 : 0.5); }
      return cost + 0.5 * away;
    };
    const all: V3[] = [];
    for (const z of [...mated, ...AXES, ...u.axes, ...(on === null ? [] : units[on].axes)]) for (const d of facing(z) ? [z, scale(z, -1)] : [scale(z, -1), z]) if (!all.some((x) => dot(x, d) > 0.9999)) all.push(d);
    return all.map((d, i) => ({ d, i, at: 0, far: -1, mated: mated.some((z) => Math.abs(dot(z, d)) > 0.9999), against: against(d) + (long > 0 ? 0 : 1) })).sort((a, b) => (Math.abs(a.against - b.against) > 1e-6 ? a.against - b.against : a.i - b.i));
  };
  const ways = new Map(movers.map((u) => [u.at, waysOf(u)]));
  const out = new WaysOut(units.map((u) => u.solids), Math.min(0.1, whole * 0.001));

  /** Which units are still in each other's way: those with the same number. What's taken off has none. */
  const place: (number | null)[] = units.map(() => 0);
  const gapOf = (u: Unit, d: V3) => Math.min(0.12 * whole, Math.max(0.05 * whole, 0.5 * Math.abs(dot(u.size, d.map(Math.abs) as V3))));
  /** What it has to get clear of: what it's mated to, and anything larger that it sits in, such as a housing it has no mate with. */
  const holders = new Map(movers.map((u) => [u.at, units.filter((o) => o.at === parent[u.at] || (o !== u && (parent[u.at] === null || o.volume > u.volume) && overlap(u, o))).map((o) => o.at)]));
  /** How far a unit has to go at least to be seen apart from what holds it. What's further on than that isn't in its way. */
  const reach = (u: Unit, d: V3) => Math.max(0, ...holders.get(u.at)!.map((o) => out.span(u.at, o, d)?.[1] ?? 0)) + gapOf(u, d);
  const open = (a: number, b: number, d: V3, far: number) => { const room = out.room(a, b, d); return room === null ? !meet(units[a], units[b], d).some(([lo]) => lo >= -1e-6 && lo < far) : room >= far; };
  /** The best way that's really free for one with nothing on it. The others only ever get fewer, so none is looked at twice. */
  const way = (u: Unit) => ways.get(u.at)!.find((w) => {
    if (w.far < 0) w.far = reach(u, w.d);
    for (; w.at < units.length; w.at++) if (w.at !== u.at && place[w.at] === place[u.at] && !open(u.at, w.at, w.d, w.far)) return false;
    return true;
  });
  /** The same for one with all that hangs on it. */
  const wayWith = (u: Unit) => {
    const go = family(u.at).filter((at) => place[at] === place[u.at]), others = units.map((o) => o.at).filter((at) => place[at] === place[u.at] && !go.includes(at));
    // With nothing left around them, they're off already.
    return others.length ? ways.get(u.at)!.find((w) => { if (w.far < 0) w.far = reach(u, w.d); return go.every((a) => others.every((b) => open(a, b, w.d, w.far))); }) : undefined;
  };

  // Where no way is free, by the boxes: which have to be gone first is what's in or through something larger, or else a cover.
  const before = (v: Unit, u: Unit) => {
    if (v === u || !(v.volume < u.volume || (v.volume === u.volume && v.at < u.at)) || !overlap(v, u)) return 0;
    return inside(v, u) && !joints[v.at].has(u.at) && units.some((o) => o !== v && o !== u && (joints[v.at].has(o.at) || depth(v, o).least > -slack)) ? -1 : 1;
  };
  const makeshift = (u: Unit) => ways.get(u.at)!.map((w) => {
    const inWay = units.filter((o) => o !== u && place[o.at] === place[u.at]).flatMap((o) => meet(u, o, w.d)).filter(([, hi]) => hi > 0).map(([lo, hi]) => ({ lo, hi }));
    const t = clear(inWay, gapOf(u, w.d), 0), through = inWay.some((x) => x.lo >= -1e-6 && x.lo < t);
    return { d: w.d, cost: t + w.against * Math.max(...u.size) + (through ? 100 * whole : 0) };
  }).reduce((a, b) => (b.cost < a.cost - 1e-6 * whole ? b : a)).d;

  // Taken off one after another: the smallest first of those that go as they should, or else as they can.
  interface Move { units: number[]; all: Set<number>; d: V3; t: number }
  const left = new Set(movers.map((u) => u.at)), moves: Move[] = [];
  const smaller = <T extends { u: Unit }>(a: T, b: T) => (b.u.volume < a.u.volume * (1 - 1e-6) ? b : a);
  const take = (go: Unit[], d: V3) => {
    moves.push({ units: go.map((u) => u.at), all: new Set(go.flatMap((u) => family(u.at))), d, t: 0 });
    for (const u of go) left.delete(u.at);
  };
  while (left.size) {
    const bare = [...left].filter((at) => !children[at].some((c) => left.has(c))).map((at) => units[at]);
    const could = bare.flatMap((u) => { const w = way(u); return w ? [{ u, d: w.d, well: w.mated || w.against <= 0.4 }] : []; });
    // One that's held between two others, such as a washer, waits for one of them to leave rather than slip out sideways.
    const laden = could.some((x) => x.well) ? [] : [...left].map((at) => units[at]).filter((u) => !bare.includes(u)).flatMap((u) => { const w = wayWith(u); return w ? [{ u, d: w.d, mated: w.mated }] : []; });
    const apart = could.every((x) => joints[x.u.at].get(parent[x.u.at] ?? -1)?.length) ? laden.filter((x) => x.mated) : [];
    if (could.length && !apart.length) {
      const pool = could.some((x) => x.well) ? could.filter((x) => x.well) : could, next = pool.reduce(smaller);
      // Equal ones that go the same way leave in the same step.
      const same = pool.filter((x) => x === next || (x.u.kind === next.u.kind && dot(x.d, next.d) > 0.9999)).map((x) => x.u);
      take(same, next.d);
      for (const u of same) place[u.at] = null;
      continue;
    }
    // None can, so it's one with what hangs on it, which comes off it afterwards.
    if (laden.length) {
      const { u, d } = (apart.length ? apart : laden).reduce(smaller), was = place[u.at];
      take([u], d);
      for (const at of family(u.at)) if (place[at] === was) place[at] = moves.length;
      continue;
    }
    const ready = bare.filter((u) => ![...left].some((v) => before(units[v], u) > 0 || before(u, units[v]) < 0)), u = (ready.length ? ready : bare).map((x) => ({ u: x })).reduce(smaller).u;
    take([u], makeshift(u));
    place[u.at] = null;
  }

  // How far, from the last to the first, and nothing before what it hangs on. All of what's placed counts with its way out.
  const placed: number[] = [...stay], done = new Set<Move>();
  const far = (list: Move[]) => list.reduce((p, m) => add(p, scale(m.d, m.t)), [0, 0, 0] as V3);
  const settle = (m: Move) => {
    if (done.has(m)) return;
    done.add(m);
    for (const o of moves) if (o !== m && m.units.some((at) => o.all.has(at))) settle(o);
    const inWay = m.units.flatMap((at) => {
      const own = moves.filter((o) => o !== m && o.all.has(at)), from = far(own);
      return placed.flatMap((y) => {
        // What moves both leaves them as they are to each other.
        const theirs = moves.filter((o) => o.all.has(y)), one = theirs.filter((o) => !own.includes(o));
        let p = sub(far(theirs.filter((o) => own.includes(o))), from);
        const legs: [V3, V3][] = one.length ? one.map((o) => { const q = add(p, scale(o.d, o.t)), leg: [V3, V3] = [p, q]; p = q; return leg; }) : [[p, p]];
        return legs.flatMap(([a, b]) => {
          const boxes = units[at].boxes.flatMap((x) => units[y].boxes.flatMap(([lo, hi]) => { const o = hull([[add(lo, a), add(hi, a)], [add(lo, b), add(hi, b)]]), w = meets(x, o, m.d, slackOf(x, o, slack)); return w && w[1] > 0 ? [{ lo: w[0], hi: w[1] }] : []; }));
          if (!boxes.length) return [];
          // By their real shapes, here and there along its way.
          const by = sub(b, a), on = Math.hypot(...by), along = Math.abs(dot(by, m.d)) > on * 0.9999, found = { lo: Infinity, hi: -Infinity };
          for (const share of !on || along ? [0] : [0, 0.25, 0.5, 0.75, 1]) {
            const beside = out.span(at, y, m.d, add(a, scale(by, share)));
            if (!beside) return boxes;
            found.lo = Math.min(found.lo, beside[0]);
            found.hi = Math.max(found.hi, beside[1]);
          }
          // Straight along the way, it's only the same further on.
          if (along) { const far = dot(by, m.d); if (far > 0) found.hi += far; else found.lo += far; }
          return found.hi > slack ? [found] : [];
        });
      });
    });
    const gap = Math.max(...m.units.map((at) => gapOf(units[at], m.d)));
    m.t = rounded(clear(inWay, gap, gap), whole);
    placed.push(...m.units);
  };
  for (const m of [...moves].reverse()) settle(m);
  // Two after one another that go just the same way, such as a left and a right one, go together. That's no other way out for either.
  for (let i = moves.length - 1; i > 0; i--) {
    const [a, b] = [moves[i - 1], moves[i]];
    if (a.t !== b.t || dot(a.d, b.d) < 0.99999 || [...a.all].some((at) => b.all.has(at))) continue;
    moves.splice(i - 1, 2, { units: [...a.units, ...b.units], all: new Set([...a.all, ...b.all]), d: a.d, t: a.t });
  }
  return moves.map((m) => ({ instances: [...m.units, ...[...m.all].filter((at) => !m.units.includes(at))].flatMap((at) => units[at].ids), shift: m.d.map((v) => Number((v * m.t).toFixed(2)) + 0) as V3 }));
}
