import { LEAST, meets, usesIn, type Side } from '../assembly/aftermath';
import type { AssemblyData } from '../assembly/model';
import { knownStudio, type StudioParts } from '../assembly/parts';
import { asm, instanceName } from '../assembly/store';
import { pairsShare } from '../checks/kernel';
import type { Use } from '../checks/place';
import { Engine } from '../engine/client';
import { tabById } from '../store/tabs';
import { loadStandard } from './parts';
import { placeStandard, type Place } from './store';
import type { StandardSpec } from './tables';

/** What a standard part would run into: how much room each pair shares, and in how many of the holes it's put in. */
export interface Blocked { by: { name: string; volume: number; in_holes: number }[]; /** Pairs that couldn't be told. */ unknown: number }

/**
 * What a standard part would run into in a hole, and in every hole like it with `every`, tried on a copy of the assembly.
 * A hole that's open at both ends takes a screw from either, and on one of them its head may be inside something.
 */
export async function blockedBy(spec: StandardSpec, place: Place, every: boolean, engine: () => Engine): Promise<Blocked> {
  const { tab, studio } = await loadStandard(spec), data: AssemblyData = JSON.parse(JSON.stringify(asm())), old = new Set(data.instances.map((i) => i.id));
  placeStandard(data, { id: '', name: '', spec, tab, place, every, of: null });
  const studios = new Map<string, StudioParts>([[tab, studio]]);
  for (const i of data.instances) { const s = tabById(i.tab) && knownStudio(i.tab); if (s) studios.set(i.tab, s); }
  const side: Side = { data, studios, names: new Map(data.instances.map((i) => [i.id, instanceName(i)])) };
  const uses = usesIn(side), isNew = (u: Use) => !old.has(u.instance), mine = uses.filter(isNew), pairs = mine.flatMap((a) => uses.filter((b) => !isNew(b) && meets(a, b)).map((b): [Use, Use] => [a, b]));
  const by = new Map<string, { name: string; volume: number; in_holes: number }>();
  let unknown = 0;
  for (let n = 0; n < pairs.length; n += 12) {
    const some = pairs.slice(n, n + 12);
    for (const [k, x] of await pairsShare({ text: (t) => studios.get(t)?.text ?? '', kernel: engine }, some)) {
      if ('why' in x) { unknown++; continue; }
      if (x.volume <= LEAST) continue;
      const u = some[k][1], had = by.get(u.id) ?? { name: `${u.id} ${u.name}`, volume: 0, in_holes: 0 };
      by.set(u.id, { ...had, volume: Math.round(Math.max(had.volume, x.volume) * 1000) / 1000, in_holes: had.in_holes + 1 });
    }
  }
  return { by: [...by.values()].sort((a, b) => b.volume - a.volume), unknown };
}
