// What a feature picks of a sketch stays on the same area when a change gives the areas other names, and where it can't be
// told which one that is, it says so and takes none.
// Usage: node scripts/smoke-kept-areas.mjs <url> <screenshot folder>
import { open } from './harness.mjs';

const t = await open('kept-areas');
const { page, check, near, settle, mutate } = t;
const add = (feature, name) => mutate('feature_add', { feature, name });
const sketch = (entities) => ({ format: 'coreshape-sketch', version: 1, entities, constraints: [] });
const line = (id, a, b) => ({ id, type: 'line', start: a, end: b });
const spline = (id, points) => ({ id, type: 'spline', points });
const flat = (entities) => ({ type: 'constrained_sketch', plane: { origin: [0, 0, 0] }, sketch: sketch(entities) });
const last = async () => (await t.state()).features.at(-1).id;
const cells = (id) => page.evaluate((id) => (window.schmishape.sketchRegions().get(id) ?? []).map((r) => ({ id: r.id, area: r.area, imprint: !!r.imprint, mid: [0, 1].map((k) => r.points.reduce((n, p) => n + p[k], 0) / r.points.length) })), id);
const named = (s, name) => s.features.find((f) => f.name === name);
const toasts = () => page.$$eval('[data-testid=toast], .toast', (l) => l.map((e) => e.textContent).join(' | '));
const GONE = /Edit this feature to pick its regions again/;
const notched = [line(1, [0, 0], [60, 0]), line(2, [60, 0], [60, 5]), line(5, [60, 5], [55, 5]), line(6, [55, 5], [55, 10]), line(7, [55, 10], [60, 10]), line(8, [60, 10], [60, 40]), line(3, [60, 40], [0, 40]), line(4, [0, 40], [0, 0])];
const outline = [line(1, [0, 0], [60, 0]), line(2, [60, 0], [60, 40]), line(3, [60, 40], [0, 40]), line(4, [0, 40], [0, 0])];

/** A plate with a cross on it, and its bottom right quarter raised by 5. */
async function crossed() {
  await t.fresh();
  await add(flat(outline), 'Plate');
  const plate = await last();
  await add({ type: 'extrude', sketch: plate, length: 10, mode: 'add' }, 'Block');
  const face = await page.evaluate(async () => JSON.parse((await window.schmishape.engine.call('faces_list')).text).find((f) => f.normal?.[2] > 0.99).key);
  await add({ type: 'constrained_sketch', plane: { origin: [0, 0, 10], on_face: face }, sketch: sketch([line(1, [0, 20], [60, 20]), line(2, [20, 0], [20, 40])]) }, 'Cross');
  const cross = await last();
  const quarter = (await cells(cross)).find((r) => r.imprint && near(r.area, 800) && r.mid[1] < 20);
  await add({ type: 'extrude', sketch: cross, regions: [{ sketch: cross, region: quarter.id.slice(0, -1), imprint: true }], length: 5, mode: 'add' }, 'Raised');
  const s = await t.state();
  check('a quarter of the plate is raised', !s.failed && near(s.volume, 24000 + 800 * 5), `${s.failed} ${s.volume}`);
  return { plate, cross };
}
const edit = async (id, feature) => { await page.evaluate((a) => window.schmishape.variables.commit('feature_edit', a).catch((e) => e.message), { id, feature }); await settle(500); return t.state(); };

console.log('the face’s edges change');
let { plate, cross } = await crossed();
const was = JSON.stringify(named(await t.state(), 'Raised').regions);
let s = await edit(plate, flat(notched));
check('a notch in the plate’s side leaves the quarter raised, with the notch in it', !s.failed && near(s.volume, 2375 * 10 + 775 * 5), `${s.failed} ${s.volume}`);
check('under the area’s new name', JSON.stringify(named(s, 'Raised').regions) !== was, was);
await page.evaluate(() => window.schmishape.variables.undo());
await settle(500);
s = await t.state();
check('one undo takes back both', !s.failed && near(s.volume, 28000) && JSON.stringify(named(s, 'Raised').regions) === was, `${s.failed} ${s.volume}`);
s = await edit(plate, flat([line(11, [0, 0], [60, 0]), line(12, [60, 0], [60, 40]), line(13, [60, 40], [0, 40]), line(14, [0, 40], [0, 0])]));
check('a plate drawn anew in the same place does too', !s.failed && near(s.volume, 28000), `${s.failed} ${s.volume}`);

console.log('\nwith picks beside them that are queries');
// The rims of whatever is on top, and the same faces taken with the area: both stay the questions they are.
({ plate, cross } = await crossed());
const top = { most: [0, 0, 1], of: { surface: 'plane' } };
const raised = named(await t.state(), 'Raised');
await add({ type: 'fillet', edges: { query: { on: top } }, radius: 1 }, 'Rims');
s = await t.state();
check('a fillet asks for the edges on top', !s.failed && s.volume < 28000 && s.volume > 27900, `${s.failed} ${s.volume}`);
s = await edit(plate, flat(notched));
check('after the notch the quarter is found and the fillet goes round it', !s.failed && s.volume < 2375 * 10 + 775 * 5 && s.volume > 2375 * 10 + 775 * 5 - 100, `${s.failed} ${s.volume}`);
check('the area has its new name and the query is as it was', JSON.stringify(named(s, 'Raised').regions) !== JSON.stringify(raised.regions) && JSON.stringify(named(s, 'Rims').edges) === JSON.stringify({ query: { on: top } }), JSON.stringify([named(s, 'Raised'), named(s, 'Rims')]));
// One feature with both.
({ plate, cross } = await crossed());
const area = named(await t.state(), 'Raised').regions;
s = await edit(named(await t.state(), 'Raised').id, { type: 'extrude', sketch: cross, regions: area, faces: { faces: { most: [0, 0, -1], of: { surface: 'plane' } } }, length: 5, mode: 'new_body' });
s = await edit(plate, flat(notched));
check('a feature with an area and a query keeps the one and finds the other', !s.failed && JSON.stringify(named(s, 'Raised').faces) === JSON.stringify({ faces: { most: [0, 0, -1], of: { surface: 'plane' } } }) && JSON.stringify(named(s, 'Raised').regions) !== JSON.stringify(area), `${s.failed} ${s.volume} ${JSON.stringify(named(s, 'Raised'))}`);

console.log('\nthe sketch’s own lines change');
({ plate, cross } = await crossed());
const onFace = () => page.evaluate((id) => JSON.parse(window.schmishape.documentText()).features.find((f) => f.id === id).plane, cross);
const plane = await onFace();
const drawn = (entities) => ({ type: 'constrained_sketch', plane, sketch: sketch(entities) });
s = await edit(cross, drawn([line(1, [0, 20], [60, 20]), line(2, [20, 0], [20, 40]), line(3, [40, 0], [40, 20])]));
check('with a line through it, both of its pieces are raised', !s.failed && near(s.volume, 28000) && named(s, 'Raised').regions.length === 2, `${s.failed} ${s.volume} ${JSON.stringify(named(s, 'Raised').regions)}`);
s = await edit(cross, drawn([line(1, [0, 20], [60, 20]), line(2, [20, 0], [20, 40])]));
check('and without it again the one', !s.failed && near(s.volume, 28000) && named(s, 'Raised').regions.length === 1, `${s.failed} ${s.volume}`);
s = await edit(cross, drawn([line(1, [0, 20], [60, 20])]));
check('run together with the quarter beside it, it isn’t taken, and it says so', GONE.test(s.failed ?? ''), `${s.failed} ${s.volume}`);
s = await edit(cross, drawn([line(1, [0, 20], [60, 20]), line(5, [20, 0], [20, 40])]));
check('and once the line is there again, so is the quarter', !s.failed && near(s.volume, 28000), `${s.failed} ${s.volume}`);

console.log('\nareas with the same curves round them');
await t.fresh();
const wave = (first) => flat([line(1, [0, 0], [60, 0]), spline(2, [[2, 5], [8, first], [16, 5], [24, -5], [32, 5], [40, -5], [48, 5]])]);
await add(wave(-5), 'Wave');
const waves = await last();
const lobes = async () => (await cells(waves)).sort((a, b) => a.mid[0] - b.mid[0]);
const before = await lobes(), pick = before.find((r) => Math.abs(r.mid[0] - 24) < 3);
check('five of them along a line', before.length === 5 && !!pick, JSON.stringify(before));
await add({ type: 'extrude', sketch: waves, regions: [pick.id], length: 5, mode: 'add' }, 'Lobe');
s = await edit(waves, wave(1));
const after = await lobes(), right = after.find((r) => Math.abs(r.mid[0] - 24) < 3);
check('two fewer name the others anew', after.length === 3 && right.id !== pick.id && after.some((r) => r.id === pick.id), JSON.stringify([pick, after]));
check('and the extrude stays where it was', !s.failed && JSON.stringify(named(s, 'Lobe').regions) === JSON.stringify([right.id]) && near(s.volume, right.area * 5, 2e-3), `${s.failed} ${s.volume} ${right.area * 5}`);
const words = await toasts();
check('with nothing said', !/told from the ones beside/.test(words), words);
// Far to the side, with another number of them: nothing says which one it was.
const far = flat([line(1, [100, 0], [160, 0]), spline(2, [[102, 5], [108, -5], [116, 5], [124, -5], [132, 5], [140, -5], [148, 5]])]);
s = await edit(waves, far);
const told = await toasts();
check('moved away with others come in, it says that it can’t be told', /Lobe.*can’t be told from the ones beside/.test(told), `${told} ${s.failed}`);

await t.done();
