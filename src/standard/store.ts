import { createSignal } from 'solid-js';
import { adjacentFaces, connectorAt, faceSpots } from '../assembly/connectors';
import { replicatePlaces } from '../assembly/extras';
import type { AssemblyData, ConnectorRef, InstanceData, MateData } from '../assembly/model';
import { knownStudio, type PartMesh, type StudioParts } from '../assembly/parts';
import { apply, IDENTITY, poseOnto, snapFirst, type SolverMate } from '../assembly/solver';
import {
  asm, assemblyRead, change, changeable, extraDraft, firstFreeMateName, instanceById, instanceName, instanceProblem, LEFT, mateFailures, numberFor, openAssembly, openExtra, ownerOfHit, partOf, selectInstances, standardHooks, typingIn, updateExtra,
} from '../assembly/store';
import { toast } from '../store/ui';
import { dot, quatRotate, type Quat, type V3 } from '../viewport/math';
import { SEAT } from './document';
import { fitWords, nextSize, sizeAcross, sizedBy, sizeFor, type SizeKey, type Sizing } from './sized';
import { isTrial, keepStandard, loadStandard, standardOf } from './parts';
import { alongLine, isInside, lengthFor, mouthOf, mouthsOn, purposeOf, seatFor, suggest, threadsOf, type Mouth, type Seat } from './site';
import { isScrew, lengthsOf, sameSpec, sizesOf, specProblem, TABLES, type StandardKind, type StandardSpec } from './tables';

/** Where a standard part is to go: a round face of a hole or shaft, and the side of it, in that part's own coordinates. */
export interface Place { instance: string; face: string; out: V3 }
export interface StandardItem {
  /** The first of the instances it makes. */
  id: string;
  name: string;
  spec: StandardSpec;
  /** Where its parts are read from, once they have been. */
  tab: string;
  place: Place | null;
  /** The same in every hole like it. */
  every: boolean;
  /** For changing one that's there: every instance that changes with it. */
  of: string[] | null;
  /** The expressions its size goes by, if it goes by any, with what they come to, and why there's no such part. */
  by?: Record<string, string>;
  wants?: Partial<Record<SizeKey, number>>;
  trouble?: string | null;
}

/** Said under the length: what it was picked for, if the app picked it. */
export const [lengthWords, setLengthWords] = createSignal<string | null>(null);
let last: StandardSpec = { kind: 'iso4762', size: 'M5', length: 16 };

const conj = (q: Quat): Quat => [-q[0], -q[1], -q[2], q[3]];
const itemOf = () => { const d = extraDraft(); return d?.kind === 'standard' ? d.item : null; };
const holesOf = (i: InstanceData) => knownStudio(i.tab)?.holes;

/** The hole or shaft a place is, as its part is now. */
function mouthAt(place: Place, data = asm()): { instance: InstanceData; part: PartMesh; mouth: Mouth } | null {
  const instance = data.instances.find((i) => i.id === place.instance), part = instance && partOf(instance);
  const mouth = part ? mouthOf(part, place.face, place.out) : null;
  return instance && part && mouth ? { instance, part, mouth } : null;
}

/** Where it would sit, or why it can't be there. */
export function seatOf(item: Pick<StandardItem, 'spec' | 'place'>, data = asm()): Seat | string | null {
  if (!item.place) return null;
  const at = mouthAt(item.place, data);
  return at ? seatFor(at.part, at.mouth, item.spec) : 'That hole is gone.';
}

/** How many other holes there are like the one it's in. */
export function placesLike(item: Pick<StandardItem, 'spec' | 'place'>, data = asm()): number {
  const seat = seatOf(item, data), at = item.place && mouthAt(item.place, data);
  return seat && typeof seat !== 'string' && at ? replicatePlaces(at.part, seat.connector, true).length : 0;
}

/** What the hole it's in is, for the dialog. */
export function placeWords(place: Place): string {
  const at = mouthAt(place);
  return at ? `${purposeOf(at.mouth, holesOf(at.instance)).words} in ${instanceName(at.instance)}` : 'It’s gone';
}

const middleOf = (part: PartMesh, key: string): ConnectorRef => {
  const s = faceSpots(part, part.faces.findIndex((f) => f?.key === key))[0];
  return connectorAt(s);
};
/** The next of a part's numbers that's free. */
function nextNumber(data: AssemblyData, tab: string, body: string) {
  const used = new Set(data.instances.filter((i) => i.tab === tab && i.body === body).map((i) => i.number));
  let n = 1;
  while (used.has(n)) n++;
  return n;
}
const partsIn = (tab: string) => knownStudio(tab)?.parts ?? [];
/** A bearing's rings, by the kernel's names for them, and otherwise the one part there is. */
const ringOf = (tab: string, ring: 'outer' | 'inner') => partsIn(tab).find((p) => p.kernel === (ring === 'outer' ? 'f2' : 'f4'));

/** Puts a standard part in an assembly, with its mate and its copies. Gives what it made, in order. */
export function placeStandard(data: AssemblyData, item: StandardItem): { instances: string[]; mates: string[]; replicate?: string } {
  const bearing = item.spec.kind === 'bearing', parts = bearing ? [ringOf(item.tab, 'outer'), ringOf(item.tab, 'inner')] : partsIn(item.tab).slice(0, 1);
  if (!parts.length || parts.some((p) => !p)) return { instances: [], mates: [] };
  const made = parts.map((p): InstanceData => ({ id: `i${data.next++}`, tab: item.tab, body: p!.body, number: nextNumber(data, item.tab, p!.body), name: null, pose: { p: [0, 0, 0], q: [...IDENTITY.q] }, fixed: false, hidden: false }));
  const mates: string[] = [];
  const mate = (type: MateData['type'], a: InstanceData, b: InstanceData, ca: ConnectorRef, cb: ConnectorRef, flip: boolean, z = 0): MateData => {
    const m: MateData = { id: `m${data.next++}`, name: firstFreeMateName(data, type), type, a: a.id, b: b.id, ca, cb, flip, quarter: 0, ...(z ? { offset: { z } } : {}), suppressed: false };
    data.mates.push(m);
    mates.push(m.id);
    return m;
  };
  const seat = seatOf(item, data), at = item.place && mouthAt(item.place, data);
  for (const i of made) tie(i, item);
  data.instances.push(...made);
  let replicate: string | undefined;
  if (seat && typeof seat !== 'string' && at) {
    const n = seat.ring === 'inner' ? 1 : 0, held = made[n], key = bearing ? SEAT.bearing[seat.ring!] : item.spec.kind === 'iso10642' ? SEAT.countersunk : SEAT.rests;
    const m = mate('fastened', held, at.instance, middleOf(parts[n]!, key), seat.connector, dot(seat.connector.frame.z, seat.look) < 0, seat.offset);
    const pose = snapFirst({ id: m.id, name: m.name, type: m.type, a: m.a, b: m.b, fa: m.ca.frame, fb: m.cb.frame, flip: m.flip, quarter: 0, offset: m.offset } as SolverMate, at.instance.pose);
    for (const i of made) i.pose = { p: [...pose.p], q: [...pose.q] };
    if (item.every && replicatePlaces(at.part, seat.connector, true).length) {
      replicate = `r${data.next++}`;
      const list = (data.replicates ??= []), names = new Set(list.map((r) => r.name));
      let k = 1;
      while (names.has(`Replicate ${k}`)) k++;
      list.push({ id: replicate, name: `Replicate ${k}`, of: made.map((i) => i.id), target: at.instance.id, connector: seat.connector, suppressed: false, whole: true });
    }
  } else {
    // With nowhere to go yet, it's beside what's there already, as a part inserted twice is.
    const off = data.instances.filter((i) => i.tab === item.tab && !made.includes(i)).length * parts[0]!.size;
    for (const i of made) i.pose = { p: [off, off, 0], q: [...IDENTITY.q] };
  }
  // The rings turn against each other from the start.
  if (bearing) mate('revolute', made[1], made[0], middleOf(parts[1]!, SEAT.bearing.inner), middleOf(parts[0]!, SEAT.bearing.outer), false);
  return { instances: made.map((i) => i.id), mates, replicate };
}

/** Lets an instance's size go by expressions, or not any more. */
function tie(i: InstanceData, { by, wants, spec }: Pick<StandardItem, 'by' | 'wants' | 'spec'>) {
  delete i.typed;
  delete i.wants;
  delete i.picked;
  if (by && Object.keys(by).length) Object.assign(i, { typed: { ...by }, wants: { ...wants }, picked: { size: spec.size, ...(spec.length === undefined ? {} : { length: spec.length }) } } satisfies Sizing);
}

/** Another size of what's there: the same faces have the same names, so the mates on them hold. */
function resize(data: AssemblyData, ids: string[], spec: StandardSpec, tab: string) {
  for (const id of ids) {
    const i = data.instances.find((x) => x.id === id), was = i && standardOf(i.tab);
    if (!i || !was || i.tab === tab) continue;
    i.number = nextNumber(data, tab, i.body);
    i.tab = tab;
    // A bigger countersunk head rests higher in the same countersink.
    if (spec.kind === 'iso10642') for (const m of data.mates) if (m.a === id && m.ca.ref === SEAT.countersunk && !m.typed?.['offset.z']) m.offset = { ...m.offset, z: Math.round(((m.offset?.z ?? 0) + (TABLES.iso10642[spec.size].cone - TABLES.iso10642[was.size].cone) / 2) * 1e6) / 1e6 };
  }
}

standardHooks.place = (data, item) => {
  if (!item.of) return void placeStandard(data, item);
  resize(data, item.of, item.spec, item.tab);
  for (const i of data.instances) if (item.of.includes(i.id)) tie(i, item);
};
standardHooks.follow = async (data, keep) => {
  const out = new Map<string, StudioParts>(), groups = new Map<string, { spec: StandardSpec; ids: string[] }>();
  for (const i of data.instances) {
    const spec = nextSize(i), key = spec && JSON.stringify(spec);
    if (key) groups.set(key, { spec, ids: [...(groups.get(key)?.ids ?? []), i.id] });
  }
  for (const { spec, ids } of groups.values()) {
    try {
      const { tab, studio } = await loadStandard(spec), to = keep ? keepStandard(spec) : tab;
      out.set(to, studio);
      resize(data, ids, spec, to);
    } catch (e) {
      // It stays as it was, which its row says.
      console.warn('A standard part couldn’t follow its variable.', e);
    }
  }
  return out;
};
standardHooks.missing = (item) => {
  if (item.trouble) return item.trouble;
  const seat = seatOf(item);
  if (typeof seat === 'string') return seat;
  if (!item.of) return null;
  const bad = asm().mates.find((m) => item.of!.some((id) => m.a === id || m.b === id) && mateFailures().has(m.id));
  return bad ? `${bad.name}: ${mateFailures().get(bad.id)}` : null;
};
standardHooks.keep = (data, item) => {
  last = item.spec;
  const tab = keepStandard(item.spec);
  for (const i of data.instances) if (isTrial(i.tab)) i.tab = tab;
};

/** Everything that changes size with an instance: itself, and a bearing's other ring. */
export function wholeOf(id: string): string[] {
  const i = instanceById(id)!, out = [id];
  if (standardOf(i.tab)?.kind === 'bearing') for (const m of asm().mates) if (m.type === 'revolute' && (m.a === id || m.b === id)) { const other = instanceById(m.a === id ? m.b : m.a); if (other && other.tab === i.tab && other.body !== i.body) out.push(other.id); }
  return out;
}
/** Every instance of the same standard part. */
export const allLike = (id: string) => { const i = instanceById(id); return i ? asm().instances.filter((x) => x.tab === i.tab).map((x) => x.id) : []; };

export function openStandard() {
  void show({ id: `i${asm().next}`, name: 'Insert standard part', spec: last, tab: '', place: null, every: false, of: null }, false);
}
export function openResize(id: string) {
  const i = instanceById(id), spec = i && standardOf(i.tab);
  if (spec) void show({ id, name: 'Change size', spec, tab: i.tab, place: null, every: false, of: wholeOf(id), ...(i.typed ? { by: { ...i.typed }, wants: { ...i.wants }, trouble: instanceProblem(i) } : {}) }, true);
}
async function show(item: StandardItem, editing: boolean) {
  setLengthWords(null);
  wanted = item.spec;
  if (item.spec.kind !== 'bearing') lastThread = item.spec.size;
  lengthPicked = false;
  const into = openAssembly();
  turn++;
  try {
    const { tab } = await loadStandard(item.spec);
    // With another tab opened meanwhile, it's no longer wanted.
    if (into !== openAssembly()) return;
    selectInstances([]);
    openExtra({ kind: 'standard', item: { ...item, id: editing ? item.id : `i${asm().next}`, tab }, editing, before: JSON.stringify(asm()), picking: !editing });
  } catch (e) {
    toast(`It couldn’t be made. ${(e as Error).message}`, 'error');
  }
}

let turn = 0;
/** Another kind, size or length in the dialog, or another place. It shows once the kernel has made it. */
export async function updateStandard(to: { kind?: StandardKind; size?: string; length?: number; every?: boolean; place?: Place | null; of?: string[]; by?: Record<string, string> | null; wants?: Partial<Record<SizeKey, number>> }) {
  const item = itemOf();
  if (!item) return;
  const mine = ++turn, into = openAssembly(), place = to.place === undefined ? item.place : to.place;
  let { kind, size, length } = { ...wanted, ...(to.kind ? { kind: to.kind } : {}), ...(to.size ? { size: to.size } : {}), ...(to.length === undefined ? {} : { length: to.length }) };
  // What it goes by stays as far as the kind has it, and is what counts.
  const takes = <T,>(x: Record<string, T> | undefined) => Object.fromEntries(Object.entries(x ?? {}).filter(([k]) => sizedBy(kind).includes(k as SizeKey)));
  const given = to.by === undefined ? item.by : to.by ?? undefined, by = given && takes(given), wants = takes(to.wants ?? item.wants) as Partial<Record<SizeKey, number>>;
  if (!sizesOf(kind).includes(size)) size = kind === 'bearing' ? '608' : sizesOf(kind).includes(lastThread) ? lastThread : 'M5';
  if (by) {
    const across = sizeAcross({ kind, size }, wants);
    // Its length is seen to next.
    if ('size' in across) ({ size } = across);
  }
  if (kind !== 'bearing') lastThread = size;
  const lengths = lengthsOf(kind, size);
  if (to.length !== undefined) { lengthPicked = true; setLengthWords(null); }
  if (!lengths.length) { length = undefined; setLengthWords(null); }
  else {
    if (length === undefined || !lengths.includes(length)) length = lengths.reduce((a, b) => (Math.abs(b - (length ?? 16)) < Math.abs(a - (length ?? 16)) ? b : a));
    // Suggested for as long as nobody has picked one.
    if (place && !lengthPicked && !item.of && !by?.length) {
      const found = lengthAt(place, { kind, size, length });
      if (found) length = found.length;
      setLengthWords(found?.words ?? null);
    }
  }
  const pick: StandardSpec = { kind, size, ...(length === undefined ? {} : { length }) }, fit = by && Object.keys(by).length ? sizeFor(pick, wants) : { spec: pick }, spec = 'spec' in fit ? fit.spec : pick;
  const trouble = 'spec' in fit ? null : `${fitWords(fit)}.`;
  wanted = { ...spec };
  try {
    const { tab } = await loadStandard(spec);
    if (mine === turn && into === openAssembly() && itemOf()) updateExtra({ spec, tab, by, wants: by && wants, trouble, place, every: to.every ?? itemOf()!.every, of: to.of ?? itemOf()!.of }, !item.of);
  } catch (e) {
    if (mine === turn) toast(`It couldn’t be made. ${(e as Error).message}`, 'error');
  }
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
/** What the dialog has been asked for, which the kernel may still be making. */
let wanted: StandardSpec = last, lastThread = 'M5', lengthPicked = false;

/** The length for a screw in a hole, by everything there is along it, or null where that can't be told. */
export function lengthAt(place: Place, spec: StandardSpec, data = asm()): { length: number; words: string } | null {
  if (!isScrew(spec.kind)) return null;
  const at = mouthAt(place, data), seat = seatOf({ spec, place }, data);
  if (!at || !seat || typeof seat === 'string') return null;
  const from = apply(at.instance.pose, seat.from), into = quatRotate(at.instance.pose.q, seat.into), mine = itemOf();
  const others = data.instances.flatMap((i) => {
    const part = partOf(i), std = standardOf(i.tab);
    if (!part || i.hidden || (std && isScrew(std.kind)) || (mine && !mine.of && Number(i.id.slice(1)) >= Number(mine.id.slice(1)))) return [];
    const back = conj(i.pose.q), o = quatRotate(back, [from[0] - i.pose.p[0], from[1] - i.pose.p[1], from[2] - i.pose.p[2]]);
    return [{ part, o, into: quatRotate(back, into), threads: threadsOf(part, holesOf(i), std) }];
  });
  return lengthFor(lengthsOf(spec.kind, spec.size), spec.size, others.flatMap((x) => alongLine(x.part, x.threads, spec.size, x.o, x.into)), (t) => others.some((x) => isInside(x.part, x.o.map((v, k) => v + x.into[k] * t) as V3)));
}

/** The hole or shaft under the pointer. `flat` tells which of those on a flat face is meant, by where their rims are. */
export function placeFrom(hit: { kind: string; id: number } | null, toward: V3, flat: (instance: InstanceData, rims: { center: V3; radius: number }[]) => number): Place | null {
  const owner = ownerOfHit(hit);
  if (!owner || (extraDraft() && itemOf() && Number(owner.instance.id.slice(1)) >= Number(itemOf()!.id.slice(1)))) return null;
  const { instance, part, local } = owner, back = conj(instance.pose.q);
  let face = local;
  if (hit!.kind === 'edge') {
    const e = part.edges[local], beside = (e ? adjacentFaces(part, e) : []).map((f) => ({ f, i: part.faces.indexOf(f) }));
    face = (beside.find(({ f }) => f.surface === 'cylinder' || f.surface === 'cone') ?? beside[0])?.i ?? -1;
    const plane = beside.find(({ f }) => f.surface === 'plane');
    if (face >= 0 && plane && e?.center) return outOf(instance, mouthOf(part, part.faces[face].key, plane.f.normal), part.faces[face].key);
  }
  const f = part.faces[face];
  if (!f) return null;
  if (f.surface === 'plane') {
    const rims = mouthsOn(part, face), n = rims.length ? flat(instance, rims) : -1;
    return n < 0 ? null : outOf(instance, rims[n].mouth, rims[n].mouth.chain.segments[0].face);
  }
  return outOf(instance, mouthOf(part, f.key, quatRotate(back, toward)), f.key);
}
const outOf = (i: InstanceData, m: Mouth | null, face: string): Place | null => (m ? { instance: i.id, face, out: m.chain.axis.map((v) => v * m.way) as V3 } : null);

/** What a click on a hole does: the size that fits it, and the part in it. */
export function pickPlace(place: Place) {
  const at = mouthAt(place), item = itemOf();
  if (!at || !item) return;
  const fit = suggest(at.mouth, holesOf(at.instance), wanted.kind);
  if (fit && itemOf()?.by && Object.keys(itemOf()!.by!).some((k) => k !== 'length')) return void updateStandard({ place });
  if (fit && (fit.kind !== wanted.kind || fit.size !== wanted.size)) lengthPicked = false;
  void updateStandard({ ...(fit ?? {}), place });
}
/** The same for Claude, by a face's key: the kind and size that go there. */
export function fitFor(place: Place, now: StandardKind) {
  const at = mouthAt(place);
  return at ? { fits: suggest(at.mouth, holesOf(at.instance), now), words: purposeOf(at.mouth, holesOf(at.instance)).words } : null;
}
export function placeOn(instance: string, face: string, otherSide = false): Place | string {
  const i = instanceById(instance)!, part = partOf(i);
  if (!part) return instanceProblem(i) ?? 'Its part is gone.';
  const n = part.faces.findIndex((f) => f?.key === face);
  if (n < 0) return `${instanceName(i)} has no face ${face}. connectors_list gives the keys of its faces.`;
  let mouth = mouthOf(part, face, null);
  if (part.faces[n].surface === 'plane') {
    const rims = mouthsOn(part, n);
    if (rims.length !== 1) return rims.length ? `There are ${rims.length} holes in ${face}. Give the face of the one it goes in: ${rims.map((r) => r.mouth.chain.segments[0].face).join(', ')}.` : `There’s no round hole in ${face}, nor a round shaft on it. Give a hole’s own face.`;
    mouth = rims[0].mouth;
  }
  if (!mouth) return `${face} is a ${part.faces[n].surface} face, and a standard part goes in a round hole or on a round shaft.`;
  if (otherSide && !mouth.chain.open[mouth.way > 0 ? 0 : 1]) return `${mouth.chain.hollow ? 'That hole has a floor' : 'That shaft has a shoulder'} on its other side.`;
  return outOf(i, otherSide ? { chain: mouth.chain, way: mouth.way > 0 ? -1 : 1 } : mouth, mouth.chain.segments[0].face)!;
}

/** Inserts one without its dialog, as one change. Gives what it made, or why it can't be. */
export async function insertStandard(spec: StandardSpec, place: Place | null, every: boolean, sizing: Pick<StandardItem, 'by' | 'wants'> = {}): Promise<{ instances: string[]; mates: string[]; replicate?: string; note?: string } | string> {
  const why = specProblem(spec), seat = seatOf({ spec, place });
  if (why || typeof seat === 'string') return why ?? (seat as string);
  if (every && !placesLike({ spec, place })) return 'There’s no other hole like that one.';
  const into = openAssembly();
  await loadStandard(spec);
  await assemblyRead();
  // A tab for it is only made once it's sure to be put in.
  if (into !== openAssembly()) return LEFT;
  if (!changeable()) return 'The assembly can’t be changed now.';
  const tab = keepStandard(spec);
  let made: ReturnType<typeof placeStandard> = { instances: [], mates: [] };
  change((data) => { made = placeStandard(data, { id: '', name: '', spec, tab, place, every, of: null, ...sizing }); });
  selectInstances(made.instances);
  return { ...made, ...(seat?.note ? { note: seat.note } : {}) };
}
/** What expressions for a size come to, and the part they make of one, or why there's none. `lengthOf` gives a screw its length once its thread is known, if nothing else does. */
export async function workOutSize(pick: StandardSpec, by: Record<string, unknown>, lengthOf?: (size: string) => number): Promise<{ by: Record<string, string>; wants: Partial<Record<SizeKey, number>>; spec: StandardSpec } | string> {
  const keys = sizedBy(pick.kind), out: Record<string, string> = {}, wants: Partial<Record<SizeKey, number>> = {};
  for (const [k, e] of Object.entries(by)) {
    if (!keys.includes(k as SizeKey)) return `The size of a ${pick.kind === 'bearing' ? 'bearing' : pick.kind} goes by ${keys.join(', ')}, not ${k}.`;
    const text = String(e).trim(), v = text !== '' && Number.isFinite(Number(text)) ? Number(text) : await numberFor(text);
    if (typeof v !== 'number') return `“${text}” can’t be worked out. ${v.why}`;
    out[k] = text;
    wants[k as SizeKey] = v;
  }
  if (!Object.keys(out).length) return `Say what its size goes by: ${keys.join(', ')}.`;
  const across = sizeAcross(pick, wants), fit = sizeFor('size' in across && wants.length === undefined && lengthOf && isScrew(pick.kind) ? { ...pick, length: lengthOf(across.size) } : pick, wants);
  return 'spec' in fit ? { by: out, wants, spec: fit.spec } : `${fitWords(fit)}. Nothing was changed.`;
}
/** Changes one's size or length, or what they go by, without its dialog. Gives why it can't be, or the instances that changed. */
export async function resizeStandard(id: string, to: { size?: string; length?: number; by?: Record<string, unknown> | null }, all: boolean): Promise<string[] | string> {
  const i = instanceById(id)!, was = standardOf(i.tab);
  if (!was) return `${instanceName(i)} isn’t a standard part. Change it in its Part Studio.`;
  let spec: StandardSpec = { ...was, ...(to.size === undefined ? {} : { size: to.size }), ...(to.length === undefined ? {} : { length: to.length }) };
  // A size given takes the place of what it went by, and the same for a length.
  const left = to.by === null ? {} : Object.fromEntries(Object.entries({ ...i.typed, ...to.by }).filter(([k]) => to.by?.[k] !== undefined || (k === 'length' ? to.length : to.size) === undefined));
  let sizing: Pick<StandardItem, 'by' | 'wants'> = {};
  if (Object.keys(left).length || to.by) {
    const found = await workOutSize(spec, left);
    if (typeof found === 'string') return found;
    ({ spec } = found);
    sizing = { by: found.by, wants: found.wants };
  }
  const why = specProblem(spec);
  if (why) return why;
  const ids = all ? allLike(id) : wholeOf(id);
  if (sameSpec(was, spec) && !i.typed && !sizing.by) return ids;
  const into = openAssembly();
  await loadStandard(spec);
  await assemblyRead();
  if (into !== openAssembly()) return LEFT;
  if (!changeable()) return 'The assembly can’t be changed now.';
  const tab = keepStandard(spec);
  change((data) => {
    resize(data, ids, spec, tab);
    for (const x of data.instances) if (ids.includes(x.id)) tie(x, { ...sizing, spec });
  });
  return ids;
}
