// Closed areas of a sketch on a part: ends that miss each other by too little to see are joined, and a hole the sketch goes
// over is an area of its own. Usage: node scripts/smoke-areas.mjs <url> <screenshot folder>
import { readFileSync } from 'node:fs';
import { circle, open, rect, sketch } from './harness.mjs';

const t = await open('areas');
const { page, check, settle, shot, near } = t;
const line = (id, a, b) => ({ id, type: 'line', start: a, end: b });
const now = () => page.evaluate(() => { const s = window.schmishape.session(); return { data: JSON.parse(JSON.stringify(s.data)), areas: s.regions.map((r) => [r.depth, r.area]), undo: s.canUndo[0]() }; });
const rims = (s) => s.data.entities.filter((e) => e.type === 'projected').length;
const said = () => page.evaluate(() => document.querySelector('.toasts, .toast')?.textContent ?? '');
const openIt = async (id) => { await t.edit(id); await page.waitForFunction(() => window.schmishape.session?.()); await settle(900); };
const finish = async () => { await page.evaluate(() => window.schmishape.finishSketch()); await settle(500); };
const clickSketch = async (x, y) => { const q = await page.evaluate((p) => { const b = document.querySelector('canvas').getBoundingClientRect(), v = window.schmishape.session().screen(p); return [b.left + v[0], b.top + v[1]]; }, [x, y]); await page.mouse.move(q[0] - 2, q[1] + 1); await page.mouse.move(...q); await settle(80); await page.mouse.down(); await page.mouse.up(); await settle(400); };

const R = 16.522789159038723, hole = 3.3;
const top = { origin: [0, 0, 20], z: [0, 0, 1], x: [1, 0, 0], on_face: 'f2:end' };
const triangle = () => ({
  type: 'constrained_sketch', plane: top,
  sketch: { format: 'coreshape-sketch', version: 1, entities: [
    circle(9, 0, 0, R), line(1, [-13.02482595046482, -10.166438439991952], [0, R]),
    line(4, [-13.043198015881357, -10.204084719276702], [-0.09608571577417739, -16.522509770893514]), line(5, [-0.09608571577417739, -16.522509770893514], [0, R]),
  ].map((e) => (e.id === 9 ? { ...e, construction: true } : e)), constraints: [
    { id: 1, type: 'coincident', a: '1.start', b: '9' }, { id: 6, type: 'coincident', a: '4.start', b: '1' }, { id: 7, type: 'perpendicular', a: '1', b: '4' },
    { id: 8, type: 'fix', what: '5', at: [-0.09608571577417739, -16.522509770893514, 0, R] },
    { id: 11, type: 'coincident', a: '5.start', b: '4.end' }, { id: 12, type: 'coincident', a: '5.end', b: '1.end' }, { id: 13, type: 'fix', what: '9', at: [0, 0, R] }] },
});
const part = async () => {
  await t.fresh();
  await t.mutate('feature_add', { name: 'Disc', feature: sketch([circle(1, 0, 0, R + 4), circle(2, -4, 0, hole)]) });
  await t.mutate('feature_add', { name: 'Body', feature: { type: 'extrude', sketch: 1, start: 0, length: 20, mode: 'new_body' } });
};

if (!process.env.AREAS_DOCUMENT) {
console.log('a triangle whose corner misses by 0.04 mm, over a hole');
await part();
await t.mutate('feature_add', { name: 'Triangle', feature: triangle() });
await settle(300);
await openIt(3);
let s = await now();
const A = Math.PI * hole * hole;
check('is closed once it’s opened, with the hole by itself', s.areas.length === 2 && near(Math.min(...s.areas.map((a) => a[1])), A, 1e-3), JSON.stringify(s.areas));
check('it’s said', /missed each other by 0\.04/.test(await said()), await said());
check('the right angle stays', s.data.constraints.some((c) => c.type === 'perpendicular'), '');
await shot('triangle');
await finish();
const outer = Math.max(...s.areas.map((a) => a[1]));
await page.click('.toolbar [data-command="extrude"]');
await page.waitForSelector('[data-testid=dialog]');
await settle(900);
await shot('extrude');
await page.click('[data-testid=dialog-ok]').catch(() => {});
await settle(700);
let v = (await t.state()).volume;
const body = (Math.PI * (R + 4) ** 2 - A) * 20;
check('extruded, the triangle leaves the hole open', v > body + 100 && near((v - body) / outer, Math.round((v - body) / outer), 1e-3), `${v - body} of ${outer}`);
await openIt(3);
const again = await now();
check('opened again, it’s as it was', JSON.stringify(again.areas) === JSON.stringify(s.areas) && !again.undo && again.areas.length === 2, JSON.stringify(again.areas));
await finish();

console.log('drawn by hand over the hole');
await part();
await t.mutate('feature_add', { name: 'Marks', feature: { ...sketch([circle(1, 14, 14, 0.5)]), plane: top } });
await settle(300);
await openIt(3);
check('nothing comes in for a hole that isn’t reached', rims(await now()) === 0);
await page.keyboard.press('g');
await clickSketch(-11, -8); await clickSketch(5, 8);
await page.keyboard.press('Escape');
await settle(400);
s = await now();
check('a rectangle leaves the hole as an area of its own', s.areas.length === 3 && s.areas.some((a) => near(a[1], A, 1e-3)) && rims(s) > 0, JSON.stringify(s.areas));
await shot('rectangle');
await page.evaluate(() => window.schmishape.session().undo()); await settle(400);
check('undone in one step', rims(await now()) === 0 && (await now()).areas.length === 1);
await page.evaluate(() => window.schmishape.session().redo()); await settle(400);
s = await now();
check('and done again', rims(s) > 0 && s.areas.length === 3);
await page.evaluate(() => { const x = window.schmishape.session(); x.selection[1](x.data.entities.filter((e) => e.type === 'projected').map((e) => String(e.id))); x.deleteSelection(); });
await settle(400);
await page.keyboard.press('g');
await clickSketch(8, -8); await clickSketch(12, -4);
s = await now();
check('its rim, once deleted, stays away', rims(s) === 0 && s.areas.length === 3, JSON.stringify(s.areas));
await page.keyboard.press('Escape');
await finish();

console.log('a sketch that’s used');
await part();
await t.mutate('feature_add', { name: 'Lid', feature: { ...sketch(rect(1, -10, -8, 14, 16)), plane: top } });
await t.mutate('feature_add', { name: 'Lid 1', feature: { type: 'extrude', sketch: 3, start: 0, length: 5, mode: 'add' } });
await settle(300);
v = (await t.state()).volume;
await openIt(3);
check('isn’t changed by opening it', rims(await now()) === 0 && !(await now()).undo);
await finish();
check('nor is what’s made from it', near((await t.state()).volume, v, 1e-9));
} else {
  console.log('the document given');
  await t.fresh();
  const d = JSON.parse(readFileSync(process.env.AREAS_DOCUMENT, 'utf8'));
  await t.mutate('document_open', { text: JSON.stringify(d) });
  await settle(1500);
  await openIt(d.features.at(-1).id);
  const s = await now();
  check('its last sketch is closed', s.areas.length > 0, JSON.stringify(s.areas));
  await page.evaluate(() => window.schmishape.normalTo?.(window.schmishape.session().plane)); await settle(700);
  await shot('document');
  await finish();
  await page.click('.toolbar [data-command="extrude"]'); await settle(1200);
  await shot('document-extrude');
}
await t.done();
