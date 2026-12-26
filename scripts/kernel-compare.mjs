// Builds every Part Studio of documents in WebAssembly and in the native kernel, and tells what's different: volumes,
// areas, bodies, names of faces and edges, failures and the document's own text. And how long each took, by the clock and
// in processor time, which says more on a busy computer. Files are only read.
// Usage: node scripts/kernel-compare.mjs [--cores 1,6] [--at-once] <file> …
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { loadavg } from 'node:os';
import { basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { nativeKernel, wasmKernel } from './kernel-sides.mjs';

const args = process.argv.slice(2);
const option = (name) => { const i = args.indexOf(`--${name}`); return i < 0 ? null : args.splice(i, 2)[1]; };
const cores = (option('cores') ?? '1').split(',').map(Number), side = option('side'), together = args.includes('--at-once') && args.splice(args.indexOf('--at-once'), 1);

function studios(file) {
  const j = JSON.parse(readFileSync(file, 'utf8'));
  if (!j.entries) return [{ name: basename(file), text: JSON.stringify(j) }];
  const names = new Map((JSON.parse(j.entries['schmishape.tabs'] ?? '{"tabs":[]}').tabs ?? []).map((t) => [t.id, t.name]));
  return Object.entries(j.entries).filter(([key]) => key.startsWith('schmishape.document.')).map(([key, text]) => ({ name: names.get(key.slice(20)) ?? key.slice(20), text, blobs: j.blobs })).sort((a, b) => (a.name < b.name ? -1 : 1));
}
/** One side's own process, so that its processor time is its own. */
async function build([which, threads], file) {
  const k = which === 'wasm' ? await wasmKernel() : nativeKernel({ threads: Number(threads) });
  await k.ready;
  for (const { name, text, blobs } of studios(file)) {
    const at = performance.now(), before = k.processor(), out = { name };
    try {
      out.opened = await k.call('document_open', { text, ...(blobs && Object.keys(blobs).length && /"sha256"/.test(text) ? { blobs } : {}) });
      out.mesh = JSON.parse((await k.mesh()).info);
    } catch (e) { out.failed = e.message; }
    out.ms = performance.now() - at;
    out.cpu = k.processor() - before;
    for (const list of ['bodies_list', 'faces_list', 'edges_list', 'features_list', 'document_show']) out[list] = await k.call(list).catch((e) => `refused: ${e.message}`);
    process.stdout.write(`${JSON.stringify(out)}\n`);
  }
  await k.end();
}
if (side) { await build(side.split(':'), args[0]); await new Promise((done) => process.stdout.write('', done)); process.exit(); }

const run = (which, file) => new Promise((done, fail) => {
  const c = spawn(process.execPath, ['--max-old-space-size=8000', fileURLToPath(import.meta.url), '--side', which, file], { stdio: ['ignore', 'pipe', 'inherit'] });
  let said = '';
  c.stdout.setEncoding('utf8').on('data', (d) => { said += d; });
  c.on('close', (code) => (code === 0 ? done(said.trim().split('\n').filter(Boolean).map((l) => JSON.parse(l))) : fail(new Error(`${which} ended with ${code}`))));
});

const clean = (v) => (typeof v === 'string' ? json(v.slice(Math.max(0, v.search(/[[{]/)))) : v);
const json = (t) => { try { return JSON.parse(t); } catch { return t; } };
/** Every place two answers differ in: numbers by how much, in proportion, and anything else as it is. */
function differences(a, b, at = '', out = { numbers: 0, most: 0, where: '', other: [] }) {
  if (typeof a === 'number' && typeof b === 'number') {
    if (a !== b) { const by = Math.abs(a - b) / Math.max(1, Math.abs(a), Math.abs(b)); out.numbers++; if (by > out.most) { out.most = by; out.where = `${at}: ${a} and ${b}`; } }
  } else if (a && b && typeof a === 'object' && typeof b === 'object') {
    for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) differences(a[key], b[key], `${at}/${key}`, out);
  } else if (a !== b) out.other.push(`${at}: ${JSON.stringify(a)?.slice(0, 120)} and ${JSON.stringify(b)?.slice(0, 120)}`);
  return out;
}
/**
 * Faces or edges, put beside each other by their names, as the lists can be in another order. An edge's pieces share a
 * name, and each goes with the nearest. Gives the names only one side has, and how far apart in mm the same ones are.
 */
function named(a, b) {
  const list = (v) => (Array.isArray(v) ? v : v?.faces ?? v?.edges ?? []), name = (x) => (x.key ?? `${x.name} ${JSON.stringify(x.select && { ...x.select, between: [...(x.select.between ?? [])].sort() })}`);
  const spot = (x) => [x.center, x.midpoint, x.start, x.end].filter(Array.isArray).flat(), [p, q] = [list(a), list(b)], left = new Map();
  for (const y of q) left.set(name(y), [...(left.get(name(y)) ?? []), y]);
  const out = { gone: [], order: p.length === q.length && p.every((x, i) => name(x) === name(q[i])), off: 0, where: '', size: 0 };
  for (const x of p) {
    const there = left.get(name(x)) ?? [], far = (y) => Math.max(0, ...spot(x).map((v, i) => Math.abs(v - spot(y)[i])));
    if (!there.length) { out.gone.push(name(x)); continue; }
    const y = there.reduce((m, z) => (far(z) < far(m) ? z : m));
    there.splice(there.indexOf(y), 1);
    if (far(y) > out.off) { out.off = far(y); out.where = `${name(x)} at ${JSON.stringify(spot(x))} and ${JSON.stringify(spot(y))}`; }
    for (const k of ['area', 'length']) if (typeof x[k] === 'number') out.size = Math.max(out.size, Math.abs(x[k] - y[k]) / Math.max(1, x[k]));
  }
  for (const [n, rest] of left) rest.forEach(() => out.gone.push(n));
  return out;
}
const s = (n) => `${n.toFixed(2)} s`, load = () => loadavg()[0].toFixed(0);
let bad = 0;
for (const file of args) {
  const sides = ['wasm', ...cores.map((c) => `native:${c}`)], from = load();
  const all = together ? await Promise.all(sides.map((x) => run(x, file))) : [];
  if (!together) for (const x of sides) all.push(await run(x, file));
  console.log(`\n${basename(file)}  (load ${from} to ${load()}${together ? ', all sides at the same moment' : ''})`);
  const sum = (r, key) => r.reduce((n, x) => n + x[key], 0);
  all.forEach((r, i) => console.log(`  ${sides[i].padEnd(9)} ${s(sum(r, 'cpu')).padStart(9)} of processor, ${s(sum(r, 'ms') / 1000).padStart(9)} by the clock`));
  all.slice(1).forEach((r, i) => r.forEach((x, j) => {
    const w = all[0][j], said = [];
    for (const what of ['failed', 'opened', 'mesh', 'bodies_list', 'features_list', 'document_show']) {
      const d = differences(clean(w[what]), clean(x[what]));
      if (d.other.length) { bad++; said.push(`${what}: ${d.other.length} differ, such as ${d.other[0]}`); }
      if (d.numbers) said.push(`${what}: ${d.numbers} numbers differ, by ${d.most.toExponential(1)} at most, ${d.where}`);
    }
    for (const what of ['faces', 'edges']) {
      const n = named(clean(w[`${what}_list`]), clean(x[`${what}_list`]));
      if (n.gone.length) { bad++; said.push(`${what}: ${n.gone.length} names only one side has, such as ${n.gone[0]}`); }
      if (!n.order) said.push(`${what}: the same names, listed in another order`);
      if (n.off > 1e-6 || n.size > 1e-9) said.push(`${what}: up to ${n.off.toExponential(1)} mm apart, and ${n.size.toExponential(1)} in size: ${n.where.slice(0, 200)}`);
    }
    console.log(`  ${x.name}, ${sides[i + 1]}: ${said.length ? '' : 'the same, places to a millionth of a mm'}  [${s(w.cpu)} and ${s(x.cpu)} of processor]`);
    for (const t of said) console.log(`      ${t}`);
  }));
}
console.log(bad ? `\n${bad} differ in more than numbers` : '\nNothing differs but numbers');
