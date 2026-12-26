import { wholeText } from '../engine/blobs';
import type { HoleInfo } from '../store/doc';
import { tabById, tabDocumentText } from '../store/tabs';
import { quatRotate, type V3 } from '../viewport/math';
import { derivedCopies } from './extras';
import type { AssemblyData } from './model';
import { knownStudio, loadStudio, type PartMesh } from './parts';

/**
 * An assembly as the engine takes one: each Part Studio's text once, each part used once, and a use for every instance and
 * pattern copy where it is now. `instance`, `id` and `part` are for the app, which the engine doesn't read.
 */
export interface Placed {
  docs: string[];
  parts: { doc: number; body: string; name: string; color?: string; tab: string; mesh: PartMesh; /** What its Part Studio's holes are, if not as it's now. */ holes?: HoleInfo[] }[];
  uses: { part: number; name: string; instance: string; /** The instance's, or a copy's own. */ id: string; at: { origin: V3; x: V3; y: V3; z: V3 } }[];
}

export async function placedParts(a: AssemblyData, hiddenToo = false): Promise<Placed> {
  const out: Placed = { docs: [], parts: [], uses: [] };
  // Patterns and replicates place copies from where their instances are, which a replicate finds on its part's faces.
  for (const tab of new Set(a.instances.map((i) => i.tab))) if (tabById(tab)) await loadStudio(tab, tabDocumentText(tab));
  const partOf = (i: { tab: string; body: string }) => knownStudio(i.tab)?.parts.find((p) => p.body === i.body);
  const docAt = new Map<string, number>();
  const partAt = new Map<string, number>();
  const inside = (id: string) => { const s = id.includes('/') && a.subs?.find((x) => x.id === id.slice(0, id.indexOf('/'))); return s ? `${s.name ?? `${tabById(s.tab)?.name ?? 'Assembly'} <${s.number}>`}: ` : ''; };
  const made = derivedCopies(a, partOf).map((c, n) => ({ ...c.of, pose: c.pose, name: null, number: `copy ${n + 1}`, copy: c.id }));
  for (const i of [...a.instances, ...made]) {
    const mesh = partOf(i);
    if (!mesh || !tabById(i.tab) || (i.hidden && !hiddenToo)) continue;
    if (!docAt.has(i.tab)) {
      const text = tabDocumentText(i.tab);
      if (!text) continue;
      docAt.set(i.tab, out.docs.push(await wholeText(text)) - 1);
    }
    const key = `${i.tab} ${i.body}`;
    if (!partAt.has(key)) partAt.set(key, out.parts.push({ doc: docAt.get(i.tab)!, body: mesh.kernel, name: mesh.label, color: mesh.color, tab: i.tab, mesh }) - 1);
    out.uses.push({
      part: partAt.get(key)!,
      name: `${inside(i.id)}${i.name ?? `${mesh.label} <${i.number}>`}`,
      instance: i.id,
      id: 'copy' in i ? i.copy : i.id,
      at: { origin: i.pose.p, x: quatRotate(i.pose.q, [1, 0, 0]), y: quatRotate(i.pose.q, [0, 1, 0]), z: quatRotate(i.pose.q, [0, 0, 1]) },
    });
  }
  return out;
}
