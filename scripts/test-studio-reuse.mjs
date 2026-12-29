// What's asked of an assembly's or a drawing's parts builds only what differs from another state of the same Part Studio,
// and gives to the last bit what a new kernel gives: with values going back and forth, other Part Studios in between,
// features switched off and put elsewhere, and after being broken off. Needs both kernels built.
// Usage: node scripts/test-studio-reuse.mjs
import { nativeKernel, wasmKernel, words } from './kernel-sides.mjs';

let passed = 0, failed = 0;
const check = (name, ok, detail = '') => { ok ? passed++ : failed++; console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${name}${detail === '' ? '' : `  (${detail})`}`); };
const level = (z) => ({ origin: [0, 0, z], z: [0, 0, 1], x: [1, 0, 0] });
const doc = (values, features) => JSON.stringify({ format: 'coreshape-document', version: 1, units: 'mm', next_id: features.length + 1, parameters: Object.entries(values).map(([name, value]) => ({ name, value })), features: features.map((f, i) => ({ id: i + 1, name: `F${i + 1}`, ...f })) });
/** A lofted and hollowed grip, slow enough to be worth keeping, and what stands on it. */
const grip = ({ wall = 2, high = 6, round = 1, off = false } = {}) => doc({ wall, high, round }, [
  { type: 'sketch', plane: level(0), regions: [{ outer: { type: 'rect', x: -30, y: -22.5, w: 60, h: 45 } }] },
  { type: 'sketch', plane: level(25), regions: [{ outer: { type: 'circle', r: 14 } }] },
  { type: 'sketch', plane: level(50), regions: [{ outer: { type: 'ellipse', rx: 22, ry: 15.4 } }] },
  { type: 'loft', sections: [1, 2, 3] },
  { type: 'shell', thickness: 'wall', open: [] },
  { type: 'solid', shape: 'box', dx: 20, dy: 20, dz: 'high', at: { origin: [60, 0, 0] }, mode: 'new_body' },
  { type: 'fillet', edges: { on_face: 'f6:end' }, radius: 'round', ...(off ? { suppressed: true } : {}) },
]);
/** Another document altogether, whose features have the same ids, and the first the very same sketch. */
const other = (r) => doc({ r }, [
  { type: 'sketch', plane: level(0), regions: [{ outer: { type: 'rect', x: -30, y: -22.5, w: 60, h: 45 } }] },
  { type: 'extrude', sketch: 1, start: 0, length: 12, mode: 'new_body' },
  { type: 'solid', shape: 'cylinder', radius: 'r', height: 40, at: { origin: [0, 0, 0] }, mode: 'remove' },
]);
const at = (x, y = 0, z = 0) => ({ origin: [x, y, z], x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] });
/** All that goes through it, of one or two Part Studios. */
const questions = (a, b) => {
  const parts = [{ doc: 0, body: 'f4', name: 'Grip' }, { doc: 0, body: 'f6', name: 'Foot' }, ...(b ? [{ doc: 1, body: 'f2', name: 'Plate' }] : [])], docs = b ? [a, b] : [a];
  const uses = [{ part: 0, name: 'A', at: at(0) }, { part: 1, name: 'B', at: at(-55.3) }, ...(b ? [{ part: 2, name: 'C', at: at(3, 1, 44) }] : [])], all = { name: 'All', docs, parts, uses };
  const drawing = { sheet: 'A3', views: [{ id: 1, type: 'front', at: [100, 100] }] };
  return [
    ['assembly', { do: 'interference', ...all }], ['assembly', { do: 'distance', ...all, pairs: b ? [[0, 1], [1, 2], [0, 2]] : [[0, 1]] }], ['assembly', { do: 'parts', ...all }], ['assembly', { do: 'step', ...all }], ['assembly', { do: 'stl', ...all }],
    ['drawing', { drawing, doc: a }], ['drawing', { drawing, parts: parts.map((p, i) => ({ doc: docs[p.doc], body: p.body, instance: i + 1, at: uses[i].at })) }],
  ];
};
const said = async (k, [op, args], more = {}) => words(await k.send(op, { message: JSON.stringify({ ...args, ...more }) }));
// The time a STEP file was written at is in it.
const plain = (s) => s.replace(/\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d/g, 'then');

/** What a kernel that has seen nothing else says to it. */
const fresh = new Map();
const alone = async (make, q) => {
  const key = JSON.stringify(q);
  if (!fresh.has(key)) { const k = await make(); await k.ready; fresh.set(key, plain(await said(k, q))); await k.end?.(); }
  return fresh.get(key);
};
let seed = 7;
const random = (n) => (seed = (seed * 48271) % 2147483647) % n;
const pick = (list) => list[random(list.length)];
const some = () => grip({ wall: pick([1.6, 2]), high: pick([6, 8]), round: pick([1, 1.5]), off: random(5) === 0 });

for (const [name, make, rounds] of [['the program', () => nativeKernel({ threads: 2 }), 24], ['WebAssembly', () => wasmKernel(), 8]]) {
  console.log(name);
  fresh.clear();
  const k = await make();
  await k.ready;
  const wrong = [], refused = [];
  let asked = 0;
  for (let i = 0; i < rounds; i++) {
    const a = some(), b = random(2) ? other(pick([4, 5])) : null;
    // Now and then the session has one of them open, or something else.
    if (random(3) === 0) await k.call('document_open', { text: pick([a, some(), other(4)]) });
    const q = pick(questions(a, b)), answer = plain(await said(k, q, q[0] === 'assembly' && random(2) ? { only: true } : {}));
    asked++;
    if (!JSON.parse(answer).ok) refused.push(answer.slice(0, 200));
    if (answer !== await alone(make, q)) wrong.push(`${q[0]} ${q[1].do ?? ''}`);
  }
  check('says to the last bit what a new one says', !wrong.length && !refused.length, wrong.length || refused.length ? [...wrong, ...refused].slice(0, 5).join(', ') : `${asked} questions, ${fresh.size} of them different`);
  await k.end?.();
}

console.log('what it saves');
{
  const k = nativeKernel(), cost = async (f) => { const a = k.processor(); await f(); return k.processor() - a; };
  await k.ready;
  // Writing the answer takes the same each time, however much there was to build.
  const ask = (values) => said(k, questions(grip(values))[3]), whole = await cost(() => ask({})), again = await cost(() => ask({})), build = whole - again;
  const changed = (await cost(() => ask({ high: 7 }))) - again;
  check('another value builds only what it changes', changed < build / 3, `${build.toFixed(2)} s to build it all, then ${changed.toFixed(2)} s`);
  await k.call('document_open', { text: grip({ wall: 1.8 }) });
  const open = (await cost(() => ask({ wall: 1.8 }))) - again;
  check('what’s open in the session isn’t built again', open < build / 3, `${open.toFixed(2)} s`);
  await k.end();
}

console.log('broken off');
{
  const k = nativeKernel();
  await k.ready;
  let off = 0, wrong = 0;
  for (let i = 0; i < 14; i++) {
    const q = questions(grip({ wall: 1.5 + i / 10 }), i % 2 ? other(4 + i / 10) : null)[i % 3], broken = said(k, q);
    await new Promise((r) => setTimeout(r, 15 * i));
    const heard = k.send('saved-version', { a: 1, b: 4 }), first = JSON.parse(await broken);
    await heard;
    if (first.broken_off) off++;
    else if (!first.ok) wrong++;
    if (plain(await said(k, q)) !== await alone(() => nativeKernel(), q)) wrong++;
  }
  check('it ends early, and what’s asked next is right all the same', off > 2 && !wrong, `${off} of 14 broken off, ${wrong} wrong`);
  await k.end();
}

console.log('memory');
{
  const resident = async (more) => {
    const k = nativeKernel();
    await k.ready;
    const { readFileSync } = await import('node:fs'), now = () => Number(/VmRSS:\s+(\d+)/.exec(readFileSync(`/proc/${k.child.pid}/status`, 'utf8'))[1]) / 1024;
    await said(k, questions(grip())[2], more);
    const first = now();
    for (let i = 1; i <= 12; i++) await said(k, questions(grip({ wall: 1.5 + i / 20 }))[2], more);
    const grown = now() - first;
    await k.end();
    return grown;
  };
  const [only, all] = [await resident({ only: true }), await resident({})];
  // The kernel keeps up to 112 MB of points it found on curves and faces; 56 of them came with 7bf3940.
  check('told to keep only what’s asked about, it doesn’t grow with every value', only < all && only < 116, `${only.toFixed(0)} MB more, otherwise ${all.toFixed(0)} MB`);
}
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
