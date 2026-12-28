/**
 * How each kind of promise is found out. A new kind is an entry in KINDS here, with its name in model.ts, its fields in
 * the dialog and in tools.json: whatever it needs, it asks of the World, so that `what_if` can try it on other parts.
 */
import { placedUses, type Use } from './place';
import { boxGap, fineTreeOf, gapBetween, mayBeInside, treeOf } from '../assembly/gap';
import { parseAssembly, type AssemblyData, type InstanceData, type JointValue } from '../assembly/model';
import type { PartMesh, StudioParts } from '../assembly/parts';
import { apply, MATE_LIMITS, poseFrom, type Pose } from '../assembly/solver';
import { asm, everything, mateFailures, partOf, suppose } from '../assembly/store';
import type { Engine } from '../engine/client';
import { jointWay, positionWay, sweep, type Way } from '../assembly/travel';
import { densityOf, gramsOf, hasMass } from '../features/mass';
import { thinnestOf } from '../print/check';
import { measure } from '../features/measure';
import { edgesPicked } from '../features/refs';
import type { EdgeInfo, FaceInfo, HoleInfo } from '../store/doc';
import { tidyError } from '../store/doc';
import { activeTabId, tabById } from '../store/tabs';
import { evaluate, workOut, type Shared } from '../store/variables';
import { quatRotate, type V3 } from '../viewport/math';
import { overlaps, pairsApart, pairsShare, volumesOf } from './kernel';
import { amount, judge, limitWords, num, past, room, type Between, type CheckData, type CheckKind, type Verdict } from './model';

/** The document, as it is or as it might be. `over` says that the answer isn't wanted any more. */
export interface World {
  /** A Part Studio's or an assembly's text. */
  text(tab: string): string;
  studio(tab: string): Promise<StudioParts>;
  shared: Shared[];
  over(): boolean;
  /** Says so at once, for what can be ended in the middle. */
  signal?: AbortSignal;
  /** An engine to ask about assemblies, whose own document doesn't matter. */
  kernel(): Pick<Engine, 'assembly'>;
  /** Not as it is, so nothing can be moved along its way. */
  supposed?: boolean;
  stands?: Map<string, Promise<Stand>>;
}
/** The answer isn't wanted any more. */
export class Stopped extends Error {}
/** It can't be looked at as things are, though it could be. */
export class NotNow extends Error {}
/** Why it can't be told. */
export class Unsure extends Error {}

const breathe = () => new Promise((r) => setTimeout(r));
const goOn = (w: World) => { if (w.over()) throw new Stopped(); };

type LimitOf = (v: number | string | null | undefined) => number | null;
/** What the expressions in a check come to, by the Part Studio's own variables and the shared ones. */
export async function limitsFor(w: World, tab: string, c: CheckData): Promise<LimitOf> {
  const typed = [c.least, c.most, ...(c.box ?? []), ...(c.over?.mate ? [c.over.from, c.over.to] : [])].filter((v) => typeof v === 'string') as string[];
  if (!typed.length) return (v) => (typeof v === 'number' ? v : null);
  let list = w.shared;
  if (tabById(tab)?.kind === 'part-studio') {
    const own = JSON.parse(w.text(tab)).parameters ?? [];
    const now = await evaluate(own);
    list = [...own.map((p: any) => ({ ...p, now: now.get(p.name)! })), ...w.shared.filter((v) => !own.some((p: any) => p.name === v.name))];
  }
  const found = await workOut(typed, list);
  return (v) => {
    if (typeof v !== 'string') return v ?? null;
    const x = found.get(v);
    if (typeof x !== 'number') throw new Unsure(`Its limit “${v}” can’t be worked out. ${(x?.why ?? '').replace(/^(\S+) isn’t a shared variable\.$/, 'There’s no variable $1.')}`);
    return x;
  };
}

/** A Part Studio's parts, if they can be gone by. */
async function solidStudio(w: World, tab: string): Promise<StudioParts> {
  const s = await w.studio(tab);
  goOn(w);
  if (s.error) throw new Unsure(`${tabById(tab)?.name ?? 'The Part Studio'} couldn’t be read. ${tidyError(s.error)}`);
  if (s.failed) throw new Unsure(`${tabById(tab)?.name ?? 'The Part Studio'} isn’t built to the end. ${tidyError(s.failed)}`);
  return s;
}
function partsFor(s: StudioParts, c: CheckData): PartMesh[] {
  const parts = c.body === undefined ? s.parts.filter((p) => !p.sheet) : s.parts.filter((p) => p.kernel === c.body);
  if (!parts.length) throw new Unsure(c.body === undefined ? 'There are no parts yet.' : 'The part it’s about is gone.');
  return parts;
}

const say = (v: Between, unit: string, least: number | null, most: number | null, slack: number): Verdict => {
  const state = judge(v, least, most, slack), now = amount(v, unit), need = limitWords(least, most, unit);
  return { state, now, value: v, room: room(v, least, most), ...(state === 'broken' ? { by: past(v, least, most) } : {}), ...(state === 'holds' ? {} : { why: state === 'broken' ? `It’s ${now}, and has to be ${need}.` : `It’s ${now}, which is too rough to tell if it’s ${need}.` }) };
};

/** The faces and edges a measure is about, found again by their names, or what's gone. */
export function findThings(things: CheckData['things'], parts: PartMesh[]): { faces: FaceInfo[]; edges: EdgeInfo[]; gone: string | null } {
  const faces: FaceInfo[] = [], edges: EdgeInfo[] = [];
  const allFaces = parts.flatMap((p) => p.faces).filter(Boolean), allEdges = parts.flatMap((p) => p.edges).filter(Boolean);
  let gone: string | null = null;
  for (const t of things ?? []) {
    if ('face' in t) {
      const f = allFaces.find((x) => x.key === t.face);
      if (f) faces.push(f);
      else gone = 'A face it’s about is gone.';
    } else {
      const found = edgesPicked(t.edge, allEdges);
      if (found.length === 1) edges.push(allEdges[found[0]]);
      else gone = found.length ? 'An edge it’s about is now several.' : 'An edge it’s about is gone.';
    }
  }
  return { faces, edges, gone };
}
/** Which of a measurement's rows is meant if it isn't said: a round thing's diameter, and otherwise the first. */
export const chosenRow = <T extends { label: string }>(rows: T[], what?: string): T | undefined => (what === undefined ? rows.find((r) => r.label === 'Diameter') ?? rows[0] : rows.find((r) => r.label === what));

/**
 * How far parts reach along each axis. Their meshes' corners are on them, so they reach that far at least, and a round
 * face at most as far past as its triangles stand off it. One round about an axis goes no further than its radius.
 */
export function reach(parts: PartMesh[]): { least: number[]; most: number[] } {
  const inner = [[Infinity, Infinity, Infinity], [-Infinity, -Infinity, -Infinity]], outer = [[Infinity, Infinity, Infinity], [-Infinity, -Infinity, -Infinity]];
  for (const p of parts) {
    for (let t = 0; t < p.indices.length; t += 3) {
      const v = [p.indices[t], p.indices[t + 1], p.indices[t + 2]], f = p.faces[p.faceIds[v[0]]];
      let off = 0;
      for (let k = 0; k < 3; k++) {
        const a = v[k] * 3, b = v[(k + 1) % 3] * 3;
        const turn = [0, 1, 2].map((i) => p.normals[b + i] - p.normals[a + i]);
        if (Math.hypot(...turn) > 1e-3) off = Math.max(off, (Math.abs([0, 1, 2].reduce((s, i) => s + (p.positions[b + i] - p.positions[a + i]) * turn[i], 0)) / 8) * 1.5);
      }
      const round = off && f?.radius && f.axis && (f.surface === 'cylinder' || f.surface === 'sphere') ? f : null;
      for (let i = 0; i < 3; i++) {
        const xs = v.map((n) => p.positions[n * 3 + i]), lo = Math.min(...xs), hi = Math.max(...xs);
        inner[0][i] = Math.min(inner[0][i], lo);
        inner[1][i] = Math.max(inner[1][i], hi);
        const by = off * Math.min(1, Math.max(...v.map((n) => Math.abs(p.normals[n * 3 + i]))) + off / Math.max(p.size, off));
        let [from, to] = [lo - by, hi + by];
        if (round && (round.surface === 'sphere' || Math.abs(round.axis!.direction[i]) < 1e-9)) {
          from = Math.min(lo, Math.max(from, round.axis!.point[i] - round.radius!));
          to = Math.max(hi, Math.min(to, round.axis!.point[i] + round.radius!));
        }
        outer[0][i] = Math.min(outer[0][i], from);
        outer[1][i] = Math.max(outer[1][i], to);
      }
    }
  }
  return { least: [0, 1, 2].map((i) => inner[1][i] - inner[0][i]), most: [0, 1, 2].map((i) => outer[1][i] - outer[0][i]) };
}

// Assemblies

/** An assembly with its parts where its mates put them, hidden ones too, as a promise is about all of it. */
export interface Stand { data: AssemblyData; partOf: (i: InstanceData) => PartMesh | undefined; names: Map<string, string>; holesOf: (tab: string) => HoleInfo[] | undefined; wrong: string | null; gone: string[]; /** What can't hold, by the mate's, group's, relation's or pattern's id. */ failures: Map<string, string> }
export function standOf(w: World, tab: string): Promise<Stand> {
  w.stands ??= new Map();
  let s = w.stands.get(tab);
  if (!s) w.stands.set(tab, (s = stand(w, tab)));
  return s;
}
async function stand(w: World, tab: string): Promise<Stand> {
  const data = parseAssembly(w.text(tab)), studios = new Map<string, StudioParts>();
  let wrong: string | null = null;
  for (const id of new Set(data.instances.map((i) => i.tab))) {
    if (!tabById(id)) continue;
    studios.set(id, await w.studio(id));
    goOn(w);
  }
  for (const i of data.instances) i.hidden = false;
  const partOf = (i: InstanceData) => studios.get(i.tab)?.parts.find((p) => p.body === i.body);
  const { failures, patterns, gone, names, brought } = await suppose(data, partOf, w.shared);
  for (const [id, s] of brought) studios.set(id, s);
  for (const [id, s] of studios) if (s.failed || s.error) wrong ??= `${tabById(id)?.name} isn’t built to the end. ${tidyError(s.failed ?? s.error ?? '')}`;
  for (const [id, why] of failures) wrong ??= `${everything(data).find((m) => m.id === id)?.name ?? id} can’t hold, so the parts may not be where they should. ${why}`;
  return { data, partOf, names, holesOf: (id) => studios.get(id)?.holes, wrong, gone, failures: new Map([...failures, ...patterns]) };
}
/** A verdict that holds only holds if the parts are where they should be. */
const unless = (wrong: string | null, v: Verdict): Verdict => (wrong && v.state === 'holds' ? { ...v, state: 'unsure', why: wrong } : v);

const jointWords = (s: Stand, joints: Record<string, JointValue>) => {
  const list = Object.entries(joints).flatMap(([id, v]) => Object.entries(v).map(([k, x]) => `${s.data.mates.find((m) => m.id === id)?.name ?? id} at ${num(x)}${k === 'turn' ? '°' : ' mm'}`));
  return `${list.slice(0, 2).join(', ')}${list.length > 2 ? ', …' : ''}`;
};

/** Whether the open assembly has come to where this one stands, with the same numbers in its mates. */
function asStands(s: Stand) {
  const numbers = (d: AssemblyData) => JSON.stringify([d.instances.map((i) => i.id), d.mates.map((m) => [m.id, m.type, m.suppressed, m.flip, m.back, m.quarter, m.offset, m.limits]), (d.relations ?? []).map((r) => [r.id, r.suppressed, r.ratio, r.teeth, r.radius, r.perTurn]), (d.positions ?? []).map((p) => [p.id, p.joints])]);
  return numbers(asm()) === numbers(s.data) && asm().instances.every((i, n) => {
    const a = i.pose, b = s.data.instances[n].pose;
    return partOf(i) === s.partOf(i) && a.p.every((v, k) => Math.abs(v - b.p[k]) < 1e-3) && Math.abs(a.q.reduce((t, v, k) => t + v * b.q[k], 0)) > 1 - 1e-9;
  });
}

/** The places a travel goes through. It's worked out with the solver of the open assembly, so only for that one. */
async function wayOf(w: World, tab: string, s: Stand, c: CheckData, limit: LimitOf): Promise<Way | null> {
  const o = c.over;
  if (!o) return null;
  if (w.supposed) throw new NotNow('A travel can’t be looked at beforehand.');
  if (activeTabId() !== tab) throw new NotNow(`Open ${tabById(tab)?.name} to have it checked, as parts are moved for it.`);
  if (s.wrong) throw new Unsure(s.wrong);
  // The open assembly may still be on its way to where a change puts it.
  if (!asStands(s)) throw new Stopped();
  let way: Way | string;
  if (!o.mate) {
    const at = [o.from, o.to].map((id) => asm().positions?.find((p) => p.id === id));
    if (!at[0] || !at[1]) throw new Unsure('A position it goes between is gone.');
    way = await positionWay(at[0], at[1], o.places);
  } else {
    const m = asm().mates.find((x) => x.id === o.mate);
    if (!m) throw new Unsure('The joint it goes along is gone.');
    if (!MATE_LIMITS[m.type]?.includes(o.along)) throw new Unsure(`${m.name} doesn’t ${o.along === 'turn' ? 'turn' : 'slide'} any more.`);
    if (m.suppressed || mateFailures().has(m.id)) throw new Unsure(`${m.name} isn’t holding, so it can’t be moved.`);
    const range = m.limits?.[o.along] ?? [null, null];
    const [from, to] = [limit(o.from) ?? range[0], limit(o.to) ?? range[1]];
    if (from === null || to === null) throw new Unsure(`${m.name} has no ${from === null ? 'least' : 'most'} ${o.along}, so say ${from === null ? 'from' : 'to'} where.`);
    for (const v of [from, to]) if ((range[0] !== null && v < range[0] - 1e-6) || (range[1] !== null && v > range[1] + 1e-6)) throw new Unsure(`${num(v)}${o.along === 'turn' ? '°' : ' mm'} is past the limits of ${m.name}.`);
    way = await jointWay(m, o.along, from, to, o.places);
  }
  goOn(w);
  if (typeof way === 'string') throw new Unsure(way);
  return way;
}

/** Parts in each other are further from holding the more they share, and further than any gap that's too small. */
const inside = (volume: number) => 1 + Math.min(1, Math.log1p(volume) / 20);
/** Gaps and walls this much too small are only rounding. */
const HAIR = 1e-4;
/** So many pairs at most are measured exactly for a gap. */
const EXACT = 24;

async function gapVerdict(w: World, tab: string, c: CheckData, limit: LimitOf): Promise<Verdict> {
  const least = limit(c.least), most = limit(c.most), s = await standOf(w, tab);
  const sides = [c.a ?? [], c.b ?? []].map((ids) => ids.map((id) => {
    if (!s.names.has(id) || s.gone.includes(id)) throw new Unsure(`A part it’s about is gone${s.names.has(id) ? `: ${s.names.get(id)}` : ''}.`);
    return id;
  }));
  const way = await wayOf(w, tab, s, c, limit);
  const total = way?.places.length ?? 1;
  let near: { gap: Between; pair: [Use, Use]; place: number } | null = null, floor = Infinity, last = performance.now();
  const doubts: { pair: [Use, Use]; place: number }[] = [], seen: { gap: Between; pair: [Use, Use]; place: number }[] = [];
  for (let place = 0; place < total; place++) {
    const uses = placedUses(s, way?.places[place].poses);
    const [a, b] = sides.map((ids) => uses.filter((u) => ids.includes(u.instance)));
    for (const x of a) for (const y of b) {
      if (x.id === y.id) continue;
      if (x.mesh.sheet || y.mesh.sheet) throw new Unsure('A surface has no inside, so a gap to it isn’t told.');
      if (performance.now() - last > 12) { await breathe(); goOn(w); last = performance.now(); }
      const from = poseFrom(x.pose, y.pose), below = near?.gap.most ?? Infinity;
      if (boxGap(x.mesh, y.mesh, from) - treeOf(x.mesh).nodeUnder[0] - treeOf(y.mesh).nodeUnder[0] > below) continue;
      let g = gapBetween(treeOf(x.mesh), treeOf(y.mesh), from, below), apart = g.least > 0 && !mayBeInside(treeOf(x.mesh), treeOf(y.mesh), from);
      // The meshes on screen can't tell on which side of the limit it is, so finer ones say.
      if (!apart || [least, most].some((l) => l !== null && l !== undefined && g.least < l && g.most >= l)) {
        const c = fineTreeOf(x.mesh), d = fineTreeOf(y.mesh), f = gapBetween(c, d, from, Math.min(Math.max(g.most, 1e-3) * 1.01, below));
        g = { least: Math.max(g.least, Math.min(f.least, g.most)), most: Math.min(g.most, f.most) };
        apart ||= f.least > 0 && !mayBeInside(c, d, from);
      }
      seen.push({ gap: g, pair: [x, y], place });
      if (apart) {
        floor = Math.min(floor, g.least);
        if (g.most < below) near = { gap: g, pair: [x, y], place };
      } else {
        doubts.push({ pair: [x, y], place });
        floor = Math.min(floor, g.least);
        if (g.most < below) near = { gap: g, pair: [x, y], place };
      }
    }
  }
  if (!near) throw new Unsure('There’s nothing to measure between.');
  let found = near as { gap: Between; pair: [Use, Use]; place: number };
  const where = (pair: [Use, Use], place: number) => ({ instances: [...new Set(pair.map((u) => u.instance))], ...(way ? { at: jointWords(s, way.places[place].joints), poses: way.places[place].poses } : {}) });
  // Where their meshes touch, or one may be in the other, the kernel says whether they share any room. All of them are
  // asked about, as a part deep inside another is nowhere near its surface.
  for (let i = 0; i < doubts.length; i += 12) {
    const some = doubts.slice(i, i + 12), r = await pairsShare(w, some.map((d) => d.pair));
    goOn(w);
    for (const [n, x] of r) {
      const d = some[n], on = way ? `, with ${jointWords(s, way.places[d.place].joints)}` : '';
      if ('why' in x) return { state: 'unsure', why: `${d.pair[0].name} and ${d.pair[1].name} may run into each other${on}: ${x.why}`, ...where(d.pair, d.place) };
      if (x.volume > (x.off_by ?? 0)) return { state: 'broken', now: '0 mm', value: { least: 0, most: 0 }, by: inside(x.volume), why: `${d.pair[0].name} and ${d.pair[1].name} run into each other${on}.`, ...where(d.pair, d.place) };
      floor = 0;
    }
  }
  let gap: Between = { least: Math.max(0, Math.min(floor, found.gap.most)), most: found.gap.most };
  // The kernel measures those that could be the nearest exactly. Of a great many only the first, and the meshes stand for the rest.
  const could = seen.filter((x) => x.gap.least <= gap.most).sort((x, y) => x.gap.most - y.gap.most), few = could.slice(0, EXACT);
  const told = await pairsApart(w, few.map((x) => x.pair));
  goOn(w);
  if (told.every((x) => x)) {
    // Where it only knows bounds, the meshes' may be closer.
    const both = (t: Between | null, g: Between): Between => (t ? { least: Math.min(t.most, Math.max(t.least, g.least)), most: t.most } : g);
    const all = could.map((x, i) => ({ ...x, gap: both(told[i], x.gap) }));
    found = all.reduce((m, x) => (x.gap.most < m.gap.most ? x : m));
    gap = { least: Math.min(...all.map((x) => x.gap.least)), most: found.gap.most };
  }
  const v = say(gap, ' mm', least, most, HAIR), at = where(found.pair, found.place);
  const who = `${found.pair[0].name} and ${found.pair[1].name}`;
  if (v.why) v.why = `${v.why.replace(/^It’s/, `Between ${who} it’s`)}${at.at ? ` That’s with ${at.at}.` : ''}`;
  return unless(s.wrong, { ...v, ...at });
}

async function collisionVerdict(w: World, tab: string, c: CheckData, limit: LimitOf): Promise<Verdict> {
  const s = await standOf(w, tab);
  if (!s.data.instances.length) throw new Unsure('There are no parts yet.');
  const may = new Set((c.except ?? []).map((p) => [...p].sort().join()));
  const counts = (pair: string[]) => !may.has([...pair].sort().join());
  const way = await wayOf(w, tab, s, c, limit);
  const hits: { names: string; instances: string[]; volume: number; place?: number }[] = [], doubts: string[] = [];
  // A surface has no inside, so nothing can be in the same place as one.
  const r = await overlaps(w, placedUses(s).filter((u) => !u.mesh.sheet));
  for (const x of r.found) {
    const names = `${x.a.name} and ${x.b.name}`, instances = [x.a.instance, x.b.instance];
    if (!counts(instances)) continue;
    if (x.volume > (x.off_by ?? 0)) hits.push({ names, instances, volume: x.volume });
    else doubts.push(`${names} may only touch: they share ${num(x.volume)} ± ${num(x.off_by ?? 0)} mm³.`);
  }
  for (const x of r.unknown) if (counts([x.a.instance, x.b.instance])) doubts.push(`${x.a.name} and ${x.b.name} couldn’t be checked: ${x.why}`);
  let threaded = r.threaded;
  if (way) {
    goOn(w);
    const t = await sweep(way, w.over);
    goOn(w);
    threaded = Math.max(threaded, t.threaded);
    for (const x of t.clashes) {
      if (!counts(x.instances)) continue;
      if (x.volume > (x.offBy ?? 0)) hits.push({ names: `${x.a} and ${x.b}`, instances: x.instances, volume: x.volume, place: x.place });
      else doubts.push(`${x.a} and ${x.b} may only touch on the way.`);
    }
    for (const x of t.unsure) if (counts(x.instances)) doubts.push(`${x.a} and ${x.b} couldn’t be checked everywhere on the way: ${x.why}`);
    if (t.checked < way.places.length) doubts.push(`Only ${t.checked} of ${way.places.length} places were checked.`);
    if (asm().instances.some((i) => i.hidden)) doubts.push('Hidden parts aren’t looked at on the way. Show them to have it checked.');
  }
  const note = threaded ? { note: threaded === 1 ? 'One screw in its thread isn’t counted.' : `${threaded} screws in their threads aren’t counted.` } : {};
  if (hits.length) {
    const worst = hits.reduce((a, b) => (b.volume > a.volume ? b : a)), pairs = [...new Map(hits.map((h) => [[...h.instances].sort().join(), h.instances as [string, string]])).values()];
    const at = way && worst.place !== undefined ? { at: jointWords(s, way.places[worst.place].joints), poses: way.places[worst.place].poses } : {};
    return { state: 'broken', by: inside(hits.reduce((t, h) => t + h.volume, 0)), now: pairs.length === 1 ? '1 pair' : `${pairs.length} pairs`, why: `${worst.names} run into each other, by ${num(worst.volume)} mm³${at.at ? `, with ${at.at}` : ''}.${pairs.length > 1 ? ` So ${pairs.length === 2 ? 'does another pair' : `do ${pairs.length - 1} other pairs`}.` : ''}`, instances: [...new Set(worst.instances)], pairs, ...note, ...at };
  }
  if (doubts.length) return { state: 'unsure', why: `${doubts[0]}${doubts.length > 1 ? ` And ${doubts.length - 1} more like it.` : ''}`, ...note };
  if (s.gone.length) return { state: 'unsure', why: `The part of ${s.names.get(s.gone[0])} is gone, so it wasn’t looked at.` };
  return unless(s.wrong, { state: 'holds', now: 'none', ...note });
}

/** The parts it's about with their volumes, how far off those are together, and why an assembly's may not all be right. */
async function weighed(w: World, tab: string, c: CheckData): Promise<{ parts: { mesh: PartMesh; volume: number }[]; roughly: number; wrong: string | null }> {
  if (tabById(tab)?.kind === 'assembly') {
    const s = await standOf(w, tab), uses = placedUses(s).filter((u) => !u.mesh.sheet), volumes = await volumesOf(w, uses);
    if (s.gone.length) throw new Unsure(`The part of ${s.names.get(s.gone[0])} is gone.`);
    return { parts: uses.map((u, i) => ({ mesh: u.mesh, volume: volumes[i] })), roughly: 0, wrong: s.wrong };
  }
  const s = await solidStudio(w, tab);
  return { parts: partsFor(s, c).map((mesh) => ({ mesh, volume: s.volumes?.[mesh.kernel] ?? NaN })), roughly: s.roughly ?? 0, wrong: null };
}
/** The parts it's about, an assembly's where they stand. */
async function placedMeshes(w: World, tab: string, c: CheckData): Promise<PartMesh[]> {
  if (tabById(tab)?.kind !== 'assembly') return partsFor(await solidStudio(w, tab), c);
  const s = await standOf(w, tab);
  if (s.gone.length) throw new Unsure(`The part of ${s.names.get(s.gone[0])} is gone.`);
  if (s.wrong) throw new Unsure(s.wrong);
  const uses = placedUses(s).filter((u) => !u.mesh.sheet);
  if (!uses.length) throw new Unsure('There are no parts yet.');
  return uses.map(({ mesh, pose }) => {
    const turned = (from: Float32Array, move: boolean) => {
      const out = new Float32Array(from.length);
      for (let i = 0; i < from.length; i += 3) {
        const p: V3 = [from[i], from[i + 1], from[i + 2]];
        out.set(move ? apply(pose, p) : quatRotate(pose.q, p), i);
      }
      return out;
    };
    // Its round faces' axes are where the part was drawn.
    return { ...mesh, positions: turned(mesh.positions, true), normals: turned(mesh.normals, false), faces: [] };
  });
}

interface Kind { run: (w: World, tab: string, c: CheckData, limit: LimitOf) => Promise<Verdict> }
export const KINDS: Record<CheckKind, Kind> = {
  measure: {
    async run(w, tab, c, limit) {
      const least = limit(c.least), most = limit(c.most), { faces, edges, gone } = findThings(c.things, (await solidStudio(w, tab)).parts);
      if (gone) throw new Unsure(gone);
      const rows = measure(faces, edges).rows, row = chosenRow(rows, c.what);
      if (!row) throw new Unsure(`There’s no ${(c.what ?? 'measurement').toLowerCase()} to tell of them any more${rows.length ? `, only ${rows.map((r) => r.label.toLowerCase()).join(', ')}` : ''}.`);
      return say({ least: row.now, most: row.now }, row.unit, least, most, 1e-6 * Math.max(1, Math.abs(row.now)));
    },
  },
  size: {
    async run(w, tab, c, limit) {
      const box = (c.box ?? []).map(limit), size = reach(await placedMeshes(w, tab, c)), sizes = [0, 1, 2].map((i) => ({ least: size.least[i], most: size.most[i] }));
      const each = [0, 1, 2].filter((i) => (box[i] ?? null) !== null).map((i) => ({ i, v: sizes[i], state: judge(sizes[i], null, box[i], HAIR) }));
      const now = `${size.most.map(num).join(' × ')} mm`, bad = each.find((e) => e.state === 'broken') ?? each.find((e) => e.state === 'unsure');
      const left = Math.min(...each.map((e) => room(e.v, null, box[e.i])));
      if (!bad) return { state: 'holds', now, sizes, room: left };
      const is = `Along ${'XYZ'[bad.i]} it’s ${amount(bad.v, ' mm')}`;
      return { state: bad.state, now, sizes, room: left, ...(bad.state === 'broken' ? { by: -left } : {}), why: bad.state === 'broken' ? `${is}, and has to be at most ${num(box[bad.i]!)} mm.` : `${is}, which is too rough to tell if it’s at most ${num(box[bad.i]!)} mm.` };
    },
  },
  volume: {
    async run(w, tab, c, limit) {
      const { parts, roughly: off } = await weighed(w, tab, c), v = parts.reduce((t, p) => t + p.volume, 0);
      return say({ least: v - off, most: v + off }, ' mm³', limit(c.least), limit(c.most), 1e-6 * Math.max(1, v));
    },
  },
  mass: {
    async run(w, tab, c, limit) {
      const least = limit(c.least), most = limit(c.most), { parts, roughly, wrong } = await weighed(w, tab, c);
      const off = roughly * Math.max(0, ...parts.map((p) => densityOf(p.mesh) ?? 0)) * 1e-3;
      if (!parts.length) throw new Unsure('There are no parts yet.');
      const grams = parts.reduce((t, p) => t + (gramsOf(p.mesh, p.volume) ?? 0), 0), bare = parts.find((p) => !hasMass(p.mesh));
      const v = say({ least: grams - off, most: grams + off }, ' g', least, most, 1e-6 * Math.max(1, grams));
      // Parts with no material and no mass of their own only add to it.
      if (bare && !(v.state === 'broken' && most !== null && grams - off > most)) throw new Unsure(`${bare.mesh.label} has no material, so what it weighs isn’t known.`);
      return unless(wrong, v);
    },
  },
  wall: {
    async run(w, tab, c, limit) {
      const least = limit(c.least)!, parts = partsFor(await solidStudio(w, tab), c);
      let v: Verdict | null = null, span = 0;
      for (const p of parts) {
        const t = await thinnestOf(p, least, w.signal), who = parts.length > 1 ? `${p.label}’s thinnest wall` : 'The thinnest wall';
        goOn(w);
        if (!t.at || !Number.isFinite(t.most)) throw new Unsure(`${p.label} has no wall that could be measured.`);
        span = Math.max(span, t.span);
        const at = `, at ${t.at.from.map((x) => num(Math.round(x * 10) / 10)).join(', ')}`;
        const one = say(t, ' mm', least, null, HAIR);
        if (t.at.runsOut) one.why = `${parts.length > 1 ? p.label : 'The part'} runs out to a sharp edge${at}, and walls have to be ${limitWords(least, null, ' mm')}.`;
        else if (one.why) one.why = one.why.replace(/^It’s [^,]*/, `${who} is ${one.now}${at}`);
        // A ray through a gap in the mesh could miss a thinner one.
        const sure: Verdict = !t.closed && one.state === 'holds' ? { ...one, state: 'unsure', why: `${p.label} isn’t drawn closed, so a thinner wall could be missed.` } : one;
        // A tip isn't a wall, but it's as hard to print, so it's never passed over in silence.
        const tip = sure.state === 'holds' && c.tips !== 'any' ? t.tips.filter((x) => x.width - x.offBy < least - HAIR) : [];
        if (tip.length) {
          const x = tip[0], more = tip.length > 1 ? `, the narrowest of ${tip.length}` : '';
          sure.state = 'unsure';
          sure.why = `The walls hold, but ${parts.length > 1 ? `${p.label} has` : 'there’s'} a tip only ${num(x.width)} mm wide at ${x.from.map((v) => num(Math.round(v * 10) / 10)).join(', ')}${more}. Say that tips don’t matter if that’s fine.`;
        }
        const rank = { broken: 0, unsure: 1, holds: 2 };
        if (!v || rank[sure.state] < rank[v.state] || (sure.state === v.state && parseFloat(sure.now!) < parseFloat(v.now!))) v = sure;
      }
      return { ...v!, note: `${c.tips === 'any' ? 'Narrow tips, as of teeth, are left out. ' : ''}A thin spot less than ${num(Math.round(span * 100) / 100)} mm across could be missed.` };
    },
  },
  gap: { run: gapVerdict },
  collisions: { run: collisionVerdict },
};

export async function findOut(w: World, tab: string, c: CheckData): Promise<Verdict> {
  try {
    return await KINDS[c.kind].run(w, tab, c, await limitsFor(w, tab, c));
  } catch (e) {
    if (w.over()) throw new Stopped();
    if (e instanceof Stopped || e instanceof NotNow) throw e;
    return { state: 'unsure', why: e instanceof Unsure ? e.message : `It couldn’t be checked. ${(e as Error).message}` };
  }
}
