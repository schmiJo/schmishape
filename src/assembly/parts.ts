import { fromStl, soften } from '../viewport/soft';
import { onMeasuring } from '../engine/measuring';
import { Bench } from '../engine/bench';
import { engine, engineTab, heavyText, type Engine, type MeshData } from '../engine/client';
import { enginesAtMost } from '../engine/cores';
import { doc, documentText, engineUpToDate, sayAside } from '../store/doc';
import { readOwnMass, type OwnMass } from '../features/mass';
import { partLabel } from '../features/words';
import { findParts, keepParts } from './kept';
import { tintsOf } from '../features/tints';
import type { EdgeInfo, FaceInfo, HoleInfo, PartLook, PlaneInfo } from '../store/doc';
import type { V3 } from '../viewport/math';

/** One part out of a Part Studio: its own mesh, in the studio's coordinates, with face and edge numbers of its own. */
export interface PartMesh {
  /** The kernel's name for it, which stays with it as the studio changes. */
  body: string;
  /** What its Part Studio's Parts list calls it: the name it was given, or "Part 1". */
  label: string;
  /** The kernel's own name for the body, such as f1, which `body` isn't for a studio with one part. */
  kernel: string;
  /** Given to it in its Part Studio, and what it's made of, for its mass. */
  color?: string;
  /** What it's drawn in without one, as in its Part Studio. It isn't written to files. */
  tint?: string;
  material?: string;
  /** A mass or density given to it instead of a material. */
  mass?: OwnMass;
  sheet: boolean;
  positions: Float32Array;
  normals: Float32Array;
  faceIds: Uint32Array;
  indices: Uint32Array;
  segments: Float32Array;
  segmentIds: Uint32Array;
  faces: FaceData[];
  edges: EdgeData[];
  min: V3;
  max: V3;
  center: V3;
  size: number;
}
export type FaceData = FaceInfo & { body?: string };
export type EdgeData = EdgeInfo & { body?: string; center?: V3; direction?: V3 };

/** A sketch's curves and points, and its letters as pieces of line if it has any. */
export interface SolvedSketch { id: number; entities: any[]; texts?: [number, number][][] }
/** `planes` has where each of its sketches is, among others, and `holes` what its hole features made. */
export interface StudioParts { text: string | null; parts: PartMesh[]; planes?: PlaneInfo[]; /** Its sketches' curves and points where these values put them, for whoever asks for them. */ sketches?: SolvedSketch[]; holes?: HoleInfo[]; error?: string; /** The first feature that can't be built, with why: the parts are as they were before it. */ failed?: string; /** Each body's volume by the kernel, if the document has promises to check, and how far off they can be. */ volumes?: Record<string, number>; roughly?: number; /** Each body's box by the kernel, if they're asked for. */ boxes?: Record<string, [V3, V3]> }

/** Set where parts are read to say how large they are: a mesh's own box is a little less than a round part's. */
export const asked = { boxes: false };

/** The names, colors and materials a Part Studio's parts were given, which its file keeps as the app's own data. */
function looksIn(text: string): Record<string, PartLook> {
  try {
    return JSON.parse(text).app?.parts ?? {};
  } catch {
    return {};
  }
}

/** Takes the parts out of a whole studio's mesh. Pure, so it doesn't care which kernel made it. */
export function splitParts(m: MeshData, faces: FaceData[], edges: EdgeData[], looks: Record<string, PartLook> = {}): PartMesh[] {
  const out: PartMesh[] = [], tints = tintsOf(m.parts);
  m.parts.forEach((part, partIndex) => {
    const faceLocal = new Map(part.faces.map((f, i) => [f, i]));
    const edgeLocal = new Map(part.edges.map((e, i) => [e, i]));
    const vertexLocal = new Map<number, number>();
    const positions: number[] = [], normals: number[] = [], faceIds: number[] = [], indices: number[] = [];
    for (let t = 0; t < m.indices.length; t++) {
      const v = m.indices[t];
      const face = faceLocal.get(m.faceIds[v]);
      if (face === undefined) continue;
      let local = vertexLocal.get(v);
      if (local === undefined) {
        local = faceIds.length;
        vertexLocal.set(v, local);
        faceIds.push(face);
        positions.push(m.positions[v * 3], m.positions[v * 3 + 1], m.positions[v * 3 + 2]);
        normals.push(m.normals[v * 3], m.normals[v * 3 + 1], m.normals[v * 3 + 2]);
      }
      indices.push(local);
    }
    const segments: number[] = [], segmentIds: number[] = [];
    for (let s = 0; s < m.segmentIds.length; s++) {
      const e = edgeLocal.get(m.segmentIds[s]);
      if (e === undefined) continue;
      segmentIds.push(e);
      for (let k = 0; k < 6; k++) segments.push(m.segments[s * 6 + k]);
    }
    const min: V3 = [Infinity, Infinity, Infinity], max: V3 = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < positions.length; i += 3) {
      for (let k = 0; k < 3; k++) {
        min[k] = Math.min(min[k], positions[i + k]);
        max[k] = Math.max(max[k], positions[i + k]);
      }
    }
    if (!indices.length) return;
    const partFaces = part.faces.map((f) => faces[f]);
    out.push({
      body: partFaces.find((f) => f?.body)?.body ?? `part${partIndex}`,
      label: partLabel(m.parts, part.name, looks),
      kernel: part.name,
      color: looks[part.name]?.color,
      tint: tints.get(part.name),
      material: looks[part.name]?.material,
      ...(looks[part.name]?.mass && readOwnMass(looks[part.name].mass) ? { mass: looks[part.name].mass } : {}),
      sheet: part.sheet,
      positions: new Float32Array(positions),
      normals: new Float32Array(normals),
      faceIds: new Uint32Array(faceIds),
      indices: new Uint32Array(indices),
      segments: new Float32Array(segments),
      segmentIds: new Uint32Array(segmentIds),
      faces: partFaces,
      edges: part.edges.map((e) => edges[e]),
      min,
      max,
      center: [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2],
      size: Math.max(Math.hypot(max[0] - min[0], max[1] - min[1], max[2] - min[2]) / 2, 1e-3),
    });
  });
  return out;
}

/**
 * The parts of the document an engine has open, whose text this is. With `shaped` it hears of them before they're measured,
 * which can take longer than all the rest, and their volumes come into the same object after that.
 */
export async function readStudio(from: Engine, text: string, signal?: AbortSignal, shaped?: (s: StudioParts) => void | Promise<void>): Promise<StudioParts> {
  // Volumes are only worked out for whoever asks for them, which is a note the kernel has on them too.
  const measured = asked.boxes || /"checks"\s*:/.test(text), first = await from.call('rebuild', { mass: measured && !shaped });
  if (!first.ok) throw new Error(first.text);
  const faces = await from.call('faces_list');
  const edges = await from.call('edges_list');
  const planes = await from.call('planes_list');
  const holes = /"type"\s*:\s*"hole"/.test(text) ? await from.call('holes_list') : null;
  const summaryOf = (t: string) => (t.includes('{') ? JSON.parse(t.slice(t.indexOf('{'))) : {});
  const measures = async (built: string) => {
    const bodies = measured ? await from.call('bodies_list') : null;
    const rough = (summaryOf(built).notes ?? []).map((n: string) => /^the volume is only good to within ([\d.eE+-]+)/.exec(n)?.[1]).find(Boolean);
    return {
      ...(bodies?.ok ? { volumes: Object.fromEntries(JSON.parse(bodies.text).map((b: any) => [b.body, b.volume])) } : {}),
      ...(bodies?.ok && asked.boxes ? { boxes: Object.fromEntries(JSON.parse(bodies.text).map((b: any) => [b.body, [b.box_min, b.box_max]])) } : {}),
      ...(rough ? { roughly: Number(rough) } : {}),
    };
  };
  const known = shaped ? {} : await measures(first.text);
  signal?.throwIfAborted();
  const mesh = soften(await from.mesh(null), /"stl"/.test(text) ? fromStl(JSON.parse(text).features ?? []) : new Set());
  signal?.throwIfAborted();
  const { failed } = summaryOf(first.text);
  const out: StudioParts = { text, parts: splitParts(mesh, faces.ok ? JSON.parse(faces.text) : [], edges.ok ? JSON.parse(edges.text) : [], looksIn(text)), planes: planes.ok ? JSON.parse(planes.text) : [], holes: holes?.ok ? JSON.parse(holes.text) : [], ...(failed ? { failed: String(failed) } : {}), ...known };
  if (!shaped) return out;
  await shaped(out);
  signal?.throwIfAborted();
  const again = measured ? await from.call('rebuild', { mass: true }, !!signal) : first;
  signal?.throwIfAborted();
  if (!again.ok) throw new Error(again.text);
  return Object.assign(out, await measures(again.text));
}

// Kernels of their own: the main one holds whichever document is open, and reading a part mustn't disturb that. A few side
// by side, as an assembly's Part Studios don't need each other, and most of opening one is building them. Large imports take
// gigabytes each, so they share a single one, which reads them one after the other and only ever holds the last.
let readers: { usual: Bench; heavy: Bench } | null = null;
let readersOut = 0, readersTimer = 0;
/** How long they stay once nothing is read, in ms: long enough to keep what slow steps built. */
const READERS_STAY = 60000;
async function withReader<T>(tab: string, heavy: boolean, job: (e: Engine) => Promise<T>): Promise<T> {
  clearTimeout(readersTimer);
  readersOut++;
  try {
    readers ??= { usual: new Bench(enginesAtMost()), heavy: new Bench(1) };
    return await readers[heavy ? 'heavy' : 'usual'].use(tab, ({ engine: e }) => {
      e.keepsSteps = true;
      e.onProgress = (p) => sayAside(tab, p);
      return job(e).finally(() => { e.onProgress = null; sayAside(tab, null); });
    });
  } finally {
    if (!--readersOut) readersTimer = window.setTimeout(() => { readers?.usual.dispose(); readers?.heavy.dispose(); readers = null; }, READERS_STAY);
  }
}
/** What each tab's next read waits for: its last one, so that an older text never ends up in place of a newer one. */
const tails = new Map<string, Promise<unknown>>();
const cache = new Map<string, StudioParts>();
/** Measured the other way than is chosen now. They stay in use until they're read again. */
const stale = new WeakSet<StudioParts>();
onMeasuring(() => { for (const s of cache.values()) stale.add(s); });

/**
 * A Part Studio's parts. Reading is slow compared with drawing, so a studio is only read again if its document changed.
 * `aside` leaves the engine someone works in alone, though it has the part built already: for what nobody waits for.
 */
export function loadStudio(tab: string, text: string | null, aside = false): Promise<StudioParts> {
  const known = cache.get(tab);
  if (known && known.text === text && !stale.has(known)) return Promise.resolve(known);
  const run = (tails.get(tab) ?? Promise.resolve()).then(async (): Promise<StudioParts> => {
    const again = cache.get(tab);
    if (again && again.text === text && !stale.has(again)) return again;
    if (!text) {
      const none = { text, parts: [] };
      cache.set(tab, none);
      return none;
    }
    const kept = await findParts(text);
    if (kept) {
      cache.set(tab, kept);
      return kept;
    }
    // The Part Studio's own engine has it built already, if it's been kept, or is the one in use and idle. Opening it
    // here would build it all again, which with a large import takes minutes.
    // Not while it's rolled back: the faces it lists follow its last rebuild, which this would change.
    const own = aside ? null : (await engineUpToDate(tab, text)) ?? (engineTab() === tab && !engine.busy && doc.rollback === null && documentText() === text ? engine : null);
    let found: StudioParts;
    try {
      found = own ? await readStudio(own, text) : await withReader(tab, heavyText(text), async (from) => {
        const opened = await from.call('document_open', { text });
        if (!opened.ok) throw new Error(opened.text);
        return readStudio(from, text);
      });
      void keepParts(text, found);
    } catch (e) {
      found = { text, parts: [], error: (e as Error).message };
    }
    cache.set(tab, found);
    return found;
  });
  const done = run.catch(() => {});
  tails.set(tab, done);
  void done.then(() => { if (tails.get(tab) === done) tails.delete(tab); });
  return run;
}

/** Reads a tab's parts from an engine beside the others that has its document open, unless they're known. */
export async function loadBy(from: Engine, tab: string, text: string): Promise<void> {
  if (cache.get(tab)?.text === text || (await readAlready(tab, text))) return;
  const found = await readStudio(from, text);
  if (cache.get(tab)?.text === text || tails.has(tab)) return;
  cache.set(tab, found);
  void keepParts(text, found);
}

/** A Part Studio's parts if they've been read already, now or on an earlier visit. Nothing is built for it. */
export async function readAlready(tab: string, text: string | null): Promise<StudioParts | null> {
  const known = cache.get(tab);
  if (known && known.text === text && !stale.has(known)) return known;
  const kept = text ? await findParts(text) : null;
  // It may have been read meanwhile, and from a newer text.
  if (kept && cache.get(tab) === known) cache.set(tab, kept);
  return kept;
}

/** Takes a tab's parts as read for its text of now, which differs from the one they were read from in nothing they follow from. */
export function stillStudio(tab: string, text: string): StudioParts | null {
  const known = cache.get(tab);
  if (!known || stale.has(known)) return null;
  const now = { ...known, text };
  cache.set(tab, now);
  void keepParts(text, now);
  return now;
}

/** Another tab with the same text has the same parts, so they needn't be read again. */
export function adoptStudio(tab: string, from: string) {
  const known = cache.get(from);
  if (known) cache.set(tab, known);
}

/** Whether a part goes by a name, its own or the kernel's: they differ in a studio with one part. */
export const isPart = (p: PartMesh, name: string) => p.body === name || p.kernel === name;

export const knownStudio = (tab: string) => cache.get(tab);
