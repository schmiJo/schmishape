// Corners and sketch points selected in the view, as faces and edges are: hovering, clicking, adding with Shift, measuring,
// what a plane makes of them, and that faces and edges can still be clicked beside them.
// Usage: node scripts/smoke-points.mjs [url] [screenshot dir]
import { box, circle, last, open, sketch } from './harness.mjs';

const t = await open('points');
const { page, check, near, settle, shot, wait, mutate, toScreen, clickAt, state } = t;
const sel = () => page.evaluate(() => { const s = window.schmishape.selection(); return { faces: s.faces.length, edges: s.edges.length, points: (s.points ?? []).map((p) => p.at.map((c) => Math.round(c * 1000) / 1000).join()) }; });
const shift = async (f) => { await page.keyboard.down('Shift'); await f(); await page.keyboard.up('Shift'); };
const over = async (p, dx = 2, dy = 2) => { const [x, y] = await toScreen(...p); await page.mouse.move(x + dx, y + dy); await wait(250); return [x + dx, y + dy]; };
const pick = async (p) => { const at = await over(p); await clickAt(...at); await settle(200); };
const measured = () => page.evaluate(() => Object.fromEntries([...document.querySelectorAll('[data-testid=measure] dt')].map((e) => [e.textContent, e.nextElementSibling.textContent])));
const said = () => page.$eval('.status-left', (e) => e.textContent);
const planeType = () => page.$eval('[data-field=planeType]', (e) => e.value).catch(() => null);
const cancel = async () => { await page.keyboard.press('Escape'); await settle(500); };

await mutate('feature_add', { name: 'Block', feature: box(40, 30, 20) });
await settle(300);
await t.fit();
// Smaller, so that no corner is behind a panel or the dialog.
const zoomOut = async () => { const [x, y] = [640, 440]; await page.mouse.move(x, y); await page.mouse.wheel({ deltaY: 400 }); await settle(400); };
await zoomOut();

console.log('selecting');
await over([40, 0, 20]);
check('a corner says what it is under the pointer', /^Vertex\s+\(40, 0, 20\)/.test(await said()), await said());
await pick([40, 0, 20]);
let s = await sel();
check('a click selects it, and nothing else', s.points.join() === '40,0,20' && !s.faces && !s.edges, JSON.stringify(s));
check('its place is shown', JSON.stringify(await measured()) === JSON.stringify({ X: '40 mm', Y: '0 mm', Z: '20 mm' }), JSON.stringify(await measured()));
await shift(() => pick([40, 30, 20]));
check('Shift adds another, and measures between them', (await sel()).points.length === 2 && (await measured()).Distance === '30 mm', JSON.stringify(await measured()));
await shift(() => pick([0, 0, 20]));
check('three have an angle', (await sel()).points.length === 3 && Object.keys(await measured()).join() === 'Angle at the second', JSON.stringify(await measured()));
await shot('three');
await shift(() => pick([0, 0, 20]));
check('Shift on one that’s in drops it', (await sel()).points.length === 2, JSON.stringify(await sel()));
await shift(() => t.clickWorld(20, 15, 20));
s = await sel();
check('a face can go beside them', s.points.length === 2 && s.faces === 1, JSON.stringify(s));
await t.clickWorld(20, 15, 20);
s = await sel();
check('the middle of a face is still the face', s.faces === 1 && !s.points.length, JSON.stringify(s));
await t.clickWorld(40, 15, 20);
s = await sel();
check('and the middle of an edge the edge', s.edges === 1 && !s.points.length, JSON.stringify(s));
await shift(() => pick([0, 0, 20]));
check('a point is measured from an edge', (await measured()).Distance === '40 mm', JSON.stringify(await measured()));
const told = await page.evaluate(() => window.schmishape.runTool('selection', {}).then((r) => JSON.parse(r.content[0].text)));
check('Claude is told of it by the name a plane takes', told.points?.length === 1 && told.points[0].point.faces.length === 3, JSON.stringify(told.points));
await cancel();
check('Esc lets go', !(await sel()).points.length, JSON.stringify(await sel()));

await clickAt(...(await over([40, 30, 20], 4, 1)));
check('a corner on the outline can be clicked from just outside the part', (await sel()).points.join() === '40,30,20', JSON.stringify(await sel()));
await cancel();

console.log('a plane through them');
for (const [i, p] of [[0, 0, 20], [40, 0, 0], [40, 30, 20]].entries()) await (i ? shift(() => pick(p)) : pick(p));
await t.command('plane');
check('three corners selected make a three-point plane', (await planeType()) === 'three_point' && last(await state()).points?.length === 3 && !(await state()).failed, JSON.stringify(last(await state())));
await shot('plane');
await t.accept();
check('which stays after OK', last(await state()).plane_type === 'three_point');
await page.keyboard.down('Control'); await page.keyboard.press('z'); await page.keyboard.up('Control');
await settle(500);
await t.command('plane');
check('Plane starts as an offset one', (await planeType()) === 'offset');
await pick([0, 0, 20]);
check('a corner clicked first makes it go through three points', (await planeType()) === 'three_point', await planeType());
await pick([40, 0, 0]);
await pick([40, 30, 20]);
check('and the next two finish it', last(await state()).points?.length === 3, JSON.stringify(last(await state())));
await cancel();
await t.command('plane');
await t.clickWorld(20, 15, 20);
check('a face clicked first still makes an offset one', (await planeType()) === 'offset' && last(await state()).plane_type === 'offset', JSON.stringify(last(await state())));
await cancel();
await t.clickWorld(20, 15, 20);
await shift(() => pick([40, 0, 0]));
check('a point below a face is measured from it', (await measured()).Distance === '20 mm', JSON.stringify(await measured()));
await t.command('plane');
check('a face and a point make a plane through the point', (await planeType()) === 'plane_point' && last(await state()).plane_type === 'plane_point', JSON.stringify(last(await state())));
await cancel();

console.log('after a change, sketch points and small things');
await pick([40, 0, 20]);
await mutate('feature_edit', { id: 1, feature: box(50, 30, 20) });
await settle(500);
check('a corner that moves is still selected, where it is now', (await sel()).points.join() === '50,0,20', JSON.stringify(await sel()));
await cancel();
await mutate('feature_add', { name: 'Ring', feature: sketch([circle(1, 60, 5, 4)], { origin: [0, 0, 0] }) });
await settle(300);
await t.fit();
await zoomOut();
await pick([60, 5, 0]);
check('a click in the middle of a circle takes what’s in it', !(await sel()).points.length && await page.evaluate(() => window.schmishape.selectedRegions()?.ids.length === 1), JSON.stringify(await sel()));
await cancel();
await shift(() => pick([60, 5, 0]));
check('with Shift it’s the circle’s centre', (await sel()).points.join() === '60,5,0', JSON.stringify(await sel()));
for (const size of [1, 5]) {
  await mutate('feature_add', { name: `Tiny ${size}`, feature: box(size, size, size, [20 - size * 4, 10, 20]) });
  await settle(400);
  await cancel();
  await t.clickWorld(20 - size * 3.5, 10 + size / 2, 20 + size);
  s = await sel();
  // On one only a few pixels wide it can be an edge, which is as near.
  check(`a ${size} mm face clicked in its middle isn’t taken for a corner`, !s.points.length && (size === 1 ? s.faces + s.edges === 1 : s.faces === 1), JSON.stringify(s));
}
await t.done();
