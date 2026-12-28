// Standard parts put down with the mouse: what's picked in their dialog follows the pointer, takes the size of the hole
// it's over unless one was picked, goes exactly in, and a click leaves it there. The clicks are rough: off, and with a slip.
// Usage: node scripts/smoke-standard-placing.mjs [url] [screenshot dir]
import { bench } from './standard-bench.mjs';

const { t, does, state, spin, same, up, say, frame, made, over, rough, undo, set, tick, begin, look, plate } = await bench('standard-placing');
const { page, check, settle, shot } = t;
let s, one;

console.log('Following the pointer');
await begin();
s = await state();
check('the dialog opens with a screw waiting, and nothing put in or kept', s.on && s.kind === 'iso4762' && s.size === 'M5' && s.instances.length === 1 && !s.tabs.includes('Standard parts'), say(s));
s = await over([60, -30, 0], 0, 0);
check('it’s under the pointer, on the ground by its head’s underside', s.ghost?.at && same(s.now.pose.p, [60, -30, 0], 0.4) && up(s.now.pose) && s.now.pose.p[2] === 0, say(s.now));
s = await over([88, 38, 12], 0, 0);
check('and on a flat face lies on it', !s.now.onto && Math.abs(s.now.pose.p[2] - 12) < 1e-9 && same(s.now.pose.p, [88, 38, 12], 0.4), say(s.now));

console.log('The size from the hole');
s = await over([20, 20, 12]);
check('over a hole it takes the size that fits, shown before the click', s.size === 'M6' && /M6/.test(s.name) && s.ghost.at.lit && s.now.onto?.instance === plate && same(s.now.pose.p, [20, 20, 12]) && up(s.now.pose), say([s.size, s.name, s.now]));
check('and the length, through it and a nut', s.length === '20' && /through 12 mm, and a nut/.test(s.over), say([s.length, s.over]));
check('the dialog says what the hole is', /M6 clearance, ⌀6\.6 in Plate/.test(s.over), s.over);
await shot('screw');
s = await over([60, -30, 0], 0, 0);
check('away from it, it’s what was picked again', s.size === 'M5', say([s.size, s.name]));
s = await rough([60, 15, 12], -4, 5);
one = s.instances[1];
check('a rough click straight away puts in the size that fits, exactly', s.instances.length === 2 && /ISO 4762 M4×16/.test(one.name) && same(one.p, [60, 15, 12]) && up(one), say(one));
check('with no mate, as it wasn’t asked for', !s.mates.length);
s = await rough([20, 20, 12]);
check('the next one goes into the next hole', s.instances.length === 3 && /M6/.test(s.instances[2].name) && same(s.instances[2].p, [20, 20, 12]), say(s.instances[2]));
s = await undo();
check('one undo takes one back, and it still follows', s.instances.length === 2 && s.on);
s = await undo();
check('and the next the other', s.instances.length === 1);
s = await rough([40, 60, 12]);
check('a countersunk hole gets a countersunk screw, sunk in it', /ISO 10642 M5/.test(s.instances[1]?.name) && same(s.instances[1].p.slice(0, 2), [40, 60]) && s.instances[1].p[2] < 12 && s.instances[1].p[2] > 11.5, say(s.instances[1]));
await undo();
s = await rough([80, 60, 12], 4, 3);
check('a counterbored one a socket head, down in it', /ISO 4762 M5/.test(s.instances[1]?.name) && same(s.instances[1].p.slice(0, 2), [80, 60]) && s.instances[1].p[2] < 8, say(s.instances[1]));
await undo();

console.log('A size picked by hand');
await begin();
await set('standard-size', 'M3');
s = await over([20, 20, 12]);
check('stays over a hole that takes another', s.size === 'M3' && !s.fit && /M3/.test(s.name) && same(s.now.pose.p, [20, 20, 12]), say([s.size, s.fit, s.name]));
check('and the dialog says which', /It takes M6/.test(s.over), s.over);
await shot('picked');
{
  // Its list still has the keyboard until the pointer moves in the view, so the arrow keys step through the sizes.
  const before = (await state()).size;
  await page.focus('[data-testid=standard-length]');
  await page.evaluate(() => { const e = document.querySelector('[data-testid=standard-length]'); e.value = '25'; e.dispatchEvent(new Event('change', { bubbles: true })); });
  await made();
  s = await state();
  check('another length changes what’s under the pointer, where it is', before === 'M3' && s.name === 'ISO 4762 M3×25' && same(s.now.pose.p, [20, 20, 12]) && s.ghost.at.lit, say([s.name, s.now]));
}
await tick('standard-fit');
s = await over([20, 20, 12], -5, 4);
check('Size from the hole takes the hole’s again, and the length picked stays', s.size === 'M6' && s.length === '25', say([s.size, s.length]));
// In turns of the page's loop and not in time, which a busy computer would stretch.
const swap = await page.evaluate(async () => {
  const S = window.schmishape, e = document.querySelector('[data-testid=standard-size]'), times = [];
  const put = async (v) => { let turns = 0; e.value = v; e.dispatchEvent(new Event('change', { bubbles: true })); let gone = 0; while (!S.placing.placing().what.name.includes(`${v}×`)) { if (!S.view.renderer.carrying?.at) gone++; turns++; await new Promise((r) => setTimeout(r)); } times.push([v, turns, gone]); };
  for (const v of ['M8', 'M10', 'M8', 'M10', 'M8']) await put(v);
  return times;
});
check('what was shown stays until another size is there, and one seen before is there at once', swap.every((x) => x[2] === 0) && swap.slice(2).every((x) => x[1] <= 3), say(swap));

console.log('Keys, and every hole like it');
await begin('iso4762');
await look('top', [60, 40, 12], 50);
{
  // Right into the hole at once, where there's nothing of the plate under the pointer.
  const [x, y] = await t.toScreen(20, 60, 12);
  await page.mouse.move(x + 60, y - 60);
  await page.mouse.move(x + 1, y + 1);
  await made();
  s = await state();
  check('straight into a hole, with nothing under the pointer, it still finds it', s.size === 'M6' && same(s.now.pose.p, [20, 60, 12]), say([s.size, s.now]));
}
await page.keyboard.press('a');
await frame();
s = await state();
check('A flips it', same(s.now.pose.p, [20, 60, 12]) && up(s.now.pose, -1), say(s.now));
await page.keyboard.press('a');
await page.keyboard.press('q');
await frame();
s = await state();
check('Q turns it', up(s.now.pose) && same(s.now.pose.p, [20, 60, 12]) && Math.abs(spin(s.now.pose.q, [1, 0, 0])[0]) < 1e-9, say(s.now));
await page.keyboard.press('Tab');
await frame();
s = await state();
check('Tab holds it elsewhere', !same(s.now.pose.p, [20, 60, 12]) && same(s.now.pose.p.slice(0, 2), [20, 60]), say(s.now));
await begin('iso4762');
await tick('standard-every');
s = await rough([20, 60, 12], 4, 4);
check('ticked, every hole like it gets one', s.instances.length === 2 && s.copies.length === 3 && [[20, 20], [100, 20], [100, 60]].every((c) => s.copies.some((p) => same(p, [...c, 12], 1e-6))), say([s.instances.slice(1), s.copies]));
await shot('every');
s = await undo();
check('and one undo takes all of them back', s.instances.length === 1 && !s.copies.length);
await tick('standard-every');
await page.keyboard.press('Enter');
await page.waitForFunction(() => window.schmishape.assembly.asm().instances.length > 1, { timeout: 15000 }).catch(() => {});
await settle(60);
s = await state();
check('Enter puts it at the origin', s.instances.length === 2 && same(s.instances[1].p, [0, 0, 0]) && s.on, say(s.instances));
await undo();
const cost = await page.evaluate(async () => { const p = window.schmishape.placing, r = window.schmishape.view.renderer, times = []; for (let i = 0; i < 24; i++) { const x = 300 + i * 20, y = 300 + (i % 9) * 30, hit = r.pick(x, y), from = performance.now(); p.placingHover(hit, x, y, false); times.push(performance.now() - from); await new Promise(requestAnimationFrame); } times.sort((a, b) => a - b); return { median: times[12], worst: times[23] }; });
check('following the pointer takes next to no time', cost.median < 2, say(cost));

console.log('By variables');
await does('shared_variables', { set: { bolt: 8 } });
await begin('iso4762');
await tick('standard-by');
await page.$eval('[data-testid=standard-by-thread]', (e) => { e.value = 'bolt'; e.dispatchEvent(new Event('change', { bubbles: true })); });
await page.waitForFunction(() => /M8/.test(window.schmishape.placing.placing()?.what.name ?? ''), { timeout: 8000 }).catch(() => {});
s = await rough([20, 20, 12], 4, 4);
check('a size that goes by a variable isn’t changed by a hole, and is kept with it', /M8/.test(s.instances[1]?.name) && s.instances[1].typed?.thread === 'bolt' && same(s.instances[1].p, [20, 20, 12]), say(s.instances[1]));
await undo();

console.log('Leaving off');
await page.keyboard.press('Escape');
await page.waitForFunction(() => !document.querySelector('[data-testid=standard-dialog]'), { timeout: 15000 }).catch(() => {});
await frame();
s = await state();
check('Esc closes it, with nothing left behind', !s.on && !s.ghost && !(await page.$('[data-testid=standard-dialog]')) && s.instances.length === 1);
await t.done();
