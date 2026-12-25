import { createSignal } from 'solid-js';
import { engine, type AssemblyResult } from '../engine/client';
import { base64Bytes, saveBlob } from '../files';
import { MATERIALS } from '../features/mass';
import { activeTabId, tabById } from '../store/tabs';
import { toast } from '../store/ui';
import { placedParts, type Placed } from './placed';
import { asm, assemblyRead } from './store';
import { besidesThreads } from '../standard/thread';

/** What the panel beside an assembly shows: its parts list, or the parts that run into each other. */
export type Report = 'parts' | 'interference';
export const [report, setReport] = createSignal<Report | null>(null);
export const [reportBusy, setReportBusy] = createSignal(false);

/** A row of the parts list. Volume is mm³, and mass grams, for a part with a material. */
export interface PartsRow { name: string; studio: string; count: number; material: string | null; volume: number; mass: number | null }
export const [partsRows, setPartsRows] = createSignal<PartsRow[]>([]);

/** What they weigh together, or null if none has a mass, and those that have none. */
export function partsMass(): { grams: number | null; without: PartsRow[] } {
  const known = partsRows().filter((r) => r.mass !== null && r.volume);
  return { grams: known.length ? known.reduce((t, r) => t + r.mass! * r.count, 0) : null, without: partsRows().filter((r) => !known.includes(r)) };
}

export interface Clash { a: string; b: string; instances: string[]; volume: number | null; why?: string; /** How far off the volume can be, for parts within rounding of only touching. */ offBy?: number }
/** Two parts that only share the thread one is screwed into the other by, which isn't counted. */
export interface Threaded { a: string; b: string; instances: string[] }
/** Null until it's been checked, with which assembly and how its parts stood then. */
const [checked, setChecked] = createSignal<{ list: Clash[]; threaded: Threaded[]; of: string; tab: string } | null>(null);
const shape = () => JSON.stringify(asm().instances.map((i) => [i.id, i.tab, i.body, i.hidden, i.pose]));
export const clashes = () => (checked()?.tab === activeTabId() ? checked() : null);
export const clashesStale = () => !!clashes() && clashes()!.of !== shape();
/** Pairs the kernel couldn't tell about, which may be in the same place all the same. */
export const unchecked = () => (clashes()?.list ?? []).filter((c) => c.volume === null);

const forEngine = (p: Pick<Placed, 'docs' | 'parts' | 'uses'>) => ({
  docs: p.docs,
  parts: p.parts.map(({ doc, body, name, color }) => ({ doc, body, name, ...(color ? { color } : {}) })),
  uses: p.uses.map(({ part, name, at }) => ({ part, name, at })),
});

export async function ask(doing: string, placed: Pick<Placed, 'docs' | 'parts' | 'uses'>): Promise<AssemblyResult> {
  const r = await engine.assembly({ do: doing, name: tabById(activeTabId())?.name ?? 'Assembly', ...forEngine(placed) });
  if (!r.ok) throw new Error(r.error);
  return r;
}

let asked = 0;
/** Works the parts list out again. It's every part, hidden or not, as a list to buy or make from should be. Gives why it couldn't, if so. */
export async function readPartsList(): Promise<string | null> {
  const mine = ++asked;
  await assemblyRead();
  if (mine !== asked) return null;
  const placed = await placedParts(asm(), true);
  try {
    const exact = placed.parts.length ? (await ask('parts', placed)).parts! : [];
    if (mine !== asked) return null;
    const rows = placed.parts.map((p, i): PartsRow => {
      const density = MATERIALS.find((m) => m.name === p.mesh.material)?.density;
      const volume = p.mesh.sheet ? 0 : exact[i].volume;
      return {
        name: p.name,
        studio: tabById(p.tab)?.name ?? '',
        count: placed.uses.filter((u) => u.part === i).length,
        material: p.mesh.material ?? null,
        volume,
        mass: density === undefined ? null : volume * density * 1e-3,
      };
    });
    setPartsRows(rows);
    return null;
  } catch (e) {
    const why = `The parts list couldn't be worked out. ${(e as Error).message}`;
    if (mine === asked) toast(why, 'error');
    return why;
  }
}

let checking: Promise<string | null> | null = null;
/**
 * Looks for parts in the same place as each other, among those shown. Parts that only touch don't count. Gives why it
 * couldn't, if so: then what it found before says nothing about the parts now.
 */
export function checkInterference(): Promise<string | null> {
  checking ??= checkNow().finally(() => { checking = null; });
  return checking;
}

async function checkNow(): Promise<string | null> {
  let why: string | null = null;
  setReportBusy(true);
  // One that's still being opened has nothing in it yet, and would be found clear.
  await assemblyRead();
  const of = shape();
  const tab = activeTabId();
  try {
    const placed = await placedParts(asm());
    const r = placed.uses.length > 1 ? await ask('interference', placed) : { found: [], unknown: [] };
    const pair = (x: { a: number; b: number }) => ({ a: placed.uses[x.a].name, b: placed.uses[x.b].name, instances: [placed.uses[x.a].instance, placed.uses[x.b].instance] });
    // A screw in its thread shares the thread with what it's in. Whatever else it runs into still counts.
    const all = [...r.found!, ...r.unknown!], besides = await besidesThreads(placed, all.map((x) => ({ a: placed.uses[x.a], b: placed.uses[x.b] })), ask);
    const list: Clash[] = [], threaded: Threaded[] = [];
    all.forEach((x, i) => {
      const rest = besides[i] ?? ('why' in x ? { why: x.why } : x);
      if ('why' in rest) list.push({ ...pair(x), volume: null, why: rest.why });
      else if (rest.volume > 0) list.push({ ...pair(x), volume: rest.volume, ...(rest.off_by ? { offBy: rest.off_by } : {}) });
      else threaded.push(pair(x));
    });
    setChecked({ of, tab, threaded, list: list.sort((x, y) => (y.volume ?? -1) - (x.volume ?? -1)) });
  } catch (e) {
    why = `The check couldn't finish. ${(e as Error).message}`;
    toast(why, 'error');
  }
  setReportBusy(false);
  return why;
}

const fileName = () => (tabById(activeTabId())?.name ?? 'assembly').replace(/[^\w\- ]+/g, '').trim() || 'assembly';

/** The parts shown, where they are: a STEP assembly's text of named parts, or one STL of it all in base64. */
export async function assemblyFile(format: 'step' | 'stl'): Promise<string> {
  const placed = await placedParts(asm());
  if (!placed.uses.length) throw new Error('There are no parts on show to export.');
  return (await ask(format, placed)).data!;
}

export async function exportAssembly(format: 'step' | 'stl') {
  try {
    const data = await assemblyFile(format);
    const blob = format === 'step' ? new Blob([data], { type: 'application/step' }) : new Blob([base64Bytes(data) as BlobPart], { type: 'model/stl' });
    await saveBlob(blob, `${fileName()}.${format}`, `${format.toUpperCase()} file`, `.${format}`);
  } catch (e) {
    toast(`The assembly couldn't be exported. ${(e as Error).message}`, 'error');
  }
}

/** The parts list as a spreadsheet opens it. */
export async function savePartsCsv() {
  // A cell starting with one of these is run as a formula by a spreadsheet.
  const cell = (v: string | number) => `"${String(v).replace(/^([=+\-@])/, "'$1").replaceAll('"', '""')}"`;
  const round = (v: number) => Number(v.toFixed(3));
  const { grams, without } = partsMass();
  const lines = [
    ['Item', 'Part', 'Part Studio', 'Quantity', 'Material', 'Volume each (mm³)', 'Mass each (g)', 'Mass total (g)'],
    ...partsRows().map((r, i) => [i + 1, r.name, r.studio, r.count, r.material ?? '', round(r.volume), r.mass === null ? '' : round(r.mass), r.mass === null ? '' : round(r.mass * r.count)]),
    ['', 'Total', '', partsRows().reduce((t, r) => t + r.count, 0), without.length ? `Mass without ${without.map((r) => r.name).join(', ')}` : '', '', '', grams === null ? '' : round(grams)],
  ];
  await saveBlob(new Blob([`﻿${lines.map((l) => l.map(cell).join(',')).join('\r\n')}\r\n`], { type: 'text/csv' }), `${fileName()} parts.csv`, 'CSV file', '.csv');
}
