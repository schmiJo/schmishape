import { onTheme } from '../ui/theme';
import { activateTab, tabById } from '../store/tabs';
import { setSection } from '../store/section';
import { setHoverText, toast } from '../store/ui';
import { view } from '../viewport/instance';
import { add, cross, dot, normalize, quatAxis, quatMul, quatNormalize, quatRotate, scale, sub, type Quat, type V3 } from '../viewport/math';
import type { MenuItem } from '../ui/ContextMenu';
import { edgeSpots, faceSpots, pointedAt, type Spot } from './connectors';
import type { InstanceData } from './model';
import type { PartMesh } from './parts';
import {
  acceptExtra, cancelExtra, acceptMate, whenTyped, applyDrag, asm, cancelMate, deleteInstances, deleteMates, dragSnapshot, finishDrag, groupInstances, instanceById, instanceName, isDraggable, mateDraft, pickRelationMate, mateFailures, ownerOfHit,
  updateDraft, partOf, pickConnector, extraDraft, pickExtraConnector, toggleExtraInstance, selectedInstances, selectedMate, selectedMates, selectInstances, setFixed, setHidden, setInsertOpen, insertingStandard, insertOpen, setRenamingInstance, reading, unreadable, insertAnother, canPaste, pasteInstances, showAll, showOnly, openInsert, startMate, startPattern, startReplicate,
  offsetAt, flipDraft,
} from './store';
import { openResize } from '../standard/picker';
import { drawExploded, explodeClick, explodeDown, explodeHint, explodeHover, explodeMove, explodeUp, exploding, onShow, removeStep } from './exploding';
import { standardOf } from '../standard/parts';
import { isInner } from './sub';
import { mouthsUnder, underPointer } from './pointer';
import { pointName } from './words';
import { canHoldElse, flipPlacing, nextHold, placeAtOrigin, placing, placingClick, placingHover, placingMarks, stopPlacing, turnPlacing } from './placing';
import { adjustedFrame, apply, IDENTITY, MATE_OFFSETS, type DragGoal, type Frame, type MateType, type Near, type Pose } from './solver';
import { keysOf } from '../shortcuts';

export const ARROW = 62, GRAB = 7;
const ARC = 40;
const LIGHT = { AXIS_COLOR: ['#D64B3A', '#2B9A4C', '#3566D6'], LIT: '#D97E00', INK: '#1C2227', PAPER: '#fff', FAILED: '#B5321A', IDLE: '#A5ACB2' };
const DARK: typeof LIGHT = { AXIS_COLOR: ['#F0705E', '#4BBF6D', '#6F9BF7'], LIT: '#FFB61E', INK: '#E3E6E8', PAPER: '#16191B', FAILED: '#FF9A80', IDLE: '#7D868D' };
export let { AXIS_COLOR, LIT, INK, PAPER, FAILED, IDLE } = LIGHT;
onTheme((dark) => ({ AXIS_COLOR, LIT, INK, PAPER, FAILED, IDLE } = dark ? DARK : LIGHT));

const cam = () => view.renderer!.camera;
const invalidate = () => view.renderer?.invalidate();

type Handle = { kind: 'move' | 'turn'; axis: number };
let hovered: Handle | null = null;

/** The manipulator, on a single selected part that can move. */
function triad() {
  const ids = selectedInstances();
  if (ids.length !== 1 || mateDraft() || placing() || onShow()) return null;
  const inst = instanceById(ids[0]);
  if (!inst || inst.hidden || inst.fixed) return null;
  const part = partOf(inst);
  if (!part) return null;
  const axes: V3[] = [quatRotate(inst.pose.q, [1, 0, 0]), quatRotate(inst.pose.q, [0, 1, 0]), quatRotate(inst.pose.q, [0, 0, 1])];
  return { inst, part, center: apply(inst.pose, part.center), axes };
}

export function distToSegment(px: number, py: number, a: [number, number], b: [number, number]) {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const l = dx * dx + dy * dy;
  const t = l > 0 ? Math.max(0, Math.min(1, ((px - a[0]) * dx + (py - a[1]) * dy) / l)) : 0;
  return Math.hypot(px - (a[0] + dx * t), py - (a[1] + dy * t));
}

function arcPoints(t: NonNullable<ReturnType<typeof triad>>, axis: number) {
  const k = cam().worldPerPixel * ARC;
  const u = t.axes[(axis + 1) % 3], v = t.axes[(axis + 2) % 3];
  const out: [number, number][] = [];
  for (let i = 0; i <= 14; i++) {
    const a = (i / 14) * (Math.PI / 2);
    out.push(cam().project(add(t.center, add(scale(u, k * Math.cos(a)), scale(v, k * Math.sin(a))))));
  }
  return out;
}

function handleAt(x: number, y: number): Handle | null {
  const t = triad();
  if (!t) return null;
  const c = cam().project(t.center);
  const k = cam().worldPerPixel * ARROW;
  let best: Handle | null = null, bestD = GRAB;
  for (let axis = 0; axis < 3; axis++) {
    const d = distToSegment(x, y, c, cam().project(add(t.center, scale(t.axes[axis], k))));
    if (d < bestD) {
      bestD = d;
      best = { kind: 'move', axis };
    }
    const arc = arcPoints(t, axis);
    for (let i = 0; i + 1 < arc.length; i++) {
      const e = distToSegment(x, y, arc[i], arc[i + 1]);
      if (e < bestD) {
        bestD = e;
        best = { kind: 'turn', axis };
      }
    }
  }
  return best;
}

// Dragging

type Drag =
  | { kind: 'free'; id: string; local: V3; world: V3; x: number; y: number; moved: boolean; before: string; shift: boolean; warned: boolean; near: Near }
  | { kind: 'move'; id: string; axis: V3; center: V3; localCenter: V3; x: number; y: number; moved: boolean; before: string }
  | { kind: 'place' }
  | { kind: 'turn'; id: string; axis: V3; center: V3; start: number; q: InstanceData['pose']['q']; p: V3; localCenter: V3; moved: boolean; before: string; near: Near };

/** How many pixels off its own joint's way the pointer can be before the joints further on give, as no hand draws a perfect circle: the more the further out it is. */
const SLACK = 14, SLACK_MOST = 40;
function slackAt(id: string, pose: Pose, x: number, y: number) {
  const out = asm().mates.filter((m) => !m.suppressed && m.type !== 'fastened' && (m.a === id || m.b === id)).map((m) => { const at = cam().project(apply(pose, (m.a === id ? m.ca : m.cb).frame.o)); return Math.hypot(at[0] - x, at[1] - y); });
  return Math.min(SLACK_MOST, Math.max(SLACK, 0.15 * Math.max(0, ...out)));
}
let drag: Drag | null = null;
let pending: DragGoal | null = null;
let queued = false;

function flush() {
  queued = false;
  if (!pending) return;
  const goal = pending;
  pending = null;
  applyDrag(goal);
}

function queue(goal: DragGoal) {
  pending = goal;
  if (queued) return;
  queued = true;
  requestAnimationFrame(flush);
}

/** A left press in an assembly. A manipulator's handle or a part takes it, and empty space leaves it to the selection box. */
export function asmDown(renderer: { pick(x: number, y: number): { kind: string; id: number } | null }, x: number, y: number, shift: boolean) {
  if (mateDraft()) return false;
  // Taken here, so a click that slips a little still puts it down, and it follows until the button is let go.
  if (placing()) { drag = { kind: 'place' }; return true; }
  if (exploding()) return explodeDown(ownerOfHit(renderer.pick(x, y))?.instance.id ?? null, x, y, shift);
  const handle = handleAt(x, y);
  const t = triad();
  if (handle && t) {
    const axis = t.axes[handle.axis];
    if (handle.kind === 'move') drag = { kind: 'move', id: t.inst.id, axis, center: t.center, localCenter: t.part.center, x, y, moved: false, before: dragSnapshot() };
    else {
      const c = cam().project(t.center);
      drag = { kind: 'turn', id: t.inst.id, axis, center: t.center, start: Math.atan2(y - c[1], x - c[0]), q: t.inst.pose.q, p: t.inst.pose.p, localCenter: t.part.center, moved: false, before: dragSnapshot(), near: { slack: 0.05 * t.part.size, loose: false } };
    }
    return true;
  }
  const owner = ownerOfHit(renderer.pick(x, y));
  if (!owner) return false;
  const local = underPointer(owner.part, owner.instance.pose, x, y), world = apply(owner.instance.pose, local);
  drag = { kind: 'free', id: owner.instance.id, local, world, x, y, moved: false, before: dragSnapshot(), shift, warned: false, near: { slack: slackAt(owner.instance.id, owner.instance.pose, x, y) * cam().worldPerPixel, loose: false } };
  return true;
}

export function asmMove(x: number, y: number) {
  if (exploding()) return explodeMove(x, y);
  if (!drag) return;
  if (drag.kind === 'place') return placingHover(view.renderer!.pick(x, y), x, y, shiftHeld);
  if (drag.kind === 'free') {
    if (!drag.moved && Math.hypot(x - drag.x, y - drag.y) < 4) return;
    drag.moved = true;
    // Where a part is drawn isn't where it is, so this would take the real one somewhere unseen.
    if (onShow() || !isDraggable(drag.id)) {
      const i = instanceById(drag.id);
      if (drag.warned) return;
      if (i && !onShow() && i.fixed) toast(`${instanceName(i)} is fixed. Right-click it to unfix it.`);
      if (onShow()) toast(`${onShow()!.name} is on show. Double-click it in the list to change it, or click it to put the parts back.`, 'info');
      drag.warned = true;
      return;
    }
    const target = cam().onPlane(x, y, drag.world, cam().back());
    if (target) queue({ kind: 'point', body: drag.id, local: drag.local, target, along: cam().back(), near: drag.near });
    return;
  }
  if (drag.kind === 'move') {
    const c = cam().project(drag.center);
    const k = cam().worldPerPixel * ARROW;
    const tip = cam().project(add(drag.center, scale(drag.axis, k)));
    const s: [number, number] = [tip[0] - c[0], tip[1] - c[1]];
    const l = s[0] * s[0] + s[1] * s[1];
    if (l < 4) return;
    drag.moved = true;
    const along = (((x - drag.x) * s[0] + (y - drag.y) * s[1]) / l) * k;
    queue({ kind: 'point', body: drag.id, local: drag.localCenter, target: add(drag.center, scale(drag.axis, along)) });
    return;
  }
  const c = cam().project(drag.center);
  const a = Math.atan2(y - c[1], x - c[0]);
  // The screen's Y runs down, so a turn that looks clockwise is positive here, and negative about an axis facing you.
  const facing = dot(drag.axis, cam().back()) >= 0 ? 1 : -1;
  const angle = -(a - drag.start) * facing;
  drag.moved = true;
  const q = quatNormalize(quatMul(quatAxis(normalize(drag.axis), angle), drag.q));
  queue({ kind: 'pose', body: drag.id, pose: { q, p: sub(drag.center, quatRotate(q, drag.localCenter)) }, turn: true, near: drag.near });
}

/** The end of a press that an assembly took. Without any movement, it's a click. */
export function asmUp(x: number, y: number, shift: boolean, hit: { kind: string; id: number } | null) {
  if (exploding()) return explodeUp();
  if (!drag) return;
  const d = drag;
  drag = null;
  if (d.kind === 'place') return placingClick(hit, x, y, shift);
  flush();
  if (d.moved) finishDrag(d.before);
  else if (d.kind === 'free') asmClick(hit, x, y, shift);
}

// Picking

let spots: { instance: string; list: Spot[]; label: string } | null = null;
let nearest: Spot | null = null;
let shiftHeld = false;
export const noteAsmShift = (held: boolean) => { shiftHeld = held; };

/** Once nothing asks for a connector any more, none is offered. */
export function clearSpots() {
  if (!mateDraft() && !extraDraft()?.picking) spots = nearest = null;
}

const spotScreen = (instance: string, s: Spot) => {
  const i = instanceById(instance);
  return i ? cam().project(apply(i.pose, s.frame.o)) : ([0, 0] as [number, number]);
};

/** The mates that turn about their connector, which is nearly always the center of something round. */
const TURNS: MateType[] = ['revolute', 'cylindrical', 'pin-slot', 'ball'];
const isCenter = (s: Spot) => !!s.circles || s.how === 'center' || s.how === 'arc-center';

/** The connector that's meant: the nearest, or for a mate that turns the center of the round edge or hole the pointer is on. With Shift any of them can be had. */
function closest(x: number, y: number) {
  if (!spots) return null;
  if (!shiftHeld && TURNS.includes(mateDraft()?.type as MateType)) {
    const middle = spots.list.filter(isCenter).map((s) => { const [sx, sy] = spotScreen(spots!.instance, s); return { s, d: Math.hypot(sx - x, sy - y) }; }).filter(({ s, d }) => s.kind === 'edge' || d < (s.circles?.[0] ?? 0) / cam().worldPerPixel + 6).sort((a, b) => a.d - b.d)[0];
    if (middle) return middle.s;
  }
  let best: Spot | null = null, bestD = Infinity;
  for (const s of spots.list) {
    const [sx, sy] = spotScreen(spots.instance, s);
    const d = Math.hypot(sx - x, sy - y);
    if (d < bestD) {
      bestD = d;
      best = s;
    }
  }
  return best;
}

/** How far off a hole's middle, in pixels, the pointer still means that and not what's seen through the hole. */
const MIDDLE = 24;
/** The connectors on offer: of the face or edge under the pointer, or of a hole's rim where the pointer is in the hole and what it's over is behind that. */
function spotsAt(hit: { kind: string; id: number } | null, x: number, y: number): typeof spots {
  const owner = ownerOfHit(hit), key = owner && hit!.kind === 'face' ? owner.part.faces[owner.local]?.key : null;
  const m = mouthsUnder(hit, x, y, ({ instance, part, mouth: { chain, way }, off }) => {
    if (off > MIDDLE * cam().worldPerPixel || !instanceById(instance.id)) return false;
    // A hole's own faces and rims, and the floor of one that has one, have connectors themselves. An edge that's only passed near on the way to it doesn't count.
    const rim = hit?.kind === 'edge' && owner ? part.edges[owner.local]?.center : null, t = rim ? dot(sub(rim, chain.origin), chain.axis) : 0;
    return owner?.instance.id !== instance.id || (!!chain.open[way > 0 ? 0 : 1] && !chain.segments.some((s) => s.face === key) && !(rim && t > chain.from - 1e-4 && t < chain.to + 1e-4 && Math.hypot(...sub(sub(rim, chain.origin), scale(chain.axis, t))) < 1e-4));
  }, true)[0];
  if (m) {
    const { chain, way } = m.mouth, o = add(chain.origin, scale(chain.axis, way > 0 ? chain.to : chain.from));
    const rim = m.part.edges.findIndex((e) => !!e?.center && !!e.radius && Math.abs(e.radius - m.r) < 1e-4 && Math.hypot(...sub(e.center, o)) < 1e-4);
    if (rim >= 0) return { instance: m.instance.id, list: edgeSpots(m.part, rim), label: instanceName(m.instance) };
  }
  return owner ? { instance: owner.instance.id, list: hit!.kind === 'face' ? faceSpots(owner.part, owner.local) : edgeSpots(owner.part, owner.local), label: instanceName(owner.instance) } : null;
}

/** What the pointer's over, with no button down. With a mate open it offers connectors. Shift keeps it on the same face or edge. */
export function asmHover(hit: { kind: string; id: number } | null, x: number, y: number) {
  if (placing()) return placingHover(hit, x, y, shiftHeld);
  const owner = ownerOfHit(hit);
  if (exploding()) return setHoverText(explodeHover(x, y) ?? (owner ? instanceName(owner.instance) : ''));
  if ((mateDraft() && !mateDraft()!.inner) || extraDraft()?.picking) {
    if (!shiftHeld || !spots) {
      spots = spotsAt(hit, x, y);
    }
    const next = closest(x, y);
    if (next !== nearest || spots) {
      nearest = next;
      invalidate();
    }
    const on = spots && partOf(instanceById(spots.instance)!);
    setHoverText(spots ? `${spots.label}${nearest && on ? `: ${pointName(on, nearest)}` : ''}  ${spots.list.length ? 'Click to use this connector. Hold Shift to stay on this face or edge.' : ''}` : '');
    return;
  }
  spots = null;
  nearest = null;
  const handle = handleAt(x, y);
  if (handle?.kind !== hovered?.kind || handle?.axis !== hovered?.axis) {
    hovered = handle;
    invalidate();
  }
  if (handle) setHoverText(handle.kind === 'move' ? 'Drag to move along this axis' : 'Drag to turn about this axis');
  else setHoverText(owner ? `${instanceName(owner.instance)}${owner.instance.fixed ? '  Fixed' : ''}` : '');
}

export function asmClick(hit: { kind: string; id: number } | null, x: number, y: number, shift: boolean) {
  const owner = ownerOfHit(hit);
  if (mateDraft()) {
    if (mateDraft()!.inner) return;
    if (!shiftHeld || !spots) spots = spotsAt(hit, x, y);
    if (!spots) return;
    const s = closest(x, y);
    if (!s) return;
    pickConnector({ instance: spots.instance, connector: pointedAt(s) });
    invalidate();
    return;
  }
  const extra = extraDraft();
  if (extra?.kind === 'standard') return;
  if (extra?.picking) {
    if (!shiftHeld || !spots) spots = spotsAt(hit, x, y);
    if (!spots) return;
    const s = closest(x, y);
    if (!s) return;
    pickExtraConnector({ instance: spots.instance, connector: pointedAt(s) });
    spots = null;
    nearest = null;
    invalidate();
    return;
  }
  if (extra?.kind === 'relation') {
    // A mate's mark in the view, as clicking it in the list.
    const at = asm().mates.map((m) => { const i = instanceById(m.a), p = i && !i.hidden ? cam().project(apply(i.pose, m.ca.frame.o)) : null; return { id: m.id, d: p ? Math.hypot(p[0] - x, p[1] - y) : Infinity }; }).sort((p, q) => p.d - q.d)[0];
    if (at && at.d < 10) pickRelationMate(at.id);
    return;
  }
  if (extra?.kind === 'explode') return explodeClick(owner?.instance.id ?? null, shift);
  if (extra) {
    if (owner) toggleExtraInstance(owner.instance.id);
    return;
  }
  if (!owner) {
    if (!shift) selectInstances([]);
    return;
  }
  const id = owner.instance.id;
  const cur = selectedInstances();
  if (shift) selectInstances(cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]);
  else selectInstances([id]);
}

/** Selects whichever parts are all inside a dragged box, or that it touches when it goes from right to left. */
export function asmBox(found: { faces: number[]; edges: number[] } | null, adding: boolean, touch = false) {
  if (mateDraft() || !found) return;
  const counts = new Map<string, { n: number; total: number }>();
  for (const f of found.faces) {
    const o = ownerOfHit({ kind: 'face', id: f });
    if (!o) continue;
    const c = counts.get(o.instance.id) ?? { n: 0, total: o.part.faces.length };
    c.n++;
    counts.set(o.instance.id, c);
  }
  const whole = [...counts].filter(([, c]) => touch || c.n >= c.total).map(([id]) => id);
  selectInstances(adding ? [...new Set([...selectedInstances(), ...whole])] : whole);
}

export function asmMenu(hit: { kind: string; id: number } | null, fit: MenuItem, iso: MenuItem): (MenuItem | null)[] {
  if (placing()) return [{ label: 'Stop placing', keys: 'Esc', run: stopPlacing }, null, fit];
  if (mateDraft() || extraDraft()) return [fit];
  const said = (what: Promise<string | null>) => void what.then((p) => { if (p) toast(p, 'error'); });
  const owner = ownerOfHit(hit);
  const paste = canPaste() ? [{ label: 'Paste', keys: 'Ctrl V', run: () => said(pasteInstances()) }] : [];
  const hiddenOnes = asm().instances.some((i) => i.hidden) ? [{ label: 'Show all parts', keys: keysOf('hide.none'), run: showAll }] : [];
  if (!owner) {
    return [
      { label: 'Insert parts', keys: keysOf('asm.insert'), run: openInsert },
      ...paste,
      { label: 'Mate', keys: keysOf('asm.mate.fastened'), disabled: asm().instances.length < 2, run: () => startMate('fastened') },
      null,
      ...hiddenOnes,
      fit,
      iso,
    ];
  }
  const i = owner.instance;
  if (!selectedInstances().includes(i.id)) selectInstances([i.id]);
  const several = selectedInstances();
  const face = hit?.kind === 'face' ? owner.part.faces[owner.local] : undefined;
  return [
    ...(tabById(i.tab) && !standardOf(i.tab) ? [{ label: `Edit in ${tabById(i.tab)!.name}`, run: () => void activateTab(i.tab) }] : []),
    ...(standardOf(i.tab) ? [{ label: 'Change size', run: () => openResize(i.id) }] : []),
    ...(isInner(i.id) ? [] : [{ label: 'Replace with…', run: () => void openInsert(i.id) }]),
    { label: 'Rename', run: () => setRenamingInstance(i.id) },
    null,
    { label: several.length > 1 ? `Insert another ${several.length} parts` : 'Insert another', keys: 'Ctrl C, Ctrl V', run: () => said(insertAnother(several)) },
    { label: 'Linear pattern', run: () => startPattern('linear') },
    { label: 'Circular pattern', run: () => startPattern('circular') },
    { label: 'Replicate', disabled: asm().instances.length < 2, run: () => startReplicate() },
    null,
    { label: 'Mate', keys: keysOf('asm.mate.fastened'), disabled: asm().instances.length < 2, run: () => startMate('fastened') },
    { label: i.fixed ? 'Unfix' : 'Fix', run: () => setFixed(i.id, !i.fixed) },
    ...(several.length > 1 ? [{ label: `Group ${several.length} parts`, run: () => void groupInstances(several) }] : []),
    null,
    { label: 'Hide', keys: keysOf('hide'), run: () => setHidden(i.id, true) },
    { label: 'Hide other parts', keys: keysOf('hide.others'), disabled: several.length >= asm().instances.length, run: () => showOnly(several) },
    ...hiddenOnes,
    ...(face?.surface === 'plane' ? [{ label: 'Section view here', run: () => setSection({ by: 'face', point: apply(i.pose, face.center), normal: normalize(quatRotate(i.pose.q, face.normal)), offset: 0, flip: false, faceName: `A face of ${instanceName(i)}` }) }] : []),
    fit,
    null,
    { label: several.length > 1 ? `Delete ${several.length} parts` : 'Delete', keys: 'Delete', danger: true, run: () => deleteInstances(several) },
  ];
}

/** Keys an assembly answers for itself. True if it did. */
export function asmKey(key: string) {
  if (key === 'escape') {
    if (mateDraft()) cancelMate();
    else if (extraDraft()) cancelExtra();
    else if (placing() && !insertingStandard()) stopPlacing();
    else if (insertOpen()) setInsertOpen(false);
    selectInstances([]);
    return true;
  }
  if (placing()) {
    const does = { enter: placeAtOrigin, tab: nextHold, a: flipPlacing, q: turnPlacing }[key];
    if (does) { does(); return true; }
  }
  if (key === 'enter' && mateDraft()) {
    whenTyped(acceptMate);
    return true;
  }
  if (key === 'enter' && extraDraft()) {
    whenTyped(acceptExtra);
    return true;
  }
  const draft = mateDraft();
  if ((key === 'a' || key === 'q') && draft?.first && draft.second) {
    if (key === 'a') flipDraft(); else updateDraft({ quarter: (draft.quarter + 1) % 4 });
    return true;
  }
  if ((key === 'delete' || key === 'backspace') && exploding()) {
    // What's selected here is what a step moves, so it's the step that goes and never the parts.
    removeStep();
    return true;
  }
  if ((key === 'delete' || key === 'backspace') && selectedInstances().length) {
    deleteInstances(selectedInstances());
    return true;
  }
  if ((key === 'delete' || key === 'backspace') && selectedMates().length) {
    deleteMates(selectedMates());
    return true;
  }
  return false;
}

export function asmHint() {
  if (reading()) return 'The assembly can be changed once its parts have been read.';
  if (unreadable()) return '';
  if (placing()) return `Click to put down ${placing()!.what.name}. ${[keysOf('mate.flip') && `${keysOf('mate.flip')} flips it`, keysOf('mate.turn') && `${keysOf('mate.turn')} turns it`, canHoldElse() && 'Tab holds it elsewhere', 'Esc stops'].filter(Boolean).join(', ')}.`;
  const extra = extraDraft();
  if (extra?.kind === 'standard') return 'Pick another size. What it’s mated to stays as it is.';
  if (extra?.picking) return extra.kind === 'pattern' ? 'Click a face or edge for the axis: the pattern runs along its connector’s Z.' : 'Click the face the copies go at, on the part they go on, such as the hole a screw is in.';
  if (extra?.kind === 'relation') return extra.item.type === 'screw' ? 'Click a cylindrical mate, in the list or its mark in the view.' : 'Click the two mates to couple, in the list or their marks in the view.';
  if (extra?.kind === 'explode') return explodeHint();
  if (extra?.kind === 'position') return 'Type where the joints are in this position, then press Enter.';
  if (extra) return 'Click parts to add them to the copies or take them out.';
  const draft = mateDraft();
  if (draft) {
    if (draft.inner) return 'Type how far this joint goes here, then press Enter.';
    if (draft.type === 'width' && draft.half) return 'Click the face across from it: the other side of the slot or tab. Click the same face again to use just that one.';
    if (draft.type === 'width' && !draft.first) return 'Click two parallel faces of the part that moves, one each side of it, to put its connector midway between them.';
    if (draft.type === 'width' && !draft.second) return 'Click two parallel faces of the other part, such as a slot’s sides.';
    if (draft.type === 'tangent' && !draft.first) return 'Click a flat, cylindrical or spherical face of the part that moves.';
    if (draft.type === 'tangent' && !draft.second) return 'Click the face it touches: flat, cylindrical or spherical.';
    if (!draft.first) return 'Hover a face or edge and click a connector for the part that moves.';
    if (!draft.second) return 'Click a connector on the part it goes to. Hold Shift to stay on one face or edge.';
    return 'Flip or turn it if it’s the wrong way round, then press Enter.';
  }
  if (onShow()) return `${onShow()!.name} is on show. Click it in the list to put the parts back together.`;
  if (!asm().instances.length) return keysOf('asm.insert') ? `Press ${keysOf('asm.insert')} to insert a part from a Part Studio.` : 'Insert a part from a Part Studio.';
  return `Click a part to select it, drag to move it. Right drag rotates, middle drag pans.${keysOf('asm.mate.fastened') ? ` ${keysOf('asm.mate.fastened')} starts a mate.` : ''}`;
}

// Drawing

function drawFrame(ctx: CanvasRenderingContext2D, o: V3, f: Frame, pose: InstanceData['pose'], lit: boolean, big = 16) {
  const k = cam().worldPerPixel * big;
  const c = cam().project(o);
  const x = quatRotate(pose.q, f.x), z = quatRotate(pose.q, f.z), y = cross(z, x);
  [x, y, z].forEach((axis, n) => {
    const tip = cam().project(add(o, scale(axis, k)));
    ctx.strokeStyle = AXIS_COLOR[n];
    ctx.lineWidth = 1.25;
    ctx.beginPath();
    ctx.moveTo(c[0], c[1]);
    ctx.lineTo(tip[0], tip[1]);
    ctx.stroke();
  });
  ctx.fillStyle = lit ? LIT : PAPER;
  ctx.strokeStyle = lit ? LIT : INK;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.arc(c[0], c[1], 3.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
}

function drawDot(ctx: CanvasRenderingContext2D, o: V3) {
  const [x, y] = cam().project(o);
  ctx.fillStyle = PAPER;
  ctx.strokeStyle = INK;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.arc(x, y, 2.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
}

function drawConnectors(ctx: CanvasRenderingContext2D) {
  if (placing()) {
    const marks = placingMarks();
    if (!marks) return;
    for (const o of marks.dots) drawDot(ctx, o);
    drawFrame(ctx, marks.frame.o, marks.frame, IDENTITY, marks.lit, marks.lit ? 22 : 16);
    return;
  }
  const draft = mateDraft();
  if (!draft && !extraDraft()?.picking) return;
  if (spots) {
    const i = instanceById(spots.instance);
    if (i) {
      for (const s of spots.list) {
        if (s === nearest) continue;
        drawDot(ctx, apply(i.pose, s.frame.o));
      }
      if (nearest) drawFrame(ctx, apply(i.pose, nearest.frame.o), nearest.frame, i.pose, true);
    }
  }
  if (!draft) return;
  for (const picked of [draft.first, draft.second]) {
    if (!picked) continue;
    const i = instanceById(picked.instance);
    if (i) drawFrame(ctx, apply(i.pose, picked.connector.frame.o), picked === draft.second ? adjustedFrame(picked.connector.frame, draft.flip, draft.quarter) : picked.connector.frame, i.pose, true, 22);
  }
  drawOffsets(ctx, draft);
}

/** Which way each offset takes the first part: along the second connector's axes, as far as Flip and Reorient turned them. */
function drawOffsets(ctx: CanvasRenderingContext2D, { type, first, second, flip, quarter, back, inner }: NonNullable<ReturnType<typeof mateDraft>>) {
  const i = second && instanceById(second.instance);
  if (!first || !i || inner) return;
  const f = adjustedFrame(second.connector.frame, flip, quarter), o = apply(i.pose, f.o), c = cam().project(o);
  for (const k of MATE_OFFSETS[type] ?? []) {
    if (k === 'turn') continue;
    const n = 'xyz'.indexOf(k), way = quatRotate(i.pose.q, [f.x, cross(f.z, f.x), back ? scale(f.z, -1) : f.z][n]), tip = cam().project(add(o, scale(way, cam().worldPerPixel * 44)));
    drawAxisArrow(ctx, c, tip, n, offsetAt() === k);
    const l = Math.hypot(tip[0] - c[0], tip[1] - c[1]);
    // Straight at you or away there's no arrow to see.
    if (l < 8) continue;
    ctx.fillStyle = offsetAt() === k ? LIT : AXIS_COLOR[n];
    ctx.font = '500 11px Inter, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(`+${k.toUpperCase()}`, tip[0] + ((tip[0] - c[0]) / l) * 17, tip[1] + ((tip[1] - c[1]) / l) * 17);
  }
}

/** A mate's mark in the view, where its connectors meet: red if it failed and grey if it's suppressed, as in Onshape. */
function drawMates(ctx: CanvasRenderingContext2D) {
  const failures = mateFailures();
  // A relation lights the mates it couples.
  const draft = extraDraft(), relation = draft?.kind === 'relation' ? draft.item : asm().relations?.find((r) => r.id === selectedMate());
  const chosen = relation ? [relation.first, relation.second] : selectedMates();
  const editing = mateDraft()?.id;
  for (const m of asm().mates) {
    if (m.id === editing) continue;
    const a = instanceById(m.a), b = instanceById(m.b);
    if (!a || !b || a.hidden || b.hidden) continue;
    const [x, y] = cam().project(apply(a.pose, m.ca.frame.o));
    const color = chosen.includes(m.id) ? LIT : failures.has(m.id) ? FAILED : m.suppressed ? IDLE : INK;
    ctx.fillStyle = PAPER;
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.25;
    ctx.beginPath();
    ctx.arc(x, y, 4, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(x, y, 1.5, 0, Math.PI * 2);
    ctx.fill();
  }
}

function drawTriad(ctx: CanvasRenderingContext2D) {
  const t = triad();
  if (!t) return;
  const active = drag && (drag.kind === 'move' || drag.kind === 'turn') && drag.id === t.inst.id ? drag : null;
  const c = cam().project(t.center);
  const k = cam().worldPerPixel * ARROW;
  const isOn = (kind: Handle['kind'], axis: number) => (hovered?.kind === kind && hovered.axis === axis) || (active?.kind === kind && Math.abs(dot(active.axis, t.axes[axis])) > 0.999);
  for (let axis = 0; axis < 3; axis++) {
    ctx.strokeStyle = isOn('turn', axis) ? LIT : AXIS_COLOR[axis];
    ctx.lineWidth = isOn('turn', axis) ? 2.25 : 1.25;
    ctx.beginPath();
    arcPoints(t, axis).forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])));
    ctx.stroke();
  }
  for (let axis = 0; axis < 3; axis++) drawAxisArrow(ctx, c, cam().project(add(t.center, scale(t.axes[axis], k))), axis, isOn('move', axis));
  drawHub(ctx, c);
}

/** An arrow to drag along X, Y or Z, and the point where the three meet. */
export function drawAxisArrow(ctx: CanvasRenderingContext2D, c: [number, number], tip: [number, number], axis: number, on: boolean, head = 1) {
  const color = on ? LIT : AXIS_COLOR[axis];
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = (on ? 2.25 : 1.5) * head;
  ctx.beginPath();
  ctx.moveTo(c[0], c[1]);
  ctx.lineTo(tip[0], tip[1]);
  ctx.stroke();
  const dx = tip[0] - c[0], dy = tip[1] - c[1], l = Math.hypot(dx, dy);
  if (l > 8) {
    const ux = dx / l, uy = dy / l, w = 3.5 * head;
    ctx.beginPath();
    ctx.moveTo(tip[0] + ux * 2 * w, tip[1] + uy * 2 * w);
    ctx.lineTo(tip[0] - uy * w, tip[1] + ux * w);
    ctx.lineTo(tip[0] + uy * w, tip[1] - ux * w);
    ctx.closePath();
    ctx.fill();
  }
}
export function drawHub(ctx: CanvasRenderingContext2D, c: [number, number]) {
  ctx.fillStyle = PAPER;
  ctx.strokeStyle = INK;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.arc(c[0], c[1], 3.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
}

export function drawAssemblyOverlay(ctx: CanvasRenderingContext2D) {
  // A preview of other values has its parts elsewhere.
  if (view.renderer?.previewing) return;
  // The mates' marks are where the parts belong, so in an exploded view they'd float among them.
  if (exploding() || onShow()) return drawExploded(ctx);
  drawMates(ctx);
  drawTriad(ctx);
  drawConnectors(ctx);
}

