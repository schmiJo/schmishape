import { parseAssembly } from '../assembly/model';
import { assemblyOf } from '../assembly/source';
import { placedParts, type Placed } from '../assembly/placed';
import { standardOf } from '../standard/parts';
import { storage } from '../store/doc';
import type { DrawingSource, DrawingView } from './store';

// Parts a section of an assembly doesn't cut, as shafts, screws and pins are drawn. A view's `whole` lists them by their
// instances, which their pattern copies go along with, and `"screws"` in it stands for every screw, nut and washer that came
// from the standard parts, those put in later too.

export const SCREWS = 'screws';
const isFastener = (tab: string) => { const s = standardOf(tab); return !!s && s.kind !== 'bearing'; };

/** Whether a view leaves this one whole. */
export function leavesWhole(v: Pick<DrawingView, 'type' | 'whole'> | undefined, u: Placed['uses'][number], placed: Placed): boolean {
  if (v?.type !== 'section' || !Array.isArray(v.whole)) return false;
  return v.whole.includes(u.instance) || v.whole.includes(u.id) || (v.whole.includes(SCREWS) && isFastener(placed.parts[u.part].tab));
}

/** The kernel takes each part by a number of its own, as a pattern's copy has no number in the app: its place in the list, from 1. */
export const kernelWhole = (v: DrawingView | undefined, placed: Placed) => placed.uses.flatMap((u, i) => (leavesWhole(v, u, placed) ? [i + 1] : []));

/** An assembly's parts for the list to choose from: each once, with its instances, and whether it's a standard fastener. */
export async function partsToCut(s: DrawingSource): Promise<{ name: string; ids: string[]; fastener: boolean }[]> {
  const placed = await placedParts(assemblyOf(s.tab));
  return placed.parts.map((p, i) => ({ name: p.name, ids: [...new Set(placed.uses.filter((u) => u.part === i).map((u) => u.instance))], fastener: isFastener(p.tab) }));
}
