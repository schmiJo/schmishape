import type { PlacedView } from '../drawing/place';
import type { V3 } from '../viewport/math';
import { blobHashes, blobsFor, wholeHashes } from './blobs';
import { dropBuilt, findBuilt, keepBuilt } from './built';
import { coresToTell, onCores } from './cores';
import wasmUrl from './engine.wasm?url';
import { NativeKernel, type Kernel } from './native';
import { ENGINE_BUILD, giveUpNative, nativePort, type Reply } from './place';

/** The kernel, compiled once for every engine: compiling it again for each took a moment and a core. The frame of src/documents/apart.ts is given the page's. */
let compiled: Promise<WebAssembly.Module> | null = (globalThis as any).schmishapeKernel ?? null;
export function kernelModule(): Promise<WebAssembly.Module> {
  compiled ??= WebAssembly.compileStreaming(fetch(wasmUrl))
    // Served as something other than application/wasm, it can't be compiled as it arrives.
    .catch(() => fetch(wasmUrl).then((r) => r.arrayBuffer()).then((b) => WebAssembly.compile(b)))
    .catch((e) => {
      compiled = null;
      throw e;
    });
  return compiled;
}

export interface ToolResult {
  ok: boolean;
  text: string;
  content: { type: string; text?: string; data?: string; mimeType?: string }[];
}

export interface MeshData {
  positions: Float32Array;
  normals: Float32Array;
  faceIds: Uint32Array;
  indices: Uint32Array;
  segments: Float32Array;
  segmentIds: Uint32Array;
  faces: number;
  edges: number;
  /** Each separate solid, by index into the faces and edges above. */
  /** Each body, by the kernel's name for it, such as f3 or f3.2. A sheet is a surface, with no inside. */
  parts: { name: string; label?: string; color?: string; sheet: boolean; faces: number[]; edges: number[] }[];
  min: V3;
  max: V3;
  error?: string;
}

/** A drawing as the engine writes it: SVG or DXF text, or a PDF's or PNG's bytes in base64. */
export type DrawingResult =
  | { ok: true; data: string; scale: string; width: number; height: number; notes: string[]; /** Said of dimensions that are drawn. */ warnings?: { dimension: number; text: string }[]; /** What each dimension measures, unrounded: a chamfer's length and degrees, and each of an ordinate's. An older engine doesn't say. */ values?: { dimension: number; values: number[] }[]; /** Where each view went. An engine from before it was passed on has none. */ views?: PlacedView[]; /** Where the corners and circles' middles of a sheet metal part laid flat are, if a view is of that. */ flat_places?: V3[] }
  | { ok: false; error: string };

export interface AssemblyResult {
  ok: boolean;
  error?: string;
  data?: string;
  /** Pairs of uses, by their place in the list. */
  found?: { a: number; b: number; volume: number; off_by?: number }[];
  unknown?: { a: number; b: number; why: string }[];
  parts?: { volume: number; area: number }[];
  /** For each pair asked about. The true distance is `distance` if it's exact, and otherwise between `at_least` and that. */
  distances?: Distance[];
}
export type Distance = { distance: number; from: V3; to: V3; exact: boolean; at_least: number } | { why: string };

/** The kernel panicked, or was stopped. The instance is gone, and so is its document. */
export class EngineCrash extends Error {}

/** How far the kernel has got with a long call: a STEP import's `parsing` (bytes), `solids`, `rebuild` (features) and `measuring` (bodies). */
export interface Progress {
  feature?: number;
  stage: string;
  done: number;
  total: number;
}

type Pending = { resolve: (v: any) => void; reject: (e: Error) => void };

/** An import from a text at least this long is worth keeping built: a smaller one is translated again in about a second. */
const WORTH_KEEPING = 1e6;
/** How long an engine has to have nothing to do before what it built is taken out, which takes it a moment. */
const KEEP_AFTER = 1500;
/** Kept imports being opened right now. One still here crashed the kernel, so it isn't tried again. */
const trying = new Set<string>();
/** Taking an import out crashed the kernel, which loses what was built. It isn't tried again on this visit. */
let keepingFailed = false;

export class Engine {
  private worker!: Kernel;
  private next = 1;
  private pending = new Map<number, Pending>();
  ready!: Promise<void>;
  onBusyChange: ((busy: boolean) => void) | null = null;
  /** The instance is gone with its document. Whoever holds the document has to put it back. */
  onCrash: ((message: string) => void) | null = null;
  /** Hears the kernel's progress during a call, at most once per whole percent of a stage. */
  onProgress: ((p: Progress) => void) | null = null;

  constructor() {
    this.spawn();
  }

  /** The large texts whose imports this instance has built, so nothing needs handing in for them, nor taking out. */
  private holds = new Set<string>();
  /** There may be an import built here that isn't kept yet. */
  private toKeep = false;
  private keepTimer: ReturnType<typeof setTimeout> | undefined;
  private savedVersion: Promise<number> | null = null;
  /** The document being opened had its imports handed in, so it takes seconds where building them takes minutes. */
  quickOpen = false;

  private spawn() {
    this.lastMesh?.clear();
    this.holds?.clear();
    this.toKeep = false;
    this.savedVersion = null;
    clearTimeout(this.keepTimer);
    this.ready = new Promise((resolve, reject) => this.begin(resolve, reject));
  }

  /** Starts a kernel: the desktop app's own, or the one in WebAssembly where there's none. */
  private begin(resolve: () => void, reject: (e: Error) => void) {
    const ask = nativePort();
    let up = false;
    this.native = !!ask;
    const worker: Kernel = (this.worker = ask ? new NativeKernel(ask, ENGINE_BUILD, coresToTell()) : (new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' }) as Kernel));
    const without = (why: string) => {
      if (this.worker !== worker || this.gone) return;
      giveUpNative(why);
      worker.terminate();
      this.begin(resolve, reject);
    };
    if (!ask) {
      kernelModule().then(
        (module) => worker.postMessage({ module }),
        (e) => worker.postMessage({ moduleFailed: String(e) }),
      );
    }
    worker.onmessage = (e) => {
      const m = e.data;
      if ('ready' in m) {
        up = true;
        return resolve();
      }
      if ('failed' in m) return reject(new Error(m.failed));
      if ('unavailable' in m) return without(m.unavailable);
      if ('lost' in m) return up ? this.restart(m.lost) : without(m.lost);
      if ('progress' in m) {
        try {
          this.onProgress?.(JSON.parse(m.progress));
        } catch {
          // A progress message is only for show.
        }
        return;
      }
      const p = this.pending.get(m.id);
      if (!p) return;
      this.pending.delete(m.id);
      if (this.pending.size === 0) this.onBusyChange?.(false);
      if (m.ok) p.resolve(m.result);
      else {
        this.onCrash?.(m.crash);
        p.reject(new EngineCrash(m.crash));
      }
    };
    worker.onerror = (e) => reject(new Error(e.message));
  }

  /** Whether the kernel is a program of the desktop app. */
  native = false;
  private gone = false;

  private send<T>(op: string, extra: object = {}, transfer: Transferable[] = []): Promise<T> {
    return this.ready.then(
      () =>
        new Promise<T>((resolve, reject) => {
          const id = this.next++;
          if (this.pending.size === 0) this.onBusyChange?.(true);
          this.pending.set(id, { resolve, reject });
          this.worker.postMessage({ id, op, cores: coresToTell(), ...extra }, transfer);
        }),
    );
  }

  /** Calls a tool from the CoreShape tool layer: the same call an AI makes. */
  async call(name: string, args: object = {}): Promise<ToolResult> {
    // A document the page keeps small names its large texts by hash, and they go back in with it.
    const a = args as { text?: unknown; blobs?: unknown };
    if (name === 'document_open' && typeof a.text === 'string' && !a.blobs) {
      const blobs = await blobsFor(a.text);
      // The kernel keeps what this instance built for each feature that comes back the same, so opening it here,
      // rather than in a fresh instance, builds only what changed.
      if (blobs) args = { ...args, blobs };
    }
    const opened = name === 'document_open' && typeof a.text === 'string' ? [...blobHashes(a.text), ...(await wholeHashes(a.text, WORTH_KEEPING))] : null;
    const offered = opened ? await this.offer(opened.filter((h) => !this.holds.has(h))) : [];
    let raw: string;
    this.quickOpen = offered.length > 0;
    try {
      raw = await this.send<string>('call', { message: JSON.stringify({ name, arguments: args }) });
      offered.forEach((k) => trying.delete(k));
    } catch (e) {
      if (e instanceof EngineCrash && e.message === 'Stopped') offered.forEach((k) => trying.delete(k));
      else void dropBuilt(offered);
      throw e;
    } finally {
      this.quickOpen = false;
    }
    const parsed = JSON.parse(raw);
    if (!parsed.isError) {
      const f = (args as { feature?: { type?: string; text?: unknown } }).feature;
      if (opened) {
        if (opened.some((h) => !this.holds.has(h)) && ((a.text as string).length >= WORTH_KEEPING || largestText(a.text as string) >= WORTH_KEEPING)) this.toKeep = true;
        this.holds = new Set(opened);
      } else if (name === 'document_new') this.holds.clear();
      else if (f?.type === 'import_step' && typeof f.text === 'string' && f.text.length >= WORTH_KEEPING) this.toKeep = true;
    }
    return {
      ok: !parsed.isError,
      content: parsed.content,
      text: parsed.content.filter((c: { type: string }) => c.type === 'text').map((c: { text: string }) => c.text).join('\n'),
    };
  }

  /** Hands in what's kept of these texts' imports, for the open that follows. Gives the keys of those the kernel took. */
  private async offer(texts: string[]): Promise<string[]> {
    const taken: string[] = [];
    if (!texts.length) return taken;
    this.savedVersion ??= this.send<number>('saved-version');
    for await (const { key, bytes } of findBuilt(texts, await this.savedVersion, trying)) {
      trying.add(key);
      const r = JSON.parse(await this.send<string>('saved-offer', { bytes }, [bytes.buffer]).catch((e) => {
        if (e instanceof EngineCrash && e.message === 'Stopped') trying.delete(key);
        throw e;
      }));
      if (r.ok) taken.push(key);
      else {
        trying.delete(key);
        await dropBuilt([key]);
      }
    }
    return taken;
  }

  /** Keeps the large imports built here for the next visit, once nothing else is going on. */
  private keepSoon() {
    clearTimeout(this.keepTimer);
    if (!this.toKeep || keepingFailed) return;
    this.keepTimer = setTimeout(() => {
      if (this.busy) return this.keepSoon();
      this.toKeep = false;
      // It's only a shortcut for later, so a failure is nothing to show. A crash is told and put right as any other is.
      this.keep().catch((e) => { if (e instanceof EngineCrash && e.message !== 'Stopped') keepingFailed = true; });
    }, KEEP_AFTER);
  }

  private async keep() {
    this.savedVersion ??= this.send<number>('saved-version');
    const version = await this.savedVersion;
    for (const s of JSON.parse(await this.send<string>('saved-sources')) as { feature: number; from: string }[]) {
      if (s.from !== 'built') continue;
      const { info, bytes } = await this.send<{ info: string; bytes: Uint8Array<ArrayBuffer> }>('saved-take', { feature: s.feature });
      const about = JSON.parse(info);
      if (!about.ok) continue;
      this.holds.add(about.text);
      await keepBuilt({ key: about.key, text: about.text, version }, bytes);
    }
  }

  /** Where each STEP import's parts came from: built from the file, or handed in as they were kept. */
  async importSources(): Promise<{ feature: number; from: 'built' | 'saved' | 'no'; why?: string }[]> {
    return JSON.parse(await this.send<string>('saved-sources'));
  }

  /** The last mesh sent, draft or not. The engine says when a mesh would be the same again, and it isn't sent. */
  private lastMesh = new Map<boolean, MeshData>();

  async mesh(upto: number | null, draft = false): Promise<MeshData> {
    const m = await this.send<any>('mesh', { upto: upto ?? -1, draft });
    // Now that it has its meshes too, which are kept along with it.
    if (upto === null && !draft) this.keepSoon();
    const info = JSON.parse(m.info);
    if (info.same) {
      const kept = this.lastMesh.get(draft);
      if (kept) return kept;
      // Not kept here, which can't happen while it's the same engine: ask for it whole.
      this.resetMesh();
      return this.mesh(upto, draft);
    }
    const min: V3 = [Infinity, Infinity, Infinity];
    const max: V3 = [-Infinity, -Infinity, -Infinity];
    const p: Float32Array = m.positions;
    for (let i = 0; i < p.length; i += 3) {
      for (let k = 0; k < 3; k++) {
        if (p[i + k] < min[k]) min[k] = p[i + k];
        if (p[i + k] > max[k]) max[k] = p[i + k];
      }
    }
    const out: MeshData = { ...m, faces: info.faces ?? 0, edges: info.edges ?? 0, parts: info.parts ?? [], min, max, error: info.ok ? undefined : info.error };
    if (info.ok) this.lastMesh.set(draft, out);
    else this.lastMesh.delete(draft);
    return out;
  }

  /** Makes the next mesh come whole. */
  private resetMesh() {
    this.lastMesh.clear();
    void this.send('mesh-reset');
  }

  async env(): Promise<Record<string, number>> {
    const v = JSON.parse(await this.send<string>('env'));
    return v.error ? {} : v;
  }

  async tools(): Promise<unknown[]> {
    return JSON.parse(await this.send<string>('tools')).result.tools;
  }

  /** An engineering drawing, laid out by the kernel. See `sx_drawing` in the engine for the arguments. */
  async drawing(args: object): Promise<DrawingResult> {
    return JSON.parse(await this.send<string>('drawing', { message: JSON.stringify(args) }));
  }

  /** An assembly's STEP or STL, which of its parts run into each other, or their exact volumes, or the open Part Studio's STEP. See `sx_assembly` in the engine. */
  async assembly(args: object): Promise<AssemblyResult> {
    return JSON.parse(await this.send<string>('assembly', { message: JSON.stringify(args) }));
  }

  stl(): Promise<Uint8Array> {
    return this.send<Uint8Array>('stl');
  }

  /** Whether a call is running or waiting. */
  get busy() {
    return this.pending.size > 0;
  }

  /** Ends the instance for good, as an engine no tab needs any more. */
  dispose() {
    clearTimeout(this.keepTimer);
    this.gone = true;
    this.worker.terminate();
    const stopped = [...this.pending.values()];
    this.pending.clear();
    for (const p of stopped) p.reject(new EngineCrash('Stopped'));
  }

  /** Stops whatever is running by replacing the worker. The caller has to restore the document. */
  stop() {
    this.restart('Stopped');
  }

  private restart(why: string) {
    this.worker.terminate();
    const stopped = [...this.pending.values()];
    this.pending.clear();
    this.onBusyChange?.(false);
    this.spawn();
    this.onCrash?.(why);
    for (const p of stopped) p.reject(new EngineCrash(why));
  }

  /** Says how many cores may be used now, for what's running already. */
  tellCores() {
    if (this.native) this.worker.postMessage({ op: 'cores', cores: coresToTell() });
  }
}

/** Imports this many bytes and more take gigabytes in an engine, and minutes to build in a fresh one. */
const BIG_OPEN = 20e6;

/**
 * The engine the open Part Studio works in. Each Part Studio keeps its own while it's among the last few open, so
 * going back to one finds it built, where opening it again would build it all, a large import included. Assemblies
 * and drawings share one of their own, so visiting them doesn't empty a Part Studio's.
 */
export let engine = new Engine();
// It counts for all native kernels, so telling one is enough. Each hears it with the next thing it's asked, too.
onCores(() => engine.tellCores());
let engineKey: string | null = null;
/** Engines by tab, the one used longest ago first, with what each one's document was as it was left. */
const pool = new Map<string, { engine: Engine; text: string | null }>();
const KEPT = 3;

type Events = { busy?: (b: boolean) => void; crash?: (message: string) => void; progress?: (p: Progress) => void };
let events: Events = {};

/** Only the engine in use speaks to the page. One set aside doesn't run anything, but if it crashes, it's dropped. */
function hook(e: Engine) {
  e.onBusyChange = (b) => { if (e === engine) events.busy?.(b); };
  e.onProgress = (p) => { if (e === engine) events.progress?.(p); };
  e.onCrash = (m) => {
    if (e === engine) return events.crash?.(m);
    for (const [k, v] of pool) if (v.engine === e) pool.delete(k);
    e.dispose();
  };
}
hook(engine);

/** What the page does when the engine in use is busy, crashes or says how far it's got. */
export function listenToEngine(h: Events) {
  events = h;
}

/**
 * Makes a tab's engine the one in use, and says what document it holds: its text as it was left, or null when it's
 * new or its document isn't known. `leaving` is the document the engine in use holds now, to find it by later.
 */
export function useEngine(key: string, leaving: string | null): { text: string | null } {
  if (engineKey === key) return { text: leaving };
  if (engineKey !== null) pool.set(engineKey, { engine, text: leaving });
  const held = pool.get(key);
  pool.delete(key);
  if (held) engine = held.engine;
  else if (engineKey !== null) {
    engine = new Engine();
    hook(engine);
  }
  // The first engine, made before any tab was open, becomes the first tab's.
  engineKey = key;
  evict();
  events.busy?.(engine.busy);
  return { text: held?.text ?? null };
}

/**
 * Part Studios beyond the last few give their engines up, the one used longest ago first, and of those with a large
 * import, which take gigabytes, only one is kept aside.
 */
function evict() {
  let studios = [...pool.keys()].filter((k) => k !== '').length;
  let heavy = [...pool.values()].filter((v) => heavyText(v.text)).length;
  for (const [k, v] of [...pool]) {
    if (k === '') continue;
    if (studios <= KEPT - 1 && heavy <= 1) break;
    if (studios <= KEPT - 1 && !heavyText(v.text)) continue;
    v.engine.dispose();
    pool.delete(k);
    studios--;
    if (heavyText(v.text)) heavy--;
  }
}

/** The largest text a document names by its hash, in bytes. */
function largestText(text: string) {
  let most = 0;
  for (const m of text.matchAll(/"bytes"\s*:\s*(\d+)/g)) most = Math.max(most, Number(m[1]));
  return most;
}

/** Whether a document names imports big enough that its engine holds gigabytes. */
export function heavyText(text: string | null) {
  let bytes = 0;
  for (const m of (text ?? '').matchAll(/"bytes"\s*:\s*(\d+)/g)) bytes += Number(m[1]);
  return bytes > BIG_OPEN;
}

/** The engine kept for a tab that isn't open, and the document it holds. */
export const heldEngine = (tab: string) => pool.get(tab);

/** The tab whose engine is in use. */
export const engineTab = () => engineKey;

/** Forgets a tab's engine, as when the tab is deleted. */
export function dropEngine(key: string) {
  pool.get(key)?.engine.dispose();
  pool.delete(key);
}
