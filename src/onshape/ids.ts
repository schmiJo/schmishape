import type { Json } from './sketch';

/** The feature here that one in Onshape became. They keep their names, and a sketch often has the same one as what's made of it. */
export function hereOf(f: Json, given: Json[], here: Json[]): Json | null {
  const drawn = (x: Json) => x.type === 'constrained_sketch' || x.featureType === 'newSketch', same = (l: Json[]) => l.filter((x) => x.name === f.name && drawn(x) === drawn(f)), l = same(here), all = same(given);
  // Of several with one name, they're in the same order, if none is missing.
  return l.length === all.length ? l[all.indexOf(f)] ?? null : null;
}

const DIGITS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
/** A part's id as the count of what made it and its number among what that made: JHD is 7 and 0, RwBH is 112 and 1. */
export function countOf(id: string): { made: number; nth: number } | null {
  const long = id[0] === 'J' ? 1 : id[0] === 'R' || id[0] === 'S' ? 2 : 0, digits = [...id.slice(1)].map((c) => DIGITS.indexOf(c));
  if (!long || digits.length <= long || digits.includes(-1)) return null;
  const read = (l: number[]) => l.reduce((n, d, i) => n + d * 64 ** i, 0);
  return { made: read(digits.slice(0, long)), nth: (read(digits.slice(long)) - 3) / 4 };
}
/** Whether a feature makes parts of its own, rather than changing those there are. */
function makes(f: Json): boolean {
  const of = f.message ?? f, value = (id: string) => (of.parameters ?? []).map((p: Json) => p.message ?? p).find((p: Json) => p.parameterId === id)?.value;
  if (of.suppressed || value('bodyType') === 'SURFACE') return false;
  if (['splitPart', 'importForeign', 'importDerived'].includes(of.featureType)) return true;
  return value('operationType') === 'NEW' && !['FEATURE', 'FACE'].includes(value('patternType'));
}
/** Whether it takes something away. What's cut in pieces gets new ids, which count from the cut. */
function cuts(f: Json): boolean {
  const value = (id: string) => (f.parameters ?? []).map((p: Json) => p.message ?? p).find((p: Json) => p.parameterId === id)?.value;
  return !f.suppressed && (f.featureType === 'hole' || ['REMOVE', 'INTERSECT', 'SUBTRACTION', 'INTERSECTION'].includes(value('operationType')) || ['REMOVE', 'INTERSECT'].includes(value('booleanOperationType')));
}
/** What made a part: the feature's name in Onshape and its number here, if it was built. And the ids of all it made that are wanted. */
export interface Maker { name: string; here: string | null; split: boolean; /** No other feature can have made it. */ sure: boolean; all: string[] }
/**
 * Which feature made each wanted part, by the order of the ids. Between two that are known it's told only if as many
 * features there make parts as there are counts wanted: each count has a feature, so there's just one way then. Only a cut
 * between them could be one too, and with one there it isn't certain.
 */
export function countedParts(answer: string, text: string, wanted: string[], known: Record<string, string>, by: Record<string, string>): Map<string, Maker> {
  const out = new Map<string, Maker>();
  let given: Json[], here: Json[];
  try {
    given = (JSON.parse(answer).features ?? []).map((f: Json) => f.message ?? f);
    here = JSON.parse(text).features ?? [];
  } catch {
    return out;
  }
  const makers = given.filter((f) => makes(f) || cuts(f)), groups = new Map<number, string[]>(), nth = (id: string) => countOf(id)!.nth;
  const number = (f: Json) => { const mine = hereOf(f, given, here); return mine && !mine.suppressed ? `f${mine.id}` : null; };
  if (wanted.some((id) => !countOf(id))) return out;
  for (const id of wanted) groups.set(countOf(id)!.made, [...(groups.get(countOf(id)!.made) ?? []), id]);
  const counts = [...groups.keys()].sort((a, b) => a - b), numbers = makers.map(number);
  // What's known already: the count, and which of the makers it is.
  const fixed = [...Object.entries(by).map(([id, f]) => ({ made: countOf(id)?.made ?? -1, at: makers.findIndex((m) => m.featureId === f) })), ...Object.entries(known).filter(([id]) => !by[id]).map(([id, body]) => ({ made: countOf(id)?.made ?? -1, at: numbers.indexOf(body.split('.')[0]) }))].filter((x) => x.made >= 0 && x.at >= 0).sort((a, b) => a.made - b.made);
  if (fixed.some((x, i) => i && (x.at < fixed[i - 1].at || (x.made > fixed[i - 1].made && x.at === fixed[i - 1].at)))) return out;
  const tell = (made: number, at: number, sure: boolean) => { const all = groups.get(made)!.sort((a, b) => nth(a) - nth(b)); for (const id of all) out.set(id, { name: makers[at].name, here: numbers[at], split: makers[at].featureType === 'splitPart' || !makes(makers[at]), sure, all }); };
  const ends = [{ made: -1, at: -1 }, ...fixed, { made: Infinity, at: makers.length }];
  for (const [i, b] of ends.entries()) {
    if (groups.has(b.made)) tell(b.made, b.at, true);
    if (!i) continue;
    const a = ends[i - 1], between = counts.filter((c) => c > a.made && c < b.made);
    const there = makers.map((_, k) => k).slice(a.at + 1, b.at), adding = there.filter((k) => makes(makers[k]));
    const which = between.length === there.length ? there : between.length === adding.length ? adding : [];
    which.forEach((k, n) => tell(between[n], k, which === there));
  }
  return out;
}
/**
 * The bodies here that a maker's parts are, where a cut left one part in pieces: those named after the cut, and the part
 * itself, which keeps its name here and gets a new id there. The ids may have been told to be the cut's, or, if it isn't
 * certain, those of what made the part. Null if there's no such cut of just that one part, or not as many pieces.
 */
export function cutPieces(text: string, m: Maker, bodies: string[]): string[] | null {
  if (!m.here || (!m.split && m.sure)) return null;
  const of = (id: string) => bodies.filter((b) => b.split('.')[0] === id), ways: string[][] = [];
  for (const f of (JSON.parse(text).features ?? []) as Json[]) {
    const [whole, ...others] = Array.isArray(f.bodies) ? f.bodies as string[] : [];
    if (f.mode !== 'remove' || f.suppressed || !whole || others.length || !bodies.includes(whole)) continue;
    if (m.split ? `f${f.id}` !== m.here : whole !== m.here || of(whole).length !== 1) continue;
    const cut = of(`f${f.id}`);
    if (cut.length) ways.push([whole, ...cut]);
  }
  return ways.length === 1 && ways[0].length === m.all.length ? ways[0] : null;
}
