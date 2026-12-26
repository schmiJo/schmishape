import type { AssemblyResult } from '../engine/client';
import { poseFrom, type Pose } from '../assembly/solver';
import { knownStudio } from '../assembly/parts';
import type { Placed } from '../assembly/placed';
import { add, cross, dot, normalize, quatFromBasis, quatRotate, scale, sub, type V3 } from '../viewport/math';
import { standardOf } from './parts';
import { chainsOf, threadsOf } from './site';
import { THREADS } from './tables';

// A screw is usually drawn at its thread's outside diameter and a tapped hole or nut at its drill's, so where one is in the
// other they share a ring of volume that's the thread itself. That's left out of the checks, and only that: the kernel is
// asked again with the screw as slim as the hole just where the thread is, and what it still finds is a real overlap.

type Use = Placed['uses'][number];
export const poseOfUse = ({ at }: Pick<Use, 'at'>): Pose => ({ p: at.origin, q: quatFromBasis(at.x, at.y, at.z) });

/** How far a thread's axis can be off a screw's, in mm and as a slope, for the screw to be in it. */
const OFF = 0.02, TILT = 1e-3;
/** How far a shank's diameter can be off its thread's. */
const NEAR = 0.01;

/** A stretch of a shank that's in a thread, in the screw's own coordinates, and the bore there. */
export interface InThread { from: V3; along: V3; length: number; outer: number; bore: number }

/**
 * Where a part is in the threads another one has: a round shank of the thread's outside diameter, on its axis, for as far
 * as the thread goes. It's told by the shank's shape, so a screw of the person's own is one as a standard one is.
 */
export function inThread(placed: Pick<Placed, 'parts'>, screw: number, other: number, from: Pose): InThread[] {
  const a = placed.parts[screw], b = placed.parts[other];
  return threadsOf(b.mesh, b.holes ?? knownStudio(b.tab)?.holes, standardOf(b.tab)).flatMap((t) => {
    const { d, pitch } = THREADS[t.size], p = quatRotate(from.q, t.from), o = add(p, from.p), z = quatRotate(from.q, t.along), end = add(o, scale(z, t.length));
    return chainsOf(a.mesh).flatMap((c) => {
      if (c.hollow) return [];
      const along = (x: V3) => dot(sub(x, c.origin), c.axis), off = (x: V3) => Math.hypot(...sub(sub(x, c.origin), scale(c.axis, along(x))));
      if (Math.abs(dot(z, c.axis)) < 1 - TILT * TILT || off(o) > OFF || off(end) > OFF) return [];
      const lo = Math.min(along(o), along(end)), hi = Math.max(along(o), along(end));
      const shanks = c.segments.filter((s) => s.surface === 'cylinder' && Math.abs(2 * s.r[0] - d) < NEAR && Math.min(s.to, hi) - Math.max(s.from, lo) > 1e-4);
      if (!shanks.length) return [];
      // A turn further than the shank at each end, for a tip that narrows.
      const start = Math.max(lo, Math.min(...shanks.map((s) => s.from)) - pitch), stop = Math.min(hi, Math.max(...shanks.map((s) => s.to)) + pitch);
      return [{ from: add(c.origin, scale(c.axis, start)), along: c.axis, length: stop - start, outer: d, bore: t.bore }];
    });
  });
}

const round = (v: number) => Math.round(v * 1e6) / 1e6;
/** A Part Studio's document with some of its parts as slim as the holes they're screwed into, just where the threads are. */
export function slimmed(text: string, cuts: Map<string, InThread[]>): string {
  const doc = JSON.parse(text);
  let id: number = doc.next_id;
  for (const [body, list] of cuts) for (const c of list) {
    const x = normalize(cross(Math.abs(c.along[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0], c.along)), ring = (r: number) => ({ type: 'circle', cx: 0, cy: 0, r: round(r) });
    doc.features.push(
      { id, name: 'Thread sketch', type: 'sketch', plane: { origin: c.from, x, z: c.along }, regions: [{ outer: ring(c.outer / 2 + 0.1), holes: [ring(c.bore / 2 - 0.005)] }] },
      { id: id + 1, name: 'Thread', type: 'extrude', sketch: id, start: 0, length: round(c.length), mode: 'remove', bodies: [body] },
    );
    id += 2;
  }
  return JSON.stringify({ ...doc, next_id: id });
}

/** Two parts at a place, and what they share besides a thread: null if neither is in the other's thread. */
export type Besides = { volume: number; off_by?: number } | { why: string } | null;

/** Asks again about pairs the kernel found something in, without the threads there are between them. */
export async function besidesThreads(placed: Pick<Placed, 'docs' | 'parts'>, pairs: { a: Use; b: Use }[], ask: (doing: string, p: Pick<Placed, 'docs' | 'parts' | 'uses'>) => Promise<AssemblyResult>): Promise<Besides[]> {
  const out: Besides[] = pairs.map(() => null);
  const found = pairs.map(({ a, b }, n) => {
    const pa = poseOfUse(a), pb = poseOfUse(b);
    for (const [s, o, from] of [[a, b, poseFrom(pa, pb)], [b, a, poseFrom(pb, pa)]] as const) {
      const cut = inThread(placed, s.part, o.part, from);
      if (cut.length) return { n, s, o, from, cut };
    }
    return null;
  }).filter((x) => x !== null);
  const check = async (some: typeof found) => {
    const docs: string[] = [], parts: Placed['parts'] = [], uses: Use[] = [], docAt = new Map<number, number>(), partAt = new Map<string, number>();
    // The screws of one Part Studio are slimmed in one copy of it, or in more where the same one is in to another depth.
    const copies: { from: number; doc: number; cuts: Map<string, InThread[]> }[] = [];
    const part = (p: Placed['parts'][number], doc: number) => {
      const key = `${doc} ${p.body}`;
      if (!partAt.has(key)) partAt.set(key, parts.push({ ...p, doc }) - 1);
      return partAt.get(key)!;
    };
    const slim = (p: Placed['parts'][number], cut: InThread[]) => {
      const as = (c: InThread[]) => JSON.stringify(c, (_, v) => (typeof v === 'number' ? round(v) + 0 : v));
      let copy = copies.find((c) => c.from === p.doc && (!c.cuts.has(p.body) || as(c.cuts.get(p.body)!) === as(cut)));
      if (!copy) copies.push(copy = { from: p.doc, doc: docs.push('') - 1, cuts: new Map() });
      copy.cuts.set(p.body, cut);
      return part(p, copy.doc);
    };
    const whole = (p: Placed['parts'][number]) => {
      if (!docAt.has(p.doc)) docAt.set(p.doc, docs.push(placed.docs[p.doc]) - 1);
      return part(p, docAt.get(p.doc)!);
    };
    // Each pair in a place of its own, far from the others.
    const size = (u: Use) => { const m = placed.parts[u.part].mesh; return m.size + Math.hypot(...m.center); };
    const wide = 10 + 4 * Math.max(...some.map((f) => size(f.s) + size(f.o))), side = Math.ceil(Math.cbrt(some.length));
    some.forEach(({ s, o, from, cut }, k) => {
      // The screw's own middle is at the middle of its place.
      const middle = placed.parts[s.part].mesh.center, cell = [k % side, Math.floor(k / side) % side, Math.floor(k / side / side)].map((c, i) => (c - (side - 1) / 2) * wide - middle[i]) as V3;
      uses.push(
        { ...s, part: slim(placed.parts[s.part], cut), at: { origin: cell, x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] } },
        { ...o, part: whole(placed.parts[o.part]), at: { origin: add(from.p, cell), x: quatRotate(from.q, [1, 0, 0]), y: quatRotate(from.q, [0, 1, 0]), z: quatRotate(from.q, [0, 0, 1]) } },
      );
    });
    for (const c of copies) docs[c.doc] = slimmed(placed.docs[c.from], c.cuts);
    const r = await ask('interference', { docs, parts, uses });
    for (const f of some) out[f.n] = { volume: 0 };
    for (const f of r.found!) out[some[f.a >> 1].n] = { volume: f.volume, ...(f.off_by ? { off_by: f.off_by } : {}) };
    for (const u of r.unknown!) out[some[u.a >> 1].n] = { why: u.why };
  };
  if (!found.length) return out;
  try {
    await check(found);
  } catch {
    // One that can't be slimmed is counted as it was found, and doesn't keep the others from being told.
    for (const f of found) try { await check([f]); } catch { out[f.n] = null; }
  }
  return out;
}
