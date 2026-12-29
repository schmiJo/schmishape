// Outlines that only touch, such as a rectangle whose sides are tangent to a circle: they extrude as one part, whatever
// their size and turn, though rounding can find the touching point twice. And what's in the way of a feature is said in
// plain words, in its dialog too. Usage: node scripts/smoke-touching.mjs <url> <screenshot folder>
import { box, circle, open, sketch } from './harness.mjs';

const t = await open('touching');
const { page, check, settle, shot, near } = t;
const line = (id, a, b) => ({ id, type: 'line', start: a, end: b });
const front = { origin: [0, 0, 0], z: [0, -1, 0], x: [1, 0, 0] };
const steps = async () => (await t.state()).steps;

console.log('a sketch as it was drawn');
const r = 16.522789159038723;
await t.mutate('feature_add', { name: 'Sketch 1', feature: sketch([
  circle(1, 0, 0, r),
  line(2, [-0.09608571577412324, -16.522509770893517], [26.903346306880984, -16.522509770893517]),
  line(3, [26.903346306880984, -16.522509770893517], [26.903346306880984, 16.52278915903872]),
  line(4, [26.903346306880984, 16.52278915903872], [0, 16.52278915903872]),
], front) });
await settle(300);
check('it can be used', (await steps())[0].state !== 'failed', (await steps())[0].error);
await page.click('[data-feature="1"]');
await page.click('.toolbar [data-command="extrude"]');
await page.waitForSelector('[data-testid=dialog]');
await settle(800);
await shot('extrude');
check('the dialog has nothing to complain of', !(await page.$('[data-testid=dialog-error], [data-testid=dialog-blocked]')));
await page.click('[data-testid=dialog-ok]').catch(() => {});
await settle(500);
let s = await t.state();
// All but half the circle, which is the rectangle's to within the 0.0003 mm its low side is off by.
check('and it’s one part, as large as both together', s.parts.length === 1 && near(s.volume, 20 * (Math.PI * r * r / 2 + 26.903346306880984 * 2 * r), 1e-4), `${s.parts.length}: ${s.volume}`);

console.log('others like it');
const build = (features) => page.evaluate(async (features) => {
  const e = (window.apart ??= new window.schmishape.engine.constructor());
  const a = await e.call('document_open', { text: JSON.stringify({ format: 'coreshape-document', version: 1, units: 'mm', next_id: 9, parameters: [], features }), mass: true });
  const d = JSON.parse(a.text.slice(a.text.indexOf('{')));
  return d.failed ?? d.solid?.volume ?? null;
}, features);
let wrong = [];
for (let i = 0; i < 200; i++) {
  const r = 3 + i * 0.217, cx = (i % 7) * 1.37, cy = (i % 5) * 2.11, w = r * 1.6, a = i % 3 ? 0 : i * 0.7;
  const p = (x, y) => [cx + x * Math.cos(a) - y * Math.sin(a), cy + x * Math.sin(a) + y * Math.cos(a)];
  const f = { id: 1, name: 'S', ...sketch([circle(1, cx, cy, r), line(2, p(0, -r), p(w, -r)), line(3, p(w, -r), p(w, r)), line(4, p(w, r), p(0, r))]) };
  const got = await build([f, { id: 2, name: 'E', type: 'extrude', sketch: 1, start: 0, length: 20, mode: 'new_body' }]);
  if (typeof got !== 'number' || !near(got, 20 * (Math.PI * r * r / 2 + w * 2 * r), 1e-6)) wrong.push(`${i}: ${got}`);
}
check('200 of other sizes, places and turns all extrude', !wrong.length, `${wrong.length} don’t, ${wrong[0] ?? ''}`);

console.log('drawn by hand');
// A line from the bottom of a circle, or a little beside it, across, up and back to the top.
for (const [what, off] of [['from the bottom', 0], ["3 px beside it", 3], ['12 px beside it', 12, 0], ['12 px to its other side', -12, 0]]) {
  await page.evaluate(() => (window.schmishape.session() ? window.schmishape.finishSketch() : null));
  await t.fresh();
  await t.mutate('feature_add', { name: 'Sketch 1', feature: sketch([circle(1, 0, 0, 16.5), circle(2, 60, 30, 1), circle(3, -30, -30, 1)]) });
  await settle(300);
  await t.edit(1);
  await page.waitForFunction(() => window.schmishape.session?.());
  await settle(500);
  await page.keyboard.press('l');
  const k = await page.evaluate(() => window.schmishape.view.renderer.camera.worldPerPixel);
  const x = off * k, y = -Math.sqrt(16.5 ** 2 - x * x);
  for (const p of [[x, y], [27, y], [27, 16.5], [0, 16.5]]) {
    const q = await t.toScreen(...p);
    await page.mouse.move(q[0] - 2, q[1] + 1); await page.mouse.move(...q);
    await settle(60);
    await page.mouse.down(); await page.mouse.up();
    await settle(400);
  }
  await page.keyboard.press('Escape'); await page.keyboard.press('Escape');
  await settle(300);
  const got = await page.evaluate(() => JSON.parse(JSON.stringify(window.schmishape.session().data)));
  const lines = got.entities.filter((e) => e.type === 'line'), ring = got.entities.find((e) => e.id === 1);
  const far = (e) => { const [a, b] = [e.start, e.end], n = Math.hypot(b[0] - a[0], b[1] - a[1]); return Math.abs((b[0] - a[0]) * (ring.center[1] - a[1]) - (b[1] - a[1]) * (ring.center[0] - a[0])) / n; };
  check(`${what}, both lines touch the circle exactly`, lines.length === 3 && near(far(lines[0]), ring.radius, 1e-7) && near(far(lines[2]), ring.radius, 1e-7), JSON.stringify(lines.map((e) => far(e) - ring.radius)));
  await shot(`drawn${off}`);
  await page.evaluate(() => window.schmishape.finishSketch());
  // Without the two that only made the view larger.
  const only = { ...got, entities: got.entities.filter((e) => e.type === 'line' || e.id === 1), constraints: [] };
  const v = await build([{ id: 1, name: 'S', type: 'constrained_sketch', plane: front, sketch: only }, { id: 2, name: 'E', type: 'extrude', sketch: 1, start: 0, length: 20, mode: 'new_body' }, { id: 3, name: 'F', type: 'fillet', radius: 3, edges: { on_face: 'f2:end' } }]);
  check('and the whole outline can be rounded', typeof v === 'number', String(v));
}

console.log('what’s in the way');
await t.fresh();
await t.mutate('feature_add', { name: 'Block', feature: box(20, 20, 20) });
await t.mutate('feature_add', { name: 'Hollow', feature: { type: 'shell', thickness: 4 } });
await t.mutate('feature_edit', { id: 1, feature: box(6, 6, 20) });
await settle(300);
const hollow = (await steps()).find((x) => x.name === 'Hollow');
check('a step that fails', hollow?.state === 'failed', JSON.stringify(await steps()));
await t.mutate('feature_add', { name: 'Disc', feature: sketch([circle(1, 50, 50, 5)]) });
await settle(300);
await page.click('[data-feature="3"]');
await page.click('.toolbar [data-command="extrude"]');
await page.waitForSelector('[data-testid=dialog]');
await settle(800);
await shot('blocked');
const said = await page.$eval('[data-testid=dialog-blocked]', (e) => e.textContent).catch(() => null);
check('is named by the dialog of the next one', !!said && said.startsWith('Hollow can’t be built, so this can’t either.'), String(said));

console.log('a hollow that can’t be made');
// Each used to be answered in the kernel's own words, or in the first two cases to come out wrong without any.
const cuboid = (o, d, mode) => ({ type: 'solid', shape: 'box', dx: d[0], dy: d[1], dz: d[2], at: { origin: o }, mode });
const slab = cuboid([0, 0, 0], [60, 40, 8], 'new_body');
for (const [what, features, shell, words] of [
  ['a low step beside the opening', [slab, cuboid([30, -0.6, 4.8], [20, 12.6, 23.2], 'add')], { thickness: 1.8, open: ['f1:side.0'] }, /^walls of 1\.8 mm don’t fit beside the opening: next to it, near \(.*is a step lower than that/],
  ['two bosses that run into a plate', [slab, cuboid([48, 3, 5], [17, 7, 25], 'add'), cuboid([28, 11, 3.5], [16, 16, 28], 'add')], { thickness: 1.7 }, /near \(/],
  ['a pocket that runs into a boss', [slab, cuboid([20.4, 2.9, 2.2], [6, 17.4, 20], 'remove'), cuboid([12.5, 14.3, 2.6], [14.4, 6.6, 10.8], 'add')], { thickness: 0.9, open: ['f1:end'] }, /part of the face at \(.*would disappear/],
  ['a boss over a pocket’s edge', [slab, cuboid([43.8, 26.4, 3.2], [8.4, 10.5, 20], 'remove'), cuboid([44.9, 21.3, 3.3], [8.7, 13.5, 14.9], 'add')], { thickness: 2.2, open: ['f1:end'] }, /two shapes run into each other, near \(/],
  ['a pocket through the rim', [slab, cuboid([-1.5, 12.6, 2.7], [11.9, 10.1, 20], 'remove'), cuboid([42.3, -4.2, 6.3], [14.9, 14.5, 21], 'add')], { thickness: 1.2 }, /near \(/],
]) {
  await t.fresh();
  for (const f of features) await t.mutate('feature_add', { feature: f });
  await t.mutate('feature_add', { name: 'Hollow', feature: { type: 'shell', ...shell } });
  await settle(200);
  // What stands in the corner of the view, after the step's name.
  const why = String((await t.state()).failed ?? '').replace(/^Hollow: /, '');
  check(`${what} is refused in plain words`, words.test(why) && !/invalid|gives? way|walls cross|went missing|left a wall|;/.test(why), why);
}
await t.done();
