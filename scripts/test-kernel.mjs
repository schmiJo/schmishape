// The desktop app's kernel alone, as the program it is: that it answers as the one in WebAssembly does, can't touch
// anything of the computer's, and ends when it should. Needs node scripts/build-engine.mjs --native; without that
// there's nothing to test. Usage: node scripts/test-kernel.mjs
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ENGINE, nativeKernel, PROGRAM, wasmKernel, words } from './kernel-sides.mjs';

let passed = 0;
const failures = [];
const check = (name, ok, detail = '') => { ok ? passed++ : failures.push(name); console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${name}${detail !== '' ? `  (${detail})` : ''}`); };
const finish = () => { console.log(`\n${passed} passed, ${failures.length} failed`); process.exit(failures.length ? 1 : 0); };
if (!existsSync(PROGRAM)) { console.log('  no native kernel has been built, so it isn’t tested'); finish(); }
/** Waits for something to be so, however busy the computer is. */
const until = async (is, most = 120_000) => { for (const t = Date.now(); Date.now() - t < most;) { if (await is()) return true; await new Promise((r) => setTimeout(r, 20)); } return false; };
const near = (a, b, tol = 1e-9) => Math.abs(a - b) <= tol * Math.max(1, Math.abs(b));

const box = (s) => ({ type: 'solid', shape: 'box', dx: s, dy: s, dz: s, at: { origin: [0, 0, 0] }, mode: 'new_body' });
const doc = (features) => JSON.stringify({ format: 'coreshape-document', version: 1, units: 'mm', next_id: features.length + 1, parameters: [], features: features.map((f, i) => ({ id: i + 1, name: `F${i + 1}`, ...f })) });
/** A plate with many holes, which takes a while. */
const plate = (nx, ny) => doc([
  { type: 'sketch', regions: [{ outer: { type: 'rect', w: 20 * nx, h: 20 * ny } }] }, { type: 'extrude', sketch: 1, length: 10 },
  { type: 'sketch', regions: Array.from({ length: nx * ny }, (_, i) => ({ outer: { type: 'circle', cx: 10 + (i % nx) * 20, cy: 10 + Math.floor(i / nx) * 20, r: 4 } })) }, { type: 'extrude', sketch: 3, length: 12, start: -1, mode: 'remove' },
]);
const LONG = plate(60, 40);

console.log('what it says and does');
const k = nativeKernel(), w = await wasmKernel();
await k.ready;
check('it says which build of the engine it belongs to', k.build === createHash('sha256').update(readFileSync(ENGINE)).digest('hex'), k.build);
for (const [name, args] of [['document_new'], ['feature_add', { name: 'Box', feature: box(10) }], ['faces_list'], ['document_show'], ['no_such_tool'], ['document_open', { text: 'nonsense' }], ['parameter_set', { name: 'ä — 漢', value: 1 }]]) {
  const [a, b] = await Promise.all([k, w].map((x) => x.call(name, args).catch((e) => `refused: ${e.message}`)));
  check(`${name} is answered as in WebAssembly`, a === b, a.length > 60 ? `${a.length} characters` : a);
}
for (const op of ['tools', 'env', 'saved-sources', 'stl']) check(`so is ${op}`, Buffer.compare(await k.send(op), await w.send(op)) === 0);
await k.call('document_open', { text: plate(6, 4) }); await w.call('document_open', { text: plate(6, 4) });
const [m, n] = [await k.mesh(), await w.mesh()];
check('a mesh has the same faces, triangles and edges', m.info === n.info && ['faceIds', 'indices', 'segmentIds'].every((f) => Buffer.compare(m[f], n[f]) === 0) && m.positions.length > 1000, `${m.positions.length / 12} corners`);
const f32 = (b) => new Float32Array(b.buffer, b.byteOffset, b.length / 4), off = Math.max(...f32(m.positions).map((v, i) => Math.abs(v - f32(n.positions)[i])));
check('in the same places', off < 1e-4, off);
check('asked for again it’s only said to be the same', JSON.parse((await k.mesh()).info).same === true && (await k.mesh()).positions.length === 0);
await k.send('mesh-reset');
check('and comes whole after a reset', (await k.mesh()).positions.length === m.positions.length);
const sheet = JSON.stringify({ format: 'svg', drawing: {}, text: '' });
check('a drawing it can’t make is refused in the same words', words(await k.send('drawing', { message: sheet })) === words(await w.send('drawing', { message: sheet })));
check('and so is an assembly', words(await k.send('assembly', { message: '{"do":"?"}' })) === words(await w.send('assembly', { message: '{"do":"?"}' })));

const slow = nativeKernel({ filed: false });
await slow.ready;
for (const x of [k, slow]) await x.call('document_open', { text: plate(12, 10) });
// What a body goes by depends on what else a kernel has shown.
const plain = (x) => (typeof x === 'string' ? x.replace(/"shape":\d+,/g, '') : x);
const [big, same] = [await k.mesh(), await slow.mesh()];
check('a large one comes through the file, or without one through the pipe, and is the same', k.filed > 0 && slow.filed === 0 && Object.keys(big).every((f) => Buffer.from(plain(big[f])).equals(Buffer.from(plain(same[f])))), `${(big.positions.length / 1e3).toFixed(0)} kB of corners`);
const twice = Promise.all([k.send('stl'), k.send('stl'), k.send('mesh-reset'), k.mesh()]), once = await slow.send('stl');
check('several asked for at once don’t get into each other', (await twice).slice(0, 2).every((b) => Buffer.compare(b, once) === 0) && Buffer.compare((await twice)[3].positions, big.positions) === 0);
await slow.end();
await k.call('document_open', { text: plate(6, 4) });

console.log('the two ways of measuring');
const level = (z) => ({ origin: [0, 0, z], z: [0, 0, 1], x: [1, 0, 0] });
const grip = doc([
  { type: 'sketch', plane: level(0), regions: [{ outer: { type: 'rect', x: -30, y: -22.5, w: 60, h: 45 } }] }, { type: 'sketch', plane: level(25), regions: [{ outer: { type: 'circle', r: 14 } }] },
  { type: 'sketch', plane: level(50), regions: [{ outer: { type: 'ellipse', rx: 22, ry: 15.4 } }] }, { type: 'loft', sections: [1, 2, 3] }, { type: 'shell', thickness: 2, open: [] },
]);
for (const [name, x] of [['the program', k], ['WebAssembly', w]]) {
  await x.call('document_open', { text: grip });
  const seen = async () => { const r = JSON.parse(words(await x.send('assembly', { message: JSON.stringify({ do: 'parts', name: 'P', docs: [grip], parts: [{ doc: 0, body: 'f4', name: 'P' }], uses: [] }) }))); return { volume: r.parts?.[0].volume ?? r.error, mesh: Buffer.from((await x.mesh()).positions), stl: Buffer.from(await x.send('stl')) }; };
  const quick = await seen();
  await x.send('saved-version', { a: 0, b: 2 });
  const before = await seen();
  check(`${name} measures another way when told`, before.volume !== quick.volume && Math.abs(before.volume / quick.volume - 1) < 1e-7 && before.mesh.length === quick.mesh.length && !before.stl.equals(quick.stl), `${before.volume} and ${quick.volume}`);
  await x.send('saved-version', { a: 1, b: 2 });
  const again = await seen();
  check('and exactly as at first when told to go back', again.volume === quick.volume && again.mesh.equals(quick.mesh) && again.stl.equals(quick.stl));
}
await k.call('document_open', { text: plate(6, 4) }); await w.call('document_open', { text: plate(6, 4) });

console.log('one body, finer');
const pair = (r) => doc([{ type: 'solid', shape: 'cylinder', radius: 20, height: 30, at: { origin: [0, 0, 0] }, mode: 'new_body' }, { type: 'solid', shape: 'sphere', radius: r, at: { origin: [60, 0, 0] }, mode: 'new_body' }]);
const thirds = {};
for (const [name, x] of [['the program', k], ['WebAssembly', w]]) {
  await x.call('document_open', { text: pair(10) });
  const whole = await x.mesh(), parts = JSON.parse(whole.info).parts, finer = async (shape, level) => { const b = await x.send('mesh', { a: shape, b: level + 2 }), v = new DataView(b.buffer, b.byteOffset, 56), sizes = Array.from({ length: 7 }, (_, i) => Number(v.getBigUint64(i * 8, true))); let at = 56; return sizes.map((n) => b.slice(at, (at += n))); };
  const fine = await finer(parts[1].shape, 4), p = f32(fine[0]), faces = new Set(new Uint32Array(fine[2].slice().buffer));
  // The middle of each triangle's sides is where it's farthest off.
  const at = new Uint32Array(fine[3].slice().buffer);
  let off = 0;
  for (let i = 0; i < at.length; i += 3) for (const [a, b] of [[0, 1], [1, 2], [2, 0]]) off = Math.max(off, 10 - Math.hypot((p[at[i + a] * 3] + p[at[i + b] * 3]) / 2 - 60, (p[at[i + a] * 3 + 1] + p[at[i + b] * 3 + 1]) / 2, (p[at[i + a] * 3 + 2] + p[at[i + b] * 3 + 2]) / 2));
  check(`${name} gives one as fine as it’s asked for`, off > 1e-4 && off <= 0.25 ** 4 * 1.01, `${off.toFixed(5)} mm off, ${at.length / 3} triangles`);
  check('its faces and edges are numbered from its own first', faces.size === parts[1].faces.length && [...faces].every((f) => f < faces.size) && Math.max(0, ...new Uint32Array(fine[5].slice().buffer)) < parts[1].edges.length, [...faces]);
  check('the whole is still said to be the same', JSON.parse((await x.mesh()).info).same === true);
  await x.send('mesh-reset');
  check('and comes as it was', Buffer.from((await x.mesh()).positions).equals(Buffer.from(whole.positions)));
  await x.call('document_open', { text: pair(12) });
  const after = JSON.parse((await x.mesh()).info).parts;
  check('a body that stays the same keeps its number, and one that changed gets another', after[0].shape === parts[0].shape && after[1].shape !== parts[1].shape, [...parts, ...after].map((q) => q.shape).join(' '));
  check('one that isn’t there is said to be gone', JSON.parse(words((await finer(9999, 4))[6])).error === 'gone');
  thirds[name] = fine;
}
check('both give the same triangles', [2, 3, 5].every((i) => Buffer.from(thirds['the program'][i]).equals(Buffer.from(thirds.WebAssembly[i]))));

console.log('imports it keeps built');
const step = await k.call('export', { format: 'step' });
const imported = doc([{ type: 'import_step', text: step, mode: 'new_body' }]);
k.progress = []; w.progress = [];
await k.call('document_open', { text: imported }); await k.mesh(); await w.call('document_open', { text: imported }); await w.mesh();
check('it tells how far it has got', k.progress.length > 0 && JSON.stringify(k.progress) === JSON.stringify(w.progress), k.progress.length);
await k.send('saved-version'); await w.send('saved-version');
check('their version isn’t WebAssembly’s', k.last !== w.last && k.last % 1e6 === w.last, `${k.last} and ${w.last}`);
const take = async (x) => { const b = await x.send('saved-take', { a: 1 }), long = new DataView(b.buffer).getUint32(0, true); return { info: JSON.parse(words(b.subarray(4, 4 + long))), bytes: b.slice(4 + long) }; };
const [own, others] = [await take(k), await take(w)];
const k2 = nativeKernel();
await k2.ready;
check('another takes them', own.info.ok && JSON.parse(words(await k2.send('saved-offer', { bytes: own.bytes }))).ok);
await k2.call('document_open', { text: imported });
check('and builds from them', JSON.parse(words(await k2.send('saved-sources')))[0].from === 'saved');
const mixed = [JSON.parse(words(await k2.send('saved-offer', { bytes: others.bytes }))), JSON.parse(words(await w.send('saved-offer', { bytes: own.bytes })))];
check('neither side takes the other’s', mixed.every((r) => !r.ok), mixed.map((r) => r.error).join(' / '));

console.log('what it can’t touch');
const dir = mkdtempSync(join(tmpdir(), 'schmishape-kernel-')), secret = join(dir, 'secret.coreshape');
writeFileSync(secret, doc([box(3)]));
const refusals = [];
for (const [name, args] of [['document_open', { path: secret }], ['document_save', { path: join(dir, 'a.coreshape') }], ['export', { format: 'stl', path: join(dir, 'a.stl') }], ['render', { path: join(dir, 'a.png') }], ['assembly_import_step', { path: secret }], ['document_open', { path: '/etc/hostname' }], ['document_open', { path: 'x' }]]) refusals.push(await k2.call(name, args).then(() => 'done', (e) => e.message));
check('tools refuse every path', refusals.every((r) => /can.t be used|can't use/.test(r)), [...new Set(refusals)].join(' / '));
check('and wrote nothing', readdirSync(dir).join() === 'secret.coreshape');
const status = readFileSync(`/proc/${k2.child.pid}/status`, 'utf8');
check('the system refuses it files, network and programs', /^Seccomp:\s*2$/m.test(status) && /^NoNewPrivs:\s*1$/m.test(status));
const fds = readdirSync(`/proc/${k2.child.pid}/fd`);
check('it has nothing open but its pipes and the file for large answers', fds.sort().join() === '0,1,2,3,4', fds.join());
check('it’s behind the app in priority, and first to go when memory runs out', Number(readFileSync(`/proc/${k2.child.pid}/stat`, 'utf8').replace(/^.*\) /, '').split(' ')[16]) >= 5 && readFileSync(`/proc/${k2.child.pid}/oom_score_adj`, 'utf8').trim() === '700');

console.log('threads');
const parts = doc(Array.from({ length: 24 }, (_, i) => ({ ...box(10), at: { origin: [i * 20, 0, 0] } })));
const sixth = nativeKernel({ threads: 6 });
const volume = async (x, more) => { await x.call('document_open', { text: parts }, more); return x.call('bodies_list', {}, more); };
check('six give what one gives', (await volume(sixth)) === (await volume(k2)));
sixth.threads(1);
check('and their number can be changed', (await volume(sixth)) === (await volume(k2)));

console.log('ending');
check('it ends when its input does', (k2.end(), await until(() => k2.child.exitCode !== null)), k2.child.exitCode);
const busy = nativeKernel();
await busy.ready;
const at = busy.call('document_open', { text: LONG }).then(() => 'done', () => 'gone');
await until(() => busy.processor() > 0.3);
const t = performance.now();
busy.end();
await busy.ended;
check('in the middle of something too', (await at) === 'gone', `${(performance.now() - t).toFixed(0)} ms`);
const failing = nativeKernel();
await failing.ready;
const why = await failing.send('crash').then(() => null, (e) => e.message);
check('a crash is told with its reason, and ends it', /panicked at .*asked to/s.test(why ?? '') && (await failing.ended) === 1, (why ?? '').replace(/\s+/g, ' '));
// Held to less than it needs, as it is to three quarters of the computer's memory.
const tight = join(dir, 'tight');
writeFileSync(tight, `#!/bin/sh\nulimit -d 420000\nexec '${PROGRAM}'\n`, { mode: 0o755 });
const small = nativeKernel({ program: tight });
await small.ready;
await small.call('document_open', { text: 'x'.repeat(300e6) }).catch(() => {});
check('out of memory it ends with word of it, and nothing else does', typeof (await small.ended) === 'string' && /memory allocation of/.test(small.said), small.said.trim());
await sixth.end(); await k.end();
rmSync(dir, { recursive: true, force: true });
finish();
