import type { MeshData } from '../engine/client';

/** Whether a body, by the kernel's name for it, was made by this feature: f3, or f3.2 of several. */
export const madeBy = (name: string, feature: number) => name === `f${feature}` || name.startsWith(`f${feature}.`);

/** What's left of a mesh with only some of its faces and edges, which keep their numbers. Null if that's nothing. */
export function piece(m: MeshData, faces: Set<number>, edges: Set<number>, parts = m.parts): MeshData | null {
  const indices: number[] = [], segments: number[] = [], ids: number[] = [];
  const min: MeshData['min'] = [Infinity, Infinity, Infinity], max: MeshData['max'] = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < m.indices.length; i += 3) {
    if (!faces.has(m.faceIds[m.indices[i]])) continue;
    for (let k = i; k < i + 3; k++) {
      const v = m.indices[k];
      indices.push(v);
      for (let a = 0; a < 3; a++) { const x = m.positions[3 * v + a]; if (x < min[a]) min[a] = x; if (x > max[a]) max[a] = x; }
    }
  }
  if (!indices.length) return null;
  m.segmentIds.forEach((id, k) => {
    if (!edges.has(id)) return;
    ids.push(id);
    for (let a = 6 * k; a < 6 * k + 6; a++) segments.push(m.segments[a]);
  });
  return { ...m, indices: new Uint32Array(indices), segments: new Float32Array(segments), segmentIds: new Uint32Array(ids), parts, min, max };
}

/** The bodies a feature made, without the rest of the model. */
export function bodiesOf(m: MeshData, feature: number): MeshData | null {
  const parts = m.parts.filter((p) => madeBy(p.name, feature));
  return parts.length ? piece(m, new Set(parts.flatMap((p) => p.faces)), new Set(parts.flatMap((p) => p.edges)), parts) : null;
}

/** The feature as a part of its own, for a look at its shape before it's joined to anything, which can take long. */
export function asPart(json: any) {
  const { bodies: _, ...rest } = json;
  return { ...rest, mode: 'new_body' };
}
