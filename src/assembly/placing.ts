import { batch, createSignal } from 'solid-js';
import { mesh } from '../store/doc';
import { setHoverText, toast } from '../store/ui';
import { ALLOY } from '../features/tints';
import { view } from '../viewport/instance';
import { dot, quatRotate, scale, sub, type V3 } from '../viewport/math';
import { bakeParts } from './bake';
import { stopPlaying } from './exploding';
import { adjacentFaces, edgeSpots, faceSpots, pointedAt, type Spot } from './connectors';
import type { PartMesh } from './parts';
import { apply, IDENTITY, poseFrom, poseOnto, snapFirst, type Frame, type Pose } from './solver';
import { changeable, insertAssembly, insertParts, instanceById, instanceName, ownerOfHit, partOf, putDown, readLoose, showExplode, shownExplode, type Loose } from './store';

/**
 * Putting parts down with the mouse, as in Onshape: what's picked in Insert follows the pointer, a click leaves one
 * there, and it goes on until Esc. Over a part that's there, one of its own connectors goes onto the one under the
 * pointer, exactly as a fastened mate would have them.
 */
interface Placing { what: Loose; flip: boolean; quarter: number; /** Which of its connectors it's held by, or null for the one that suits what's under the pointer. */ held: number | null }
export const [placing, setPlacing] = createSignal<Placing | null>(null);
/** Whether a fastened mate is added where it snaps. Never unless it's asked for. */
export const [fastenToo, setFastenToo] = createSignal(false);

/** A connector of what's being put down. Without a spot it's only the middle of its underside, which no mate can name. */
interface Hold { item: number; spot: Spot | null; frame: Frame }
/** Where it can go on a part that's there. `back` turns a connector's Z round, where it points away from you. */
interface Aim { spot: Spot; face: number | null }
interface Rim { r: number; /** It's the face's own outline, and not one in it. */ outer: boolean; /** The round face there goes out from the flat one, and not into the part. */ out: boolean }

const NEAR = 30, KEPT = 24;
const cam = () => view.renderer!.camera;
const close = (a: V3, b: V3) => Math.hypot(...sub(a, b)) < 1e-5;

let holds: Hold[] = [];
let fits = new Map<string, { hold: Hold; along: boolean } | null>();
let over: { instance: string; aims: Aim[]; plane: { o: V3; frame: Frame } | null } | null = null;
let aimed: Aim | null = null;
let now: { pose: Pose; hold: Hold; onto: { instance: string; spot: Spot; flip: boolean } | null } | null = null;
let last: { hit: Parameters<typeof ownerOfHit>[0]; x: number; y: number; shift: boolean } | null = null;
/** Where one was just put down. The next shows once the pointer leaves, so a double click doesn't leave two. */
let rested: [number, number] | null = null;
let asked = 0;

const colorsOf = (what: Loose, m: ReturnType<typeof bakeParts>['mesh']) => {
  const out = new Map<number, V3>();
  m.parts.forEach((p, i) => {
    const hex = what.items[i].part.color ?? what.items[i].part.tint, n = hex && hex !== ALLOY ? parseInt(hex.slice(1), 16) : NaN;
    if (!Number.isNaN(n)) for (const f of p.faces) out.set(f, [(n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255]);
  });
  return out;
};

export async function startPlacing(tab: string, body: string | null, assembly = false) {
  // Its keys, such as Enter, go to the view and not to the button that was last pressed.
  (document.activeElement as HTMLElement | null)?.blur?.();
  const mine = ++asked, what = await readLoose(tab, body, assembly);
  if (mine !== asked) return;
  if (typeof what === 'string') return void toast(what, 'error');
  // It goes onto the parts where they are, and an exploded view shows them elsewhere.
  if (shownExplode()) { stopPlaying(); showExplode(null); }
  const { mesh: m } = bakeParts(what.items);
  view.renderer?.setCarried({ mesh: m, colors: colorsOf(what, m) });
  holds = holdsOf(what, m.min, m.max);
  fits = new Map();
  forget();
  setPlacing({ what, flip: false, quarter: 0, held: null });
}

export function stopPlacing() {
  asked++;
  if (!placing()) return;
  forget();
  holds = [];
  view.renderer?.setCarried(null);
  batch(() => { setPlacing(null); setHoverText(''); });
}

function forget() {
  over = aimed = now = last = rested = null;
}

// What it's held by

/** The largest flat face that looks down is what it stands on, and the others can be had after it. */
function holdsOf({ items }: Loose, min: V3, max: V3): Hold[] {
  const flat = items.flatMap(({ part, pose }, item) => part.faces.flatMap((f, face) => (f?.surface === 'plane' ? [{ item, face, area: f.area, down: -quatRotate(pose.q, f.normal)[2], z: apply(pose, f.center)[2] }] : [])));
  flat.sort((a, b) => b.area - a.area);
  const down = flat.filter((f) => f.down > 0.99);
  // Several parts together stand on what's lowest.
  const under = items.length > 1 ? down.filter((f) => f.z < min[2] + 1e-3 * (max[2] - min[2])) : down;
  const first = under[0] ?? down[0] ?? flat[0];
  if (!first) return [{ item: 0, spot: null, frame: { o: [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, min[2]], x: [1, 0, 0], z: [0, 0, -1] } }];
  const spots = [first, ...flat.filter((f) => f !== first).slice(0, 8)].map(({ item, face }) => ({ item, all: faceSpots(items[item].part, face) }));
  const hold = (item: number, spot: Spot): Hold => ({ item, spot, frame: spot.frame });
  return [...spots.map(({ item, all }) => hold(item, all[0])), ...spots.flatMap(({ item, all }) => all.slice(1).filter((s) => s.how === 'arc-center').map((s) => hold(item, s)))].slice(0, 24);
}

/** The circles about a connector on a flat face, and what each is the rim of. */
function rimsAt(part: PartMesh, face: number, o: V3): Rim[] {
  const f = part.faces[face], out: Rim[] = [];
  for (const e of part.edges) {
    if (!e?.center || !e.radius || !close(e.center, o) || out.some((x) => Math.abs(x.r - e.radius!) < 1e-6)) continue;
    const beside = adjacentFaces(part, e), wall = beside.find((x) => x !== f && x.surface !== 'plane');
    if (beside.includes(f) && wall) out.push({ r: e.radius, outer: false, out: dot(sub(wall.center, e.center), f.normal) > 0 });
  }
  const largest = Math.max(...out.map((x) => x.r));
  for (const x of out) x.outer = x.r === largest && f.area < Math.PI * x.r ** 2 * 1.0001;
  return out;
}

/** The connector that belongs in a hole or over a post: a screw's under its head, a pin's end, a ring's own hole. */
function fitting(what: Loose, part: PartMesh, aim: Aim): { hold: Hold; along: boolean } | null {
  if (aim.face === null || !aim.spot.circles) return null;
  const rims = rimsAt(part, aim.face, aim.spot.frame.o), key = JSON.stringify(rims);
  if (fits.has(key)) return fits.get(key)!;
  const stands = holds[0].spot ? quatRotate(what.items[holds[0].item].pose.q, holds[0].frame.z) : null;
  /** The best of its rims that `is` one that goes with a rim there: how close they are in size, and then which way it looks. */
  const best = (there: Rim | undefined, low: number, high: number, is: (own: Rim) => boolean, along = false) => {
    if (!there) return null;
    let found: Hold | null = null, off = Infinity;
    what.items.forEach(({ part: p, pose }, item) => {
      for (const e of p.edges) {
        if (!e?.center || !e.radius || e.radius < there.r * low || e.radius > there.r * high) continue;
        for (const f of adjacentFaces(p, e)) {
          if (f.surface !== 'plane') continue;
          const face = p.faces.indexOf(f), looks = stands ? dot(quatRotate(pose.q, f.normal), stands) : 0;
          // One that goes in level with the face looks the way the face does, so it isn't turned over.
          const by = Math.abs(e.radius / there.r - 1) - 0.01 * (along ? -looks : looks);
          if (by >= off - 1e-9 || !rimsAt(p, face, e.center).some((x) => Math.abs(x.r - e.radius!) < 1e-6 && is(x))) continue;
          const spot = faceSpots(p, face).find((s) => close(s.frame.o, e.center!));
          if (spot) { off = by; found = { item, spot, frame: spot.frame }; }
        }
      }
    });
    return found && { hold: found as Hold, along };
  };
  const mouth = rims.find((x) => !x.outer && !x.out), foot = rims.find((x) => !x.outer && x.out), bottom = rims.find((x) => x.outer && x.out);
  const found = best(mouth, 0.8, 1.02, (x) => !x.outer && x.out)
    // A plain pin goes in as far as its end, level with the face.
    ?? best(mouth, 0.8, 1.02, (x) => x.outer && !x.out, true)
    ?? best(foot, 0.98, 1.25, (x) => !x.outer && !x.out)
    ?? best(bottom, 0.8, 1.02, (x) => x.outer && !x.out);
  fits.set(key, found);
  return found;
}

// Where it goes

const aimsKept = new WeakMap<PartMesh, Map<string, Aim[]>>();
/** The connectors a face or edge has, with a hole's or shaft's ends as the flat faces there have them, looking out. */
function aimsOf(part: PartMesh, kind: string, id: number): Aim[] {
  let all = aimsKept.get(part);
  if (!all) aimsKept.set(part, (all = new Map()));
  const key = `${kind}${id}`, known = all.get(key);
  if (known) return known;
  const flatAt = (edges: PartMesh['edges']) => edges.flatMap((e) => (!e.center ? [] : adjacentFaces(part, e).flatMap((f) => {
    const face = f.surface === 'plane' ? part.faces.indexOf(f) : -1, spot = face >= 0 && faceSpots(part, face).find((s) => close(s.frame.o, e.center!));
    return spot ? [{ spot, face }] : [];
  })));
  let made: Aim[];
  if (kind === 'edge') {
    const e = part.edges[id], flat = e ? flatAt([e]) : [];
    made = [...flat, ...edgeSpots(part, id).map((spot) => ({ spot, face: null }))];
  } else if (part.faces[id]?.surface === 'plane') made = faceSpots(part, id).map((spot) => ({ spot, face: id }));
  else {
    const f = part.faces[id], ends = f ? flatAt(part.edges.filter((e) => e?.center && adjacentFaces(part, e).includes(f))) : [];
    made = [...ends, ...faceSpots(part, id).map((spot) => ({ spot, face: null }))];
  }
  made = made.filter((a, i) => made.findIndex((b) => close(a.spot.frame.o, b.spot.frame.o)) === i);
  all.set(key, made);
  return made;
}

const spotAt = (instance: string, s: Spot) => { const i = instanceById(instance); return i ? cam().project(apply(i.pose, s.frame.o)) : null; };

/** The pointer is still in a hole it went to, where there's nothing of the part to be over. */
function stillIn(instance: string | null, x: number, y: number) {
  if (!over || !aimed?.spot.circles || instance === over.instance) return false;
  const at = spotAt(over.instance, aimed.spot);
  return !!at && Math.hypot(at[0] - x, at[1] - y) < Math.max(KEPT, Math.min(40, aimed.spot.circles.at(-1)! / cam().worldPerPixel));
}

/** Where the pointer is with nothing under it: on the ground, or level with the middle of what's there if that's seen from the side. */
function inTheOpen(x: number, y: number): V3 {
  const c = cam(), m = mesh(), mid: V3 = m?.indices.length ? [0, 1, 2].map((k) => (m.min[k] + m.max[k]) / 2) as V3 : [0, 0, 0];
  const ground = Math.abs(c.back()[2]) > 0.12 ? c.onPlane(x, y, [0, 0, 0], [0, 0, 1]) : null;
  if (ground && Math.hypot(...sub(ground, mid)) < 6 * Math.max(c.sceneRadius, c.halfH)) return ground;
  return c.onPlane(x, y, mid, c.back()) ?? mid;
}

/** Follows the pointer. Shift keeps it to the face or edge it's on, as for a mate. */
export function placingHover(hit: Parameters<typeof ownerOfHit>[0], x: number, y: number, shift: boolean) {
  const p = placing();
  if (!p) return;
  last = { hit, x, y, shift };
  if (rested) {
    if (Math.hypot(x - rested[0], y - rested[1]) < 5) return;
    rested = null;
  }
  const owner = ownerOfHit(hit);
  if (over && !instanceById(over.instance)) over = aimed = null;
  if (!(shift && over) && !stillIn(owner?.instance.id ?? null, x, y)) {
    aimed = null;
    const f = owner && hit!.kind === 'face' ? owner.part.faces[owner.local] : null;
    const aims = owner ? aimsOf(owner.part, hit!.kind, owner.local) : [];
    over = owner ? { instance: owner.instance.id, aims, plane: f?.surface === 'plane' && aims.length ? { o: f.center, frame: aims[0].spot.frame } : null } : null;
  }
  const there = over && instanceById(over.instance), onto = there ? partOf(there) : undefined;
  let best: Aim | null = null, away = Infinity;
  if (there) for (const a of over!.aims) {
    const [sx, sy] = cam().project(apply(there.pose, a.spot.frame.o));
    // Seen along a hole its ends are in one place, and the one that looks at you is meant.
    const d = Math.hypot(sx - x, sy - y) + (a.face === null ? 1 : dot(quatRotate(there.pose.q, a.spot.frame.z), cam().back()) < 0 ? 40 : 0);
    if (d < away) { away = d; best = a; }
  }
  // On a flat face it goes anywhere, and onto a connector once it's near.
  let free: Frame | null = null;
  if (there && over!.plane && away > NEAR && !shift) {
    const n = quatRotate(there.pose.q, over!.plane.frame.z), at = Math.abs(dot(n, cam().back())) > 0.05 && cam().onPlane(x, y, apply(there.pose, over!.plane.o), n);
    if (at) free = { o: at, x: quatRotate(there.pose.q, over!.plane.frame.x), z: n };
  }
  aimed = free ? null : best;
  let hold = holds[p.held ?? 0], along = false, base = IDENTITY, frame: Frame, back = false, name = '';
  if (there && onto && aimed) {
    const fit = p.held === null ? fitting(p.what, onto, aimed) : null;
    if (fit) ({ hold, along } = fit);
    ({ frame } = aimed.spot);
    base = there.pose;
    back = aimed.face === null && dot(quatRotate(base.q, frame.z), cam().back()) < -1e-6;
    name = `${instanceName(there)}: ${wordFor(aimed.spot)}`;
  } else {
    frame = free ?? { o: inTheOpen(x, y), x: [1, 0, 0], z: [0, 0, 1] };
    name = free && there ? instanceName(there) : '';
  }
  // Two faces that meet look at each other.
  const flip = (!along !== back) !== p.flip, item = p.what.items[hold.item].pose;
  const at = snapFirst({ id: '', name: '', type: 'fastened', a: '', b: '', fa: hold.frame, fb: frame, flip, quarter: p.quarter }, base);
  const pose = !hold.spot || item === IDENTITY ? at : poseOnto(at, poseFrom(item, IDENTITY));
  now = { pose, hold, onto: there && aimed ? { instance: there.id, spot: aimed.spot, flip } : null };
  view.renderer?.moveCarried({ ...pose, lit: !!now.onto });
  setHoverText(name && now.onto && fastenToo() && hold.spot ? `${name}  Fastened` : name);
}

const WORDS: Record<string, string> = { centroid: 'middle of the face', vertex: 'corner', 'edge-mid': 'middle of the edge', mid: 'middle of the edge', end: 'end of the edge', 'axis-mid': 'middle of the axis', 'axis-start': 'end of the axis', 'axis-end': 'end of the axis' };
const wordFor = (s: Spot) => (s.circles || s.how === 'arc-center' || s.how === 'center' ? 'center' : WORDS[s.how] ?? 'connector');

const again = () => { if (last) { rested = null; placingHover(last.hit, last.x, last.y, last.shift); view.renderer?.invalidate(); } };

/** The pointer left the view, so there's nowhere to show it. */
export function placingLeft() {
  if (!placing()) return;
  over = aimed = now = last = null;
  view.renderer?.moveCarried(null);
}

/** A click: leaves one where it's shown and goes on with the next. */
export function placingClick(hit: Parameters<typeof ownerOfHit>[0], x: number, y: number, shift: boolean) {
  const p = placing();
  if (!p || (rested && Math.hypot(x - rested[0], y - rested[1]) < 5)) return;
  placingHover(hit, x, y, shift);
  if (!now || !changeable()) return;
  const { pose, hold, onto } = now, wanted = fastenToo() && onto;
  if (wanted && !hold.spot) toast(`${p.what.name} has no flat face to fasten, so it has no mate.`, 'info');
  if (!putDown(p.what, pose, wanted && hold.spot ? { key: p.what.items[hold.item].key, ca: pointedAt(hold.spot), b: onto.instance, cb: pointedAt(onto.spot), flip: onto.flip, quarter: p.quarter } : null)) return;
  over = aimed = now = null;
  rested = [x, y];
  view.renderer?.moveCarried(null);
  setHoverText('');
}

/** Leaves one where it is in its own Part Studio or assembly, without the mouse. */
export function placeAtOrigin() {
  const p = placing();
  if (!p) return;
  const { tab, body, assembly } = p.what;
  void (assembly ? insertAssembly(tab) : insertParts(tab, body)).then((why) => { if (why) toast(why, 'error'); });
}

const turned = (to: Partial<Placing>) => { const p = placing(); if (p) { setPlacing({ ...p, ...to }); again(); } };
export const flipPlacing = () => turned({ flip: !placing()?.flip });
export const turnPlacing = () => turned({ quarter: ((placing()?.quarter ?? 0) + 1) % 4 });
/** Holds it by the next of its connectors. The first time, that's the one after what it was held by. */
export const nextHold = () => turned({ held: ((placing()?.held ?? Math.max(0, holds.indexOf(now?.hold ?? holds[0]))) + 1) % Math.max(1, holds.length) });
export const canHoldElse = () => !!placing() && holds.length > 1;

/** What's drawn over it: the connectors there, the one it's on, and what it's held by. */
export function placingMarks() {
  const p = placing(), i = over && instanceById(over.instance);
  if (!p || !now) return null;
  const { pose, hold } = now, item = p.what.items[hold.item].pose, held = hold.spot ? poseOnto(pose, item) : pose;
  return {
    dots: i ? over!.aims.filter((a) => a !== aimed).map((a) => apply(i.pose, a.spot.frame.o)) : [],
    frame: { o: apply(held, hold.frame.o), z: scale(quatRotate(held.q, hold.frame.z), -1), x: quatRotate(held.q, hold.frame.x) } as Frame,
    lit: !!now.onto,
  };
}
/** What the tests look at. */
export const placingNow = () => now && { pose: now.pose, onto: now.onto && { instance: now.onto.instance, how: now.onto.spot.how }, holds: holds.length };
