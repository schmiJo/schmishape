// One closed area of a sketch, or some of its curves, picked for every feature that goes by a sketch. Clicks land roughly, as a hand's do.
// Usage: node scripts/smoke-picks.mjs <url> <screenshot folder>
import { circle, last, open, rect, sketch } from './harness.mjs';

const t = await open('picks');
const { page, check, settle, shot, near } = t;
const line = (id, a, b) => ({ id, type: 'line', start: a, end: b });
const front = { origin: [0, 0, 0], z: [0, -1, 0], x: [1, 0, 0] };
const add = async (name, feature) => { await t.mutate('feature_add', { name, feature }); await settle(200); };
/** Clicks up to three pixels beside a place in the part. */
let turn = 0;
const click = async (...p) => {
  const [x, y] = await t.toScreen(...p), a = turn++ * 2.4;
  await page.mouse.move(x + 3 * Math.cos(a), y + 3 * Math.sin(a)); await settle(80);
  await page.mouse.down(); await page.mouse.up(); await settle(500);
};
const box = async (key) => { await page.click(`[data-pick="${key}"] .pick-label`); await settle(200); };
const rows = (key) => page.$$eval(`[data-pick="${key}"] .pick-name`, (all) => all.map((e) => e.textContent));
const begin = async (id) => { await t.command(id); await page.waitForSelector('[data-testid=dialog]'); await settle(500); await t.fit?.(); };
const accept = async () => { await page.click('[data-testid=dialog-ok]'); await settle(500); };
const f = async () => last(await t.state());
const says = (x) => JSON.stringify(x);

console.log('sweep');
await t.fresh();
await add('Profiles', sketch([circle(1, 0, 0, 3), circle(2, 20, 0, 2)]));
// An L, and a line of its own beside it.
await add('Paths', sketch([line(1, [0, 0], [0, 30]), line(2, [0, 30], [-20, 30]), line(3, [20, 0], [20, 25])], front));
await begin('sweep');
let first = await rows('regions');
check('it starts with all of the last closed sketch', says(first) === '["All of Profiles"]', says(first));
await box('regions');
await click(20, 0, 0);
await box('pathPick');
await click(0, 0, 15);
let s = await t.state();
check('one area goes along the curves that go on from the one clicked', last(s).regions?.length === 1 && says(last(s).path.curves?.slice().sort()) === '[1,2]', says(last(s)));
check('and that’s what is built', !s.failed && near(s.volume, Math.PI * 9 * 50, 0.02), `${s.volume}`);
await shot('sweep');
await click(20, 0, 20);
check('another curve can still be clicked into it', says((await f()).path) === '{"sketch":2}' || (await f()).path.curves?.length === 3, says((await f()).path));
await click(20, 0, 20);
await click(-12, 0, 30);
s = await t.state();
check('a curve in the path clicked again leaves it, alone', says(last(s).path.curves) === '[1]' && near(s.volume, Math.PI * 9 * 30, 1e-3), `${says(last(s).path)} ${s.volume}`);
await accept();
await t.edit(3);
check('opened again it has the same area and curve', says(await rows('regions')) === '["Region of Profiles"]' && says(await rows('pathPick')) === '["Curve of Paths"]', says([await rows('regions'), await rows('pathPick')]));
await page.keyboard.press('Escape'); await settle(300);

console.log('a sweep of open curves');
await t.fresh();
await add('Wave', sketch([line(1, [0, 0], [10, 0])]));
await add('Up', sketch([line(1, [0, 0], [0, 30])], front));
await begin('sweep');
await page.$$eval('[data-testid=dialog] button', (all) => all.find((b) => b.textContent === 'Surface').click()); await settle(300);
await page.$eval('[data-pick="regions"] button.link', (e) => e.click()).catch(() => {});
await box('regions');
await click(6, 0, 0);
check('a surface takes open curves, clicked in the view', says(await rows('regions')) === '["All of Wave"]', says(await rows('regions')));
await page.keyboard.press('Escape'); await settle(300);

console.log('helix and fill');
await t.fresh();
await add('Rings', sketch([circle(1, 10, 0, 2), circle(2, 20, 0, 1)], front));
await begin('helix');
await click(20, 0, 0);
s = await t.state();
check('a helix winds one area', last(s).regions?.length === 1 && !s.failed && near(s.volume, Math.PI * 4 * 4 * Math.hypot(2 * Math.PI * 10, 10), 0.03), `${says(last(s).regions)} ${s.volume}`);
await page.keyboard.press('Escape'); await settle(300);
await begin('fill');
await click(20, 0, 0);
await accept();
check('a fill covers one area', (await f()).type === 'fill' && (await f()).regions?.length === 1, says(await f()));

console.log('a click held while the model rebuilds');
{
  await t.fresh();
  await add('Bottom', sketch(rect(1, 0, 0, 20, 20)));
  await add('Top', sketch(rect(1, 0, 0, 20, 20), { origin: [0, 0, 10] }));
  await add('Walls', { type: 'extrude', sketch: 1, start: 0, length: 10, mode: 'surface' });
  await begin('fill');
  const at = await page.$eval('[data-feature="1"]', (e) => { const b = e.getBoundingClientRect(); return [b.left + 60, b.top + b.height / 2]; });
  await page.click('[data-pick="regions"] button.link');
  await page.mouse.move(...at); await page.mouse.down(); await settle(300); await page.mouse.up(); await settle(500);
  check('on a sketch in the list it still counts', says(await rows('regions')) === '["All of Bottom"]', says(await rows('regions')));
  // Taking one of two out: its button is held while another change is worked out.
  await page.click('[data-feature="2"]'); 
  const x = await page.$eval('[data-pick="regions"] .pick-row button', (e) => { const b = e.getBoundingClientRect(); return [b.left + b.width / 2, b.top + b.height / 2]; });
  await page.mouse.move(...x); await page.mouse.down(); await settle(300); await page.mouse.up(); await settle(500);
  check('and on the cross beside a pick', says(await rows('regions')) === '["All of Top"]', says(await rows('regions')));
  await page.keyboard.press('Escape'); await settle(300);
}

console.log('sheet metal');
await t.fresh();
await add('Plates', sketch([...rect(1, 0, 0, 30, 20), ...rect(10, 50, 0, 20, 20)]));
await begin('sheet-metal');
await click(60, 10, 0);
s = await t.state();
const one = last(s).regions;
check('sheet metal takes one area', one?.length === 1 && !s.failed && s.volume > 0, `${says(one)} ${s.volume}`);
await click(15, 10, 0);
s = await t.state();
check('and another in its place', last(s).regions?.length === 1 && last(s).regions[0] !== one?.[0] && !s.failed, says(last(s).regions));
await shot('sheet');
await t.done();
