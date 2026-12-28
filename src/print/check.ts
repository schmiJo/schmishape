import { createSignal } from 'solid-js';
import { placedParts } from '../assembly/placed';
import { asm, instanceById, partOf } from '../assembly/store';
import type { PartMesh } from '../assembly/parts';
import type { Pose } from '../assembly/solver';
import { saveBlob, toExport } from '../files';
import { partLabel } from '../features/words';
import { appWith, commit, doc, faceList, mesh, partLooks, type FaceInfo } from '../store/doc';
import { activeTab, inAssembly, tabById, tabDocumentText } from '../store/tabs';
import { toast } from '../store/ui';
import type { MeshData } from '../engine/client';
import type { V3 } from '../viewport/math';
import type { PartShape } from './solid';
import type { CheckAsk, Checked, MfAsk, Thinnest, WallAsk } from './worker';
import { isUnder, type Tip, type Wall } from './walls';

/**
 * What a Part Studio's print checks go by. It's kept in the document's own app data, under `print`, with only what isn't
 * the default. `up` says which way each part lies, by the kernel's name for it: `z` or `-x`, or `face:` and the key of the
 * flat face it lies on.
 */
export interface PrintSettings { wall: number; overhang: number; bridge: number; bed: V3; up: Record<string, string> }
export const DEFAULTS: Readonly<PrintSettings> = { wall: 1.2, overhang: 45, bridge: 10, bed: [220, 220, 250], up: {} };
export const AXES: Readonly<Record<string, V3>> = { z: [0, 0, 1], '-z': [0, 0, -1], x: [1, 0, 0], '-x': [-1, 0, 0], y: [0, 1, 0], '-y': [0, -1, 0] };
export const AXIS_NAMES = Object.keys(AXES);

const between = (v: unknown, least: number, most: number, or: number) => (typeof v === 'number' && v >= least && v <= most ? v : or);
export function settingsIn(app: any): PrintSettings {
  const p = app?.print ?? {};
  return {
    wall: between(p.wall, 0.01, 1000, DEFAULTS.wall), overhang: between(p.overhang, 0, 89, DEFAULTS.overhang), bridge: between(p.bridge, 0, 1000, DEFAULTS.bridge),
    bed: DEFAULTS.bed.map((v, i) => between(p.bed?.[i], 1, 100000, v)) as V3,
    up: Object.fromEntries(Object.entries(p.up && typeof p.up === 'object' ? p.up : {}).filter((x): x is [string, string] => typeof x[1] === 'string')),
  };
}

/** What's wrong with settings someone gives, in a sentence, or null. */
export function wrongSettings(s: Partial<PrintSettings>): string | null {
  const bad = (v: unknown, least: number, most: number) => v !== undefined && !(typeof v === 'number' && v >= least && v <= most);
  if (bad(s.wall, 0.01, 1000)) return 'The thinnest wall allowed is a length in mm, like 1.2.';
  if (bad(s.overhang, 0, 89)) return 'The steepest overhang is from 0 to 89 degrees from the vertical.';
  if (bad(s.bridge, 0, 1000)) return 'The longest bridge is a length in mm, or 0 for none.';
  if (s.bed !== undefined && !(Array.isArray(s.bed) && s.bed.length === 3 && s.bed.every((v) => !bad(v, 1, 100000)))) return 'The bed is its width, depth and height in mm, like 220, 220 and 250.';
  return null;
}

/** Changes the open Part Studio's print settings, as one step to undo. What's the default again isn't kept. */
export async function setPrintSettings(patch: Partial<PrintSettings>) {
  const now = { ...settingsIn(doc.app), ...patch };
  const kept = Object.fromEntries(Object.entries({ ...now, up: Object.fromEntries(Object.entries(now.up).filter(([, v]) => v !== 'z')) }).filter(([k, v]) => JSON.stringify(v) !== JSON.stringify(DEFAULTS[k as keyof PrintSettings])));
  if (JSON.stringify(kept) === JSON.stringify(doc.app?.print ?? {})) return;
  await commit('app_set', appWith({ print: Object.keys(kept).length ? kept : undefined }));
}

/** The part a check is of: its mesh with its own faces' numbers, what's known of them, and where it stands in an assembly. */
export interface Target { key: string; body: string; name: string; color?: string; shape: PartShape; faces: (FaceInfo | undefined)[]; settings: PrintSettings; studio: string }

const shapes = new WeakMap<object, Map<string, { key: string; shape: PartShape }>>();
let made = 0;
/** One part's triangles out of a mesh, with a name that's the same as long as the mesh is. */
function cutOut(m: MeshData | PartShape, body: string, faces?: number[]) {
  let of = shapes.get(m);
  if (!of) shapes.set(m, (of = new Map()));
  let s = of.get(body);
  if (s) return s;
  let shape: PartShape = { positions: m.positions, normals: m.normals, faceIds: m.faceIds, indices: m.indices };
  if (faces) {
    const set = new Set(faces), number = new Int32Array(m.faceIds.length).fill(-1), from: number[] = [], indices: number[] = [];
    for (let i = 0; i < m.indices.length; i++) {
      const v = m.indices[i];
      if (!set.has(m.faceIds[v])) continue;
      if (number[v] < 0) number[v] = from.push(v) - 1;
      indices.push(number[v]);
    }
    const three = (a: ArrayLike<number>) => Float32Array.from({ length: from.length * 3 }, (_, i) => a[from[Math.floor(i / 3)] * 3 + (i % 3)]);
    shape = { positions: three(m.positions), normals: three(m.normals), faceIds: Uint32Array.from(from, (v) => m.faceIds[v]), indices: Uint32Array.from(indices) };
  }
  of.set(body, (s = { key: `p${++made}`, shape }));
  return s;
}

export const solidParts = () => (mesh()?.parts ?? []).filter((p) => !p.sheet);

/** A part of the open Part Studio by the kernel's name for it, or of the open assembly by its instance. */
export async function targetOf(which: string): Promise<Target | null> {
  const m = mesh();
  if (inAssembly()) {
    const i = instanceById(which), part = i && partOf(i);
    if (!i || !part || part.sheet) return null;
    let app: any = null;
    try { app = JSON.parse(tabDocumentText(i.tab) ?? '{}').app; } catch { /* Then it's the defaults. */ }
    return { ...cutOut(part, part.body), body: part.kernel, name: i.name ?? `${part.label} <${i.number}>`, color: part.color, faces: part.faces, settings: settingsIn(app), studio: tabById(i.tab)?.name ?? '' };
  }
  const part = m?.parts.find((p) => p.name === which && !p.sheet);
  if (!m || !part) return null;
  const faces = await faceList(), looks = partLooks();
  if (mesh() !== m) return targetOf(which);
  return { ...cutOut(m, part.name, part.faces), body: part.name, name: partLabel(m.parts, part.name, looks), color: looks[part.name]?.color, faces, settings: settingsIn(doc.app), studio: activeTab()?.name ?? '' };
}

/** Which way is up for a part, by what's kept of it. `lost` if that's a face it no longer has. */
export function upFor(t: Pick<Target, 'faces' | 'body' | 'shape'>, said: string | undefined): { up: V3; lost: boolean; face: number | null } {
  if (said === undefined) return { up: AXES.z, lost: false, face: null };
  if (AXES[said]) return { up: AXES[said], lost: false, face: null };
  const own = new Set(Array.from(t.shape.faceIds)), key = said.replace(/^face:/, ''), at = t.faces.findIndex((f, i) => f && own.has(i) && f.surface === 'plane' && (f.key === key || f.name === key));
  if (at < 0) return { up: AXES.z, lost: true, face: null };
  const n = t.faces[at]!.normal, l = Math.hypot(...n);
  return { up: [-n[0] / l, -n[1] / l, -n[2] / l], lost: false, face: at };
}

let worker: Worker | null = null, next = 1, sent = '';
/** What's asked, in turn. Only the first is with the worker, so one that isn't wanted any more can go without the others. */
interface Asked { id: number; what: CheckAsk | WallAsk | MfAsk; done: (r: any) => void; failed: (e: Error) => void }
let line: Asked[] = [];
function post() {
  const a = line[0];
  if (!a) return;
  worker ??= started();
  // A part goes over once, not with each change of a setting.
  const what = a.what.do !== '3mf' && a.what.key === sent ? { ...a.what, shape: undefined } : a.what;
  if (what.do !== '3mf') sent = what.key;
  worker.postMessage({ id: a.id, ask: what });
}
function started() {
  const w = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
  sent = '';
  w.onmessage = ({ data }) => {
    if (line[0]?.id !== data.id) return;
    const a = line.shift()!;
    if (data.error) { sent = ''; a.failed(new Error(data.error)); } else a.done(data.result);
    post();
  };
  w.onerror = (e) => { w.terminate(); worker = null; sent = ''; for (const a of line.splice(0)) a.failed(new Error(e.message || 'it stopped')); };
  return w;
}
/** Lets go of something asked. The worker hears nothing while it's at work, so if it's at this it's ended, and a new one goes on with the rest. */
function letGo(id: number) {
  const at = line.findIndex((a) => a.id === id);
  if (at < 0) return;
  const [a] = line.splice(at, 1);
  if (!at) {
    worker?.terminate();
    worker = null;
    post();
  }
  a.failed(new Error('It isn’t wanted any more.'));
}
function ask<T>(what: CheckAsk | WallAsk | MfAsk, id = next++): Promise<T> {
  return new Promise((done, failed) => { if (line.push({ id, what, done, failed }) === 1) post(); });
}

export function checkPart(t: Target, set: PrintSettings, up: V3): Promise<Checked> {
  return ask<Checked>({ do: 'check', key: t.key, shape: t.shape, wall: set.wall, lay: { overhang: set.overhang, bridge: set.bridge, bed: [...set.bed] as V3 }, up });
}

const known = new WeakMap<PartMesh, { wall: number; found: Promise<Thinnest>; id: number; wanted: number }>();
/** How thin a part gets, for a check. It's worked out once for each mesh and limit, and ended when nobody who asked wants it any more. */
export function thinnestOf(part: PartMesh, wall: number, signal?: AbortSignal): Promise<Thinnest> {
  signal?.throwIfAborted();
  let is = known.get(part);
  if (is?.wall !== wall) {
    const { key, shape } = cutOut(part, part.body), id = next++, made = { wall, id, wanted: 0, found: ask<Thinnest>({ do: 'wall', key, shape, wall }, id) };
    known.set(part, (is = made));
    made.found.catch(() => { if (known.get(part) === made) known.delete(part); });
  }
  const one = is!;
  one.wanted++;
  signal?.addEventListener('abort', () => {
    if (--one.wanted) return;
    if (known.get(part) === one) known.delete(part);
    letGo(one.id);
  }, { once: true });
  return one.found;
}

/** Walls alike in thickness are one line of the list, as the teeth of a gear: the first is shown first, and then the rest. */
export function alike<W extends Wall>(places: W[]): W[][] {
  const out: W[][] = [];
  for (const w of places) {
    const g = out.at(-1);
    if (g && g[0].runsOut === w.runsOut && w.thickness - g[0].thickness <= Math.max(0.01, w.offBy)) g.push(w);
    else out.push([w]);
  }
  return out;
}
/** The walls under what's allowed, and the thinnest one there is, whether or not it's under. */
export const tooThin = <W extends Wall>(r: { places: W[] }, limit: number) => r.places.filter((w) => isUnder(w, limit));

/** The tips narrower than what's allowed. */
export const tooNarrow = <T extends Tip>(r: { tips: T[] }, limit: number) => r.tips.filter((x) => isUnder({ thickness: x.width, offBy: x.offBy }, limit));

export const [printOpen, setPrintOpen] = createSignal(false);
/** The part the panel is about: the kernel's name for it, or an instance. */
export const [printPart, setPrintPart] = createSignal<string | null>(null);
/** What the view shows of the check: triangles where the walls are too thin and where it overhangs, and the place clicked. */
export interface Marks { thin: Float32Array; over: Float32Array; line: [V3, V3] | null; /** The place clicked: its triangles, if it's an area, and where it is. Both show through the part. */ spot: Float32Array | null; at: V3 | null }
export const [printMarks, setPrintMarks] = createSignal<Marks | null>(null);

/** Moves points, three numbers each, as a part of an assembly is. */
export function placedAt(points: Float32Array, { p, q }: Pose): Float32Array {
  const [x, y, z, w] = q, out = new Float32Array(points.length);
  const m = [1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w), 2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w), 2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)];
  for (let i = 0; i < points.length; i += 3) for (let k = 0; k < 3; k++) out[i + k] = m[k * 3] * points[i] + m[k * 3 + 1] * points[i + 1] + m[k * 3 + 2] * points[i + 2] + p[k];
  return out;
}

const safe = (name: string) => name.replace(/[^\p{L}\p{N}_\- ]+/gu, '').trim() || 'part';

/** A 3MF of one part, turned so that `up` is up if it's given, or of all that's open, laid out as it is, or of some of a Part Studio's parts. */
export async function threeMfFile(one?: { target: Target; up?: V3 }, only?: string[]): Promise<Uint8Array> {
  if (one) return ask({ do: '3mf', parts: [{ name: one.target.name, color: one.target.color, shape: one.target.shape, up: one.up }] });
  if (inAssembly()) {
    const placed = await placedParts(asm()), solid = placed.parts.map((p, i) => ({ p, i })).filter(({ p }) => !p.mesh.sheet);
    const parts = solid.map(({ p, i }) => ({ name: p.name, color: p.color, shape: cutOut(p.mesh, p.mesh.body).shape, at: placed.uses.filter((u) => u.part === i).map((u) => u.at) }));
    if (!parts.length) throw new Error('There are no parts on show to export.');
    return ask({ do: '3mf', parts });
  }
  const m = mesh(), looks = partLooks(), solids = solidParts().filter((p) => !only || only.includes(p.name));
  if (!m || !solids.length) throw new Error('There is no solid to export yet.');
  return ask({ do: '3mf', parts: solids.map((p) => ({ name: partLabel(m.parts, p.name, looks), color: looks[p.name]?.color, shape: cutOut(m, p.name, p.faces).shape })) });
}

export async function export3mf(one?: { target: Target; up?: V3 }, only?: string[]) {
  try {
    const of = one || inAssembly() ? null : toExport(only), bytes = await threeMfFile(one, of?.bodies);
    await saveBlob(new Blob([bytes as BlobPart], { type: 'model/3mf' }), `${of?.file ?? safe(one ? one.target.name : [doc.title === 'Untitled document' ? '' : doc.title, activeTab()?.name].filter(Boolean).join(' - '))}.3mf`, '3MF file', '.3mf', of?.more);
  } catch (e) {
    toast(`The 3MF couldn't be saved. ${(e as Error).message}`, 'error');
  }
}
