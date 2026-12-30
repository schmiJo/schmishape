import type { StudioParts, PartMesh } from '../assembly/parts';
import type { V3 } from '../viewport/math';
import { spotAt, type System } from './place';
import type { Converted } from './convert';
import { readQuery } from './query';
import type { Json } from './sketch';

/**
 * Which part here is the one an assembly in Onshape names. Onshape says a part's id, such as JHD, and its name, and a part
 * here goes by the feature that made it, such as f2.
 *
 * What this needs from the converter: `bodies` beside the document's text, by Onshape's id for each part the kernel's name
 * for its body. Only the ids that are certain belong there. A part missing from it is looked for as below.
 *
 * Until the converter gives that, or for parts it doesn't know, it's taken from what the answers say besides:
 * 1. a query in the feature list that picks a whole part gives its id together with the feature that made it;
 * 2. a Part Studio that came over whole, has one part and gives one to the assemblies means that one;
 * 3. where the assemblies' mates are on the part, which has to be a place on the part here more than on any other;
 * 4. one part and one wanted again, where not all features came over. What 3 and 4 tell is said as something to check.
 * A part that none of these tells isn't placed: a wrong part would be worse than one that's said to be missing.
 */
export type WithBodies = Converted & { bodies?: Record<string, string> };

/** What the assemblies say about one part of a Part Studio. */
export interface Wanted { partId: string; name: string; /** Where mates are on it, in its Part Studio's coordinates, in mm. */ at: System[] }
export interface Found { body: string; kernel: string; /** Told by something that isn't certain. */ guessed: boolean }

/** The ids of whole parts that the feature list's picks give away, by the feature that made each. */
export async function bodiesPicked(answer: string, text: string): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  const features: Json[] = [];
  const ids = new Map<string, string | null>();
  try {
    const given = JSON.parse(answer), here: Json[] = JSON.parse(text).features ?? [];
    // Features keep their names, so one that no other has says which it is.
    const once = (list: Json[], name: unknown) => { const l = list.filter((f) => f.name === name); return l.length === 1 ? l[0] : null; };
    for (const f of given.features ?? []) {
      const mine = once(given.features, f.name) && once(here, f.name);
      ids.set(f.featureId, mine ? `f${mine.id}` : null);
      features.push(f);
    }
  } catch {
    return out;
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
    const body = ids.get(String(says.operationId?.[0] ?? '').split('.')[0]);
    if (!body) continue;
    if (out[id] && out[id] !== body) several.add(id);
    out[id] = body;
  }
  // Two parts of one feature have the same name here to begin with, and then it isn't told which is which.
  for (const [id, body] of Object.entries(out)) if (several.has(id) || Object.values(out).filter((b) => b === body).length > 1) delete out[id];
  return out;
}

/** `whole` is whether all of the Part Studio's features came over. If not, the one part there may be another than the one that's meant. */
export function matchParts(studio: StudioParts, wanted: Wanted[], known: Record<string, string> = {}, picked: Record<string, string> = {}, whole = false): Map<string, Found> {
  const out = new Map<string, Found>(), taken = new Set<PartMesh>();
  const take = (w: Wanted, p: PartMesh | undefined, guessed: boolean) => {
    if (!p || taken.has(p) || out.has(w.partId)) return;
    taken.add(p);
    out.set(w.partId, { body: p.body, kernel: p.kernel, guessed });
  };
  const called = (name: string | undefined) => studio.parts.find((p) => p.kernel === name || p.body === name);
  for (const w of wanted) take(w, called(known[w.partId]), false);
  for (const w of wanted) take(w, called(picked[w.partId]), false);
  const only = studio.parts.length === 1 && wanted.length === 1;
  if (only && whole) take(wanted[0], studio.parts[0], false);
  // By its mates: the part that most of the places are on, if no other has as many. Where features are missing not all are.
  for (let more = true; more;) {
    more = false;
    for (const w of wanted.filter((x) => !out.has(x.partId) && x.at.length)) {
      const [best, next] = studio.parts.filter((p) => !taken.has(p)).map((p) => ({ p, n: w.at.filter((s) => spotAt(p, s)).length })).sort((a, b) => b.n - a.n);
      if (!best || best.n * 2 < w.at.length || best.n === (next?.n ?? 0)) continue;
      take(w, best.p, true);
      more = true;
    }
  }
  if (only) take(wanted[0], studio.parts[0], true);
  return out;
}

export const inMm = (v: number[]): V3 => [v[0] * 1000, v[1] * 1000, v[2] * 1000];
