// Normal to turns the shortest way to a square view, Esc leaves nothing selected, a point goes to a circle's center, and
// an edge that shares its faces with another can be tied to.
// Usage: node scripts/smoke-turns.mjs <url> <screenshot folder>
import { box, open } from './harness.mjs';

const t = await open('turns');
const { page, check, settle, shot, state } = t;
const press = async (key) => { await page.keyboard.press(key); await settle(250); };
const front = { origin: [0, 0, 0], z: [0, -1, 0], x: [1, 0, 0] };
const sketch = (entities, plane = front, constraints = []) => ({ type: 'constrained_sketch', plane, sketch: { format: 'coreshape-sketch', version: 1, entities, constraints } });

console.log('Normal to');
await t.mutate('feature_add', { name: 'Block', feature: box(30, 20, 10) });
await t.mutate('feature_add', { name: 'Sketch 1', feature: sketch([{ id: 1, type: 'circle', center: [0, 0], radius: 5 }]) });
await settle(400);
// The view as it stands, and after Normal to: where the sketch's own x and up end up on screen.
const turned = async (deg, tilt) => {
  await page.evaluate(([deg, tilt]) => {
    const c = window.schmishape.view.renderer.camera, a = deg * Math.PI / 180, b = tilt * Math.PI / 180;
    const x = [Math.cos(a), 0, Math.sin(a)], u = [-Math.sin(a), 0, Math.cos(a)], n = [0, -1, 0];
    const mix = (p, q, k, l) => p.map((v, i) => v * k + q[i] * l);
    c.animateTo({ rot: c.rotFromBasis(x, mix(u, n, Math.cos(b), -Math.sin(b)), mix(u, n, Math.sin(b), Math.cos(b))) }, 0);
  }, [deg, tilt]);
  await settle(200);
  await press('n');
  await settle(600);
  return page.evaluate(() => { const c = window.schmishape.view.renderer.camera; return [c.right(), c.up(), c.back()].map((v) => v.map((x) => Math.round(x * 1e4) / 1e4 + 0).join()).join(' '); });
};
await t.edit(2);
await page.waitForFunction(() => window.schmishape.session?.());
await settle(500);
for (const [deg, side, want] of [[20, 'the sketch’s own top', '1,0,0 0,0,1 0,-1,0'], [75, 'its right', '0,0,1 -1,0,0 0,-1,0'], [-80, 'its left', '0,0,-1 1,0,0 0,-1,0'], [170, 'its bottom', '-1,0,0 0,0,-1 0,-1,0']]) {
  const got = await turned(deg, 25);
  check(`a view turned ${deg}° goes to the nearest square one, ${side} up`, got === want, got);
}
await shot('normal');
await page.evaluate(() => { const c = window.schmishape.view.renderer.camera; c.animateTo({ rot: c.viewRot('iso') }, 0); });
await settle(200); await press('n'); await settle(600);
const iso = await page.evaluate(() => window.schmishape.view.renderer.camera.up().map((x) => Math.round(x)).join());
check('from the usual view, up stays up', iso === '0,0,1', iso);
await page.evaluate(() => window.schmishape.finishSketch());
await settle(400);

console.log('Esc');
const any = () => page.$$eval('.feature-row.selected, .geo-row.selected, [data-plane].selected, .asm-row.selected', (r) => r.length);
const picked = async (selector) => { await page.$eval(selector, (e) => e.click()); await settle(200); return any(); };
for (const [what, selector] of [['a feature', '.feature-row[data-feature="1"]'], ['a part', '.parts .geo-row[data-part="0"]'], ['a plane', '[data-plane="1"]']]) {
  const had = await picked(selector);
  await press('Escape');
  check(`Esc lets go of ${what}`, had > 0 && (await any()) === 0, `${had} ${await any()}`);
}
await picked('.feature-row[data-feature="1"]');
await page.focus('[aria-label="Filter features"]');
await press('Escape');
check('also from the filter box', (await any()) === 0, String(await any()));
await picked('.feature-row[data-feature="1"]');
await page.click('.toolbar [data-command="fillet"]');
await page.waitForSelector('[data-testid=dialog]');
await settle(300);
await press('Escape'); await settle(300);
check('and with a tool open, along with closing it', !(await page.$('[data-testid=dialog]')) && (await any()) === 0, String(await any()));

console.log('Concentric');
await t.fresh();
await t.mutate('feature_add', { name: 'Sketch 1', feature: sketch([
  { id: 1, type: 'circle', center: [10, 5], radius: 8 }, { id: 2, type: 'point', at: [40, 20] }, { id: 3, type: 'line', start: [-30, -10], end: [-10, -25] },
  { id: 4, type: 'arc', center: [60, 0], radius: 6, start: [66, 0], end: [60, 6] }]) });
await settle(300);
await t.edit(1);
await page.waitForFunction(() => window.schmishape.session?.());
await settle(400);
const join = async (type, ...keys) => {
  await page.evaluate(([type, keys]) => { const s = window.schmishape.session(); s.selection[1](keys); s.addConstraint(type); }, [type, keys]);
  await settle(700);
  return page.evaluate(() => JSON.parse(JSON.stringify(window.schmishape.session().data)));
};
const same = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-6;
let d = await join('concentric', '1', '2');
const e = (id) => d.entities.find((x) => x.id === id);
check('a circle and a point: the point is in its middle', same(e(1).center, e(2).at), JSON.stringify(d.entities.slice(0, 2)));
d = await join('concentric', '3.end', '4');
check('the end of a line and an arc, picked the other way round', same(e(4).center, e(3).end), JSON.stringify(d.entities.slice(2)));
d = await join('concentric', '1', '4');
check('and two round ones still share a center', same(e(1).center, e(4).center), JSON.stringify(d.entities));
await page.evaluate(() => window.schmishape.finishSketch());
await settle(300);

console.log('A piece of a rim');
// The outline leaves the circle a little beside its lowest point, so the end meets the round side in a long arc and a short one.
await t.fresh();
const r = 16.522789159038723, x = 0.09608571577417131, y = -Math.sqrt(r * r - x * x);
await t.mutate('feature_add', { name: 'Sketch 1', feature: sketch([{ id: 1, type: 'circle', center: [0, 0], radius: r },
  { id: 2, type: 'line', start: [-x, y], end: [27, y] }, { id: 3, type: 'line', start: [27, y], end: [27, r] }, { id: 4, type: 'line', start: [27, r], end: [0, r] }]) });
await t.mutate('feature_add', { name: 'Extrude 1', feature: { type: 'extrude', sketch: 1, start: 0, length: 20, mode: 'new_body' } });
const top = { origin: [0, -20, 0], z: [0, -1, 0], x: [1, 0, 0] };
await t.mutate('feature_add', { name: 'Sketch 2', feature: sketch([{ id: 1, type: 'line', start: [-3, 2], end: [-9, 9] }], top) });
await settle(500);
await t.edit(3);
await page.waitForFunction(() => window.schmishape.session?.()?.part);
await settle(400);
const rims = await page.evaluate(() => window.schmishape.session().part.edges.map((e, i) => [i, e.curve, e.length, e.start[1]]).filter((e) => e[1] === 'circle' && Math.abs(e[3] + 20) < 1e-6));
const long = [...rims].sort((a, b) => b[2] - a[2])[0];
check('the rim is in two pieces, or it isn’t the case meant', rims.length === 2 && long[2] > 40, JSON.stringify(rims));
d = await join('coincident', '1.end', `pe${long[0]}`);
check('a line’s end goes onto the long one', Math.abs(Math.hypot(...e(1).end) - r) < 1e-6 && d.constraints.length === 1, JSON.stringify(d));
check('without a word of complaint', !(await page.$('.toast.error')), await page.$eval('.toast', (x) => x.textContent).catch(() => ''));
d = await join('concentric', '1.start', `pe${long[0]}`);
check('and its other end into the middle of the rim', same(e(1).start, [0, 0]), JSON.stringify(d.entities));
await shot('rim');
await page.evaluate(() => window.schmishape.finishSketch());
await settle(500);
await t.mutate('feature_edit', { id: 2, feature: { type: 'extrude', sketch: 1, start: 0, length: 24, mode: 'new_body' } });
await settle(400);
check('it still holds when the part changes', (await state()).features.every((f) => f.state !== 'failed'), JSON.stringify((await state()).features.map((f) => [f.name, f.state, f.error])));
await t.done();
