// Undo, redo, cancelling a dialog and going back to a tab change only what differs, rather than opening the document
// again, which builds every feature: with a large import that took minutes. Each is checked for the model it leaves.
// Usage: node scripts/smoke-perf.mjs <url> <screenshot folder>
import { box, open } from './harness.mjs';

const t = await open('perf');
const { page, check, settle } = t;

// Every document_open any engine is asked for, the kept ones included.
const count = () => page.evaluate(() => {
  if (window.__opens !== undefined) return;
  const proto = Object.getPrototypeOf(window.schmishape.engine);
  const call = proto.call;
  window.__opens = 0;
  proto.call = function (name, args) {
    // The kernel that only measures volumes, once a slow computer needs it, opens a copy of its own.
    if (name === 'document_open' && this.measures) window.__measured = (window.__measured ?? 0) + 1;
    if (name !== 'document_open' || this.measures) return call.call(this, name, args);
    window.__opens++;
    return call.call(this, name, args).then((r) => { window.__opened = r.text; return r; });
  };
});
await count();
const opens = () => page.evaluate(() => window.__opens);
/** How the last open built a feature: "reused" when the kernel still had it built. */
const openedAs = (name) => page.evaluate((name) => {
  const t = window.__opened ?? '';
  try {
    return JSON.parse(t.slice(t.indexOf('{'))).features.find((f) => f.name === name)?.state ?? 'not there';
  } catch {
    return 'no answer';
  }
}, name);
const read = () => page.evaluate(() => {
  const s = window.schmishape;
  return { volume: s.doc.solid?.volume ?? 0, count: s.doc.features.length, names: s.doc.features.map((f) => f.name), params: s.doc.parameters.map((p) => `${p.name}=${p.value}`), text: s.documentText() };
});
/** A change with its undo step, as the app makes one. */
const commit = async (tool, args) => {
  await page.evaluate((tool, args) => {
    const s = window.schmishape;
    const before = s.documentText();
    return s.mutate(tool, args).then(() => s.pushUndo(before));
  }, tool, args);
  await settle(300);
};
const keys = async (k, shift = false) => {
  await page.evaluate(() => document.activeElement?.blur());
  await page.keyboard.down('Control');
  if (shift) await page.keyboard.down('Shift');
  await page.keyboard.press(k);
  if (shift) await page.keyboard.up('Shift');
  await page.keyboard.up('Control');
  await settle(500);
};
const undo = () => keys('z');
const redo = () => keys('y');
// A feature put back by redo may come back under a new id, which is all that may differ.
const sameAs = (a, b) => {
  const plain = (t) => {
    const { next_id: _, ...d } = JSON.parse(t);
    return JSON.stringify({ ...d, features: d.features.map(({ id: _i, ...f }) => f) });
  };
  return plain(a) === plain(b);
};

console.log('undo and redo of adding a feature');
await commit('feature_add', { feature: box(10, 10, 10), name: 'Block' });
const one = await read();
await commit('feature_add', { feature: box(20, 10, 5, [30, 0, 0]), name: 'Slab' });
const two = await read();
check('two parts built', t.near(two.volume, 1000 + 1000), String(two.volume));
const ids = () => page.evaluate(() => window.schmishape.doc.features.map((f) => f.id).join());
const twoIds = await ids();
let n = await opens();
await undo();
let s = await read();
check('undo takes the feature out', s.count === 1 && t.near(s.volume, 1000), `${s.count} ${s.volume}`);
check('undo didn’t open the document again', (await opens()) === n, `${(await opens()) - n} opens`);
check('undo leaves the document it was', sameAs(s.text, one.text));
await redo();
s = await read();
check('redo puts it back', s.count === 2 && t.near(s.volume, 2000) && s.names.join() === 'Block,Slab', `${s.count} ${s.volume} ${s.names}`);
check('nor did redo', (await opens()) === n, `${(await opens()) - n} opens`);
check('and it comes back under the id it had', (await ids()) === twoIds, `${await ids()} vs ${twoIds}`);
await undo();
await undo();
check('two undos leave nothing', (await read()).count === 0);
await redo();
await redo();
s = await read();
check('two redos bring both back', s.count === 2 && t.near(s.volume, 2000) && s.names.join() === 'Block,Slab', `${s.count} ${s.volume} ${s.names}`);
check('all without opening the document again', (await opens()) === n, `${(await opens()) - n} opens`);

console.log('undo of an edit, a suppress, a rename, a variable and a move');
n = await opens();
const slab = (await page.evaluate(() => window.schmishape.doc.features.find((f) => f.name === 'Slab').id));
await commit('feature_edit', { id: slab, feature: box(20, 10, 10, [30, 0, 0]) });
check('the edit built', t.near((await read()).volume, 3000));
await undo();
check('undo of an edit goes back', t.near((await read()).volume, 2000));
await commit('feature_suppress', { id: slab, suppressed: true });
check('suppressed', t.near((await read()).volume, 1000));
await undo();
check('undo of a suppress builds it again', t.near((await read()).volume, 2000));
await commit('feature_rename', { id: slab, name: 'Plank' });
await undo();
check('undo of a rename names it back', (await read()).names.join() === 'Block,Slab', (await read()).names.join());
await commit('parameter_set', { name: 'w', value: 12 });
check('a variable is added', (await read()).params.join() === 'w=12');
await undo();
check('undo takes the variable out', (await read()).params.length === 0, (await read()).params.join());
await commit('feature_move', { id: slab, position: 0 });
check('moved', (await read()).names.join() === 'Slab,Block');
await undo();
check('undo moves it back', (await read()).names.join() === 'Block,Slab', (await read()).names.join());
check('none of those opened the document again', (await opens()) === n, `${(await opens()) - n} opens`);
check('and the document is as it was', sameAs((await read()).text, two.text));

console.log('a part’s color: the mesh isn’t sent again');
await page.evaluate(() => { window.__mesh = window.schmishape.mesh(); });
await commit('app_set', { app: { parts: { f1: { color: '#3366cc' } } } });
check('the same mesh is kept when only a color changed', await page.evaluate(() => window.schmishape.mesh() === window.__mesh));
await undo();
check('undo of the color too', await page.evaluate(() => window.schmishape.mesh() === window.__mesh && !window.schmishape.doc.app?.parts));

console.log('cancelling a dialog');
n = await opens();
await page.evaluate(() => window.schmishape.startFeature('box'));
await settle(900);
check('the preview adds a box', (await read()).count === 3, String((await read()).count));
await page.keyboard.press('Escape');
await settle(700);
s = await read();
check('cancel takes the preview away', s.count === 2 && t.near(s.volume, 2000), `${s.count} ${s.volume}`);
await t.edit(slab);
await page.evaluate(() => window.schmishape.dialogSetValue('dz', '15'));
await settle(800);
check('the edit previews', t.near((await read()).volume, 4000), String((await read()).volume));
await page.keyboard.press('Escape');
await settle(700);
s = await read();
check('cancel puts the edit back', t.near(s.volume, 2000), String(s.volume));
check('cancelling didn’t open the document again', (await opens()) === n, `${(await opens()) - n} opens`);
check('the document is as it was', sameAs(s.text, two.text));

console.log('going back to a tab');
const first = await page.evaluate(() => window.schmishape.tabs.activeTabId());
await page.evaluate(() => window.schmishape.tabs.createTab('part-studio'));
await settle(800);
await commit('feature_add', { feature: box(5, 5, 5), name: 'Cube' });
check('the new Part Studio has its own cube', t.near((await read()).volume, 125));
const second = await page.evaluate(() => window.schmishape.tabs.activeTabId());
n = await opens();
await page.evaluate((id) => window.schmishape.tabs.activateTab(id), first);
await settle(800);
s = await read();
check('back in the first, its model is there', s.count === 2 && t.near(s.volume, 2000), `${s.count} ${s.volume}`);
check('without opening it again', (await opens()) === n, `${(await opens()) - n} opens`);
await undo();
check('its undo still works', (await read()).count === 1);
await redo();
await page.evaluate((id) => window.schmishape.tabs.activateTab(id), second);
await settle(800);
check('and the second’s', t.near((await read()).volume, 125) && (await opens()) === n, `${(await read()).volume}, ${(await opens()) - n} opens`);
await page.evaluate(() => window.schmishape.tabs.createTab('assembly'));
await settle(800);
await page.evaluate((id) => window.schmishape.tabs.activateTab(id), first);
await settle(800);
check('visiting an assembly doesn’t empty a Part Studio’s engine', t.near((await read()).volume, 2000) && (await opens()) === n, `${(await read()).volume}, ${(await opens()) - n} opens`);

console.log('deleting a large import, and undoing that');
// The model as a STEP file, made over 20 MB with a comment, which is what makes an import large.
await page.evaluate(async () => {
  const r = await window.schmishape.engine.call('export', { format: 'step' });
  window.__big = r.text.replace('DATA;', `DATA;\n/* ${'x'.repeat(21e6)} */`);
});
await page.evaluate(() => window.schmishape.tabs.createTab('part-studio'));
await settle(800);
await page.evaluate(async () => {
  const s = window.schmishape;
  const before = s.documentText();
  await s.mutate('feature_add', { feature: { type: 'import_step', text: window.__big, mode: 'new_body' }, name: 'Big' });
  s.pushUndo(before);
});
await settle(800);
s = await read();
check('the large file imports', s.count === 1 && t.near(s.volume, 2000), `${s.count} ${s.volume}`);
const big = await page.evaluate(() => window.schmishape.doc.features[0].id);
n = await opens();
await page.$eval(`[data-feature="${big}"]`, (e) => e.click());
await settle(200);
await page.keyboard.press('Delete');
await settle(900);
check('Delete takes the import away', (await read()).count === 0, String((await read()).count));
check('without opening the document', (await opens()) === n, `${(await opens()) - n} opens`);
await undo();
s = await read();
check('undo has it back', s.count === 1 && t.near(s.volume, 2000), `${s.count} ${s.volume}`);
// Its text is kept apart, so it comes back by opening the document, where the kernel still has it built.
check('as the kernel had built it, not built again', (await opens()) === n + 1 && (await openedAs('Big')) === 'reused', `${(await opens()) - n} opens, ${await openedAs('Big')}`);
await redo();
check('redo takes it away again', (await read()).count === 0 && (await opens()) === n + 1, `${(await opens()) - n} opens`);
await undo();
s = await read();
check('and undo has it back again, as built', s.count === 1 && t.near(s.volume, 2000) && (await opens()) === n + 2 && (await openedAs('Big')) === 'reused', `${s.count} ${s.volume}, ${(await opens()) - n} opens, ${await openedAs('Big')}`);
await page.evaluate(() => { delete window.__big; });

console.log('a kernel that crashes again on each restore');
// As a large import running out of memory each time it's opened would: what's tried gets less each time, and it stops.
const crashing = (times) => page.evaluate((times) => {
  const s = window.schmishape;
  const proto = Object.getPrototypeOf(s.engine);
  const call = proto.call;
  window.__crashes = times;
  window.__tried = 0;
  proto.call = function (name, args) {
    if (name === 'document_open' && window.__crashes > 0) {
      window.__crashes--;
      window.__tried++;
      this.onCrash?.('test crash');
      return Promise.reject(new s.EngineCrash('test crash'));
    }
    if (name === 'document_open' || name === 'document_new') window.__tried++;
    return call.call(this, name, args);
  };
  window.__unpatch = () => { proto.call = call; };
  s.engine.onCrash?.('test crash');
}, times);
/** Waits for something to be so, as long as a loaded machine may take, and goes on either way: the check says. */
const until = (fn, arg) => page.waitForFunction(fn, { timeout: 60000, polling: 100 }, arg).catch(() => {});
const toastHas = (words) => page.evaluate((w) => [...document.querySelectorAll('.toast')].some((e) => e.textContent.includes(w)), words);
await crashing(1);
await until(() => window.schmishape.doc.features[0]?.suppressed === true);
await settle(300);
let c = await page.evaluate(() => ({ off: window.schmishape.doc.features[0]?.suppressed === true, n: window.schmishape.doc.features.length, tried: window.__tried }));
check('crashing again, it opens with the large import suppressed', c.off && c.n === 1 && c.tried === 2, JSON.stringify(c));
check('and says why', await toastHas('building it crashed the kernel again'));
await page.evaluate(() => window.__unpatch());
await undo();
s = await read();
check('undo builds it again', s.count === 1 && t.near(s.volume, 2000), `${s.count} ${s.volume}`);
await crashing(2);
await until(() => window.__tried >= 3 && window.schmishape.doc.features.length === 0);
await settle(300);
c = await page.evaluate(() => ({ n: window.schmishape.doc.features.length, tried: window.__tried }));
check('crashing even without it, it stops trying and is left empty', c.n === 0 && c.tried === 3, JSON.stringify(c));
check('and says so', await toastHas('couldn’t be opened again'));
await page.evaluate(() => window.__unpatch());
await undo();
await until(() => window.schmishape.doc.features.length === 1 && window.schmishape.doc.solid);
s = await read();
check('undo has the model back', s.count === 1 && t.near(s.volume, 2000) && !(await page.evaluate(() => window.schmishape.doc.features[0].suppressed)), `${s.count} ${s.volume}`);

console.log('a page that was left holds its model after a reload');
// Reloaded at once after the last change, before the autosave's timer: that change is kept too.
await page.reload({ waitUntil: 'networkidle0' });
await page.waitForFunction(() => window.schmishape?.engine);
// It builds the import again, which the kernel takes its time over.
await until(() => window.schmishape.doc.features.length === 1 && window.schmishape.doc.solid);
await settle(300);
s = await read();
check('reloaded, the Part Studio with the large import is as it was', s.count === 1 && t.near(s.volume, 2000), `${s.count} ${s.volume}`);
await page.evaluate((id) => window.schmishape.tabs.activateTab(id), first);
await settle(900);
s = await read();
check('and so is the first', s.count === 2 && t.near(s.volume, 2000), `${s.count} ${s.volume}`);

console.log('undo of a hole’s points');
// Loading the page again took the counting away.
await count();
{
  const at = (ids) => ({ type: 'hole', sketch: 2, points: ids, style: 'simple', diameter: 4, end: 'through_all' });
  const edges = () => page.evaluate(async () => JSON.stringify(JSON.parse((await window.schmishape.engine.call('faces_list')).text)).match(/f3:bore[.\d]*/g) ?? []);
  const known = async () => [...new Set(await edges())].sort().join();
  // A point's id reads as a number, so the page lists them in order, whichever way the kernel wrote them.
  const same = (a, b) => JSON.stringify(JSON.parse(a)) === JSON.stringify(JSON.parse(b));
  const start = async (ids) => {
    await page.evaluate(() => window.schmishape.mutate('document_new', {}));
    await commit('feature_add', { feature: box(60, 20, 10), name: 'Plate' });
    await commit('feature_add', { feature: { type: 'constrained_sketch', plane: { origin: [0, 0, 10] }, sketch: { format: 'coreshape-sketch', version: 1, entities: [1, 2, 3].map((id) => ({ id, type: 'point', at: [id * 15, 10] })), constraints: [] } }, name: 'Places' });
    await commit('feature_add', { feature: at(ids), name: 'Holes' });
  };
  // One taken out, one added at the end, whose numbers are only their order, and one added between the others.
  for (const [first, then, what] of [[['1', '2', '3'], ['1', '3'], 'one taken out'], [['1', '3'], ['1', '3', '2'], 'one added at the end'], [['1', '3'], ['1', '2', '3'], 'one added between']]) {
    await start(first);
    const before = await read(), names = await known();
    n = await opens();
    await commit('feature_edit', { id: 3, feature: at(then) });
    const after = await read(), others = await known();
    check(`${what}: the holes that stay keep their names`, first.length > then.length ? others === 'f3:bore.0,f3:bore.2' : names.split(',').every((x) => others.split(',').includes(x)), `${names} then ${others}`);
    await undo();
    check(`${what}: undo gives the same text and names`, (await read()).text === before.text && (await known()) === names, `${await known()} ${JSON.stringify(JSON.parse((await read()).text).features[2])}`);
    await redo();
    check(`${what}: and so does redo, neither opening the document`, same((await read()).text, after.text) && (await known()) === others && (await opens()) === n, `${await known()} ${(await opens()) - n} opens ${JSON.stringify([after, await read()].map((x) => JSON.parse(x.text).features[2]))}`);
  }
}

console.log('the shape before the areas');
{
  await page.evaluate(() => window.schmishape.mutate('document_new', {}));
  await commit('feature_add', { feature: box(60, 20, 10), name: 'Plate' });
  // Across the top face, so that its edges close the areas, which follow the plate's width.
  const line = { format: 'coreshape-sketch', version: 1, entities: [{ id: 1, type: 'line', start: [-5, 8], end: [90, 8] }], constraints: [] };
  await commit('feature_add', { feature: { type: 'constrained_sketch', plane: { origin: [0, 0, 10], on_face: 'f1:end' }, sketch: line }, name: 'Across' });
  const widen = (x) => page.evaluate(async (feature) => {
    const s = window.schmishape, proto = Object.getPrototypeOf(s.engine), call = proto.call, was = s.mesh(), order = [];
    const look = () => { if (s.mesh() !== was && !order.includes('shape')) order.push('shape'); };
    proto.call = async function (name, args) {
      if (name === 'sketch_arrangement') { await new Promise((r) => setTimeout(r, 150)); look(); }
      const r = await call.call(this, name, args);
      if (name === 'sketch_arrangement') order.push('areas');
      return r;
    };
    try { await s.mutate('feature_edit', { id: 1, feature }); } finally { proto.call = call; }
    look();
    return { order, areas: [...s.sketchRegions().values()].flat().filter((r) => r.imprint).map((r) => Math.round(r.area)).sort((a, b) => a - b).join() };
  }, box(x, 20, 10));
  const slow = await widen(70), then = await widen(80);
  check('once areas are slow, the shape is shown before them', slow.order.includes('areas') && then.order[0] === 'shape' && then.order.includes('areas'), `${slow.order} / ${then.order}`);
  check('and the areas are those of the new shape after it', then.areas === '640,960', then.areas);
  await settle(300);
  const s = await read();
  check('with nothing else about it different', s.count === 2 && t.near(s.volume, 16000), `${s.count} ${s.volume}`);
}

console.log(`  (the measuring kernel opened ${await page.evaluate(() => window.__measured ?? 0)})`);
await t.done();
