import { createSignal } from 'solid-js';
import { activeTabId } from '../store/tabs';
import { quatRotate, type Quat, type V3 } from '../viewport/math';
import { derivedCopies } from './extras';
import { boxGap, gapBetween, mayBeInside, treeOf } from './gap';
import type { JointValue, MateData, PositionData } from './model';
import { wayTo } from './motion';
import type { PartMesh } from './parts';
import { placedParts } from './placed';
import { ask } from './report';
import { besidesThreads } from '../standard/thread';
import { poseFrom, type Pose } from './solver';
import { asm, coupledNow, heldPoses, jointPoses, jointValues, partOf, positionPoses, posesNow } from './store';

// Which parts run into each other on the way from one place to another. The parts on show never move for it: every place
// on the way is worked out beside them. Pairs that keep still against each other are left out, and of the rest only
// those that their display meshes can't show to be apart are asked of the kernel.

/** The places on the way, each with where the parts are, and the joints that move with their values there. */
export interface Way { what: string; places: { poses: Map<string, Pose>; joints: Record<string, JointValue> }[] }

const breathe = () => new Promise((r) => setTimeout(r));
const spread = (n: number) => Array.from({ length: n }, (_, i) => i / (n - 1));

/** Along one joint, from a value to another. The others stay as they are, unless a loop of parts needs them to move. */
export async function jointWay(mate: MateData, key: keyof JointValue, from: number, to: number, steps: number): Promise<Way | string> {
  const places: Way['places'] = [];
  let at: { poses: Map<string, Pose>; turned?: Map<string, number> } = { poses: posesNow() };
  const whole = coupledNow(mate.id, key);
  for (const t of spread(steps)) {
    const v = from + (to - from) * t;
    // A turn is told within half a turn of none, and it goes on from where it is, the short way. With relations it's told whole.
    const now = jointValues(at.poses, at.turned).get(mate.id)?.turn ?? 0;
    const next = jointPoses(new Map([[mate.id, { [key]: key === 'turn' && !whole ? v + 360 * Math.round((now - v) / 360) : v }]]), at);
    if (typeof next === 'string') return `The parts can't get to ${Number(v.toFixed(3))}${key === 'turn' ? '°' : ' mm'}. ${next}`;
    at = next;
    places.push({ poses: next.poses, joints: { [mate.id]: { [key]: v } } });
    await breathe();
  }
  return { what: mate.name, places };
}

/** The way the parts go when a position is clicked, from another one. */
export async function positionWay(from: PositionData, to: PositionData, steps: number): Promise<Way> {
  const way = wayTo(heldPoses(positionPoses(to)), heldPoses(positionPoses(from)));
  const places: { poses: Map<string, Pose>; all: Map<string, JointValue> }[] = [];
  for (const t of spread(steps)) {
    const poses = way.at(t);
    places.push({ poses, all: jointValues(poses) });
    await breathe();
  }
  const moves = (id: string, k: keyof JointValue) => { const list = places.map((p) => p.all.get(id)?.[k] ?? 0); return Math.max(...list) - Math.min(...list) > 1e-6; };
  return {
    what: `${from.name} to ${to.name}`,
    places: places.map(({ poses, all }) => ({
      poses,
      joints: Object.fromEntries([...all].map(([id, v]) => [id, Object.fromEntries(Object.entries(v).filter(([k]) => moves(id, k as keyof JointValue)))]).filter(([, v]) => Object.keys(v).length)),
    })),
  };
}

interface Pair { a: string; b: string; instances: string[] }
/** The most two parts share on the way, and at which place, of how many. */
export interface Worst extends Pair { volume: number; offBy?: number; place: number; places: number }
/** A pair that couldn't be told about somewhere. */
export interface Unsure extends Pair { why: string; place: number }
/** The closest two parts come without running into each other: `gap`, which can be off by `offBy` either way. */
export interface Close extends Pair { gap: number; offBy: number; place: number }
export interface Travel { way: Way; tab: string; of: ReturnType<typeof madeOf>; /** How many places from the start were checked. */ checked: number; clashes: Worst[]; unsure: Unsure[]; closest: Close[]; /** Pairs left out somewhere as a screw in its thread. */ threaded: number }

/** What a check holds for: the parts and what joins them, but not where they are, as showing a place it found moves them. */
const madeOf = () => ({ text: JSON.stringify([asm().instances.map((i) => [i.id, i.hidden, i.fixed]), asm().mates.map((m) => [m.id, m.suppressed, m.flip, m.quarter, m.offset, m.limits]), asm().groups?.map((g) => [g.id, g.suppressed]), asm().relations, asm().patterns, asm().replicates]), parts: asm().instances.map(partOf) });

const [found, setFound] = createSignal<Travel | null>(null);
export const travel = () => (found()?.tab === activeTabId() ? found() : null);
export const travelStale = () => { const t = travel(), now = madeOf(); return !!t && (t.of.text !== now.text || t.of.parts.some((p, i) => p !== now.parts[i])); };
/** How far a check has got, 0 to 1, or null when there's none. */
export const [travelling, setTravelling] = createSignal<number | null>(null);
let stopping = false;
export const stopTravel = () => { stopping = true; };

/** How many of the closest pairs are told. The gaps of others aren't worked out, only that they're wider. */
const CLOSEST = 5;
/** About how long one question to the kernel may take, in ms, as nothing else can be asked of it meanwhile. */
const ASK = 500;

const conj = (q: Quat): Quat => [-q[0], -q[1], -q[2], q[3]];
const stillSame = (a: Pose, b: Pose, size: number) => {
  const turned = 2 * Math.hypot(a.q[0] - b.q[0], a.q[1] - b.q[1], a.q[2] - b.q[2], a.q[3] - b.q[3]), other = 2 * Math.hypot(a.q[0] + b.q[0], a.q[1] + b.q[1], a.q[2] + b.q[2], a.q[3] + b.q[3]);
  return Math.hypot(a.p[0] - b.p[0], a.p[1] - b.p[1], a.p[2] - b.p[2]) + size * Math.min(turned, other) < 1e-6;
};

/** Checks a way, with what it found in `travel`. It ends early if it's stopped, or after `most` ms. Gives why it couldn't, if so. */
export async function checkTravel(way: Way, most = Infinity): Promise<string | null> {
  if (travelling() !== null) return 'A travel is being checked already.';
  stopping = false;
  setTravelling(0);
  const tab = activeTabId(), of = madeOf(), ends = performance.now() + most;
  try {
    const result = await sweep(way, () => stopping || activeTabId() !== tab || performance.now() > ends, setTravelling);
    setFound({ way, tab, of, ...result });
    return null;
  } catch (e) {
    return `The check couldn't finish. ${(e as Error).message}`;
  } finally {
    setTravelling(null);
  }
}

/** The check itself, which shows nothing and keeps nothing: also for what runs beside the person's own. */
export async function sweep(way: Way, over: () => boolean, told: (share: number) => void = () => {}): Promise<Pick<Travel, 'checked' | 'clashes' | 'unsure' | 'closest' | 'threaded'>> {
  const data = asm(), placed = await placedParts(data);
  // A surface has no inside, so nothing can be in the same place as one.
  const uses = placed.uses.map((u) => ({ ...u, mesh: placed.parts[u.part].mesh })).filter((u) => !u.mesh.sheet);
  const at = way.places.map(({ poses }) => {
    const there = { ...data, instances: data.instances.map((i) => ({ ...i, pose: poses.get(i.id) ?? i.pose })) };
    const all = new Map([...there.instances.map((i) => [i.id, i.pose] as const), ...derivedCopies(there, partOf).map((c) => [c.id, c.pose] as const)]);
    return uses.map((u) => all.get(u.id)!);
  });

  // Parts that keep still against each other all the way are one lot, and only pairs from two lots are looked at.
  const lots: number[] = [], firsts: number[] = [];
  uses.forEach((u, i) => {
    const same = firsts.findIndex((f) => { const was = poseFrom(at[0][f], at[0][i]); return at.every((poses) => stillSame(poseFrom(poses[f], poses[i]), was, u.mesh.size * 2 + Math.hypot(...was.p))); });
    lots.push(same < 0 ? firsts.push(i) - 1 : same);
  });
  const pairs: [number, number][] = [];
  for (let i = 0; i < uses.length; i++) for (let j = i + 1; j < uses.length; j++) if (lots[i] !== lots[j]) pairs.push([i, j]);

  const name = ([i, j]: [number, number]): Pair => ({ a: uses[i].name, b: uses[j].name, instances: [uses[i].instance, uses[j].instance] });
  const clashes = new Map<number, Worst>(), unsure = new Map<number, Unsure>(), close = new Map<number, Close>(), threaded = new Set<number>();
  const near = (n: number, gap: { least: number; most: number }, place: number) => {
    const c = { gap: (gap.least + gap.most) / 2, offBy: (gap.most - gap.least) / 2 };
    if (c.gap < (close.get(n)?.gap ?? Infinity)) close.set(n, { ...name(pairs[n]), ...c, place });
  };
  /** Past this a gap isn't among the closest. */
  const worth = () => { const l = [...close.values()].map((c) => c.gap + c.offBy).sort((a, b) => a - b); return l[CLOSEST - 1] ?? Infinity; };

  interface Question { pair: number; place: number; from: Pose; gap: { least: number; most: number } }
  let queue: Question[] = [], size = 4, last = performance.now();
  const pause = async () => { if (performance.now() - last > 12) { await breathe(); last = performance.now(); } };
  const askKernel = async (some: Question[]) => {
    const started = performance.now();
    const asked = cells(some), r = await ask('interference', asked);
    // Reading the parts takes a while whatever is asked, so it goes up and down in steps.
    size = Math.max(1, Math.min(200, Math.round(size * Math.max(0.25, Math.min(4, ASK / (performance.now() - started))))));
    const hit = new Set<number>();
    // What only shares its thread doesn't run into anything, and isn't among the closest either.
    const all = [...r.found!, ...r.unknown!], besides = all.length ? await besidesThreads(asked, all.map((x) => ({ a: asked.uses[x.a], b: asked.uses[x.b] })), ask) : [];
    const left = all.flatMap((x, i) => { const b = besides[i]; if (!b) return [x]; hit.add(x.a >> 1); threaded.add(some[x.a >> 1].pair); return 'why' in b ? [{ a: x.a, b: x.b, why: b.why }] : b.volume > 0 ? [{ a: x.a, b: x.b, volume: b.volume, off_by: b.off_by }] : []; });
    for (const x of left) {
      if ('why' in x) continue;
      const q = some[x.a >> 1], was = clashes.get(q.pair);
      hit.add(x.a >> 1);
      const more = !was || x.volume > was.volume;
      clashes.set(q.pair, { ...(more ? { ...name(pairs[q.pair]), volume: x.volume, ...(x.off_by ? { offBy: x.off_by } : {}), place: q.place } : was), places: (was?.places ?? 0) + 1 });
    }
    for (const x of left) {
      if (!('why' in x)) continue;
      const q = some[x.a >> 1];
      hit.add(x.a >> 1);
      if (!unsure.has(q.pair)) unsure.set(q.pair, { ...name(pairs[q.pair]), why: x.why, place: q.place });
    }
    some.forEach((q, i) => { if (!hit.has(i)) near(q.pair, q.gap, q.place); });
    last = performance.now();
  };
  /** Each pair on its own, far from the others, with the first part's box in the middle of its cell. */
  const cells = (some: Question[]) => {
    const docs: string[] = [], docAt = new Map<number, number>(), parts: typeof placed.parts = [], partAt = new Map<number, number>();
    const part = (k: number) => {
      if (!partAt.has(k)) {
        const p = placed.parts[k];
        if (!docAt.has(p.doc)) docAt.set(p.doc, docs.push(placed.docs[p.doc]) - 1);
        partAt.set(k, parts.push({ ...p, doc: docAt.get(p.doc)! }) - 1);
      }
      return partAt.get(k)!;
    };
    const wide = 10 + 4 * Math.max(...some.map((q) => pairs[q.pair].reduce((t, i) => t + uses[i].mesh.size, 0)));
    const side = Math.ceil(Math.cbrt(some.length));
    const out = some.flatMap((q, n) => {
      const [i, j] = pairs[q.pair], a = uses[i], b = uses[j];
      const o = [n % side, Math.floor(n / side) % side, Math.floor(n / side / side)].map((c, k) => (c - (side - 1) / 2) * wide - a.mesh.center[k]) as V3;
      const p = q.from.p.map((v, k) => v + o[k]) as V3;
      return [
        { ...a, part: part(a.part), at: { origin: o, x: [1, 0, 0] as V3, y: [0, 1, 0] as V3, z: [0, 0, 1] as V3 } },
        { ...b, part: part(b.part), at: { origin: p, x: quatRotate(q.from.q, [1, 0, 0]), y: quatRotate(q.from.q, [0, 1, 0]), z: quatRotate(q.from.q, [0, 0, 1]) } },
      ];
    });
    return { docs, parts, uses: out };
  };

  const middle = (mesh: PartMesh, pose: Pose) => { const c = quatRotate(pose.q, mesh.center); return [c[0] + pose.p[0], c[1] + pose.p[1], c[2] + pose.p[2]]; };
  let checked = 0;
  for (let place = 0; place < at.length && !over(); place++) {
    const poses = at[place], middles = uses.map((u, i) => middle(u.mesh, poses[i]));
    // The nearest by their boxes first, as once the closest are known the rest needn't be looked at.
    const maybe: { pair: number; apart: number; from: Pose; off: number }[] = [];
    let limit = worth();
    for (let n = 0; n < pairs.length; n++) {
      const [i, j] = pairs[n], a = uses[i].mesh, b = uses[j].mesh, c = middles[i], d = middles[j];
      if (Math.hypot(c[0] - d[0], c[1] - d[1], c[2] - d[2]) - a.size - b.size > Math.max(limit, 1 + (a.size + b.size) * 0.01)) continue;
      const from = poseFrom(poses[i], poses[j]);
      maybe.push({ pair: n, from, apart: boxGap(a, b, from), off: 0 });
      if (n % 256 === 0) await pause();
    }
    maybe.sort((x, y) => x.apart - y.apart);
    for (const m of maybe) {
      if (over()) break;
      const [i, j] = pairs[m.pair], a = treeOf(uses[i].mesh), b = treeOf(uses[j].mesh), off = a.nodeUnder[0] + b.nodeUnder[0];
      limit = worth();
      if (m.apart > off && m.apart >= limit) continue;
      const known = close.get(m.pair);
      const gap = gapBetween(a, b, m.from, known ? Math.max(known.gap + known.offBy, off + 1e-6) : Infinity);
      if (gap.least > 0 && !mayBeInside(a, b, m.from)) near(m.pair, gap, place);
      else queue.push({ pair: m.pair, place, from: m.from, gap });
      await pause();
    }
    while (queue.length && (queue.length >= size || place === at.length - 1) && !over()) {
      const some = queue.slice(0, size);
      await askKernel(some);
      queue = queue.slice(some.length);
    }
    if (over() && !(place === at.length - 1 && !queue.length)) {
      // What's still waiting for the kernel hasn't been checked, nor has the place it was stopped in.
      checked = Math.min(place, queue[0]?.place ?? place);
      break;
    }
    checked = place + 1;
    told(checked / at.length);
  }
  return {
    checked,
    threaded: threaded.size,
    clashes: [...clashes.values()].sort((a, b) => b.volume - a.volume),
    unsure: [...unsure].filter(([n]) => !clashes.has(n)).map(([, u]) => u),
    closest: [...close].filter(([n]) => !clashes.has(n) && !unsure.has(n)).map(([, c]) => c).sort((a, b) => a.gap - b.gap).slice(0, CLOSEST),
  };
}
