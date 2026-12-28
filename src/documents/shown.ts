import { derivedCopies } from '../assembly/extras';
import type { InstanceData } from '../assembly/model';
import { knownStudio, type PartMesh, type StudioParts } from '../assembly/parts';
import { apply, type Pose } from '../assembly/solver';
import { assemblyOf } from '../assembly/source';
import { ownName } from '../assembly/store';
import type { MeshData } from '../engine/client';
import { partLabel } from '../features/words';
import { hex, meshOf, type Seen } from '../preview/scene';
import { tintsOf } from '../features/tints';
import type { PartLook, SolidInfo } from '../store/doc';
import { tabById } from '../store/tabs';
import { quatRotate, type V3 } from '../viewport/math';
import type { Shown, ShownPart } from './frame';

/** What a Part Studio and an assembly show, put together from their parts, which have been read already. Nothing is built here. */

const HERE: Pose = { p: [0, 0, 0], q: [0, 0, 0, 1] };
/** More corners than this at once would stop the page for seconds. */
const MOST = 20e6;
export const BROKEN = 'A feature in it can’t be built, so this is how it was before that one.';

type Placed = Seen & { tab: string };
/** A part's box, by the kernel if it was asked, and whether that's all of it: a round part's mesh is a little smaller. */
function boxOf(p: PartMesh, tab: string): { box: [V3, V3]; exact: boolean } {
  const box = knownStudio(tab)?.boxes?.[p.kernel];
  return box ? { box, exact: true } : { box: [p.min, p.max], exact: p.faces.length > 0 && p.faces.every((f) => f?.surface === 'plane') };
}
export const span = ([min, max]: [V3, V3]) => min.map((v, k) => max[k] - v) as V3;

function whole(parts: Placed[]): { size: V3 | null; about: boolean } {
  const min: V3 = [Infinity, Infinity, Infinity], max: V3 = [-Infinity, -Infinity, -Infinity];
  let about = false;
  const add = (v: V3) => { for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k], v[k]); max[k] = Math.max(max[k], v[k]); } };
  for (const { part, pose, tab } of parts) {
    const { box, exact } = boxOf(part, tab);
    if (!exact) about = true;
    // Turned by quarters, its box stays a box. Otherwise that would be too large.
    const straight = ([[1, 0, 0], [0, 1, 0]] as V3[]).every((x) => quatRotate(pose.q, x).some((c) => Math.abs(c) > 1 - 1e-9));
    if (straight) for (const v of box) add(apply(pose, v));
    else {
      about = true;
      for (let i = 0; i < part.positions.length; i += 3) add(apply(pose, [part.positions[i], part.positions[i + 1], part.positions[i + 2]]));
    }
  }
  return { size: parts.length ? span([min, max]) : null, about };
}

function model(parts: Placed[], list: ShownPart[], notes: string[]): Shown {
  if (parts.reduce((n, p) => n + p.part.indices.length, 0) > MOST) throw new Error('It has too many faces to preview. Open it to see it.');
  const { mesh, colors } = meshOf(parts);
  return { kind: 'model', mesh, colors: [...colors], parts: list, notes, ...whole(parts) };
}

const row = (part: PartMesh, tab: string, name: string): ShownPart => {
  const { box, exact } = boxOf(part, tab);
  return { name, count: 1, size: span(box), color: part.color ?? part.tint, ...(exact ? {} : { about: true }) };
};

export const studioShown = (tab: string, s: StudioParts): Shown => ({ ...model(s.parts.map((part) => ({ part, pose: HERE, tab })), s.parts.map((p) => row(p, tab, p.label)), s.failed ? [BROKEN] : []), ...(s.failed ? { failed: s.failed } : {}) });

/** The Part Studios an assembly has parts of, and still has. */
export const studiosIn = (tab: string) => [...new Set(assemblyOf(tab).instances.map((i) => i.tab))].filter((x) => tabById(x));

/** `notes` are of those that couldn't be read. */
export function assemblyShown(tab: string, notes: string[] = []): Shown {
  const data = assemblyOf(tab);
  const partOf = (i: InstanceData) => (tabById(i.tab) ? knownStudio(i.tab)?.parts.find((p) => p.body === i.body) : undefined);
  const placed = [...data.instances.filter((i) => !i.hidden).map((i) => ({ i, pose: i.pose })), ...derivedCopies(data, partOf).map((c) => ({ i: c.of, pose: c.pose }))];
  const seen: Placed[] = [], list = new Map<PartMesh, ShownPart>();
  let gone = 0;
  for (const { i, pose } of placed) {
    const part = partOf(i);
    if (!part) { gone++; continue; }
    seen.push({ part, pose, tab: i.tab });
    const known = list.get(part);
    if (known) known.count++;
    else list.set(part, row(part, i.tab, ownName({ ...i, name: null }).replace(/ <[^<>]*>$/, '')));
  }
  const said = gone && !notes.length ? [`${gone === 1 ? 'One part isn’t' : `${gone} parts aren’t`} in the document any more.`] : [];
  return model(seen, [...list.values()], [...notes, ...said]);
}

/** What a Part Studio shows from its shape as the kernel gave it, without taking its parts out one by one. */
export function shapeShown(mesh: MeshData | null, looks: Record<string, PartLook>, solid: SolidInfo | null, failed: boolean): Shown {
  const notes = failed ? [BROKEN] : [];
  if (!mesh?.indices.length) return model([], [], notes);
  if (mesh.indices.length > MOST) throw new Error('It has too many faces to preview. Open it to see it.');
  const partOf = new Int32Array(mesh.faces).fill(-1), colors: [number, V3][] = [], tints = tintsOf(mesh.parts);
  mesh.parts.forEach((p, i) => {
    const c = hex(looks[p.name]?.color ?? tints.get(p.name) ?? '');
    for (const f of p.faces) { partOf[f] = i; if (c) colors.push([f, c]); }
  });
  const boxes = mesh.parts.map((): [V3, V3] => [[Infinity, Infinity, Infinity], [-Infinity, -Infinity, -Infinity]]);
  for (let v = 0; v < mesh.faceIds.length; v++) {
    const box = boxes[partOf[mesh.faceIds[v]]];
    if (box) for (let k = 0; k < 3; k++) { const x = mesh.positions[v * 3 + k]; if (x < box[0][k]) box[0][k] = x; if (x > box[1][k]) box[1][k] = x; }
  }
  // The kernel has said how large all of it is, which for one part is that part's size.
  const exact = !!solid && mesh.parts.every((p) => !p.sheet), all: [V3, V3] = exact ? [solid.bounds_min, solid.bounds_max] : [mesh.min, mesh.max];
  const parts = mesh.parts.flatMap((p, i): ShownPart[] => (p.faces.length ? [{ name: partLabel(mesh.parts, p.name, looks), count: 1, size: span(exact && mesh.parts.length === 1 ? all : boxes[i]), color: looks[p.name]?.color ?? tints.get(p.name), ...(exact && mesh.parts.length === 1 ? {} : { about: true }) }] : []));
  return { kind: 'model', mesh, colors, parts, notes, size: span(all), about: !exact };
}
