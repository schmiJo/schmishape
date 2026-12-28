// Washers, nuts and bearings put down with the mouse: about a hole, on a thread that sticks out of one, against what's on it
// already, in a seat and on an axle. The clicks are rough, as in smoke-standard-placing.
// Usage: node scripts/smoke-standard-rings.mjs [url] [screenshot dir]
import { bench } from './standard-bench.mjs';

const { t, does, state, same, up, say, over, rough, undo, fastens, fasten, begin, look, plate } = await bench('standard-rings');
const { page, check, settle, shot } = t;
let s, one;

console.log('Washers, nuts and threads');
await begin('iso7089');
s = await over([75, 25, 12], 0, 0);
check('a washer lies flat on a face', Math.abs(s.now.pose.p[2] - 12) < 1e-9 && (up(s.now.pose) || up(s.now.pose, -1)), say(s.now));
s = await rough([100, 20, 12], -6, 4);
check('and over a hole goes about it, in its size', /ISO 7089 M6/.test(s.instances[1]?.name) && same(s.instances[1].p, [100, 20, 12]) && up(s.instances[1]), say(s.instances[1]));
await begin('iso4762');
s = await rough([100, 20, 13.6], -6, 4);
check('a screw goes through the washer, on top of it', /ISO 4762 M6/.test(s.instances[2]?.name) && same(s.instances[2].p, [100, 20, 13.6], 1e-6), say(s.instances[2]));
const tip = 13.6 - Number(/×(\d+)/.exec(s.instances[2].name)[1]);
await look('bottom', [100, 20, 0], 30);
await begin('iso4032');
s = await over([100, 20, tip], 4, 3);
check('a nut goes on its thread, against the plate, in its size', s.size === 'M6' && s.ghost.at.lit && s.now.onto && same(s.now.pose.p, [100, 20, 0], 1e-6) && up(s.now.pose, -1), say([s.size, s.now, tip]));
await fasten(true);
s = await rough([100, 20, tip], 4, 3);
one = s.instances[3];
check('and fastened there it stays where it was shown', /ISO 4032 M6/.test(one?.name) && same(one.p, [100, 20, 0], 1e-6) && s.mates.length === 1 && s.mates[0].a === one.id && s.mates[0].b === s.instances[2].id && !s.failed.length, say([one, s.mates, s.failed]));
await shot('nut');
s = await undo();
check('one undo takes it and its mate back', s.instances.length === 3 && !s.mates.length);
await look('bottom', [20, 20, 0], 30);
s = await rough([20, 20, 0], 5, 5);
check('on the plate’s other side it goes about the hole, with a mate', /ISO 4032 M6/.test(s.instances[3]?.name) && same(s.instances[3].p, [20, 20, 0], 1e-6) && up(s.instances[3], -1) && s.mates.length === 1 && !s.failed.length, say([s.instances[3], s.failed]));
await undo();
await undo();
await undo();

console.log('Bearings');
await look('iso', [40, 40, 6], 75);
await begin('bearing');
s = await over([60, 52, 12], 0, 0);
check('a bearing takes the size of its seat', s.size === '608' && s.now.onto?.instance === plate && same(s.now.pose.p.slice(0, 2), [60, 40]), say([s.size, s.now]));
await shot('bearing');
check('Fasten where it snaps is still ticked, in a dialog opened anew', await fastens());
s = await rough([60, 52, 12], 0, 0, 2);
check('goes against its floor, both rings, and its inner one turns', s.instances.length === 3 && same(s.instances[1].p, s.instances[2].p) && (Math.abs(s.instances[1].p[2] - 5) < 1e-6 || Math.abs(s.instances[1].p[2] - 12) < 1e-6) && s.mates.map((m) => m.type).sort().join() === 'fastened,revolute' && !s.failed.length, say([s.instances.slice(1), s.mates.map((m) => m.type), s.failed]));
s = await undo();
check('and out in one step', s.instances.length === 1 && !s.mates.length);
await does('instance_add', { tab: 'Axle' });
s = await state();
const axle = s.instances[1].id;
await does('instance_edit', { instance: axle, position: [-25, 10, 0], fixed: true });
await settle(200);
s = await over([-25, 10, 30], 0, 0);
check('on an axle it’s held by its bore, against the shoulder', s.size === '608' && s.now.onto?.instance === axle && same(s.now.pose.p, [-25, 10, 10], 1e-6), say([s.size, s.now]));
s = await rough([-25, 10, 30], 2, 2, 2);
check('and fastened by it', s.instances.length === 4 && s.mates.some((m) => m.type === 'fastened' && m.a === s.instances[3].id && m.b === axle) && !s.failed.length, say([s.mates, s.failed]));
await undo();

await page.keyboard.press('Escape');
await settle(100);
await page.keyboard.press('i');
await page.waitForFunction(() => window.schmishape.assembly.insertRows()?.some((r) => r.name === 'Ball' && r.parts.length), { timeout: 8000 });

console.log('A ball, which has no flat face');
await look('iso', [-10, 10, 30], 50);
await page.evaluate(() => [...document.querySelectorAll('.insert-group')].find((g) => g.querySelector('.studio').textContent.trim() === 'Ball').querySelector('.part').click());
await page.waitForFunction(() => window.schmishape.placing.placing()?.what.items.length === 1 && !window.schmishape.placing.placing().what.own, { timeout: 8000 });
check('Fasten where it snaps is still ticked for parts of one’s own', await fastens());
await over([-25, 10, 40], 3, -2); await shot('ball');
s = await rough([-25, 10, 40], 3, -2);
one = s.instances[2];
check('rests on the connector by its lowest point, and can be fastened there', s.instances.length === 3 && same(one.p, [-25, 10, 46], 1e-5) && s.mates.length === 1 && !s.failed.length, say([one, s.mates, s.failed]));
await undo();
await page.keyboard.press('Tab');
s = await over([-25, 10, 40], 3, -2);
check('Tab holds it by its middle', same(s.now.pose.p, [-25, 10, 40], 1e-5), say(s.now));

console.log('Fasten where it snaps is remembered');
const kept = await page.evaluate(() => localStorage.getItem('schmishape.fasten-where-it-snaps'));
const again = async () => {
  await page.waitForFunction(() => window.schmishape?.steps && !window.schmishape.opens(), { timeout: 30000 });
  await does('tab_open', { tab: 'Asm' });
  await page.waitForFunction(() => window.schmishape.assembly.asm()?.instances.length === 2, { timeout: 30000 });
  await settle(100);
};
await page.reload({ waitUntil: 'load' });
await again();
await begin();
check('ticked still after the app starts anew', kept === 'on' && await fastens());
await fasten(false);
await page.reload({ waitUntil: 'load' });
await again();
await begin();
check('and unticked still once it’s been unticked', !(await fastens()));
await t.done();
