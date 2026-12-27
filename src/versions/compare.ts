import type { AssemblyData, InstanceData } from '../assembly/model';
import { namesUnder, pathTo, type Item } from '../store/folders';
import type { Tab } from '../store/tabs';
import { copiesIn } from '../store/variables';

/**
 * How two states of a document are told apart by what's kept of them, without building anything. Both the AI's `diff`
 * (src/ai/diff.ts), which gives it as data, and Versions (changes.ts), which puts it in words, go by this.
 */
export type Entries = Record<string, string>;
/** Not worth telling: where the app remembers something was, or what's worked out from the rest. */
const OURS = new Set(['made', 'frame', 'phase', 'loose', 'turned', 'next', 'next_id', 'next_entity', 'next_constraint', 'pose', 'poses', 'ends']);
export const plain = (v: unknown): string => JSON.stringify(v, (k, x) => (OURS.has(k) ? undefined : typeof x === 'number' ? Number(x.toFixed(6)) + 0 : x)) ?? 'null';
export const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const withIds = (v: unknown): v is { id: unknown }[] => Array.isArray(v) && v.length > 0 && v.every((x) => isObject(x) && x.id !== undefined);

/** Where two things differ, by the way there, such as `sketch.constraints.3.value`. */
export function differences(a: any, b: any, at = '', out: Record<string, unknown> = {}): Record<string, unknown> {
  if (plain(a) === plain(b)) return out;
  // A sketch's geometry goes along with its dimensions, so where it is now says little.
  if (at === 'sketch.entities') out['sketch.entities'] = 'changed';
  else if (withIds(a) && withIds(b)) differences(Object.fromEntries(a.map((x) => [x.id, x])), Object.fromEntries(b.map((x) => [x.id, x])), at, out);
  else if (isObject(a) && isObject(b)) {
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) if (!OURS.has(k)) differences(a[k], b[k], at ? `${at}.${k}` : k, out);
  } else out[at] = [a, b].some((x) => plain(x).length > 200) ? 'changed' : [a, b].map((x) => JSON.parse(plain(x)));
  return out;
}
export const filled = (o: object) => Object.fromEntries(Object.entries(o).filter(([, v]) => (Array.isArray(v) ? v.length : isObject(v) ? Object.keys(v).length : v !== undefined)));

/** Things with ids in two lists: those only the second has, those only the first has, and those in both, as they were and are. */
export function partsOf<T extends { id: unknown }>(a: T[] = [], b: T[] = []): { added: T[]; gone: T[]; both: [T, T][] } {
  const was = new Map(a.map((x) => [x.id, x])), is = new Set(b.map((x) => x.id));
  return { added: b.filter((x) => !was.has(x.id)), gone: a.filter((x) => !is.has(x.id)), both: b.flatMap((x): [T, T][] => (was.has(x.id) ? [[was.get(x.id)!, x]] : [])) };
}

/** The tabs a state has, without the folders they're in. */
export const tabsIn = (e: Entries): Tab[] => (JSON.parse(e['schmishape.tabs'] ?? '{}').tabs ?? []).filter((t: Tab) => t.kind !== 'folder');
/** A Part Studio's own variables, without its copies of shared ones. */
export function ownVariables(d: any): { name: string; value: number | string }[] {
  const copies = copiesIn(d);
  return (d.parameters ?? []).filter((p: any) => !copies.includes(p.name));
}
/** The folder each variable is in, for those in one. */
export const folderEach = (items: Item[]) => Object.fromEntries(namesUnder(items).flatMap((n) => { const path = pathTo(items, n); return path ? [[n, path]] : []; }));
/** The features of one Part Studio that the other has too, in its order. */
export const orderIn = (d: any, other: any): number[] => (d.features ?? []).map((f: any) => f.id).filter((id: number) => (other.features ?? []).some((f: any) => f.id === id));

/** The instances that aren't where they were. */
export function movedInstances(a: AssemblyData, b: AssemblyData): { was: InstanceData; is: InstanceData; turned: boolean }[] {
  return partsOf(a.instances, b.instances).both.flatMap(([was, is]) => {
    const turned = 1 - Math.abs(was.pose.q.reduce((s, v, k) => s + v * is.pose.q[k], 0)) > 1e-9;
    return turned || was.pose.p.some((v, k) => Math.abs(v - is.pose.p[k]) > 1e-3) ? [{ was, is, turned }] : [];
  });
}
