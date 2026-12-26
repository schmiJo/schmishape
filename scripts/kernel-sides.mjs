// The engine from Node, both ways it runs: in WebAssembly as in a browser, and as the desktop app's program. Both answer
// `send(op, { message, a, b, bytes, threads })` with bytes, and `processor()` tells how many seconds of a core it has used.
import { spawn } from 'node:child_process';
import { ftruncateSync, openSync, readFileSync, readSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..');
export const PROGRAM = join(root, 'desktop/kernel/schmishape-kernel');
export const ENGINE = join(root, 'src/engine/engine.wasm');
export const OPS = { call: 1, mesh: 2, 'mesh-reset': 3, drawing: 4, assembly: 5, env: 6, tools: 7, 'saved-version': 8, 'saved-sources': 9, 'saved-take': 10, 'saved-offer': 11, stl: 12, crash: 13 };
const enc = new TextEncoder(), dec = new TextDecoder();
export const words = (b) => dec.decode(b);

/** Asks for a tool, and gives its text. A refusal is thrown. */
const tools = (k) => async (name, args = {}, more = {}) => {
  const r = JSON.parse(words(await k.send('call', { message: JSON.stringify({ name, arguments: args }), ...more })));
  const text = r.content.map((c) => c.text ?? '').join('\n');
  if (r.isError) throw new Error(text);
  return text;
};
/** A mesh's seven pieces, the last as text. */
const meshes = (k) => async (upto = -1, draft = false, more = {}) => {
  const b = await k.send('mesh', { a: upto, b: draft ? 1 : 0, ...more }), lengths = new DataView(b.buffer, b.byteOffset, 56);
  let at = 56;
  const [positions, normals, faceIds, indices, segments, segmentIds, info] = Array.from({ length: 7 }, (_, i) => { const n = Number(lengths.getBigUint64(i * 8, true)); return b.slice(at, (at += n)); });
  return { positions, normals, faceIds, indices, segments, segmentIds, info: words(info) };
};

let made = 0;
export function nativeKernel({ program = PROGRAM, threads = 1, env = {}, filed = true } = {}) {
  const path = `/dev/shm/schmishape-test-${process.pid}-${made++}`, file = filed ? openSync(path, 'wx+', 0o600) : 'ignore';
  if (filed) unlinkSync(path);
  const child = spawn(program, [], { stdio: ['pipe', 'pipe', 'pipe', 'pipe', file], env, cwd: '/' });
  const aside = (n) => { const b = Buffer.alloc(4); b.writeUInt32LE(n); child.stdio[3].write(b); };
  child.stdio[3].on('error', () => {});
  aside(threads);
  const waiting = [];
  const k = { child, progress: [], said: '', crash: null, last: 0, filed: 0 };
  child.stderr.setEncoding('utf8').on('data', (d) => { k.said += d; });
  child.stdin.on('error', () => {});
  let pieces = [], held = 0, need = 16;
  child.stdout.on('data', (d) => {
    pieces.push(d);
    held += d.length;
    while (held >= need) {
      const all = pieces.length > 1 ? Buffer.concat(pieces) : pieces[0], whole = Number(all.readBigUInt64LE(8)), inFile = all.readUInt32LE(0) === 5, len = inFile ? 0 : whole;
      if (held < 16 + len) { pieces = [all]; need = 16 + len; return; }
      const kind = all.readUInt32LE(0), n = all.readUInt32LE(4), body = inFile ? new Uint8Array(whole) : Uint8Array.prototype.slice.call(all, 16, 16 + len);
      if (inFile) { for (let at = 0; at < whole;) at += readSync(file, body, at, whole - at, at); ftruncateSync(file); k.filed++; aside(0); }
      pieces = [all.subarray(16 + len)];
      held -= 16 + len;
      need = 16;
      if (kind === 1) k.build = words(body), hello(k.build);
      else if (kind === 3) k.progress.push(JSON.parse(words(body)));
      else if (kind === 4) k.crash = words(body);
      else { k.last = n; waiting.shift().done(body); }
    }
  });
  let hello;
  k.ready = new Promise((done) => { hello = done; });
  k.ended = new Promise((done) => child.on('close', (code, signal) => { done(signal ?? code); for (const w of waiting.splice(0)) w.fail(new Error(k.crash ?? `ended (${signal ?? code}) ${k.said}`)); hello(null); }));
  k.send = (op, { message, a = 0, b = 0, bytes = message === undefined ? null : enc.encode(message) } = {}) => new Promise((done, fail) => {
    const head = Buffer.alloc(24);
    head.writeUInt32LE(OPS[op], 0); head.writeInt32LE(a, 4); head.writeInt32LE(b, 8); head.writeBigUInt64LE(BigInt(bytes?.length ?? 0), 16);
    child.stdin.write(head);
    if (bytes?.length) child.stdin.write(bytes);
    waiting.push({ done, fail });
  });
  k.threads = aside;
  k.call = tools(k);
  k.mesh = meshes(k);
  // The fields after the name, which can have spaces in it. There are 100 ticks a second.
  k.processor = () => { const f = readFileSync(`/proc/${child.pid}/stat`, 'utf8').replace(/^.*\) /, '').split(' '); return (Number(f[11]) + Number(f[12])) / 100; };
  k.end = () => { child.stdin.end(); child.stdio[3].end(); return k.ended; };
  return k;
}

export async function wasmKernel() {
  const k = { progress: [], crash: null, last: 0 };
  let x;
  const read = (p, n) => words(new Uint8Array(x.memory.buffer, p >>> 0, n >>> 0));
  const module = await WebAssembly.compile(readFileSync(ENGINE));
  x = new WebAssembly.Instance(module, { env: { sx_on_panic(p, n) { k.crash = read(p, n); }, sx_progress(p, n) { k.progress.push(JSON.parse(read(p, n))); }, sx_now: () => performance.now() } }).exports;
  x.sx_init();
  const hand = (f, bytes) => { const p = x.sx_alloc(bytes.length) >>> 0; new Uint8Array(x.memory.buffer, p, bytes.length).set(bytes); return f(p, bytes.length); };
  const out = (p) => new Uint8Array(x.memory.buffer, p >>> 0, x.sx_out_len() >>> 0).slice();
  k.send = async (op, { message, a = 0, b = 0, bytes = enc.encode(message ?? '') } = {}) => {
    try {
      switch (op) {
        case 'call': return out(hand(x.sx_call, bytes));
        case 'drawing': return out(hand(x.sx_drawing, bytes));
        case 'assembly': return out(hand(x.sx_assembly, bytes));
        case 'saved-offer': return out(hand(x.sx_saved_offer, bytes));
        case 'saved-take': return out(x.sx_saved_take(a));
        case 'saved-sources': return out(x.sx_saved_sources());
        case 'saved-version':
          if (b === 2) return x.sx_measuring(a), new Uint8Array();
          k.last = x.sx_saved_version(); return new Uint8Array();
        case 'env': return out(x.sx_env());
        case 'tools': return out(x.sx_tools());
        case 'stl': return out(x.sx_stl());
        case 'mesh-reset': x.sx_mesh_reset(); return new Uint8Array();
        case 'mesh': {
          // Called first, as it can grow the memory, which cuts off what was taken of it before.
          const table = x.sx_mesh(a, b) >>> 0, t = new Uint32Array(x.memory.buffer, table, 14).slice();
          const parts = Array.from({ length: 7 }, (_, i) => new Uint8Array(x.memory.buffer, t[i * 2], t[i * 2 + 1] * (i < 6 ? 4 : 1)));
          const same = words(parts[6]).startsWith('{"ok":true,"same"');
          if (same) for (let i = 0; i < 6; i++) parts[i] = new Uint8Array();
          const all = new Uint8Array(56 + parts.reduce((n, p) => n + p.length, 0)), v = new DataView(all.buffer);
          let at = 56;
          parts.forEach((p, i) => { v.setBigUint64(i * 8, BigInt(p.length), true); all.set(p, at); at += p.length; });
          return all;
        }
      }
    } catch (e) {
      throw new Error(k.crash ?? String(e));
    }
  };
  k.call = tools(k);
  k.mesh = meshes(k);
  k.processor = () => { const u = process.cpuUsage(); return (u.user + u.system) / 1e6; };
  k.end = async () => {};
  k.ready = Promise.resolve();
  return k;
}
