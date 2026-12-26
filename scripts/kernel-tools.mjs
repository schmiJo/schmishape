// The engine's own list of its tools, for the Claude Code bridge.
import { readFileSync } from 'node:fs';

export async function kernelToolList() {
  const wasm = readFileSync(new URL('../src/engine/engine.wasm', import.meta.url));
  const { instance } = await WebAssembly.instantiate(wasm, { env: { sx_on_panic() {}, sx_progress() {}, sx_now: () => performance.now() } });
  const x = instance.exports;
  x.sx_init();
  const at = x.sx_tools() >>> 0;
  return JSON.parse(new TextDecoder().decode(new Uint8Array(x.memory.buffer, at, x.sx_out_len() >>> 0))).result.tools;
}
