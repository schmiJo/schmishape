// Runs the CoreShape kernel, compiled to WebAssembly, off the main thread. The calls it takes are the kernel's MCP tools.
let x, panic = '';
const dec = new TextDecoder(), enc = new TextEncoder();
const text = (p, n) => dec.decode(new Uint8Array(x.memory.buffer, p >>> 0, n >>> 0));

async function start(module) {
  const instance = await WebAssembly.instantiate(module, { env: { sx_on_panic(p, n) { panic = text(p, n); }, sx_progress() {}, sx_now: () => performance.now() } });
  x = instance.exports; x.sx_init();
}
function call(name, args) {
  const b = enc.encode(JSON.stringify({ name, arguments: args })), p = x.sx_alloc(b.length) >>> 0;
  new Uint8Array(x.memory.buffer, p, b.length).set(b);
  const t = performance.now(), at = x.sx_call(p, b.length), ms = performance.now() - t, r = JSON.parse(text(at, x.sx_out_len()));
  return { ms, error: !!r.isError, text: r.content.map((c) => c.text ?? '').join('\n') };
}
function mesh() {
  x.sx_mesh_reset();
  const table = x.sx_mesh(-1, 0) >>> 0, buf = x.memory.buffer, t = new Uint32Array(buf, table, 14).slice(), info = JSON.parse(text(t[12], t[13]));
  return { faces: info.faces, pos: new Float32Array(buf, t[0], t[1]).slice(), nor: new Float32Array(buf, t[2], t[3]).slice(), idx: new Uint32Array(buf, t[6], t[7]).slice(), seg: new Float32Array(buf, t[8], t[9]).slice() };
}
self.onmessage = async ({ data: { id, op, module, name, args } }) => {
  try {
    const out = op === 'start' ? await start(module) : op === 'call' ? call(name, args) : op === 'mesh' ? mesh() : (() => { const p = x.sx_stl() >>> 0; return new Uint8Array(x.memory.buffer, p, x.sx_out_len() >>> 0).slice(); })();
    self.postMessage({ id, out });
  } catch (e) { self.postMessage({ id, failed: panic || String(e) }); }
};
