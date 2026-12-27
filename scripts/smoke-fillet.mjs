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

await t.done();
