import { engine } from '../engine/client';
import { onMeasuring } from '../engine/measuring';
import { gramsOf, outgrown, type Weighed } from '../features/mass';
import { tabById } from '../store/tabs';
import type { Placed } from './placed';

/** A row of the parts list. Volume is mm³, and mass grams, for a part with a material or one with a mass or density of its own. */
export interface PartsRow { name: string; studio: string; count: number; material: string | null; volume: number; mass: number | null; /** What was typed for it in place of a material. */ own?: 'mass' | 'density'; /** Its mass was typed when it had another volume. */ outgrown?: boolean }

/** Each part's exact volume, by its Part Studio's text and its body, as working it out builds the part. */
const volumes = new Map<string, Map<string, number>>();
onMeasuring(() => volumes.clear());
async function volumesOf(placed: Pick<Placed, 'docs' | 'parts'>): Promise<number[]> {
  const known = (p: Placed['parts'][number]) => volumes.get(placed.docs[p.doc])?.get(p.body);
  const wanted = placed.parts.filter((p) => !p.mesh.sheet && known(p) === undefined);
  if (wanted.length) {
    const r = await engine.assembly({ do: 'parts', name: 'Parts', docs: placed.docs, parts: wanted.map(({ doc, body, name }) => ({ doc, body, name })), uses: [] });
    if (!r.ok) throw new Error(r.error);
    // Only the texts in use now are kept.
    for (const text of [...volumes.keys()]) if (volumes.size > 60 && !placed.docs.includes(text)) volumes.delete(text);
    wanted.forEach((p, i) => {
      const text = placed.docs[p.doc];
      if (!volumes.has(text)) volumes.set(text, new Map());
      volumes.get(text)!.set(p.body, r.parts![i].volume);
    });
  }
  return placed.parts.map((p) => (p.mesh.sheet ? 0 : known(p)!));
}

/** An assembly's parts list, each part once, in the order they came in. Its places are the item numbers, in a drawing too. */
export async function rowsOf(placed: Placed): Promise<PartsRow[]> {
  const exact = await volumesOf(placed);
  return placed.parts.map((p, i) => {
    // A surface weighs nothing that could be told, whatever was typed.
    const of: Weighed = p.mesh.sheet ? { material: p.mesh.material } : p.mesh;
    return {
      name: p.name,
      studio: tabById(p.tab)?.name ?? '',
      count: placed.uses.filter((u) => u.part === i).length,
      material: p.mesh.material ?? null,
      volume: exact[i],
      mass: gramsOf(of, exact[i]),
      ...(of.mass ? { own: of.mass.grams !== undefined ? 'mass' as const : 'density' as const } : {}),
      ...(outgrown(of, exact[i]) ? { outgrown: true } : {}),
    };
  });
}
