import { batch, createSignal } from 'solid-js';
import { carry, carryInstead, fastenToo, placing, type OwnPlace, type OwnWay } from '../assembly/placing';
import { apply, IDENTITY } from '../assembly/solver';
import {
  asm, cancelMate, changeable, changeAdding, extraDraft, insertingStandard, instanceById, instanceName, instanceProblem, mateDraft, numberFor, openAssembly, copyById, openExtra, selectInstances, standing, standingOf, type ownerOfHit, setInsertingStandard, setInsertOpen,
  type Loose, typingIn, updateExtra,
} from '../assembly/store';
import { connectorAt, faceSpots } from '../assembly/connectors';
import { ALIKE, mouthsUnder, type OpenMouth } from '../assembly/pointer';
import { replicatePlaces } from '../assembly/extras';
import { toast } from '../store/ui';
import { add, dot, quatRotate, scale, sub, type Quat, type V3 } from '../viewport/math';
import { view } from '../viewport/instance';
import { SEAT } from './document';
import { keepStandard, loadStandard, standardOf } from './parts';
import { bearingFor, chainsOf, purposeOf, seatFor, suggest, type Chain, type Seat, type Segment } from './site';
import { fitWords, sizeAcross, sizedBy, sizeFor, type SizeKey } from './sized';
import { alongWith, holesOf, lengthAt, mouthAt, partsOf, placeFrom, placeStandard, putStandard, wholeOf, type Along, type Place, type StandardItem } from './store';
import { lengthsOf, sameSpec, shortName, sizesOf, TABLES, THREADS, type StandardKind, type StandardSpec } from './tables';

/**
 * The standard-parts dialog. Inserting one, the part follows the pointer as any other does (src/assembly/placing.ts), and
 * this says where it goes in a hole, on a shaft or on a thread, and which size fits there. What's picked by hand is never
 * changed by a hole: it's only said what would fit.
 */

/** Said under the length: what it was picked for, if the app picked it. */
export const [lengthWords, setLengthWords] = createSignal<string | null>(null);
/** Whether its size goes by the hole it's over. Picking a size ends that. */
export const [sizeFromHole, setSizeFromHole] = createSignal(true);
/** The hole or shaft it's over: what it is, another size that would fit it, and what else there's to say. */
export const [over, setOver] = createSignal<{ words: string; takes: string | null; note: string | null; like: number } | null>(null);

let last: StandardSpec = { kind: 'iso4762', size: 'M5', length: 16 };
/** What's been asked for, apart from what a hole makes of it. The kernel may still be making it. */
let wanted: StandardSpec = last, lastThread = 'M5', lastLength = 16, kindPicked = false, lengthPicked = false;
let place: Place | null = null;
let turn = 0, making: Promise<boolean> | null = null;

const itemOf = () => { const d = extraDraft(); return d?.kind === 'standard' ? d.item : insertingStandard(); };
const cam = () => view.renderer!.camera;
const EPS = 1e-4;

// The dialog

/** Opens it with the part that was put in last, which follows the pointer from then on. */
export function openStandard() {
  if (!changeable()) return;
  if (mateDraft()) cancelMate();
  turn++;
  making = null;
  place = null;
  wanted = last;
  if (last.kind !== 'bearing') lastThread = last.size;
  kindPicked = lengthPicked = false;
  batch(() => {
    setLengthWords(null);
    setSizeFromHole(true);
    setOver(null);
    selectInstances([]);
    setInsertingStandard({ id: '', name: 'Insert standard part', spec: last, tab: '', every: false, place: null, of: null });
    setInsertOpen(true);
  });
  choose();
}
/** The dialog has closed. */
export function closeStandard() {
  turn++;
  making = place = null;
  setInsertingStandard(null);
}

export async function openResize(id: string) {
  const i = instanceById(id), spec = i && standardOf(i.tab);
  if (!spec) return;
  wanted = spec;
  if (spec.kind !== 'bearing') lastThread = spec.size;
  setLengthWords(null);
  const into = openAssembly();
  turn++;
  try {
    const { tab } = await loadStandard(spec);
    // With another tab opened meanwhile, it's no longer wanted.
    if (into !== openAssembly()) return;
    selectInstances([]);
    openExtra({ kind: 'standard', editing: true, before: JSON.stringify(asm()), picking: false, item: { id, name: 'Change size', spec, tab, place: null, every: false, of: wholeOf(id), ...(i.typed ? { by: { ...i.typed }, wants: { ...i.wants }, trouble: instanceProblem(i) } : {}) } });
  } catch (e) {
    toast(`It couldn’t be made. ${(e as Error).message}`, 'error');
  }
}

type Sizes = Partial<Record<SizeKey, number>>;
/** One there is, nearest to what's asked for, with the length it has in a hole unless that was picked. */
function whole({ kind, size, length }: StandardSpec, by: Record<string, string> | undefined, wants: Sizes, at: Place | null) {
  if (!sizesOf(kind).includes(size)) size = kind === 'bearing' ? '608' : sizesOf(kind).includes(lastThread) ? lastThread : 'M5';
  if (by) {
    const across = sizeAcross({ kind, size }, wants);
    // Its length is seen to next.
    if ('size' in across) ({ size } = across);
  }
  const lengths = lengthsOf(kind, size);
  let words: string | null = null;
  if (!lengths.length) length = undefined;
  else {
    // After a nut, which has none, it's the one before.
    const like = length ?? lastLength;
    length = lengths.reduce((a, b) => (Math.abs(b - like) < Math.abs(a - like) ? b : a));
    // Suggested for as long as nobody has picked one.
    const found = at && !lengthPicked && !by?.length ? lengthAt(at, { kind, size, length }) : null;
    if (found) ({ length, words } = found);
    lastLength = length;
  }
  const pick: StandardSpec = { kind, size, ...(length === undefined ? {} : { length }) }, fit = by && Object.keys(by).length ? sizeFor(pick, wants) : { spec: pick };
  return { spec: 'spec' in fit ? fit.spec : pick, trouble: 'spec' in fit ? null : `${fitWords(fit)}.`, words };
}

/** Another kind, size or length in the dialog, picked by hand. It shows once the kernel has made it. */
export async function updateStandard(to: { kind?: StandardKind; size?: string; length?: number; every?: boolean; of?: string[]; by?: Record<string, string> | null; wants?: Sizes }) {
  const item = itemOf();
  if (!item) return;
  const kind = to.kind ?? wanted.kind;
  // What it goes by stays as far as the kind has it, and is what counts.
  const takes = <T,>(x: Record<string, T> | undefined) => Object.fromEntries(Object.entries(x ?? {}).filter(([k]) => sizedBy(kind).includes(k as SizeKey)));
  const given = to.by === undefined ? item.by : to.by ?? undefined, by = given && takes(given), wants = takes(to.wants ?? item.wants) as Sizes;
  if (to.kind) kindPicked = true;
  if (to.length !== undefined) lengthPicked = true;
  if (to.size) setSizeFromHole(false);
  // Another kind that hasn't the size picked has none that was.
  else if (!sizesOf(kind).includes(wanted.size)) setSizeFromHole(true);
  const { spec, trouble } = whole({ ...wanted, ...(to.kind ? { kind } : {}), ...(to.size ? { size: to.size } : {}), ...(to.length === undefined ? {} : { length: to.length }) }, by, wants, null);
  if (spec.kind !== 'bearing') lastThread = spec.size;
  wanted = spec;
  if (!item.of) {
    setInsertingStandard({ ...item, by, wants: by && wants, trouble, every: to.every ?? item.every });
    return void choose();
  }
  const mine = ++turn, into = openAssembly();
  try {
    const { tab } = await loadStandard(spec);
    const still = itemOf();
    if (mine === turn && into === openAssembly() && still?.of) updateExtra({ spec, tab, by, wants: by && wants, trouble, of: to.of ?? still.of }, false);
  } catch (e) {
    if (mine === turn) toast(`It couldn’t be made. ${(e as Error).message}`, 'error');
  }
}
/** Has its size go by the hole it's over again, or not. */
export function goByHole(on: boolean) {
  setSizeFromHole(on);
  choose();
}
/** Takes what was typed for one of the numbers its size goes by: a number, an expression or nothing. False if it can't be. */
export function typeInStandard(key: SizeKey, text: string): Promise<boolean> {
  return typingIn(async () => {
    const e = text.trim(), id = itemOf()?.id, v = e === '' ? null : Number.isFinite(Number(e)) ? Number(e) : await numberFor(e), item = itemOf();
    if (!item || item.id !== id) return false;
    if (v !== null && typeof v !== 'number') {
      toast(`“${e}” can’t be worked out. ${v.why}`, 'error');
      return false;
    }
    const by = { ...item.by }, wants = { ...item.wants };
    delete by[key];
    delete wants[key];
    if (v !== null) { by[key] = e; wants[key] = v; }
    await updateStandard({ by, wants });
    return true;
  });
}

// Following the pointer

const isRing = (kind: StandardKind) => kind === 'iso4032' || kind === 'iso7089';

/** The kind and size that go where the pointer is. The kind stays once it's been picked. */
function fitting(at: NonNullable<ReturnType<typeof mouthAt>>): Pick<StandardSpec, 'kind' | 'size'> | null {
  const { kind } = wanted, { chain } = at.mouth, there = standardOf(at.instance.tab), thread = there && there.kind !== 'bearing' ? there.size : null;
  let fit: { kind: StandardKind; size: string } | null = null;
  if (!chain.hollow) {
    const size = kind === 'bearing' ? bearingFor(at.mouth) : isRing(kind) ? thread ?? Object.keys(THREADS).find((s) => chain.segments.some((x) => x.surface === 'cylinder' && Math.abs(2 * x.r[0] - THREADS[s].d) < 0.02)) : null;
    fit = size ? { kind, size } : null;
  } else if (thread) fit = { kind: kind === 'bearing' && !kindPicked ? 'iso4762' : kind, size: thread };
  else if (kindPicked) {
    const size = kind === 'bearing' ? bearingFor(at.mouth) : purposeOf(at.mouth, holesOf(at.instance)).size;
    fit = size ? { kind, size } : null;
  } else fit = suggest(at.mouth, holesOf(at.instance), kind);
  return fit && sizesOf(fit.kind).includes(fit.size) ? fit : null;
}

/** Has what's wanted, with the size for where the pointer is, follow the pointer. What was shown stays until the kernel has made it. */
function choose() {
  const item = insertingStandard();
  if (!item) return;
  const mine = ++turn, into = openAssembly(), at = place && mouthAt(place);
  const tied = Object.keys(item.by ?? {}).some((k) => k !== 'length'), fit = at && !tied ? fitting(at) : null;
  const { spec, words, trouble } = whole(fit && sizeFromHole() ? { ...wanted, ...fit } : wanted, item.by, item.wants ?? {}, place);
  if (at && place) {
    const seat = at.mouth.chain.hollow || spec.kind === 'bearing' ? seatFor(at.part, at.mouth, spec) : null, known = seat && typeof seat !== 'string' ? seat : null;
    setOver({
      words: `${purposeOf(at.mouth, holesOf(at.instance)).words} in ${instanceName(at.instance)}`, takes: fit && fit.size !== spec.size ? fit.size : null, note: known?.note ?? null,
      like: known ? (copyById(at.instance.id) ? 0 : replicatePlaces(at.part, known.connector, true).length) || (alongWith(at.instance.id, true)?.poses.length ?? 0) : 0,
    });
  } else setOver(null);
  setLengthWords(words);
  // What it was picked for stays picked past the hole, as on the way to the dialog for another kind.
  if (words && spec.length !== undefined) wanted = { ...wanted, length: spec.length };
  const shown = placing()?.what.own ? item : null;
  if (shown?.tab && sameSpec(shown.spec, spec)) {
    making = null;
    if (item.trouble !== trouble) setInsertingStandard({ ...item, trouble });
    return;
  }
  const run = loadStandard(spec).then(({ tab }) => {
    const still = insertingStandard();
    if (mine !== turn || into !== openAssembly() || !still) return false;
    making = null;
    const what = loose(spec, tab);
    batch(() => {
      setInsertingStandard({ ...still, spec, tab, trouble });
      if (placing()?.what.own) carryInstead(what); else carry(what);
    });
    return true;
  }).catch((e) => {
    if (mine === turn) { making = null; toast(`It couldn’t be made. ${(e as Error).message}`, 'error'); }
    return false;
  });
  making = run;
}

const loose = (spec: StandardSpec, tab: string): Loose => ({ tab, body: null, assembly: false, name: shortName(spec), items: partsOf(tab, spec.kind).map((part) => ({ key: part.body, part, pose: IDENTITY })), own: own(spec) });

/** A place by what counts of it, as every round face of a hole is the same one. */
const nameOf = (p: Place | null) => {
  const at = p && mouthAt(p);
  return at ? `${p!.instance} ${at.mouth.chain.hollow ? at.mouth.chain.segments[0].face : p!.face} ${at.mouth.way}` : '';
};

/** Where the pointer's line meets a hole's mouth, as how far that's from its middle, with the mouth's radius. */
function inMouth(p: Place, x: number, y: number): { off: number; r: number } | null {
  const at = mouthAt(p);
  if (!at?.mouth.chain.hollow) return null;
  const { chain, way } = at.mouth, s = way > 0 ? chain.segments[chain.segments.length - 1] : chain.segments[0], { pose } = at.instance;
  const o = apply(pose, add(chain.origin, scale(chain.axis, way > 0 ? chain.to : chain.from))), z = quatRotate(pose.q, scale(chain.axis, way));
  const on = dot(z, cam().back()) > 0.05 ? cam().onPlane(x, y, o, z) : null;
  return on && { off: Math.hypot(...sub(on, o)), r: s.r[way > 0 ? 1 : 0] };
}

/** The hole of a washer or nut for a place on its outside: that's what anything goes in there. */
function throughRing(p: Place): Place {
  const at = wanted.kind === 'bearing' ? null : mouthAt(p), kind = at && standardOf(at.instance.tab)?.kind;
  if (!at || at.mouth.chain.hollow || !kind || !isRing(kind)) return p;
  const c = chainsOf(at.part).find((x) => x.hollow), out = scale(at.mouth.chain.axis, at.mouth.way);
  return c ? { instance: p.instance, face: c.segments[0].face, out } : p;
}

/** The hole or shaft it would go in from here. In a hole there may be nothing to hit, or what's seen through it. */
function placeAt(hit: Parameters<typeof ownerOfHit>[0], x: number, y: number): Place | null {
  const owner = standingOf(hit), wpp = cam().worldPerPixel;
  const found = hit && placeFrom(hit, cam().back(), (i, rims) => {
    // On the face itself, as seen from the side a hole's surroundings are narrower than they look.
    const n = quatRotate(i.pose.q, rims[0].normal), at = Math.abs(dot(n, cam().back())) > 0.05 ? cam().onPlane(x, y, apply(i.pose, rims[0].center), n) : null;
    if (!at) return -1;
    const off = rims.map((r) => Math.hypot(...sub(at, apply(i.pose, r.center))) - r.radius), k = off.indexOf(Math.min(...off));
    return off[k] < 20 * wpp ? k : -1;
  });
  const under = found && throughRing(found), mine = under && mouthAt(under)?.mouth;
  // A nut on the screw that comes out of a hole goes on that, with whatever else is on it.
  if (under && isRing(wanted.kind) && mine?.chain.hollow === false) return under;
  // Looked straight into, a hole has only what's behind it under the pointer. A wide opening with something else behind isn't a hole for it.
  const suits = ({ instance, mouth }: OpenMouth) => !owner || (wanted.kind === 'bearing' ? !!bearingFor(mouth) : !!standardOf(instance.tab) || !!purposeOf(mouth, holesOf(instance)).size);
  const front = mouthsUnder(hit, x, y, suits)[0], wide = mine?.chain.hollow ? Math.max(...mine.chain.segments.flatMap((s) => s.r)) : Infinity;
  if (front && !(under && wanted.kind === 'bearing' && !mine?.chain.hollow) && front.r < ALIKE * wide) return { instance: front.instance.id, face: front.mouth.chain.segments[0].face, out: scale(front.mouth.chain.axis, front.mouth.way) };
  if (place && owner?.instance.id !== place.instance) {
    const m = inMouth(place, x, y);
    if (m && m.off < Math.max(m.r, 12 * wpp)) return place;
  }
  return under;
}

/** The same place, on the washers and whatever else with a hole for it that lies on it there. */
function onTop(place: Place, spec: StandardSpec): Place {
  if (spec.kind === 'bearing' || spec.kind === 'iso10642') return place;
  const lying = standing().filter(({ instance }) => standardOf(instance.tab)?.kind !== 'iso4032');
  for (let n = 0; n < 20; n++) {
    const at = mouthAt(place), seat = at?.mouth.chain.hollow ? seatFor(at.part, at.mouth, spec) : null;
    if (!at || !seat || typeof seat === 'string') return place;
    const o = apply(at.instance.pose, seat.from), out = scale(quatRotate(at.instance.pose.q, seat.into), -1), bore = Math.min(...at.mouth.chain.segments.filter((s) => s.surface === 'cylinder').map((s) => s.r[0]));
    const next = lying.flatMap(({ instance, part }) => (instance.id === at.instance.id ? [] : chainsOf(part).flatMap((c): Place[] => {
      const { pose } = instance, z = quatRotate(pose.q, c.axis), to = sub(apply(pose, c.origin), o), along = dot(to, out), side = dot(z, out);
      if (!c.hollow || Math.abs(side) < 1 - 1e-6 || Math.hypot(...sub(to, scale(out, along))) > 0.05 || Math.min(...c.segments.map((s) => Math.max(...s.r))) > ALIKE * bore) return [];
      const [a, b] = side > 0 ? [along + c.from, along + c.to] : [along - c.to, along - c.from];
      return a < 0.05 && b > 0.05 ? [{ instance: instance.id, face: c.segments[side > 0 ? c.segments.length - 1 : 0].face, out: scale(c.axis, Math.sign(side)) }] : [];
    })))[0];
    if (!next) return place;
    place = next;
  }
  return place;
}

/** On a screw or a pin: against what's on it already or its head, whichever is nearest to the pointer, or with nothing on it level with its end. */
function onPost(at: NonNullable<ReturnType<typeof mouthAt>>, face: string, spec: StandardSpec, x: number, y: number): Seat | null {
  const d = THREADS[spec.size].d, nut = spec.kind === 'iso4032', thick = nut ? TABLES.iso4032[spec.size].m : TABLES.iso7089[spec.size].h, hole = nut ? d : TABLES.iso7089[spec.size].d1;
  const { chain } = at.mouth, list = chain.segments, n = list.findIndex((s) => s.surface === 'cylinder' && 2 * s.r[0] < hole + 0.02 && 2 * s.r[0] > d - 0.1), post = list[n];
  const wider = (s: Segment) => Math.max(...s.r) > post.r[0] + EPS, touched = list.find((s) => s.face === face);
  if (!post || !touched || wider(touched)) return null;
  const below = list.slice(0, n).some(wider), above = list.slice(n + 1).some(wider);
  if (below && above) return null;
  const way = below === above ? at.mouth.way : below ? 1 : -1, foot = way > 0 ? post.from : post.to, long = Math.abs((way > 0 ? chain.to : chain.from) - foot);
  const { pose } = at.instance, axis = quatRotate(pose.q, scale(chain.axis, way)), o = apply(pose, add(chain.origin, scale(chain.axis, foot)));
  // Everything about the same line, from the foot: what it goes through, and what's on it.
  const through = standing().flatMap(({ instance: i, part }) => {
    return i.id === at.instance.id ? [] : chainsOf(part).flatMap((c: Chain) => {
      const z = quatRotate(i.pose.q, c.axis), to = sub(apply(i.pose, c.origin), o), along = dot(to, axis), side = dot(z, axis);
      if (!c.hollow || Math.abs(side) < 1 - 1e-6 || Math.hypot(...sub(to, scale(axis, along))) > 0.05) return [];
      return [side > 0 ? [along + c.from, along + c.to] : [along - c.to, along - c.from]];
    });
  });
  // Level with its end is for one with nothing on it. Otherwise a nut held to the tip runs up to what the screw holds.
  const free = [...(below || above ? [0] : []), ...through.map((t) => t[1]), ...(through.some(([a, b]) => b > EPS && a < long - EPS) ? [] : [long - thick])].filter((u) => u > -EPS && u < long - EPS && !through.some(([a, b]) => a < u + thick - EPS && b > u + EPS));
  if (!free.length) return null;
  const away = (u: number) => { const p = cam().project(add(o, scale(axis, u + thick / 2))); return Math.hypot(p[0] - x, p[1] - y); };
  const u = Math.max(0, free.reduce((a, b) => (away(b) < away(a) ? b : a)));
  const look = scale(chain.axis, -way), from = add(chain.origin, scale(chain.axis, foot + way * u));
  const spots = faceSpots(at.part, at.part.faces.findIndex((f) => f?.key === post.face)).filter((s) => s.how !== 'axis-mid');
  if (!spots.length) return null;
  const far = (s: (typeof spots)[number]) => Math.hypot(...sub(s.frame.o, from)), spot = spots.reduce((a, b) => (far(b) < far(a) ? b : a));
  return { connector: connectorAt(spot), look, offset: Math.round(dot(sub(from, spot.frame.o), look) * 1e9) / 1e9 + 0, from, into: look };
}

/** How one of this size is put down. */
function own(spec: StandardSpec): OwnWay {
  const { kind } = spec, bearing = kind === 'bearing';
  /** Kept for as long as the pointer is in the same hole, with where the like ones are. */
  let kept: { name: string; seat: Seat | null; more: V3[] } | null = null;
  const ontoIt = (p: Place | null) => p && onTop(p, spec);
  let where: (OwnPlace & { every: boolean; along: Along | null }) | null = null;
  return {
    holds: bearing ? [{ item: 0, face: SEAT.bearing.outer, along: false }, { item: 1, face: SEAT.bearing.inner, along: false }] : [{ item: 0, face: kind === 'iso10642' ? SEAT.countersunk : SEAT.rests, along: kind === 'iso10642' }],
    at(hit, x, y, stay) {
      where = null;
      const next = stay && place && mouthAt(place) ? place : ontoIt(placeAt(hit, x, y)), name = nameOf(next);
      const changed = name !== nameOf(place);
      place = name ? next : null;
      if (changed) choose();
      const at = place && mouthAt(place);
      if (!at || !place) return null;
      let seat: Seat | null;
      if (at.mouth.chain.hollow || bearing) {
        const key = `${name} ${at.instance.pose.p} ${at.instance.pose.q}`;
        if (kept?.name !== key) {
          const found = seatFor(at.part, at.mouth, spec), s = typeof found === 'string' ? null : found;
          kept = { name: key, seat: s, more: s ? replicatePlaces(at.part, s.connector, true).map((f) => apply(at.instance.pose, f.o)) : [] };
        }
        ({ seat } = kept);
      } else seat = isRing(kind) ? onPost(at, place.face, spec, x, y) : null;
      if (!seat) return null;
      // In the holes like it, or with none, on the copies of what it's on. A copy has no mates of its own, so what's fastened to one is on all of them.
      const every = !!insertingStandard()?.every, like = every && kept && (at.mouth.chain.hollow || bearing) && !copyById(at.instance.id) ? kept.more : [];
      const along = !like.length && (every || (fastenToo() && copyById(at.instance.id))) ? alongWith(at.instance.id, every) : null, { from } = seat;
      return (where = { instance: at.instance.id, connector: seat.connector, look: seat.look, offset: seat.offset, hold: seat.ring === 'inner' ? 1 : 0, more: along ? along.poses.map((p) => apply(p, from)) : like, every: like.length > 0, along });
    },
    words(name) {
      const o = where && over();
      if (!o) return name;
      const more = where!.more.length;
      return `${shortName(insertingStandard()!.spec)} in ${name}${o.takes ? `, which takes ${o.takes}` : ''}${more ? where!.along ? `, and on ${more} more like it` : `, and in ${more} more like it` : ''}`;
    },
    left() {
      where = kept = null;
      if (!place) return;
      place = null;
      choose();
    },
    making: () => making,
    wrong: () => insertingStandard()?.trouble ?? null,
    put(pose, fasten) {
      const item = insertingStandard();
      if (!item?.tab) return false;
      const every = where?.every ? { target: where.instance, connector: where.connector } : null;
      // One that's a subassembly's own copy can't be joined, so there it's only put down.
      if (!putStandard(item, pose, fasten && copyById(fasten.b) && !where?.along ? null : fasten, every, where?.along)) return false;
      used(item);
      return true;
    },
    origin() {
      const item = insertingStandard();
      if (!item?.tab || !changeable()) return;
      if (item.trouble) return void toast(item.trouble, 'info');
      const tab = keepStandard(item.spec);
      let made: string[] = [];
      changeAdding((data) => { made = placeStandard(data, { ...item, tab, place: null, every: false }).instances; });
      selectInstances(made);
      used(item);
    },
  };
}
/** What was put in is what's wanted from then on, so the next one doesn't change back on its way to the next hole. */
function used({ spec }: StandardItem) {
  last = spec;
  if (spec.kind !== 'bearing') lastThread = spec.size;
  wanted = spec;
}
