import { batch, createSignal } from 'solid-js';
import { mesh } from '../store/doc';
import { setHoverText, toast } from '../store/ui';
import { ALLOY } from '../features/tints';
import { view } from '../viewport/instance';
import { add, dot, quatRotate, scale, sub, type V3 } from '../viewport/math';
import { alongWith, crowdedWords, join, joinAll, onItself } from './along';
import { bakeParts } from './bake';
import { stopPlaying } from './exploding';
import { adjacentFaces, edgeSpots, faceSpots, pointedAt, type Spot } from './connectors';
import type { PartMesh } from './parts';
import { mouthsUnder, type OpenMouth } from './pointer';
import { inEachOther } from './sides';
import { holeAt, pointName } from './words';
import { apply, IDENTITY, poseFrom, poseOnto, snapFirst, type Frame, type Pose } from './solver';
import type { ConnectorRef } from './model';
import { asm, changeable, insertAssembly, insertParts, copyById, instanceById, instanceName, ownerOfHit, partOf, putDown, readLoose, showExplode, shownExplode, standing, standingById, standingOf, type Fastening, type Loose } from './store';

/**
 * Putting parts down with the mouse, as in Onshape: what's picked in Insert follows the pointer, a click leaves one
 * there, and it goes on until Esc. Over a part that's there, one of its own connectors goes onto the one under the
 * pointer, exactly as a fastened mate would have them.
 */
type Hit = Parameters<typeof ownerOfHit>[0];
/** A place that what's put down knows for itself, on a part that's there. */
export interface OwnPlace {
  instance: string; connector: ConnectorRef;
  /** The way the face it's held by looks there, in that part's coordinates, and how far along it that's off the connector. */
  look: V3; offset: number;
  /** Which of its holds it is. */
  hold: number;
  /** Where the same one goes besides, in the assembly's coordinates. */
  more: V3[];
}
/** How something is put down that knows more of where it goes than its connectors tell. */
export interface OwnWay {
  /** The faces it's held by first, as items and their faces' keys. `along` is for one that ends level with the face there. */
  holds: { item: number; face: string; along: boolean }[];
  /** Where it goes from here, or null where it's put down as any other part is. */
  at: (hit: Hit, x: number, y: number, stay: boolean) => OwnPlace | null;
  /** What's said by the pointer. */
  words: (place: string) => string;
  /** The pointer isn't over anything any more. */
  left: () => void;
  /** While another size of it is being made: done once that's what is shown, and false if it couldn't be. */
  making: () => Promise<boolean> | null;
  /** Why it can't be put down. */
  wrong: () => string | null;
  put: (pose: Pose, fasten: Fastening | null) => boolean;
  origin: () => void;
}
interface Placing { what: Loose; flip: boolean; quarter: number; /** Which of its connectors it's held by, or null for the one that suits what's under the pointer. */ held: number | null }
export const [placing, setPlacing] = createSignal<Placing | null>(null);
/** Whether a fastened mate is added where it snaps, for own parts and standard ones alike. Not until it's asked for, and then until it's unticked, whatever document is open. */
const FASTEN_KEY = 'schmishape.fasten-where-it-snaps';
const savedFasten = () => { try { return localStorage.getItem(FASTEN_KEY) === 'on'; } catch { return false; } };
const [fastenToo, setFastenSignal] = createSignal(savedFasten());
export { fastenToo };
export function setFastenToo(on: boolean) {
  setFastenSignal(on);
  try { localStorage.setItem(FASTEN_KEY, on ? 'on' : 'off'); } catch { /* It only costs remembering this for next time. */ }
}
window.addEventListener('storage', (e) => { if (e.key === FASTEN_KEY || e.key === null) setFastenSignal(savedFasten()); });

/** A connector of what's being put down. Without a spot it's only the middle of its underside, which no mate can name. */
interface Hold {
  item: number; spot: Spot | null; frame: Frame;
  /** It ends level with the face there. */
  along?: boolean;
  /** Held by its underside, where a ball has no connector, but its middle is this far above. */
  above?: number;
  /** The diameter of the hole it's the mouth of, and whether nothing of the part stands out past the face there. */
  hole?: number; outside?: boolean;
}
/** Where it can go on a part that's there. `back` turns a connector's Z round, where it points away from you. */
interface Aim { spot: Spot; face: number | null }
interface Rim { r: number; /** It's the face's own outline, and not one in it. */ outer: boolean; /** The round face there goes out from the flat one, and not into the part. */ out: boolean; /** It's around a hole and not around a post or a round end. */ hollow: boolean }

const NEAR = 30, KEPT = 24;
const cam = () => view.renderer!.camera;
const close = (a: V3, b: V3) => Math.hypot(...sub(a, b)) < 1e-5;

let holds: Hold[] = [];
/** What goes with a place there: which connector it's held by, and turned how far for it to have room. */
interface Fit { hold: Hold; along: boolean; quarter?: number }
let fits = new Map<string, Fit | null>();
/** The assembly the rooms were looked at in, as they change with it. */
let roomIn: unknown = null, rooms = new Map<string, Fit | null>();
let over: { instance: string; aims: Aim[]; plane: { o: V3; frame: Frame } | null } | null = null;
let aimed: Aim | null = null;
let now: { pose: Pose; hold: Hold; onto: { instance: string; connector: ConnectorRef; flip: boolean; quarter: number; z: number } | null; more: V3[] } | null = null;
let last: { hit: Hit; x: number; y: number; shift: boolean } | null = null;
/** Where one was just put down. The next shows once the pointer leaves, so a double click doesn't leave two. */
let rested: [number, number] | null = null;
let asked = 0;
/** A click that came while another size was being made. It's put down there once it's been. */
let waiting = false;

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
  carry(what);
}

/** Has something that's been read follow the pointer. */
export function carry(what: Loose) {
  asked++;
  // It goes onto the parts where they are, and an exploded view shows them elsewhere.
  if (shownExplode()) { stopPlaying(); showExplode(null); }
  show(what);
  forget();
  setPlacing({ what, flip: false, quarter: 0, held: null });
}

/** The same with another size of it, right where the pointer is and turned as it was. */
export function carryInstead(what: Loose) {
  const p = placing();
  if (!p) return;
  show(what);
  setPlacing({ ...p, what, held: p.held !== null && p.held < holds.length ? p.held : null });
  if (!rested) again();
}

function show(what: Loose) {
  const { mesh: m } = bakeParts(what.items);
  view.renderer?.setCarried({ mesh: m, colors: colorsOf(what, m) });
  holds = holdsOf(what, m.min, m.max);
  fits = new Map();
  rooms = new Map();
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
  waiting = false;
}

// What it's held by

/** Whether nothing of a part stands out past a flat face, so it can lie against something there. A pocket's floor isn't one. */
function isOutside(part: PartMesh, face: number): boolean {
  const { normal: n, center } = part.faces[face], P = part.positions, at = dot(center, n) + 1e-4 * part.size;
  for (let i = 0; i < P.length; i += 3) if (P[i] * n[0] + P[i + 1] * n[1] + P[i + 2] * n[2] > at) return false;
  return true;
}

/** The largest flat face that looks down is what it stands on. After it come its holes, and then its other faces, the outer ones first. */
function holdsOf({ items, own }: Loose, min: V3, max: V3): Hold[] {
  const flat = items.flatMap(({ part, pose }, item) => part.faces.flatMap((f, face) => (f?.surface === 'plane' ? [{ item, face, area: f.area, down: -quatRotate(pose.q, f.normal)[2], z: apply(pose, f.center)[2], outside: isOutside(part, face) }] : [])));
  flat.sort((a, b) => Number(b.outside) - Number(a.outside) || b.area - a.area);
  // It stands on the largest, as a screw does on its head's underside, though its shank goes on from there.
  const down = flat.filter((f) => f.down > 0.99).sort((a, b) => b.area - a.area);
  // Several parts together stand on what's lowest.
  const under = items.length > 1 ? down.filter((f) => f.z < min[2] + 1e-3 * (max[2] - min[2])) : down;
  const first = under[0] ?? down[0] ?? flat[0];
  if (!first) return roundHolds(items, min, max);
  const hold = (item: number, spot: Spot): Hold => ({ item, spot, frame: spot.frame });
  const known = (own?.holds ?? []).flatMap(({ item, face, along }) => { const { part } = items[item], n = part.faces.findIndex((f) => f?.key === face); return n < 0 ? [] : [{ ...hold(item, faceSpots(part, n)[0]), along }]; });
  const spots = [first, ...flat.filter((f) => f !== first).slice(0, 8)].map(({ item, face }) => ({ item, all: faceSpots(items[item].part, face) }));
  // A standard part knows what it's held by itself.
  const holes = own ? [] : flat.flatMap(({ item, face, outside }) => faceSpots(items[item].part, face).flatMap((s) => { const h = s.circles ? holeAt(items[item].part, s) : null; return h ? [{ ...hold(item, s.center ?? s), hole: h.d, outside }] : []; })).slice(0, 12);
  const middles = spots.map(({ item, all }) => hold(item, all[0])), centers = spots.flatMap(({ item, all }) => all.slice(1).filter((s) => s.how === 'arc-center').map((s) => hold(item, s)));
  const out: Hold[] = [...known];
  for (const h of [middles[0], ...holes, ...middles.slice(1), ...centers]) if (!out.some((o) => o.item === h.item && o.spot!.ref === h.spot!.ref && close(o.frame.o, h.frame.o))) out.push(h);
  return out.slice(0, 24);
}

/** With no flat face it rests on the lowest point of a ball, or else on the bottom of all of it, and has its round faces' connectors besides. */
function roundHolds(items: Loose['items'], min: V3, max: V3): Hold[] {
  const bottom: V3 = [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, min[2]], out: Hold[] = [];
  let ball: Hold | null = null;
  items.forEach(({ part, pose }, item) => part.faces.forEach((f, face) => {
    if (!f || out.length > 23) return;
    for (const spot of faceSpots(part, face)) {
      if (out.some((h) => h.item === item && close(h.frame.o, spot.frame.o))) continue;
      out.push({ item, spot, frame: spot.frame });
      const o = apply(pose, spot.frame.o), up = o[2] - min[2];
      // Its middle has to be right above, and its Z upright, for a mate to have the distance.
      if (!ball && f.surface === 'sphere' && f.radius && Math.abs(up - f.radius) < 1e-3 * f.radius && Math.hypot(o[0] - bottom[0], o[1] - bottom[1]) < 1e-3 * f.radius && pose === IDENTITY && spot.frame.z[2] > 1 - 1e-9) {
        ball = { item, spot, frame: { o: sub(spot.frame.o, [0, 0, f.radius]), x: spot.frame.x, z: [0, 0, -1] }, above: f.radius };
      }
    }
  }));
  return [ball ?? { item: 0, spot: null, frame: { o: bottom, x: [1, 0, 0], z: [0, 0, -1] } }, ...out];
}

/** The circles about a connector on a flat face, and what each is the rim of. */
function rimsAt(part: PartMesh, face: number, o: V3): Rim[] {
  const f = part.faces[face], out: Rim[] = [];
  for (const e of part.edges) {
    if (!e?.center || !e.radius || !close(e.center, o) || out.some((x) => Math.abs(x.r - e.radius!) < 1e-6)) continue;
    const beside = adjacentFaces(part, e), wall = beside.find((x) => x !== f && x.surface !== 'plane');
    if (!beside.includes(f) || !wall) continue;
    const d = sub(wall.center, e.center), up = dot(d, f.normal);
    out.push({ r: e.radius, outer: false, out: up > 0, hollow: dot(wall.normal, sub(d, scale(f.normal, up))) < 0 });
  }
  const largest = Math.max(...out.map((x) => x.r));
  for (const x of out) x.outer = x.r === largest && f.area < Math.PI * x.r ** 2 * 1.0001;
  return out;
}

/** The connector that belongs in a hole or over a post: a screw's under its head, a pin's end, a ring's own hole. */
function fitting(what: Loose, part: PartMesh, aim: Aim): Fit | null {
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
  const mouth = rims.find((x) => x.hollow && !x.out), foot = rims.find((x) => !x.hollow && x.out), bottom = rims.find((x) => x.hollow && x.out);
  const found = best(mouth, 0.8, 1.02, (x) => !x.hollow && x.out)
    // A plain pin goes in as far as its end, level with the face.
    ?? best(mouth, 0.8, 1.02, (x) => x.outer && !x.hollow && !x.out, true)
    ?? best(foot, 0.98, 1.25, (x) => x.hollow && !x.out)
    ?? best(bottom, 0.8, 1.02, (x) => x.outer && !x.hollow && !x.out);
  fits.set(key, found);
  return found;
}

/** The holes it's held by where it's to go on one: those nearest in size, and none that's many times as wide or as narrow. */
function holesLike(d: number): Hold[] {
  const off = (h: Hold) => Math.round(Math.abs(Math.log(h.hole! / d)) / 0.03), all = holds.filter((h) => h.hole && off(h) < 31), least = Math.min(...all.map(off));
  return all.filter((h) => off(h) === least);
}

/**
 * Its hole on the hole there, face against face: the side of it and the quarter turn that have it clear of what's there,
 * and otherwise those with the least of it in something. `only` leaves the hole to the person, and looks for the turn alone.
 */
function onHole(what: Loose, there: { id: string; pose: Pose }, part: PartMesh, aim: Aim, only: Hold | null): Fit | null {
  const hole = aim.face === null || !aim.spot.circles || what.own ? null : holeAt(part, aim.spot);
  if (!hole || (only && !only.hole)) return null;
  if (roomIn !== asm()) { roomIn = asm(); rooms = new Map(); }
  const key = JSON.stringify([there.id, aim.spot.ref, aim.spot.frame.o, only ? holds.indexOf(only) : null]), had = rooms.get(key);
  if (had !== undefined) return had;
  const others = standing().map(({ instance, part: p }) => ({ part: p, pose: instance.pose, mid: apply(instance.pose, p.center) }));
  let best: { fit: Fit; cost: number[] } | null = null;
  (only ? [only] : holesLike(hole.d)).forEach((hold, n) => {
    for (let quarter = 0; quarter < 4; quarter++) {
      const pose = poseAt(what, hold, aim.spot.frame, there.pose, true, quarter, 0);
      let inside = 0;
      for (const item of what.items) {
        const at = poseOnto(pose, item.pose), mid = apply(at, item.part.center);
        for (const o of others) if (Math.hypot(...sub(o.mid, mid)) < (o.part.size + item.part.size) / 2) inside += inEachOther(item.part, at, o.part, o.pose);
      }
      const cost = [Math.round(inside * 400) / 400, hold.outside ? 0 : 1, quarter ? 1 : 0, n, quarter], k = best ? cost.findIndex((c, i) => c !== best!.cost[i]) : 0;
      if (!best || (k >= 0 && cost[k] < best.cost[k])) best = { fit: { hold, along: false, quarter }, cost };
      if (!cost[0] && !cost[1] && !quarter) return;
    }
  });
  const found = (best as { fit: Fit } | null)?.fit ?? null;
  rooms.set(key, found);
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

const spotAt = (instance: string, s: Spot) => { const i = standingById(instance); return i ? cam().project(apply(i.pose, s.frame.o)) : null; };

/** The rim of a hole that's open to you, as a flat face around it has it. */
function rimOf({ part, mouth: { chain, way } }: OpenMouth): Aim | null {
  const o = add(chain.origin, scale(chain.axis, way > 0 ? chain.to : chain.from)), end = way > 0 ? chain.segments[chain.segments.length - 1] : chain.segments[0];
  return aimsOf(part, 'face', part.faces.findIndex((f) => f?.key === end.face)).find((a) => a.face !== null && Math.hypot(...sub(a.spot.frame.o, o)) < 1e-3) ?? null;
}
/**
 * The hole the pointer is in the open middle of, where there's nothing of the hole to hit. With something else behind it,
 * it's only meant by what goes in there. With nothing, anything goes about its middle.
 */
function openHole(what: Loose, hit: Hit, x: number, y: number): { instance: string; aims: Aim[]; aim: Aim } | null {
  const behind = !!standingOf(hit), goesIn = (m: OpenMouth) => { const aim = rimOf(m); return !!aim && !!fitting(what, m.part, aim); };
  const holes = holds.some((h) => h.hole);
  const m = mouthsUnder(hit, x, y, (m) => goesIn(m) || ((holes || !behind) && !!rimOf(m) && m.off < KEPT * cam().worldPerPixel), true)[0], aim = m && rimOf(m);
  return aim ? { instance: m.instance.id, aims: aimsOf(m.part, 'face', aim.face!), aim } : null;
}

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
export function placingHover(hit: Hit, x: number, y: number, shift: boolean) {
  const p = placing();
  if (!p) return;
  last = { hit, x, y, shift };
  if (waiting) return;
  if (rested) {
    if (Math.hypot(x - rested[0], y - rested[1]) < 5) return;
    rested = null;
  }
  // A subassembly can't be copied along with a part, so it goes on what's really there, and a standard part sees to copies itself.
  const { own, assembly } = p.what, any = !own && !assembly, owner = any ? standingOf(hit) : ownerOfHit(hit), known = own?.at(hit, x, y, shift), its = known && standingById(known.instance);
  if (known && its) {
    over = aimed = null;
    const { connector: { frame }, look } = known, hold = holds[p.held ?? known.hold], flip = dot(frame.z, look) < 0 !== p.flip, z = hold === holds[known.hold] ? known.offset * (p.flip ? -1 : 1) : 0;
    settleAt(hold, frame, its.pose, flip, z, { instance: its.id, connector: known.connector }, known.more);
    return say(`${instanceName(its)}${copyById(its.id) ? ', a copy' : ''}`);
  }
  if (over && !standingById(over.instance)) over = aimed = null;
  const open = any && !(shift && over) ? openHole(p.what, hit, x, y) : null;
  if (open) {
    aimed = null;
    over = { instance: open.instance, aims: open.aims, plane: null };
  } else if (!(shift && over) && !stillIn(owner?.instance.id ?? null, x, y)) {
    aimed = null;
    const f = owner && hit!.kind === 'face' ? owner.part.faces[owner.local] : null;
    const aims = owner ? aimsOf(owner.part, hit!.kind, owner.local) : [];
    over = owner ? { instance: owner.instance.id, aims, plane: f?.surface === 'plane' && aims.length ? { o: f.center, frame: aims[0].spot.frame } : null } : null;
  }
  const there = over && standingById(over.instance), onto = there ? partOf(there) : undefined;
  let best: Aim | null = open?.aim ?? null, away = open ? 0 : Infinity;
  if (there && !open) for (const a of over!.aims) {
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
  let hold = holds[p.held ?? 0], along = !!hold.along, quarter = 0, base = IDENTITY, frame: Frame, back = false, name = '';
  if (there && onto && aimed) {
    const fit = p.what.own ? null : (p.held === null ? fitting(p.what, onto, aimed) : null) ?? onHole(p.what, there, onto, aimed, p.held === null ? null : hold);
    if (fit) ({ hold, along, quarter = 0 } = fit);
    ({ frame } = aimed.spot);
    base = there.pose;
    back = aimed.face === null && dot(quatRotate(base.q, frame.z), cam().back()) < -1e-6;
    name = `${instanceName(there)}: ${pointName(onto, aimed.spot)}`;
  } else {
    frame = free ?? { o: inTheOpen(x, y), x: [1, 0, 0], z: [0, 0, 1] };
    name = free && there ? instanceName(there) : '';
  }
  // Two faces that meet look at each other.
  const copy = there && aimed && copyById(there.id), on = copy && fastenToo() ? alongWith(copy.id, false) : null;
  settleAt(hold, frame, base, (!along !== back) !== p.flip, 0, there && aimed ? { instance: there.id, connector: pointedAt(aimed.spot) } : null, on?.poses.map((q) => apply(q, frame.o)), quarter);
  say(copy ? `${name}, a copy${on ? `, and on ${on.poses.length} more like it` : ''}` : name);
}

/** Where all of it is with one of its connectors on a frame of a part that's at `base`. */
function poseAt(what: Loose, hold: Hold, frame: Frame, base: Pose, flip: boolean, quarter: number, z: number): Pose {
  const item = what.items[hold.item].pose, at = snapFirst({ id: '', name: '', type: 'fastened', a: '', b: '', fa: hold.frame, fb: frame, flip, quarter, offset: { z } }, base);
  return !hold.spot || item === IDENTITY ? at : poseOnto(at, poseFrom(item, IDENTITY));
}

function settleAt(hold: Hold, frame: Frame, base: Pose, flip: boolean, z: number, onto: { instance: string; connector: ConnectorRef } | null, more: V3[] = [], turn = 0) {
  const p = placing()!, quarter = (p.quarter + turn) % 4, pose = poseAt(p.what, hold, frame, base, flip, quarter, z);
  now = { pose, hold, onto: onto && { ...onto, flip, quarter, z }, more };
  view.renderer?.moveCarried({ ...pose, lit: !!now.onto });
}
function say(place: string) {
  const p = placing()!, words = p.what.own?.words(place) ?? place;
  setHoverText([words, p.held !== null ? `Held by ${holdWords(now!.hold)} (${holds.indexOf(now!.hold) + 1} of ${holds.length})` : now!.hold.hole && now!.onto ? `Held by ${holdWords(now!.hold)}` : '', words && now!.onto && fastenToo() && now!.hold.spot ? 'Fastened' : ''].filter(Boolean).join('  '));
}
/** Which of its connectors it's held by, once Tab steps through them: what the connector is, and the side it's on as it stands in its own coordinates. */
function holdWords({ spot, frame, item, hole }: Hold) {
  if (!spot) return 'the middle of its underside';
  const { part, pose } = placing()!.what.items[item], z = quatRotate(pose.q, frame.z), k = [0, 1, 2].reduce((a, b) => (Math.abs(z[b]) > Math.abs(z[a]) ? b : a), 0);
  const side = Math.abs(z[k]) > 0.99 ? [['right', 'left'], ['back', 'front'], ['top', 'bottom']][k][z[k] > 0 ? 0 : 1] : null;
  const name = pointName(part, spot);
  return `the ${hole ? name.replace('center of the ', '') : name}${side ? `, ${side} side` : ''}`;
}

const again = () => { if (last) { rested = null; placingHover(last.hit, last.x, last.y, last.shift); view.renderer?.invalidate(); } };

/** The pointer left the view, so there's nowhere to show it. */
export function placingLeft() {
  if (!placing()) return;
  over = aimed = now = last = null;
  if (waiting) return;
  placing()!.what.own?.left();
  view.renderer?.moveCarried(null);
}

/** Puts one down. On a copy it's fastened to the part itself, as a copy has no mates, and is copied along from there. */
function put(what: Loose, pose: Pose, mate: Fastening | null): boolean {
  if (!mate || !copyById(mate.b)) return putDown(what, pose, mate);
  const along = alongWith(mate.b, false);
  // A subassembly's own copies aren't to be added to here.
  if (!along) return putDown(what, pose, null);
  const its = onItself(along, pose), near = (a: Pose) => Math.hypot(...sub(a.p, its.p)) < 1e-3 && Math.abs(a.q.reduce((s, v, k) => s + v * its.q[k], 0)) > 1 - 1e-9;
  const there = what.items.map(({ key }) => asm().instances.find((i) => i.tab === what.tab && i.body === key && near(i.pose)));
  if (there.every((i) => !!i)) return joinAll(there.map((i) => i!.id), along.from);
  if (what.items.some(({ part }) => asm().instances.some((i) => { const other = i.id !== along.of && !i.hidden && partOf(i); return !!other && inEachOther(part, its, other, i.pose) > 0.01; }))) {
    toast(crowdedWords(instanceName(instanceById(along.of)!)), 'info');
    return putDown(what, pose, null);
  }
  return putDown(what, its, { ...mate, b: along.of }, (data, ids) => join(data, ids, along.from));
}

/** A click: leaves one where it's shown and goes on with the next. */
export function placingClick(hit: Hit, x: number, y: number, shift: boolean) {
  const before = placing();
  if (!before || waiting || (rested && Math.hypot(x - rested[0], y - rested[1]) < 5)) return;
  placingHover(hit, x, y, shift);
  const making = before.what.own?.making();
  if (making) {
    waiting = true;
    // What was meant is the size that fits there, which is only a moment away.
    return void making.then((ok) => {
      if (!waiting) return;
      const to = last;
      waiting = false;
      if (ok) placingClick(hit, x, y, shift);
      if (to) placingHover(to.hit, to.x, to.y, to.shift); else placingLeft();
    });
  }
  const p = placing(), wrong = p?.what.own?.wrong();
  if (wrong) return void toast(wrong, 'info');
  if (!p || !now || !changeable()) return;
  const { pose, hold, onto } = now, wanted = fastenToo() && onto;
  if (wanted && !hold.spot) toast(`${p.what.name} has no flat face to fasten, so it has no mate.`, 'info');
  // A ball's middle looks up where its underside looks down, so its mate is turned the other way and has the distance.
  const mate = wanted && hold.spot ? { key: p.what.items[hold.item].key, ca: pointedAt(hold.spot), b: onto.instance, cb: onto.connector, ...(hold.above ? { flip: !onto.flip, quarter: (4 - onto.quarter) % 4, z: hold.above } : { flip: onto.flip, quarter: onto.quarter, z: onto.z }) } : null;
  if (!(p.what.own ? p.what.own.put(pose, mate) : put(p.what, pose, mate))) return;
  over = aimed = now = null;
  p.what.own?.left();
  rested = [x, y];
  view.renderer?.moveCarried(null);
  setHoverText('');
}

/** Leaves one where it is in its own Part Studio or assembly, without the mouse. */
export function placeAtOrigin() {
  const p = placing();
  if (!p) return;
  if (p.what.own) return p.what.own.origin();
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
  const p = placing(), i = over && standingById(over.instance);
  if (!p || !now) return null;
  const { pose, hold } = now, item = p.what.items[hold.item].pose, held = hold.spot ? poseOnto(pose, item) : pose;
  return {
    dots: [...now.more, ...(i ? over!.aims.filter((a) => a !== aimed).map((a) => apply(i.pose, a.spot.frame.o)) : [])],
    frame: { o: apply(held, hold.frame.o), z: scale(quatRotate(held.q, hold.frame.z), -1), x: quatRotate(held.q, hold.frame.x) } as Frame,
    lit: !!now.onto,
  };
}
/** What the tests look at. */
export const placingNow = () => now && { pose: now.pose, onto: now.onto && { instance: now.onto.instance, how: now.onto.connector.how }, holds: holds.length, hole: now.hold.hole ?? null };
