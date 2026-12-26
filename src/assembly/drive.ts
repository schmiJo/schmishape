import type { JointValue } from './model';
import { canStay, jointValue, loopedWith, MATE_LIMITS, solve, type JointRef, type Pose, type SolverBody, type SolverMate, type SolverRelation } from './solver';

/**
 * Joints going to values, with the others staying where they are. Plain math on the solver, with no assembly behind it, so
 * it can be tested on its own: scripts/test-drive.mjs.
 */
export interface Driven { poses: Map<string, Pose>; /** How far each joint that relations reach has turned, counting whole turns. */ turned: Map<string, number> }

const KEYS = ['turn', 'travel'] as const;

/**
 * Has joints go from where they are to where they should be, in small steps so that a big turn ends up the way round it was
 * meant, with others kept where they are if `keeps` says so. Gives why it can't be, which takes longer to find out than
 * that it can't, so only with `why`.
 */
export function drive(start: SolverBody[], given: SolverMate[], relations: SolverRelation[], from: ReadonlyMap<string, JointValue>, to: ReadonlyMap<string, JointValue>, keeps: (id: string, k: keyof JointValue) => boolean, why = false): Driven | { why: string } {
  let bodies = start, mates = given, most = 1;
  for (const [id, v] of to) if (v.turn !== undefined) most = Math.max(most, Math.ceil(Math.abs(v.turn - (from.get(id)?.turn ?? 0)) / 15));
  for (let n = 1; n <= most; n++) {
    const held = mates.map((m) => {
      const now = from.get(m.id), goal = to.get(m.id), hold: JointValue = {};
      for (const k of KEYS) {
        if (now?.[k] === undefined) continue;
        if (goal?.[k] !== undefined) hold[k] = now[k]! + ((goal[k]! - now[k]!) * n) / most;
        else if (keeps(m.id, k)) hold[k] = now[k];
      }
      return Object.keys(hold).length ? { ...m, hold } : m;
    });
    const r = solve(bodies, held, { relations, quick: true, whole: !why });
    if (r.failed.length) return { why: r.failed[0].reason };
    bodies = bodies.map((b) => ({ ...b, pose: r.poses.get(b.id) ?? b.pose }));
    if (r.turned.size) mates = mates.map((m) => (r.turned.has(m.id) ? { ...m, turned: r.turned.get(m.id) } : m));
  }
  return { poses: new Map(bodies.map((b) => [b.id, b.pose])), turned: new Map(mates.flatMap((m) => (m.turned === undefined ? [] : [[m.id, m.turned] as const]))) };
}

/**
 * The same for joints that are asked for. `follow` has those and what relations take along. Every other joint stays
 * exactly where it is, unless the parts tie it to these. Then as many stay as can, those no relation couples first: of two
 * hinges on one axis the other goes along, and in a loop of parts what has to. `along` has the ones that did.
 */
export function driveJoints(bodies: SolverBody[], mates: SolverMate[], relations: SolverRelation[], tied: SolverRelation[], from: ReadonlyMap<string, JointValue>, to: ReadonlyMap<string, JointValue>, follow: ReadonlyMap<string, JointValue>): (Driven & { along: JointRef[] }) | { why: string } {
  const refs = (of: ReadonlyMap<string, JointValue>) => [...of].flatMap(([mate, v]) => KEYS.filter((key) => v[key] !== undefined).map((key): JointRef => ({ mate, key })));
  const called = (j: JointRef) => `${j.mate}.${j.key}`, coupled = new Set(tied.flatMap((r) => [called(r.first), called(r.second)]));
  const goes = new Set(refs(follow).map(called)), others = refs(from).filter((j) => !goes.has(called(j)));
  const attempt = (list: JointRef[], why = false) => { const kept = new Set(list.map(called)); return drive(bodies, mates, relations, from, to, (id, k) => kept.has(`${id}.${k}`), why); };
  const tries: (() => JointRef[])[] = [
    () => others,
    () => canStay(bodies, mates, relations, refs(follow), [...others.filter((j) => !coupled.has(called(j))), ...others.filter((j) => coupled.has(called(j)))]),
    () => others.filter((j) => !coupled.has(called(j))),
  ];
  let last = '';
  for (const list of tries) {
    const kept = list(), key = kept.map(called).sort().join();
    // What can't be with one lot kept can't be with the same again.
    if (key === last) continue;
    last = key;
    const r = attempt(kept);
    if (!('why' in r)) return { ...r, along: movedOf(mates, from, r, others) };
  }
  // Past a bend where a loop has to let go of another joint than at the start, all of that loop is free. A joint outside it never is.
  const loop = loopedWith(bodies, mates, tied, follow.keys()), r = attempt(others.filter((j) => !loop.has(j.mate)), true);
  return 'why' in r ? { why: pastLimits(bodies, mates, relations, from, to, others) ?? r.why } : { ...r, along: movedOf(mates, from, r, others) };
}

/** Whose limits are in the way, where joints could go to their values without them. That says more than which mates don't hold together. */
function pastLimits(bodies: SolverBody[], mates: SolverMate[], relations: SolverRelation[], from: ReadonlyMap<string, JointValue>, to: ReadonlyMap<string, JointValue>, others: JointRef[]): string | null {
  const limited = others.filter(({ mate, key }) => mates.some((m) => m.id === mate && m.limits?.[key]?.some((v) => v !== null)));
  if (!limited.length) return null;
  const free = new Set(limited.map((j) => j.mate)), open = mates.map((m) => (free.has(m.id) ? { ...m, limits: undefined } : m)), loop = loopedWith(bodies, open, relations, to.keys());
  const r = drive(bodies, open, relations, from, to, (id, k) => !loop.has(id) && !to.get(id)?.[k]);
  if ('why' in r) return null;
  const said = limited.flatMap(({ mate, key }) => {
    const m = mates.find((x) => x.id === mate)!, v = jointValue(m, r.poses)[key], [least, most] = m.limits![key]!;
    const within = (key === 'turn' ? [v - 360, v, v + 360] : [v]).some((x) => (least === null || x >= least - 1e-3) && (most === null || x <= most + 1e-3));
    const range = least === null ? `at most ${round(most!)}` : most === null ? `at least ${round(least)}` : `from ${round(least)} to ${round(most)}`, unit = key === 'turn' ? '°' : ' mm';
    return within ? [] : [`${m.name} would have to go along to ${round(v)}${unit}, and its limits let it be ${range}${unit}.`];
  });
  return said.length ? said.join(' ') : null;
}
const round = (v: number) => Math.round(v * 100) / 100;

/** Which of these joints are somewhere else than they were. */
function movedOf(mates: SolverMate[], from: ReadonlyMap<string, JointValue>, at: Driven, of: JointRef[]): JointRef[] {
  const by = new Map(mates.map((m) => [m.id, m]));
  return of.filter(({ mate, key }) => {
    const m = by.get(mate);
    if (!m || !MATE_LIMITS[m.type]?.includes(key)) return false;
    const off = jointValue(m, at.poses)[key] - from.get(mate)![key]!;
    return Math.abs(key === 'turn' ? off - 360 * Math.round(off / 360) : off) > 1e-3;
  });
}
