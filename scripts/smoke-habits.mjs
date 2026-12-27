// What a person does without thinking: Esc once too often, the next click before Enter, the open sketch just drawn as a sweep's path.
// Found by someone building a headphone holder by hand. Usage: node scripts/smoke-habits.mjs <url> <screenshot folder>
import { box, circle, last, open, rect, sketch } from './harness.mjs';

const t = await open('habits');
const { page, check, settle, shot, near } = t;
const line = (id, a, b) => ({ id, type: 'line', start: a, end: b });
const front = { origin: [0, 0, 0], z: [0, -1, 0], x: [1, 0, 0] };
const add = async (name, feature) => { await t.mutate('feature_add', { name, feature }); await settle(200); };
const says = (x) => JSON.stringify(x);
const press = async (k, ms = 200) => { await page.keyboard.press(k); await settle(ms); };
const at = (p) => page.evaluate((p) => { const b = document.querySelector('canvas').getBoundingClientRect(), v = window.schmishape.session().screen(p); return [b.left + v[0], b.top + v[1]]; }, p);
const clickAt = async (x, y) => { await page.mouse.move(x, y, { steps: 3 }); await settle(60); await page.mouse.down(); await page.mouse.up(); await settle(350); };
const inSketch = () => page.evaluate(() => !!window.schmishape.session());
const now = () => page.evaluate(() => { const s = window.schmishape.session(); return { data: JSON.parse(JSON.stringify(s.data)), tool: s.tool[0](), editing: s.editing[0]()?.text ?? null }; });
const openIt = async (id) => { await t.edit(id); await page.waitForFunction(() => window.schmishape.session?.()); await settle(900); };
const finish = async () => { await page.evaluate(() => window.schmishape.finishSketch()); await settle(500); };

console.log('Esc');
await t.fresh();
await add('Plate', sketch(rect(1, 0, 0, 60, 90)));
await openIt(1);
await press('l');
for (let i = 0; i < 4; i++) await press('Escape');
check('pressed four times it’s still in the sketch, with no tool on', await inSketch() && (await now()).tool === 'select');

console.log('rounding corners one after another');
await page.evaluate(() => window.schmishape.session().setTool('sketch-fillet'));
await clickAt(...await at([0.3, 0.2]));
await page.keyboard.type('8', { delay: 25 });
await clickAt(...await at([59.8, 0.3]));
let s = await now();
const radii = (d) => d.constraints.filter((c) => c.type === 'radius').map((c) => c.value);
check('a click on the next corner takes what was typed, and rounds that one alike', says(radii(s.data)) === '[8,8]', says(radii(s.data)));
await clickAt(...await at([59.8, 89.8]));
await clickAt(...await at([0.2, 89.7]));
s = await now();
check('all four are done with four clicks and one number', says(radii(s.data)) === '[8,8,8,8]', says([radii(s.data), s.tool]));
await shot('corners');
await press('Escape'); await press('Escape');
await finish();

console.log('constraints and sizes');
await t.fresh();
// A circle straight above the rectangle's corner, as a snap leaves it, and off the middle of its right side.
await add('Plate', sketch([...rect(1, 0, 0, 30, 20), circle(20, 30, 7, 3)]));
await openIt(1);
const mid = await page.evaluate(async () => {
  const s = window.schmishape.session();
  const right = s.data.entities.find((e) => e.type === 'line' && e.start[0] > 29 && e.end[0] > 29);
  await s.change((d) => d.constraints.push({ id: 90, type: 'vertical', a: '20.center', b: `${right.id}.start` }));
  s.selection[1](['20.center', String(right.id)]);
  s.addConstraint('midpoint');
  await new Promise((r) => setTimeout(r, 700));
  const l = s.data.entities.find((e) => e.id === right.id), c = s.data.entities.find((e) => e.id === 20).center;
  return { off: Math.abs(c[1] - (l.start[1] + l.end[1]) / 2), has: s.data.constraints.filter((x) => x.type === 'midpoint').length, twice: document.body.innerText.includes('More constraints than it needs') };
});
check('a midpoint goes on a point that’s in line with it already', mid.has === 1 && mid.off < 1e-6 && !mid.twice, says(mid));
await page.evaluate(() => window.schmishape.session().setTool('dimension'));
await clickAt(...await at([0, 0]));
await clickAt(...await at([-8, 9]));
check('a point alone gets no size of 0', !(await now()).data.constraints.some((c) => c.value === 0) && (await now()).editing === null);
await press('Escape'); await press('Escape');
await finish();

console.log('a size with a mark under it');
await t.fresh();
await add('Plate', sketch(rect(1, 0, 0, 60, 90)));
await openIt(1);
await page.evaluate(() => { const x = window.schmishape.session(); return x.change((d) => d.constraints.push({ id: 1, type: 'distance', a: '1', value: 60 }, { id: 2, type: 'horizontal', a: '1' })); });
await settle(300);
const label = await page.evaluate(() => {
  // The small sign is put under the left half of the size, as it lands when the view is small.
  const x = window.schmishape.session(), l = x.labels.find((q) => q.key === 'c1');
  x.labels.unshift({ key: 'c2', x: l.x - 6, y: l.y, w: 15, h: 15 });
  return { hit: x.hit(l.x + 3, l.y + l.h / 2), key: l.key };
});
check('the size is what a click takes, all of it', label.hit === label.key, says(label));
await finish();

console.log('an open sketch for a sweep');
await t.fresh();
await add('Profile', sketch([circle(1, 0, 0, 3)]));
await add('Path', sketch([line(1, [0, 0], [0, 30]), line(2, [0, 30], [-20, 30])], front));
await t.command('sweep'); await page.waitForSelector('[data-testid=dialog]'); await settle(600);
let d = await t.state();
check('it’s the path, and the closed one what is swept', says([last(d).sketch, last(d).path]) === '[1,{"sketch":2}]' && !d.failed && near(d.volume, Math.PI * 9 * 50, 0.02), `${says(last(d))} ${d.volume}`);
await press('Escape');

console.log('edges a snap brought in');
await t.fresh();
await add('Box', box(20, 20, 10));
await add('Dot', sketch([circle(1, -10, 0, 2)]));
await add('Chain', sketch([line(1, [10, 30], [10, 10])], front));
await openIt(3);
// The top front edge, brought in as a snap does it: only to hold on to.
const linked = await page.evaluate(() => {
  const s = window.schmishape.session();
  const i = s.part.edges.findIndex((e) => e?.pts.length && e.pts.every((p) => Math.abs(p[1]) < 1e-6 && Math.abs(p[2] - 10) < 1e-6));
  return s.change((d) => { const id = s.linkTo(`pe${i}`, d); d.constraints.push({ id: 5, type: 'coincident', a: '1.end', b: String(id) }); });
});
await finish();
await t.command('sweep'); await page.waitForSelector('[data-testid=dialog]'); await settle(300);
await shot('path');
const taken = await page.evaluate(async () => { const m = window.schmishape.doc.features.find((f) => f.name === 'Chain'); return m.sketch.entities.map((e) => [e.id, e.type, e.construction ?? null, e.start ?? null, e.end ?? null, e.as ?? e.shape ?? null]); });
await page.click('[data-pick="pathPick"] .pick-label'); await settle(200);
await page.$eval('[data-pick="pathPick"] button.link', (e) => e.click()).catch(() => {});
const q = await t.toScreen(10, 0, 22);
await page.mouse.move(q[0] + 2, q[1]); await settle(100); await page.mouse.down(); await page.mouse.up(); await settle(400);
const path = await page.$$eval('[data-pick="pathPick"] .pick-row', (all) => all.map((e) => e.innerText.replace(/\s+/g, ' ')));
check('aren’t part of a path', linked && taken.some((e) => e[1] === 'projected') && path.length === 1 && /^Curves of Chain 20 mm/.test(path[0]), says([linked, taken, path]));
await press('Escape');

console.log('a rib from a line across a corner');
await t.fresh();
await add('Floor', box(40, 20, 4));
await add('Wall', { ...box(4, 20, 40), mode: 'add' });
for (const [name, a, b] of [['one way', [4, 24], [24, 4]], ['the other way', [24, 4], [4, 24]]]) {
  await add('Corner', sketch([line(1, a, b)], { origin: [0, 10, 0], z: [0, -1, 0], x: [1, 0, 0] }));
  await page.evaluate(() => window.schmishape.startFeature('rib')); await page.waitForSelector('[data-testid=dialog]'); await settle(900);
  d = await t.state();
  check(`drawn ${name}, it fills the corner at once`, last(d).type === 'rib' && !d.failed, `${says(last(d))} ${d.failed}`);
  await press('Escape', 400);
}

console.log('up to a face behind the sketch');
await t.fresh();
await add('Floor', box(40, 20, 4));
await add('Boss', sketch([circle(1, 20, 10, 3)], { origin: [0, 0, 24] }));
await page.click('[data-feature="2"]'); await settle(200);
await page.evaluate(() => window.schmishape.startFeature('extrude')); await page.waitForSelector('[data-testid=dialog]'); await settle(500);
await page.evaluate(async () => { window.schmishape.dialogSetValue('end', 'up_to_face'); window.schmishape.dialogSetValue('endFace', 'f1:end'); }); await settle(900);
d = await t.state();
check('it goes that way by itself', !d.failed && last(d).type === 'extrude' && near(d.volume, 3200 + Math.PI * 9 * 20, 0.02), `${says(last(d))} ${d.failed} ${d.volume}`);
await press('Escape', 400);

console.log('the keyboard after a click in the view');
await t.fresh();
await add('Box', box(20, 20, 10));
await t.command('fillet'); await page.waitForSelector('[data-testid=dialog]'); await settle(300);
await page.click('[data-testid=dialog] input'); await settle(100);
await page.mouse.move(380, 640); await page.mouse.down(); await page.mouse.up(); await settle(150);
check('it’s the view’s again', await page.evaluate(() => document.activeElement === document.body), await page.evaluate(() => document.activeElement?.tagName));
await press('Escape');
await page.click('[data-feature="1"]'); await press('F2');
await page.keyboard.type('Base'); await press('Enter', 400);
check('F2 renames what’s selected in the list', (await t.state()).features[0].name === 'Base', (await t.state()).features[0].name);

console.log('clicks in a sketch add up');
await t.fresh();
await add('Plate', sketch(rect(1, 0, 0, 60, 90)));
await openIt(1);
const chosen = () => page.evaluate(() => [...window.schmishape.session().selection[0]()].sort().join());
const low = () => at([20, 0]), left = () => at([0, 30]);
const ends = () => now().then((x) => says(x.data.entities));
await clickAt(...await low()); const one = await chosen();
await clickAt(...await left()); const two = await chosen();
check('a second line joins the first, without Shift', one.split(',').length === 1 && two.split(',').length === 2 && two.includes(one), `${one} | ${two}`);
await clickAt(...await low());
check('a click on one again takes it out', (await chosen()) !== one && (await chosen()).split(',').length === 1, await chosen());
const held = await chosen(), still = await ends();
{ const [x, y] = await low(); await page.mouse.move(x, y); await settle(60); await page.mouse.down(); await page.mouse.move(x + 2, y + 1); await page.mouse.up(); await settle(400); }
check('a hand that shakes on the click selects, and moves nothing', (await chosen()) === two && (await ends()) === still, await chosen());
await clickAt(...await low());
{ const [x, y] = await low(); await page.mouse.move(x, y); await settle(60); await page.mouse.down(); await page.mouse.move(x + 10, y + 30, { steps: 6 }); await settle(200); await page.mouse.up(); await settle(500); }
check('a drag moves it and leaves the selection as it was', (await chosen()) === held && (await ends()) !== still, await chosen());
const [nx, ny] = await at([8, 15]);
const under = await page.evaluate((x, y) => { const e = document.elementFromPoint(x, y); return `${e?.tagName}.${e?.className} ${window.schmishape.session().draft?.kind}`; }, nx, ny);
await clickAt(nx, ny);
check('a click on nothing clears it', (await chosen()) === '', `${await chosen()} at ${nx},${ny} on ${under}`);
await finish();
await t.done();
