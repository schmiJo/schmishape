import { idParts, stepOf } from './links';
import type { Json } from './sketch';

const text = (f: Json, id: string) => String((f.parameters ?? []).find((p: Json) => p.parameterId === id)?.value ?? '');
/** How many steps a feature takes in Onshape. A sketch has one for its curves and one for its areas. */
function taken(f: Json): number {
  switch (f.featureType) {
    case 'assignVariable':
    case 'variable': return 0;
    case 'newSketch': case 'hole': return 2;
    case 'extrude': case 'revolve': case 'mirror': case 'circularPattern': case 'linearPattern': return (text(f, 'operationType') || 'NEW') === 'NEW' ? 1 : 2;
    default: return 1;
  }
}
/** Which of a feature's steps this operation is, for those that are certain. */
const AT: Record<string, number> = { wireOp: 0, imprint: 1, opExtrude: 0, planeOp: 0 };
const BODIES = ['extrude', 'revolve', 'loft', 'mirror', 'circularPattern', 'linearPattern', 'thicken', 'splitPart'];

/** Where a step is known from a name in the file: which feature it's of, and which operation. */
export interface Known { feature: string; operation: string }
/** What a step was worked out to be, and whether the counting is borne out by names further on. */
export interface Counted { feature: string; sure: boolean }

/**
 * Onshape numbers the steps a Part Studio is built in, and an id starts with the number of the step that made the thing.
 * Most steps are named somewhere in the file. The rest are counted here, from one that's named to the next, and are only
 * taken where the count arrives at just that. After the last, it's borne out if every other part's id is of a feature that
 * makes parts.
 */
export function countSteps(features: Json[], known: Map<number, Known>, ids: Iterable<string>): Map<number, Counted> {
  const out = new Map<number, Counted>(), first = new Map<string, number>();
  for (const [step, k] of known) {
    const n = AT[k.operation];
    if (n !== undefined) first.set(k.feature, step - n);
  }
  let at = 5, since: [number, string][] = [];
  const take = (sure: boolean) => { for (const [s, feature] of since) if (!known.has(s)) out.set(s, { feature, sure }); since = []; };
  for (const f of features) {
    const is = first.get(f.featureId);
    if (is !== undefined) {
      if (is === at) take(true);
      since = [];
      at = is;
    }
    const n = f.suppressed ? 0 : taken(f);
    for (let i = 0; i < n; i++) since.push([at + i, f.featureId]);
    at += n;
  }
  const type = new Map<string, string>(features.map((f) => [f.featureId, f.featureType])), from = since[0]?.[0] ?? Infinity;
  const rest = [...new Set([...ids].flatMap((id) => (idParts(id)?.kind === 3 ? [stepOf(id)!] : [])))].filter((s) => s >= from && !known.has(s));
  const last = new Map(since);
  take(rest.length > 1 && rest.every((s) => BODIES.includes(type.get(last.get(s) ?? '') ?? '')));
  return out;
}
