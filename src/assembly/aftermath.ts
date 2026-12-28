import type { AssemblyData, ConnectorRef, InstanceData } from './model';
import type { PartMesh, StudioParts } from './parts';
import { compose, inverse } from './extras';
import { apply, poseFrom, type Pose } from './solver';
import { pairsShare, type Asker } from '../checks/kernel';
import { placedUses, type Use } from '../checks/place';
import { isInner, topOf } from './sub';
import { bearingFor, chainsOf, mouthOf, suggest, type Chain } from '../standard/site';
import { standardOf } from '../standard/parts';
import { sizeTrouble, sizeWords } from '../standard/sized';
import { isScrew, sizesOf, TABLES, THREADS, type StandardSpec } from '../standard/tables';
import type { Engine } from '../engine/client';
import { dot, quatRotate, scale, sub, type V3 } from '../viewport/math';

/**
 * What a change did to an assembly that nobody asked for: connectors that are somewhere else now, standard parts that were
 * made for a hole or shaft that has another size now, and parts that have come to run into each other. Two assemblies are
 * held against each other, as it was and as it is or would be, each with the parts it was worked out on.
 */
export interface Side { data: AssemblyData; studios: ReadonlyMap<string, StudioParts>; names: ReadonlyMap<string, string>; /** Expressions that can't be worked out, with why. */ untold?: ReadonlyMap<string, string> }
export const partIn = (s: Pick<Side, 'studios'>) => (i: InstanceData): PartMesh | undefined => s.studios.get(i.tab)?.parts.find((p) => p.body === i.body);

const r3 = (x: number) => Math.round(x * 1000) / 1000 + 0;
const away = (a: V3, b: V3) => Math.hypot(...sub(a, b));
const named = (s: Side, id: string) => `${id} ${s.names.get(id) ?? ''}`.trim();

export interface PlaceMoved { what: string; instance: string; from: V3; to: V3 }
/** The connectors that have moved on their parts, with where each was and is in its part's own coordinates. */
export function placesMoved(was: Side, now: Side): PlaceMoved[] {
  const out: PlaceMoved[] = [];
  const compare = (what: string, instance: string, a?: ConnectorRef, b?: ConnectorRef) => {
    if (a && b && away(a.frame.o, b.frame.o) > 1e-3) out.push({ what, instance: named(now, instance), from: a.frame.o.map(r3) as V3, to: b.frame.o.map(r3) as V3 });
  };
  for (const m of now.data.mates) {
    const old = m.suppressed ? undefined : was.data.mates.find((x) => x.id === m.id);
    compare(`${m.id} ${m.name}`, m.a, old?.ca, m.ca);
    compare(`${m.id} ${m.name}`, m.b, old?.cb, m.cb);
  }
  for (const p of now.data.patterns ?? []) {
    const old = was.data.patterns?.find((x) => x.id === p.id);
    if (!p.suppressed && old && typeof p.axis !== 'string' && typeof old.axis !== 'string') compare(`${p.id} ${p.name}`, p.axis.instance, old.axis.connector, p.axis.connector);
  }
  for (const r of now.data.replicates ?? []) if (!r.suppressed) compare(`${r.id} ${r.name}`, r.target, was.data.replicates?.find((x) => x.id === r.id)?.connector, r.connector);
  return out;
}

/** The instance something said names, by the id it starts with. */
export const idOf = (said: string) => said.split(' ')[0];

export interface Stranded { instance: string; part: string; why: string; remedy: string; /** Its size goes by a variable, and there's none like that. */ no_size?: true }
/** A round face of a part where it stands in the assembly. */
interface Round { hollow: boolean; from: V3; to: V3; axis: V3; r: number; face: string; chain: Chain }
const roundsOf = (part: PartMesh, pose: Pose): Round[] => chainsOf(part).flatMap((c) => c.segments.filter((s) => s.surface === 'cylinder').map((s) => ({
  hollow: c.hollow, r: s.r[0], face: s.face, chain: c, axis: quatRotate(pose.q, c.axis), from: apply(pose, along(c, s.from)), to: apply(pose, along(c, s.to)),
})));
const along = (c: Chain, t: number): V3 => [c.origin[0] + c.axis[0] * t, c.origin[1] + c.axis[1] * t, c.origin[2] + c.axis[2] * t];
/** Whether two round faces are about one line, and how much of it they share, or how far they're apart along it as a negative length. */
function shared(a: Round, b: Round): number | null {
  if (Math.abs(dot(a.axis, b.axis)) < 1 - 1e-6) return null;
  const off = sub(b.from, a.from), t = dot(off, a.axis);
  if (away(off, scale(a.axis, t)) > 0.05) return null;
  const [p, q] = [t, dot(sub(b.to, a.from), a.axis)].sort((x, y) => x - y), end = dot(sub(a.to, a.from), a.axis);
  return Math.min(end, q) - Math.max(0, p);
}
const mm = (v: number) => String(r3(v));

/**
 * The standard parts whose hole or shaft has another size than it had, so that they don't fit it as they did. A standard
 * part has its size from a table, so unless that goes by a variable somebody has to pick another. One that does go by
 * a variable is told too when nothing is made in the size it asks for.
 */
export function stranded(was: Side, now: Side): Stranded[] {
  const partWas = partIn(was), partNow = partIn(now), out = new Map<string, Stranded & { wants: { D?: number; d?: number }; spec: StandardSpec }>();
  const changed = was.data.instances.flatMap((i) => {
    const next = now.data.instances.find((x) => x.id === i.id), a = partWas(i), b = next && partNow(next);
    return a && b && a !== b && !standardOf(i.tab) ? [{ i, a, b, rounds: roundsOf(a, i.pose) }] : [];
  });
  const place = (i: InstanceData) => `${i.tab} ${i.pose.p.map((v) => v.toFixed(3))} ${i.id.split('/').slice(0, -1).join('/')}`;
  const without: Stranded[] = [], both = new Set<string>();
  for (const i of now.data.instances) {
    const none = sizeTrouble(i, now.untold), old = none && was.data.instances.find((x) => x.id === i.id);
    // A bearing's two rings are told as one, and what was so before isn't news.
    if (!none || both.has(place(i)) || (old && sizeTrouble(old, was.untold)?.why === none.why)) continue;
    both.add(place(i));
    without.push({ instance: named(now, i.id), part: standardOf(i.tab)!.size, why: none.why, remedy: `${none.nearest.length ? `instance_edit with size_by null and size ${none.nearest.map((s) => s.split('×').join(' and length ')).join(', or ')}` : 'instance_edit with another size_by'}, or change the variable`, no_size: true });
  }
  if (!changed.length) return without;
  for (const i of was.data.instances) {
    const spec = standardOf(i.tab), part = partWas(i), still = now.data.instances.find((x) => x.id === i.id);
    if (!spec || !part || still?.tab !== i.tab || sizeTrouble(still, now.untold)) continue;
    const thread = spec.kind === 'bearing' ? null : THREADS[spec.size].d, ringed = !!thread && !isScrew(spec.kind), key = place(i);
    for (const own of roundsOf(part, i.pose)) for (const c of changed) for (const seat of c.rounds) {
      if ((own.hollow === seat.hollow) !== ringed) continue;
      // A bearing sits in or on something of its own size. A screw's shank, or the hole of a nut or washer, is by a hole that's for its thread.
      const fits = thread ? seat.hollow && Math.abs(2 * own.r - thread) < 0.35 * thread && 2 * seat.r > 0.75 * thread && 2 * seat.r < 1.25 * thread + 0.3 : Math.abs(own.r - seat.r) < 0.15;
      const share = fits ? shared(own, seat) : null;
      if (share === null || share < (ringed ? -0.05 : 0.01)) continue;
      const after = roundsOf(c.b, c.i.pose).find((x) => x.face === seat.face), size = after && 2 * after.r;
      if (!after || !size || Math.abs(size - 2 * seat.r) < 1e-3) continue;
      const mouth = mouthOf(c.b, seat.face, null), word = seat.hollow ? 'hole' : 'shaft';
      let better: string | null = null;
      if (thread) {
        const fit = mouth && suggest(mouth, now.studios.get(c.i.tab)?.holes, spec.kind)?.size;
        // The hole still takes this size, a little looser or tighter.
        if (fit === spec.size) continue;
        better = fit && sizesOf(spec.kind).includes(fit) ? fit : null;
      } else if (Math.abs(size - 2 * own.r) < 0.06) continue;
      const why = `${spec.kind === 'bearing' ? `It’s ⌀${mm(2 * own.r)} there` : `It’s ${spec.size}`}, and its ${word} in ${named(now, c.i.id)} went from ⌀${mm(2 * seat.r)} to ⌀${mm(size)}.`;
      const had = out.get(key), wants = { ...had?.wants, ...(thread ? {} : seat.hollow ? { D: size } : { d: size }) };
      if (!thread) {
        const table = TABLES.bearing, near = (a: number, b: number) => Math.abs(a - b) < 0.11, all = sizesOf('bearing').filter((s) => (wants.D === undefined || near(table[s].D, wants.D)) && (wants.d === undefined || near(table[s].d, wants.d)));
        better = all.find((s) => (wants.D !== undefined || table[s].D === table[spec.size].D) && (wants.d !== undefined || table[s].d === table[spec.size].d)) ?? (mouth && !had ? all[0] ?? bearingFor(mouth) : all[0]) ?? null;
      }
      const wanted = [...(wants.d ? [`⌀${mm(wants.d)} inside`] : []), ...(wants.D ? [`⌀${mm(wants.D)} outside`] : [])].join(' and ');
      out.set(key, {
        instance: had?.instance ?? named(now, i.id), part: spec.size, spec, wants, why: had && !had.why.includes(why) ? `${had.why} ${why}` : why,
        remedy: better ? `instance_edit with size ${better}` : thread ? 'No standard size is made for that hole.' : `No bearing here is ${wanted}.`,
      });
    }
  }
  return [...without, ...[...out.values()].map(({ wants: _, spec: __, ...x }) => x)];
}

export interface Resized { instance: string; size: [string, string] }
/** The standard parts that have followed a variable to another size, a bearing's two rings as one. */
export function resized(was: Side, now: Side): Resized[] {
  const out = new Map<string, Resized>();
  for (const i of now.data.instances) {
    const old = was.data.instances.find((x) => x.id === i.id), a = old && standardOf(old.tab), b = standardOf(i.tab);
    if (!i.typed || !a || !b || old.tab === i.tab || sizeWords(a) === sizeWords(b)) continue;
    const key = `${i.tab} ${i.pose.p.map((v) => v.toFixed(3))} ${i.id.split('/').slice(0, -1).join('/')}`;
    if (!out.has(key)) out.set(key, { instance: named(was, i.id), size: [sizeWords(a), sizeWords(b)] });
  }
  return [...out.values()];
}

/** The box a part takes up where it stands. */
function boxOf({ mesh, pose }: Use): [V3, V3] {
  const lo: V3 = [Infinity, Infinity, Infinity], hi: V3 = [-Infinity, -Infinity, -Infinity];
  for (let n = 0; n < 8; n++) {
    const p = apply(pose, [n & 1 ? mesh.max[0] : mesh.min[0], n & 2 ? mesh.max[1] : mesh.min[1], n & 4 ? mesh.max[2] : mesh.min[2]]);
    for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], p[k]); hi[k] = Math.max(hi[k], p[k]); }
  }
  return [lo, hi];
}
const meet = (a: [V3, V3], b: [V3, V3]) => a[0].every((v, k) => v < b[1][k] - 1e-4 && b[0][k] < a[1][k] - 1e-4);

/** Whether two parts come close enough where they stand to run into each other. */
export const meets = (a: Use, b: Use) => meet(boxOf(a), boxOf(b));

/** Less than this in the same place, in mm³, is the kernel's rounding of parts that touch. */
export const LEAST = 1e-3;
const askerOf = (s: Side, kernel: Asker['kernel']): Asker => ({ text: (tab) => s.studios.get(tab)?.text ?? '', kernel });
export const usesIn = (s: Side) => placedUses({ data: s.data, partOf: partIn(s), names: s.names as Map<string, string>, holesOf: (tab) => s.studios.get(tab)?.holes, wrong: null, gone: [], failures: new Map() }).filter((u) => !u.mesh.sheet);

export interface Clash { a: string; b: string; volume: number; /** What they shared before already, if they did. */ was?: number }
export interface Clashes { found: Clash[]; /** Pairs there was no time for, or that couldn't be told. */ left: number }
const AT_ONCE = 12;
/** Pairs that have come to share room: only those that moved against each other or have changed, and whose boxes meet. */
export async function newClashes(was: Side, now: Side, kernel: Asker['kernel'], over: () => boolean, elsewhere: (a: string, b: string) => boolean = () => false): Promise<Clashes> {
  const before = new Map(usesIn(was).map((u) => [u.id, u])), after = usesIn(now), boxes = after.map(boxOf), pairs: [Use, Use][] = [];
  for (let i = 0; i < after.length; i++) for (let j = i + 1; j < after.length; j++) {
    if (elsewhere(after[i].instance, after[j].instance) || !meet(boxes[i], boxes[j])) continue;
    const [a, b] = [after[i], after[j]], [p, q] = [before.get(a.id), before.get(b.id)];
    if (p && q && p.mesh === a.mesh && q.mesh === b.mesh) {
      const x = poseFrom(p.pose, q.pose), y = poseFrom(a.pose, b.pose);
      if (away(x.p, y.p) < 1e-4 && Math.abs(x.q.reduce((s, v, k) => s + v * y.q[k], 0)) > 1 - 1e-10) continue;
    }
    pairs.push([a, b]);
  }
  const found: Clash[] = [];
  let left = 0;
  for (let n = 0; n < pairs.length; n += AT_ONCE) {
    if (over()) { left += pairs.length - n; break; }
    const some = pairs.slice(n, n + AT_ONCE), r = await pairsShare(askerOf(now, kernel), some);
    const hit = [...r].flatMap(([k, x]) => { if ('why' in x) { left++; return []; } return x.volume > LEAST ? [{ pair: some[k], volume: x.volume }] : []; });
    const old = hit.flatMap((h, k) => { const p = h.pair.map((u) => before.get(u.id)); return p[0] && p[1] ? [{ k, pair: p as [Use, Use] }] : []; });
    const then = old.length ? await pairsShare(askerOf(was, kernel), old.map((o) => o.pair)) : new Map();
    hit.forEach((h, k) => {
      const at = old.findIndex((o) => o.k === k), v = at < 0 ? undefined : then.get(at), had = v && 'volume' in v && v.volume > LEAST ? v.volume : 0;
      // One that grew by a little was there before, and was either meant or known.
      if (h.volume > had * 1.2 + (had ? 1 : 0)) found.push({ a: `${h.pair[0].id} ${h.pair[0].name}`, b: `${h.pair[1].id} ${h.pair[1].name}`, volume: r3(h.volume), ...(had ? { was: r3(had) } : {}) });
    });
  }
  return { found: found.sort((a, b) => b.volume - a.volume), left };
}

/**
 * What goes on inside a subassembly is told with the assembly it's of, if that's told of too, and not again for each time
 * it's in another. Gives which pairs of instances are left to those, and what there is to say of it.
 */
export function leftToSubs(data: AssemblyData, told: ReadonlySet<string>) {
  const names = new Set<string>();
  const elsewhere = (a: string, b: string) => {
    const top = topOf(a), tab = top !== null && top === topOf(b) ? data.subs?.find((s) => s.id === top)?.tab : undefined;
    if (!tab || !told.has(tab)) return false;
    names.add(tab);
    return true;
  };
  return { elsewhere, tabs: names };
}

/** Those that would come out in one answer, and how many more there are. */
export const SOME = 8;
export const some = <T>(list: T[], key: string, most = SOME): object => (list.length ? { [key]: list.slice(0, most), ...(list.length > most ? { [`more_${key}`]: list.length - most } : {}) } : {});

/** What a change did, or would do, to one assembly, for an answer. `told` are the assemblies the same answer has. */
export async function consequences(was: Side, now: Side, words: { clash: string; behind: string }, told: { tabs: ReadonlySet<string>; name: (tab: string) => string }, look: { kernel: Asker['kernel']; over: () => boolean } | null) {
  const { elsewhere, tabs } = leftToSubs(now.data, told.tabs), within = (id: string) => elsewhere(id, id);
  const clash = look && await newClashes(was, now, look.kernel, look.over, elsewhere);
  const behind = stranded(was, now).filter((x) => !within(idOf(x.instance)));
  // A mate of a subassembly's own is on that subassembly's own parts.
  const places = placesMoved(was, now).filter((x) => !(isInner(idOf(x.what)) && within(idOf(x.what))));
  return {
    clash, behind,
    said: { ...some(clash?.found ?? [], words.clash), ...some(behind, words.behind), ...some(resized(was, now).filter((x) => !within(idOf(x.instance))), 'standard_parts_resized'), ...some(places, 'connectors_moved') },
    also: tabs.size ? { inside_its_subassemblies: `told with ${[...tabs].map(told.name).join(', ')}` } : {},
  };
}

export interface Moved { instance: string; position: [V3, V3]; turned?: true }
/** The parts that moved. Those that went as one are told as one, so that a long arm isn't a list of every screw in it. */
export function movedTogether(was: AssemblyData, now: AssemblyData, moved: Moved[], most = 6): object[] {
  if (moved.length <= most) return moved;
  const pose = (d: AssemblyData, id: string) => d.instances.find((i) => i.id === id)!.pose;
  const groups: { by: Pose; list: Moved[] }[] = [];
  for (const m of moved) {
    const id = m.instance.split(' ')[0], a = pose(was, id), b = pose(now, id);
    const mine = groups.find((g) => { const to = compose(g.by, a); return away(to.p, b.p) < 5e-3 && Math.abs(to.q.reduce((s, v, k) => s + v * b.q[k], 0)) > 1 - 1e-8; });
    if (mine) mine.list.push(m);
    else groups.push({ by: compose(b, inverse(a)), list: [m] });
  }
  const far = (m: Moved) => away(m.position[0], m.position[1]);
  return groups.map(({ list }) => {
    if (list.length < 3) return list;
    const least = Math.min(...list.map(far)), top = Math.max(...list.map(far)), even = list.every((m) => !m.turned);
    return [{ as_one: list.length, instances: [...list.slice(0, 3).map((m) => m.instance), ...(list.length > 3 ? [`and ${list.length - 3} more`] : [])], ...(even ? { by: list[0].position[1].map((v, k) => r3(v - list[0].position[0][k])) } : { turned: true, moved_mm: top - least < 0.01 ? r3(top) : [r3(least), r3(top)] }) }];
  }).sort((a, b) => b.length - a.length).flat();
}
