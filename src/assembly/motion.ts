import { batch, createSignal } from 'solid-js';
import { saveBlob } from '../files';
import { activeTabId, tabById } from '../store/tabs';
import { toast } from '../store/ui';
import { add, quatMul, quatRotate, quatSlerp, scale, sub, type Quat } from '../viewport/math';
import { step, type Drive, type Motion } from './dynamics';
import { followed, partsAt, waysAt, type Joint, type Mechanism } from './mechanism';
import type { Pose } from './solver';
import { asm, changeable, goToPosition, heldPoses, inLoops, keepPoses, mechanism, motionHooks, positionPlaces, positionPoses, posesNow, showPoses, type Places } from './store';
import { urdfFiles, zip, type UrdfOptions } from './urdf';

// Parts moving on their own: from one named position to another, and in the simulator. Either way they're only shown
// there until it's over, and then it's one change, or none.

export const smooth = (t: number) => t * t * t * (t * (6 * t - 15) + 10);
const TURN = 2 * Math.PI;

/** The value a joint should take to be where `to` says, the way round that's shortest and within its limits. */
function toward(j: Joint, from: number, to: number) {
  if (j.type !== 'revolute') return to;
  const [least, most] = j.limits;
  const ways = [-1, 0, 1].map((k) => to + TURN * (k + Math.round((from - to) / TURN)));
  const allowed = ways.filter((v) => (least === null || v >= least - 1e-6) && (most === null || v <= most + 1e-6));
  return (allowed.length ? allowed : [to]).sort((a, b) => Math.abs(a - from) - Math.abs(b - from))[0];
}
/** The joints that relations couple, whose turns are told apart already. */
const coupled = (m: Mechanism) => new Set(m.follows.filter((f) => f.like === undefined).flatMap((f) => [f.joint, ...f.of.map((x) => x.joint)]));
/** The joints' values as they are, each within its limits where a full turn more or less would put it there. */
const values = (m: Mechanism, from?: ArrayLike<number>, whole = coupled(m)) => m.joints.map((j, i) => (whole.has(i) ? j.value : toward(j, from?.[i] ?? Math.max(j.limits[0] ?? -Infinity, Math.min(j.limits[1] ?? Infinity, j.value)), j.value)));

// Between named positions

/** The position the parts are on their way to. */
export const [heading, setHeading] = createSignal<string | null>(null);
/** Whether all the positions are being played, one after another. */
export const [touring, setTouring] = createSignal(false);

let flight: { frame: number; late: ReturnType<typeof setTimeout>; land: () => void } | null = null;
/** Where the parts were before anything moved, which is what an undo goes back to. */
let before: Map<string, Pose> | null = null;
/** Where they're on their way to, if that's no named position. */
let landing: Places | null = null;

/** How the parts get from where they are to other places: each joint by its own turn, or straight there with the mates held. */
export function wayTo(to: Map<string, Pose>, from = posesNow()): { at: (t: number) => Map<string, Pose>; seconds: number } {
  const m = mechanism(from, false), a = followed(m, values(m));
  // Joints that are coupled have to get there together, so it's to where the relations have the position.
  if (m.follows.length) to = heldPoses(to);
  const b = followed(m, values(mechanism(to, false), a, coupled(m)));
  const ends = partsAt(m, b);
  const off = Math.max(0, ...[...to].map(([id, p]) => { const e = ends.get(id); return e ? Math.hypot(...sub(e.p, p.p)) : 0; }));
  // A joint at 120° a second, or 150 mm, and never so short that it's a jump or so long that it's a wait.
  const longest = Math.max(0, ...m.joints.map((j, i) => Math.abs(b[i] - a[i]) / (j.type === 'revolute' ? 2.1 : 0.15)));
  if (m.joints.length && m.exact && off < 0.01) return { at: (t) => partsAt(m, a.map((v, i) => v + (b[i] - v) * t)), seconds: Math.min(1.6, Math.max(0.45, longest)) };
  // What the joints don't say, as with a ball or a loop, is added bit by bit, and then the mates are held. The joints that
  // have no part in that stay on their own way, so none is taken across where its limits don't let it.
  const free = inLoops(m), aside = (id: string) => { const p = to.get(id) ?? from.get(id)!, e = ends.get(id) ?? p, back = conj(e.q); return { p: quatRotate(back, sub(p.p, e.p)), q: quatMul(back, p.q) }; };
  const asides = new Map([...from.keys()].map((id) => [id, aside(id)]));
  const at = (t: number) => {
    const q = a.map((v, i) => v + (b[i] - v) * t), placed = partsAt(m, q);
    const start = new Map([...from].map(([id, p]) => { const x = placed.get(id) ?? p, s = asides.get(id)!; return [id, { p: add(x.p, quatRotate(x.q, scale(s.p, t))), q: quatMul(x.q, quatSlerp([0, 0, 0, 1], s.q, t)) }] as const; }));
    return heldPoses(start, waysAt(m, q, free));
  };
  return { at, seconds: Math.min(1.6, Math.max(0.8, longest)) };
}

const conj = (q: Quat): Quat => [-q[0], -q[1], -q[2], q[3]];

function fly(to: Map<string, Pose>): Promise<void> {
  const way = wayTo(to);
  return new Promise((done) => {
    const started = performance.now(), most = way.seconds * 1000;
    const land = () => {
      if (flight?.land !== land) return;
      cancelAnimationFrame(flight.frame);
      clearTimeout(flight.late);
      flight = null;
      done();
    };
    const frame = (now: number) => {
      const t = Math.min(1, Math.max(0, (now - started) / most));
      showPoses(way.at(smooth(t)));
      if (t < 1) flight!.frame = requestAnimationFrame(frame);
      else land();
    };
    // A window that's out of sight gets no frames, and the parts still have to arrive.
    flight = { frame: requestAnimationFrame(frame), late: setTimeout(() => { showPoses(way.at(1)); land(); }, most + 700), land };
  });
}

export const still = () => document.hidden || matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Takes the parts to a named position, moving there. In the simulator, the motors do. */
export async function goTo(id: string) {
  const pos = asm().positions?.find((x) => x.id === id);
  if (!pos || !changeable()) return;
  if (simulating()) {
    aimAt(positionPoses(pos));
    return;
  }
  settle();
  if (still()) return goToPosition(id);
  const mine = before = posesNow();
  setHeading(id);
  await fly(positionPoses(pos));
  // Anything that changed the assembly on the way has already put the parts there.
  if (before === mine) arrive();
}

/** Takes the parts to other places, moving there, as one change. In the simulator, the motors do. */
export async function flyTo(to: Places) {
  if (!changeable()) return;
  if (simulating()) return aimAt(to.poses);
  settle();
  const mine = before = posesNow();
  landing = to;
  if (!still()) await fly(to.poses);
  if (before === mine) arrive();
}

/** Ends the way to a position as one change, wherever the parts have got to. */
function arrive() {
  const id = heading(), from = before;
  before = null;
  setHeading(null);
  flight?.land();
  if (!from) return;
  const pos = touring() ? undefined : asm().positions?.find((x) => x.id === id), other = landing;
  landing = null;
  setTouring(false);
  const at = other ?? (pos && positionPlaces(pos));
  keepPoses(from, at ? at.poses : posesNow(), at?.turned);
}

/** Plays every named position in turn, over and over, until it's stopped. */
export async function playAll() {
  if (!changeable()) return;
  settle();
  const mine = before = posesNow();
  setTouring(true);
  while (before === mine) {
    const list = asm().positions ?? [];
    for (const pos of list) {
      setHeading(pos.id);
      await fly(positionPoses(pos));
      if (before !== mine) return;
      await new Promise((r) => setTimeout(r, 450));
      if (before !== mine) return;
    }
    if (!list.length) return arrive();
  }
}
/** Stops with the parts where they are. */
export const stopTour = () => { if (touring()) arrive(); };

// The simulator

export interface Reading { name: string; joint: number; /** The joint whose motor moves it, when a relation has it follow. */ by?: string; type: Joint['type']; /** Degrees and N m, or millimetres and N. */ value: number; goal: number; load: number; peak: number; least: number; most: number }
export const [simulating, setSimulating] = createSignal(false);
export const [running, setRunning] = createSignal(false);
export const [gravity, setGravity] = createSignal(true);
export const [motors, setMotors] = createSignal(true);
/** The most a turning joint's motor can give, in N m, or null for whatever it takes. */
export const [strength, setStrength] = createSignal<number | null>(null);
export const [readings, setReadings] = createSignal<Reading[]>([]);
export const [simNotes, setSimNotes] = createSignal<string[]>([]);

const STEP = 0.002;
/** How fast a motor is sent to a new place, rad/s and m/s. */
const PACE = { revolute: 1.6, prismatic: 0.08, fixed: 1 };
interface Sim { m: Mechanism; s: Motion; from: Map<string, Pose>; plan: { from: number; to: number; at: number; seconds: number }[]; load: Float64Array; peak: Float64Array; time: number; last: number; frame: number; told: number }
let sim: Sim | null = null;
/** What the simulator stands on, for tests to look at and to run without waiting. */
export const simulation = { get now() { return sim; }, run: (seconds: number) => { if (sim) advance(sim, seconds); show(); } };

const unit = (j: Joint) => (j.type === 'revolute' ? 180 / Math.PI : 1000);

function read(at: number) {
  if (!sim) return;
  sim.told = at;
  const goals = followed(sim.m, sim.plan.map((p) => p.to));
  setReadings(sim.m.joints.flatMap((j, i): Reading[] => {
    const copied = sim!.m.follows.some((f) => f.joint === i && f.like !== undefined);
    if (j.type === 'fixed' || copied) return [];
    const u = unit(j), wide = j.type === 'revolute' ? Math.PI : 0.1;
    const f = sim!.m.follows.find((x) => x.joint === i);
    return [{ name: j.name, joint: i, ...(f ? { by: f.of.map((x) => sim!.m.joints[x.joint].name).join(' and ') } : {}), type: j.type, value: sim!.s.q[i] * u, goal: goals[i] * u, load: sim!.load[i], peak: sim!.peak[i], least: (j.limits[0] ?? Math.min(-wide, sim!.s.q[i])) * u, most: (j.limits[1] ?? Math.max(wide, sim!.s.q[i])) * u }];
  }));
}

function begin() {
  const from = posesNow(), m = mechanism(), q = followed(m, values(m)), n = q.length;
  sim = { m, s: { q: Float64Array.from(q), v: new Float64Array(n) }, from, plan: q.map((v) => ({ from: v, to: v, at: 0, seconds: 0 })), load: new Float64Array(n), peak: new Float64Array(n), time: 0, last: 0, frame: 0, told: 0 };
  setSimNotes(m.notes);
  read(0);
}

export function openSimulator() {
  if (!changeable()) return;
  settle();
  if (!mechanism().joints.some((j) => j.type !== 'fixed')) {
    toast('There’s nothing to simulate yet. Add a revolute, slider or cylindrical mate, so that something can move.');
    return;
  }
  begin();
  setSimulating(true);
}

function advance(x: Sim, seconds: number) {
  const n = x.m.joints.length;
  const d: Drive = { gravity: gravity(), motors: motors(), goal: new Float64Array(n), goalSpeed: new Float64Array(n), most: Float64Array.from(x.m.joints, (j) => (j.type === 'revolute' ? strength() ?? Infinity : Infinity)) };
  for (let left = Math.round(seconds / STEP); left > 0; left--) {
    x.time += STEP;
    x.plan.forEach((p, i) => {
      const t = p.seconds ? Math.min(1, (x.time - p.at) / p.seconds) : 1;
      d.goal[i] = p.from + (p.to - p.from) * smooth(t);
      d.goalSpeed[i] = t < 1 ? ((p.to - p.from) * 30 * t * t * (t - 1) * (t - 1)) / p.seconds : 0;
    });
    const gives = step(x.m, x.s, d, STEP);
    for (let i = 0; i < n; i++) { x.load[i] = gives[i]; x.peak[i] = Math.max(x.peak[i], Math.abs(gives[i])); }
  }
}
function show() {
  if (sim) showPoses(partsAt(sim.m, sim.s.q));
  read(performance.now());
}

function tick(now: number) {
  const x = sim;
  if (!x || !running()) return;
  // What a slow frame or a window out of sight missed isn't made up for.
  advance(x, Math.min(0.05, (now - x.last) / 1000));
  x.last = now;
  showPoses(partsAt(x.m, x.s.q));
  if (now - x.told > 90) read(now);
  x.frame = requestAnimationFrame(tick);
}

export function runSimulator(on: boolean) {
  if (!sim || on === running()) return;
  setRunning(on);
  if (on) { sim.last = performance.now(); sim.frame = requestAnimationFrame(tick); }
  else { cancelAnimationFrame(sim.frame); read(performance.now()); }
}

/** Sends a joint's motor somewhere, in degrees or millimetres, at a steady pace and gently at both ends. */
export function aim(joint: number, to: number, at = to / unit(sim!.m.joints[joint])) {
  const x = sim!, f = x.m.follows.find((y) => y.joint === joint);
  if (f) {
    // Its place is up to the joint it follows. One that goes by several is moved by theirs.
    if (f.of.length === 1) aim(f.of[0].joint, 0, (at - f.offset) / f.of[0].ratio);
    return;
  }
  const p = x.plan[joint], j = x.m.joints[joint];
  const t = p.seconds ? Math.min(1, (x.time - p.at) / p.seconds) : 1;
  const from = p.from + (p.to - p.from) * smooth(t);
  x.plan[joint] = { from, to: at, at: x.time, seconds: Math.max(0.15, (1.9 * Math.abs(at - from)) / PACE[j.type]) };
  read(performance.now());
}
function aimAt(poses: Map<string, Pose>) {
  const x = sim!;
  const to = values(mechanism(new Map([...x.from, ...poses])), x.s.q, coupled(x.m));
  // They set off together and arrive together.
  x.m.joints.forEach((j, i) => { if (j.type !== 'fixed' && !x.m.follows.some((f) => f.joint === i)) aim(i, 0, to[i]); });
  const seconds = Math.max(...x.plan.map((p) => p.seconds));
  for (const p of x.plan) if (p.at === x.time) p.seconds = seconds;
}
/** With the motors turned back on, they hold the joints where they've got to. */
export function setMotorsOn(on: boolean) {
  batch(() => {
    if (on && sim) sim.plan = Array.from(sim.s.q, (v) => ({ from: v, to: v, at: 0, seconds: 0 }));
    setMotors(on);
    read(performance.now());
  });
}
export const forgetPeaks = () => { sim?.peak.fill(0); read(performance.now()); };

/** Puts the parts back where they were when the simulator was opened. */
export function resetSimulator() {
  if (!sim) return;
  runSimulator(false);
  showPoses(sim.from);
  begin();
}
/** Closes it, with the parts back where they were, or kept where they've got to as one change. */
export function closeSimulator(keep = false) {
  const x = sim;
  if (!x) return;
  runSimulator(false);
  sim = null;
  setSimulating(false);
  if (keep) keepPoses(x.from, posesNow());
  else showPoses(x.from);
}

function settle() {
  if (before) arrive();
  if (sim) closeSimulator();
}
motionHooks.settle = settle;
motionHooks.simulating = simulating;

// The robot as files

export const [robotOpen, setRobotOpen] = createSignal(false);
export const robotName = () => tabById(activeTabId())?.name ?? 'Robot';
export function robotFiles(o: UrdfOptions): { zip: Uint8Array; notes: string[] } {
  settle();
  const { files, notes } = urdfFiles(mechanism(), o);
  return { zip: zip(files), notes };
}
export async function saveRobot(o: UrdfOptions) {
  try {
    const made = robotFiles(o);
    await saveBlob(new Blob([made.zip as BlobPart], { type: 'application/zip' }), `${o.name.replace(/[^\w\- ]+/g, '').trim() || 'robot'}.zip`, 'Robot, zipped', '.zip');
  } catch (e) {
    toast(`The robot couldn't be exported. ${(e as Error).message}`, 'error');
  }
}
