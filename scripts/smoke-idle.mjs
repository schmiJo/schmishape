// Nothing that can wait holds up whoever works: checks and their volumes are worked out by a kernel in the background, and
// what a sketch gets from its face is only worked out again when the part has changed.
// Usage: node scripts/smoke-idle.mjs <url> <screenshot folder>
import { box, last, open, rect, sketch as drawn } from './harness.mjs';

const t = await open('idle');
const { page, check, near, settle, mutate, state } = t;
const tool = (n, a) => page.evaluate((n, a) => window.schmishape.runTool(n, a).then((r) => ({ ok: !r.isError, text: r.content[0].text })), n, a);
const checked = () => page.waitForFunction(() => window.schmishape.checks.checks().every((c) => c.state !== 'stale' || c.why), { timeout: 60000, polling: 50 }).then(() => true, () => false);
const states = () => page.evaluate(() => window.schmishape.checks.checks().map((c) => `${c.check.kind} ${c.state} ${c.verdict?.now}`));
/** What the engine someone works in and the ones beside it are asked while something's done. */
async function asked(act) {
  await page.evaluate(() => { window.asked = []; });
  await act();
  await settle(300);
  const all = await page.evaluate(() => window.asked);
  return { here: all.filter((x) => x.here), aside: all.filter((x) => !x.here), faces: all.filter((x) => x.here && x.face).length };
}
const names = (l) => [...new Set(l.map((x) => x.name))].join();

await t.fresh();
await page.evaluate(() => {
  const e = window.schmishape.engine, p = Object.getPrototypeOf(e), was = p.call;
  window.asked = [];
  p.call = function (name, a, ...more) { window.asked.push({ here: this === window.schmishape.engine, name, face: name === 'sketch_arrangement' && !!a?.imprint }); return was.call(this, name, a, ...more); };
});
// With two variables, which the kernel names in any order.
await tool('shared_variables', { set: { high: 10, deep: 5 } });
await mutate('feature_add', { feature: { ...box(60, 40, 10), dz: 'high' }, name: 'Block' });
const top = async () => { const f = JSON.parse((await tool('faces_list', {})).text); return f.find((x) => x.normal[2] > 0.99 && near(x.center[2], 10)).name; };
const on = await top();
await mutate('feature_add', { feature: drawn(rect(1, 50, 10, 20, 20), { origin: [0, 0, 10], on_face: on }), name: 'Over the edge' });
const sketch = last(await state()).id;
await mutate('feature_add', { feature: box(10, 10, 10, [0, 0, 10], 'add'), name: 'Post' });

console.log('checks');
for (const [kind, limit] of [['volume', { least: 10 }], ['size', { most_size: [500, 500, 500] }], ['mass', { least: 0 }]]) {
  const r = await asked(async () => { const s = await tool('check_set', { kind, ...limit }); if (!s.ok) check(`${kind} can be added`, false, s.text); await checked(); });
  check(`${kind}: the engine someone works in isn’t read for it`, !r.here.some((x) => ['faces_list', 'edges_list', 'bodies_list', 'document_open'].includes(x.name)), names(r.here));
  check(`${kind}: nor are the areas of a sketch worked out again`, r.faces === 0, String(r.faces));
  if (kind !== 'volume') check(`${kind}: a part that’s been read isn’t read again`, r.aside.length === 0, names(r.aside));
}
check('and all of them were looked at', (await states()).length === 3 && (await states()).every((s) => !s.includes('stale')), (await states()).join());

console.log('\nchanges');
let r = await asked(() => mutate('feature_rename', { id: sketch, name: 'Renamed' }));
check('a name changes no areas', r.faces === 0, String(r.faces));
await checked();
r = await asked(async () => { await mutate('feature_edit', { id: last(await state()).id, feature: box(20, 10, 10, [0, 0, 10], 'add') }); });
check('a change after the sketch asks for its face as it is now, and not as it was', r.faces === 1, String(r.faces));
await checked();
check('the volume is looked at again, in the background', (await states()).some((s) => s.startsWith('volume') && /26,?000/.test(s)) && !r.here.some((x) => x.name === 'bodies_list'), (await states()).join());
r = await asked(() => tool('shared_variables', { set: { high: 12 } }));
check('and so does a variable the part is made with', r.faces >= 1, String(r.faces));
await tool('shared_variables', { set: { high: 10 } });
await checked();

console.log('\nwhile a check is worked out');
const during = await page.evaluate(async () => {
  // A background kernel that takes its time over the volumes.
  const p = Object.getPrototypeOf(window.schmishape.engine), was = p.call;
  let reading = false;
  p.call = async function (n, ...a) { if (this !== window.schmishape.engine && n === 'bodies_list') { reading = true; await new Promise((r) => setTimeout(r, 4000)); reading = false; } return was.call(this, n, ...a); };
  const f = window.schmishape.doc.features.find((x) => x.name === 'Post');
  await window.schmishape.mutate('feature_edit', { id: f.id, feature: JSON.parse(JSON.stringify({ ...f, id: undefined, name: undefined, dx: 30 })) });
  for (let i = 0; i < 200 && !reading; i++) await new Promise((r) => setTimeout(r, 20));
  const seen = reading, t0 = performance.now();
  await window.schmishape.mutate('feature_rename', { id: f.id, name: 'Meanwhile' });
  const took = performance.now() - t0, still = reading;
  p.call = was;
  return { seen, took, still };
});
check('a change goes through while the volume is still being worked out', during.seen && during.still && during.took < 2000, JSON.stringify(during));
await checked();
check('and the check ends up with what’s there now', (await states()).some((s) => s.startsWith('volume') && /27,?000/.test(s)), (await states()).join());

await t.done();
