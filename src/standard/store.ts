import { adjacentFaces, connectorAt, faceSpots } from '../assembly/connectors';
import { alongWith, crowdedWords, join, joinAll, onItself, type Along } from '../assembly/along';
import { ALIKE } from '../assembly/pointer';
import { replicatePlaces } from '../assembly/extras';
import type { AssemblyData, ConnectorRef, InstanceData, MateData } from '../assembly/model';
import { knownStudio, type PartMesh, type StudioParts } from '../assembly/parts';
import { apply, IDENTITY, poseFrom, snapFirst, type Pose, type SolverMate } from '../assembly/solver';
import {
  asm, assemblyRead, change, changeable, changeAdding, fastenTo, firstFreeMateName, instanceById, instanceName, instanceProblem, LEFT, mateFailures, numberFor, openAssembly, partOf, selectInstances, standardHooks, standing, standingById, standingOf, type Fastening,
} from '../assembly/store';
import { toast } from '../store/ui';
import { add, dot, quatRotate, scale, sub, type Quat, type V3 } from '../viewport/math';
import { SEAT } from './document';
import { fitWords, nextSize, sizeAcross, sizedBy, sizeFor, type SizeKey, type Sizing } from './sized';
import { isTrial, keepStandard, loadStandard, standardOf } from './parts';
import { alongLine, chainsOf, isInside, lengthFor, mouthOf, mouthsOn, purposeOf, seatFor, suggest, threadsOf, type Mouth, type Seat } from './site';
import { isScrew, lengthsOf, sameSpec, specProblem, TABLES, type StandardKind, type StandardSpec } from './tables';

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

const conj = (q: Quat): Quat => [-q[0], -q[1], -q[2], q[3]];
export const holesOf = (i: InstanceData) => knownStudio(i.tab)?.holes;

/** The hole or shaft a place is, as its part is now. */
export function mouthAt(place: Place, data = asm()): { instance: InstanceData; part: PartMesh; mouth: Mouth } | null {
  const instance = data.instances.find((i) => i.id === place.instance) ?? (data === asm() ? standingById(place.instance) : undefined), part = instance && partOf(instance);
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

const middleOf = (part: PartMesh, key: string): ConnectorRef => {
  const s = faceSpots(part, part.faces.findIndex((f) => f?.key === key))[0];
  return connectorAt(s);
};
export const isRing = (kind: StandardKind) => kind === 'iso4032' || kind === 'iso7089';

/** The hole of a washer or nut for a place on its outside: that's what anything goes in there. */
export function throughRing(p: Place, spec: Pick<StandardSpec, 'kind'>): Place {
  const at = spec.kind === 'bearing' ? null : mouthAt(p), kind = at && standardOf(at.instance.tab)?.kind;
  if (!at || at.mouth.chain.hollow || !kind || !isRing(kind)) return p;
  const c = chainsOf(at.part).find((x) => x.hollow), out = scale(at.mouth.chain.axis, at.mouth.way);
  return c ? { instance: p.instance, face: c.segments[0].face, out } : p;
}

/** The same place, on the washers and whatever else with a hole for it that lies on it there, or only on the washers. */
export function onTop(place: Place, spec: StandardSpec, washers = false): Place {
  if (spec.kind === 'bearing' || spec.kind === 'iso10642') return place;
  const lying = standing().filter(({ instance }) => (washers ? standardOf(instance.tab)?.kind === 'iso7089' : standardOf(instance.tab)?.kind !== 'iso4032'));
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

/** Where one goes that's given a hole without the mouse, which may be an end nobody sees, with another part's hole against it: on the washers there, and on the free side of a washer or nut unless a side was asked for. */
export function layOn(place: Place, spec: StandardSpec, side: boolean): Place {
  const own = throughRing(place, spec), top = onTop(own, spec, true), ring = (p: Place) => { const std = standardOf(mouthAt(p)?.instance.tab ?? ''); return !!std && isRing(std.kind); };
  if (side || !ring(own) || ring(top)) return top;
  const other = onTop({ ...own, out: scale(own.out, -1) }, spec, true);
  return ring(other) ? other : top;
}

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

/** A standard part's own parts, a bearing's outer ring first. */
export const partsOf = (tab: string, kind: StandardKind) => (kind === 'bearing' ? [ringOf(tab, 'outer'), ringOf(tab, 'inner')] : partsIn(tab).slice(0, 1)).filter((p) => !!p);

/** The rings turn against each other from the start. */
const turning = (data: AssemblyData, made: InstanceData[], parts: PartMesh[]): MateData => ({ id: `m${data.next++}`, name: firstFreeMateName(data, 'revolute'), type: 'revolute', a: made[1].id, b: made[0].id, ca: middleOf(parts[1], SEAT.bearing.inner), cb: middleOf(parts[0], SEAT.bearing.outer), flip: false, quarter: 0, suppressed: false });

/** The same one in every hole like the one it's in. */
function inEvery(data: AssemblyData, of: string[], target: string, connector: ConnectorRef): string {
  const id = `r${data.next++}`, list = (data.replicates ??= []), names = new Set(list.map((r) => r.name));
  let k = 1;
  while (names.has(`Replicate ${k}`)) k++;
  list.push({ id, name: `Replicate ${k}`, of, target, connector, suppressed: false, whole: true });
  return id;
}

/** One that's on the part already, right where another like it would go: it's what gets copied then. */
function thereAlready(spec: StandardSpec, parts: PartMesh[], pose: Pose): InstanceData[] | null {
  const out = parts.map((p) => asm().instances.find((i) => {
    const was = standardOf(i.tab), at = poseFrom(pose, i.pose);
    // Which way round about its own axis it is doesn't matter.
    return !!was && sameSpec(was, spec) && i.body === p.body && Math.hypot(...at.p) < 1e-3 && Math.abs(quatRotate(at.q, [0, 0, 1])[2]) > 1 - 1e-6;
  }));
  return out.every((i) => !!i) ? (out as InstanceData[]) : null;
}

/** Whether a nut or washer that's on the part is where this one would have to be. */
function crowded(part: PartMesh, pose: Pose): boolean {
  return asm().instances.some((i) => {
    const std = standardOf(i.tab), other = std && !isScrew(std.kind) ? partOf(i) : undefined;
    if (!other) return false;
    const at = poseFrom(pose, i.pose), z = quatRotate(at.q, [0, 0, 1])[2], ends = [other.min[2], other.max[2]].map((v) => at.p[2] + z * v).sort((a, b) => a - b);
    return Math.abs(z) > 1 - 1e-6 && Math.hypot(at.p[0], at.p[1]) < 0.05 && ends[0] < part.max[2] - 1e-3 && ends[1] > part.min[2] + 1e-3;
  });
}

/** Puts one down where it was shown, as one step to undo, with a mate if one's asked for. False if it couldn't be. */
export function putStandard(item: StandardItem, pose: Pose, wanted: Fastening | null, every: { target: string; connector: ConnectorRef } | null, along: Along | null = null): boolean {
  if (!changeable()) return false;
  if (along) {
    // On the part itself, as it was shown on the one that's meant.
    const of = instanceById(along.of)!;
    const parts = partsOf(item.tab, item.spec.kind), its = onItself(along, pose), there = thereAlready(item.spec, parts, its);
    if (there) return joinAll(there.map((i) => i.id), along.from);
    if (parts[0] && crowded(parts[0], its)) {
      // It can't be in the same place on both, and there's nothing of the copy to mate it to.
      toast(crowdedWords(instanceName(of)), 'info');
      along = wanted = null;
    } else pose = its;
  }
  const fasten = wanted && along ? { ...wanted, b: along.of } : wanted, tab = keepStandard(item.spec), parts = partsOf(tab, item.spec.kind), made: InstanceData[] = [];
  const done = changeAdding((data) => {
    for (const p of parts) made.push({ id: `i${data.next++}`, tab, body: p.body, number: nextNumber(data, tab, p.body), name: null, pose: { p: [...pose.p], q: [...pose.q] }, fixed: false, hidden: false });
    for (const i of made) tie(i, item);
    data.instances.push(...made);
    const held = fasten && made.find((i) => i.body === fasten.key);
    if (held) fastenTo(data, held.id, fasten);
    if (every) inEvery(data, made.map((i) => i.id), every.target, every.connector);
    if (along) join(data, made.map((i) => i.id), along.from);
    if (item.spec.kind === 'bearing') data.mates.push(turning(data, made, parts));
  });
  if (done) selectInstances(made.map((i) => i.id));
  return done;
}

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
    if (item.every && replicatePlaces(at.part, seat.connector, true).length) replicate = inEvery(data, made.map((i) => i.id), at.instance.id, seat.connector);
  } else {
    // With nowhere to go yet, it's beside what's there already, as a part inserted twice is.
    const off = data.instances.filter((i) => i.tab === item.tab && !made.includes(i)).length * parts[0]!.size;
    for (const i of made) i.pose = { p: [off, off, 0], q: [...IDENTITY.q] };
  }
  if (bearing) {
    const m = turning(data, made, parts as PartMesh[]);
    data.mates.push(m);
    mates.push(m.id);
  }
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
    if (spec.kind === 'iso10642') for (const m of data.mates) if (m.a === id && m.ca.ref === SEAT.countersunk && !m.typed?.['offset.z']) m.offset = { ...m.offset, z: Math.round(((m.offset?.z ?? 0) + (m.back ? -1 : 1) * (TABLES.iso10642[spec.size].cone - TABLES.iso10642[was.size].cone) / 2) * 1e6) / 1e6 };
  }
}

standardHooks.place = (data, item) => {
  resize(data, item.of!, item.spec, item.tab);
  for (const i of data.instances) if (item.of!.includes(i.id)) tie(i, item);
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
  const bad = asm().mates.find((m) => item.of!.some((id) => m.a === id || m.b === id) && mateFailures().has(m.id));
  return bad ? `${bad.name}: ${mateFailures().get(bad.id)}` : null;
};
standardHooks.keep = (data, item) => {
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

/** The length for a screw in a hole, by everything there is along it, or null where that can't be told. */
export function lengthAt(place: Place, spec: StandardSpec, data = asm()): { length: number; words: string } | null {
  if (!isScrew(spec.kind)) return null;
  const at = mouthAt(place, data), seat = seatOf({ spec, place }, data);
  if (!at || !seat || typeof seat === 'string') return null;
  const from = apply(at.instance.pose, seat.from), into = quatRotate(at.instance.pose.q, seat.into);
  const others = (data === asm() ? standing().map((x) => x.instance) : data.instances).flatMap((i) => {
    const part = partOf(i), std = standardOf(i.tab);
    if (!part || i.hidden || (std && isScrew(std.kind))) return [];
    const back = conj(i.pose.q), o = quatRotate(back, [from[0] - i.pose.p[0], from[1] - i.pose.p[1], from[2] - i.pose.p[2]]);
    return [{ part, o, into: quatRotate(back, into), threads: threadsOf(part, holesOf(i), std) }];
  });
  return lengthFor(lengthsOf(spec.kind, spec.size), spec.size, others.flatMap((x) => alongLine(x.part, x.threads, spec.size, x.o, x.into)), (t) => others.some((x) => isInside(x.part, x.o.map((v, k) => v + x.into[k] * t) as V3)));
}

/** The hole or shaft under the pointer. `flat` tells which of those on a flat face is meant, by where their rims are. */
export function placeFrom(hit: { kind: string; id: number } | null, toward: V3, flat: (instance: InstanceData, rims: { center: V3; radius: number; normal: V3 }[]) => number): Place | null {
  const owner = standingOf(hit);
  if (!owner) return null;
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
    const rims = mouthsOn(part, face), n = rims.length ? flat(instance, rims.map((r) => ({ center: r.center, radius: r.radius, normal: f.normal }))) : -1;
    return n < 0 ? null : outOf(instance, rims[n].mouth, rims[n].face);
  }
  return outOf(instance, mouthOf(part, f.key, quatRotate(back, toward)), f.key);
}
const outOf = (i: InstanceData, m: Mouth | null, face: string): Place | null => (m ? { instance: i.id, face, out: m.chain.axis.map((v) => v * m.way) as V3 } : null);

/** The kind and size that go in a hole, for Claude. */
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
  // On what's in one hole and has copies in the others, it's copied along with that.
  const along = every && place && !placesLike({ spec, place }) ? alongWith(place.instance, true) : null;
  if (every && !along && !placesLike({ spec, place })) return `There’s no other hole like that one on ${instanceName(instanceById(place!.instance)!)}. Other parts aren’t looked at.`;
  const into = openAssembly();
  await loadStandard(spec);
  await assemblyRead();
  // A tab for it is only made once it's sure to be put in.
  if (into !== openAssembly()) return LEFT;
  if (!changeable()) return 'The assembly can’t be changed now.';
  const tab = keepStandard(spec);
  let made: ReturnType<typeof placeStandard> = { instances: [], mates: [] };
  change((data) => { made = placeStandard(data, { id: '', name: '', spec, tab, place, every, of: null, ...sizing }); if (along) join(data, made.instances, along.from); });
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
