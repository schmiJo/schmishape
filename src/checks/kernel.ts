import { wholeText } from '../engine/blobs';
import type { AssemblyResult } from '../engine/client';
import { poseFrom, type Pose } from '../assembly/solver';
import { quatRotate, type V3 } from '../viewport/math';
import type { World } from './kinds';
import type { Use } from './place';

/** What the kernel is asked about parts of an assembly. It's one beside the page's own, so nothing waits for it. */
async function ask(w: World, doing: string, uses: Use[]): Promise<AssemblyResult> {
  const docs: string[] = [], docAt = new Map<string, number>(), parts: { doc: number; body: string; name: string }[] = [], partAt = new Map<string, number>();
  const placed = [];
  for (const u of uses) {
    if (!docAt.has(u.tab)) docAt.set(u.tab, docs.push(await wholeText(w.text(u.tab))) - 1);
    const key = `${u.tab} ${u.body}`;
    if (!partAt.has(key)) partAt.set(key, parts.push({ doc: docAt.get(u.tab)!, body: u.mesh.kernel, name: u.mesh.label }) - 1);
    const { p, q } = u.pose;
    placed.push({ part: partAt.get(key)!, name: u.name, at: { origin: p, x: quatRotate(q, [1, 0, 0]), y: quatRotate(q, [0, 1, 0]), z: quatRotate(q, [0, 0, 1]) } });
  }
  const r = await w.kernel().assembly({ do: doing, name: 'Checks', docs, parts, uses: placed });
  if (!r.ok) throw new Error(r.error);
  return r;
}

export interface Shares { found: { a: Use; b: Use; volume: number; off_by?: number }[]; unknown: { a: Use; b: Use; why: string }[] }
/** Which of these parts are in the same place as each other. */
export async function overlaps(w: World, uses: Use[]): Promise<Shares> {
  if (uses.length < 2) return { found: [], unknown: [] };
  const r = await ask(w, 'interference', uses);
  return { found: r.found!.map((x) => ({ ...x, a: uses[x.a], b: uses[x.b] })), unknown: r.unknown!.map((x) => ({ ...x, a: uses[x.a], b: uses[x.b] })) };
}

type Shared = { volume: number; off_by?: number } | { why: string };
/** The same of each pair by itself, in one question: each is set down far from the others. By the pair's place in the list. */
export async function pairsShare(w: World, pairs: [Use, Use][]): Promise<Map<number, Shared>> {
  const wide = 10 + 4 * Math.max(...pairs.map(([a, b]) => a.mesh.size + b.mesh.size));
  const uses = pairs.flatMap(([a, b], n) => {
    const from = poseFrom(a.pose, b.pose), o: V3 = [(n - (pairs.length - 1) / 2) * wide - a.mesh.center[0], -a.mesh.center[1], -a.mesh.center[2]];
    const at = (p: Pose): Pose => ({ p: [p.p[0] + o[0], p.p[1] + o[1], p.p[2] + o[2]], q: p.q });
    return [{ ...a, pose: at({ p: [0, 0, 0], q: [0, 0, 0, 1] }) }, { ...b, pose: at(from) }];
  });
  const r = await ask(w, 'interference', uses);
  const out = new Map<number, Shared>(r.unknown!.map((x) => [x.a >> 1, { why: x.why }]));
  for (const x of r.found!) out.set(x.a >> 1, { volume: x.volume, off_by: x.off_by });
  return out;
}

/** Each part's volume, exactly. */
export async function volumesOf(w: World, uses: Use[]): Promise<number[]> {
  if (!uses.length) return [];
  const keys = [...new Set(uses.map((u) => `${u.tab} ${u.body}`))], r = await ask(w, 'parts', uses);
  return uses.map((u) => r.parts![keys.indexOf(`${u.tab} ${u.body}`)].volume);
}
