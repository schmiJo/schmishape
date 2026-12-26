import { parseAssembly } from '../assembly/model';
import { assemblyOf } from '../assembly/source';
import { placedParts } from '../assembly/placed';
import { rowsOf, type PartsRow } from '../assembly/rows';
import { storage } from '../store/doc';
import { tabById } from '../store/tabs';
import { ends, drawBalloons, look, radiusOf, spread, useAt, type Seen, type Use, type Wanted } from './balloons';
import { noInk, type Ink } from './ink';
import { drawList, listDoubt } from './partslist';
import { roundLines, toModel, type PlacedView, type V2 } from './place';
import { boxOf, depth, FRAME, rect, type SheetText } from './sheet';
import type { DrawingData, DrawingView } from './store';
import { leavesWhole } from './uncut';

/** What the app puts on an assembly's sheet itself: its parts list and balloons, from the assembly as it is now. */
export interface Extras { ink: Ink; list: V2[][]; rows: PartsRow[]; balloons: Map<number, { item: number; name: string; at?: V2; end?: V2; radius: number; why?: string }>; notes: string[]; doubts: string[] }
export const noExtras = (): Extras => ({ ink: noInk(), list: [], rows: [], balloons: new Map(), notes: [], doubts: [] });
/** A sheet as the kernel laid it out. */
export interface Laying { width: number; height: number; views: PlacedView[]; texts: SheetText[]; svg: string }

const isAssembly = (d: DrawingData) => tabById(d.source.tab)?.kind === 'assembly';
/** The assembly's parts, numbered as in its list, which has the hidden ones too, and which of them are on show. */
async function partsOf(d: DrawingData) {
  const a = assemblyOf(d.source.tab), placed = await placedParts(a, true);
  const hidden = new Set(a.instances.filter((i) => i.hidden).map((i) => i.id));
  const all = placed.uses.map((u): Use => ({ id: u.id, item: u.part, mesh: placed.parts[u.part].mesh, at: u.at, wholeIn: d.drawing.views.filter((v) => leavesWhole(v, u, placed)).map((v) => v.id) }));
  return { placed, all, uses: all.filter((_, i) => !hidden.has(placed.uses[i].instance)) };
}
const looked = new WeakMap<PlacedView, { uses: Use[]; seen: Seen | null }>();
const same = (a: Use[], b: Use[]) => a.length === b.length && a.every((x, i) => x.id === b[i].id && x.mesh === b[i].mesh && JSON.stringify([x.at, x.wholeIn]) === JSON.stringify([b[i].at, b[i].wholeIn]));
function seenIn(v: PlacedView, views: DrawingView[], placed: PlacedView[], uses: Use[]) {
  const kept = looked.get(v);
  if (kept && same(kept.uses, uses)) return kept.seen;
  const seen = look(v, views, placed, uses);
  looked.set(v, { uses, seen });
  return seen;
}

/** Where the sheet's lines are, for a balloon to keep off them. */
const segmentsOf = (svg: string, height: number) => [...roundLines(svg).map(({ points }) => points.map(([x, y]) => [x, height - y] as V2)).flatMap((p) => p.slice(1).map((q, i) => [p[i], q] as [V2, V2])), ...[...svg.matchAll(/<polyline points="([^"]*)"/g)].flatMap((m) => {
  const p = m[1].split(' ').map((q) => { const [x, y] = q.split(',').map(Number); return [x, height - y] as V2; });
  return p.slice(1).map((q, i) => [p[i], q] as [V2, V2]);
})];

/** Where the parts list goes on a sheet of this size, for the kernel to keep the views off it. */
export async function listBoxes(d: DrawingData, sheet: { width: number; height: number }): Promise<V2[][]> {
  if (!isAssembly(d) || !d.drawing.parts_list) return [];
  try {
    return drawList(await rowsOf((await partsOf(d)).placed), sheet, d.drawing.parts_list.at, d.drawing.language === 'de').boxes;
  } catch {
    // The sheet says why when the list is drawn.
    return [];
  }
}

export async function extrasOf(d: DrawingData, sheet: Laying): Promise<Extras> {
  const out = noExtras(), { parts_list, views } = d.drawing, balloons = d.drawing.balloons ?? [];
  if (!isAssembly(d) || (!parts_list && !balloons.length)) return out;
  const { placed, all, uses } = await partsOf(d), german = d.drawing.language === 'de';
  if (parts_list) {
    try {
      out.rows = await rowsOf(placed);
      const { ink, boxes } = drawList(out.rows, sheet, parts_list.at, german), doubt = listDoubt(boxes, sheet);
      out.list = boxes;
      out.ink = ink;
      if (doubt) out.doubts.push(`parts list: ${doubt}`);
    } catch (e) {
      out.notes.push(`parts list: it couldn't be worked out. ${(e as Error).message}`);
    }
  }
  const wanted: Wanted[] = [], best = new Map<number, ReturnType<typeof ends>>();
  for (const b of balloons) {
    const use = all.find((u) => u.id === b.instance), v = sheet.views.find((x) => x.id === b.view), text = use ? String(use.item + 1) : '';
    const name = use ? placed.parts[use.item].name : b.instance;
    const fail = (why: string) => { out.balloons.set(b.id, { item: (use?.item ?? -1) + 1, name, radius: 0, why }); out.notes.push(`balloon ${b.id}: ${why}`); };
    if (!use) { fail(`its part, ${b.instance}, isn't in the assembly any more`); continue; }
    if (!v) { fail(`its view, ${b.view}, isn't drawn`); continue; }
    const seen = seenIn(v, views, sheet.views, uses);
    if (seen && !best.has(v.id)) best.set(v.id, ends(v, seen));
    const end = best.get(v.id)?.get(uses.indexOf(use));
    if (!end) { fail(`${name} isn't seen in its view`); continue; }
    wanted.push({ id: b.id, text, end: end.at, view: v, at: b.at });
    out.balloons.set(b.id, { item: use.item + 1, name, end: end.at, radius: radiusOf(text) });
  }
  if (!wanted.length) return out;
  const places = spread(wanted, { ...sheet, tables: out.list, segments: segmentsOf(sheet.svg, sheet.height) }), made = wanted.map((b) => ({ ...b, at: places.get(b.id)! }));
  const ink = drawBalloons(made), texts = sheet.texts.filter((t) => t.shown.trim()).map((t) => ({ t, box: boxOf(t) }));
  for (const k of ['lines', 'circles', 'dots', 'texts'] as const) (out.ink[k] as unknown[]).push(...ink[k]);
  made.forEach((b, i) => {
    const r = radiusOf(b.text), box = rect([b.at[0] - r, b.at[1] - r], [b.at[0] + r, b.at[1] + r]), say = (why: string) => out.doubts.push(`balloon ${b.id}: it ${why}`);
    out.balloons.get(b.id)!.at = b.at;
    if (box[0][0] < FRAME.left || box[0][1] < FRAME.edge || box[2][0] > sheet.width - FRAME.edge || box[2][1] > sheet.height - FRAME.edge) say('goes past the sheet\'s frame');
    const over = texts.find((x) => depth(box, x.box) > 0.8), on = sheet.views.find((v) => v.id !== b.view.id && depth(box, rect(...v.box)) > 1);
    if (over) say(`lies over "${over.t.shown}"`);
    else if (out.list.some((x) => depth(box, x) > 0.5)) say('lies over the parts list');
    else if (on) say(`lies over view ${on.id}`);
    const other = made.slice(0, i).find((x) => Math.hypot(x.at[0] - b.at[0], x.at[1] - b.at[1]) < r + radiusOf(x.text) - 0.5);
    if (other) say(`lies over the one that says ${other.text}`);
  });
  return out;
}

/** The instance a view shows at a place on the sheet, for a balloon to be put on it. */
export function instanceAt(d: DrawingData, placed: PlacedView[], v: PlacedView, at: V2): Promise<string | null> {
  const p = toModel(v, at);
  return partsOf(d).then(({ uses }) => { const s = p && seenIn(v, d.drawing.views, placed, uses), n = s ? useAt(v, s, p) : -1; return uses[n]?.id ?? null; });
}

/**
 * A balloon for each part of the list that has none yet, in as few of these views as show them, the view that shows most of them
 * first. Gives which parts none of the views shows, by name.
 */
export async function numberAll(d: DrawingData, placed: PlacedView[], among: number[]): Promise<{ balloons: { view: number; instance: string }[]; unseen: string[] }> {
  const { placed: parts, all, uses } = await partsOf(d), has = new Set((d.drawing.balloons ?? []).map((b) => all.find((u) => u.id === b.instance)?.item));
  const left = new Set(parts.parts.map((_, i) => i).filter((i) => !has.has(i))), balloons: { view: number; instance: string }[] = [];
  const found = placed.filter((v) => among.includes(v.id)).map((v) => {
    const s = seenIn(v, d.drawing.views, placed, uses), best = new Map<number, { use: Use; clear: number }>();
    // Of a part that's there several times, the one that's seen best, and an instance rather than a copy of it.
    for (const [n, e] of s ? ends(v, s) : []) { const use = uses[n], clear = Math.min(e.clear, 2) + (use.id.includes('.') ? 0 : 0.5), was = best.get(use.item); if (e.clear > 0.25 && (!was || clear > was.clear)) best.set(use.item, { use, clear }); }
    return { v, best };
  });
  while (left.size && found.length) {
    const many = (f: (typeof found)[number]) => [...f.best.keys()].filter((i) => left.has(i)).length;
    found.sort((a, b) => many(b) - many(a));
    const { v, best } = found.shift()!;
    for (const [item, { use }] of [...best].sort((a, b) => a[0] - b[0])) if (left.delete(item)) balloons.push({ view: v.id, instance: use.id });
  }
  return { balloons, unseen: [...left].map((i) => parts.parts[i].name) };
}
/** The parts of the list no balloon says the number of. */
export async function notNumbered(d: DrawingData): Promise<string[]> {
  const { placed, all } = await partsOf(d), has = new Set((d.drawing.balloons ?? []).map((b) => all.find((u) => u.id === b.instance)?.item));
  return placed.parts.flatMap((p, i) => (has.has(i) ? [] : [`${i + 1} ${p.name}`]));
}
