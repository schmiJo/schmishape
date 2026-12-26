import { cross, quatRotate, type Quat, type V3 } from '../viewport/math';
import { compose, inverse } from './extras';
import type { AssemblyData, ConnectorRef, GroupData, InstanceData, MateData, PatternData, SubData } from './model';
import type { Pose } from './solver';

/**
 * Subassemblies. Each one's parts and what holds them are copied in from the assembly it's of, under ids that start with
 * its own, so all that works with instances and mates works with them, however deep they are. Plain data, no meshes.
 */

/** The subassembly of the open assembly an instance or mate is in, by its id, or null for one of its own. */
export const topOf = (id: string): string | null => (id.includes('/') ? id.slice(0, id.indexOf('/')) : null);
export const isInner = (id: string) => id.includes('/');
export const isUnder = (id: string, sub: string) => id.startsWith(`${sub}/`);
export const partsUnder = (data: AssemblyData, sub: string) => data.instances.filter((i) => isUnder(i.id, sub));

const AXES: Record<'x' | 'y' | 'z', V3> = { x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] };
const conj = (q: Quat): Quat => [-q[0], -q[1], -q[2], q[3]];

/** The assembly's own X, Y or Z as a place on one of its parts, which it goes along with here. */
function axisOn(axis: 'x' | 'y' | 'z', ref: Pose): ConnectorRef {
  const z = quatRotate(conj(ref.q), AXES[axis]), side: V3 = Math.abs(z[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0], x = cross(side, z), n = Math.hypot(...x);
  return { kind: 'face', ref: '', how: '', frame: { o: inverse(ref).p, x: [x[0] / n, x[1] / n, x[2] / n], z } };
}

/** The part that says where a subassembly is: the first it has fixed, or else the first there is, of those in `among`. */
function anchorOf(source: AssemblyData, among: (i: InstanceData) => boolean = () => true) {
  const there = source.instances.filter(among);
  return there.find((i) => i.fixed) ?? there[0];
}
/** The instances fixing a subassembly fixes: what it has fixed itself, so that the rest still moves, or else its first part. */
export function anchors(source: AssemblyData, sub: SubData): string[] {
  const fixed = source.instances.filter((i) => i.fixed), of = fixed.length ? fixed : source.instances.slice(0, 1);
  return of.map((i) => `${sub.id}/${i.id}`);
}

/** Where a subassembly's origin is now, by one of its parts. */
export function placeOf(data: AssemblyData, sub: SubData, source: AssemblyData): Pose {
  const here = new Map(data.instances.map((i) => [i.id, i.pose])), ref = anchorOf(source, (i) => here.has(`${sub.id}/${i.id}`));
  return ref ? compose(here.get(`${sub.id}/${ref.id}`)!, inverse(ref.pose)) : sub.at;
}

const ofLimits = (key: string) => key.startsWith('limits.');
/** A subassembly's mate with the limits another has, as this assembly's own. Without one it keeps those it has. */
export function withLimits(m: MateData, from?: Pick<MateData, 'limits' | 'typed'>): MateData {
  if (!from) return m;
  const { limits: _, typed: was, ...rest } = m;
  const typed = Object.fromEntries([...Object.entries(was ?? {}).filter(([k]) => !ofLimits(k)), ...Object.entries(from.typed ?? {}).filter(([k]) => ofLimits(k))]);
  return { ...rest, ...(from.limits ? { limits: JSON.parse(JSON.stringify(from.limits)) } : {}), ...(Object.keys(typed).length ? { typed } : {}), ownLimits: true };
}

function bringIn(data: AssemblyData, sub: SubData, source: AssemblyData, called: string) {
  const known = <T extends { name: string }>(x: T): T => (called ? { ...x, name: `${called}: ${x.name}` } : x);
  const into = (id: string) => `${sub.id}/${id}`, mine = (x: { id: string }) => isUnder(x.id, sub.id);
  const at = placeOf(data, sub, source), was = new Map(data.instances.filter(mine).map((i) => [i.id, i])), anchor = anchorOf(source);
  sub.at = at;
  const instances = source.instances.map((i): InstanceData => {
    const old = was.get(into(i.id));
    return { ...i, id: into(i.id), pose: old && !sub.locked ? old.pose : compose(at, i.pose), fixed: old?.fixed ?? false, hidden: old?.hidden ?? i.hidden };
  });
  const before = new Map(data.mates.filter(mine).map((m) => [m.id, m]));
  const mates = source.mates.map((m) => {
    // Limits set there for one of its own subassemblies are just its limits here.
    const id = into(m.id), old = before.get(id), t = !sub.locked && old ? old.turned : m.turned, { turned: _, ownLimits: __, ...rest } = m;
    return withLimits({ ...known(rest), id, a: into(m.a), b: into(m.b), suppressed: m.suppressed || sub.locked, ...(t === undefined ? {} : { turned: t }) }, old?.ownLimits ? old : undefined);
  });
  const under = (poses: Record<string, Pose>) => Object.fromEntries(Object.entries(poses).map(([id, p]) => [into(id), p]));
  // The mates' names say whose they are, as two of the same assembly have the same ones.
  // What's fixed there doesn't stand still here, but it does stay together.
  const held = sub.locked ? source.instances : source.instances.filter((i) => i.fixed);
  const groups: GroupData[] = [
    ...(held.length > 1 ? [{ id: into('held'), name: called || 'Held together', suppressed: false, poses: under(Object.fromEntries(held.map((i) => [i.id, i.pose]))) }] : []),
    ...(sub.locked ? [] : (source.groups ?? []).map((g) => ({ ...known(g), id: into(g.id), poses: under(g.poses) }))),
  ];
  const lists = {
    groups,
    relations: (source.relations ?? []).map((r) => ({ ...known(r), id: into(r.id), first: into(r.first), second: into(r.second) })),
    patterns: (source.patterns ?? []).flatMap((p): PatternData[] => {
      const axis = typeof p.axis === 'string' ? anchor && { instance: into(anchor.id), connector: axisOn(p.axis, anchor.pose) } : { ...p.axis, instance: into(p.axis.instance) };
      return axis ? [{ ...p, id: into(p.id), of: p.of.map(into), axis }] : [];
    }),
    replicates: (source.replicates ?? []).map((r) => ({ ...r, id: into(r.id), of: r.of.map(into), target: into(r.target) })),
    subs: (source.subs ?? []).map((s) => ({ ...s, id: into(s.id) })),
  };
  // Its parts stay where they are in the list, and its mates go before the assembly's own, so of two that can't both hold
  // it's the one here that's named.
  const first = data.instances.findIndex(mine), rest = data.instances.filter((i) => !mine(i));
  rest.splice(first < 0 ? rest.length : first, 0, ...instances);
  data.instances = rest;
  data.mates = [...mates, ...data.mates.filter((m) => !mine(m))];
  for (const [k, list] of Object.entries(lists) as [keyof typeof lists, { id: string }[]][]) {
    const all = [...list, ...((data[k] ?? []) as { id: string }[]).filter((x) => !mine(x))];
    if (all.length) (data as any)[k] = all;
    else delete data[k];
  }
}

/** Brings an assembly's subassemblies up to what the assemblies they're of are now. One that's gone or can't be read stays as it was. */
export function bringUp(data: AssemblyData, sourceOf: (tab: string) => AssemblyData | null, tabName: (tab: string) => string = () => ''): AssemblyData {
  for (const sub of (data.subs ?? []).filter((s) => !isInner(s.id))) {
    const source = sourceOf(sub.tab);
    if (source) bringIn(data, sub, JSON.parse(JSON.stringify(source)), sub.name ?? (tabName(sub.tab) && `${tabName(sub.tab)} <${sub.number}>`));
  }
  return data;
}

/** An assembly with its subassemblies brought up to date all the way down. `read` gives a tab's assembly as it was kept. */
export function upToNow(tab: string, read: (tab: string) => AssemblyData | null, tabName?: (tab: string) => string, above: string[] = []): AssemblyData | null {
  if (above.includes(tab)) return null;
  const data = read(tab);
  return data && (data.subs?.length ? bringUp(data, (t) => upToNow(t, read, tabName, [...above, tab]), tabName) : data);
}

/** Whether an assembly is in another, however deep, or is that one: it can't be put into itself. */
export function uses(tab: string, wanted: string, read: (tab: string) => AssemblyData | null, seen = new Set<string>()): boolean {
  if (tab === wanted) return true;
  if (seen.has(tab)) return false;
  seen.add(tab);
  return (read(tab)?.subs ?? []).some((s) => !isInner(s.id) && uses(s.tab, wanted, read, seen));
}
