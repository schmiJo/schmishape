import { createEffect, createRoot, createSignal, untrack } from 'solid-js';
import { fmtNum } from '../features/words';
import { standardOf } from '../standard/parts';
import { shortName } from '../standard/tables';
import { mesh } from '../store/doc';
import { tabById } from '../store/tabs';
import { toast } from '../store/ui';
import { onTheme } from '../ui/theme';
import { FONT } from '../viewport/font';
import { view } from '../viewport/instance';
import { add, dot, quatRotate, scale, sub, type Quat, type V3 } from '../viewport/math';
import { joined, workOutSteps, type Box, type ExplodeLink, type ExplodePart, type ExplodeStep } from './explode';
import { explodeShifts } from './extras';
import { ARROW, distToSegment, drawAxisArrow, drawHub, GRAB, IDLE } from './interaction';
import type { ExplodeData, InstanceData } from './model';
import { smooth, still } from './motion';
import type { PartMesh } from './parts';
import { apply, type Pose } from './solver';
import {
  asm, cancelExtra, copies, explodeHooks, extraDraft, instanceById, instanceName, mateDraft, ownName, partOf, rebake, selectedInstances, selectInstances, setAsm, setAsmCanRedo, setAsmCanUndo, setExtraDraft, setShownExplode, showExplode, shownExplode, subById, subName,
} from './store';
import { isUnder, topOf } from './sub';

// An exploded view's dialog, by mouse and by itself, and how one looks and plays. What it makes are plain steps.

let HALO = '#fff', INK = '#1C2227';
onTheme((dark) => { [HALO, INK] = dark ? ['#16191B', '#E3E6E8'] : ['#FFFFFF', '#1C2227']; });

/** The exploded view whose dialog is open. */
export const exploding = (): ExplodeData | null => { const d = extraDraft(); return d?.kind === 'explode' ? d.item : null; };
/** The one that has the parts somewhere else than they are. */
export const onShow = (): ExplodeData | null => { const s = shownExplode(); return (s && s.amount > 0 && asm().explodes?.find((x) => x.id === s.id)) || null; };

/** The step last chosen or made. It's only the chosen one as long as its parts are what's selected. */
const [picked, setPicked] = createSignal<number | null>(null);
export function chosenStep(): number | null {
  const at = picked(), s = at === null ? undefined : exploding()?.steps[at], sel = selectedInstances();
  return s && s.instances.length === sel.length && s.instances.every((id) => sel.includes(id)) ? at : null;
}
const visible = () => asm().instances.filter((i) => !i.hidden && partOf(i));
/** The selected parts that can be moved apart from the rest: none if they're all of them. */
export function selectedToMove(): string[] {
  const sel = selectedInstances().filter((id) => { const i = instanceById(id); return i && partOf(i); });
  return sel.length > 1 && chosenStep() === null && visible().every((i) => sel.includes(i.id)) ? [] : sel;
}

// Changing the steps

type State = Pick<ExplodeData, 'steps' | 'spread'>;
let back: State[] = [], ahead: State[] = [];
const now = (): State => { const x = exploding()!; return { steps: x.steps, spread: x.spread }; };

/** Shows other steps. The mates have no part in it, so nothing is solved. */
function show(to: State) {
  const d = extraDraft();
  if (d?.kind !== 'explode') return;
  const item: ExplodeData = { ...d.item, ...to };
  if (item.spread === undefined || item.spread === 1) delete item.spread;
  setExtraDraft({ ...d, item });
  setAsm({ ...asm(), explodes: asm().explodes?.map((x) => (x.id === item.id ? item : x)) });
  rebake();
}
function remember(was = now()) {
  back.push(was);
  ahead = [];
  setAsmCanUndo(true);
  setAsmCanRedo(false);
}
/** One change, which Ctrl Z takes back while the dialog is open. */
function put(to: State) {
  stopPlaying();
  remember();
  show(to);
  if (shownExplode()?.amount !== 1) whole();
}
const whole = () => showExplode(exploding()!.id, 1);
function travel(from: State[], to: State[]) {
  const s = exploding() && from.pop();
  // With nothing left to take back, what's undone is opening it.
  if (!s) { if (exploding() && from === back && !drag) cancelExtra(); return; }
  stopPlaying();
  drag = null;
  to.push(now());
  show(s);
  setAsmCanRedo(ahead.length > 0);
}
explodeHooks.undo = () => travel(back, ahead);
explodeHooks.redo = () => travel(ahead, back);
explodeHooks.opened = () => {
  stopPlaying();
  back = [];
  ahead = [];
  drag = null;
  setPicked(null);
  setAsmCanUndo(true);
  setAsmCanRedo(false);
  // Everything selected is lit all over, and going together it would go nowhere.
  if (!selectedToMove().length) selectInstances([]);
};

/** Chooses a step, with its parts lit and its arrows on them. */
export function chooseStep(at: number) {
  const s = exploding()?.steps[at];
  if (!s) return;
  stopPlaying();
  selectInstances(s.instances);
  setPicked(at);
  if (shownExplode()?.amount !== 1) whole();
}
export function removeStep(at = chosenStep()) {
  if (at === null || !exploding()) return;
  put({ ...now(), steps: now().steps.filter((_, k) => k !== at) });
  setPicked(null);
}
/** Puts a step in another place, `to` counted without it. */
export function moveStep(from: number, to: number) {
  const steps = [...now().steps];
  if (from === to || to < 0 || to >= steps.length) return;
  const was = chosenStep();
  steps.splice(to, 0, ...steps.splice(from, 1));
  put({ ...now(), steps });
  if (was === from) setPicked(to);
  else if (was !== null) setPicked(null);
}
const tidy = (v: number) => Number(v.toFixed(2)) + 0;
/** How far what's selected goes, by its chosen step or not yet. */
export const shiftNow = (): V3 => { const at = chosenStep(); return at === null ? [0, 0, 0] : exploding()!.steps[at].shift; };
function shifted(shift: V3): State {
  const at = chosenStep(), { steps, spread } = now();
  if (at !== null) return { spread, steps: steps.map((s, k) => (k === at ? { ...s, shift } : s)) };
  setPicked(steps.length);
  return { spread, steps: [...steps, { instances: selectedToMove(), shift }] };
}
export function typeShift(axis: number, v: number) {
  const shift = [...shiftNow()] as V3;
  if (!selectedToMove().length || shift[axis] === v) return;
  shift[axis] = v;
  put(shifted(shift));
}

/** How far apart everything goes: all the shifts by the same factor, from what they were when the slider was taken. */
let spreading: { from: State; shows: ExplodeStep[] } | null = null;
export function setSpread(to: number) {
  if (!exploding()?.steps.length) return;
  if (spreading?.shows !== exploding()!.steps) { stopPlaying(); spreading = { from: now(), shows: [] }; remember(); if (shownExplode()?.amount !== 1) whole(); }
  const { from } = spreading!, by = to / (from.spread ?? 1);
  show({ spread: to, steps: from.steps.map((s) => ({ ...s, shift: s.shift.map((v) => tidy(v * by)) as V3 })) });
  spreading!.shows = exploding()!.steps;
}
export const spreadDone = () => { spreading = null; seeAll(); };

// Worked out by itself

const UNIT: V3[] = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
const turned = (q: Quat) => [0, 1, 2].some((k) => { const v = quatRotate(q, [Number(k === 0), Number(k === 1), Number(k === 2)]); return Math.max(...v.map(Math.abs)) < 1 - 1e-9; });
/** The box round a part where it stands. */
function boxOf(part: PartMesh, pose: Pose): Box {
  const min: V3 = [Infinity, Infinity, Infinity], max: V3 = [-Infinity, -Infinity, -Infinity];
  const take = (v: V3) => { const w = apply(pose, v); for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k], w[k]); max[k] = Math.max(max[k], w[k]); } };
  // Askew, the corners of its own box would make one that's too large.
  if (turned(pose.q) && part.positions.length < 150000) for (let i = 0; i < part.positions.length; i += 3) take([part.positions[i], part.positions[i + 1], part.positions[i + 2]]);
  else for (let c = 0; c < 8; c++) take([c & 1 ? part.max[0] : part.min[0], c & 2 ? part.max[1] : part.min[1], c & 4 ? part.max[2] : part.min[2]]);
  return [min, max];
}
/** Its triangles where it stands. */
function solidOf(part: PartMesh, pose: Pose): Float32Array {
  const { positions, indices } = part, at = new Float32Array(positions.length), out = new Float32Array(indices.length * 3);
  for (let i = 0; i < positions.length; i += 3) at.set(apply(pose, [positions[i], positions[i + 1], positions[i + 2]]), i);
  indices.forEach((v, i) => { for (let k = 0; k < 3; k++) out[i * 3 + k] = at[v * 3 + k]; });
  return out;
}
function someOf(part: PartMesh, pose: Pose): Float32Array {
  const count = part.positions.length / 3, step = Math.max(1, Math.ceil(count / 1200)), out: number[] = [];
  for (let i = 0; i < count; i += step) out.push(...apply(pose, [part.positions[i * 3], part.positions[i * 3 + 1], part.positions[i * 3 + 2]]));
  return new Float32Array(out);
}

/**
 * Parts that stay together when it's exploded: a bearing's rings, and what's fastened or grouped inside a subassembly. The
 * assembly's own groups come apart: they only say that their parts don't move against each other, as what's screwed together doesn't.
 */
function goTogether(): string[][] {
  const data = asm(), kind = new Map(data.instances.map((i) => [i.id, i.tab]));
  return [
    ...(data.groups ?? []).filter((g) => !g.suppressed).map((g) => Object.keys(g.poses)).filter((ids) => topOf(ids[0]) !== null && ids.every((id) => topOf(id) === topOf(ids[0]))),
    ...(data.subs ?? []).filter((s) => s.locked).map((s) => data.instances.filter((i) => isUnder(i.id, s.id)).map((i) => i.id)),
    ...data.mates.filter((m) => !m.suppressed && ((m.type === 'fastened' && topOf(m.a) !== null && topOf(m.a) === topOf(m.b)) || (kind.get(m.a) === kind.get(m.b) && standardOf(kind.get(m.a) ?? '')))).map((m) => [m.a, m.b]),
  ];
}

/** Makes steps for the whole assembly in place of those there are, or for some parts after the others' steps. */
export function explodeAll(ids?: string[]) {
  const x = exploding();
  if (!x) return;
  const steps = workOut(ids, x.steps);
  if (typeof steps === 'string') return toast(steps, 'info');
  // All new, they're as far apart as they were made. Some more go by the slider, as the others did.
  const spread = ids && x.spread, only = new Set(ids);
  put({ spread, steps: spread ? steps.map((s) => (s.instances.some((id) => only.has(id)) ? { ...s, shift: s.shift.map((v) => tidy(v * spread)) as V3 } : s)) : steps });
  setPicked(null);
  selectInstances([]);
  seeAll();
}
/** Those steps, or why there are none. */
export function workOut(ids?: string[], had: ExplodeStep[] = []): ExplodeStep[] | string {
  const data = asm(), only = ids && new Set(ids);
  // Asked for some parts, the others are in the way where their steps leave them.
  const kept = only ? had.map((s) => ({ ...s, instances: s.instances.filter((id) => !only.has(id)) })).filter((s) => s.instances.length) : [];
  const gone = explodeShifts({ ...data, explodes: [{ id: '', name: '', steps: kept }] }, '', 1);
  const there = (id: string, pose: Pose): Pose => { const d = gone.get(id); return d ? { ...pose, p: add(pose.p, d) } : pose; };
  const parts = visible().map((i): ExplodePart => {
    const part = partOf(i)!, pose = there(i.id, i.pose);
    return { id: i.id, kind: `${i.tab} ${i.body}`, fixed: i.fixed, boxes: [boxOf(part, pose), ...copies().filter((c) => c.of.id === i.id).map((c) => boxOf(part, there(i.id, c.pose)))], points: someOf(part, pose), solids: [pose, ...copies().filter((c) => c.of.id === i.id).map((c) => there(i.id, c.pose))].map((at) => solidOf(part, at)), axes: turned(pose.q) ? UNIT.map((a) => quatRotate(pose.q, a)) : [] };
  });
  if (parts.length < 2) return 'There’s nothing to take it apart from: an exploded view needs two parts or more.';
  // A ball turns any way, and a width mate’s Z goes across its slot, so neither says which way a part comes out.
  const links = data.mates.filter((m) => !m.suppressed).map((m): ExplodeLink => ({ a: m.a, b: m.b, axis: m.type === 'ball' || m.type === 'width' ? null : quatRotate(instanceById(m.a)?.pose.q ?? [0, 0, 0, 1], m.ca.frame.z) }));
  const steps = workOutSteps(parts, links, goTogether(), only);
  return steps.length ? [...kept, ...steps] : only ? 'These parts are fixed, so they stay. Drag an arrow to move them all the same.' : 'There’s nothing here that could be moved.';
}

// Seeing it

/** The box round some parts as they're shown now, or null without any. */
function shownBox(ids: string[], amount = shownExplode()?.amount ?? 0): Box | null {
  const id = shownExplode()?.id, shifts = id ? explodeShifts(asm(), id, amount) : new Map<string, V3>();
  let out: Box | null = null;
  for (const i of ids.map(instanceById)) {
    const part = i && partOf(i);
    if (!i || !part) continue;
    const [lo, hi] = homeBox(i, part), d = shifts.get(i.id) ?? [0, 0, 0], a = add(lo, d), b = add(hi, d);
    out = out ? [[0, 1, 2].map((k) => Math.min(out![0][k], a[k])) as V3, [0, 1, 2].map((k) => Math.max(out![1][k], b[k])) as V3] : [a, b];
  }
  return out;
}
const homes = new WeakMap<Pose, { part: PartMesh; box: Box }>();
const homeBox = (i: InstanceData, part: PartMesh) => keptBox(part, i.pose);
function keptBox(part: PartMesh, pose: Pose): Box {
  const had = homes.get(pose);
  if (had?.part === part) return had.box;
  const box = boxOf(part, pose);
  homes.set(pose, { part, box });
  return box;
}

type Look = { target: V3; rot: Quat; halfH: number };
/** Where the view was before it was moved to have all of an exploded view in it, and where that put it. */
let looked: { before: Look; after: Look } | null = null;
const same = (a: Look, b: Look) => a.halfH === b.halfH && a.target.every((v, k) => v === b.target[k]) && a.rot.every((v, k) => v === b.rot[k]);
/** Whether points are in sight where the view is or is going: in the window, and not behind the panels or this dialog. */
function inSight(points: ArrayLike<number>[]) {
  const c = view.renderer!.camera, { target, rot, halfH } = c.goal, { axes, lo, hi } = c.spread(points, rot), k = c.height / (2 * halfH);
  let [l, t, r, b] = c.margins();
  // In a window that's hardly larger than its panels, fitting goes behind them too.
  if (c.width - l - r < 120 || c.height - t - b < 120) l = t = r = b = 0;
  const x = (v: number) => c.width / 2 + (v - dot(target, axes[0])) * k, y = (v: number) => c.height / 2 - (v - dot(target, axes[1])) * k;
  return x(lo[0]) >= l && x(hi[0]) <= c.width - r && y(hi[1]) >= t && y(lo[1]) <= c.height - b;
}
/** Zooms out if some of the exploded view on show, all the way out, would be out of sight. */
export function seeAll() {
  const camera = view.renderer?.camera, m = mesh();
  if (!camera || !m || !visible().length) return;
  // On its way there, by the boxes of its parts where they're going.
  const points: ArrayLike<number>[] = [m.positions];
  if (shownExplode()?.amount !== 1) for (const i of visible()) {
    const box = shownBox([i.id], 1);
    if (box) points.push([0, 1, 2, 3, 4, 5, 6, 7].flatMap((n) => [box[n & 1][0], box[(n >> 1) & 1][1], box[n >> 2][2]]));
  }
  if (inSight(points)) return;
  const before = looked && same(looked.after, camera.goal) ? looked.before : camera.goal;
  camera.fitShape(points);
  looked = { before, after: camera.goal };
  view.renderer?.invalidate();
}
/** Back to how it was, unless the view has been turned or moved since. */
function lookBack() {
  const camera = view.renderer?.camera, was = looked;
  looked = null;
  if (!camera || !was || !same(was.after, camera.goal)) return;
  camera.animateTo(was.before);
  view.renderer?.invalidate();
}
createRoot(() => createEffect(() => {
  // A mate or a pattern is picked on the parts where they are, so an exploded view on show ends there.
  const other = mateDraft() || (extraDraft() && extraDraft()!.kind !== 'explode');
  if (other && untrack(shownExplode)) showExplode(null);
}));
createRoot(() => createEffect((was: string | null | undefined) => { const id = shownExplode()?.id ?? null; if (was && !id) untrack(lookBack); return id; }));

/** Shows an exploded view from the list, or puts the parts back. */
export function toggleShown(id: string) {
  stopPlaying();
  const on = shownExplode()?.id === id;
  showExplode(on ? null : id);
  if (!on) seeAll();
}

const [playing, setPlaying] = createSignal<string | null>(null);
export { playing };
let ticket = 0;
export function stopPlaying() {
  ticket++;
  setPlaying(null);
}
/** Takes the parts out step by step from where the slider is, or from the start if they're all out, as named positions play. */
export function play(id: string) {
  const steps = asm().explodes?.find((x) => x.id === id)?.steps.length;
  if (!steps) return;
  stopPlaying();
  const mine = ticket, at = shownExplode(), from = at?.id === id && at.amount < 0.999 ? at.amount * steps : 0;
  const each = Math.min(900, Math.max(350, 6000 / steps)), jump = still();
  let last = { id, amount: from / steps }, started = 0;
  const put = (amount: number) => { last = { id, amount }; setShownExplode(last); rebake(); };
  put(last.amount);
  seeAll();
  setPlaying(id);
  const frame = (t: number) => {
    // Another view, the slider or a change has taken over.
    if (mine !== ticket) return;
    if (shownExplode() !== last) return stopPlaying();
    started ||= t;
    const on = Math.floor(from) + (t - started) / each, step = Math.floor(on), begun = step === Math.floor(from) ? from - step : 0;
    if (step >= steps) { put(1); return stopPlaying(); }
    put((step + (jump ? 1 : begun + (1 - begun) * smooth(on - step))) / steps);
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}

/** The slider, which plays through the steps by hand. */
export function scrub(id: string, amount: number) {
  stopPlaying();
  showExplode(id, amount);
}

// Names

/** A part's name without its number: equal ones have the same. */
function kindName(i: InstanceData) {
  const spec = standardOf(i.tab);
  return i.name ?? (spec ? shortName(spec) : ownName(i).replace(/ <\d+>$/, ''));
}
/** What a step moves, in a few words: "6 × Screw M3", "Lid, Seal" or "Housing + 4 more". */
export function partsWords(ids: string[]): string {
  const left = new Set(ids), names = new Map<string, number>();
  const count = (name: string) => names.set(name, (names.get(name) ?? 0) + 1);
  for (const s of asm().subs ?? []) {
    const parts = asm().instances.filter((i) => isUnder(i.id, s.id)).map((i) => i.id);
    if (topOf(s.id) || !parts.length || !parts.every((id) => left.has(id))) continue;
    count(s.name ?? tabById(s.tab)?.name ?? subName(subById(s.id)!));
    for (const id of parts) left.delete(id);
  }
  const rings = joined([...left], goTogether().filter((g) => g.every((id) => standardOf(instanceById(id)?.tab ?? ''))));
  for (const [id] of rings) { const i = instanceById(id); if (i) count(kindName(i)); }
  const list = [...names].map(([name, n]) => (n > 1 ? `${n} × ${name}` : name));
  return list.length <= 2 ? list.join(', ') || 'Parts that are gone' : `${list[0]} + ${[...names.values()].reduce((a, b) => a + b, 0) - names.get([...names.keys()][0])!} more`;
}
export const partsList = (ids: string[]) => { const names = ids.map((id) => { const i = instanceById(id); return i ? instanceName(i) : id; }); return names.length > 12 ? `${names.slice(0, 12).join(', ')} and ${names.length - 12} more` : names.join(', '); };
/** How far a step goes: "Z 38 mm", or how far in all if it's not along one axis. */
export function shiftWords(shift: V3): string {
  const on = [0, 1, 2].filter((k) => shift[k]);
  return on.length === 1 ? `${'XYZ'[on[0]]} ${fmtNum(shift[on[0]])} mm` : `${fmtNum(Math.hypot(...shift))} mm`;
}

// The mouse

const cam = () => view.renderer!.camera;
let hot: number | null = null;
/** A part or an arrow being dragged. A part's own axis is only known once it's clear which way it's pulled. */
let drag: { axis: number | null; part: string | null; x: number; y: number; at: [number, number]; middle: V3; from: V3; shift: boolean; moved: boolean; was: State; step: number | null } | null = null;
let queued = 0;

const middleOf = (ids: string[]): V3 | null => { const b = shownBox(ids); return b && scale(add(b[0], b[1]), 0.5); };
/** An axis on screen, from a point in the model: how many pixels a mm of it goes. */
const onScreen = (middle: V3, axis: number) => { const a = cam().project(middle), b = cam().project(add(middle, UNIT[axis])); return [b[0] - a[0], b[1] - a[1]] as const; };
/** The arrows there are, each from the middle of what's selected to its tip. One that points at you can't be dragged, so it isn't there. */
function arrows() {
  const ids = selectedToMove(), middle = exploding() && !playing() && ids.length ? middleOf(ids) : null;
  if (!middle) return null;
  const c = cam().project(middle), k = cam().worldPerPixel * ARROW * 1.15;
  const tips = UNIT.map((a) => cam().project(add(middle, scale(a, k)))).map((t) => (Math.hypot(t[0] - c[0], t[1] - c[1]) > 14 ? t : null));
  return { middle, c, tips };
}
function arrowAt(x: number, y: number): number | null {
  const a = arrows();
  let best: number | null = null, bestD = GRAB + 1;
  a?.tips.forEach((tip, k) => { const d = tip ? distToSegment(x, y, a.c, tip) : Infinity; if (d < bestD) { bestD = d; best = k; } });
  return best;
}

export function explodeDown(part: string | null, x: number, y: number, shift: boolean): boolean {
  const axis = arrowAt(x, y);
  if (axis === null && part === null) return false;
  stopPlaying();
  drag = { axis, part: axis === null ? part : null, x, y, at: [x, y], middle: [0, 0, 0], from: [0, 0, 0], shift, moved: false, was: now(), step: null };
  return true;
}

/** Starts to move: what's selected if the part is one of it, or else the part. */
function begin(d: NonNullable<typeof drag>) {
  if (d.part && !selectedToMove().includes(d.part)) { setPicked(null); selectInstances([d.part]); }
  const middle = middleOf(selectedToMove());
  if (!middle) return false;
  if (d.axis === null) {
    // The axis that's nearest to the way it's pulled on screen.
    const pull = [d.at[0] - d.x, d.at[1] - d.y], along = UNIT.map((_, k) => { const s = onScreen(middle, k), l = Math.hypot(...s) * cam().worldPerPixel; return l < 0.15 ? 0 : Math.abs(pull[0] * s[0] + pull[1] * s[1]) / Math.hypot(...s); });
    d.axis = along.indexOf(Math.max(...along));
  }
  d.middle = middle;
  d.from = shiftNow();
  if (shownExplode()?.amount !== 1) whole();
  d.moved = true;
  hot = d.axis;
  remember(d.was);
  show(shifted(d.from));
  d.step = chosenStep();
  return true;
}

export function explodeMove(x: number, y: number) {
  const d = drag;
  if (!d) return;
  d.at = [x, y];
  if (!d.moved && Math.hypot(x - d.x, y - d.y) < (d.axis === null ? 9 : 3)) return;
  if (!d.moved && !begin(d)) return void (drag = null);
  queued ||= requestAnimationFrame(() => { queued = 0; if (drag === d) follow(d); });
}
function follow(d: NonNullable<typeof drag>) {
  if (d.axis === null || d.step === null || !exploding()?.steps[d.step]) return;
  const s = onScreen(d.middle, d.axis), l = s[0] * s[0] + s[1] * s[1];
  if (l < 1e-12) return;
  const by = ((d.at[0] - d.x) * s[0] + (d.at[1] - d.y) * s[1]) / l;
  // Whole numbers that suit how near it's looked at.
  const step = [0.01, 0.05, 0.1, 0.5, 1, 5, 10, 50, 100].find((k) => k >= cam().worldPerPixel * 2) ?? 100;
  const shift = [...d.from] as V3;
  shift[d.axis] = tidy(Math.round((d.from[d.axis] + by) / step) * step);
  const { steps, spread } = now();
  if (steps[d.step].shift[d.axis] !== shift[d.axis]) show({ spread, steps: steps.map((x, k) => (k === d.step ? { ...x, shift } : x)) });
  else view.renderer?.invalidate();
}
export function explodeUp() {
  const d = drag;
  if (d?.moved) follow(d);
  drag = null;
  hot = null;
  if (!d) return;
  if (!d.moved) return d.part ? explodeClick(d.part, d.shift) : undefined;
  // Put back where it was, it's no step.
  if (d.step !== null && now().steps[d.step]?.shift.every((v) => !v)) { show({ ...now(), steps: now().steps.filter((_, k) => k !== d.step) }); setPicked(null); }
  if (JSON.stringify(now()) === JSON.stringify(d.was)) back.pop();
  view.renderer?.invalidate();
}

/** A click selects a part and Shift adds one, or with a step chosen, puts it in the step or takes it out. */
export function explodeClick(id: string | null, shift: boolean) {
  const sel = selectedInstances(), at = chosenStep();
  if (!id) { if (!shift) { setPicked(null); selectInstances([]); } return; }
  if (!shift) { setPicked(null); return selectInstances([id]); }
  const next = sel.includes(id) ? sel.filter((x) => x !== id) : [...sel, id];
  if (at === null) return selectInstances(next);
  if (!next.length) return toast('A step needs a part. Remove the step instead.', 'info');
  put({ ...now(), steps: now().steps.map((s, k) => (k === at ? { ...s, instances: next } : s)) });
  selectInstances(next);
}

export function explodeHover(x: number, y: number): string | null {
  const next = arrowAt(x, y);
  if (next !== hot) { hot = next; view.renderer?.invalidate(); }
  return next === null ? null : `Drag to move it along ${'XYZ'[next]}`;
}

export function explodeHint(): string {
  if (chosenStep() !== null) return 'Drag an arrow to change this step. Shift click a part to add it to the step or take it out. Click another part for a new step.';
  if (selectedToMove().length) return 'Drag an arrow, or the part itself, to move it out. Shift click adds parts.';
  return exploding()?.steps.length ? 'Drag a part to move it out in a step of its own, or click a step in the list to change it.' : 'Explode all parts, or drag a part to where you want it. Only the view moves.';
}

// Drawing

let trailsOf: { mates: unknown; instances: unknown; groups: unknown; lead: Map<string, string[]> } | null = null;
/** The parts that go as one, by the first of them: they have one line to where they belong. */
function leads() {
  const { mates, instances, groups } = asm();
  if (trailsOf?.mates !== mates || trailsOf.instances !== instances || trailsOf.groups !== groups) trailsOf = { mates, instances, groups, lead: new Map(joined(instances.map((i) => i.id), goTogether()).map((ids) => [ids[0], ids])) };
  return trailsOf.lead;
}

/** Thin lines from the parts to where they belong, and from the copies of them. */
function drawTrails(ctx: CanvasRenderingContext2D) {
  const on = shownExplode(), x = on && asm().explodes?.find((e) => e.id === on.id);
  if (!x || !on.amount) return;
  const t = on.amount * x.steps.length, stepsOf = (id: string) => x.steps.flatMap((s, n) => (s.instances.includes(id) ? [n] : []));
  ctx.strokeStyle = IDLE;
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (const [first, ids] of leads()) {
    const i = instanceById(first);
    if (!i || i.hidden || !partOf(i)) continue;
    const box = ids.map(instanceById).flatMap((k) => { const p = k && partOf(k); return p ? [homeBox(k!, p)] : []; });
    const lo = [0, 1, 2].map((k) => Math.min(...box.map((b) => b[0][k]))), hi = [0, 1, 2].map((k) => Math.max(...box.map((b) => b[1][k])));
    // Through where it's mated, such as a crank's hole for its shaft, or else through its middle.
    const inside = new Set(ids), mate = asm().mates.find((m) => !m.suppressed && inside.has(m.a) !== inside.has(m.b)), side = mate && (inside.has(mate.a) ? 'a' : 'b');
    const joint = mate && apply(instanceById(mate[side!])!.pose, (side === 'a' ? mate.ca : mate.cb).frame.o);
    const middle = joint && joint.every((v, k) => v > lo[k] - 1e-6 && v < hi[k] + 1e-6) ? joint : scale(add(lo as V3, hi as V3), 0.5);
    // Only its own steps, from where what it hangs on has got to: the mated part that goes along in most of its steps, but not in all.
    const own = stepsOf(first), carried = asm().mates.flatMap((m) => (m.suppressed || inside.has(m.a) === inside.has(m.b) ? [] : [stepsOf(inside.has(m.a) ? m.b : m.a)]))
      .filter((o) => o.length < own.length && o.every((n) => own.includes(n))).reduce((a, b) => (b.length > a.length ? b : a), []);
    const gone = (n: number) => scale(x.steps[n].shift, Math.max(0, Math.min(1, t - n)));
    const from = carried.reduce((v, n) => add(v, gone(n)), [0, 0, 0] as V3), path: V3[] = [[0, 0, 0]];
    for (const n of own) if (t > n && !carried.includes(n)) path.push(add(path[path.length - 1], gone(n)));
    if (path.length < 2) continue;
    // From the side of its place that it left by to the side of it that looks back there.
    const edge = (from: V3, to: V3): V3 => { const d = sub(to, from), l = Math.hypot(...d) || 1, reach = Math.min(...d.map((v, k) => (Math.abs(v) > 1e-9 ? (Math.max(0, v > 0 ? hi[k] - middle[k] : middle[k] - lo[k]) * l) / Math.abs(v) : Infinity))); return scale(d, Math.min(1, reach / l)); };
    const last = path.length - 1, a = add(path[0], edge(path[0], path[1])), b = add(path[last], edge(path[last], path[last - 1]));
    const straight = last === 1 && Math.hypot(...path[1]) < Math.hypot(...a) + Math.hypot(...sub(path[1], b));
    // Not all the way out of its place yet, there's nothing to see between the two.
    if (straight) continue;
    const line = [a, ...path.slice(1, last), b];
    const box0 = homeBox(i, partOf(i)!), ownMiddle = sub(middle, scale(add(box0[0], box0[1]), 0.5));
    const homeOf = [middle, ...copies().filter((c) => c.of.id === first).map((c) => { const p = partOf(i)!, [u, v] = keptBox(p, c.pose); return add(scale(add(u, v), 0.5), ownMiddle); })];
    for (const o of homeOf) line.forEach((v, n) => { const p = cam().project(add(add(o, from), v)); if (n) ctx.lineTo(p[0], p[1]); else ctx.moveTo(p[0], p[1]); });
  }
  ctx.stroke();
}

export function drawExploded(ctx: CanvasRenderingContext2D) {
  drawTrails(ctx);
  const a = arrows();
  if (!a) return;
  a.tips.forEach((tip, k) => {
    if (!tip) return;
    drawAxisArrow(ctx, a.c, tip, k, k === hot || (!!drag?.moved && drag.axis === k), 1.35);
    const dx = tip[0] - a.c[0], dy = tip[1] - a.c[1], l = Math.hypot(dx, dy);
    write(ctx, 'XYZ'[k], tip[0] + (dx / l) * 19, tip[1] + (dy / l) * 19, 'center');
  });
  drawHub(ctx, a.c);
  if (drag?.moved && drag.axis !== null) write(ctx, `${'XYZ'[drag.axis]} ${fmtNum(shiftNow()[drag.axis])} mm`, drag.at[0] + 16, drag.at[1] - 14, 'left');
}
function write(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, align: CanvasTextAlign) {
  ctx.font = `600 11px ${FONT}`;
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  ctx.lineWidth = 3;
  ctx.strokeStyle = HALO;
  ctx.strokeText(text, x, y);
  ctx.fillStyle = INK;
  ctx.fillText(text, x, y);
}
