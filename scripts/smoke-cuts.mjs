// Sketches in one plane cut each other's areas, those on show, as long as the setting says so: clicked with the mouse,
// extruded, lofted, edited again, and left alone by what comes later. Usage: node scripts/smoke-cuts.mjs <url> <screenshot folder>
import { open } from './harness.mjs';

const t = await open('cuts');
const { page, check, near, settle, mutate, shot, clickWorld } = t;
const add = (feature, name) => mutate('feature_add', { feature, name });
const line = (id, a, b) => ({ id, type: 'line', start: a, end: b });
const sketch = (...entities) => ({ format: 'coreshape-sketch', version: 1, entities, constraints: [] });
const rect = (x, y, w, h) => [line(1, [x, y], [x + w, y]), line(2, [x + w, y], [x + w, y + h]), line(3, [x + w, y + h], [x, y + h]), line(4, [x, y + h], [x, y])];
const id = async (name) => page.evaluate((n) => window.schmishape.doc.features.find((f) => f.name === n)?.id, name);
const feature = async (name) => page.evaluate((n) => { const f = window.schmishape.doc.features.find((f) => f.name === n); return f ? JSON.parse(JSON.stringify(f)) : null; }, name);
const cuts = async (name) => page.evaluate((i) => (window.schmishape.sketchRegions().get(i) ?? []).filter((r) => r.with && !r.twin).map((r) => ({ id: r.id, area: r.area, with: r.with, before: !!r.before })), await id(name));
const rows = () => page.$$eval('[data-testid=pick-well] .pick-row', (l) => l.map((e) => e.textContent.replace(/\s+/g, ' ').trim()));
const extrude = async () => { await page.keyboard.press('Escape'); await page.keyboard.press('Escape'); await page.keyboard.down('Shift'); await page.keyboard.press('e'); await page.keyboard.up('Shift'); await settle(600); };
const top = () => page.evaluate(async () => JSON.parse((await window.schmishape.engine.call('faces_list')).text).find((f) => f.normal?.[2] > 0.99 && f.surface === 'plane').key);
const cutting = async (on) => { await page.keyboard.down('Control'); await page.keyboard.press(','); await page.keyboard.up('Control'); await settle(200); if ((await page.$eval('[data-testid=setting-cuts]', (e) => e.checked)) !== on) await page.click('[data-testid=setting-cuts]'); await page.keyboard.press('Escape'); await settle(400); };

for (const [where, z] of [['on Top', 0], ['on a part’s face', 10]]) {
  console.log(`\ntwo rectangles that cross, ${where}`);
  await t.fresh();
  let plane = { origin: [0, 0, 0] };
  if (z) {
    await add({ type: 'solid', shape: 'box', dx: 100, dy: 60, dz: z, mode: 'new_body' }, 'Block');
    plane = { origin: [0, 0, z], on_face: await top() };
  }
  await add({ type: 'constrained_sketch', plane, sketch: sketch(...rect(10, 10, 40, 30)) }, 'First');
  // Turned a quarter round and from another corner, as a face's other name or a flipped sketch would have it.
  await add({ type: 'constrained_sketch', plane: { ...plane, origin: [70, 20, z], x: [0, 1, 0], ...(z ? {} : { z: [0, 0, 1] }) }, sketch: sketch(...rect(0, 0, 30, 40)) }, 'Second');
  await settle(500);
  await t.fit();
  const [first, second] = [await cuts('First'), await cuts('Second')];
  const small = (list) => list.map((r) => r.area).filter((a) => a < 1500).sort((a, b) => a - b).map((a) => Math.round(a * 1e4) / 1e4).join();
  check('each is cut, and the piece they share is there once, as the later one’s', small(first) === '800' && small(second) === '400,800', JSON.stringify([first, second]));
  if (z) check('a plain click beside them still takes the face', (await clickWorld(90, 5, z), await page.evaluate(() => !window.schmishape.selectedRegions())));
  await extrude();
  await page.click('[data-testid=pick-well] button[aria-label^="Clear"]').catch(() => {});
  await clickWorld(40, 30, z);
  await settle(500);
  check('a click takes just the piece both have', JSON.stringify(await rows()).includes('400 mm²') && (await rows()).length === 1, JSON.stringify(await rows()));
  await shot(`${z ? 'face' : 'top'}-piece`);
  await t.type('length', '5');
  await t.accept();
  let s = await t.state();
  check('which is extruded', !s.failed && near(s.volume, 60000 * (z ? 1 : 0) + 2000), `${s.failed} ${s.volume}`);
  const made = (await feature('Extrude 1')).regions[0];
  check('and says which sketch cuts it', made.with?.[0] === (await id('First')) && made.sketch === (await id('Second')), JSON.stringify(made));

  console.log('and stays as it is');
  await page.click(`.feature-row[data-feature="${await id('First')}"]`);
  await page.keyboard.press('Delete');
  await settle(500);
  const said = await page.$$eval('.toast', (l) => l.map((e) => e.textContent).join(' '));
  check('the sketch that cuts it can’t be deleted, in words', !!(await id('First')) && said.includes("First can't be deleted while Extrude 1 uses it."), said);
  await page.keyboard.press('Escape');
  await cutting(false);
  s = await t.state();
  check('with the setting off nothing changes', !s.failed && near(s.volume, 60000 * (z ? 1 : 0) + 2000));
  check('and the whole of a sketch is one area again', (await cuts('First')).filter((r) => !r.before).length === 0, JSON.stringify(await cuts('First')));
  await t.edit(await id('Extrude 1'));
  check('it can still be edited with its piece', (await rows()).length === 1 && JSON.stringify(await rows()).includes('400 mm²'), JSON.stringify(await rows()));
  await t.type('length', '6');
  await t.accept();
  s = await t.state();
  check('and built', !s.failed && near(s.volume, 60000 * (z ? 1 : 0) + 2400), `${s.failed} ${s.volume}`);
  await cutting(true);
}

console.log('\na sketch that’s hidden cuts nothing');
await t.fresh();
await add({ type: 'constrained_sketch', plane: { origin: [0, 0, 0] }, sketch: sketch(...rect(0, 0, 40, 30)) }, 'First');
await add({ type: 'constrained_sketch', plane: { origin: [0, 0, 0] }, sketch: sketch(line(1, [-5, 10], [50, 10])) }, 'Line');
await add({ type: 'constrained_sketch', plane: { origin: [0, 0, 20] }, sketch: sketch(...rect(0, 0, 10, 10)) }, 'Above');
await settle(400);
check('one line cuts a rectangle in two', (await cuts('First')).length === 2, JSON.stringify(await cuts('First')));
check('and not one in another plane', (await cuts('Above')).length === 0);
await page.$eval('[aria-label="Hide Line"]', (e) => e.click());
await settle(500);
check('hidden, it doesn’t', (await cuts('First')).length === 0, JSON.stringify(await cuts('First')));
await page.$eval('[aria-label="Show Line"]', (e) => e.click());
await settle(500);
check('shown again, it does', (await cuts('First')).length === 2);

console.log('\na loft from such a piece');
await t.fit();
await t.command('loft');
await settle(500);
await clickWorld(35, 20, 0);
await settle(300);
await clickWorld(5, 5, 20);
await settle(700);
check('takes it as a profile', (await rows()).length === 2 && /Region of First ?800 mm²/.test((await rows())[0]), JSON.stringify(await rows()));
await t.accept();
const loft = await feature('Loft 1'), s = await t.state();
check('and is built from it', !s.failed && loft?.sections?.[0]?.with?.length === 1, `${s.failed} ${JSON.stringify(loft)}`);
await shot('loft');
await t.done();
