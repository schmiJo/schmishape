import type { Reply } from './place';

const dec = new TextDecoder();

/**
 * What goes to the program under the name of something older, with a number that tells it apart: the package's own
 * kernels.mjs only passes on what it knows, and an update of the app doesn't change that.
 */
const AS: Record<string, (feature: number) => { op: string; a: number; b: number }> = {
  'step-sources': () => ({ op: 'saved-sources', a: 1, b: 0 }),
  'step-take': (feature) => ({ op: 'saved-take', a: feature, b: 1 }),
  'step-offer': () => ({ op: 'saved-offer', a: 1, b: 0 }),
  'answers-added': () => ({ op: 'saved-version', a: 0, b: 3 }),
  'answers-take': (most) => ({ op: 'saved-take', a: most, b: 2 }),
  'answers-offer': () => ({ op: 'saved-offer', a: 2, b: 0 }),
  'break-off': (before) => ({ op: 'saved-version', a: before, b: 4 }),
  'step-drop': () => ({ op: 'mesh-reset', a: 1, b: 0 }),
  'earlier-limit': (megabytes) => ({ op: 'saved-version', a: megabytes, b: 1 }),
  measuring: (quick) => ({ op: 'saved-version', a: quick, b: 2 }),
};

const OLD_PATIENCE = 19_000;

/** What an engine needs of a kernel, wherever that runs. */
export interface Kernel {
  onmessage: ((e: { data: Reply }) => void) | null;
  onerror: ((e: { message: string }) => void) | null;
  postMessage(m: any, transfer?: Transferable[]): void;
  terminate(): void;
}

/** One of the desktop app's kernels, which runs as a program of its own, spoken to as the worker with the one in WebAssembly is. */
export class NativeKernel implements Kernel {
  onmessage: ((e: { data: Reply }) => void) | null = null;
  onerror: ((e: { message: string }) => void) | null = null;
  private port: MessagePort | null = null;
  /** What each request waiting for its answer asked for. */
  private asked = new Map<number, string>();
  private over = false;
  private readonly from = performance.now();
  /** How many requests the program has been sent, and which of them each one waiting was. */
  private sent = 0;
  private places = new Map<number, number>();

  /** `build` is the page's engine, which the program has to belong to. */
  constructor(ask: () => Promise<MessagePort>, build: string, cores: number | null | undefined) {
    ask().then(
      (port) => {
        // Ended meanwhile. Closing the port ends the program.
        if (this.over) return port.close();
        this.port = port;
        port.addEventListener('message', (e) => this.hear(e.data));
        // What runs the programs is gone, and they with it.
        port.addEventListener('close', () => this.last({ lost: 'The kernel’s own process ended.' }));
        port.start();
        port.postMessage({ build, cores });
      },
      (e) => this.last({ unavailable: (e as Error).message, slow: false }),
    );
  }

  /** Bytes are copied on their way to another process, so nothing is handed over with them. */
  postMessage(m: any, _transfer?: Transferable[]) {
    const { id, op, message, upto, draft, feature, bytes, cores } = m;
    if (op === 'cores') return this.port?.postMessage({ cores });
    // Which one to break off is said by how many before this it was. It's answered already if it isn't there.
    const place = op === 'break-off' ? this.places.get(feature) : undefined;
    if (op === 'break-off' && place === undefined) return this.onmessage?.({ data: { id, ok: true, result: null } });
    this.asked.set(id, op);
    this.places.set(id, ++this.sent);
    this.port?.postMessage({ id, ...(AS[op]?.(place === undefined ? feature : this.sent - place) ?? { op, a: op === 'mesh' ? upto : feature, b: Number(draft ?? 0) }), message, bytes, cores });
  }

  terminate() {
    this.over = true;
    this.port?.close();
  }

  private last(m: Reply) {
    if (this.over) return;
    this.terminate();
    this.onmessage?.({ data: m });
  }

  private hear(m: any) {
    if (this.over) return;
    // An older package gives up on a slow one after 20 seconds, and doesn't say that it was only slow.
    if (m.unavailable) return this.last({ ...m, slow: m.slow ?? performance.now() - this.from > OLD_PATIENCE });
    if (m.lost) return this.last(m);
    if (m.ready || m.progress) return this.onmessage?.({ data: m });
    const op = this.asked.get(m.id);
    this.asked.delete(m.id);
    this.places.delete(m.id);
    this.onmessage?.({ data: m.crash ? { id: m.id, ok: false, crash: m.crash } : { id: m.id, ok: true, result: read(op, m.n, m.bytes) } });
  }
}

function read(op: string | undefined, n: number, bytes: any): unknown {
  switch (op) {
    case 'mesh': {
      const [positions, normals, faceIds, indices, segments, segmentIds, said] = bytes as Uint8Array<ArrayBuffer>[];
      const info = dec.decode(said);
      // The page has this one already: the same bodies in the same places.
      if (info.startsWith('{"ok":true,"same":true')) return { same: true, info };
      return {
        positions: new Float32Array(positions.buffer),
        normals: new Float32Array(normals.buffer),
        faceIds: new Uint32Array(faceIds.buffer),
        indices: new Uint32Array(indices.buffer),
        segments: new Float32Array(segments.buffer),
        segmentIds: new Uint32Array(segmentIds.buffer),
        info,
      };
    }
    case 'mesh-reset':
    case 'step-drop':
    case 'earlier-limit':
    case 'measuring':
    case 'break-off': return null;
    case 'saved-version':
    case 'answers-added': return n;
    case 'stl': return bytes;
    case 'saved-take':
    case 'answers-take':
    case 'step-take': {
      const long = new DataView(bytes.buffer, bytes.byteOffset).getUint32(0, true);
      return { info: dec.decode(bytes.subarray(4, 4 + long)), bytes: bytes.subarray(4 + long) };
    }
    default: return dec.decode(bytes);
  }
}
