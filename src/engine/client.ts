import type { V3 } from '../viewport/math';
import { blobsFor } from './blobs';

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
  | { ok: true; data: string; scale: string; width: number; height: number; notes: string[] }
  | { ok: false; error: string };

export interface AssemblyResult {
  ok: boolean;
  error?: string;
  data?: string;
  /** Pairs of uses, by their place in the list. */
  found?: { a: number; b: number; volume: number }[];
  unknown?: { a: number; b: number; why: string }[];
  parts?: { volume: number; area: number }[];
}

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

export class Engine {
  private worker!: Worker;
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

  private spawn() {
    this.worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
    this.ready = new Promise((resolve, reject) => {
      this.worker.onmessage = (e) => {
        const m = e.data;
        if (m.ready) return resolve();
        if (m.failed) return reject(new Error(m.failed));
        if (m.progress) {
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
      this.worker.onerror = (e) => reject(new Error(e.message));
    });
  }

  private send<T>(op: string, extra: object = {}): Promise<T> {
    return this.ready.then(
      () =>
        new Promise<T>((resolve, reject) => {
          const id = this.next++;
          if (this.pending.size === 0) this.onBusyChange?.(true);
          this.pending.set(id, { resolve, reject });
          this.worker.postMessage({ id, op, ...extra });
        }),
    );
  }

  /** Calls a tool from the CoreShape tool layer: the same call an AI makes. */
  async call(name: string, args: object = {}): Promise<ToolResult> {
    // A document the page keeps small names its large texts by hash, and they go back in with it.
    const a = args as { text?: unknown; blobs?: unknown };
    if (name === 'document_open' && typeof a.text === 'string' && !a.blobs) {
      const blobs = await blobsFor(a.text);
      if (blobs) args = { ...args, blobs };
    }
    const raw = await this.send<string>('call', { message: JSON.stringify({ name, arguments: args }) });
    const parsed = JSON.parse(raw);
    return {
      ok: !parsed.isError,
      content: parsed.content,
      text: parsed.content.filter((c: { type: string }) => c.type === 'text').map((c: { text: string }) => c.text).join('\n'),
    };
  }

  async mesh(upto: number | null, draft = false): Promise<MeshData> {
    const m = await this.send<any>('mesh', { upto: upto ?? -1, draft });
    const info = JSON.parse(m.info);
    const min: V3 = [Infinity, Infinity, Infinity];
    const max: V3 = [-Infinity, -Infinity, -Infinity];
    const p: Float32Array = m.positions;
    for (let i = 0; i < p.length; i += 3) {
      for (let k = 0; k < 3; k++) {
        if (p[i + k] < min[k]) min[k] = p[i + k];
        if (p[i + k] > max[k]) max[k] = p[i + k];
      }
    }
    return { ...m, faces: info.faces ?? 0, edges: info.edges ?? 0, parts: info.parts ?? [], min, max, error: info.ok ? undefined : info.error };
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

  /** An assembly's STEP or STL, which of its parts run into each other, or their exact volumes. See `sx_assembly` in the engine. */
  async assembly(args: object): Promise<AssemblyResult> {
    return JSON.parse(await this.send<string>('assembly', { message: JSON.stringify(args) }));
  }

  stl(): Promise<Uint8Array> {
    return this.send<Uint8Array>('stl');
  }

  /** Stops whatever is running by replacing the worker. The caller has to restore the document. */
  stop() {
    this.worker.terminate();
    const stopped = [...this.pending.values()];
    this.pending.clear();
    this.onBusyChange?.(false);
    this.spawn();
    this.onCrash?.('Stopped');
    for (const p of stopped) p.reject(new EngineCrash('Stopped'));
  }
}

export const engine = new Engine();
