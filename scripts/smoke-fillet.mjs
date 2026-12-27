// A fillet's own choices, as Onshape's: measured by its radius or by its width, and kept when it's opened again.
// With the mouse and the dialog.
// Usage: node scripts/smoke-fillet.mjs <url> <screenshot folder>
import { box, last, open } from './harness.mjs';

const t = await open('fillet');
const { page, check, near, settle, mutate, state, shot, clickWorld } = t;
const seg = (label) => page.evaluate((l) => [...document.querySelectorAll('[data-testid=dialog] [role=radio]')].find((e) => e.textContent === l).click(), label);
const fields = () => page.$$eval('[data-testid=dialog] [data-field]', (l) => l.map((e) => e.dataset.field));
/** What rounding a square edge 60 long takes off a block of 48000. */
const left = (r) => 48000 - (1 - Math.PI / 4) * r * r * 60;

console.log('by its width');
await t.fresh();
await mutate('feature_add', { feature: box(60, 40, 20), name: 'Block' });
await t.fit();
await t.command('fillet');
await settle(400);
await clickWorld(30, 0, 20);
await settle(500);
let s = await state();
check('it starts by the radius, as before', !s.failed && near(s.volume, left(3), 1e-6) && !(await fields()).includes('width'), `${s.failed} ${s.volume} ${await fields()}`);
await seg('Width');
await settle(500);
check('Width asks for the width alone', (await fields()).includes('width') && !(await fields()).includes('radius'), String(await fields()));
await t.type('width', '6');
await settle(500);
s = await state();
check('and that’s straight across from rim to rim', !s.failed && near(s.volume, left(6 / Math.SQRT2), 1e-6), `${s.failed} ${s.volume} ${left(6 / Math.SQRT2)}`);
await shot('width');
await t.accept();
s = await state();
check('it’s in the file as the kernel has it', last(s).width === 6 && !('radius' in last(s)), JSON.stringify(last(s)));
await t.edit(last(s).id);
check('opened again it has its width', (await page.$eval('[data-field=width]', (e) => e.value)) === '6' && !(await fields()).includes('radius'), String(await fields()));
await seg('Radius');
await t.type('radius', '5');
await settle(500);
await t.accept();
s = await state();
check('and it can go back to a radius', !s.failed && last(s).radius === 5 && !('width' in last(s)) && near(s.volume, left(5), 1e-6), JSON.stringify(last(s)));

console.log('\non a piece of its edge');
/** What's taken off when only `long` of the edge is rounded. */
const piece = (r, long) => 48000 - (1 - Math.PI / 4) * r * r * long;
const tick = (key) => page.click(`[data-group=${key}] input[type=checkbox], [data-group=${key}] [role=checkbox]`);
await t.edit(last(s).id);
await tick('partial');
await settle(500);
s = await state();
check('Partial leaves a gap at both ends', !s.failed && near(s.volume, piece(5, 50), 1e-6), `${s.failed} ${s.volume} ${piece(5, 50)}`);
check('with what can’t go with it put away', !(await page.$('[data-group=variable]')) && !(await page.$('[data-field=propagate]')));
await t.type('gapStart', '10');
await t.type('gapEnd', '20');
await settle(500);
s = await state();
check('each as long as it says', !s.failed && near(s.volume, piece(5, 30), 1e-6), `${s.failed} ${s.volume} ${piece(5, 30)}`);
await shot('partial');
await t.accept();
s = await state();
check('it’s in the file as the kernel has it', JSON.stringify(last(s).part) === '{"from":{"from_start":10},"to":{"from_end":20}}', JSON.stringify(last(s)));
await t.edit(last(s).id);
check('opened again it has both', (await page.$eval('[data-field=gapStart]', (e) => e.value)) === '10' && (await page.$eval('[data-field=gapEnd]', (e) => e.value)) === '20');
await seg('Percent');
await t.type('partFrom', '25');
await t.type('partTo', '75');
await settle(500);
await t.accept();
s = await state();
check('or by percent of its length', !s.failed && last(s).part.from === 0.25 && last(s).part.to === 0.75 && near(s.volume, piece(5, 30), 1e-6), `${s.failed} ${s.volume} ${JSON.stringify(last(s))}`);
await t.edit(last(s).id);
check('which it has again too', (await page.$eval('[data-field=partFrom]', (e) => e.value)) === '25');
await t.type('partFrom', '80');
await settle(600);
const why = await page.$eval('[data-testid=dialog-error]', (e) => e.textContent).catch(() => null);
check('ends that cross are refused in words', !!why && !/f\d+[:.]|"|from_|invalid/.test(why), String(why));
await page.keyboard.press('Escape');
await settle(400);
const id = last(await state()).id, odd = { type: 'fillet', edges: last(await state()).edges, radius: 5, part: { from: { from_end: 40 }, to: 0.9 } };
await mutate('feature_edit', { id, feature: odd });
await t.edit(id);
await t.type('radius', '4');
await settle(500);
await t.accept();
s = await state();
check('ends given in another way stay as they are', !s.failed && JSON.stringify(last(s).part) === JSON.stringify(odd.part) && last(s).radius === 4, `${s.failed} ${JSON.stringify(last(s))}`);
await t.edit(id);
await tick('partial');
await settle(500);
await t.accept();
s = await state();
check('and unticked it’s on the whole edge again', !s.failed && !('part' in last(s)) && near(s.volume, piece(4, 60), 1e-6), `${s.failed} ${s.volume}`);

await t.done();
