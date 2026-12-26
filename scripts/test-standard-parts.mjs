// Every standard part there is, built by the kernel in Node: valid, seated at its origin, known again from its document,
// as heavy as makers say, and a bearing's rings clear of each other. Usage: node scripts/test-standard-parts.mjs
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';

registerHooks({
  resolve(specifier, context, next) {
    if (/^\.\.?\//.test(specifier) && !/\.\w+$/.test(specifier)) return next(`${specifier}.ts`, context);
    return next(specifier, context);
  },
});
const { standardIn, standardText } = await import('../src/standard/document.ts');
const { KINDS, lengthsOf, sameSpec, shortName, sizesOf, TABLES } = await import('../src/standard/tables.ts');

let passed = 0;
const failures = [];
const check = (name, ok, detail = '') => {
  if (ok) { passed++; console.log(`  ok   ${name}${detail ? `  (${detail})` : ''}`); }
  else { failures.push(name); console.log(`  FAIL ${name}  ${detail}`); }
};

let x, panic = '';
const read = (p, n) => new TextDecoder().decode(new Uint8Array(x.memory.buffer, p >>> 0, n >>> 0));
x = new WebAssembly.Instance(new WebAssembly.Module(readFileSync(new URL('../src/engine/engine.wasm', import.meta.url))), { env: { sx_on_panic(p, n) { panic = read(p, n); }, sx_progress() {}, sx_now: () => performance.now() } }).exports;
x.sx_init();
const send = (message, to) => {
  const b = new TextEncoder().encode(JSON.stringify(message)), p = x.sx_alloc(b.length) >>> 0;
  new Uint8Array(x.memory.buffer, p, b.length).set(b);
  try { return JSON.parse(read(to(p, b.length), x.sx_out_len())); } catch (e) { throw new Error(panic || String(e)); }
};
const call = (name, args = {}) => {
  const r = send({ name, arguments: args }, x.sx_call), text = r.content.map((c) => c.text ?? '').join('\n');
  if (r.isError) throw new Error(text);
  return text;
};
const all = (kind) => sizesOf(kind).flatMap((size) => { const l = lengthsOf(kind, size); return l.length ? l.map((length) => ({ kind, size, length })) : [{ kind, size }]; });

const volumes = {};
for (const { kind, name } of KINDS) {
  const bad = [], specs = all(kind);
  for (const s of specs) {
    try {
      call('document_open', { text: standardText(s) });
      const { solid } = JSON.parse(call('rebuild')), back = standardIn(call('document_show')), lengths = lengthsOf(kind, s.size);
      const down = s.length ?? 0, near = (a, b) => Math.abs(a - b) < 1e-6;
      if (!solid?.valid) bad.push(`${shortName(s)} isn't valid`);
      else if (!back || !sameSpec(back, s)) bad.push(`${shortName(s)} isn't known again`);
      else if (!near(solid.bounds_min[2], -down)) bad.push(`${shortName(s)} goes from ${solid.bounds_min[2]} to ${solid.bounds_max[2]}`);
      if (!lengths.length || s.length === 16) volumes[shortName(s)] = solid.volume;
    } catch (e) { bad.push(`${shortName(s)}: ${e.message.slice(0, 200)}`); }
  }
  check(`${name}: all ${specs.length} are built, seated at z = 0 and known again`, !bad.length, bad.slice(0, 5).join('; '));
}

// Makers' masses, in g. The balls aren't drawn, so a ring's section is picked to come near.
for (const [size, grams] of [['624', 3.02], ['625', 4.86], ['626', 7.94], ['608', 12.1]]) {
  const g = volumes[`Bearing ${size}`] * 7.85e-3;
  check(`a ${size} weighs about ${grams} g`, Math.abs(g / grams - 1) < 0.05, `${g.toFixed(2)} g`);
}

const at = { origin: [0, 0, 0], x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] };
let touching = [];
for (const size of Object.keys(TABLES.bearing)) {
  const text = standardText({ kind: 'bearing', size });
  call('document_open', { text });
  const bodies = JSON.parse(call('bodies_list')), ids = (Array.isArray(bodies) ? bodies : bodies.bodies).map((b) => b.body ?? b.id ?? b.name);
  const r = send({ do: 'interference', docs: [text], parts: ids.map((body) => ({ doc: 0, body })), uses: ids.map((_, part) => ({ part, at })) }, x.sx_assembly);
  if (ids.length !== 2 || !r.ok || r.found.length || r.unknown.length) touching.push(`${size}: ${JSON.stringify(r).slice(0, 200)}`);
}
check('no bearing’s rings are in the same place', !touching.length, touching.slice(0, 3).join('; '));

console.log(`\n${passed} passed, ${failures.length} failed`);
if (failures.length) process.exit(1);
