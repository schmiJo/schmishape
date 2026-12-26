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
  const a = await e.call('document_open', { text: JSON.stringify({ format: 'coreshape-document', version: 1, units: 'mm', next_id: 9, parameters: [], features }) });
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
await t.done();
