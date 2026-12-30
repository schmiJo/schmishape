import type { StudioParts, PartMesh } from '../assembly/parts';
import type { V3 } from '../viewport/math';
import { spotAt, type System } from './place';
import { cutPieces, hereOf, type Maker } from './ids';
import { readQuery } from './query';
import type { Json } from './sketch';

/**
 * Which part here is the one an assembly in Onshape names. Onshape says a part's id, such as JHD, and its name, and a part
 * here goes by the feature that made it, such as f2.
 *
 * The converter gives `bodies` beside the document's text: by Onshape's id for each part that's certain, the kernel's name
 * for its body. A part missing from it is taken from what the answers say besides:
 * 1. a query in the feature list that picks a whole part gives its id together with the feature that made it;
 * 2. the ids themselves: they count on from feature to feature, and number the parts of each, see `countedParts`;
 * 3. a Part Studio that came over whole, has one part and gives one to the assemblies means that one;
 * 4. where the assemblies' mates are on the part, which has to be a place on the part here more than on any other;
 * 5. one part and one wanted again, where not all features came over. What 4 and 5 tell is said as something to check.
 * A part that none of these tells isn't placed: a wrong part would be worse than one that's said to be missing.
 */

/** What the assemblies say about one part of a Part Studio. */
export interface Wanted { partId: string; name: string; /** Where mates are on it, in its Part Studio's coordinates, in mm. */ at: System[]; /** Every place it's put in, by the assembly. Parts with the same ones can be swapped without a difference. */ put: Set<string> }
export interface Found { body: string; kernel: string; /** Told by something that isn't certain. */ guessed: boolean }

/** The ids of whole parts that the feature list's picks give away, by the feature that made each. */
export async function bodiesPicked(answer: string, text: string): Promise<{ bodies: Record<string, string>; /** By the part's id, its feature's in Onshape, built or not. */ by: Record<string, string> }> {
  const out: Record<string, string> = {}, by: Record<string, string> = {}, unsure = new Set<string>();
  const features: Json[] = [];
  const ids = new Map<string, string | null>();
  try {
    const given = JSON.parse(answer), here: Json[] = JSON.parse(text).features ?? [];
    for (const f of given.features ?? []) {
      const mine = hereOf(f, given.features, here);
      ids.set(f.featureId, mine ? `f${mine.id}` : null);
      features.push(f);
    }
  } catch {
    return { bodies: out, by };
  }
  const queries: Json[] = [];
  const walk = (v: Json) => {
    if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === 'object') {
      if (typeof v.queryString === 'string' && v.deterministicIds?.length === 1) queries.push(v);
      Object.values(v).forEach(walk);
    }
  };
  walk(features);
  const several = new Set<string>();
  for (const q of queries) {
    const says = (await readQuery(q.queryString).catch(() => null)) as Json, id = String(q.deterministicIds[0]);
    if (says?.entityType !== 'BODY') continue;
    const maker = String(says.operationId?.[0] ?? '').split('.')[0], body = ids.get(maker);
    if (by[id] && by[id] !== maker) unsure.add(id);
    if (ids.has(maker)) by[id] = maker;
    if (!body) continue;
    if (out[id] && out[id] !== body) several.add(id);
    out[id] = body;
  }
  // Two parts of one feature have the same name here to begin with, and then it isn't told which is which.
  for (const [id, body] of Object.entries(out)) if (several.has(id) || Object.values(out).filter((b) => b === body).length > 1) delete out[id];
  for (const id of unsure) delete by[id];
  return { bodies: out, by };
}

/** `whole` is whether all of the Part Studio's features came over. If not, the one part there may be another than the one that's meant. */
export function matchParts(studio: StudioParts, wanted: Wanted[], known: Record<string, string> = {}, picked: Record<string, string> = {}, whole = false, counted: Map<string, Maker> = new Map(), text = '{}'): Map<string, Found> {
  const out = new Map<string, Found>(), taken = new Set<PartMesh>();
  const take = (w: Wanted, p: PartMesh | undefined, guessed: boolean) => {
    if (!p || taken.has(p) || out.has(w.partId)) return;
    taken.add(p);
    out.set(w.partId, { body: p.body, kernel: p.kernel, guessed });
  };
  const called = (name: string | undefined) => studio.parts.find((p) => p.kernel === name || p.body === name);
  for (const w of wanted) take(w, called(known[w.partId]), false);
  for (const w of wanted) take(w, called(picked[w.partId]), false);
  for (const w of wanted) {
    const m = counted.get(w.partId), pieces = m && cutPieces(text, m, studio.parts.map((p) => p.body));
    const bodies = pieces ? pieces.map((b) => studio.parts.find((p) => p.body === b)!) : m?.here && !m.split ? studio.parts.filter((p) => p.body.split('.')[0] === m.here) : [];
    if (!m || bodies.length !== m.all.length) continue;
    // Which of several is which isn't told, and makes no difference if they're all put in the same places.
    const put = m.all.map((id) => [...wanted.find((x) => x.partId === id)!.put].sort().join());
    if (put.every((x) => x === put[0])) take(w, bodies[m.all.indexOf(w.partId)], !m.sure);
  }
  // What the ids say made it holds for a guess too.
  const may = (w: Wanted, p: PartMesh) => { const m = counted.get(w.partId); return !m || m.split || !m.sure || p.body.split('.')[0] === m.here; };
  const only = studio.parts.length === 1 && wanted.length === 1;
  if (only && whole) take(wanted[0], studio.parts[0], false);
  // By its mates: the part that most of the places are on, if no other has as many. Where features are missing not all are.
  for (let more = true; more;) {
    more = false;
    for (const w of wanted.filter((x) => !out.has(x.partId) && x.at.length)) {
      const [best, next] = studio.parts.filter((p) => !taken.has(p) && may(w, p)).map((p) => ({ p, n: w.at.filter((s) => spotAt(p, s)).length })).sort((a, b) => b.n - a.n);
      if (!best || best.n * 2 < w.at.length || best.n === (next?.n ?? 0)) continue;
      take(w, best.p, true);
      more = true;
    }
  }
  if (only && may(wanted[0], studio.parts[0])) take(wanted[0], studio.parts[0], true);
  return out;
}

export const inMm = (v: number[]): V3 => [v[0] * 1000, v[1] * 1000, v[2] * 1000];
