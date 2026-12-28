import { createSignal } from 'solid-js';
import { activeTabId } from '../store/tabs';
import { quatRotate, type Quat, type V3 } from '../viewport/math';
import { derivedCopies } from './extras';
import { boxGap, fineTreeOf, gapBetween, mayBeInside, reachOf, roundWithin, treeOf, type Axis, type Gap } from './gap';
import type { JointValue, MateData, PositionData } from './model';
import { wayTo } from './motion';
import { askShared } from './nudged';
import type { PartMesh } from './parts';
import { placedParts } from './placed';
import { ask } from './report';
import { besidesThreads } from '../standard/thread';
import { poseFrom, type Pose } from './solver';
import { asm, coupledNow, heldPoses, jointPoses, jointValues, partOf, positionPoses, posesNow } from './store';

// Which parts run into each other on the way from one place to another. The parts on show never move for it: every place
// on the way is worked out beside them. Pairs that keep still against each other are left out, and of the rest only
// those that their display meshes can't show to be apart are asked of the kernel. Where they're close the meshes are made
// finer first, and a pair that turns about an axis one of them is round about is only looked at once, as it stays as it is.

/** The places on the way, each with where the parts are, and the joints that move with their values there. */
export interface Way { what: string; /** Along one joint from where the parts were, and not between two positions. */ ofJoint?: boolean; /** The joints that had to go along with the one it's of, by their mates' ids. */ along?: string[]; places: { poses: Map<string, Pose>; joints: Record<string, JointValue> }[] }

const breathe = () => new Promise((r) => setTimeout(r));
const spread = (n: number) => Array.from({ length: n }, (_, i) => i / (n - 1));

/** Along one joint, from a value to another. The others stay as they are, but for those the parts tie to it. */
export async function jointWay(mate: MateData, key: keyof JointValue, from: number, to: number, steps: number): Promise<Way | string> {
  const places: Way['places'] = [];
  let at: { poses: Map<string, Pose>; turned?: Map<string, number> } = { poses: posesNow() };
  const whole = coupledNow(mate.id, key), along = new Set<string>();
  for (const t of spread(steps)) {
    const v = from + (to - from) * t;
    // A turn is told within half a turn of none, and it goes on from where it is, the short way. With relations it's told whole.
    const now = jointValues(at.poses, at.turned).get(mate.id)?.turn ?? 0;
    const next = jointPoses(new Map([[mate.id, { [key]: key === 'turn' && !whole ? v + 360 * Math.round((now - v) / 360) : v }]]), at);
    if (typeof next === 'string') return `The parts can't get to ${Number(v.toFixed(3))}${key === 'turn' ? '°' : ' mm'}. ${next}`;
    at = next;
    for (const j of next.along) along.add(j.mate);
    places.push({ poses: next.poses, joints: { [mate.id]: { [key]: v } } });
    await breathe();
  }
  return { what: mate.name, ofJoint: true, ...(along.size ? { along: [...along] } : {}), places };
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
export interface Worst extends Pair { volume: number; offBy?: number; place: number; places: number; /** Each of those places. */ on: number[]; /** Places where it couldn't be told. */ doubt?: number[] }
/** The stretches of the way two parts run into each other on, by their first and last places, with the checked places just outside where they're clear of each other. */
export function stretches(w: Worst, checked: number): { from: number; to: number; before: number | null; after: number | null }[] {
  const on = [...w.on].sort((a, b) => a - b), clear = (p: number) => (p >= 0 && p < checked && !w.doubt?.includes(p) ? p : null), out: ReturnType<typeof stretches> = [];
  for (const p of on) { const last = out.at(-1); if (last && last.to === p - 1) last.to = p; else out.push({ from: p, to: p, before: null, after: null }); }
  return out.map((s) => ({ ...s, before: clear(s.from - 1), after: clear(s.to + 1) }));
}
/** A pair that couldn't be told about somewhere. */
export interface Unsure extends Pair { why: string; place: number }
/** The closest two parts come without running into each other: `gap`, which can be off by `offBy` either way. */
export interface Close extends Pair { gap: number; offBy: number; place: number }
/** Whether a gap may as well be none: nothing tells how wide it is, only that it's no wider than twice that. */
export const touching = (c: Close) => c.gap - c.offBy < 1e-6;
/** Which pairs a check is of, by their instances, copies going with what they're of: ones with any of `parts`, or just `pairs`. */
export interface Only { parts?: string[]; pairs?: [string, string][] }
export interface Travel { way: Way; tab: string; of: ReturnType<typeof madeOf>; still: Still[]; /** How many places from the start were checked. */ checked: number; clashes: Worst[]; unsure: Unsure[]; closest: Close[]; /** Pairs that turn in place, so that what's between them stays the same, with their gaps. */ inPlace: Close[]; /** What it was held to. */ only: Only; /** How many pairs it's of. */ pairs: number; /** Pairs left out somewhere as a screw in its thread. */ threaded: number }

/** What a check holds for: the parts and what joins them, but not where they are, as showing a place it found moves them. */
const madeOf = () => ({ text: JSON.stringify([asm().instances.map((i) => [i.id, i.hidden, i.fixed]), asm().mates.map((m) => [m.id, m.suppressed, m.flip, m.back, m.quarter, m.offset, m.limits]), asm().groups?.map((g) => [g.id, g.suppressed]), asm().relations, asm().patterns, asm().replicates]), parts: asm().instances.map(partOf) });

const [found, setFound] = createSignal<Travel | null>(null);
export const travel = () => (found()?.tab === activeTabId() ? found() : null);
/** Two parts that keep still against each other all along a joint's way, and where the second is from the first. */
interface Still { a: string; b: string; at: Pose; size: number }
/**
 * What the way leaves as it is, by which a result is told to be of another pose: once another joint has been turned, the
 * way of this one leads somewhere else. The joint itself may be anywhere, as showing a place that was found moves it.
 * Between named positions there's nothing of the kind, as those stay where they are.
 */
function stillOn(way: Way): Still[] {
  if (!way.ofJoint) return [];
  const { instances } = asm(), size = (id: string) => partOf(instances.find((i) => i.id === id)!)?.size ?? 1, firsts: string[] = [], out: Still[] = [];
  for (const { id: b } of instances) {
    const from = (a: string, k: number) => poseFrom(way.places[k].poses.get(a)!, way.places[k].poses.get(b)!);
    const a = firsts.find((f) => { const at = from(f, 0), reach = size(f) * 2 + size(b) + Math.hypot(...at.p); return way.places.every((_, k) => apart(from(f, k), at, reach) < 1e-6); });
    if (a) out.push({ a, b, at: from(a, 0), size: size(b) }); else firsts.push(b);
  }
  return out;
}
const movedSince = (still: Still[]) => { const now = posesNow(); return still.some((s) => { const a = now.get(s.a), b = now.get(s.b); return !!a && !!b && apart(poseFrom(a, b), s.at, s.size) > 1e-3; }); };
/** Whether what was found is of parts, joints or a pose that aren't there any more. */
export const travelStale = () => { const t = travel(), now = madeOf(); return !!t && (t.of.text !== now.text || t.of.parts.some((p, i) => p !== now.parts[i]) || movedSince(t.still)); };
/** How far a check has got, 0 to 1, or null when there's none. */
export const [travelling, setTravelling] = createSignal<number | null>(null);
let stopping = false;
export const stopTravel = () => { stopping = true; };

/** How many of the closest pairs are told. The gaps of others aren't worked out, only that they're wider. */
const CLOSEST = 5;
/** How many places a question to the kernel waits for others to go with it. The first place's don't, as most of what's only looked at once is there. */
const HELD = 4;
/** The widest gap, in mm, that a pair that turns in place is told with. */
const IN_PLACE = 0.2;
/** About how long one question to the kernel may take, in ms, as nothing else can be asked of it meanwhile. */
const ASK = 500;

const conj = (q: Quat): Quat => [-q[0], -q[1], -q[2], q[3]];
/** How far two poses of a part that size are apart, at most. */
const apart = (a: Pose, b: Pose, size: number) => {
  const turned = 2 * Math.hypot(a.q[0] - b.q[0], a.q[1] - b.q[1], a.q[2] - b.q[2], a.q[3] - b.q[3]), other = 2 * Math.hypot(a.q[0] + b.q[0], a.q[1] + b.q[1], a.q[2] + b.q[2], a.q[3] + b.q[3]);
  return Math.hypot(a.p[0] - b.p[0], a.p[1] - b.p[1], a.p[2] - b.p[2]) + size * Math.min(turned, other);
};
const stillSame = (a: Pose, b: Pose, size: number) => apart(a, b, size) < 1e-6;

type Result = Pick<Travel, 'checked' | 'clashes' | 'unsure' | 'closest' | 'inPlace' | 'threaded' | 'pairs'>;
/** The last check, if it ended early, to go on with. */
let begun: { of: Travel; run: Sweep } | null = null;
/** Whether the check that's shown ended early and can go on from there. */
export const canGoOn = () => { const t = travel(); return !!t && begun?.of === t && t.checked < t.way.places.length && !travelStale(); };

/** Checks a way, with what it found in `travel`. It ends early if it's stopped, or after `most` ms. Gives why it couldn't, if so. */
export const checkTravel = (way: Way, most = Infinity, only: Only = {}) => check(most, async () => ({ way, only, tab: activeTabId(), of: madeOf(), still: stillOn(way), run: await startSweep(way, only) }));
/** Goes on with one that ended early, and adds to what it found. */
export async function goOn(most = Infinity): Promise<string | null> {
  if (!canGoOn()) return travel() && travelStale() ? 'The assembly has changed since, so the check has to start again.' : 'There’s no check that ended early to go on with.';
  const { of: t, run } = begun!;
  return check(most, async () => ({ way: t.way, only: t.only, tab: t.tab, of: t.of, still: t.still, run }));
}

async function check(most: number, start: () => Promise<Pick<Travel, 'way' | 'only' | 'tab' | 'of' | 'still'> & { run: Sweep }>): Promise<string | null> {
  if (travelling() !== null) return 'A travel is being checked already.';
  stopping = false;
  setTravelling(0);
  const tab = activeTabId(), ends = performance.now() + most;
  try {
    const { run, ...of } = await start();
    const result = await run(() => stopping || activeTabId() !== tab || performance.now() > ends, setTravelling);
    const t: Travel = { ...of, ...result };
    begun = result.checked < of.way.places.length ? { of: t, run } : null;
    setFound(t);
    return null;
  } catch (e) {
    begun = null;
    return `The check couldn't finish. ${(e as Error).message}`;
  } finally {
    setTravelling(null);
  }
}

/** The one axis a part turns about as another sees it, going through these places from it, if that's all it does. */
function turnsAbout(at: Pose[], size: number): Axis | null {
  const back = (p: Pose): Pose => { const q = conj(p.q); return { q, p: quatRotate(q, [-p.p[0], -p.p[1], -p.p[2]]) }; };
  const moves = at.map((p) => poseFrom(back(p), back(at[0])));
  const turn = (m: Pose) => Math.hypot(m.q[0], m.q[1], m.q[2]);
  const { p, q } = moves.reduce((x, m) => (turn(m) > turn(x) ? m : x)), sine = turn({ p, q });
  if (sine < 1e-4) return null;
  // About the axis through o, p is o less o turned, which is solved for o square to the axis.
  const z = [q[0] / sine, q[1] / sine, q[2] / sine] as V3, along = p[0] * z[0] + p[1] * z[1] + p[2] * z[2], cot = q[3] / sine;
  if (Math.abs(along) > 1e-6) return null;
  const o = [p[0] + cot * (z[1] * p[2] - z[2] * p[1]), p[1] + cot * (z[2] * p[0] - z[0] * p[2]), p[2] + cot * (z[0] * p[1] - z[1] * p[0])].map((v) => v / 2) as V3;
  const stays = (m: Pose) => {
    const there = quatRotate(m.q, o), dir = quatRotate(m.q, z);
    return Math.hypot(there[0] + m.p[0] - o[0], there[1] + m.p[1] - o[1], there[2] + m.p[2] - o[2]) < 1e-6 && size * Math.hypot(dir[0] - z[0], dir[1] - z[1], dir[2] - z[2]) < 1e-6;
  };
  return moves.every(stays) ? { o, z } : null;
}

/** Looks at the places from where it had got to, until it's `over`. */
type Sweep = (over: () => boolean, told: (share: number) => void) => Promise<Result>;
/** The check itself, which shows nothing and keeps nothing: also for what runs beside the person's own. */
export const sweep = async (way: Way, over: () => boolean, told: (share: number) => void = () => {}, only: Only = {}): Promise<Result> => (await startSweep(way, only))(over, told);
async function startSweep(way: Way, only: Only): Promise<Sweep> {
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
  const wanted = (a: string, b: string) => (!only.parts && !only.pairs) || !!only.parts?.some((x) => x === a || x === b) || !!only.pairs?.some(([x, y]) => (x === a && y === b) || (x === b && y === a));
  const pairs: [number, number][] = [];
  for (let i = 0; i < uses.length; i++) for (let j = i + 1; j < uses.length; j++) if (lots[i] !== lots[j] && wanted(uses[i].instance, uses[j].instance)) pairs.push([i, j]);

  const name = ([i, j]: [number, number]): Pair => ({ a: uses[i].name, b: uses[j].name, instances: [uses[i].instance, uses[j].instance] });
  const clashes = new Map<number, Worst>(), unsure = new Map<number, Unsure>(), close = new Map<number, Close>(), threaded = new Set<number>();
  const doubt = new Map<number, number[]>();
  const near = (n: number, gap: Gap, place: number) => {
    const c = { gap: (gap.least + gap.most) / 2, offBy: (gap.most - gap.least) / 2 };
    if (c.gap < (close.get(n)?.gap ?? Infinity)) close.set(n, { ...name(pairs[n]), ...c, place });
  };
  /** Pairs whose turning changes nothing between them, once that's known, and so are looked at in one place only. */
  const alike = new Map<number, boolean>();
  const inPlace = (n: number, gap: Gap) => {
    let is = alike.get(n);
    if (is === undefined) {
      const [i, j] = pairs[n], a = uses[i].mesh, b = uses[j].mesh, more = Number.isFinite(gap.most) ? gap.most : 1, wider = (r: ReturnType<typeof reachOf>) => ({ r: r.r + more, from: r.from - more, to: r.to + more });
      const inA = turnsAbout(at.map((p) => poseFrom(p[i], p[j])), a.size + b.size), inB = inA && turnsAbout(at.map((p) => poseFrom(p[j], p[i])), a.size + b.size);
      is = !!inA && !!inB && (roundWithin(a, inA, wider(reachOf(b, onto(inA, at[0][i], at[0][j])))) || roundWithin(b, inB, wider(reachOf(a, onto(inB, at[0][j], at[0][i])))));
      alike.set(n, is);
    }
    return is;
  };
  /** An axis on one part as the other has it. */
  const onto = ({ o, z }: Axis, own: Pose, other: Pose): Axis => { const { p, q } = poseFrom(other, own), there = quatRotate(q, o); return { o: [there[0] + p[0], there[1] + p[1], there[2] + p[2]], z: quatRotate(q, z) }; };
  /** Past this a gap isn't among the closest. */
  const worth = () => { const l = [...close].filter(([n]) => !alike.get(n)).map(([, c]) => c.gap + c.offBy).sort((a, b) => a - b); return l[CLOSEST - 1] ?? Infinity; };

  interface Question { pair: number; place: number; from: Pose; gap: Gap }
  let queue: Question[] = [], size = 4, last = performance.now();
  const pause = async () => { if (performance.now() - last > 12) { await breathe(); last = performance.now(); } };
  const askKernel = async (some: Question[]) => {
    const started = performance.now();
    const asked = cells(some), r = await askShared(ask, asked);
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
      clashes.set(q.pair, { ...(more ? { ...name(pairs[q.pair]), volume: x.volume, ...(x.off_by ? { offBy: x.off_by } : {}), place: q.place } : was), places: (was?.places ?? 0) + 1, on: [...(was?.on ?? []), q.place] });
    }
    for (const x of left) {
      if (!('why' in x)) continue;
      const q = some[x.a >> 1];
      hit.add(x.a >> 1);
      doubt.set(q.pair, [...(doubt.get(q.pair) ?? []), q.place]);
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
  /** How far apart two are, with finer meshes where those that are drawn can't tell or it's among the closest. */
  const look = (m: Maybe): Gap | 'ask' | null => {
    const [i, j] = pairs[m.pair], a = treeOf(uses[i].mesh), b = treeOf(uses[j].mesh), off = a.nodeUnder[0] + b.nodeUnder[0];
    const limit = worth();
    if (m.apart > off && m.apart >= limit) return null;
    const known = close.get(m.pair), below = known ? Math.max(known.gap + known.offBy, off + 1e-6) : Infinity;
    const gap = gapBetween(a, b, m.from, below);
    m.gap = gap;
    if (gap.least > 0 && ((gap.most - gap.least) / 2 < gap.least * 0.05 || gap.least >= limit)) return mayBeInside(a, b, m.from) ? 'ask' : gap;
    const c = fineTreeOf(uses[i].mesh), d = fineTreeOf(uses[j].mesh), finer = gapBetween(c, d, m.from, Math.min(Math.max(gap.most, 1e-3) * 1.01, below));
    m.gap = { least: Math.max(gap.least, Math.min(finer.least, gap.most)), most: Math.min(gap.most, finer.most) };
    return finer.least > 0 && !mayBeInside(c, d, m.from) ? m.gap : 'ask';
  };
  interface Maybe { pair: number; apart: number; from: Pose; gap: Gap }
  // Where it has got to: the place, what's left to look at there, and up to where all is known.
  let place = 0, maybe: Maybe[] | null = null, checked = 0;
  const once = new Set<number>();
  const result = (): Result => {
    const free = [...close].filter(([n]) => !clashes.has(n) && !unsure.has(n)), told = (list: typeof free) => list.map(([, c]) => c).sort((a, b) => a.gap - b.gap);
    // One that turns in place is as it is at every place, though it was only looked at once.
    for (const n of once) if (clashes.has(n)) clashes.set(n, { ...clashes.get(n)!, places: checked, on: Array.from({ length: checked }, (_, i) => i) });
    return {
      checked,
      pairs: pairs.length,
      threaded: threaded.size,
      clashes: [...clashes].map(([n, c]) => (doubt.has(n) ? { ...c, doubt: doubt.get(n) } : c)).sort((a, b) => b.volume - a.volume),
      unsure: [...unsure].filter(([n]) => !clashes.has(n)).map(([, u]) => u),
      closest: told(free.filter(([n]) => !alike.get(n))).slice(0, CLOSEST),
      inPlace: told(free.filter(([n]) => alike.get(n))).filter((c) => c.gap - c.offBy < IN_PLACE),
    };
  };
  return async (over, told) => {
    last = performance.now();
    while (place < at.length && !over()) {
      if (!maybe) {
        const poses = at[place], middles = uses.map((u, i) => middle(u.mesh, poses[i])), list: Maybe[] = [];
        // The nearest by their boxes first, as once the closest are known the rest needn't be looked at.
        const limit = worth();
        for (let n = 0; n < pairs.length; n++) {
          const [i, j] = pairs[n], a = uses[i].mesh, b = uses[j].mesh, c = middles[i], d = middles[j];
          if (once.has(n) || Math.hypot(c[0] - d[0], c[1] - d[1], c[2] - d[2]) - a.size - b.size > Math.max(limit, 1 + (a.size + b.size) * 0.01)) continue;
          const from = poseFrom(poses[i], poses[j]);
          list.push({ pair: n, from, apart: boxGap(a, b, from), gap: { least: 0, most: Infinity } });
          if (n % 256 === 0) await pause();
        }
        maybe = list.sort((x, y) => y.apart - x.apart);
      }
      while (maybe.length && !over()) {
        const m = maybe.pop()!, gap = look(m);
        if (gap) {
          if (inPlace(m.pair, m.gap)) once.add(m.pair);
          if (gap === 'ask') queue.push({ pair: m.pair, place, from: m.from, gap: m.gap });
          else near(m.pair, gap, place);
        }
        await pause();
      }
      const all = !maybe.length;
      while (queue.length && (queue.length >= size || (all && (place === at.length - 1 || place - queue[0].place >= HELD || !place))) && !over()) {
        const some = queue.slice(0, size);
        await askKernel(some);
        queue = queue.slice(some.length);
      }
      if (all) {
        place++;
        maybe = null;
      }
      // What's still waiting for the kernel hasn't been checked, nor has the place it was stopped in.
      checked = Math.min(place, queue[0]?.place ?? place);
      told(checked / at.length);
    }
    // Stopped after the last place was looked at, what was left to ask is asked when it goes on.
    while (queue.length && place === at.length && !over()) {
      const some = queue.slice(0, size);
      await askKernel(some);
      queue = queue.slice(some.length);
    }
    checked = Math.min(place, queue[0]?.place ?? place);
    return result();
  };
}
