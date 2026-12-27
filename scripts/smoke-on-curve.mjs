// A sketch's point on a free-form curve: one drawn as a spline, and a part's edge that comes in as one, as beside a fillet
// whose radius changes. By selecting both and pressing I, by letting a line end on it, and dragged along it.
// Usage: node scripts/smoke-on-curve.mjs <url> <screenshot folder>
import { box, last, open, sketch } from './harness.mjs';

const t = await open('on-curve');
const { page, check, settle, mutate, state, wait, shot } = t;
const at = (x, y) => page.evaluate((p) => { const b = document.querySelector('[data-testid=viewport]').getBoundingClientRect(), q = window.schmishape.session().screen(p); return [q[0] + b.left, q[1] + b.top]; }, [x, y]);
const click = async (x, y, off = [0, 0]) => { const [a, b] = await at(x, y); await t.clickAt(a + off[0], b + off[1]); await settle(200); };
const drag = async (from, to) => {
  const [a, b] = await at(...from), [c, d] = await at(...to);
  await page.mouse.move(a, b); await wait(60); await page.mouse.down();
  for (let i = 1; i <= 12; i++) { await page.mouse.move(a + ((c - a) * i) / 12, b + ((d - b) * i) / 12); await wait(25); }
  await page.mouse.up(); await settle(400);
};
const data = () => page.evaluate(() => JSON.parse(JSON.stringify(window.schmishape.session().data)));
const ent = async (id) => (await data()).entities.find((e) => e.id === id);
const toasts = () => page.$$eval('[data-testid=toast], .toast', (l) => l.map((e) => e.textContent).join(' | '));
const holds = async (point) => (await data()).constraints.some((c) => c.type === 'coincident' && (c.a === point || c.b === point));

console.log('a part’s edge beside a fillet whose radius changes');
await t.fresh();
await mutate('feature_add', { feature: box(60, 40, 20), name: 'Block' });
const edge = await page.evaluate(() => window.schmishape.engine.call('edges_list').then((r) => JSON.parse(r.text).find((e) => { const m = e.midpoint; return Math.abs(m[1]) < 1e-6 && Math.abs(m[2] - 20) < 1e-6; })));
await mutate('feature_add', { feature: { type: 'fillet_radii', sets: [{ edges: edge.select, along: [{ at: 0, radius: 3 }, { at: 1, radius: 8 }] }] }, name: 'Changing' });
const top = await page.evaluate(() => window.schmishape.engine.call('faces_list').then((r) => JSON.parse(r.text).find((f) => f.normal?.[2] > 0.99).name));
await mutate('feature_add', { feature: { ...sketch([{ id: 1, type: 'line', start: [25, 30], end: [25, 16] }]), plane: { origin: [0, 0, 20], on_face: top } }, name: 'On top' });
let s = await state();
check('the part is there to draw on', !s.failed && s.features.length === 3, String(s.failed));
await t.edit(last(s).id);
await settle(700);
// The fillet touches the top as far from the edge as its radius is there, one way along the edge or the other.
const off = (p) => Math.min(Math.abs(p[1] - (3 + (5 * p[0]) / 60)), Math.abs(p[1] - (8 - (5 * p[0]) / 60)));
await click(25, 16);
const rim = await page.evaluate(() => window.schmishape.engine.call('edges_list').then((r) => JSON.parse(r.text).find((e) => { const m = e.midpoint; return Math.abs(m[2] - 20) < 1e-6 && Math.abs(m[1] - 5.5) < 0.1; })));
const [from, to] = [rim.start, rim.end], along = (x) => from[1] + ((to[1] - from[1]) * (x - from[0])) / (to[0] - from[0]);
await page.keyboard.down('Shift'); await click(45, along(45)); await page.keyboard.up('Shift');
await page.keyboard.press('i');
await settle(600);
let e = await ent(1);
check('I puts a line’s end on it', (await holds('1.end')) && off(e.end) < 1e-3, `${JSON.stringify(e.end)} ${await toasts()}`);
await shot('on-edge');
await page.keyboard.press('Escape'); await settle(200);
await drag(e.end, [40, 12]);
let d = await ent(1);
check('dragged, it goes along the edge and stays on it', off(d.end) < 1e-3 && Math.abs(d.end[0] - e.end[0]) > 5, JSON.stringify(d.end));
await page.evaluate(() => window.schmishape.finishSketch());
await settle(700);
s = await state();
check('it’s kept that way', !s.failed, String(s.failed));
await mutate('feature_edit', { id: s.features[1].id, feature: { type: 'fillet_radii', sets: [{ edges: edge.select, along: [{ at: 0, radius: 5 }, { at: 1, radius: 10 }] }] } });
await t.edit(last(s).id);
await settle(500);
e = await ent(1);
check('and follows the edge when the fillet changes', Math.min(Math.abs(e.end[1] - (5 + (5 * e.end[0]) / 60)), Math.abs(e.end[1] - (10 - (5 * e.end[0]) / 60))) < 1e-3, JSON.stringify(e.end));
await page.evaluate(() => window.schmishape.finishSketch());

console.log('\na drawn spline');
await t.fresh();
await mutate('feature_add', { feature: sketch([
  { id: 1, type: 'spline', through: [[-30, 0], [-10, 12], [10, -8], [30, 5]] }, { id: 2, type: 'line', start: [0, 30], end: [-5, 20] },
]), name: 'Curve' });
await t.edit(last(await state()).id);
await settle(700);
/** Where the curve is at an x, by where the kernel has it cross an upright line. */
const curveAt = (x) => page.evaluate(async (x) => {
  const e = JSON.parse(JSON.stringify(window.schmishape.session().data.entities.find((y) => y.id === 1)));
  const r = await window.schmishape.engine.call('sketch_arrangement', { sketch: { format: 'coreshape-sketch', version: 1, constraints: [], entities: [e, { id: 90, type: 'line', start: [x, -60], end: [x, 60] }] } });
  const cut = JSON.parse(r.text).ignored.flatMap((i) => i.pieces).filter((p) => p.entity === 90);
  return cut.flatMap((p) => [p.a[1], p.b[1]]).find((y) => Math.abs(y) < 59.9);
}, x);
await click(-5, 20);
// Between the places it goes through, so the curve is what's taken and not one of them.
await page.keyboard.down('Shift'); await click(0, await curveAt(0)); await page.keyboard.up('Shift');
await page.keyboard.press('i');
await settle(600);
e = await ent(2);
check('I puts a point on it', (await holds('2.end')) && Math.abs(e.end[1] - (await curveAt(e.end[0]))) < 1e-4, `${JSON.stringify(e.end)} ${await toasts()}`);
await shot('on-spline');
await page.keyboard.press('Escape'); await settle(150);
await page.keyboard.press('l'); await settle(200);
await click(20, 25); await click(20, await curveAt(20), [2, 3]);
await page.keyboard.press('Escape'); await page.keyboard.press('Escape'); await settle(300);
const drawn = (await data()).entities.at(-1);
check('a line that ends on it is held there', drawn.type === 'line' && (await holds(`${drawn.id}.end`)) && Math.abs(drawn.end[1] - (await curveAt(drawn.end[0]))) < 1e-4, `${JSON.stringify(drawn)} ${await toasts()}`);
await shot('drawn');
await t.done();
