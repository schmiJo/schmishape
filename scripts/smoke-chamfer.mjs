// A chamfer with two distances, as Onshape's: which side has which, swapped as a whole or for single edges, and kept when
// it's opened again. With the mouse and the dialog.
// Usage: node scripts/smoke-chamfer.mjs <url> <screenshot folder>
import { box, last, open } from './harness.mjs';

const t = await open('chamfer');
const { page, check, near, settle, mutate, state, shot, clickWorld } = t;
const top = () => page.evaluate(async () => JSON.parse((await window.schmishape.engine.call('faces_list')).text).filter((f) => f.normal?.[2] > 0.999).reduce((n, f) => n + f.area, 0));
const seg = (label) => page.evaluate((l) => [...document.querySelectorAll('[data-testid=dialog] [role=radio]')].find((e) => e.textContent === l).click(), label);
const error = () => page.evaluate(() => window.schmishape.dialogError?.() ?? document.querySelector('[data-testid=dialog-error]')?.textContent ?? null);
const fields = () => page.$$eval('[data-testid=dialog] [data-field]', (l) => l.map((e) => e.dataset.field));

console.log('one edge');
await t.fresh();
await mutate('feature_add', { feature: box(60, 40, 20), name: 'Block' });
await t.fit();
await t.command('chamfer');
await settle(400);
// The top's front edge.
await clickWorld(30, 0, 20);
await settle(500);
let s = await state();
check('it starts as one distance, as before', !s.failed && near(s.volume, 48000 - (2 * 2 / 2) * 60) && !(await fields()).includes('distance2'), `${s.failed} ${s.volume} ${await fields()}`);
await seg('Two distances');
await settle(500);
check('Two distances asks for both', (await fields()).includes('distance1') && (await fields()).includes('distance2') && !(await fields()).includes('distance'), String(await fields()));
check('clicks still go to the edges to chamfer', (await page.$eval('[aria-current=true][data-pick]', (e) => e.dataset.pick).catch(() => null)) === 'edges');
await t.type('distance1', '3');
await t.type('distance2', '8');
await settle(500);
s = await state();
check('and takes them off the two sides', !s.failed && near(s.volume, 48000 - (3 * 8 / 2) * 60), `${s.failed} ${s.volume}`);
const a = 2400 - (await top());
check('one of them off the top', near(a, 3 * 60) || near(a, 8 * 60), String(a));
await shot('two');
await page.click('[data-testid=dialog] [data-testid=flip-direction]');
await settle(700);
const b = 2400 - (await top());
s = await state();
check('the arrow swaps them', !s.failed && near(a + b, 11 * 60) && !near(a, b), `${a} ${b}`);
await t.accept();
s = await state();
const made = last(s);
check('it’s in the file as the kernel has it', made.distance === 3 && made.distance2 === 8 && made.flip === true && !('flipped' in made), JSON.stringify(made));
await t.edit(made.id);
check('opened again it has both, and the swap', (await page.$eval('[data-testid=dialog] [data-testid=flip-direction]', (e) => e.getAttribute('aria-pressed'))) === 'true' && (await page.$eval('[data-field=distance2]', (e) => e.value)) === '8' && near(2400 - (await top()), b), await page.$eval('[data-field=distance1]', (e) => e.value));
await seg('Equal');
await settle(600);
await t.accept();
s = await state();
check('and it can go back to one distance, with nothing left of the other', !s.failed && !('distance2' in last(s)) && !('flip' in last(s)), JSON.stringify(last(s)));

console.log('\nseveral edges');
await t.fresh();
await mutate('feature_add', { feature: box(60, 40, 20), name: 'Block' });
const names = await page.evaluate(async () => JSON.parse((await window.schmishape.engine.call('edges_list')).text).filter((e) => Math.abs(e.midpoint?.[2] - 20) < 1e-6).map((e) => ({ mid: e.midpoint, select: e.select })));
const at = (x, y) => names.find((e) => Math.hypot(e.mid[0] - x, e.mid[1] - y) < 1e-6)?.select;
await mutate('feature_add', { name: 'Chamfer 1', feature: { type: 'chamfer', edges: { any: [at(30, 0), at(60, 20)] }, distance: 2, distance2: 6 } });
s = await state();
check('two edges that meet at a corner', !s.failed, `${s.failed}`);
const both = await top();
await t.fit();
await t.edit(last(s).id);
await page.click('[data-pick=flipped]');
await settle(300);
await clickWorld(60, 20, 20);
await settle(700);
s = await state();
check('one of them goes the other way round when it’s picked for that', !s.failed && !!last(s).flipped && !near(await top(), both), `${s.failed} ${await error()} ${JSON.stringify(last(s))} ${both} ${await top()}`);
await shot('flipped');
const out = await page.evaluate(() => { const d = document.querySelector('[data-testid=dialog] .segment').getBoundingClientRect(), f = document.querySelector('[data-testid=dialog] [data-pick=flipped]').getBoundingClientRect(); return [d.right, [...document.querySelectorAll('[data-testid=dialog] .segment button')].at(-1).getBoundingClientRect().right, f.right]; });
check('the two types fit in the dialog', Math.max(out[0], out[1]) <= out[2] + 0.5, String(out));
await t.type('distance2', '50');
await settle(700);
const why = await error();
check('one that’s too long for its face is refused in words', /^50 mm is wider than the face beside this edge/.test(why ?? '') && !/f\d+[:.]|\(\d/.test(why), String(why));
await page.keyboard.press('Escape');
await settle(400);
check('and leaving the dialog leaves it as it was', !('flipped' in last(await state())) && near(await top(), both));

console.log('\nwhere it’s tight');
{
  // 6 off the edge of a plate 4 high.
  await t.fresh();
  await mutate('feature_add', { feature: box(40, 30, 4), name: 'Plate' });
  await mutate('feature_add', { feature: { type: 'chamfer', edges: { between: ['f1:end', 'f1:side.0'] }, distance: 6 }, name: 'Chamfer 1' });
  const id = last(await state()).id, plain = (await state()).volume;
  const choose = async (value) => { await t.edit(id); await page.click(`[data-choice="overflow:${value}"]`); await settle(500); await t.accept(); return state(); };
  let s = await choose('move');
  check('Keep angle lets the face below grow', !s.failed && near(s.volume, 4800 - 40 * 16) && last(s).overflow === 'move', `${s.failed} ${s.volume}`);
  await t.edit(id);
  await t.accept();
  check('and it’s kept when the chamfer is opened again', last(await state()).overflow === 'move', JSON.stringify(last(await state())));
  s = await choose('keep');
  check('Keep edges makes it flatter', !s.failed && near(s.volume, 4800 - 40 * 12) && last(s).overflow === 'keep', `${s.failed} ${s.volume}`);
  s = await choose('');
  check('Automatic keeps the angle too', !s.failed && s.volume === plain && near(plain, 4800 - 40 * 16) && last(s).overflow === undefined, `${s.failed} ${plain} ${JSON.stringify(last(s))}`);
  // Below a wall of 3 there's a round, which can't grow.
  await t.fresh();
  await mutate('feature_add', { feature: box(40, 30, 10), name: 'Plate' });
  await mutate('feature_add', { feature: { type: 'fillet', edges: { between: ['f1:start', 'f1:side.0'] }, radius: 7 }, name: 'Fillet 1' });
  const bare = (await state()).volume;
  await t.command('chamfer');
  await page.evaluate(() => window.schmishape.dialogSetValue('edges', [{ between: ['f1:end', 'f1:side.0'] }]));
  await t.type('distance', '5');
  await settle(700);
  const why = await error();
  check('where the face past the wall can’t grow it’s refused, and the error says what to click', /can’t grow to meet it. Choose Keep edges/.test(why ?? '') && !/f\d+[:.]|\(\d/.test(why), String(why));
  await page.click('[data-choice="overflow:keep"]');
  await settle(700);
  await t.accept();
  s = await state();
  check('and that helps', !s.failed && near(s.volume, bare - 40 * 7.5), `${s.failed} ${s.volume} ${bare}`);
}

console.log('\ntwo distances that run on past an edge');
{
  // A ledge 3 wide before a wall, and a chamfer in the corner 2 up the wall and 4 along the ledge.
  await t.fresh();
  await mutate('feature_add', { feature: box(20, 3, 17), name: 'Wall' });
  await mutate('feature_add', { feature: box(20, 3, 10, [0, 3, 0], 'add'), name: 'Ledge' });
  await t.command('chamfer');
  await page.evaluate(() => window.schmishape.dialogSetValue('edges', [{ between: ['f1:side.2', 'f2:end'] }]));
  await page.click('[data-choice="sizes:two"]');
  await t.type('distance1', '2');
  await t.type('distance2', '4');
  await settle(700);
  const why = await error();
  check('one wider than its face says what to tick', /tick Run on past edges/.test(why ?? ''), String(why));
  await page.click('[data-field=runOn]');
  await settle(700);
  await t.accept();
  const s = await state();
  check('and then the face past it grows', !s.failed && near(s.volume, 1695) && last(s).overflow === 'move', `${s.failed} ${s.volume} ${JSON.stringify(last(s))}`);
  await t.edit(last(s).id);
  check('it’s ticked when it’s opened again', await page.$eval('[data-field=runOn]', (e) => e.checked));
  await t.accept();
  check('and stays', near((await state()).volume, 1695), `${(await state()).volume}`);
}

await t.done();
