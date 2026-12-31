import { compose, inverse } from '../assembly/extras';
import { emptyAssembly, type AssemblyData, type InstanceData, type RelationData } from '../assembly/model';
import type { PartMesh } from '../assembly/parts';
import { apply, IDENTITY, solve, type Limits, type MateType, type Pose, type Range } from '../assembly/solver';
import { anchors, bringUp } from '../assembly/sub';
import { quatFromBasis, quatNormalize, quatRotate, type V3 } from '../viewport/math';
import type { Note } from './convert';
import type { Fault } from './faults';
import { inMm, type Wanted } from './parts';
import { join, type End, type Join, type System } from './place';
import type { Json } from './sketch';

/**
 * An assembly from Onshape's answers: its definition, which has every part's place, and the mates with
 * their limits. Plain data: the caller has the parts and the other assemblies.
 */

export interface PartHere { tab: string; body: string; label: string; part: PartMesh }
export interface AssemblyHere { tab: string; name: string; data: AssemblyData; made: Made }
export interface Surroundings {
  part: (eid: string, partId: string) => PartHere | { why: string };
  assembly: (eid: string) => AssemblyHere | null;
}
export interface Made {
  data: AssemblyData;
  /** The id here of each part and subassembly, by the way to it in Onshape. */
  ids: Map<string, string>;
  mates: Map<string, { id: string; sense: 1 | -1; type: MateType }>;
  notes: Note[];
  placed: number;
  parts: number;
}

/** Ids in Onshape have slashes in them, so a way through several can't be joined with one. */
const way = (path: string[]) => path.join('\n');

/** Onshape's 4 by 4 matrix, a row after another and in metres. */
export function poseOf(t: number[]): Pose {
  const col = (i: number): V3 => [t[i], t[i + 4], t[i + 8]];
  return { p: inMm([t[3], t[7], t[11]]), q: quatNormalize(quatFromBasis(col(0), col(1), col(2))) };
}
const systemOf = (cs: Json): System => ({ o: inMm(cs.origin), x: cs.xAxis, z: cs.zAxis });
/** `Arm <2>` as its name and number. */
const parted = (name: string) => { const m = /^(.*?)\s*<(\d+)>\s*$/.exec(name ?? ''); return { base: m ? m[1] : name ?? '', number: m ? Number(m[2]) : 0 }; };

const near = (a: Pose, b: Pose) => a.p.every((v, k) => Math.abs(v - b.p[k]) < 1e-5) && Math.abs(a.q.reduce((n, v, k) => n + v * b.q[k], 0)) > 1 - 1e-12;
const MATES: Record<string, MateType> = { FASTENED: 'fastened', REVOLUTE: 'revolute', SLIDER: 'slider', CYLINDRICAL: 'cylindrical', PIN_SLOT: 'pin-slot', PLANAR: 'planar', BALL: 'ball', PARALLEL: 'parallel' };
const RELATIONS: Record<string, RelationData['type']> = { GEAR: 'gear', LINEAR: 'linear', SCREW: 'screw', RACK_AND_PINION: 'rack' };

/** Every instance in the definition however deep, by the way to it. */
function instancesIn(definition: Json) {
  const out = new Map<string, Json>();
  const under = (list: Json[], path: string[], above: string[]) => {
    for (const i of list ?? []) {
      out.set(way([...path, i.id]), i);
      if (i.type !== 'Assembly' || above.includes(i.elementId)) continue;
      const same = (definition.subAssemblies ?? []).filter((s: Json) => s.elementId === i.elementId && s.documentId === i.documentId);
      under((same.find((s: Json) => (s.configuration ?? '') === (i.configuration ?? '')) ?? same[0])?.instances, [...path, i.id], [...above, i.elementId]);
    }
  };
  under(definition.rootAssembly.instances, [], [definition.rootAssembly.elementId]);
  return out;
}
/** The assemblies of the same document that this one uses. */
export const usedBy = (definition: Json): string[] => [...instancesIn(definition).values()].filter((i) => i.type === 'Assembly' && i.documentId === definition.rootAssembly.documentId).map((i) => i.elementId);

/** What an assembly says about the parts it uses, by their Part Studio, for telling which part here each is. */
export function wantedBy(definition: Json, into: Map<string, Wanted[]>) {
  const all = instancesIn(definition), did = definition.rootAssembly.documentId;
  const entry = (i: Json | undefined): Wanted | null => {
    if (!i || i.type !== 'Part' || i.documentId !== did || !i.partId) return null;
    const list = into.get(i.elementId) ?? [];
    into.set(i.elementId, list);
    let w = list.find((x) => x.partId === i.partId);
    if (!w) list.push((w = { partId: i.partId, name: parted(i.name).base, at: [], put: new Set() }));
    return w;
  };
  for (const i of all.values()) entry(i);
  for (const o of definition.rootAssembly.occurrences ?? []) entry(all.get(way(o.path)))?.put.add(`${definition.rootAssembly.elementId}: ${o.path.slice(0, -1).join('/')} ${(o.transform ?? []).map((v: number) => v.toFixed(9)).join(' ')}`);
  for (const p of definition.parts ?? []) {
    const w = p.documentId === did ? into.get(p.elementId)?.find((x) => x.partId === p.partId) : null;
    for (const c of p.mateConnectors ?? []) if (w && c.mateConnectorCS) w.at.push(systemOf(c.mateConnectorCS));
  }
  for (const f of definition.rootAssembly.features ?? []) {
    if (f.featureType === 'mate') for (const e of f.featureData?.matedEntities ?? []) if (e.matedOccurrence?.length && e.matedCS) entry(all.get(way(e.matedOccurrence)))?.at.push(systemOf(e.matedCS));
  }
}

/** A mate's limits as the definition has them, in metres and, as far as is known, radians. */
export function limitsOf(d: Json): { limits?: Limits; cone?: boolean } {
  const given = d.mateLimits ?? {}, at = (name: string, by: number) => (Number.isFinite(given[name]) ? given[name] * by : null);
  const travel: Range = [at('limitZMin', 1000), at('limitZMax', 1000)], turn: Range = [at('limitAxialZMin', 180 / Math.PI), at('limitAxialZMax', 180 / Math.PI)], some = (r: Range) => r.some((v) => v !== null);
  return { limits: { ...(some(travel) ? { travel } : {}), ...(some(turn) ? { turn } : {}) }, cone: at('limitEulerConeAngleMax', 1) !== null };
}

export function convertAssembly(definition: Json, here: Surroundings): Made {
  const root = definition.rootAssembly, did = root.documentId, all = instancesIn(definition);
  const data = emptyAssembly(), ids = new Map<string, string>(), mates: Made['mates'] = new Map(), notes: Note[] = [];
  const meshes = new Map<string, PartMesh>(), subs = new Map<string, AssemblyHere>(), numbers = new Map<string, Set<number>>();
  const occurrences = new Map<string, Json>((root.occurrences ?? []).map((o: Json) => [way(o.path), o]));
  const faults: Fault[] = [];
  let mating = false;
  /** Says it, and keeps it in the assembly unless it's as it is in Onshape. */
  const say = (feature: string, what: string, kind: Fault['kind'] | null = 'check') => {
    if (notes.some((n) => n.feature === feature && n.what === what)) return;
    notes.push({ feature, what });
    if (kind) faults.push({ kind, name: feature, what: [what], ...(mating ? { mate: true as const } : {}) });
  };
  const next = (letter: string) => `${letter}${data.next++}`;
  const number = (key: string, wanted: number) => {
    const taken = numbers.get(key) ?? new Set<number>();
    numbers.set(key, taken);
    let n = wanted || 1;
    while (taken.has(n)) n++;
    taken.add(n);
    return n;
  };
  const names = new Set<string>();
  const named = (name: string) => { let n = name; for (let k = 2; names.has(n); k++) n = `${name} (${k})`; names.add(n); return n; };
  const placeIn = (w: string): Pose | null => { const t = occurrences.get(w)?.transform; return t?.length === 16 ? poseOf(t) : null; };
  const configured = (i: Json) => { if (i.configuration && i.configuration !== 'default') say(i.name, 'is in another configuration in Onshape. Here it’s as its own tab has it'); };

  /** Puts one part in and gives its id, or says why it can't be. */
  const place = (w: string, i: Json, alone: boolean): string | null => {
    const no = (why: string, kind: Fault['kind'] | null = 'error') => { say(i.name, why, kind); return null; };
    if (i.type === 'Feature') return null;
    if (i.status === 'DeletedElement') return no('is of a tab that was deleted in Onshape', null);
    if (i.suppressed) return no('is suppressed in Onshape and was left out', null);
    if (i.isStandardContent) return no('is standard content from Onshape and wasn’t placed. There are standard parts here to put in its place');
    if (i.documentId !== did) return no('is a part of another document in Onshape and wasn’t placed');
    if (i.type !== 'Part' || !i.partId) return no('isn’t a part and wasn’t placed');
    const pose = placeIn(w), p = here.part(i.elementId, i.partId), o = occurrences.get(w);
    if (!pose) return no('has no place in what Onshape gave');
    if ('why' in p) return no(p.why);
    configured(i);
    const id = next('i'), n = parted(i.name);
    data.instances.push({ id, tab: p.tab, body: p.body, number: number(`${p.tab}:${p.body}`, n.number), name: n.base && n.base !== p.label ? n.base : null, pose, fixed: alone && !!o?.fixed, hidden: !!o?.hidden });
    meshes.set(id, p.part);
    ids.set(w, id);
    return id;
  };
  const group = (name: string, members: string[]) => {
    const poses = Object.fromEntries(data.instances.filter((i) => members.includes(i.id)).map((i) => [i.id, i.pose]));
    if (Object.keys(poses).length > 1) (data.groups ??= []).push({ id: next('g'), name: named(name), poses, suppressed: false });
  };
  /** The parts that stand for something: a part itself, or what a subassembly is held by. */
  const holders = (id: string) => (subs.has(id) ? anchors(subs.get(id)!.data, data.subs!.find((s) => s.id === id)!) : [id]);
  const fix = (id: string) => { const which = holders(id); for (const i of data.instances) if (which.includes(i.id)) i.fixed = true; };

  for (const i of root.instances ?? []) {
    if (i.type !== 'Assembly') { place(i.id, i, true); continue; }
    if (i.status === 'DeletedElement') { say(i.name, 'is of a tab that was deleted in Onshape, so there’s nothing of it', null); continue; }
    if (i.suppressed) { say(i.name, 'is suppressed in Onshape and was left out', null); continue; }
    if (i.documentId !== did) { say(i.name, 'is an assembly of another document in Onshape and wasn’t placed', 'error'); continue; }
    const n = parted(i.name), of = here.assembly(i.elementId), fixed = !!occurrences.get(i.id)?.fixed;
    if (!of) {
      // Its own answer isn't here, but where its parts are is told by this one as well.
      const got = [...all].filter(([w, x]) => w.startsWith(`${i.id}\n`) && x.type !== 'Assembly').map(([w, x]) => place(w, x, false)).filter((x) => x !== null);
      if (!got.length) { say(i.name, 'wasn’t placed, as none of its parts is here', 'error'); continue; }
      group(n.base, got);
      if (fixed) fix(got[0]);
      say(i.name, 'came as single parts held together, as its own assembly isn’t here');
      continue;
    }
    configured(i);
    const id = next('i'), at = placeIn(i.id) ?? IDENTITY;
    ids.set(i.id, id);
    subs.set(id, of);
    (data.subs ??= []).push({ id, tab: of.tab, number: number(of.tab, n.number), name: n.base && n.base !== of.name ? n.base : null, locked: false, at });
    for (const [w, inner] of of.made.ids) ids.set(`${i.id}\n${w}`, `${id}/${inner}`);
    // Its parts are where this assembly has them, which isn't where its own has them once they've moved.
    const ways = new Map([...of.made.ids].map(([w, inner]) => [inner, `${i.id}\n${w}`]));
    for (const x of of.data.instances) {
      const w = ways.get(x.id) ?? '', there = all.get(w), p = there && here.part(there.elementId, there.partId);
      if (p && 'part' in p) meshes.set(`${id}/${x.id}`, p.part);
      data.instances.push({ ...x, id: `${id}/${x.id}`, pose: placeIn(w) ?? compose(at, x.pose), fixed: false, hidden: !!(occurrences.get(w)?.hidden ?? x.hidden) } satisfies InstanceData);
    }
    if (fixed) fix(id);
  }
  // A group holds all of a subassembly together, even one that has nothing else in it. So does calling it rigid.
  const grouped = new Set<string>((root.features ?? []).filter((f: Json) => f.featureType === 'mateGroup' && !f.suppressed).flatMap((f: Json) => (f.featureData?.occurrences ?? []).map((x: Json) => way(x.occurrence ?? []))));
  const rigid = (i: Json) => grouped.has(i.id) || !!definition.subAssemblies?.find((s: Json) => s.elementId === i.elementId)?.isRigid;
  for (const i of root.instances ?? []) {
    const id = ids.get(i.id), sub = id && data.subs?.find((s) => s.id === id);
    if (!sub || !rigid(i)) continue;
    const own = new Map(data.instances.map((x) => [x.id, x.pose])), inside = subs.get(id)!.data.instances;
    if (!inside.length) continue;
    // It's one piece here if its parts are to each other as in its own tab. They can all be off from where it says it is.
    const really = compose(own.get(`${id}/${inside[0].id}`)!, inverse(inside[0].pose));
    if (inside.every((x) => near(own.get(`${id}/${x.id}`)!, compose(really, x.pose)))) { sub.locked = true; sub.at = really; }
    else group(parted(i.name).base, inside.map((x) => `${id}/${x.id}`));
  }
  const ofTab = (tab: string) => [...subs.values()].find((s) => s.tab === tab);
  if (data.subs) bringUp(data, (tab) => ofTab(tab)?.data ?? null, (tab) => ofTab(tab)?.name ?? '');

  /** What a mate's side is on: a part, or where it's on a subassembly as a whole, any of its parts. */
  const ends = (e: Json): End[] => {
    const w = way(e.matedOccurrence), id = ids.get(w);
    if (!id || !e.matedCS) return [];
    const cs = systemOf(e.matedCS), own = data.instances.find((i) => i.id === id), at = placeIn(w);
    if (own) return meshes.has(id) ? [{ id, part: meshes.get(id)!, pose: own.pose, cs }] : [];
    if (!at) return [];
    return data.instances.filter((i) => i.id.startsWith(`${id}/`) && meshes.has(i.id)).slice(0, 60).map((i) => {
      const to = compose(inverse(i.pose), at);
      return { id: i.id, part: meshes.get(i.id)!, pose: i.pose, cs: { o: apply(to, cs.o), x: quatRotate(to.q, cs.x), z: quatRotate(to.q, cs.z) } };
    });
  };
  const unsure: string[] = [];
  mating = true;
  const mate = (f: Json, name: string) => {
    const d = f.featureData ?? {}, type = MATES[d.mateType], sides: Json[] = d.matedEntities ?? [], held = sides.filter((s) => s.matedOccurrence?.length);
    if (!type) return say(name, `is a ${String(d.mateType).toLowerCase().replaceAll('_', ' ')} mate, which can’t be brought over yet. Its parts are where they were`, 'error');
    if (held.length < 2) {
      const id = held.length ? ids.get(way(held[0].matedOccurrence)) : undefined;
      if (type !== 'fastened' || !id || f.suppressed) return say(name, 'is on the assembly’s origin, and a mate here needs two parts. It was left out', 'error');
      fix(id);
      return say(name, 'fastened its part to the assembly’s origin. Here the part is fixed');
    }
    const [as, bs] = held.map(ends);
    if (!as.length || !bs.length) return say(name, 'was left out, as one of its parts isn’t here', 'error');
    const read = limitsOf(d);
    let made = null as Join | null;
    for (const a of as) for (const b of bs) if (a.id !== b.id && !(made && 'mate' in made)) { const got = join(type, a, b, read.limits); if (!made || 'mate' in got) made = got; }
    if (!made || 'why' in made) {
      if (type !== 'fastened' || f.suppressed) return say(name, `was left out: ${made?.why ?? 'both its sides are on one part'}. Its parts are where they were`, 'error');
      group(name, [as[0].id, bs[0].id]);
      return say(name, 'became a group of its two parts, as there’s no face or edge here where it was');
    }
    if (made.note) say(name, made.note);
    if (made.unsure) unsure.push(name);
    if (read.cone) say(name, 'limits how far a ball tilts, which a mate here can’t');
    const id = next('m');
    data.mates.push({ id, name: named(name), ...made.mate, suppressed: !!f.suppressed });
    mates.set(f.id, { id, sense: made.sense, type });
  };
  const relation = (f: Json, name: string) => {
    const d = f.featureData ?? {}, type = RELATIONS[d.relationType];
    const found = (d.mates ?? []).map((m: Json) => {
      const sub = m.occurrence?.length ? ids.get(way(m.occurrence)) : undefined, inner = sub && subs.get(sub)?.made.mates.get(m.featureId);
      return inner ? { ...inner, id: `${sub}/${inner.id}` } : mates.get(m.featureId);
    });
    let [first, second] = type === 'screw' ? [found[0], found[0]] : found;
    if (!type || !first || !second) return say(name, 'couples mates that aren’t all here, and was left out', 'error');
    // The side that turns comes first here.
    if (type === 'rack' && first.type === 'slider') [first, second] = [second, first];
    const plain = type === 'gear' || type === 'linear', size = Math.abs(plain ? Number(d.relationRatio) : Number(d.relationLength) * 1000);
    if (!(size > 0)) return say(name, 'has no ratio that can be read, and was left out', 'error');
    const reverse = !!d.reverseDirection !== (type !== 'screw' && first.sense !== second.sense);
    (data.relations ??= []).push({ id: next('k'), name: named(name), type, first: first.id, second: second.id, ...(plain ? { ratio: size } : { perTurn: size }), reverse, suppressed: !!f.suppressed });
    say(name, 'was brought over. Check its ratio and which way it goes');
  };

  const listed: Json[] = root.features ?? [];
  for (const f of listed) {
    const name = f.featureData?.name || f.id;
    if (f.featureType === 'mate') mate(f, name);
    else if (f.featureType === 'mateGroup') {
      if (f.suppressed) say(name, 'is a suppressed group and was left out', null);
      else group(name, (f.featureData?.occurrences ?? []).flatMap((x: Json) => { const id = ids.get(way(x.occurrence ?? [])); return id ? holders(id) : []; }));
    } else if (f.featureType !== 'mateRelation' && f.featureType !== 'mateConnector') say(name, `is a kind of feature that can’t be brought over yet, ${f.featureType}`, 'error');
  }
  if (unsure.length) say(unsure.join(', '), `${unsure.length === 1 ? 'has limits' : 'have limits'}. Check which way they turn, as Onshape doesn’t say from which side it counts`);
  // A relation can come before its mates in the list.
  for (const f of listed) if (f.featureType === 'mateRelation') relation(f, f.featureData?.name || f.id);
  for (const p of root.patterns ?? []) {
    if (p.suppressed) continue;
    const name = p.name || 'Pattern';
    for (const [seed, copies] of Object.entries((p.seedToPatternInstances ?? {}) as Record<string, string[]>)) group(name, [seed, ...copies].flatMap((x) => { const id = ids.get(x); return id ? holders(id) : []; }));
    say(name, 'came as its copies, held together. Their number and distance can’t be changed at once');
  }

  // Each mate holds by itself. Together they have to as well, right where everything is.
  const live = data.mates.filter((m) => !m.suppressed && meshes.has(m.a) && meshes.has(m.b));
  if (live.length && data.instances.length <= 400) {
    const bodies = data.instances.filter((i) => meshes.has(i.id)).map((i) => ({ id: i.id, pose: i.pose, fixed: i.fixed, center: meshes.get(i.id)!.center, size: meshes.get(i.id)!.size }));
    const held = solve(bodies, live.map((m) => ({ ...m, fa: m.ca.frame, fb: m.cb.frame, offset: m.back && m.offset?.z ? { ...m.offset, z: -m.offset.z } : m.offset })), { quick: true });
    for (const x of held.failed) {
      const m = data.mates.find((y) => y.id === x.mate && !y.id.includes('/'));
      if (m) { m.suppressed = true; say(m.name, 'can’t hold together with the other mates here, and was suppressed', 'error'); }
    }
  }
  // Many are left out for one and the same reason.
  const left = new Map<string, string[]>();
  for (const n of notes) if (n.what.startsWith('wasn’t placed')) left.set(n.what, [...(left.get(n.what) ?? []), n.feature]);
  const told = [...left].map(([what, of]): Note => (of.length === 1 ? { feature: of[0], what } : { feature: `${of.slice(0, 4).join(', ')}${of.length > 4 ? ` and ${of.length - 4} more` : ''}`, what: what.replace('wasn’t placed, as it ', 'weren’t placed, as each ').replace('wasn’t', 'weren’t').replace('which makes it,', 'which makes them,') }));
  notes.splice(0, notes.length, ...told, ...notes.filter((n) => !n.what.startsWith('wasn’t placed')));
  const wanted = [...all].filter(([w, i]) => i.type !== 'Assembly' && i.type !== 'Feature' && i.status !== 'DeletedElement' && !w.split('\n').some((_, k, l) => all.get(way(l.slice(0, k + 1)))?.suppressed));
  if (faults.length) data.onshape = { faults };
  return { data, ids, mates, notes, parts: wanted.length, placed: wanted.filter(([w]) => ids.has(w)).length };
}
