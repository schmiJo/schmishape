import { derivedCopies } from '../assembly/extras';
import type { PartMesh } from '../assembly/parts';
import type { Pose } from '../assembly/solver';
import type { HoleInfo } from '../store/doc';
import type { Stand } from './kinds';

/** A part where it stands: an instance, or a copy a pattern made of one. */
export interface Use { id: string; instance: string; name: string; tab: string; body: string; mesh: PartMesh; pose: Pose; holes?: HoleInfo[] }

/** Every part of an assembly where it is, or where it would be with its instances at `poses`. A pattern's copies go along. */
export function placedUses(s: Stand, poses?: ReadonlyMap<string, Pose>): Use[] {
  const data = poses ? { ...s.data, instances: s.data.instances.map((i) => ({ ...i, pose: poses.get(i.id) ?? i.pose })) } : s.data;
  const out: Use[] = [];
  const add = (id: string, i: (typeof data.instances)[number], pose: Pose, name?: string) => {
    const mesh = s.partOf(i);
    if (mesh) out.push({ id, instance: i.id, name: name ?? s.names.get(i.id) ?? mesh.label, tab: i.tab, body: i.body, mesh, pose, holes: s.holesOf(i.tab) });
  };
  for (const i of data.instances) add(i.id, i, i.pose);
  derivedCopies(data, s.partOf).forEach((c, n) => add(c.id, c.of, c.pose, `${s.partOf(c.of)?.label ?? 'Part'} <copy ${n + 1}>`));
  return out;
}
