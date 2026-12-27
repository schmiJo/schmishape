// The areas a sketch's lines make with the edges of the face it's on, as Onshape's imprinting: clicked with the mouse,
// extruded, kept when the part changes, and left out of what "all of a sketch" means.
// Usage: node scripts/smoke-imprint.mjs <url> <screenshot folder>
import { open } from './harness.mjs';

const t = await open('imprint');
const { page, check, near, settle, mutate, shot, clickWorld, toScreen } = t;
const add = (feature, name) => mutate('feature_add', { feature, name });
const sketch = (entities) => ({ format: 'coreshape-sketch', version: 1, entities, constraints: [] });
const line = (id, a, b) => ({ id, type: 'line', start: a, end: b });
const ids = async () => (await t.state()).features.map((f) => f.id);
const cells = (id) => page.evaluate((id) => (window.schmishape.sketchRegions().get(id) ?? []).map((r) => ({ id: r.id, area: r.area, imprint: !!r.imprint, around: !!r.aroundAll })), id);
const kindAt = async (x, y, z) => { const [a, b] = await toScreen(x, y, z); return page.evaluate((a, b) => { const v = document.querySelector('[data-testid=viewport]').getBoundingClientRect(); return window.schmishape.view.renderer.pick(a - v.left, b - v.top)?.kind ?? null; }, a, b); };
const selected = () => page.evaluate(() => window.schmishape.selectedRegions()?.ids ?? []);
const rows = () => page.$$eval('[data-testid=pick-well] .pick-row .pick-name', (l) => l.map((e) => e.textContent));
const top = () => page.evaluate(async () => (await window.schmishape.engine.call('faces_list').then((r) => JSON.parse(r.text))).find((f) => f.normal?.[2] > 0.99 && f.surface === 'plane').key);

console.log('\na cross from edge to edge');
await t.fresh();
await add({ type: 'constrained_sketch', plane: { origin: [0, 0, 0] }, sketch: sketch([line(1, [0, 0], [60, 0]), line(2, [60, 0], [60, 40]), line(3, [60, 40], [0, 40]), line(4, [0, 40], [0, 0])]) }, 'Plate');
const [plate] = await ids();
await add({ type: 'extrude', sketch: plate, length: 10, mode: 'add' }, 'Block');
await add({ type: 'constrained_sketch', plane: { origin: [0, 0, 10], on_face: await top() }, sketch: sketch([line(1, [0, 0], [60, 40]), line(2, [20, 0], [20, 40])]) }, 'Cross');
const cross = (await ids()).at(-1);
await t.fit();
let list = await cells(cross);
check('a line corner to corner and one across make four areas with the edges', list.length === 4 && list.every((r) => r.imprint), JSON.stringify(list));
check('which fill the face', near(list.reduce((s, r) => s + r.area, 0), 2400), JSON.stringify(list.map((r) => r.area)));
await clickWorld(30, 30, 10);
check('a click selects one by itself', (await selected()).length === 1, JSON.stringify(await selected()));
await shot('cross');
await page.keyboard.down('Shift'); await page.keyboard.press('e'); await page.keyboard.up('Shift');
await settle(600);
check('and an extrude starts with it', JSON.stringify(await rows()) === '["Region of Cross"]', JSON.stringify(await rows()));
await t.type('length', '5');
await t.accept();
let s = await t.state();
// Above the diagonal, right of the line at 20: a triangle from (20, 13.3) to (60, 40).
const cell = ((40 - 40 / 3) * 40) / 2;
check('which stands on just that area', !s.failed && near(s.volume, 24000 + cell * 5), `${s.failed} ${s.volume} ${24000 + cell * 5}`);
await shot('cross-extruded');

console.log('\nit follows the part');
await mutate('feature_edit', { id: plate, feature: { ...s.features[0], id: undefined, name: undefined, sketch: sketch([line(1, [0, 0], [60, 0]), line(2, [60, 0], [60, 50]), line(3, [60, 50], [0, 50]), line(4, [0, 50], [0, 0])]) } });
await settle(400);
s = await t.state();
check('a larger plate leaves the extrude standing, or says in words that its area is gone', !s.failed || /Edit this feature to pick its regions again/.test(s.failed), s.failed ?? `${s.volume}`);

console.log('\na curve another feature leaves on the face');
await t.fresh();
await add({ type: 'constrained_sketch', plane: { origin: [0, 0, 0] }, sketch: sketch([line(1, [0, 0], [60, 0]), line(2, [60, 0], [60, 40]), line(3, [60, 40], [0, 40]), line(4, [0, 40], [0, 0])]) }, 'Plate');
const [p2] = await ids();
await add({ type: 'extrude', sketch: p2, length: 10, mode: 'add' }, 'Block');
await add({ type: 'constrained_sketch', plane: { origin: [0, 0, 10], on_face: await top() }, sketch: sketch([{ id: 1, type: 'circle', center: [40, 20], radius: 8 }]) }, 'Boss sketch');
const boss = (await ids()).at(-1);
list = await cells(boss);
check('the face around a circle is an area too', list.some((r) => r.imprint && r.around && near(r.area, 2400 - Math.PI * 64, 2e-3)), JSON.stringify(list));
check('but a plain click there still takes the face', (await t.fit(), await kindAt(10, 10, 10)) === 'face', await kindAt(10, 10, 10));
check('and one in the circle the circle', (await kindAt(40, 20, 10)) === 'region');
await add({ type: 'extrude', sketch: boss, length: 12, mode: 'add' }, 'Boss');
s = await t.state();
check('all of the sketch is still only what was drawn', near(s.volume, 24000 + Math.PI * 64 * 12, 1e-3), `${s.volume}`);
const base = await page.evaluate(async () => (await window.schmishape.engine.call('faces_list').then((r) => JSON.parse(r.text))).filter((f) => f.normal?.[2] > 0.99 && f.surface === 'plane').sort((a, b) => b.area - a.area)[0].key);
await add({ type: 'constrained_sketch', plane: { origin: [0, 0, 10], on_face: base }, sketch: sketch([line(1, [40, 0], [40, 12]), line(2, [60, 20], [48, 20])]) }, 'To the boss');
const wedge = (await ids()).at(-1);
list = await cells(wedge);
const corner = 20 * 20 - (Math.PI * 64) / 4;
check('two lines to the boss close a corner with its round edge', list.some((r) => near(r.area, corner, 2e-3)), JSON.stringify(list));
await t.fit();
await clickWorld(56, 4, 10);
await shot('corner');
check('which a click selects', (await selected()).length === 1, JSON.stringify(await selected()));
await page.keyboard.down('Shift'); await page.keyboard.press('e'); await page.keyboard.up('Shift');
await settle(600);
await t.type('length', '3');
await t.accept();
s = await t.state();
check('and it extrudes', !s.failed && near(s.volume, 24000 + Math.PI * 64 * 12 + corner * 3, 1e-3), `${s.failed} ${s.volume}`);
const last = (await ids()).at(-1);
await t.edit(last);
check('opened again, its area is still picked', JSON.stringify(await rows()) === '["Region of To the boss"]', JSON.stringify(await rows()));
await page.keyboard.press('Escape');
await settle(300);

console.log('\na shape drawn over the edge');
await t.fresh();
await add({ type: 'constrained_sketch', plane: { origin: [0, 0, 0] }, sketch: sketch([line(1, [0, 0], [60, 0]), line(2, [60, 0], [60, 40]), line(3, [60, 40], [0, 40]), line(4, [0, 40], [0, 0])]) }, 'Plate');
await add({ type: 'extrude', sketch: (await ids())[0], length: 10, mode: 'add' }, 'Block');
await add({ type: 'constrained_sketch', plane: { origin: [0, 0, 10], on_face: await top() }, sketch: sketch([line(1, [50, 10], [70, 10]), line(2, [70, 10], [70, 30]), line(3, [70, 30], [50, 30]), line(4, [50, 30], [50, 10])]) }, 'Over');
const over = (await ids()).at(-1);
await t.fit();
await clickWorld(55, 20, 10);
const half = (await cells(over)).filter((r) => r.imprint && near(r.area, 200)).map((r) => r.id);
check('a click takes the piece on the face', half.length === 2 && half.includes((await selected())[0]), JSON.stringify([half, await selected()]));
await page.keyboard.press('Escape');
await settle(200);
await page.$eval(`[data-feature="${over}"]`, (e) => e.click());
await settle(200);
await page.keyboard.down('Shift'); await page.keyboard.press('e'); await page.keyboard.up('Shift');
await settle(600);
check('the sketch itself takes all of it, in one', JSON.stringify(await rows()) === '["All of Over"]', JSON.stringify(await rows()));
await t.type('length', '5');
await t.accept();
s = await t.state();
check('and makes one block of it', !s.failed && near(s.volume, 24000 + 400 * 5) && s.parts.length === 1, `${s.failed} ${s.volume} ${s.parts.length}`);

await t.done();
