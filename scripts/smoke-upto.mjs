// While an early feature is edited only what's up to it is built, the rest follows once the dialog closes, and what comes
// out is what building all of it gives. Usage: node scripts/smoke-upto.mjs <url> <screenshot folder>
import { box, open } from './harness.mjs';

const t = await open('upto');
const { page, check, near, settle } = t;
const volume = () => page.evaluate(async () => JSON.parse((await window.schmishape.engine.call('bodies_list')).text).reduce((v, b) => v + b.volume, 0));
const add = (feature, position) => page.evaluate((f, at) => window.schmishape.mutate('feature_add', { feature: f, ...(at === undefined ? {} : { position: at }) }).then(() => {}), feature, position);
const states = () => page.evaluate(() => window.schmishape.doc.steps.map((s) => s.state));

await t.fresh();
await add(box(60, 40, 10));
await add({ type: 'fillet', edges: { on_face: 'f1:end' }, radius: 2 });
await add(box(20, 20, 30, [20, 10, 5], 'add'));
await add(box(10, 10, 60, [25, 15, -5], 'remove'));
await add(box(4, 4, 40, [2, 2, -5], 'remove'));
await settle(300);
const whole = await volume();

// Every call with how far it was to build, and which steps its answer says were built.
await page.evaluate(() => {
  const e = window.schmishape.engine, call = e.call;
  window.__calls = [];
  e.call = function (tool, args, ...rest) {
    const p = call.call(this, tool, args, ...rest), x = { tool, upto: args?.upto };
    window.__calls.push(x);
    p.then((r) => { try { x.states = JSON.parse(r.text.slice(r.text.indexOf('{'))).features?.map((f) => f.state); } catch { /* Not a build. */ } }, () => {});
    return p;
  };
});
const calls = () => page.evaluate(() => window.__calls.splice(0));
const later = (list) => list.filter((c) => c.tool !== 'document_show' && c.states?.slice(2).some((s) => s !== 'rolledback'));

console.log('editing the second of five');
await page.evaluate(() => window.schmishape.openDialog('fillet', 2));
await settle(400);
await calls();
for (const r of [2.5, 3, 3.5]) { await page.evaluate((v) => window.schmishape.dialogSetValue('radius', String(v)), r); await settle(400); }
let list = await calls();
const edits = list.filter((c) => c.tool === 'feature_edit');
check('each value is built up to there only', edits.length >= 3 && edits.every((c) => c.upto === 1), JSON.stringify(edits));
check('and nothing asked for meanwhile builds what comes after', later(list).length === 0, JSON.stringify(later(list)));
await t.accept();
await settle(500);
check('closing it builds the rest', (await states()).length === 5 && (await states()).every((s) => s === 'rebuilt' || s === 'reused'), JSON.stringify(await states()));
const quick = await volume();
const anew = await page.evaluate(async () => { const s = window.schmishape, text = (await s.engine.call('document_show')).text; await s.mutate('document_open', { text }); return JSON.parse((await s.engine.call('bodies_list')).text).reduce((v, b) => v + b.volume, 0); });
check('to the same as building it anew', quick === anew && !near(quick, whole), `${quick} ${anew}, before ${whole}`);

console.log('going back');
await page.evaluate(() => window.schmishape.openDialog('fillet', 2));
await settle(400);
await page.evaluate(() => window.schmishape.dialogSetValue('radius', '1'));
await settle(400);
await page.keyboard.press('Escape');
await settle(500);
check('cancelling leaves it as it was', (await volume()) === anew && (await states()).length === 5);

console.log('adding and deleting with the bar up');
await page.evaluate(() => window.schmishape.setRollback(1));
await settle(300);
await calls();
await add(box(5, 5, 5, [50, 30, 8], 'add'), 2);
await settle(300);
list = await calls();
check('a feature added there is built, and the bar goes past it', list.some((c) => c.tool === 'feature_add' && c.upto === 2) && await page.evaluate(() => window.schmishape.doc.rollback) === 2 && (await states())[2] !== 'rolledback', JSON.stringify([list.map((c) => [c.tool, c.upto]), await states()]));
const id = await page.evaluate(() => window.schmishape.doc.features[2].id);
await page.evaluate((i) => window.schmishape.mutate('feature_delete', { id: i }).then(() => {}), id);
await settle(300);
check('and deleted it goes back up', await page.evaluate(() => window.schmishape.doc.rollback) === 1);
await page.evaluate(() => window.schmishape.setRollback(null));
await settle(400);
check('with all of it as before', near(await volume(), anew, 1e-6), `${await volume()} ${anew}`);
await t.done();
