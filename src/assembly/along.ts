import { toast } from '../store/ui';
import { compose, inverse } from './extras';
import type { AssemblyData } from './model';
import type { Pose } from './solver';
import { asm, changeAdding, copies, instanceById, selectInstances } from './store';
import { isInner } from './sub';

/**
 * What goes on a part that a pattern or replicate copies, or on one of its copies, goes on all of them: a mate can only be
 * to the part itself, so it's that one's, and the pattern copies it along. `from` is the patterns it joins, and `poses` where
 * the part and its copies stand, but for the one that's meant. Null where there are none, or they're a subassembly's own.
 */
export interface Along { of: string; from: string[]; here: Pose; poses: Pose[] }
export function alongWith(id: string, all: boolean): Along | null {
  const made = copies(), at = made.find((c) => c.id === id), of = instanceById(at ? at.of.id : id), mine = made.filter((c) => c.of.id === of?.id && !isInner(c.from) && (all || c.from === at?.from));
  if (!of || !mine.length || (at && isInner(at.from))) return null;
  return { of: of.id, from: [...new Set(mine.map((c) => c.from))], here: at?.pose ?? of.pose, poses: [...(at ? [of.pose] : []), ...mine.filter((c) => c !== at).map((c) => c.pose)] };
}
/** Where something shown on the one that's meant is on the part itself. */
export const onItself = (along: Along, pose: Pose): Pose => compose(instanceById(along.of)!.pose, compose(inverse(along.here), pose));

/** Has patterns and replicates copy these too. */
export function join(data: AssemblyData, ids: string[], from: string[]) {
  for (const p of [...(data.patterns ?? []), ...(data.replicates ?? [])]) if (from.includes(p.id)) p.of = [...new Set([...p.of, ...ids])];
}
/** The same for ones that are there already, as a change of its own. */
export function joinAll(ids: string[], from: string[]): boolean {
  const had = [...(asm().patterns ?? []), ...(asm().replicates ?? [])].filter((p) => from.includes(p.id)).every((p) => ids.every((id) => p.of.includes(id)));
  if (had) { toast('There’s one there already.', 'info'); return false; }
  const done = changeAdding((data) => join(data, ids, from));
  if (done) selectInstances(ids);
  return done;
}
/** Said when it can't be in the same place on the part itself, so there's nothing of the copy to mate it to. */
export const crowdedWords = (name: string) => `${name} has something else there, so this one is only put down, without a mate.`;
