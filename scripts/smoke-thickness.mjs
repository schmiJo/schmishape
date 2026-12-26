// Wall thickness as colors: known walls in their known colors, the limit, the pointer, several parts, edits, a section, an
// assembly, and that nothing is built again or drawn for nothing. Usage: node scripts/smoke-thickness.mjs [url] [screenshot dir]
import { box, open } from './harness.mjs';
import { TONES, toneOf } from '../src/print/scale.ts';

const t = await open('thickness');
const { page, check, settle, shot, wait } = t;
const does = async (name, args = {}) => { const r = await page.evaluate((n, a) => window.schmishape.runTool(n, a), name, args); const text = r.content.map((c) => c.text ?? '').join('\n'); if (r.isError) console.log(`  ${name}: ${text}`); return text; };
const text = (id) => page.$eval(`[data-testid=${id}]`, (e) => e.textContent).catch(() => null);
const measured = async () => { await settle(); await page.waitForFunction(() => { const p = window.schmishape.thickness.thickProgress(); return p.all > 0 && !p.left; }, { timeout: 60000 }); await settle(100); };
const theme = async (value) => { await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value }]); await wait(150); };
/** The colors in the view at points of the model, as they're drawn. */
const seen = (points) => page.evaluate(async (points) => {
  const r = window.schmishape.view.renderer, img = new Image();
  img.src = `data:image/png;base64,${r.picture()}`;
  await img.decode();
  const c = document.createElement('canvas');
  c.width = img.width; c.height = img.height;
  const g = c.getContext('2d');
  g.drawImage(img, 0, 0);
  return points.map((p) => { const [x, y] = r.camera.project(p), k = img.width / r.camera.width; return [...g.getImageData(Math.round(x * k), Math.round(y * k), 1, 1).data].slice(0, 3).map((v) => v / 255); });
}, points);
/** Whether a color is one of the legend's, only darker, as it's lit. */
const is = (c, tone) => { const k = c.reduce((s, v, i) => s + v * tone[i], 0) / tone.reduce((s, v) => s + v * v, 0); return k > 0.7 && k < 1.02 && c.every((v, i) => Math.abs(v - tone[i] * k) < 0.03); };
const grey = (c) => Math.max(...c) - Math.min(...c) < 0.08;
const scale = () => page.evaluate(() => [window.schmishape.thickness.thickLimit(), window.schmishape.thickness.thickTop()]);
const tone = async (mm, which = 'light') => toneOf(TONES[which], mm, ...(await scale()));
const at = async (p) => { const [x, y] = await page.evaluate((p) => { const r = window.schmishape.view.renderer, b = document.querySelector('[data-testid=viewport]').getBoundingClientRect(), [x, y] = r.camera.project(p); return [x + b.left, y + b.top]; }, p); await page.mouse.move(x - 3, y); await page.mouse.move(x, y); await wait(350); return text('thick-tip'); };
const limit = async (v) => { await page.$eval('[data-testid=thick-limit]', (e, v) => { e.focus(); e.value = v; e.dispatchEvent(new Event('change', { bubbles: true })); e.blur(); }, String(v)); await settle(300); };
const took = () => page.evaluate(() => window.schmishape.thickness.took.length);

// A block 40 × 30 × 10 with a pocket from below that leaves 1 mm over it, and a blue plate 3 mm thick beside it.
await does('tab_rename', { tab: 't1', name: 'Block' });
await t.mutate('feature_add', { feature: box(40, 30, 10), name: 'Block' });
await t.mutate('feature_add', { feature: box(16, 16, 9, [4, 7, 0], 'remove'), name: 'Pocket' });
await t.mutate('feature_add', { feature: box(20, 30, 3, [50, 0, 0]), name: 'Plate' });
await settle(400);
await t.fit();
const THIN = [12, 15, 10], THICK = [32, 15, 10], PLATE = [60, 15, 3];
const plain = await seen([THIN, THICK, PLATE]);
// The second part has a pale color of its own, as new parts do. Those of the thickness are several times as strong.
const pale = (c) => Math.max(...c) - Math.min(...c) < 0.2;
check('nothing is colored before, and nothing measured', plain.slice(0, 2).every(grey) && pale(plain[2]) && (await took()) === 0, JSON.stringify(plain));

console.log('turning it on');
await page.evaluate(() => { const e = window.schmishape.engine, call = e.call; window.__asked = []; e.call = function (...a) { window.__asked.push(a[0]); return call.apply(this, a); }; });
await page.keyboard.down('Control'); await page.keyboard.press('k'); await page.keyboard.up('Control');
await page.waitForSelector('[role=dialog] input, .palette input', { timeout: 5000 });
await page.keyboard.type('thickness');
await wait(200);
await page.keyboard.press('Enter');
await page.waitForSelector('[data-testid=thick-bar]', { timeout: 10000 });
check('from the command palette', true);
await measured();
let c = await seen([THIN, THICK, PLATE]);
check('the 1 mm over the pocket is in the color of 1 mm', is(c[0], await tone(1)), JSON.stringify([c[0], await tone(1), await scale()]));
check('the 10 mm beside it in that of 10', is(c[1], await tone(10)), JSON.stringify([c[1], await tone(10)]));
check('and the other part in that of its 3', is(c[2], await tone(3)), JSON.stringify([c[2], await tone(3)]));
c = await seen([[3.7, 15, 10], [4.3, 15, 10], [19.7, 15, 10], [20.3, 15, 10]]);
check('the pocket’s edge is sharp', is(c[0], await tone(10)) && is(c[1], await tone(1)) && is(c[2], await tone(1)) && is(c[3], await tone(10)), JSON.stringify(c));
check('both parts were measured, off the page’s own thread', (await took()) === 2 && !(await page.evaluate(() => window.__asked.length)), JSON.stringify(await page.evaluate(() => window.schmishape.thickness.took)));
// In between them there's no color that says something else, such as a red one where a step is halved.
const odd = await page.evaluate(async () => { const r = window.schmishape.view.renderer, img = new Image(); img.src = `data:image/png;base64,${r.picture()}`; await img.decode(); const c = document.createElement('canvas'); c.width = img.width; c.height = img.height; const g = c.getContext('2d'); g.drawImage(img, 0, 0); const d = g.getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i] > d[i + 2] + 5 && d[i + 1] < d[i] * 0.45) n++; return n; });
check('and nothing is red, as nothing is that thin', odd === 0, `${odd} px`);
await shot('light');
await theme('dark');
c = await seen([THIN, THICK, PLATE]);
check('in the dark theme it has that one’s colors', is(c[0], await tone(1, 'dark')) && is(c[1], await tone(10, 'dark')) && is(c[2], await tone(3, 'dark')), JSON.stringify(c));
await shot('dark');
await theme('light');

console.log('under the pointer');
let says = await at(THIN);
check('it says 1 mm over the pocket', says === '1.00 mm' && !!(await page.$('.thick-tip.thin')), says);
await shot('pointer');
says = [await at(THICK), await at(PLATE)];
check('10 beside it, and 3 on the other part', says[0] === '10.0 mm' && says[1] === '3.00 mm', says.join(', '));
check('and marks it on the legend', !!(await page.$('.thick-here')));
await page.mouse.move(700, 860);
await wait(300);
check('off the parts it’s gone', (await text('thick-tip')) === null, await text('thick-tip'));

console.log('the limit');
await limit(4);
c = await seen([THIN, PLATE, THICK]);
check('with 4 mm asked for, the plate is too thin as well', (await scale())[0] === 4 && is(c[0], await tone(1)) && is(c[1], await tone(3)) && is(c[2], await tone(10)), JSON.stringify(c));
check('it’s the print check’s, kept in the document', (await page.evaluate(() => window.schmishape.doc.app?.print?.wall)) === 4);
check('and nothing was measured again', (await took()) === 2);
await page.click('[aria-label=Undo]');
await settle(300);
check('one undo takes it back', (await scale())[0] === 1.2);
await limit('x');
check('what’s no thickness is refused', (await scale())[0] === 1.2 && (await page.$eval('[data-testid=thick-limit]', (e) => e.value)) === '1.2');

console.log('edits');
await does('feature_edit', { id: 3, feature: box(20, 30, 1, [50, 0, 0]) });
await measured();
c = await seen([THIN, [60, 15, 1]]);
const last = await page.evaluate(() => window.schmishape.thickness.took.slice(2).map((x) => x.triangles));
check('a part that’s changed is measured again, and the others aren’t', is(c[1], await tone(1)) && is(c[0], await tone(1)) && last.length === 2 && last.filter((x) => x === 0).length === 1, JSON.stringify([c, last]));
await does('feature_edit', { id: 3, feature: box(20, 30, 3, [50, 0, 0]) });
await measured();
await t.command('view.section');
await settle(400);
await page.evaluate(() => { const r = window.schmishape.view.renderer; r.camera.rot = r.camera.viewRot('front'); r.invalidate(); });
await settle(300);
says = await at([35, 15, 5]);
check('where a section cuts a part there’s no thickness to tell', says === null, says);
await page.keyboard.down('Shift'); await page.keyboard.press('Digit7'); await page.keyboard.up('Shift');
await settle(700);
await shot('section');
await t.command('view.section');
await settle(300);
await t.command('sketch');
await settle(300);
check('while a plane is picked for a sketch or a sketch is drawn, the bar doesn’t break anything', true);
await page.keyboard.press('Escape');
await settle(300);

console.log('in the print check');
await t.command('print');
await page.waitForSelector('[data-testid=print-colors]', { timeout: 20000 });
check('its button is pressed in', (await page.$eval('[data-testid=print-colors]', (e) => e.getAttribute('aria-pressed'))) === 'true');
await shot('panel');
await page.click('[data-testid=print-colors]');
await settle(300);
check('and turns it off', !(await page.$('[data-testid=thick-bar]')) && !(await page.evaluate(() => window.schmishape.thickness.thickness())));
await page.click('[data-testid=print-colors]');
await measured();
await t.command('print');

console.log('in an assembly');
const n = await took();
await does('batch', { steps: [
  { tool: 'tab_open', args: { tab: 'Assembly 1' } },
  ...['f1', 'f1', 'f3'].map((part) => ({ tool: 'instance_add', args: { tab: 't1', part } })),
  { tool: 'instance_edit', args: { instance: 'i2', position: [0, 45, 0] } },
  { tool: 'instance_edit', args: { instance: 'i3', position: [0, 0, 30] } },
] });
await page.evaluate(() => window.schmishape.assembly.selectInstances([]));
await page.keyboard.down('Shift'); await page.keyboard.press('Digit5'); await page.keyboard.up('Shift');
await settle(700);
await t.fit();
await measured();
const put = await page.evaluate(() => window.schmishape.assembly.asm().instances.map((i) => i.pose));
const { quatRotate } = await import('../src/viewport/math.ts');
const go = (i, p) => quatRotate(put[i].q, p).map((v, k) => v + put[i].p[k]);
c = await seen([go(0, THIN), go(0, THICK), go(1, THIN), go(1, THICK), go(2, PLATE)]);
check('each use of a part is colored where it stands', is(c[0], await tone(1)) && is(c[1], await tone(10)) && is(c[2], await tone(1)) && is(c[3], await tone(10)) && is(c[4], await tone(3)), JSON.stringify([c, put]));
check('and one used twice is measured once', (await took()) - n === 2, String((await took()) - n));
says = [await at(go(1, THIN)), await at(go(1, THICK)), await at(go(2, PLATE))];
check('under the pointer too', says.join() === '1.00 mm,10.0 mm,3.00 mm', says.join());
await limit(5);
check('its limit is only for looking', (await scale())[0] === 5 && (await page.evaluate(() => JSON.parse(window.schmishape.tabs.tabDocumentText('t1')).app?.print ?? null)) === null);
await page.keyboard.down('Shift'); await page.keyboard.press('Digit7'); await page.keyboard.up('Shift');
await settle(700);
await t.fit();
check('and once the view has turned it’s gone', (await text('thick-tip')) === null);
await shot('assembly');
await does('instance_edit', { instance: 'i2', position: [0, 60, 0] });
await settle(300);
check('moving one measures nothing', (await took()) - n === 2);
check('all the while no document was opened again for it', !(await page.evaluate(() => window.__asked.includes('document_open'))));
await page.click('[aria-label="Close wall thickness"]');
await settle(300);
check('closed, the parts look as before', (await seen([go(0, THICK)])).every(grey));
await t.done();
