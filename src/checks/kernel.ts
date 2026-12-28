import { askShared } from '../assembly/nudged';
import type { Placed } from '../assembly/placed';
import { poseFrom } from '../assembly/solver';
import { wholeText } from '../engine/blobs';
import type { AssemblyResult } from '../engine/client';
import { besidesThreads } from '../standard/thread';
import { quatRotate, type V3 } from '../viewport/math';
import type { World } from './kinds';
import type { Use } from './place';

type Asked = Pick<Placed, 'docs' | 'parts' | 'uses'>;
/** What's needed of the document to ask the kernel about it. */
export type Asker = Pick<World, 'text' | 'kernel'>;
/** What the kernel is asked about parts of an assembly. It's one beside the page's own, so nothing waits for it. */
const asker = (w: Asker) => async (doing: string, { docs, parts, uses }: Asked, more: object = {}): Promise<AssemblyResult> => {
  const r = await w.kernel().assembly({ ...more, do: doing, name: 'Checks', docs, parts: parts.map(({ doc, body, name }) => ({ doc, body, name })), uses: uses.map(({ part, name, at }) => ({ part, name, at })) });
  if (!r.ok) throw new Error(r.error);
  return r;
};

async function placed(w: Asker, uses: Use[]): Promise<Asked> {
  const out: Asked = { docs: [], parts: [], uses: [] }, docAt = new Map<string, number>(), partAt = new Map<string, number>();
  for (const u of uses) {
    if (!docAt.has(u.tab)) docAt.set(u.tab, out.docs.push(await wholeText(w.text(u.tab))) - 1);
    const key = `${u.tab} ${u.body}`;
    if (!partAt.has(key)) partAt.set(key, out.parts.push({ doc: docAt.get(u.tab)!, body: u.mesh.kernel, name: u.mesh.label, tab: u.tab, mesh: u.mesh, holes: u.holes }) - 1);
    const { p, q } = u.pose;
    out.uses.push({ part: partAt.get(key)!, name: u.name, instance: u.instance, id: u.id, at: { origin: p, x: quatRotate(q, [1, 0, 0]), y: quatRotate(q, [0, 1, 0]), z: quatRotate(q, [0, 0, 1]) } });
  }
  return out;
}

export interface Shares { found: { a: Use; b: Use; volume: number; off_by?: number }[]; unknown: { a: Use; b: Use; why: string }[]; /** Pairs that only share the thread one is screwed into the other by. */ threaded: number }
/** Which of these parts are in the same place as each other. A screw in its thread isn't, but for what else it shares. */
export async function overlaps(w: World, uses: Use[]): Promise<Shares> {
  const out: Shares = { found: [], unknown: [], threaded: 0 };
  if (uses.length < 2) return out;
  const p = await placed(w, uses), ask = asker(w), r = await askShared(ask, p), all = [...r.found!, ...r.unknown!];
  const besides = await besidesThreads(p, all.map((x) => ({ a: p.uses[x.a], b: p.uses[x.b] })), ask);
  all.forEach((x, i) => {
    const pair = { a: uses[x.a], b: uses[x.b] }, rest = besides[i] ?? x;
    if (besides[i]) out.threaded++;
    if ('why' in rest) out.unknown.push({ ...pair, why: rest.why });
    else if (rest.volume > 0) out.found.push({ ...pair, volume: rest.volume, off_by: rest.off_by });
  });
  return out;
}

type Shared = { volume: number; off_by?: number } | { why: string };
/** The same of each pair by itself, in one question: each is set down far from the others. By the pair's place in the list. */
export async function pairsShare(w: Asker, pairs: [Use, Use][]): Promise<Map<number, Shared>> {
  const wide = 10 + 4 * Math.max(...pairs.map(([a, b]) => a.mesh.size + b.mesh.size));
  const uses = pairs.flatMap(([a, b], n): Use[] => {
    const from = poseFrom(a.pose, b.pose), o: V3 = [(n - (pairs.length - 1) / 2) * wide - a.mesh.center[0], -a.mesh.center[1], -a.mesh.center[2]];
    return [{ ...a, pose: { p: o, q: [0, 0, 0, 1] } }, { ...b, pose: { p: [from.p[0] + o[0], from.p[1] + o[1], from.p[2] + o[2]], q: from.q } }];
  });
  const p = await placed(w, uses), ask = asker(w), r = await askShared(ask, p), all = [...r.found!, ...r.unknown!];
  const besides = await besidesThreads(p, all.map((x) => ({ a: p.uses[x.a], b: p.uses[x.b] })), ask);
  return new Map(all.map((x, i): [number, Shared] => [x.a >> 1, besides[i] ?? x]));
}

/** How far apart each pair is by itself, exactly or between two bounds. Null where the kernel can't tell. */
export async function pairsApart(w: World, pairs: [Use, Use][]): Promise<({ least: number; most: number } | null)[]> {
  if (!pairs.length) return [];
  const p = await placed(w, pairs.flat()), r = await asker(w)('distance', p, { pairs: pairs.map((_, i) => [2 * i, 2 * i + 1]) });
  return r.distances!.map((x) => ('why' in x ? null : { least: x.exact ? x.distance : x.at_least, most: x.distance }));
}

/** Each part's volume, exactly. */
export async function volumesOf(w: World, uses: Use[]): Promise<number[]> {
  if (!uses.length) return [];
  const p = await placed(w, uses), r = await asker(w)('parts', p);
  return p.uses.map((u) => r.parts![u.part].volume);
}
