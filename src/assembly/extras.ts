/**
 * What an assembly makes of its instances after the mates are solved, as the kernel's assemblies do: patterns and
 * replicates, which place copies from wherever their instances end up so they follow them, and exploded views, which
 * only move what's shown. Plain math, given a way to find each instance's part.
 */
import { add, cross, dot, quatFromBasis, quatMul, quatNormalize, quatRotate, scale, sub, type Quat, type V3 } from '../viewport/math';
import { connectorAt, faceSpots, facesAt, findSpot, refind } from './connectors';
import type { AssemblyData, ConnectorRef, InstanceData, ReplicateData } from './model';
import type { PartMesh } from './parts';
import { isHollow, outerShape } from '../standard/site';
import { apply, type Frame, type Pose } from './solver';

/**
 * A copy a pattern or replicate places: an id of its own, the instance it copies, and where it goes. `nth` tells the places
 * apart, and `by` is the instance those follow, which has a pattern's axis or a replicate's holes, or null for the assembly.
 */
export interface Copy { id: string; of: InstanceData; pose: Pose; from: string; nth: number; by: string | null }

const conj = (q: Quat): Quat => [-q[0], -q[1], -q[2], q[3]];
export const compose = (a: Pose, b: Pose): Pose => ({ p: add(a.p, quatRotate(a.q, b.p)), q: quatNormalize(quatMul(a.q, b.q)) });
export const inverse = (a: Pose): Pose => ({ p: scale(quatRotate(conj(a.q), a.p), -1), q: conj(a.q) });
const frameAsPose = (f: Frame): Pose => ({ p: f.o, q: quatFromBasis(f.x, cross(f.z, f.x), f.z) });
const turnAbout = (point: V3, axis: V3, degrees: number): Pose => {
  const h = (degrees * Math.PI) / 360;
  const n = Math.hypot(axis[0], axis[1], axis[2]) || 1;
  const q: Quat = [(axis[0] / n) * Math.sin(h), (axis[1] / n) * Math.sin(h), (axis[2] / n) * Math.sin(h), Math.cos(h)];
  return { p: sub(point, quatRotate(q, point)), q };
};

const AXES: Record<'x' | 'y' | 'z', V3> = { x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] };

/** Where a pattern's axis is in the assembly: one of X, Y and Z through the origin, or along a connector's Z, following its part. */
export function patternAxis(data: AssemblyData, axis: PatternAxis, partOf: (i: InstanceData) => PartMesh | undefined): { point: V3; dir: V3 } | null {
  if (typeof axis === 'string') return { point: [0, 0, 0], dir: AXES[axis] };
  const inst = data.instances.find((i) => i.id === axis.instance);
  const part = inst && partOf(inst);
  const f = part ? findSpot(part, axis.connector) ?? axis.connector.frame : axis.connector.frame;
  if (!inst) return null;
  return { point: apply(inst.pose, f.o), dir: quatRotate(inst.pose.q, f.z) };
}

export type PatternAxis = 'x' | 'y' | 'z' | { instance: string; connector: ConnectorRef };

/**
 * The places a replicate's copies go on its connector's instance: every other face like the connector's own, a cylinder
 * of the same radius the same way, holes with holes and shafts with shafts, a ball of the same
 * radius, or a flat face facing the same way, at the same kind of
 * spot on it, in that part's coordinates. With `whole`, only holes that are the same out to where they start.
 */
export const replicatePlaces = (part: PartMesh, c: ConnectorRef, whole = false): Frame[] => likePlaces(part, c, whole).slice(1).map((p) => p.frame);

/** The same with the connector's own place first, and the faces each is on: a round one can be in two halves. */
function likePlaces(part: PartMesh, kept: ConnectorRef, whole = false): { keys: string[]; frame: Frame }[] {
  const c = kept.kind === 'face' ? refind(part, kept) : null;
  const own = c && part.faces.find((f) => f.key === c.ref);
  if (!c || !own) return [];
  const mine = c.frame;
  const same = (k: string) => {
    const f = part.faces.find((x) => x.key === k)!;
    if (f.surface !== own.surface) return false;
    if (f.surface === 'plane') return dot(f.normal, own.normal) > 1 - 1e-6;
    if (Math.abs((f.radius ?? 0) - (own.radius ?? 0)) > 1e-6 * Math.max(1, own.radius ?? 1)) return false;
    if (f.surface === 'cylinder' || f.surface === 'cone') return !!f.axis && !!own.axis && Math.abs(dot(f.axis.direction, own.axis.direction)) > 1 - 1e-6 && isHollow(part, k) === isHollow(part, c.ref);
    return f.surface === 'sphere';
  };
  const keys = [...new Set(part.faces.map((f) => f.key))].filter((k) => k !== c.ref && same(k));
  const out = [{ keys: [c.ref], frame: mine }];
  const other: V3[] = [];
  for (const k of keys) {
    const i = part.faces.findIndex((f) => f.key === k);
    const spots = faceSpots(part, i).filter((s) => s.how === c.how);
    // The spot on this face where the connector's is on its own: for a hole, the same end of its axis.
    let best: Frame | null = null, score = -Infinity;
    for (const s of spots) {
      const d = dot(sub(s.frame.o, mine.o), mine.z);
      const v = -Math.abs(d) + (dot(s.frame.z, mine.z) > 0 ? 1e6 : 0);
      if (v > score) { score = v; best = s.frame; }
    }
    if (!best) continue;
    const at = (o: V3) => Math.hypot(...sub(o, best!.o)) < 1e-6, there = out.find((p) => at(p.frame.o));
    if (there) there.keys.push(k);
    if (there || other.some(at)) continue;
    if (whole && outerShape(part, k, best.o) !== outerShape(part, c.ref, mine.o)) { other.push(best.o); continue; }
    // Pointing the way the connector does.
    const z = dot(best.z, mine.z) < 0 ? scale(best.z, -1) : best.z;
    out.push({ keys: [k], frame: { o: best.o, z, x: mine.x } });
  }
  return out;
}

/**
 * Where a replicate's instances are on its target, and where their copies go. A mate between them says which of the like
 * places they're at, so any of those can be the one that was clicked. Without one it's the clicked place itself.
 */
export function replicateFrom(data: AssemblyData, r: Pick<ReplicateData, 'of' | 'target' | 'connector' | 'whole'>, part: PartMesh): { at: Frame; to: Frame[]; mated: boolean } | null {
  if (!r.connector) return null;
  const places = likePlaces(part, r.connector, r.whole);
  if (!places.length) return null;
  let seat: (typeof places)[number] | undefined;
  for (const m of data.mates) {
    const c = m.suppressed ? null : m.a === r.target && r.of.includes(m.b) ? m.ca : m.b === r.target && r.of.includes(m.a) ? m.cb : null;
    const o = c && findSpot(part, c)?.o;
    if (!c || !o) continue;
    const on = facesAt(part, c).map((f) => f.key);
    seat = places.find((p) => p.keys.some((k) => on.includes(k)));
    // Or on another face of the same hole, such as its countersink: in line with the place, and the nearest of those.
    const off = (f: Frame) => { const d = sub(o, f.o), along = dot(d, f.z); return { along: Math.abs(along), aside: Math.hypot(...sub(d, scale(f.z, along))) }; };
    seat ??= places.filter((p) => off(p.frame).aside < 1e-4).sort((a, b) => off(a.frame).along - off(b.frame).along)[0];
    if (seat) break;
  }
  const from = seat ?? places[0];
  return { at: from.frame, to: places.filter((p) => p !== from).map((p) => p.frame), mated: !!seat };
}

/** A click for a replicate's place, as the face it means: for an edge, such as a hole's rim, the one beside it that others are like. */
export function replicateSpot(part: PartMesh, c: ConnectorRef): ConnectorRef | null {
  if (c.kind === 'face') return c;
  const faces = facesAt(part, c).sort((a, b) => Number(a.surface === 'plane') - Number(b.surface === 'plane'));
  const spots = faces.flatMap((f) => {
    const off = (s: { frame: Frame }) => Math.hypot(...sub(s.frame.o, c.frame.o));
    const best = [...faceSpots(part, part.faces.indexOf(f))].sort((a, b) => off(a) - off(b))[0];
    return best ? [connectorAt(best)] : [];
  });
  return spots.find((s) => replicatePlaces(part, s).length) ?? spots[0] ?? null;
}

/** Every copy that patterns and replicates place, from where their instances are now. */
export function derivedCopies(data: AssemblyData, partOf: (i: InstanceData) => PartMesh | undefined): Copy[] {
  const out: Copy[] = [];
  const byId = new Map(data.instances.map((i) => [i.id, i]));
  for (const p of data.patterns ?? []) {
    if (p.suppressed) continue;
    const axis = patternAxis(data, p.axis, partOf);
    if (!axis) continue;
    // A count that an expression has brought out of range is said to be wrong, and doesn't fill the memory meanwhile.
    for (let k = 1; k < Math.min(1000, Math.floor(p.count)); k++) {
      const move: Pose = p.type === 'linear'
        ? { p: scale(axis.dir, (p.spacing * k) / (Math.hypot(...axis.dir) || 1)), q: [0, 0, 0, 1] }
        : turnAbout(axis.point, axis.dir, p.degrees * k);
      for (const id of p.of) {
        const seed = byId.get(id);
        if (seed && !seed.hidden) out.push({ id: `${p.id}.${k}.${id}`, of: seed, pose: compose(move, seed.pose), from: p.id, nth: k, by: typeof p.axis === 'string' ? null : p.axis.instance });
      }
    }
  }
  for (const r of data.replicates ?? []) {
    if (r.suppressed) continue;
    const target = byId.get(r.target);
    const part = target && partOf(target);
    if (!target || !part) continue;
    const from = replicateFrom(data, r, part);
    if (!from) continue;
    const at = frameAsPose(from.at);
    from.to.forEach((f, k) => {
      // Moved in the target part's coordinates from the connector's place to this one, then put back in the assembly.
      const local = compose(frameAsPose(f), inverse(at));
      const move = compose(target.pose, compose(local, inverse(target.pose)));
      for (const id of r.of) {
        const seed = byId.get(id);
        if (seed && !seed.hidden) out.push({ id: `${r.id}.${k + 1}.${id}`, of: seed, pose: compose(move, seed.pose), from: r.id, nth: k + 1, by: r.target });
      }
    });
  }
  return out;
}

/**
 * How far each instance moves in an exploded view shown `amount` of the way, 0 to 1: its steps go one after another,
 * each moving the instances it lists, and the copies of them, by its shift.
 */
export function explodeShifts(data: AssemblyData, explodeId: string, amount: number): Map<string, V3> {
  const out = new Map<string, V3>();
  const e = (data.explodes ?? []).find((x) => x.id === explodeId);
  if (!e || !e.steps.length) return out;
  const t = Math.max(0, Math.min(1, amount)) * e.steps.length;
  e.steps.forEach((s, i) => {
    const share = Math.max(0, Math.min(1, t - i));
    if (!share) return;
    for (const id of s.instances) out.set(id, add(out.get(id) ?? [0, 0, 0], scale(s.shift, share)));
  });
  return out;
}
