import { standardOf } from '../standard/parts';
import { tabById, tabDocumentText } from '../store/tabs';
import { toast } from '../store/ui';
import { dot, sub, type V3 } from '../viewport/math';
import { betweenFrame, connectorAt, edgeSpots, faceSpots, refind, type Spot } from './connectors';
import type { AssemblyData, ConnectorRef } from './model';
import { loadStudio, type PartMesh } from './parts';
import { asm, assemblyRead, change, changeable, instanceById, instanceName, LEFT, openAssembly, partOf, replacing, selectInstances, setInsertOpen } from './store';
import { isInner } from './sub';

/**
 * Puts another part in an instance's place. It stays the same instance, so its mates, groups, patterns and positions stay.
 * What they hold on to it by is carried over only where it's certain which face or edge of the new part that is: it's at the
 * very same place, or the new part is a copy of the old one with the same features. Two parts that were made apart often
 * have an f1:end each, and that says nothing. Anything else is marked, and its mate asks for a new place.
 */

const near = (a: V3, b: V3) => Math.hypot(...sub(a, b)) < 1e-4;
const alike = (a = 0, b = 0) => Math.abs(a - b) < 1e-4;
/** Whether two spots of two parts are the same place, on the same kind of face or edge, as large. */
function samePlace(a: Spot | ConnectorRef, on: PartMesh, b: Spot | ConnectorRef, of: PartMesh) {
  if (a.kind !== b.kind || a.how !== b.how || !near(a.frame.o, b.frame.o) || dot(a.frame.z, b.frame.z) < 1 - 1e-6) return false;
  if (a.kind === 'face') {
    const [x, y] = [on.faces.find((f) => f?.key === a.ref), of.faces.find((f) => f?.key === b.ref)];
    return !!x && !!y && x.surface === y.surface && alike(x.radius, y.radius);
  }
  const edge = (part: PartMesh, c: Spot | ConnectorRef) => part.edges.find((e) => e && JSON.stringify(e.select) === JSON.stringify(c.select));
  const [x, y] = [edge(on, a), edge(of, b)];
  return !!x && !!y && x.curve === y.curve && alike(x.radius, y.radius);
}

/** The features a connector is told by. */
const featuresOf = (c: ConnectorRef) => [...new Set([...JSON.stringify([c.ref, c.select, c.at]).matchAll(/\bf(\d+)[:.]/g)].map((m) => Number(m[1])))];
/**
 * Whether one Part Studio is a copy of the other, for what these features made: they're there in both by the same name, and
 * most of what's in the two is the same to the letter. A size typed anew in a few features leaves it one.
 */
function isCopy(a: string | null, b: string | null, features: number[]): boolean {
  if (!a || !b) return false;
  try {
    const [x, y] = [a, b].map((t) => (JSON.parse(t).features ?? []) as { id: number; name: string; type: string }[]);
    if (!features.every((id) => { const [p, q] = [x, y].map((l) => l.find((f) => f.id === id)); return p && q && p.type === q.type && p.name === q.name; })) return false;
    const text = y.map((f) => JSON.stringify(f)), long = (l: string[]) => l.reduce((n, t) => n + t.length, 0), mine = x.map((f) => JSON.stringify(f));
    return long(mine.filter((t) => text.includes(t))) >= 0.5 * Math.max(long(mine), long(text));
  } catch {
    return false;
  }
}

/** The connector on the new part that's certainly the one it was on the old, or null. */
export function carryOver(was: PartMesh, now: PartMesh, c: ConnectorRef, copy: (features: number[]) => boolean): ConnectorRef | null {
  const old = refind(was, c), by = old && refind(now, old);
  if (!old) return null;
  if (by && copy(featuresOf(old))) return by;
  if (c.kind === 'between') {
    // Midway between two faces: both of them have to be where they were.
    const keys = old.ref.split('|').map((k) => {
      const f = was.faces.find((x) => x?.key === k), like = now.faces.filter((x) => x && f && x.surface === 'plane' && near(x.center, f.center) && dot(x.normal, f.normal) > 1 - 1e-6);
      return like.length === 1 ? like[0].key : null;
    });
    const frame = keys[0] && keys[1] ? betweenFrame(now, keys[0], keys[1]) : null;
    return frame && { ...old, ref: keys.join('|'), frame };
  }
  if (by && samePlace(old, was, by, now)) return by;
  const spots = c.kind === 'face' ? now.faces.flatMap((f, i) => (f ? faceSpots(now, i) : [])).flatMap((s) => (s.center ? [s, s.center] : [s])) : now.edges.flatMap((e, i) => (e ? edgeSpots(now, i) : []));
  const like = spots.filter((s) => samePlace(old, was, s, now));
  // The two halves of a hole or its rim are one place. On two faces that meet there it isn't known which is meant.
  if (!like.length || new Set(like.map((s) => (c.kind === 'face' ? s.ref : JSON.stringify(s.select)))).size > 1) return null;
  return refind(now, connectorAt(like[0]));
}

/** What a replacement did to one connector that couldn't be carried over. */
export interface Unplaced { id: string; name: string; instance: string }

/** Gives instances another part, and says which of the mates, patterns and replicates on them need a new place. */
function putIn(data: AssemblyData, ids: string[], tab: string, now: PartMesh, was: ReadonlyMap<string, PartMesh>, texts: ReadonlyMap<string, string | null>): Unplaced[] {
  const lost: Unplaced[] = [], home = (i: { tab: string; body: string }) => `${i.tab} ${i.body}`;
  const froms = new Map(data.instances.filter((i) => ids.includes(i.id)).map((i) => [i.id, { tab: i.tab, body: i.body }]));
  const carried = (of: { id: string; name: string }, instance: string, c: ConnectorRef): ConnectorRef => {
    const from = froms.get(instance), old = was.get(instance);
    if (!from) return c;
    const { lost: before, ...plain } = c, kind = standardOf(from.tab)?.kind;
    // Back on the part it was picked on, it's certain again.
    const there = before === home({ tab, body: now.body }) ? refind(now, plain) : old && !before ? carryOver(old, now, c, (features) => (!!kind && standardOf(tab)?.kind === kind && from.body === now.body) || (from.tab !== tab && isCopy(texts.get(from.tab) ?? null, tabDocumentText(tab), features))) : null;
    if (there) return there;
    lost.push({ ...of, instance });
    return { ...plain, lost: before ?? home(from) };
  };
  for (const m of data.mates) { m.ca = carried(m, m.a, m.ca); m.cb = carried(m, m.b, m.cb); }
  for (const p of data.patterns ?? []) if (typeof p.axis !== 'string') p.axis = { ...p.axis, connector: carried(p, p.axis.instance, p.axis.connector) };
  for (const r of data.replicates ?? []) r.connector = carried(r, r.target, r.connector);
  for (const i of data.instances) if (ids.includes(i.id)) {
    i.tab = tab;
    i.body = now.body;
    i.number = 0;
    // The new one's size is what was picked.
    delete i.typed;
    delete i.wants;
    delete i.picked;
  }
  for (const i of data.instances) if (i.number === 0) {
    const used = new Set(data.instances.filter((x) => x.tab === tab && x.body === now.body).map((x) => x.number));
    let n = 1;
    while (used.has(n)) n++;
    i.number = n;
  }
  return lost.filter((x, n) => lost.findIndex((y) => y.id === x.id && y.instance === x.instance) === n).map(({ id, name, instance }) => ({ id, name, instance }));
}

/** Every instance of the same part that's this assembly's own. */
export const samePart = (id: string) => { const i = instanceById(id); return i ? asm().instances.filter((x) => x.tab === i.tab && x.body === i.body && !isInner(x.id)).map((x) => x.id) : []; };

/** Puts another part in place of one, or of all like it, as one step to undo. Gives why it can't be, or what was done. */
export async function replacePart(id: string, tab: string, body: string, all: boolean): Promise<string | { replaced: string[]; lost: Unplaced[] }> {
  const into = openAssembly(), text = tabDocumentText(tab), studio = await loadStudio(tab, text);
  await assemblyRead();
  const now = studio.parts.find((p) => p.body === body), i = instanceById(id);
  if (into !== openAssembly() || !i) return LEFT;
  if (!now) return studio.error ?? 'That part is gone.';
  if (isInner(id)) return `${instanceName(i)} belongs to a subassembly. Open its assembly to replace it.`;
  if (i.tab === tab && i.body === body) return `${instanceName(i)} is that part already.`;
  if (!changeable()) return 'The assembly can’t be changed now.';
  const ids = all ? samePart(id) : [id], was = new Map(ids.flatMap((x) => { const p = partOf(instanceById(x)!); return p ? [[x, p] as const] : []; }));
  const texts = new Map([...new Set(ids.map((x) => instanceById(x)!.tab))].map((t) => [t, tabById(t) ? tabDocumentText(t) : null]));
  let lost: Unplaced[] = [];
  change((data) => { lost = putIn(data, ids, tab, now, was, texts); });
  selectInstances(ids);
  return { replaced: ids, lost };
}

// The dialog, which is Insert's list with another heading

export async function replaceWith(tab: string, body: string): Promise<void> {
  const r = replacing(), name = r && instanceById(r.id) && instanceName(instanceById(r.id)!);
  if (!r || !name) return;
  const done = await replacePart(r.id, tab, body, r.all);
  if (typeof done === 'string') { toast(done, 'error'); return; }
  setInsertOpen(false);
  const names = [...new Set(done.lost.map((x) => x.name))];
  toast(`${done.replaced.length > 1 ? `${done.replaced.length} parts were` : `${name} was`} replaced.${names.length ? ` Pick a new place for ${names.length > 3 ? `${names.slice(0, 2).join(', ')} and ${names.length - 2} more` : names.join(', ')}: it can’t be told where on the new part ${names.length > 1 ? 'they go' : 'it goes'}.` : ''}`, 'info');
}
