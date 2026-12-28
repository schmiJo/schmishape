// An added shape shows as a part of its own first, over the untouched model and in its color, and is joined after that.
// The check mark closes the dialog meanwhile. Usage: node scripts/smoke-joining.mjs <url> <screenshot folder>
import { box, circle, last, open, sketch } from './harness.mjs';

const t = await open('joining');
const { page, check, near, settle, state } = t;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
// Held on the window, as Chrome otherwise may lose a promise that's done already and says it was collected.
const add = (feature) => page.evaluate((f) => (window.__added = window.schmishape.mutate('feature_add', { feature: f }).then(() => {})), feature);
const text = (id) => page.evaluate((i) => document.querySelector(`[data-testid=${i}]`)?.textContent ?? null, id);
const extrude = async (id) => { await page.$eval(`[data-feature="${id}"]`, (e) => e.click()); await page.evaluate(() => { void window.schmishape.startFeature('extrude'); }); await until(() => !!document.querySelector('[data-testid=dialog]')); };
/** What the view draws over the model: its parts, triangles and reach upwards. */
const glass = () => page.evaluate(() => { const r = window.schmishape.view.renderer, d = r.mesh?.data; return { ghost: r.ghostPreview, parts: d?.parts.map((p) => p.name), triangles: d ? d.indices.length / 3 : 0, top: d?.max[2], whole: window.schmishape.mesh().parts.length }; });
const until = (f, ...a) => page.waitForFunction(f, { timeout: 15_000 }, ...a).then(() => true, () => false);
/** Holds up what joins, as a large part does, until it's let go. */
const hold = (fail = false) => page.evaluate((fail) => {
  const e = window.schmishape.engine, call = Object.getPrototypeOf(e).call;
  window.__held = 0;
  const gate = new Promise((r) => { window.__let = r; });
  e.call = async function (tool, args, ...rest) {
    if (/^feature_(add|edit)$/.test(tool) && args.feature?.mode === 'add') { window.__held++; await gate; if (fail) args = { ...args, feature: { ...args.feature, bodies: ['f99'] } }; }
    return call.call(this, tool, args, ...rest);
  };
}, fail);
const go = () => page.evaluate(() => { window.__let(); delete window.schmishape.engine.call; });
const held = () => until(() => window.__held > 0);
const ok = () => page.$eval('[data-testid=dialog-ok]', (e) => e.click());
const stored = () => page.evaluate(() => { for (const k of Object.keys(localStorage)) if (/^schmishape\.document(\.|$)/.test(k)) { const f = JSON.parse(localStorage.getItem(k)).features?.at(-1); if (f) return { type: f.type, mode: f.mode, bodies: f.bodies }; } return null; });
const start = async () => {
  await t.fresh();
  await add(box(60, 40, 10));
  await add(sketch([circle(1, 20, 20, 5)], { origin: [0, 0, 10] }));
};
const base = 24000, boss = (h) => base + Math.PI * 25 * h;

console.log('A finished sketch');
await start();
await settle(300);
/** The pieces of line the view draws sketches with. */
const lines = () => page.evaluate(() => window.schmishape.view.renderer.sketchLines?.count ?? 0);
check('its curves are drawn in the part', (await lines()) > 20, `${await lines()}`);
await page.evaluate(() => window.schmishape.mutate('feature_delete', { id: 2 }).then(() => {}));
await settle(300);
check('and gone with it', (await lines()) === 0, `${await lines()}`);

console.log('The shape first');
await start();
await hold();
await extrude(2);
check('it’s built as a part of its own, and joined after that', await held() && (await glass()).whole === 2, JSON.stringify(await glass()));
let g = await glass();
check('only what’s added is drawn over the model', g.ghost && g.parts.join() === 'f3' && Math.abs(g.top - 30) < 0.1, JSON.stringify(g));
check('and the list has no part more for it', (await page.$$('[data-body]')).length <= 1);
await t.shot('shape-first');
await wait(600);
let s = await stored();
check('it’s kept the way it’s meant', s === null || s.type !== 'extrude' || s.mode === 'add', JSON.stringify(s));
await go();
await settle(400);
g = await glass();
check('joined, only what’s added is still drawn', g.whole === 1 && g.parts.join() === 'f3', JSON.stringify(g));
check('and it’s one part', near((await state()).volume, boss(20)), `${(await state()).volume}`);
await t.type('length', '8');
check('a size typed goes through both', near((await state()).volume, boss(8)) && Math.abs((await glass()).top - 18) < 0.1, `${(await state()).volume}`);
await t.accept();
check('accepted, the whole model is on show', (await glass()).triangles > 0 && (await glass()).parts.join() === 'f1' && !(await glass()).ghost, JSON.stringify(await glass()));
check('and the feature is an Add', last(await state()).mode === 'add' && !last(await state()).bodies);

console.log('Closed while it’s joined');
await start();
await hold();
await extrude(2);
await held();
await ok();
check('the dialog closes straight away', await until(() => !document.querySelector('[data-testid=dialog]')));
check('the status says what’s joined', /Joining Extrude/.test((await text('status-joining')) ?? ''), await text('status-joining'));
await t.shot('joining');
await go();
check('it’s joined then', await until(() => window.schmishape.mesh().parts.length === 1 && !document.querySelector('[data-testid=status-joining]')) && near((await state()).volume, boss(20)));
check('and stays an Add', last(await state()).mode === 'add');
await page.evaluate(() => window.schmishape.variables.undo());
await settle(300);
check('one undo takes it back', (await state()).features?.length === 2 || near((await state()).volume, base), `${(await state()).volume}`);
await page.evaluate(() => window.schmishape.variables.redo());
await settle(300);
check('and redo brings it back joined', near((await state()).volume, boss(20)) && last(await state()).mode === 'add', JSON.stringify(last(await state())));

console.log('The next dialog waits for it');
await start();
await hold();
await extrude(2);
await held();
await ok();
await until(() => !document.querySelector('[data-testid=dialog]'));
await page.evaluate(() => { void window.schmishape.openDialog('fillet'); });
await wait(300);
check('it isn’t open while the last is joined', !(await page.$('[data-testid=dialog]')));
await go();
check('it opens after that', await until(() => !!document.querySelector('[data-testid=dialog]')));
await page.keyboard.press('Escape');
await settle(400);
check('and cancelled, the joined part is left', near((await state()).volume, boss(20)) && last(await state()).mode === 'add', JSON.stringify(last(await state())));

console.log('Joining that fails');
await start();
await hold(true);
await extrude(2);
await held();
await ok();
await until(() => !document.querySelector('[data-testid=dialog]'));
await go();
check('the dialog comes back and says why', await until(() => !!document.querySelector('[data-testid=dialog-error]')?.textContent), await text('dialog-error'));
await t.shot('failed');
await page.keyboard.press('Escape');
await settle(500);
check('cancelled, it’s left out', near((await state()).volume, base) && last(await state()).type !== 'extrude', JSON.stringify(last(await state())));

console.log('One that touches nothing');
await start();
await add(sketch([circle(1, 20, 20, 5)], { origin: [0, 0, 50] }));
await extrude(3);
await settle(500);
check('it stays a part of its own if the kernel leaves it one, and is listed then', (await glass()).whole === (await page.$$eval('[data-part]', (l) => l.length)) || (await glass()).whole === 1, JSON.stringify(await glass()));
await page.keyboard.press('Escape');
await settle(400);

console.log('Changed and cancelled meanwhile');
await start();
await hold();
await extrude(2);
await held();
await page.keyboard.press('Escape');
await go();
await settle(500);
check('Escape leaves nothing of it', near((await state()).volume, base) && last(await state()).type !== 'extrude' && !(await page.$('[data-testid=dialog]')), JSON.stringify(last(await state())));
await extrude(2);
await settle(400);
await t.type('length', '5');
await t.accept();
await t.edit(last(await state()).id);
await settle(500);
g = await glass();
check('opened again, only its own faces are over the model', g.ghost && g.triangles > 0 && g.triangles < 400 && Math.abs(g.top - 15) < 0.1, JSON.stringify(g));
await t.type('length', '6');
check('and it’s changed there too', near((await state()).volume, boss(6)), `${(await state()).volume}`);
await page.keyboard.press('Escape');
await settle(400);
check('cancelled, it’s as it was', near((await state()).volume, boss(5)) && last(await state()).mode === 'add');

console.log('Changed before the dialog has read the model');
/** Typed without waiting till all's quiet, which it isn't while it's held up. */
const typed = (v) => page.evaluate((x) => { window.schmishape.dialogSetValue('length', x); }, v);
/** Holds up what a dialog reads first, as a large model does, and notes what's built. */
const slowly = () => page.evaluate(() => {
  const e = window.schmishape.engine, call = Object.getPrototypeOf(e).call;
  window.__built = [];
  const gate = new Promise((r) => { window.__let = r; });
  e.call = async function (tool, args, ...rest) {
    if (/^feature_(add|edit)$/.test(tool)) window.__built.push(args.feature?.mode);
    if (tool === 'faces_list') await gate;
    return call.call(this, tool, args, ...rest);
  };
});
await start();
await slowly();
await extrude(2);
await typed('6');
await wait(300);
check('it waits for the model', (await page.evaluate(() => window.__built.length)) === 0);
// Let go, but still noted.
await page.evaluate(() => { window.__let(); });
await settle(600);
await go();
check('and the shape comes first, not the joined part', (await page.evaluate(() => window.__built[0])) === 'new_body' && near((await state()).volume, boss(6)), JSON.stringify(await page.evaluate(() => window.__built)));
await page.keyboard.press('Escape');
await settle(400);
await slowly();
await extrude(2);
await typed('6');
await page.keyboard.press('Escape');
await wait(200);
await page.evaluate(() => { window.__let(); });
await settle(500);
await go();
check('cancelled meanwhile nothing is built', (await page.evaluate(() => window.__built.length)) === 0 && near((await state()).volume, base) && !(await page.$('[data-testid=dialog]')), JSON.stringify(await page.evaluate(() => window.__built)));
await slowly();
await extrude(2);
await typed('6');
await ok();
await wait(200);
await go();
await settle(600);
check('accepted meanwhile it’s all there', !(await page.$('[data-testid=dialog]')) && near((await state()).volume, boss(6)) && last(await state()).mode === 'add', `${(await state()).volume}`);
await t.done();
