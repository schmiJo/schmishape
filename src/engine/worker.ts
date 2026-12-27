// Runs the kernel off the main thread, so a slow rebuild can't freeze the page. A kernel panic traps
// the instance, so this reports it and starts a fresh one. The caller restores the document.
// The page compiles the kernel once and hands it to each engine's worker, so a new engine starts in moments.

interface Exports {
  memory: WebAssembly.Memory;
  sx_init(): void;
  sx_alloc(n: number): number;
  sx_out_len(): number;
  sx_call(p: number, n: number): number;
  sx_tools(): number;
  sx_env(): number;
  sx_mesh(upto: number, kind: number): number;
  sx_mesh_reset(): void;
  sx_stl(): number;
  sx_drawing(p: number, n: number): number;
  sx_assembly(p: number, n: number): number;
  sx_saved_version(): number;
  sx_answers_added(): number;
  sx_answers_take(most: number): number;
  sx_answers_offer(p: number, n: number): number;
  sx_saved_sources(): number;
  sx_saved_take(feature: number): number;
  sx_saved_offer(p: number, n: number): number;
  sx_out_free(): void;
  sx_steps_build(p: number, n: number): void;
  sx_steps_sources(): number;
  sx_steps_take(feature: number): number;
  sx_steps_offer(p: number, n: number): number;
  sx_steps_drop(): void;
  sx_earlier_limit(megabytes: number): void;
  sx_measuring(quick: number): void;
}

const dec = new TextDecoder();
const enc = new TextEncoder();
let compiled: WebAssembly.Module;
/** Which build of the engine this is, which saved steps go by. */
let build = '';
let x: Exports;
let panic = '';

function start() {
  panic = '';
  const instance = new WebAssembly.Instance(compiled, {
    env: {
      sx_on_panic(p: number, n: number) {
        panic = text(p, n);
      },
      // Sent while the call is still running: the page is free to show it, the worker isn't.
      sx_progress(p: number, n: number) {
        self.postMessage({ progress: text(p, n) });
      },
      sx_now: () => performance.now(),
    },
  });
  x = instance.exports as unknown as Exports;
  x.sx_init();
  const name = enc.encode(build), p = at(x.sx_alloc(name.length));
  new Uint8Array(x.memory.buffer, p, name.length).set(name);
  x.sx_steps_build(p, name.length);
}

// Wasm hands back addresses as signed 32-bit numbers, so past 2 GB of memory, as a large STEP import takes, they
// come out negative. `>>> 0` reads them as the unsigned addresses they are.
const at = (p: number) => p >>> 0;
const text = (p: number, n: number) => dec.decode(new Uint8Array(x.memory.buffer, at(p), at(n)));

function call(message: string, fn: (p: number, n: number) => number = x.sx_call): string {
  return hand(enc.encode(message), fn);
}

function hand(bytes: Uint8Array, fn: (p: number, n: number) => number): string {
  const p = at(x.sx_alloc(bytes.length));
  new Uint8Array(x.memory.buffer, p, bytes.length).set(bytes);
  const r = fn(p, bytes.length);
  return text(r, x.sx_out_len());
}

/** What the kernel gives as a JSON text's length, the text and then bytes. */
function withBytes(from: number) {
  const p = at(from), all = at(x.sx_out_len()), n = new DataView(x.memory.buffer, p, 4).getUint32(0, true);
  const out = { info: text(p + 4, n), bytes: new Uint8Array(x.memory.buffer, p + 4 + n, all - 4 - n).slice() };
  x.sx_out_free();
  return out;
}

/** `kind` is 0 for the mesh as it's shown, 1 for a draft, and from 2 on how fine to make the one body that `upto` is the number of. */
function mesh(upto: number, kind: number) {
  // Call first: meshing can grow memory, which detaches any view or buffer taken before it.
  const table = at(x.sx_mesh(upto, kind));
  const buf = x.memory.buffer;
  const t = new Uint32Array(buf, table, 14).slice();
  const info = text(t[12], t[13]);
  // The page has this one already: the same bodies in the same places.
  if (info.startsWith('{"ok":true,"same":true')) return { out: { same: true, info }, transfer: [] };
  const out = {
    positions: new Float32Array(buf, t[0], t[1]).slice(),
    normals: new Float32Array(buf, t[2], t[3]).slice(),
    faceIds: new Uint32Array(buf, t[4], t[5]).slice(),
    indices: new Uint32Array(buf, t[6], t[7]).slice(),
    segments: new Float32Array(buf, t[8], t[9]).slice(),
    segmentIds: new Uint32Array(buf, t[10], t[11]).slice(),
    info,
  };
  return { out, transfer: [out.positions.buffer, out.normals.buffer, out.faceIds.buffer, out.indices.buffer, out.segments.buffer, out.segmentIds.buffer] };
}

self.onmessage = (e: MessageEvent) => {
  if (e.data?.module) {
    try {
      compiled = e.data.module;
      build = e.data.build;
      start();
      self.postMessage({ ready: true });
    } catch (err) {
      self.postMessage({ failed: String(err) });
    }
    return;
  }
  if (e.data?.moduleFailed) return self.postMessage({ failed: e.data.moduleFailed });
  const { id, op, message, upto, draft, feature, bytes } = e.data;
  try {
    switch (op) {
      case 'call':
        self.postMessage({ id, ok: true, result: call(message) });
        break;
      case 'mesh': {
        const m = mesh(upto, Number(draft));
        (self as unknown as Worker).postMessage({ id, ok: true, result: m.out }, m.transfer as Transferable[]);
        break;
      }
      case 'mesh-reset':
        x.sx_mesh_reset();
        self.postMessage({ id, ok: true, result: null });
        break;
      case 'drawing':
        self.postMessage({ id, ok: true, result: call(message, x.sx_drawing) });
        break;
      case 'assembly':
        self.postMessage({ id, ok: true, result: call(message, x.sx_assembly) });
        break;
      case 'env':
        self.postMessage({ id, ok: true, result: text(x.sx_env(), x.sx_out_len()) });
        break;
      case 'tools':
        self.postMessage({ id, ok: true, result: text(x.sx_tools(), x.sx_out_len()) });
        break;
      case 'saved-version':
        self.postMessage({ id, ok: true, result: x.sx_saved_version() });
        break;
      case 'saved-sources':
        self.postMessage({ id, ok: true, result: text(x.sx_saved_sources(), x.sx_out_len()) });
        break;
      case 'answers-added':
        self.postMessage({ id, ok: true, result: x.sx_answers_added() >>> 0 });
        break;
      case 'answers-offer':
        self.postMessage({ id, ok: true, result: hand(bytes, x.sx_answers_offer) });
        break;
      case 'saved-take':
      case 'answers-take':
      case 'step-take': {
        const taken = withBytes(op === 'step-take' ? x.sx_steps_take(feature) : op === 'answers-take' ? x.sx_answers_take(feature) : x.sx_saved_take(feature));
        (self as unknown as Worker).postMessage({ id, ok: true, result: taken }, [taken.bytes.buffer] as Transferable[]);
        break;
      }
      case 'step-sources':
        self.postMessage({ id, ok: true, result: text(x.sx_steps_sources(), x.sx_out_len()) });
        break;
      case 'step-offer':
        self.postMessage({ id, ok: true, result: hand(bytes, x.sx_steps_offer) });
        break;
      case 'step-drop':
        x.sx_steps_drop();
        self.postMessage({ id, ok: true, result: null });
        break;
      case 'earlier-limit':
        x.sx_earlier_limit(feature);
        self.postMessage({ id, ok: true, result: null });
        break;
      case 'measuring':
        x.sx_measuring(feature);
        self.postMessage({ id, ok: true, result: null });
        break;
      case 'saved-offer':
        self.postMessage({ id, ok: true, result: hand(bytes, x.sx_saved_offer) });
        break;
      case 'stl': {
        const p = at(x.sx_stl());
        const bytes = new Uint8Array(x.memory.buffer, p, at(x.sx_out_len())).slice();
        (self as unknown as Worker).postMessage({ id, ok: true, result: bytes }, [bytes.buffer] as Transferable[]);
        break;
      }
    }
  } catch (err) {
    self.postMessage({ id, ok: false, crash: panic || String(err) });
    start();
  }
};
