import type { MeshData } from '../engine/client';
import { hiddenParts } from '../store/ui';
import type { V3 } from './math';

let last: { of: MeshData; hidden: Set<number>; box: { min: V3; max: V3 } | null } | null = null;
/** The box round the parts of a model that aren't hidden, or null if all of them are. */
export function shownBox(m: MeshData): { min: V3; max: V3 } | null {
  const hidden = hiddenParts();
  if (!m.parts.some((_, i) => hidden.has(i))) return m;
  if (last?.of === m && last.hidden === hidden) return last.box;
  const off = new Uint8Array(m.faces), min: V3 = [Infinity, Infinity, Infinity], max: V3 = [-Infinity, -Infinity, -Infinity];
  for (const i of hidden) for (const f of m.parts[i]?.faces ?? []) off[f] = 1;
  for (let v = 0; v < m.faceIds.length; v++) {
    if (off[m.faceIds[v]]) continue;
    for (let k = 0; k < 3; k++) {
      const p = m.positions[v * 3 + k];
      if (p < min[k]) min[k] = p;
      if (p > max[k]) max[k] = p;
    }
  }
  last = { of: m, hidden, box: min[0] <= max[0] ? { min, max } : null };
  return last.box;
}
