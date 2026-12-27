// A fillet with two radii, a conic one, and a full round, with the mouse and the dialog and held to formulas. Then a face
// thickened beside a rounded edge.
// Usage: node scripts/smoke-fillet-shapes.mjs <url> <screenshot folder>
import { box, last, open } from './harness.mjs';

const t = await open('fillet-shapes');
const { page, check, near, settle, mutate, state, shot, clickWorld } = t;
const fields = () => page.$$eval('[data-testid=dialog] [data-field]', (l) => l.map((e) => e.dataset.field));
const tick = async (key) => { await page.click(`[data-testid=dialog] [data-field=${key}]`); await settle(500); };
const pick = async (section) => { await page.click(`[data-choice="section:${section}"]`); await settle(500); };
const said = () => page.evaluate(() => document.querySelector('[data-testid=dialog]')?.innerText ?? '');
const block = async (feature) => { await t.fresh(); await mutate('feature_add', { feature, name: 'Block' }); await t.fit(); };
const top = () => page.evaluate(async () => JSON.parse((await window.schmishape.engine.call('faces_list')).text).filter((f) => f.normal?.[2] > 0.999).reduce((n, f) => n + f.area, 0));
const quarter = (a, b, length) => (1 - Math.PI / 4) * a * b * length;

console.log('two radii');
await block(box(60, 40, 20));
await t.command('fillet');
await settle(400);
await clickWorld(30, 0, 20);
await settle(500);
await tick('uneven');
let f = await fields();
check('Asymmetric asks for both radii', f.includes('radius1') && f.includes('radius2') && !f.includes('radius') && !f.includes('propagate'), String(f));
check('clicks still go to the edges to fillet', (await page.$eval('[aria-current=true][data-pick]', (e) => e.dataset.pick).catch(() => null)) === 'edges');
await t.type('radius1', '3');
await t.type('radius2', '8');
await settle(600);
let s = await state();
check('and takes off a quarter of an ellipse', !s.failed && Math.abs(s.volume - (48000 - quarter(3, 8, 60))) < 0.05, `${s.failed} ${s.volume} for ${48000 - quarter(3, 8, 60)}`);
const a = 2400 - (await top());
await shot('two-radii');
await page.click('[data-testid=dialog] [data-testid=flip-direction]');
await settle(700);
const b = 2400 - (await top());
check('the arrow swaps them', Math.abs(a + b - 11 * 60) < 0.01 && Math.abs(a - b) > 1, `${a} ${b}`);
await pick('conic');
s = await state();
check('it can be conic as well, a parabola at 0.5', !s.failed && Math.abs(s.volume - (48000 - (3 * 8 / 6) * 60)) < 0.05, `${s.failed} ${s.volume}`);
await t.accept();
s = await state();
let made = last(s);
check('it’s in the file as the kernel has it', made.radius === 3 && made.radius2 === 8 && made.flip === true && made.rho === 0.5 && !('width' in made) && !('part' in made), JSON.stringify(made));
await t.edit(made.id);
await settle(400);
f = await fields();
check('opened again it’s all there', f.includes('radius2') && (await page.$eval('[data-field=radius2]', (e) => e.value)) === '8' && (await page.$eval('[data-field=rho]', (e) => e.value)) === '0.5', String(f));
await t.type('rho', '1.5');
await settle(500);
let text = await said();
check('a rho that can’t be says so plainly', /Rho goes from 0\.05 to 0\.95/.test(text), text.slice(0, 300));
await pick('round');
await tick('uneven');
await t.accept();
s = await state();
made = last(s);
check('and it can go back to a plain one with nothing left over', !s.failed && !['radius2', 'flip', 'rho', 'flipped'].some((k) => k in made), JSON.stringify(made));

console.log('\na full round');
await block(box(60, 10, 30));
await t.command('full-round');
await settle(400);
await clickWorld(30, 0, 12);
await settle(300);
await page.click('[data-pick=middle]');
await clickWorld(30, 5, 30);
await settle(300);
check('it says what’s missing', /Side 2/.test(await said()), (await said()).slice(0, 200));
// The far side can't be seen from here, so the view goes round to it.
await page.click('[data-pick=side2]');
await page.keyboard.down('Shift'); await page.keyboard.press('Digit2'); await page.keyboard.up('Shift');
await settle(700);
await clickWorld(30, 10, 12);
await settle(900);
s = await state();
const rib = 18000 - (10 * 5 - (Math.PI * 25) / 2) * 60;
check('the top of a rib becomes half a cylinder', !s.failed && Math.abs(s.volume - rib) < 0.05, `${s.failed} ${s.volume} for ${rib}; ${(await said()).replace(/\s+/g, ' ').slice(0, 200)}`);
await shot('full-round');
await t.accept();
made = last(await state());
check('it’s in the file as the kernel has it', made.type === 'full_round' && [made.side1, made.middle, made.side2].every((l) => l?.length === 1), JSON.stringify(made));
await t.edit(made.id);
await settle(500);
check('and opens again', (await page.$$('[data-testid=dialog] [data-pick]')).length === 3);
await t.accept();

console.log('\nthicken beside a rounded edge');
await t.fresh();
const R = 20, wide = 24, high = 30, d = Math.sqrt(R * R - (wide / 2) ** 2);
await mutate('feature_add', { name: 'Sketch 1', feature: { type: 'constrained_sketch', plane: { origin: [0, 0, 0] }, sketch: { format: 'coreshape-sketch', version: 1, constraints: [], entities: [
  { id: 1, type: 'line', start: [0, 0], end: [wide, 0] }, { id: 2, type: 'line', start: [wide, 0], end: [wide, 20] },
  { id: 3, type: 'arc', radius: R, center: [wide / 2, 20 + d], start: [0, 20], end: [wide, 20] }, { id: 4, type: 'line', start: [0, 20], end: [0, 0] }] } } });
await mutate('feature_add', { name: 'Extrude 1', feature: { type: 'extrude', sketch: 1, length: high, mode: 'new_body' } });
const hollow = () => page.evaluate(async () => JSON.parse((await window.schmishape.engine.call('faces_list')).text).find((x) => x.surface === 'cylinder' || x.type === 'cylinder' || x.radius));
check('a block with a hollow side', !(await state()).failed && !!(await hollow()), JSON.stringify(await state()).slice(0, 300));
const upright = await page.evaluate(async (w) => JSON.parse((await window.schmishape.engine.call('edges_list')).text).filter((e) => Math.abs(e.midpoint[0] - w) < 1e-6 && Math.abs(e.midpoint[1] - 20) < 1e-6).map((e) => e.select), wide);
await mutate('feature_add', { name: 'Fillet 1', feature: { type: 'fillet', edges: upright[0], radius: 1.5, propagate: true } });
const before = await state(), face = await hollow();
check('one edge beside it is rounded', !before.failed && upright.length === 1, `${before.failed} ${upright.length}`);
for (const thickness of [2, 0.1]) {
  await mutate('feature_add', { name: 'Thicken 1', feature: { type: 'thicken', faces: [face.name], thickness, mode: 'add' } });
  const after = await state(), want = face.area * thickness * (1 - thickness / (2 * R));
  check(`${thickness} mm on the hollow face`, !after.failed && Math.abs(after.volume - before.volume - want) < 0.05, `${after.failed} ${after.volume - before.volume} for ${want}`);
  await mutate('feature_delete', { id: last(after).id });
}

console.log('\nas curved as its faces');
{
  // What's left at a square corner, for a section with no curvature at its ends: checked against the plain round's.
  await block(box(60, 40, 20));
  await mutate('feature_add', { feature: { type: 'fillet', edges: { between: ['f1:end', 'f1:side.0'] }, radius: 6 }, name: 'Fillet 1' });
  const id = last(await state()).id, round = (await state()).volume, of = async (m) => { await t.type('magnitude', m); await settle(400); return (await state()).volume; };
  await t.edit(id);
  await pick('curved');
  check('Curvature asks for its magnitude', (await fields()).includes('magnitude') && !(await fields()).includes('rho'), String(await fields()));
  const low = await of('0'), mid = await of('0.5'), high = await of('0.9');
  check('more is sharper and leaves more', low < mid && mid < high && high < 48000 && low > 47000, `${low} ${mid} ${high}, the round ${round}`);
  await of('1.5');
  check('one that can’t be says so plainly', /magnitude goes from 0 to 0\.999/i.test(await said()), (await said()).slice(0, 300));
  await of('0.5');
  await shot('curvature');
  await t.accept();
  let made = last(await state());
  check('it’s in the file as the kernel has it', made.curvature === 0.5 && made.radius === 6 && !('rho' in made), JSON.stringify(made));
  await t.edit(id);
  check('and is there when it’s opened again', (await page.$eval('[data-field=magnitude]', (e) => e.value)) === '0.5');
  await pick('round');
  await t.accept();
  check('Round gives exactly the plain fillet again', (await state()).volume === round && !('curvature' in last(await state())), `${(await state()).volume} ${round}`);
}

console.log('\nsmooth corners');
{
  const corner = { any: [{ between: ['f1:end', 'f1:side.0'] }, { between: ['f1:end', 'f1:side.1'] }, { between: ['f1:side.0', 'f1:side.1'] }] };
  await block(box(60, 40, 20));
  await mutate('feature_add', { feature: { type: 'fillet', edges: corner, radius: 5 }, name: 'Fillet 1' });
  const id = last(await state()).id, ball = (await state()).volume;
  await t.edit(id);
  await tick('smooth');
  await settle(400);
  const smooth = await state();
  check('a corner’s ball gives way to a smooth surface', !smooth.failed && smooth.volume !== ball && Math.abs(smooth.volume - ball) < 60, `${smooth.failed} ${smooth.volume} ${ball}`);
  await shot('smooth-corner');
  await tick('uneven');
  await t.type('radius1', '3');
  await t.type('radius2', '5');
  await settle(400);
  check('and asymmetric fillets can meet there', !(await state()).failed, `${(await state()).failed}`);
  await tick('uneven');
  await pick('curved');
  await settle(400);
  check('so can ones as curved as their faces', !(await state()).failed, `${(await state()).failed}`);
  await tick('smooth');
  await settle(400);
  check('without it, it says what would help', /Smooth corners/.test((await state()).failed ? await said() : ''), (await said()).slice(0, 400));
  await pick('round');
  await t.accept();
  check('off again it’s the ball', (await state()).volume === ball && !('smooth_corners' in last(await state())), `${(await state()).volume} ${ball}`);
}

console.log('\nwhere it’s tight');
{
  const under = (u) => (u * Math.sqrt(36 - u * u) + 36 * Math.asin(u / 6)) / 2, moved = 4800 - 40 * (24 - (under(6) - under(2)));
  await t.fresh();
  await mutate('feature_add', { feature: box(40, 30, 4), name: 'Plate' });
  await mutate('feature_add', { feature: { type: 'fillet', edges: { between: ['f1:end', 'f1:side.0'] }, radius: 6 }, name: 'Fillet 1' });
  const id = last(await state()).id, plain = (await state()).volume;
  const choose = async (value) => { await t.edit(id); await page.click(`[data-choice="overflow:${value}"]`); await settle(500); await t.accept(); return state(); };
  let s = await choose('move');
  check('Keep round lets the far edge move', !s.failed && Math.abs(s.volume - moved) < 1e-3 && last(s).overflow === 'move', `${s.failed} ${s.volume} for ${moved}`);
  s = await choose('keep');
  check('Keep edges leaves it', !s.failed && Math.abs(s.volume - plain) < 1e-6 && last(s).overflow === 'keep', `${s.failed} ${s.volume} for ${plain}`);
  s = await choose('');
  check('Automatic is what it was', !s.failed && s.volume === plain && last(s).overflow === undefined, `${s.failed} ${JSON.stringify(last(s))}`);
}

{
  // A pocket's corners, which the round can't roll along.
  await t.fresh();
  await mutate('feature_add', { feature: box(40, 30, 20), name: 'Block' });
  await mutate('feature_add', { feature: box(10, 30, 10, [15, 3, 15], 'remove'), name: 'Pocket' });
  const pocket = await state();
  await mutate('feature_add', { feature: { type: 'fillet', edges: { between: ['f1:end', 'f1:side.0'] }, radius: 4, overflow: 'keep' }, name: 'Tight 1' });
  const row = await page.evaluate(() => /Tight 1: [^\n]*/.exec(document.body.innerText)?.[0]);
  check('edges it can’t keep are said in plain words', !pocket.failed && /Where it’s tight/.test(row ?? '') && !/f1:|invalid input|roll along|\(\d/i.test(row), `${pocket.failed} ${row}`);
  await mutate('feature_edit', { id: last(await state()).id, feature: { type: 'fillet', edges: { between: ['f1:end', 'f1:side.0'] }, radius: 4, overflow: 'move' } });
  check('and Keep round works there', !(await state()).failed, `${(await state()).failed}`);
}

console.log('\nwhat can’t be, in plain words');
for (const [what, dims, feature] of [
  ['three asymmetric edges at a corner', [60, 40, 20], { type: 'fillet', edges: { any: [{ between: ['f1:end', 'f1:side.0'] }, { between: ['f1:end', 'f1:side.1'] }, { between: ['f1:side.0', 'f1:side.1'] }] }, radius: 3, radius2: 5, propagate: true }],
  ['radii that are too large', [60, 40, 20], { type: 'fillet', edges: { between: ['f1:end', 'f1:side.0'] }, radius: 70, radius2: 90, propagate: true }],
  ['a rib too low for the round', [60, 10, 3], { type: 'full_round', side1: ['f1:side.0'], middle: ['f1:end'], side2: ['f1:side.2'] }],
  ['a middle face that isn’t between', [60, 10, 30], { type: 'full_round', side1: ['f1:side.0'], middle: ['f1:side.2'], side2: ['f1:end'] }],
  ['the same face twice', [60, 10, 30], { type: 'full_round', side1: ['f1:side.0'], middle: ['f1:end'], side2: ['f1:side.0'] }],
]) {
  await t.fresh();
  await mutate('feature_add', { feature: box(...dims), name: 'Block' });
  await mutate('feature_add', { feature, name: 'New 1' });
  const row = await page.evaluate(() => /New 1: [^\n]*/.exec(document.body.innerText)?.[0]);
  check(what, !!(await state()).failed && !/f1:|unsupported|invalid input|this kernel|\(\d/i.test(row ?? 'f1:'), `${row}`);
}
await t.done();
