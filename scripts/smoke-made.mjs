// What's clicked in the view lights the feature it's from in the list: a face, an edge, a sketch's line, an area and a point.
// Usage: node scripts/smoke-made.mjs <url> <screenshot folder>
import { last, open, rect, sketch } from './harness.mjs';

const t = await open('made');
const { page, check, settle, mutate, state, shot, clickWorld } = t;
const lit = () => page.$$eval('.feature-list .feature-row.selected .feature-name', (l) => l.map((e) => e.textContent.trim()).join(', '));
const click = async (...at) => { await clickWorld(...at); await settle(300); return lit(); };
const clear = async () => { await page.keyboard.press('Escape'); await settle(150); };
const is = (what, got, want) => check(what, got === want, `${got || 'nothing'} for ${want || 'nothing'}`);

await t.fresh();
// A block with a boss on it whose foot is rounded, and a sketch beside them that nothing uses.
await mutate('feature_add', { name: 'Base sketch', feature: sketch(rect(1, 0, 0, 60, 40)) });
await mutate('feature_add', { name: 'Base', feature: { type: 'extrude', sketch: 1, length: 10, mode: 'new_body' } });
await mutate('feature_add', { name: 'Boss sketch', feature: sketch(rect(1, 20, 10, 20, 20), { origin: [0, 0, 10] }) });
await mutate('feature_add', { name: 'Boss', feature: { type: 'extrude', sketch: 3, length: 15, mode: 'add' } });
const rim = await page.evaluate(async () => JSON.parse((await window.schmishape.engine.call('edges_list')).text).find((e) => Math.hypot(e.midpoint[0] - 30, e.midpoint[1] - 10, e.midpoint[2] - 25) < 1e-6).select);
await mutate('feature_add', { name: 'Rounded', feature: { type: 'fillet', edges: rim, radius: 3, propagate: true } });
await mutate('feature_add', { name: 'Free sketch', feature: sketch(rect(1, 70, 0, 30, 30)) });
check('the part is there', !(await state()).failed, JSON.stringify((await state()).failed));
await t.fit();
await settle(400);

is('a face of the first extrude', await click(8, 5, 10), 'Base');
is('a face of the second', await click(30, 25, 25), 'Boss');
is('the fillet’s own face', await click(30, 10.88, 24.12), 'Rounded');
is('an edge between two features is the later one’s', await click(30, 13, 25), 'Rounded');
is('an edge of the block', await click(30, 0, 10), 'Base');
is('a line of a sketch', await click(85, 0, 0), 'Free sketch');
await shot('line');
check('the pointer over it says what it is', await page.evaluate(() => /30 mm/.test(document.body.innerText)));
is('an area of it', await click(85, 15, 0), 'Free sketch');
is('a corner of it', await click(100, 0, 0), 'Free sketch');
await clear();
is('Esc puts it out', await lit(), '');
await click(8, 5, 10);
await page.keyboard.down('Shift');
is('with Shift, both', await click(30, 25, 25), 'Base, Boss');
await page.keyboard.up('Shift');
await clear();

console.log('\nit only lights, and doesn’t take the feature');
await click(85, 0, 0);
await page.keyboard.press('Delete');
await settle(400);
is('Delete on a line leaves the sketch', (await state()).features.map((f) => f.name).at(-1), 'Free sketch');
await t.command('extrude');
await settle(600);
check('Extrude takes the sketch whose line is selected', await page.evaluate(() => /Extrude/.test(document.querySelector('[data-testid=dialog]')?.innerText ?? '')));
await t.accept();
const made = last(await state());
check('and makes it', made.type === 'extrude' && made.sketch === 6, JSON.stringify(made));

console.log('\nin a long list');
for (let i = 0; i < 30; i++) await mutate('feature_add', { name: `More ${i}`, feature: sketch(rect(1, 200 + i * 5, 0, 3, 3)) });
await settle(300);
await page.evaluate(() => { [...document.querySelectorAll('.feature-list .feature-row')].at(-1).scrollIntoView(); });
await t.fit();
await click(8, 5, 10);
check('its row is brought into sight', await page.evaluate(() => {
  const row = document.querySelector('.feature-list .feature-row.selected')?.getBoundingClientRect();
  const el = row && document.elementFromPoint(row.left + 60, row.top + row.height / 2);
  return !!el?.closest('.feature-row.selected');
}), await lit());
await t.done();
