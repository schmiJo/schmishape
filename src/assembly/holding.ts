import { batch, createSignal } from 'solid-js';
import { fmtNum } from '../features/words';
import { toast } from '../store/ui';
import { add, quatRotate, scale, type V3 } from '../viewport/math';
import { G, heldJoints, needed, weights, worstLoads, type LoadCase, type Payload, type Untold } from './loads';
import { partMass, waysAt, type Mechanism } from './mechanism';
import type { JointValue, LoadsData } from './model';
import { flyTo } from './motion';
import { asm, change, instanceName, jointPoses, mateFailures, mechanism, partOf, positionPoses } from './store';

/**
 * What each joint of the open assembly has to hold against gravity: as it stands, in the named positions, and at worst
 * anywhere in the joints' ranges. loads.ts has the sums. What's asked, a payload, which way is down and how strong the
 * motors are, is kept with the assembly.
 */
export const DOWNS = ['-z', '-y', '-x', 'z', 'y', 'x'] as const;
export type Down = (typeof DOWNS)[number] | V3;
export const downOf = (d: Down | undefined): V3 => {
  if (Array.isArray(d)) { const n = Math.hypot(...d); return scale(d, G / n); }
  const k = 'xyz'.indexOf((d ?? '-z').slice(-1)), s = (d ?? '-z').startsWith('-') ? -G : G;
  return [0, 1, 2].map((i) => (i === k ? s : 0)) as V3;
};
export const downWords = (d: Down | undefined) => (Array.isArray(d) ? `along ${d.map((x) => fmtNum(x)).join(', ')}` : `along ${(d ?? '-z').startsWith('-') ? '−' : '+'}${(d ?? '-z').slice(-1).toUpperCase()}`);

export const [loadsOpen, setLoadsOpen] = createSignal(false);
export const loadsAsked = (): LoadsData => asm().loads ?? {};
/** Keeps what's asked with the assembly, as one step to undo. With nothing left of it, it's as if it had never been. */
export const askLoads = (to: LoadsData) => change((data) => {
  const live = new Set(data.mates.map((m) => m.id)), motors = Object.fromEntries(Object.entries(to.motors ?? {}).filter(([k]) => live.has(k.slice(0, k.lastIndexOf('.')))));
  const kept: LoadsData = { ...(to.down && to.down !== '-z' ? { down: to.down } : {}), ...(to.payload ? { payload: to.payload } : {}), ...(Object.keys(motors).length ? { motors } : {}) };
  if (Object.keys(kept).length) data.loads = kept;
  else delete data.loads;
});

/** What a joint holds somewhere. Up is the way its value grows. N m, or N for one that slides. */
export interface At { load: number; /** The joints that make a difference to it, with where they are. */ joints: { name: string; key: string; turns: boolean; value: number }[]; /** Where to send the joints to be there. */ go: Map<string, JointValue> }
export interface JointLoad {
  /** As `m4.turn`, which is what a motor's limit goes by. */
  key: string;
  name: string;
  turns: boolean;
  /** Null where it can't be told, with why. */
  now: number | null;
  why?: string;
  places: { id: string; name: string; load: number }[];
  worst: (At & { sure: boolean; /** How many places were tried. */ tried: number }) | null;
  /** The other joints that the same motor holds. */
  with: string[];
  /** How many copies of it have a motor each. The loads are those of the one with the most. */
  copies: number;
}
export interface Loads { joints: JointLoad[]; /** What to know of them. */ notes: string[]; /** Whether every worst case is certain. */ sure: boolean; /** Whether the worst case goes by where some joints are now. */ stays: boolean }

const RAD = Math.PI / 180;
const keyOf = (m: Mechanism, i: number) => `${m.joints[i].mate}.${m.joints[i].type === 'revolute' ? 'turn' : 'travel'}`;
const unitOf = (m: Mechanism, i: number) => (m.joints[i].type === 'revolute' ? RAD : 1e-3);

/** Where a payload is in a mechanism, or why it's nowhere. */
function payloadIn(m: Mechanism, p: NonNullable<LoadsData['payload']>, partCenter: (id: string) => V3 | null): Payload | string {
  const put = (id: string, at: V3): Payload | null => {
    for (const [link, l] of m.links.entries()) { const x = l.parts.find((y) => y.id === id); if (x) return { link, at: scale(add(x.at.p, quatRotate(x.at.q, at)), 1e-3), mass: p.grams * 1e-3 }; }
    return null;
  };
  if ('instance' in p.at) {
    const c = partCenter(p.at.instance);
    return (c && put(p.at.instance, c)) || 'The part the payload is on is gone, so it’s left out.';
  }
  const { mate: id } = p.at, mate = asm().mates.find((x) => x.id === id);
  if (!mate) return 'The mate the payload is at is gone, so it’s left out.';
  // On whichever of its two parts is further from the ground.
  const [a, b] = [put(mate.a, mate.ca.frame.o), put(mate.b, mate.cb.frame.o)];
  return (a && b ? (a.link >= b.link ? a : b) : a ?? b) ?? 'The parts the payload is on are gone, so it’s left out.';
}
/** What a payload is on, as it's called. */
export function payloadName(p: NonNullable<LoadsData['payload']>): string {
  if ('mate' in p.at) { const { mate } = p.at; return asm().mates.find((m) => m.id === mate)?.name ?? 'a mate that’s gone'; }
  const { instance } = p.at, i = asm().instances.find((x) => x.id === instance);
  return i ? instanceName(i) : 'a part that’s gone';
}

const WHY: Record<Untold['why'], string> = {
  loop: 'It’s in a loop of parts, or tied to one that is, which its joints hold together. How much falls to each can’t be told from the weights alone.',
  several: 'It goes by more than one other joint, whose motors hold it. Their loads have it in them.',
  locked: 'The relations don’t let it move, so no motor holds it.',
};

/** Less than this, in N m or N, is nothing. */
export const NONE = 5e-6;
/** Works them out. `more` false leaves the worst case, which takes the longest. Null if it was given up for `stop`. */
export async function findLoads(asked: LoadsData, more = true, stop: () => boolean = () => false): Promise<Loads | null> {
  const m = mechanism(), notes = [...m.notes], mates = asm().mates;
  const link = (id: string) => m.links.findIndex((l) => l.parts.some((p) => p.id === id));
  const loops = m.open.flatMap((id) => { const x = mates.find((y) => y.id === id), a = x ? link(x.a) : -1, b = x ? link(x.b) : -1; return a >= 0 && b >= 0 && a !== b ? [{ a, b }] : []; });
  const { held, untold } = heldJoints(m, loops, new Set(m.open));
  const center = (id: string) => { const i = asm().instances.find((x) => x.id === id), p = i && partOf(i); return p ? partMass(p)?.center ?? p.center : null; };
  const caseIn = (of: Mechanism): LoadCase => { const p = asked.payload ? payloadIn(of, asked.payload, center) : null; return { gravity: downOf(asked.down), payload: typeof p === 'string' ? null : p }; };
  const lost = asked.payload && payloadIn(m, asked.payload, center);
  if (typeof lost === 'string') notes.push(lost);
  else if (lost && lost.link === 0) notes.push('The payload is on what stands still, so no joint holds it.');
  const surfaces = [...new Set(asm().instances.flatMap((i) => { const p = partOf(i); return p?.sheet ? [p.label] : []; }))];
  if (surfaces.length) notes.push(`${surfaces.join(', ')} ${surfaces.length === 1 ? 'is a surface, which weighs' : 'are surfaces, which weigh'} nothing here.`);
  const failing = mates.filter((x) => mateFailures().has(x.id));
  if (failing.length) notes.push(`${failing.map((x) => x.name).join(', ')} ${failing.length === 1 ? 'doesn’t' : 'don’t'} hold, so ${failing.length === 1 ? 'it isn’t' : 'they aren’t'} in this.`);

  const valuesOf = (of: Mechanism) => of.joints.map((j) => j.value), c = caseIn(m), w = weights(m, valuesOf(m), c);
  const stands = (asm().positions ?? []).flatMap((p) => { const at = mechanism(positionPoses(p)); return at.joints.length === m.joints.length ? [{ p, q: valuesOf(at), w: weights(at, valuesOf(at), caseIn(at)) }] : []; });
  // A loop can't be led round by one joint alone, so its joints stay as they are.
  const still = new Set(untold.filter((u) => u.why === 'loop').map((u) => u.joint));
  let found: { worst: Map<number, { load: number; q: number[]; by: number[]; sure: boolean; tried: number }>; endless: number[] } | null = null;
  if (more) {
    const work = worstLoads(m, held, c, valuesOf(m), stands.map((s) => s.q), still);
    for (let until = performance.now() + 12; ;) {
      const r = work.next();
      if (r.done) { found = r.value; break; }
      if (performance.now() < until) continue;
      await new Promise((done) => setTimeout(done));
      if (stop()) return null;
      until = performance.now() + 12;
    }
    if (found.endless.length) notes.push(`${found.endless.map((i) => m.joints[i].name).join(', ')} ${found.endless.length === 1 ? 'has' : 'have'} no limits at both ends, so for the worst case ${found.endless.length === 1 ? 'it stays' : 'they stay'} where ${found.endless.length === 1 ? 'it is' : 'they are'}.`);
    if (still.size && held.length) notes.push(`For the worst case ${[...still].map((i) => m.joints[i].name).join(', ')} stay where they are, as a loop ties them.`);
  }
  const joints = [
    ...held.flatMap((h) => h.joints.map(({ joint, ratio }): JointLoad & { i: number } => {
      const at = (x: number[]) => needed(h, x) / ratio, most = found?.worst.get(h.lead);
      const where = (q: number[], by: number[]): Omit<At, 'load'> => {
        const ways = waysAt(m, q), leads = by.map((i) => ({ name: m.joints[i].name, key: keyOf(m, i), turns: m.joints[i].type === 'revolute', value: q[i] / unitOf(m, i) }));
        const go = new Map<string, JointValue>();
        for (const l of leads) { const [mate, k] = [l.key.slice(0, l.key.lastIndexOf('.')), l.key.slice(l.key.lastIndexOf('.') + 1) as keyof JointValue]; go.set(mate, { ...go.get(mate), [k]: ways.get(mate)?.[k] ?? l.value }); }
        return { joints: leads, go };
      };
      return {
        i: joint, key: keyOf(m, joint), name: m.joints[joint].name, turns: m.joints[joint].type === 'revolute', now: at(w),
        places: stands.map((s) => ({ id: s.p.id, name: s.p.name, load: at(s.w) })),
        worst: most ? { load: most.load / ratio, sure: most.sure, tried: most.tried, ...where(most.q, Math.abs(most.load / ratio) < NONE ? [] : most.by) } : null,
        with: h.joints.filter((x) => x.joint !== joint).map((x) => m.joints[x.joint].name), copies: h.sums.length - 1,
      };
    })),
    ...untold.map(({ joint, why }): JointLoad & { i: number } => ({ i: joint, key: keyOf(m, joint), name: m.joints[joint].name, turns: m.joints[joint].type === 'revolute', now: null, why: WHY[why], places: [], worst: null, with: [], copies: 0 })),
  ].sort((a, b) => a.i - b.i).map(({ i: _, ...j }) => j);
  return { joints, notes, sure: joints.every((j) => !j.worst || j.worst.sure), stays: still.size > 0 || !!found?.endless.length };
}

/** What the sums leave out, for whoever picks a motor by them. */
export const LEFT_OUT = 'Only weight, with everything standing still. Friction, speeding up, springs and what else pushes on the parts come on top, so a motor needs more than this. Whether parts run into each other there isn’t looked at.';
export const searched = 'A worst case marked ~ is the most found by trying places in the joints’ ranges, and not proven.';

export const [loads, setLoads] = createSignal<Loads | null>(null);
/** Whether the worst case is still being looked for. */
export const [looking, setLooking] = createSignal(false);
let mine = 0;
/** What the worst case goes by, besides where the joints are. */
let worstOf = '';
/** Works them out for the panel: as it stands at once, and the worst case after that, unless nothing it goes by has changed. */
export async function refreshLoads(signature: string, poses: string) {
  const id = ++mine, stop = () => id !== mine || !loadsOpen(), known = loads(), by = known?.stays ? `${signature} ${poses}` : signature;
  const now = await findLoads(loadsAsked(), false);
  if (stop() || !now) return;
  const same = by === worstOf && known?.joints.length === now.joints.length;
  batch(() => {
    setLoads({ ...now, notes: same ? known.notes : now.notes, sure: same ? known.sure : now.sure, stays: known?.stays ?? false, joints: now.joints.map((j, i) => ({ ...j, worst: known?.joints[i]?.key === j.key && j.now !== null ? known.joints[i].worst : null })) });
    setLooking(!same);
  });
  if (same) return;
  worstOf = '';
  const all = await findLoads(loadsAsked(), true, stop);
  if (stop() || !all) return;
  worstOf = all.stays ? `${signature} ${poses}` : signature;
  batch(() => { setLoads(all); setLooking(false); });
}
/** With the panel closed nothing's kept of it. */
export function forgetLoads() { mine++; worstOf = ''; batch(() => { setLoads(null); setLooking(false); }); }

/** Takes the parts to where a worst case is, as one step to undo. */
export async function goToWorst(at: At) {
  if (!at.go.size) return;
  const to = jointPoses(at.go);
  if (typeof to === 'string') return void toast(`The parts can’t get there. ${to}`, 'error');
  await flyTo(to);
}

/** The most a motor gives, as it was typed: in N m, or as a servo's sheet has it, in kg·cm or N·cm. N for one that slides. Null if it's not one. */
export function motorIn(text: string, turns: boolean): number | null {
  const m = /^\s*(\d+(?:[.,]\d+)?|[.,]\d+)\s*(.*?)\s*$/.exec(text), unit = m?.[2].toLowerCase().replace(/[\s·.*]/g, '');
  const by: Record<string, number> = turns ? { '': 1, nm: 1, ncm: 0.01, nmm: 0.001, mnm: 0.001, kgcm: G / 100, kgfcm: G / 100, kgm: G } : { '': 1, n: 1, kg: G, kgf: G, kn: 1000 };
  const v = m && Object.hasOwn(by, unit!) ? Number(m[1].replace(',', '.')) * by[unit!] : NaN;
  return v > 0 && v < 1e9 ? Number(v.toPrecision(6)) : null;
}
export const mateOf = (key: string) => key.slice(0, key.lastIndexOf('.'));
