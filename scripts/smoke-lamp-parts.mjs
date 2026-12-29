// What got in the way of building a desk lamp by hand: errors in the kernel's words, dialogs that calculate or complain
// before anything is picked, edges a fillet takes along, places of the print check that can't be seen, a hole at the centre
// of a boss, and cut off names. Clicked as roughly as by hand: a few pixels beside what's meant.
// Usage: node scripts/smoke-lamp-parts.mjs <url> <screenshot folder>
import { box, open, rect, sketch } from './harness.mjs';
import { placeIn, plainWords } from '../src/store/kernelWords.ts';

const t = await open('lamp-parts');
const { check, near, page } = t;
const text = (id) => page.$eval(`[data-testid=${id}]`, (e) => e.textContent.trim()).catch(() => '');
const tip = () => page.$eval('[data-testid=dialog-ok]', (e) => e.dataset.tip ?? '').catch(() => '');
const add = (name, feature) => t.mutate('feature_add', { name, feature });
const said = async () => (await page.$$eval('[data-testid=dialog-error],.status-failed,.toast', (l) => l.map((e) => e.textContent))).join(' | ');
const steps = () => page.evaluate(() => window.schmishape.doc.features.length);
const cancel = async () => { await page.keyboard.press('Escape'); if (await page.$('[data-testid=dialog]')) await page.evaluate(() => window.schmishape.cancelDialog()); await t.settle(200); };
const pickTab = async (label) => { for (const b of await page.$$('[data-testid=dialog] .segment button, [data-testid=dialog] [role=radio], [data-testid=dialog] button')) if ((await b.evaluate((e) => e.textContent.trim())) === label) { await b.click(); await t.settle(300); return true; } return false; };
const RAW = /\bf\d+:|internal error|tessellation|near-degenerate|unsupported:|\bbody f\d/i;
const amberAt = (x, y, r) => page.evaluate(async (x, y, r) => {
  // The overlay is where marks are drawn that show through the part.
  const c = document.querySelector('canvas.overlay'), b = c.getBoundingClientRect(), k = c.width / b.width;
  if (!c.width || c.style.display === 'none') return 0;
  const d = c.getContext('2d').getImageData(Math.round((x - b.left - r) * k), Math.round((y - b.top - r) * k), Math.round(2 * r * k), Math.round(2 * r * k)).data;
  let n = 0;
  for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 120 && d[i] - d[i + 2] > 60) n++;
  return n;
}, x, y, r);

console.log('Words');
{
  const names = { 2: 'Bell', 14: 'Ear' }, w = (s) => plainWords(s, (id) => names[id]);
  const raw = [
    'Internal error: face 54 (plane): boundary crosses itself at tessellation resolution, at (40.1, -4, 34.5)',
    'Internal error: the result does not close: an edge is used by 1 faces',
    'Near-degenerate input: free-form surface and free-form surface intersect near a tangency',
    'something on the edge between f14:end and f2:side.1 went wrong',
    'the face f14:side.2 is a cylinder, not flat',
  ].map(w);
  check('no text of the kernel’s keeps its names or calls itself internal', raw.every((s) => !RAW.test(s)), raw.filter((s) => RAW.test(s)).join(' | '));
  check('features go by the names they have', /Ear/.test(raw[3]) && /Bell/.test(raw[3]) && /Ear/.test(raw[4]), raw[3]);
  check('a fault of the app is said to be one', /fault of the app/.test(raw[0]), raw[0]);
  check('the place is read from it', JSON.stringify(placeIn('at (40.1, -4, 34.5), on')) === '[40.1,-4,34.5]');
}
await add('Base', box(40, 30, 20));
await add('Wall', box(10, 30, 20, [0, 0, 20], 'add'));
await t.settle(300);
await t.fit();
await t.command('fillet');
await t.clickWorld(10, 15, 20);
await t.type('radius', '35');
let e = await text('dialog-error');
check('a fillet that doesn’t fit says so plainly', !!e && !RAW.test(e) && /between Base and Wall/.test(e) && /smaller/.test(e) && !/\(/.test(e), e);
await t.shot('fillet-error');
const place = await page.evaluate(() => window.schmishape.doc.steps.at(-1).error?.match(/\((-?[\d.]+), (-?[\d.]+), (-?[\d.]+)\)/)?.slice(1).map(Number) ?? null);
check('and the place is ringed in the view', !!place && (await amberAt(...(await t.toScreen(...place)), 15)) > 40, JSON.stringify(place));
check('it’s said once, not in the corner as well', (await page.$$('.status-failed')).length === 0);
await cancel();
const told = await page.evaluate((f) => window.schmishape.runTool('feature_add', { feature: f }).then((r) => r.content.map((c) => c.text ?? '').join('\n')), { type: 'fillet', edges: { between: ['f1:end', 'f2:side.1'] }, radius: 35 });
check('an AI still gets the names it can use', /f1:end/.test(told), told.slice(0, 300));

console.log('Edges that come along');
await t.fresh();
await add('Box', box(40, 30, 20));
await add('Corners', { type: 'fillet', edges: { parallel: [0, 0, 1] }, radius: 6 });
await t.settle(300);
await t.fit();
for (const id of ['fillet', 'chamfer']) {
  await t.command(id);
  const [x, y] = await t.toScreen(20, 0, 20);
  await t.clickAt(x + 2, y - 2);
  await t.settle(400);
  check(`${id}: one edge is picked, and it says seven more run on from it`, (await page.evaluate(() => window.schmishape.dialogValues.edges?.length)) === 1 && /7 edges running on smoothly/.test(await text('pick-also')), await text('pick-also'));
  await t.shot(`along-${id}`);
  await cancel();
  check(`${id}: nothing of it stays after Esc`, !(await page.$('[data-testid=pick-also]')));
}

console.log('Nothing before there’s something to go by');
for (const id of await page.$$eval('[data-command]', (l) => [...new Set(l.map((x) => x.dataset.command))])) {
  // A gear and an offset need nothing picked.
  if (/undo|redo|sketch$|import|export|save|open|new|measure|assembly|drawing|gear|offset/.test(id)) continue;
  const was = await steps();
  await page.evaluate((x) => window.schmishape.startFeature(x), id).catch(() => {});
  await t.settle(120);
  if (!(await page.$('[data-testid=dialog]'))) { await page.evaluate(() => document.querySelectorAll('.toast').forEach((x) => x.remove())); continue; }
  const wide = await page.$eval('.dialog-body', (b) => b.scrollWidth - b.clientWidth).catch(() => 0);
  const words = await said();
  check(`${id} waits and says for what`, (await steps()) === was && !words && !!(await tip()) && !/^Add/.test(await tip()) && wide <= 0, `${await tip()}${words ? ` | ${words}` : ''}${wide > 0 ? ` | ${wide} px too wide` : ''}`);
  await cancel();
}
await t.command('pattern-circular');
await t.clickWorld(20, 15, 20);
check('a part clicked is patterned', (await steps()) === 3 && !(await said()), `${await steps()} ${await said()}`);
await cancel();

console.log('Shell');
await t.command('shell');
await page.waitForSelector('[data-field=hollow]', { timeout: 3000 }).catch(() => {});
await page.$eval('[data-field=hollow]', (x) => x.click()).catch(() => {});
await t.settle(500);
check('Hollow closes it all round', (await steps()) === 3 && !(await said()), `${await steps()} ${await said()}`);
await t.accept();
const hollow = (await t.state()).features.at(-1);
check('and it’s kept with no face open', hollow.type === 'shell' && !hollow.open?.length, JSON.stringify(hollow));
await t.edit(hollow.id);
check('opened again it’s still hollow', await page.$eval('[data-field=hollow]', (x) => x.checked).catch(() => false));
await cancel();

console.log('Remove with nothing to cut from');
await t.fresh();
await add('Box', box(40, 30, 20));
await add('Sketch 1', sketch(rect(1, 10, 10, 8, 8), { origin: [0, 0, 20] }));
await t.settle(300);
await t.fit();
await t.command('extrude');
await t.clickWorld(14, 14, 20);
await pickTab('Remove');
const all = await page.evaluateHandle(() => [...document.querySelectorAll('[data-testid=dialog] label')].find((l) => /Remove from all/.test(l.textContent)));
await all.click();
await t.settle(500);
const parts = async () => (await t.state()).parts.length;
check('no part is made up of what would be removed', (await parts()) === 1, `${await parts()} parts`);
check('it asks for the part', /part/i.test(await tip()) && !(await said()), `${await tip()} ${await said()}`);
await t.shot('remove-nothing');
await cancel();

console.log('Volume');
// As with a part that takes long to measure, which is only measured once the dialog is closed.
await page.evaluate(() => {
  const kernel = Object.getPrototypeOf(window.schmishape.engine), call = kernel.call;
  window.__quick = () => { kernel.call = call; };
  kernel.call = async function (name, args) { if (name === 'mass_properties') await new Promise((r) => setTimeout(r, 300)); return call.call(this, name, args); };
});
await add('Another', box(5, 5, 5, [60, 0, 0]));
await t.settle(300);
await t.command('fillet');
const [ex, ey] = await t.toScreen(20, 0, 20);
await t.clickAt(ex + 1, ey - 2);
await page.waitForFunction(() => window.schmishape.doc.features.at(-1).type === 'fillet' && !window.schmishape.busy(), { timeout: 20_000 });
await t.wait(400);
const bar = await page.$eval('[data-testid=status]', (x) => x.textContent);
check('nothing stands for a volume that isn’t measured while a dialog is open', !bar.includes('…') && /65 × 30 × 20 mm/.test(bar), bar);
await t.shot('volume-open');
await t.accept();
const after = await page.$eval('[data-testid=volume]', (x) => x.textContent);
check('it’s there once the dialog is closed', /24,0\d\d\.\d+ mm³/.test(after), after);
await page.evaluate(() => window.__quick());

console.log('Hole at a boss’s centre');
await t.fresh();
await add('Plate', box(60, 40, 5));
await add('Boss', { type: 'solid', shape: 'cylinder', radius: 8, height: 12, mode: 'add', at: { origin: [37, 21, 0] } });
await t.settle(300);
await t.fit();
const hole = () => page.evaluate(() => JSON.parse(JSON.stringify(window.schmishape.doc.features.at(-1))));
const bored = () => page.evaluate(async () => JSON.parse((await window.schmishape.engine.call('faces_list')).text).find((f) => f.surface === 'cylinder' && f.radius < 7)?.axis?.point);
for (const [how, x, y] of [['its round face, off centre', 40, 18], ['its rim', 37 + 8 * Math.SQRT1_2, 21 - 8 * Math.SQRT1_2]]) {
  await t.command('hole');
  const [a, b] = await t.toScreen(x, y, 12);
  await t.clickAt(a + (how === 'its rim' ? 1 : 0), b + (how === 'its rim' ? 2 : 0));
  await t.settle(600);
  const h = await hole();
  check(`clicking ${how} drills at the centre`, h.type === 'hole' && !!h.points?.[0]?.axis_of && near((await bored())?.[0], 37) && near((await bored())?.[1], 21), JSON.stringify([h.type, h.plane, h.points, await said()]));
  check('and it’s listed as one', /Centre/.test(await page.$eval('[data-testid=dialog]', (x) => x.textContent)));
  await t.shot(`hole-${how.includes('rim') ? 'rim' : 'face'}`);
  if (how.includes('rim')) { await t.accept(); break; }
  await cancel();
}
check('the hole is cut', (await t.state()).steps.at(-1).state !== 'failed' && (await t.state()).volume < 60 * 40 * 5 + Math.PI * 64 * 7 - 10);
await t.command('hole');
await t.clickWorld(5, 5, 5);
await t.settle(500);
const placed = await page.evaluate(() => JSON.parse(JSON.stringify(window.schmishape.dialogValues.at)));
check('a flat face that isn’t round takes it right where it was clicked', placed.length === 1 && placed[0].at?.every((v) => Math.abs(v - 5) < 0.4), JSON.stringify(placed));
await cancel();

console.log('Print check');
await t.fresh();
// A bell: open below, with its ceiling inside. A line from its middle gets out at a slant, but most of it is hidden from there.
await add('Bell', { type: 'solid', shape: 'cylinder', radius: 20, height: 18, mode: 'new_body', at: { origin: [0, 0, 0] } });
await add('Inside', { type: 'solid', shape: 'cylinder', radius: 17, height: 15, mode: 'remove', at: { origin: [0, 0, 0] } });
await t.settle(300);
await t.fit();
await t.command('print');
await page.waitForSelector('[data-testid=print-panel][aria-busy=false]', { timeout: 60_000 });
await t.settle(300);
const row = await page.$('[data-testid=print-overhangs] .report-pair');
await row.click();
await t.settle(900);
const seen = await page.evaluate(() => {
  const r = window.schmishape.view.renderer, m = window.schmishape.mesh(), out = [];
  for (const [x, y] of [[0, 0], [10, 0], [-10, 0], [0, 10], [0, -10]]) { const [a, b] = r.camera.project([x, y, 15]); const h = r.pick(a, b); out.push(h && h.kind === 'face' ? m.faces?.[h.id]?.name ?? h.id : null); }
  return { back: r.camera.back(), out };
});
check('the ceiling inside a bell is looked at from where most of it shows', seen.out.filter((x) => x !== null && x === seen.out[0]).length >= 4 && seen.back[2] < -0.9, JSON.stringify(seen));
const mid = await t.toScreen(0, 0, 15);
check('and it’s ringed', (await amberAt(...mid, 40)) > 40, `${await amberAt(...mid, 40)}`);
await t.shot('print-ceiling');

console.log('Versions');
await page.evaluate(() => window.schmishape.assembly && window.schmishape.tabs.activateTab(window.schmishape.tabs.tabs()[0].id));
await page.click('[data-testid=print-panel] [aria-label^=Close]').catch(() => {});
const run = (name, args = {}) => page.evaluate((n, a) => window.schmishape.runTool(n, a).then((r) => r.content.map((c) => c.text ?? '').join('\n')), name, args);
await page.evaluate(() => window.schmishape.createVersion('Before', ''));
await page.evaluate(() => window.schmishape.tabs.createTab('assembly'));
await t.settle(500);
for (const [kind, size, length] of [['iso4762', 'M5', 20], ['iso4762', 'M5', 30], ['iso7089', 'M5']]) await run('standard_part_add', { kind, size, ...(length ? { length } : {}) });
await t.settle(500);
await page.evaluate(() => window.schmishape.createVersion('With screws', ''));
await page.click('[data-command=versions], [aria-label=Versions]').catch(() => {});
await page.waitForSelector('[data-testid=versions-panel]');
await page.$eval('[data-version="With screws"] .version-row', (x) => x.click());
await page.waitForSelector('[data-version="With screws"] .version-changes');
await t.settle(300);
const list = await page.$eval('[data-version="With screws"] .version-changes', (x) => x.innerText);
check('standard parts are told by name, without their sketches', /3 standard parts added: ISO 4762 M5×20/.test(list) && !/sketch|Shank|Tip/i.test(list), list.replace(/\n/g, ' | ').slice(0, 400));
const order = await page.$eval('[data-version="With screws"]', (v) => v.querySelector('[data-action=restore]').getBoundingClientRect().top - v.querySelector('.version-changes').getBoundingClientRect().top);
check('Restore and Branch come before the list', order < 0, `${order}`);
const foot = await page.$eval('.version-foot', (x) => x.textContent);
check('it says what goes into a file', /without its versions/.test(foot), foot);
await t.shot('versions');
await page.click('[aria-label="Close versions"]');

console.log('Variables');
await page.evaluate(() => window.schmishape.tabs.activateTab(window.schmishape.tabs.tabs()[0].id));
await t.settle(400);
await run('parameter_set', { name: 'arm_length', value: 140 });
await run('parameter_set', { name: 'the_width_of_the_whole_clamp_at_its_foot', value: 12 });
await t.settle(500);
const nameAt = async (n) => {
  const el = await page.waitForSelector(`[data-variable="${n}"] .variable-name`, { timeout: 5000 });
  const b = await el.boundingBox();
  await page.mouse.move(b.x + 15, b.y + 9);
  await t.wait(450);
  return page.$eval(`[data-variable="${n}"] .variable-name`, (x) => ({ cut: x.scrollWidth > x.clientWidth, tip: document.querySelector('.tooltip')?.textContent ?? '' }));
};
const short = await nameAt('arm_length');
check('a name with room beside it stays whole under the pointer', !short.cut, JSON.stringify(short));
await t.shot('variable');
await page.mouse.move(700, 500);
const long = await nameAt('the_width_of_the_whole_clamp_at_its_foot');
check('one without is said in full', /the_width_of_the_whole_clamp_at_its_foot/.test(long.tip), JSON.stringify(long));

await t.done();
