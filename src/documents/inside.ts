import { derivedCopies } from '../assembly/extras';
import type { InstanceData } from '../assembly/model';
import { asked, knownStudio, loadStudio, type PartMesh } from '../assembly/parts';
import { assemblyOf } from '../assembly/source';
import { ownName } from '../assembly/store';
import { drawingError, rendered } from '../drawing/store';
import { storeBlob } from '../engine/blobs';
import { meshOf, type Seen } from '../preview/scene';
import { tidyError } from '../store/doc';
import { drawingHooks, setTabs, tabById, tabDocumentText } from '../store/tabs';
import { apply, type Pose } from '../assembly/solver';
import { quatRotate, type V3 } from '../viewport/math';
import type { Shown, ShownPart } from './frame';
import { tabsIn } from './read';

/**
 * What runs in the frame of apart.ts: it works out what a tab of the document shows, with the code that does so for the
 * open one. No tab is ever opened here, so nothing waits for a view.
 */

export async function start(blobs: Record<string, string>) {
  asked.boxes = true;
  for (const [hash, text] of Object.entries(blobs)) await storeBlob(hash, text);
  setTabs(tabsIn(localStorage.getItem('schmishape.tabs')).tabs);
}

const HERE: Pose = { p: [0, 0, 0], q: [0, 0, 0, 1] };
/** More corners than this at once would stop the page for seconds. */
const MOST = 20e6;
/** A part's box, by the kernel. */
const boxOf = (p: PartMesh, tab: string): [V3, V3] => knownStudio(tab)?.boxes?.[p.kernel] ?? [p.min, p.max];
const span = ([min, max]: [V3, V3]) => min.map((v, k) => max[k] - v) as V3;

function whole(parts: (Seen & { tab: string })[]): { size: V3 | null; about: boolean } {
  const min: V3 = [Infinity, Infinity, Infinity], max: V3 = [-Infinity, -Infinity, -Infinity];
  let about = false;
  const add = (v: V3) => { for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k], v[k]); max[k] = Math.max(max[k], v[k]); } };
  for (const { part, pose, tab } of parts) {
    // Turned by quarters, its box stays a box. Otherwise that would be too large.
    const straight = ([[1, 0, 0], [0, 1, 0]] as V3[]).every((x) => quatRotate(pose.q, x).some((c) => Math.abs(c) > 1 - 1e-9));
    if (straight) for (const v of boxOf(part, tab)) add(apply(pose, v));
    else {
      about = true;
      for (let i = 0; i < part.positions.length; i += 3) add(apply(pose, [part.positions[i], part.positions[i + 1], part.positions[i + 2]]));
    }
  }
  return { size: parts.length ? span([min, max]) : null, about };
}

function model(parts: (Seen & { tab: string })[], list: ShownPart[], notes: string[]): Shown {
  if (parts.reduce((n, p) => n + p.part.indices.length, 0) > MOST) throw new Error('It has too many faces to preview. Open it to see it.');
  const { mesh, colors } = meshOf(parts);
  return { kind: 'model', mesh, colors: [...colors], parts: list, notes, ...whole(parts) };
}

async function read(tab: string) {
  const s = await loadStudio(tab, tabDocumentText(tab));
  if (s.error) throw new Error(tidyError(s.error));
  return s;
}

export async function show(id: string, say: (what: string) => void): Promise<Shown> {
  const t = tabById(id);
  if (!t) throw new Error('That tab isn’t in the document.');
  if (t.kind === 'part-studio') {
    say(`Building ${t.name}`);
    const s = await read(id);
    return model(s.parts.map((part) => ({ part, pose: HERE, tab: id })), s.parts.map((p) => ({ name: p.label, count: 1, size: span(boxOf(p, id)), color: p.color })), s.failed ? ['A feature in it can’t be built, so this is how it was before that one.'] : []);
  }
  if (t.kind === 'assembly') {
    const data = assemblyOf(id), used = [...new Set(data.instances.map((i) => i.tab))].filter((x) => tabById(x)), notes: string[] = [];
    for (const [n, x] of used.entries()) {
      say(`Building ${tabById(x)!.name}${used.length > 1 ? `, ${n + 1} of ${used.length}` : ''}`);
      await read(x).catch((e) => notes.push(`${tabById(x)!.name} couldn’t be built. ${(e as Error).message}`));
    }
    const partOf = (i: InstanceData) => (tabById(i.tab) ? knownStudio(i.tab)?.parts.find((p) => p.body === i.body) : undefined);
    const placed = [...data.instances.filter((i) => !i.hidden).map((i) => ({ i, pose: i.pose })), ...derivedCopies(data, partOf).map((c) => ({ i: c.of, pose: c.pose }))];
    const seen: (Seen & { tab: string })[] = [], list = new Map<PartMesh, ShownPart>();
    let gone = 0;
    for (const { i, pose } of placed) {
      const part = partOf(i);
      if (!part) { gone++; continue; }
      seen.push({ part, pose, tab: i.tab });
      const row = list.get(part);
      if (row) row.count++;
      else list.set(part, { name: ownName({ ...i, name: null }).replace(/ <[^<>]*>$/, ''), count: 1, size: span(boxOf(part, i.tab)), color: part.color });
    }
    if (gone && !notes.length) notes.push(`${gone === 1 ? 'One part isn’t' : `${gone} parts aren’t`} in the document any more.`);
    return model(seen, [...list.values()], notes);
  }
  if (t.kind === 'drawing') {
    say(`Drawing ${t.name}`);
    await drawingHooks.enter(id);
    drawingHooks.leave();
    const r = rendered(), wrong = drawingError();
    if (!r) throw new Error(wrong ? tidyError(wrong) : 'It can’t be drawn.');
    return { kind: 'sheet', svg: r.svg, width: r.width, height: r.height, scale: r.scale };
  }
  throw new Error('There’s nothing to show of a folder.');
}
