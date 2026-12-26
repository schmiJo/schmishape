import type { Watch } from '../ai/whatif';
import { bakeParts } from '../assembly/bake';
import { derivedCopies } from '../assembly/extras';
import type { AssemblyData, InstanceData } from '../assembly/model';
import { knownStudio, type PartMesh } from '../assembly/parts';
import { asm } from '../assembly/store';
import { apply, type Pose } from '../assembly/solver';
import type { MeshData } from '../engine/client';
import type { HoleInfo } from '../store/doc';
import type { Tab } from '../store/tabs';
import type { V3 } from '../viewport/math';

/** What the tab on show would look like: every part of it as it is and as it would be, which one of them can lack. */
export interface Seen { part: PartMesh; pose: Pose }
export interface Item { id: string; tab: string; kernel: string; was?: Seen; now?: Seen }
/** `holes` has what the hole features of a Part Studio made, there or before. */
export interface Scene { items: Item[]; assembly: AssemblyData | null; holes: (tab: string) => HoleInfo[] }

const HERE: Pose = { p: [0, 0, 0], q: [0, 0, 0, 1] };

/** Null when nothing of this tab would change, so the model as it is stands for it. */
export function sceneOf(t: Tab, w: Watch): Scene | null {
  const holes = (tab: string) => [w.now.get(tab), w.was.get(tab) ?? knownStudio(tab)].flatMap((p) => p?.holes ?? []);
  if (t.kind === 'part-studio') {
    const was = w.was.get(t.id)?.parts, now = w.now.get(t.id)?.parts;
    if (!was || !now) return null;
    const names = [...new Set([...was, ...now].map((p) => p.kernel))];
    const seen = (list: PartMesh[], name: string) => { const part = list.find((p) => p.kernel === name); return part && { part, pose: HERE }; };
    return { items: names.map((n) => ({ id: n, tab: t.id, kernel: n, was: seen(was, n), now: seen(now, n) })), assembly: null, holes };
  }
  const after = w.assemblies.get(t.id);
  if (!after) return null;
  const before = asm();
  const old = (i: InstanceData) => knownStudio(i.tab)?.parts.find((p) => p.body === i.body);
  const next = (i: InstanceData) => (w.now.get(i.tab) ?? knownStudio(i.tab))?.parts.find((p) => p.body === i.body);
  const placed = (data: AssemblyData, part: typeof old) => new Map([
    ...data.instances.filter((i) => !i.hidden).map((i) => [i.id, { i, pose: i.pose }] as const),
    ...derivedCopies(data, part).map((c) => [c.id, { i: c.of, pose: c.pose }] as const),
  ].flatMap(([id, x]) => { const p = part(x.i); return p ? [[id, { part: p, pose: x.pose, tab: x.i.tab }] as const] : []; }));
  const was = placed(before, old), now = placed(after, next);
  return { items: [...new Set([...was.keys(), ...now.keys()])].map((id) => { const a = was.get(id), b = now.get(id); return { id, tab: (a ?? b)!.tab, kernel: (a ?? b)!.part.kernel, was: a, now: b }; }), assembly: after, holes };
}

export const hex = (c: string): V3 | null => { const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(c); return m && [1, 2, 3].map((k) => parseInt(m[k], 16) / 255) as V3; };
const near = (a: number, b: number, by: number) => Math.abs(a - b) <= by;
/** Whether a part comes out as it was: the same box and as many corners, in the same place. */
export function same({ was, now }: Item) {
  if (!was || !now) return false;
  const { part: a, pose: p } = was, { part: b, pose: q } = now;
  if (!p.p.every((x, k) => near(x, q.p[k], 1e-3)) || 1 - Math.abs(p.q.reduce((s, x, k) => s + x * q.q[k], 0)) > 1e-9) return false;
  if (a === b) return true;
  return a.segments.length === b.segments.length && a.segments.every((x, k) => near(x, b.segments[k], 1e-4));
}
/** Parts where they are as one mesh, with the colors they were given. */
export function meshOf(parts: Seen[]) {
  const { mesh } = bakeParts(parts), colors = new Map<number, V3>();
  for (const p of mesh.parts) { const c = p.color ? hex(p.color) : null; if (c) for (const f of p.faces) colors.set(f, c); }
  return { mesh, colors };
}
/** What the renderer draws for it, without the parts that are hidden. */
export function drawingOf(s: Scene, hidden: (i: Item) => boolean): { now: MeshData; was: MeshData; outline: MeshData; colors: Map<number, V3>; marked: number[] } {
  const items = s.items.filter((i) => !hidden(i)), some = (x: (Seen | undefined)[]) => x.filter((y): y is Seen => !!y);
  const { mesh: now, colors } = meshOf(some(items.map((i) => i.now)));
  // One that's larger or smaller every way, as another size of screw, is new all over rather than in patches.
  const marked = items.filter((i) => i.now).flatMap(({ was, now: n }, k) => (!was || [0, 1, 2].every((a) => !near(n!.part.max[a] - n!.part.min[a], was.part.max[a] - was.part.min[a], 1e-6)) ? now.parts[k].faces : []));
  for (const f of marked) colors.set(f, [0.97, 0.72, 0.24]);
  return { now, was: bakeParts(some(items.map((i) => i.was))).mesh, outline: bakeParts(some(items.filter((i) => !same(i)).map((i) => i.was))).mesh, colors, marked };
}
/** The eight corners of a part's box where it is. */
export const cornersOf = ({ part: { min, max }, pose }: Seen): V3[] => [0, 1, 2, 3, 4, 5, 6, 7].map((k) => apply(pose, [k & 1 ? max[0] : min[0], k & 2 ? max[1] : min[1], k & 4 ? max[2] : min[2]]));
