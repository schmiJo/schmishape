import { connectorAt, edgeSpots, faceSpots, type Spot } from '../assembly/connectors';
import type { ConnectorRef, MateData } from '../assembly/model';
import type { PartMesh } from '../assembly/parts';
import { adjustedFrame, apply, jointValue, MATE_LIMITS, solve, type Limits, type MateType, type Offset, type Pose, type Range, type SolverMate } from '../assembly/solver';
import { cross, dot, length, quatRotate, scale, sub, type V3 } from '../viewport/math';

/**
 * A mate from Onshape, put on the parts here. Onshape gives a coordinate system on each part and no word of which face or
 * edge it's on, and a mate here is on a face or an edge. So a place there is looked for that says the same, and how the two
 * are turned and set apart is taken from where the parts are, which is where Onshape's own mates have put them. That way
 * nothing moves when the assembly is opened.
 */

/** A coordinate system in a part's own coordinates, in mm. */
export interface System { o: V3; x: V3; z: V3 }
export interface End { part: PartMesh; pose: Pose; cs: System; id: string }

const NEAR = 1e-3, ALONG = 1 - 1e-6;
const parallel = (a: V3, b: V3) => Math.abs(dot(a, b)) > ALONG;

const memo = new WeakMap<PartMesh, Spot[]>();
function spotsOf(part: PartMesh): Spot[] {
  let all = memo.get(part);
  if (!all) memo.set(part, (all = [...part.faces.flatMap((f, i) => (f ? faceSpots(part, i).flatMap((s) => (s.center ? [s, s.center] : [s])) : [])), ...part.edges.flatMap((e, i) => (e ? edgeSpots(part, i) : []))]));
  return all;
}
/** Whether a coordinate system is at a place of this part where a mate could be. */
export const spotAt = (part: PartMesh, cs: System) => spotsOf(part).some((s) => length(sub(s.frame.o, cs.o)) < NEAR && parallel(s.frame.z, cs.z));

/** The place on a part that serves a kind of mate as Onshape's coordinate system does, the very same one if it's there. */
function spotFor(type: MateType, { part, cs }: End): Spot | null {
  let best: Spot | null = null, least = Infinity;
  for (const s of spotsOf(part)) {
    const d = sub(s.frame.o, cs.o), away = length(d);
    if (type !== 'ball' && !parallel(s.frame.z, cs.z)) continue;
    const beside = length(sub(d, scale(cs.z, dot(d, cs.z))));
    // What turns about an axis has to be on it, and a ball is at one point. Anything else can be set apart by an offset.
    if (type === 'ball' && away > NEAR) continue;
    if (['revolute', 'cylindrical', 'pin-slot'].includes(type) && beside > NEAR) continue;
    if (type === 'pin-slot' && !parallel(s.frame.x, cs.x)) continue;
    // Of those at the same distance, the one that looks the same way, and a face before an edge.
    const cost = away + (beside > NEAR ? 1e3 : 0) + (dot(s.frame.z, cs.z) < 0 ? NEAR / 2 : 0);
    if (cost < least - 1e-9) [best, least] = [s, cost];
  }
  return best;
}

const world = (e: { pose: Pose }, f: { o: V3; x: V3; z: V3 }) => ({ o: apply(e.pose, f.o), x: quatRotate(e.pose.q, f.x), z: quatRotate(e.pose.q, f.z) });
const degrees = (v: number) => (v * 180) / Math.PI;
const clean = (v: number) => (Math.abs(v) < 1e-6 ? 0 : Number(v.toPrecision(12)));
const nearest = (turn: number) => turn - 360 * Math.round(turn / 360);

export type Joined = Pick<MateData, 'type' | 'a' | 'b' | 'ca' | 'cb' | 'flip' | 'quarter' | 'offset' | 'limits'>;
/** `sense` is which way the joint counts up here as against Onshape, for what's coupled with it. */
export type Join = { mate: Joined; sense: 1 | -1; note?: string; /** Its turn's limits would hold counted the other way too, and no answer has shown yet which way that is. */ unsure?: boolean } | { why: string };

/** Which of a joint's offsets hold it still, by its type. The other ones are where it has got to. */
const HELD: Partial<Record<MateType, (keyof Offset)[]>> = { fastened: ['x', 'y', 'z'], revolute: ['z'], slider: ['x', 'y'], planar: ['z'], 'pin-slot': ['z'] };

export function join(type: MateType, a: End, b: End, limits?: Limits): Join {
  const sa = spotFor(type, a), sb = spotFor(type, b);
  if (!sa || !sb) return { why: 'there’s no face or edge here where it was' };
  const wa = world(a, sa.frame), wb = world(b, sb.frame), flip = type !== 'ball' && dot(wa.z, wb.z) < 0;
  const facing = (quarter: number) => { const f = world(b, adjustedFrame(sb.frame, flip, quarter)), y = cross(f.z, f.x); return { ...f, y, turn: degrees(Math.atan2(dot(wa.x, y), dot(wa.x, f.x))) }; };
  // A joint that can't turn has its two sides turned as they are. Quarter turns are what its dialog has a button for.
  const still = type === 'fastened' || type === 'slider', quarter = still ? ((Math.round(facing(0).turn / 90) % 4) + 4) % 4 : 0;
  const f = facing(quarter), d = sub(wa.o, f.o);
  const offset: Offset = {};
  for (const k of HELD[type] ?? []) { const v = clean(dot(d, f[k as 'x' | 'y' | 'z'])); if (v) offset[k] = v; }
  if (still && Math.abs(f.turn) > 1e-5) offset.turn = clean(f.turn);
  const mate: Joined = { type, a: a.id, b: b.id, ca: connectorAt(sa), cb: connectorAt(sb), flip, quarter, ...(Object.keys(offset).length ? { offset } : {}) };
  const poses = new Map([[a.id, a.pose], [b.id, b.pose]]), solver: SolverMate = { id: 'm', name: '', type, a: a.id, b: b.id, fa: ref(mate.ca), fb: ref(mate.cb), flip, quarter, offset: mate.offset };

  // Onshape counts from where its own two coordinate systems meet, and here it's from where these do.
  const ca = world(a, a.cs), cb = world(b, b.cs), sense: 1 | -1 = dot(f.z, cb.z) < 0 ? -1 : 1;
  const theirs = { turn: degrees(Math.atan2(dot(ca.x, cross(cb.z, cb.x)), dot(ca.x, cb.x))), travel: type === 'pin-slot' ? dot(sub(ca.o, cb.o), ca.x) : dot(sub(ca.o, cb.o), cb.z) };
  const ours = type === 'parallel' || type === 'ball' ? null : jointValue(solver, poses);
  let note: string | undefined, unsure = false, way: 1 | -1 = sense;
  if (ours && limits) for (const k of MATE_LIMITS[type] ?? []) {
    const r = limits[k];
    if (!r || r.every((v) => v === null)) continue;
    const slack = k === 'turn' ? 1e-3 : 1e-4;
    const same = k === 'turn' ? sense : type === 'pin-slot' && dot(wa.x, ca.x) < 0 ? -1 : type === 'pin-slot' ? 1 : sense;
    // Onshape counts where the first part is, along the second one's Z. Real answers show that for travel; for turns it's
    // taken to be the same, unless only the other way has it within its limits.
    const at = [1, -1].map((s) => (s < 0 && k === 'travel' ? null : within(s * theirs[k], r, k, slack))), i = at.findIndex((v) => v !== null);
    if (i < 0) { note = 'has limits, and is outside them now, so they were left out. Set them again'; continue; }
    if (i === 0 && at[1] !== null && !(r[0] !== null && r[1] !== null && Math.abs(r[0] + r[1]) < slack && Math.abs(at[0]!) < slack)) unsure = true;
    const s = (i ? -same : same) as 1 | -1, by = ours[k] - s * at[i]!;
    const [lo, hi] = r.map((v) => (v === null ? null : clean(s * v + by)));
    let out: Range = s < 0 ? [hi, lo] : [lo, hi];
    // Turns are the same a whole turn on. The least is kept within one of nothing.
    if (k === 'turn') { const by = 360 * Math.round((ours.turn - middle(out, ours.turn)) / 360); out = out.map((v) => (v === null ? null : clean(v + by))) as Range; }
    (mate.limits ??= {})[k] = out;
    way = s;
  }
  solver.limits = mate.limits;

  // Seen to by the solver itself: a mate that would move a part from where Onshape has it isn't the same mate.
  const size = Math.max(1, a.part.size, b.part.size);
  const held = solve([{ id: a.id, pose: a.pose, fixed: false, center: a.part.center, size: a.part.size }, { id: b.id, pose: b.pose, fixed: true, center: b.part.center, size: b.part.size }], [solver], { quick: true });
  const now = held.poses.get(a.id)!;
  const moved = Math.max(...[a.part.min, a.part.max, a.part.center].map((p) => length(sub(apply(now, p), apply(a.pose, p)))));
  if (held.failed.length || moved > 1e-3 * size) return { why: 'the parts aren’t where it would have them' };
  return { mate, sense: way, note, unsure };
}
const ref = (c: ConnectorRef) => c.frame;
const middle = (r: Range, otherwise: number) => (r[0] !== null && r[1] !== null ? (r[0] + r[1]) / 2 : otherwise);
/** The value as the limits count it, whole turns on or back if need be, or null if it isn't within them. */
function within(v: number, [lo, hi]: Range, k: keyof Limits, slack: number): number | null {
  for (const turns of k === 'turn' ? [0, 1, -1, 2, -2] : [0]) {
    const x = (k === 'turn' ? nearest(v) : v) + 360 * turns;
    if ((lo === null || x >= lo - slack) && (hi === null || x <= hi + slack)) return x;
  }
  return null;
}
