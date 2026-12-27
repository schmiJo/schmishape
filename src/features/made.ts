import { createEffect, createSignal, on } from 'solid-js';
import { doc, edgeList, faceList } from '../store/doc';
import { inAssembly } from '../store/tabs';
import { selectedCurve, selectedParts, selectedRegions, selection } from '../store/ui';
import { activeDef } from './dialog';

/** An edge's name is those of the two faces it's between, with a bar, and a face's own name can have bars in brackets. */
function sides(name: string) {
  const out = [''];
  let deep = 0;
  for (const c of name) {
    if (c === '[') deep++;
    if (c === ']') deep--;
    if (c === '|' && !deep) out.push('');
    else out[out.length - 1] += c;
  }
  return out;
}

/** The feature that made a face or an edge, by its name. An edge is made by the later of its two faces' features. */
export function madeBy(name: string | undefined): number | null {
  const at = sides(name ?? '').map((s) => Number(/^f(\d+)[:.]/.exec(s)?.[1] ?? NaN)).map((id) => doc.features.findIndex((f) => f.id === id));
  return doc.features[Math.max(...at)]?.id ?? null;
}

/** The features and sketches that what's selected in the view is from, for the list to light them. */
export const [madeSelected, setMadeSelected] = createSignal<number[]>([], { equals: (a, b) => a.length === b.length && a.every((x, i) => x === b[i]) });

/** Keeps those up to date. A part picked in its list is from many features, so none of them is lit for it. */
export function followSelection() {
  let turn = 0;
  createEffect(on([selection, selectedRegions, selectedCurve, selectedParts, activeDef, inAssembly, () => doc.features.length], async ([sel, regions, curve, parts, dialog, asm]) => {
    const mine = ++turn, points = sel.points ?? [];
    if (dialog || asm || parts.length) return void setMadeSelected([]);
    const ids = new Set<number | null>([regions?.sketch ?? null, curve?.sketch ?? null]);
    if (sel.faces.length || sel.edges.length || points.length) {
      const [faces, edges] = await Promise.all([faceList(), edgeList()]).catch(() => [[], []]);
      if (mine !== turn) return;
      for (const i of sel.faces) ids.add(madeBy(faces[i]?.name));
      for (const i of sel.edges) ids.add(madeBy(edges[i]?.name));
      for (const { ref } of points as { ref: any }[]) ids.add(typeof ref?.sketch === 'number' ? ref.sketch : Array.isArray(ref?.faces) ? madeBy(ref.faces.join('|')) : null);
    }
    setMadeSelected(doc.features.map((f) => f.id as number).filter((id) => ids.has(id)));
  }));
}
