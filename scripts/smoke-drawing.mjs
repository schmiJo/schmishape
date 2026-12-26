// Drawing tabs: made from a Part Studio, laid out by the kernel, with views, sections and dimensions added, the sheet and
// title block changed, undo, following the model, one part or an assembly as the source, export, coming back after a
// reload, details, a parts list and balloons, auxiliary views and breaks, every kind of dimension, moving views and picking places on the sheet, and what
// dimensions are tied to, by Claude's tools. Usage: node scripts/smoke-drawing.mjs <url> <screenshot folder>
import puppeteer from 'puppeteer-core';
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { createServer } from 'node:net';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const url = process.argv[2] ?? 'http://localhost:5183/';
const out = process.argv[3] ?? '/tmp/schmishape-drawing';
mkdirSync(out, { recursive: true });

const browser = await puppeteer.launch({
  executablePath: process.env.CHROME ?? '/usr/bin/google-chrome',
  headless: 'new',
  args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
  defaultViewport: { width: 1440, height: 900 },
  // Not into the person's own downloads.
  downloadBehavior: { policy: 'allow', downloadPath: resolve(out, 'downloads') },
});
const page = await browser.newPage();
await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'light' }]);
const problems = [];
page.on('console', (m) => { if (m.type() === 'error') problems.push(`console: ${m.text()}`); });
page.on('pageerror', (e) => problems.push(`page: ${e.message}`));

let passed = 0;
const failures = [];
const check = (name, ok, detail = '') => {
  if (ok) { passed++; console.log(`  ok   ${name}${detail ? `  (${detail})` : ''}`); }
  else { failures.push(name); console.log(`  FAIL ${name}  ${detail}`); }
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const shot = (name) => page.screenshot({ path: `${out}/${name}.png` });
const settle = async (ms = 250) => { await wait(ms); await page.waitForFunction(() => !document.querySelector('.spinner')); await wait(60); };
/** Waits until the drawing isn't being laid out. */
const drawn = async () => { await wait(80); await page.waitForFunction(() => !window.schmishape.drawing.drawingBusy(), { timeout: 30000 }); await wait(60); };
const svg = () => page.evaluate(() => window.schmishape.drawing.rendered()?.svg ?? '');
const data = () => page.evaluate(() => JSON.parse(JSON.stringify(window.schmishape.drawing.drawingData())));
const error = () => page.evaluate(() => window.schmishape.drawing.drawingError());
const bar = () => page.$$eval('.tabbar .tab', (t) => t.map((x) => x.querySelector('.tab-name')?.textContent ?? ''));
const active = () => page.$$eval('.tabbar .tab.on .tab-name', (t) => t[0]?.textContent ?? null);
const clickTab = async (name) => {
  const b = await page.$$eval('.tabbar .tab', (t, n) => { const e = t.find((x) => x.querySelector('.tab-name')?.textContent === n); const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; }, name);
  await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
  await settle(400);
};
const insertTab = async (command) => {
  await page.$eval('[data-testid=tab-insert]', (e) => e.click());
  await wait(80);
  await page.$eval(`.menu [data-command="${command}"]`, (e) => e.click());
  await settle(500);
};
const menuItem = async (button, command) => {
  await page.$eval(`[data-testid=${button}]`, (e) => e.click());
  await wait(80);
  await page.$eval(`.menu [data-command="${command}"]`, (e) => e.click());
  await drawn();
};
const toasts = () => page.$$eval('.toast', (t) => t.map((x) => x.textContent));
const mutate = (tool, args) => page.evaluate((t, a) => window.schmishape.mutate(t, a).then((r) => r.text), tool, args);
const ctrl = async (key) => { await page.keyboard.down('Control'); await page.keyboard.press(key); await page.keyboard.up('Control'); await drawn(); };
const texts = (s) => [...s.matchAll(/<text[^>]*>([^<]*)<\/text>/g)].map((m) => m[1]);

await page.goto(url, { waitUntil: 'load' });
await page.waitForFunction(() => window.schmishape?.doc, { timeout: 20000 });
await page.evaluate(() => localStorage.clear());
await page.reload({ waitUntil: 'load' });
await page.waitForSelector('[data-testid=empty]', { timeout: 20000 });
await settle(400);

console.log('a plate with a hole');
await mutate('feature_add', { name: 'Plate', feature: { type: 'solid', shape: 'box', dx: 60, dy: 40, dz: 10 } });
await mutate('feature_add', { feature: { type: 'constrained_sketch', plane: { origin: [0, 0, 10] }, sketch: { format: 'coreshape-sketch', version: 1, entities: [{ id: 1, type: 'point', at: [30, 20] }, { id: 2, type: 'point', at: [10, 10] }], constraints: [] } } });
await mutate('feature_add', { feature: { type: 'hole', sketch: 2, points: ['1'], size: 'M6', end: 'through_all' } });
await settle(500);
check('the part is built', await page.evaluate(() => window.schmishape.doc.steps.every((s) => s.state !== 'failed')));

console.log('a drawing of it');
await insertTab('tab.drawing');
await page.waitForSelector('[data-testid=drawing-sheet]', { timeout: 30000 });
await drawn();
check('a Drawing tab opens beside the Part Studio', (await bar()).join() === 'Part Studio 1,Drawing 1,Assembly 1' && (await active()) === 'Drawing 1', (await bar()).join());
let d = await data();
check('it shows the Part Studio', d.source.tab === 't1' && !d.source.body);
check('with front, top, right and isometric views', d.drawing.views.map((v) => v.type).join() === 'front,top,right,iso');
check('on A3 in first-angle projection', d.drawing.sheet === 'A3' && d.drawing.projection === 'first_angle');
let s = await svg();
check('the kernel lays it out at a standard scale', /^\d+(\.\d+)?:\d+(\.\d+)?$/.test(await page.$eval('[data-testid=drawing-sheet]', (e) => e.dataset.scale)), await page.$eval('[data-testid=drawing-sheet]', (e) => e.dataset.scale));
check('with overall sizes', texts(s).includes('60') && texts(s).includes('40') && texts(s).includes('10'), texts(s).slice(0, 12).join('|'));
check('and the hole\'s diameter', texts(s).some((t) => t.includes('6.6')), texts(s).filter((t) => t.includes('⌀') || t.includes('Ø')).join('|'));
check('the title block names it', texts(s).includes('Part Studio 1'));
check('the sidebar lists its views', (await page.$$('[data-testid=drawing-views] [data-view]')).length === 4);
check('the modelling tools are gone', !(await page.$('[aria-label="Modelling tools"]')) && !!(await page.$('[aria-label="Drawing sheet tools"]')));
check('nothing went wrong', !(await error()), await error());
await shot('d01-drawing');

console.log('adding a view');
await menuItem('drawing-insert-view', 'drawing.view.back');
d = await data();
check('a back view is added', d.drawing.views.some((v) => v.type === 'back') && (await page.$$('[data-testid=drawing-views] [data-view]')).length === 5);

console.log('a section');
await page.$eval('[data-testid=drawing-section]', (e) => e.click());
await settle(300);
check('the section form opens', !!(await page.$('[data-testid=section-form]')));
const offset = await page.$eval('[data-testid=section-offset]', (e) => e.value);
check('through the middle of the part', Number(offset) === 20, offset);
check('lettered A', (await page.$eval('[data-testid=section-letter]', (e) => e.value)) === 'A');
await page.$eval('[data-testid=section-ok]', (e) => e.click());
await drawn();
d = await data();
const sec = d.drawing.views.find((v) => v.type === 'section');
check('a section view is added', !!sec && sec.letter === 'A' && sec.normal.join() === '0,-1,0', JSON.stringify(sec));
check('and tied to the hole it\'s cut through', sec.point.face === 'f3:bore.0', JSON.stringify(sec.point));
s = await svg();
check('labelled SECTION A-A', s.includes('SECTION A-A'));
check('the form closes', !(await page.$('[data-testid=section-form]')));
await page.$eval('[data-testid=drawing-section]', (e) => e.click());
await settle(300);
check('the next one would be B', (await page.$eval('[data-testid=section-letter]', (e) => e.value)) === 'B');
await page.$eval('[data-section-axis=top]', (e) => e.click());
await page.$eval('[data-testid=section-offset]', (e) => { e.value = '-99'; e.dispatchEvent(new Event('input', { bubbles: true })); });
await page.$eval('[data-testid=section-ok]', (e) => e.click());
await drawn();
check('a section that misses the part is refused', (await data()).drawing.views.filter((v) => v.type === 'section').length === 1 && (await toasts()).some((t) => /misses/.test(t)), (await toasts()).join('|'));
check('and the drawing is as it was', !(await error()) && (await svg()).includes('SECTION A-A'));
await page.$eval('[data-testid=section-form] .dialog-action:not(.ok)', (e) => e.click());
await settle(200);

console.log('a dimension between sketch points');
await page.$eval('[data-testid=drawing-dimension]', (e) => e.click());
await settle(300);
const top = (await data()).drawing.views.find((v) => v.type === 'top').id;
await page.select('[data-testid=dimension-view]', String(top));
const opts = await page.$$eval('[data-testid=dimension-a] option', (o) => o.map((x) => [x.value, x.textContent]));
check('the sketch points are offered', opts.some(([, t]) => /point 1/.test(t)) && opts.some(([, t]) => /point 2/.test(t)), opts.map((o) => o[1]).join('|'));
await page.select('[data-testid=dimension-a]', opts.find(([, t]) => /point 2$/.test(t))[0]);
await page.select('[data-testid=dimension-b]', opts.find(([, t]) => /point 1$/.test(t))[0]);
await page.$eval('[data-along=horizontal]', (e) => e.click());
await page.$eval('[data-testid=dimension-text]', (e) => { e.value = '<> to the hole'; e.dispatchEvent(new Event('input', { bubbles: true })); });
await page.$eval('[data-testid=dimension-ok]', (e) => e.click());
await drawn();
d = await data();
const dim = d.drawing.dimensions[0];
check('the dimension is kept with its points', !!dim && dim.view === top && dim.a.sketch === 2 && dim.a.point === '2' && dim.b.point === '1' && dim.along === 'horizontal', JSON.stringify(dim));
s = await svg();
check('it measures 20 across', texts(s).includes('20 to the hole'), texts(s).filter((t) => /hole/.test(t)).join('|'));
check('and is listed', (await page.$$('[data-testid=drawing-dimensions] [data-dimension]')).length === 1);

console.log('a diameter where there is no circle');
await page.$eval('[data-testid=drawing-dimension]', (e) => e.click());
await settle(300);
await page.$eval('[data-dimension-type=diameter]', (e) => e.click());
await wait(80);
const front = (await data()).drawing.views.find((v) => v.type === 'front').id;
await page.select('[data-testid=dimension-view]', String(front));
const nearOpts = await page.$$eval('[data-testid=dimension-near] option', (o) => o.map((x) => [x.value, x.textContent]));
await page.select('[data-testid=dimension-near]', nearOpts.find(([, t]) => /point 1$/.test(t))[0]);
await page.$eval('[data-testid=dimension-ok]', (e) => e.click());
await drawn();
check('is refused with the kernel\'s reason', (await data()).drawing.dimensions.length === 1 && (await toasts()).some((t) => /dimension can't be drawn/.test(t)), (await toasts()).slice(-1).join());
check('the form stays open to change it', !!(await page.$('[data-testid=dimension-form]')));
await page.select('[data-testid=dimension-view]', String(top));
await page.$eval('[data-testid=dimension-ok]', (e) => e.click());
await drawn();
check('in the top view it finds the hole', (await data()).drawing.dimensions.length === 2 && (await data()).drawing.dimensions[1].type === 'diameter');

console.log('the sheet');
await page.select('[data-testid=drawing-sheet-size]', 'A2');
await drawn();
check('A2 is 594 wide', (await page.evaluate(() => window.schmishape.drawing.rendered().width)) === 594);
await page.$$eval('[data-testid=drawing-projection] button', (b) => b[1].click());
await drawn();
check('third angle projection', (await data()).drawing.projection === 'third_angle');
await page.select('[data-testid=drawing-scale]', '0.5');
await drawn();
check('a scale of 1:2', (await page.$eval('[data-testid=drawing-sheet]', (e) => e.dataset.scale)) === '1:2' && texts(await svg()).includes('1:2'));
await page.$eval('[data-testid=drawing-auto]', (e) => e.click());
await drawn();
check('without automatic dimensions the overall sizes go', !texts(await svg()).includes('60'), texts(await svg()).slice(0, 20).join('|'));
await page.$eval('[data-testid=drawing-auto]', (e) => e.click());
await drawn();

console.log('the title block');
await page.$eval('[data-testid=drawing-title-toggle]', (e) => e.click());
await settle(200);
await page.$eval('[data-title-field=material]', (e) => { e.value = 'S235'; e.dispatchEvent(new Event('change', { bubbles: true })); });
await drawn();
check('the material is written in it', texts(await svg()).includes('S235'));
await ctrl('z');
check('undo takes it out', !texts(await svg()).includes('S235') && !(await data()).drawing.title.material);
await page.keyboard.down('Shift'); await ctrl('z'); await page.keyboard.up('Shift');
check('redo puts it back', texts(await svg()).includes('S235'));
await shot('d02-edited');

console.log('deleting a view takes its dimensions');
const back = (await data()).drawing.views.find((v) => v.type === 'back').id;
await page.$eval(`[data-view="${back}"] [aria-label^="Delete"]`, (e) => e.click());
await drawn();
check('the back view is gone', !(await data()).drawing.views.some((v) => v.type === 'back'));
await page.$eval(`[data-view="${top}"] [aria-label^="Delete"]`, (e) => e.click());
await drawn();
check('the top view goes with its dimensions', (await data()).drawing.dimensions.length === 0);
await ctrl('z');
check('and undo brings them back', (await data()).drawing.dimensions.length === 2);

console.log('it follows the model');
await clickTab('Part Studio 1');
// Another tab's model is opened again, which takes longer on a busy computer.
await page.waitForFunction(() => window.schmishape.doc.features.length === 3, { timeout: 15000 }).catch(() => {});
check('the Part Studio comes back as it was', await page.evaluate(() => window.schmishape.doc.features.length) === 3, `${await page.evaluate(() => window.schmishape.doc.features.length)} features`);
const plate = await page.evaluate(() => window.schmishape.doc.features[0].id);
await page.evaluate(async (id) => {
  await window.schmishape.mutate('feature_edit', { id, feature: { type: 'solid', shape: 'box', dx: 80, dy: 40, dz: 10 } });
}, plate);
await settle(500);
await clickTab('Drawing 1');
await drawn();
check('the drawing shows the new length', texts(await svg()).includes('80') && !texts(await svg()).includes('60'), texts(await svg()).slice(0, 12).join('|'));
check('and its own settings are kept', (await data()).drawing.sheet === 'A2' && (await data()).drawing.views.some((v) => v.type === 'section'));

console.log('one part');
await clickTab('Part Studio 1');
await mutate('feature_add', { name: 'Block', feature: { type: 'solid', shape: 'box', dx: 5, dy: 5, dz: 5, mode: 'new_body' } });
await settle(500);
await clickTab('Drawing 1');
await drawn();
await page.waitForFunction(() => document.querySelectorAll('[data-testid=drawing-part] option').length >= 3, { timeout: 20000 });
const partOpts = await page.$$eval('[data-testid=drawing-part] option', (o) => o.map((x) => [x.value, x.textContent]));
check('its parts are offered', partOpts.length === 3, partOpts.map((o) => o[1]).join('|'));
await page.select('[data-testid=drawing-part]', partOpts[1][0]);
await drawn();
await wait(300);
d = await data();
check('the drawing is of that part', d.source.body === partOpts[1][0] && !(await error()), await error());
check('the title block says which', texts(await svg()).includes(partOpts[1][1]) && !(await svg()).includes(' of Part Studio 1'), texts(await svg()).slice(-24).join('|'));
await page.select('[data-testid=drawing-part]', partOpts[2][0]);
await drawn();
const said = await page.$eval('[data-testid=drawing-notes]', (e) => e.textContent).catch(() => '');
check('a part the section misses says so, and the rest is drawn', /Section A-A: section A's plane misses the part/.test(said) && /Diameter of f3:bore\.0.*isn't on the part that's drawn/.test(said) && !(await error()) && texts(await svg()).includes('5'), said);
await page.select('[data-testid=drawing-part]', '');
await drawn();
const inLanguage = async (n) => { await page.$eval(`[data-testid=drawing-language] button:nth-child(${n})`, (e) => e.click()); await drawn(); return texts(await svg()); };
const german = await inLanguage(2), english = await inLanguage(1);
check('the sheet can be in German and back', german.some((x) => /^MA(SS|ß)STAB$/i.test(x)) && !german.includes('DRAWN BY') && english.includes('DRAWN BY'), german.join('|'));

console.log('export');
const exported = await page.evaluate(async () => {
  const out = {};
  for (const f of ['svg', 'pdf', 'dxf', 'png']) {
    const data = await window.schmishape.drawing.drawingFile(f).catch((e) => e.message);
    out[f] = /^(pdf|png)$/.test(f) && !data.includes(' ') ? atob(data).slice(0, 8) : data.slice(0, 40);
  }
  return out;
});
check('SVG', exported.svg.startsWith('<?xml') || exported.svg.startsWith('<svg'), exported.svg);
check('PDF', exported.pdf.startsWith('%PDF'), exported.pdf);
check('DXF', /SECTION/.test(exported.dxf), exported.dxf);
check('PNG', exported.png.slice(1, 4) === 'PNG', exported.png);
await page.$eval('[data-testid=drawing-export]', (e) => e.click());
await wait(80);
check('the export menu offers all four', (await page.$$eval('.menu [data-command^="drawing.export."]', (m) => m.length)) === 4);
await page.keyboard.press('Escape');

console.log('an assembly');
await page.evaluate(() => {
  const pose = { p: [100, 0, 0], q: [0, 0, 0, 1] };
  const a = { format: 'schmishape-assembly', version: 1, instances: [
    { id: 'i1', tab: 't1', body: 'f1', number: 1, name: null, pose: { p: [0, 0, 0], q: [0, 0, 0, 1] }, fixed: true, hidden: false },
    { id: 'i2', tab: 't1', body: 'f1', number: 2, name: null, pose, fixed: false, hidden: false },
  ], mates: [], next: 3 };
  localStorage.setItem('schmishape.assembly.t2', JSON.stringify(a));
});
await page.select('[data-testid=drawing-source]', 't2');
await drawn();
await wait(300);
check('it draws the assembly\'s parts where they are', !(await error()) && texts(await svg()).includes('180'), `${await error()} ${texts(await svg()).slice(0, 10).join('|')}`);
check('there\'s no part to pick', !(await page.$('[data-testid=drawing-part]')));
await page.select('[data-testid=drawing-source]', 't1');
await drawn();

console.log('after a reload');
await page.reload({ waitUntil: 'load' });
await page.waitForSelector('[data-testid=drawing-sheet]', { timeout: 30000 });
await drawn();
check('the drawing tab comes back open', (await active()) === 'Drawing 1');
d = await data();
check('with everything in it', d.drawing.sheet === 'A2' && d.drawing.dimensions.length === 2 && texts(await svg()).includes('S235'), `${d.drawing.sheet} ${d.drawing.dimensions.length} ${JSON.stringify(d.drawing.title)} ${await error()}`);

console.log('duplicate and delete');
await page.evaluate(() => window.schmishape.tabs.duplicateTab(window.schmishape.tabs.activeTabId()));
await drawn();
await settle(400);
check('a copy has the same drawing', (await active()) === 'Copy of Drawing 1' && (await data()).drawing.dimensions.length === 2);
await page.evaluate(() => window.schmishape.tabs.deleteTab(window.schmishape.tabs.activeTabId()));
await settle(500);
check('deleting it leaves the original', !(await bar()).includes('Copy of Drawing 1') && (await bar()).includes('Drawing 1'));

console.log('a deleted source');
await page.evaluate(() => window.schmishape.tabs.deleteTab('t1'));
await settle(500);
await clickTab('Drawing 1');
await drawn();
check('says so rather than failing', /deleted/.test((await error()) ?? ''), await error());
await shot('d03-deleted-source');

console.log('a long bar with a chamfered corner');
await page.evaluate(() => localStorage.clear());
await page.reload({ waitUntil: 'load' });
await page.waitForSelector('[data-testid=empty]', { timeout: 20000 });
await settle(400);
await mutate('feature_add', { name: 'Bar', feature: { type: 'solid', shape: 'box', dx: 200, dy: 40, dz: 20 } });
const rim = await page.evaluate(async () => JSON.parse((await window.schmishape.engine.call('edges_list')).text).find((e) => [e.start, e.end].every((p) => p[0] === 200 && p[2] === 20)).select);
await mutate('feature_add', { feature: { type: 'chamfer', edges: rim, distance: 10 } });
await settle(500);
check('it is built', await page.evaluate(() => window.schmishape.doc.features.length === 2 && window.schmishape.doc.steps.every((x) => x.state !== 'failed')));

// Where the views are comes from the engine. One built before it passed that on is stood in for here, with the same
// formulas, for views given their places.
const own = await page.evaluate(async () => {
  const kernel = Object.getPrototypeOf(window.schmishape.engine), real = kernel.drawing;
  const frames = { front: [[1, 0, 0], [0, 0, 1], [0, -1, 0]], top: [[1, 0, 0], [0, 1, 0], [0, 0, 1]] };
  const dot = (a, b) => a.reduce((n, x, k) => n + x * b[k], 0);
  const middle = [100, 20, 10], half = [100, 20, 10];
  window.standIn = (r, drawing) => {
    const [n, m] = r.scale.split(':').map(Number);
    return drawing.views.flatMap((v) => {
      const of = v.type === 'detail' ? drawing.views.find((x) => x.id === v.of) : v;
      if (!v.at || !frames[of?.type]) return [];
      const [right, up, toward] = frames[of.type], scale = (n / m) * (v.scale ?? (v.type === 'detail' ? 2 : 1));
      const center = v.type === 'detail' ? v.center : middle;
      const cuts = (v.breaks ?? []).map((b) => [dot(b.from, right), dot(b.to, right)].sort((a, b) => a - b));
      const w = v.type === 'detail' ? v.radius * scale : (Math.abs(dot(half, right)) * 2 * scale - cuts.reduce((t, [a, b]) => t + (b - a) * scale - 3, 0)) / 2;
      const h = v.type === 'detail' ? v.radius * scale : Math.abs(dot(half, up)) * scale;
      return [{ id: v.id, type: v.type, at: v.at, scale, center, right, up, toward, box: [[v.at[0] - w, v.at[1] - h], [v.at[0] + w, v.at[1] + h]],
        ...(cuts.length ? { across: { from: 0, to: 200, breaks: cuts }, upward: { from: 0, to: 20, breaks: [] }, break_gap: 3 } : {}), ...(v.type === 'detail' ? { circle: w } : {}) }];
    });
  };
  const has = !!(await real.call(window.schmishape.engine, { drawing: { views: [{ id: 1, type: 'front' }] }, doc: await window.schmishape.wholeText(window.schmishape.tabs.tabDocumentText('t1')) })).views;
  if (!has) kernel.drawing = async function (args) { const r = await real.call(this, args); return r.ok ? { ...r, views: window.standIn(r, args.drawing) } : r; };
  return has;
});
console.log(own ? '  the engine says where the views are' : '  this engine doesn\'t say where the views are, so the checks stand in for it');
await insertTab('tab.drawing');
await page.waitForSelector('[data-testid=drawing-sheet]', { timeout: 30000 });
await drawn();
const plain = { sheet: 'A2', scale: 1, views: [{ id: 1, type: 'front', at: [150, 350] }, { id: 2, type: 'top', at: [150, 270] }], dimensions: [] };
await page.evaluate((x) => window.schmishape.drawing.changeDrawing((v) => Object.assign(v.drawing, x)), plain);
await drawn();
check('two views in places of their own', !(await error()) && (await data()).drawing.views.length === 2, await error());
if (own) {
  const off = await page.evaluate(() => { const r = window.schmishape.drawing.rendered(), mine = window.standIn(r, window.schmishape.drawing.drawingData().drawing); return Math.max(...mine.flatMap((m) => { const v = r.views.find((x) => x.id === m.id); return ['at', 'center', 'right', 'up', 'toward', 'box'].flatMap((k) => m[k].flat().map((x, i) => Math.abs(x - v[k].flat()[i]))); })); });
  check('the engine puts them where its format says', off < 1e-6, String(off));
}

const type = (testid, value, event = 'input') => page.$eval(`[data-testid=${testid}]`, (e, v, n) => { e.value = v; e.dispatchEvent(new Event(n, { bubbles: true })); }, value, event);
const press = async (selector) => { await page.$eval(selector, (e) => e.click()); await wait(80); };
const add = async (testid) => { await press(`[data-testid=${testid}-ok]`); await drawn(); };
const open = async (name) => { await press(`[data-testid=drawing-${name}]`); await settle(300); };
const lastToast = async () => (await toasts()).slice(-1)[0] ?? '';
const viewsNow = async () => (await data()).drawing.views;
const undoes = async (name, was) => {
  const now = JSON.stringify((await data()).drawing);
  await ctrl('z');
  const before = JSON.stringify((await data()).drawing) === was;
  await page.keyboard.down('Shift'); await ctrl('z'); await page.keyboard.up('Shift');
  check(`${name} is one step to undo`, before && JSON.stringify((await data()).drawing) === now);
};
let was = JSON.stringify((await data()).drawing);

console.log('a detail');
await open('detail');
check('its form starts round the middle of the part', (await page.$eval('[data-testid=detail-center]', (e) => e.value)) === '100, 20, 10' && Number(await page.$eval('[data-testid=detail-radius]', (e) => e.value)) === 26, await page.$eval('[data-testid=detail-radius]', (e) => e.value));
await type('detail-center', '500, 0, 0');
await add('detail');
check('one past the part is refused with the kernel\'s reason', (await viewsNow()).length === 2 && /can't be drawn: its circle misses the part/.test(await lastToast()), await lastToast());
check('and its form stays open', !!(await page.$('[data-testid=detail-form]')));
await type('detail-center', '195, 20, 15');
await type('detail-radius', '8');
await add('detail');
const detail = (await viewsNow()).find((v) => v.type === 'detail');
check('it is added', !!detail && detail.of === 1 && detail.center.join() === '195,20,15' && detail.radius === 8 && detail.letter === 'A' && !(await page.$('[data-testid=detail-form]')), JSON.stringify(detail));
check('at twice the view\'s scale', texts(await svg()).includes('DETAIL A (2:1)'), texts(await svg()).join('|'));
check('and listed', (await page.$eval(`[data-view="${detail.id}"] .feature-name`, (e) => e.textContent)) === 'Detail A');
await undoes('a detail', was);
was = JSON.stringify((await data()).drawing);

console.log('an auxiliary view');
await open('auxiliary');
await type('auxiliary-angle', '45');
await add('auxiliary');
const aux = (await viewsNow()).find((v) => v.type === 'auxiliary');
check('it looks square to the chamfer', !!aux && aux.of === 1 && aux.normal.map((x) => x.toFixed(4)).join() === '0.7071,0.0000,0.7071' && aux.letter === 'B', JSON.stringify(aux));
check('and is labelled', texts(await svg()).includes('VIEW B'));
check('its hidden lines are off to start with', (await page.$eval(`[data-view="${aux.id}"] [aria-label^="Hidden"]`, (e) => e.getAttribute('aria-pressed'))) === 'false');
await undoes('an auxiliary view', was);

console.log('a break');
await open('break');
check('its form starts with the middle third', (await page.$eval('[data-testid=break-from]', (e) => e.value)) === '66.7' && (await page.$eval('[data-testid=break-to]', (e) => e.value)) === '133.3');
await type('break-to', '400');
await add('break');
check('one past the view is refused with the kernel\'s reason', !(await viewsNow())[0].breaks && /That break can't be made: it isn't between two places inside the view, which goes from x = 0 to 200/.test(await lastToast()), await lastToast());
await type('break-from', '40');
await type('break-to', '160');
was = JSON.stringify((await data()).drawing);
await add('break');
check('it is kept with its view', JSON.stringify((await viewsNow())[0].breaks) === JSON.stringify([{ along: 'horizontal', from: [40, 0, 0], to: [160, 0, 0] }]), JSON.stringify((await viewsNow())[0].breaks));
check('the length still reads 200', texts(await svg()).includes('200'));
check('and it is listed under the view', (await page.$eval('[data-break="1.0"] .feature-name', (e) => e.textContent)) === 'Break, x 40 to 160', await page.$eval('[data-break="1.0"] .feature-name', (e) => e.textContent));
await undoes('a break', was);
await shot('d04-detail-auxiliary-break');
await press('[data-break="1.0"] [aria-label^="Delete"]');
await drawn();
check('and comes out again', !(await viewsNow())[0].breaks && !(await page.$('[data-break]')));

console.log('angle, chamfer and ordinate dimensions');
const place = async (field, at) => { await page.select(`[data-testid=dimension-${field}]`, 'typed'); await wait(60); await type(`dimension-${field}-xyz`, at); await type(`dimension-${field}-xyz`, at, 'change'); await wait(60); };
const dims = async () => (await data()).drawing.dimensions;
await open('dimension');
await press('[data-dimension-type=angle]');
await press('[data-angle-between=lines]');
for (const [k, at] of [['a', '0, 0, 0'], ['a2', '200, 0, 0'], ['b', '0, 0, 20'], ['b2', '190, 0, 20']]) await place(k, at);
await add('dimension');
check('an angle between parallel lines is refused with the kernel\'s reason', (await dims()).length === 0 && /its two lines are parallel/.test(await lastToast()), await lastToast());
await press('[data-angle-between=corner]');
for (const [k, at] of [['vertex', '190, 0, 20'], ['a', '0, 0, 20'], ['b', '200, 0, 10']]) await place(k, at);
was = JSON.stringify((await data()).drawing);
await add('dimension');
check('an angle at a corner', (await dims())[0]?.type === 'angle' && !('a2' in (await dims())[0]) && texts(await svg()).includes('135°'), JSON.stringify(await dims()));
await undoes('an angle', was);
await open('dimension');
await press('[data-dimension-type=chamfer]');
await place('a', '190, 0, 20');
await place('b', '200, 0, 10');
await add('dimension');
check('a chamfer', (await dims())[1]?.type === 'chamfer' && !('edge' in (await dims())[1]) && texts(await svg()).includes('10 × 45°'), texts(await svg()).join('|'));
await open('dimension');
await press('[data-dimension-type=ordinate]');
await place('origin', '0, 0, 0');
check('an ordinate dimension needs a point', await page.$eval('[data-testid=dimension-ok]', (e) => e.disabled));
await place('point-0', '50, 0, 0');
await place('point-1', '190, 0, 20');
await type('dimension-offset', '-22');
await add('dimension');
const row = (await dims())[2], shownNow = texts(await svg());
check('ordinates, with a field for each next point', row?.type === 'ordinate' && row.points.length === 2 && row.along === 'horizontal' && row.offset === -22 && ['0', '50', '190'].every((t) => shownNow.includes(t)), JSON.stringify(row));
check('all are listed', (await page.$$eval('[data-dimension] .feature-name', (e) => e.map((x) => x.textContent))).map((t) => t.split(' ')[0]).join() === 'Angle,Chamfer,Ordinate,', (await page.$$eval('[data-dimension] .feature-name', (e) => e.map((x) => x.textContent))).join('|'));
await shot('d05-dimensions');

console.log('on the sheet');
await page.evaluate((x) => window.schmishape.drawing.changeDrawing((v) => Object.assign(v.drawing, x)), plain);
await drawn();
await page.$eval('[aria-label="Fit sheet"]', (e) => e.click());
await wait(100);
/** Where a place on the sheet is in the window. */
const onSheet = (x, y) => page.$eval('[data-testid=drawing-sheet]', (e, a, b) => { const r = e.getBoundingClientRect(), { width, height } = window.schmishape.drawing.rendered(); return [r.left + (a / width) * r.width, r.top + ((height - b) / height) * r.height]; }, x, y);
const drag = async (from, to) => { await page.mouse.move(...await onSheet(...from)); await page.mouse.down(); await page.mouse.move(...await onSheet((from[0] + to[0]) / 2, (from[1] + to[1]) / 2)); await page.mouse.move(...await onSheet(...to)); };
const clickSheet = async (x, y, off = [0, 0]) => { const [a, b] = await onSheet(x, y); await page.mouse.move(a + off[0], b + off[1]); await wait(30); await page.mouse.click(a + off[0], b + off[1]); await wait(250); };
was = JSON.stringify((await data()).drawing);
await drag([150, 350], [250, 320]);
check('a view being dragged shows where it goes', !!(await page.$('[data-testid=drawing-moving]')));
await shot('d06-moving');
await page.mouse.up();
await drawn();
let at = (await viewsNow())[0].at;
check('and goes there', Math.abs(at[0] - 250) < 1 && Math.abs(at[1] - 320) < 1, at.join());
await undoes('moving a view', was);
await drag([250, 320], [151, 352]);
await page.mouse.up();
await drawn();
check('it catches in line with the top view', (await viewsNow())[0].at[0] === 150, (await viewsNow())[0].at.join());
const paper = () => page.$eval('[data-testid=drawing-sheet]', (e) => e.getBoundingClientRect().left);
const left = await paper();
was = JSON.stringify((await data()).drawing);
await drag([400, 200], [380, 200]);
await page.mouse.up();
check('dragging the bare sheet moves the sheet only', (await paper()) < left - 5 && JSON.stringify((await data()).drawing) === was, `${left} ${await paper()}`);
await page.$eval('[data-view="1"]', (e) => e.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 60, clientY: 300 })));
await wait(80);
await press('.menu [data-command="drawing.view.unplace"]');
await drawn();
check('a moved view can go back in the layout', !(await viewsNow())[0].at);
await ctrl('z');

const y0 = (await viewsNow())[0].at[1];
await open('dimension');
check('the first point is waited for', (await page.$eval('[data-testid=dimension-a-pick]', (e) => e.getAttribute('aria-pressed'))) === 'true');
await clickSheet(50, y0 - 10, [4, 3]);
await clickSheet(240, y0 + 10, [-3, 4]);
await shot('d07-picked');
await add('dimension');
const picked = (await dims())[0];
check('two clicks near corners measure between them', !!picked && picked.view === 1 && picked.a.faces?.length > 1 && picked.b.faces?.length > 1 && texts(await svg()).includes('190'), JSON.stringify(picked));
await open('detail');
await press('[data-testid=detail-center-pick]');
await clickSheet(250, y0, [3, -3]);
check('a detail\'s center snaps to a corner', (await page.$eval('[data-testid=detail-center]', (e) => e.value)) === '200, 0, 10', await page.$eval('[data-testid=detail-center]', (e) => e.value));
await type('detail-radius', '12');
await add('detail');
check('and it is tied to that corner', (await viewsNow())[2]?.center.faces?.length === 3, JSON.stringify((await viewsNow())[2]));
await open('auxiliary');
await press('[data-testid=auxiliary-angle-pick]');
await clickSheet(245, y0 + 5);
check('a click on the chamfer turns an auxiliary view square to it', (await page.$eval('[data-testid=auxiliary-angle]', (e) => e.value)) === '45', await page.$eval('[data-testid=auxiliary-angle]', (e) => e.value));
await add('auxiliary');
await open('break');
await press('[data-testid=break-from-pick]');
await clickSheet(90, y0 + 3);
await clickSheet(200, y0 + 3);
const ends = [await page.$eval('[data-testid=break-from]', (e) => Number(e.value)), await page.$eval('[data-testid=break-to]', (e) => Number(e.value))];
check('a break\'s two places are picked one after the other', Math.abs(ends[0] - 40) < 1 && Math.abs(ends[1] - 150) < 1, ends.join());
await add('break');
await open('dimension');
await clickSheet(150 + 100 - 53.5, y0 - 10, [2, 2]);
check('and past a break a click still finds its corner', /200, 0, 0/.test(await page.$eval('[data-testid=dimension-a]', (e) => e.selectedOptions[0].textContent)), await page.$eval('[data-testid=dimension-a]', (e) => e.selectedOptions[0].textContent));
const below = () => page.$eval('[data-testid=dimension-offset]', (e) => e.getBoundingClientRect().top);
const stood = await below();
await clickSheet(150, y0 + 3);
check('a place picked where there is no corner moves no field', (await below()) === stood && /^\(/.test(await page.$eval('[data-testid=dimension-b]', (e) => e.selectedOptions[0].textContent)), `${stood} ${await below()} ${await page.$eval('[data-testid=dimension-b]', (e) => e.selectedOptions[0].textContent)}`);
const refused = async (at) => { await place('b', at); return [await page.$eval('[data-testid=dimension-ok]', (e) => e.disabled), await page.$eval('[data-testid=dimension-b-wrong]', (e) => e.textContent).catch(() => '')]; };
let no = await refused('18');
check('a number that is no place is refused', no[0] && /three numbers/.test(no[1]), no.join());
no = await refused('500, 0, 0');
check('so is a place outside the part', no[0] && /outside the part/.test(no[1]), no.join());
no = await refused('0, 0, 0');
check('and one on it goes in', !no[0] && !no[1], no.join());
await page.keyboard.press('Escape');
await wait(100);
check('Esc closes the form', !(await page.$('[data-testid=dimension-form]')));
await shot('d08-from-the-sheet');

console.log('what follows and what goes along');
await clickTab('Part Studio 1');
const bar1 = await page.evaluate(() => window.schmishape.doc.features[0].id);
await mutate('feature_edit', { id: bar1, feature: { type: 'solid', shape: 'box', dx: 220, dy: 40, dz: 20 } });
await settle(500);
await clickTab('Drawing 1');
await drawn();
check('a dimension between picked corners follows the part', texts(await svg()).includes('210') && !texts(await svg()).includes('190'), texts(await svg()).join('|'));
await press('[data-view="1"] [aria-label^="Delete"]');
await drawn();
check('deleting a view takes its detail, auxiliary view and dimensions', (await viewsNow()).map((v) => v.type).join() === 'top' && (await dims()).length === 0, JSON.stringify((await data()).drawing));
await press('[data-view="2"] [aria-label^="Delete"]');
check('but not the last one', (await viewsNow()).length === 1);

console.log('what follows the model and what says it doesn\'t');
// Claude's tools, over the bridge as Claude Code calls them, on a block with a fillet along one edge, two M4 holes in its
// top and a bore through it with a rounded mouth.
const port = await new Promise((done) => { const s = createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => done(p)); }); });
const bridge = spawn(process.execPath, [join(dirname(fileURLToPath(import.meta.url)), 'claude-bridge.mjs')], { env: { ...process.env, SCHMISHAPE_PORT: String(port) }, stdio: ['pipe', 'pipe', 'inherit'] });
const asked = new Map();
let calls = 1, rest = '';
bridge.stdout.setEncoding('utf8').on('data', (x) => {
  const lines = (rest + x).split('\n');
  rest = lines.pop();
  for (const l of lines) { const m = JSON.parse(l); asked.get(m.id)?.(m.result); asked.delete(m.id); }
});
const rpc = (method, params) => new Promise((done) => { const id = calls++; asked.set(id, done); bridge.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`); });
const tool = async (name, args = {}) => {
  const r = await rpc('tools/call', { name, arguments: args }), text = r.content.map((c) => c.text ?? '').join('\n');
  let json = null;
  try { json = JSON.parse(text); } catch { /* Words, not data. */ }
  return { ok: !r.isError, text, json };
};
await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } });
await page.evaluate((p) => { localStorage.clear(); localStorage.setItem('schmishape.claude-port', String(p)); localStorage.setItem('schmishape.claude', 'on'); }, port);
await page.reload({ waitUntil: 'load' });
await page.waitForFunction(() => document.querySelector('[data-testid=status-claude].on'), { timeout: 20000 });
await settle(400);
const bore = (r) => ({ type: 'constrained_sketch', plane: { origin: [0, 0, 0], z: [0, 1, 0], x: [1, 0, 0] }, sketch: { format: 'coreshape-sketch', version: 1, entities: [{ id: 1, type: 'circle', center: [40, -34], radius: r }], constraints: [] } });
const edge = (a, b) => page.evaluate(async (x, y) => JSON.parse((await window.schmishape.engine.call('edges_list')).text).find((e) => e.name.includes(x) && e.name.includes(y)).select, a, b);
await mutate('feature_add', { name: 'Block', feature: { type: 'solid', shape: 'box', dx: 80, dy: 30, dz: 60 } });
await mutate('feature_add', { feature: bore(11) });
await mutate('feature_add', { name: 'Bore', feature: { type: 'extrude', sketch: 2, mode: 'remove', end: 'through_all' } });
await mutate('feature_add', { feature: { type: 'constrained_sketch', plane: { origin: [0, 0, 60] }, sketch: { format: 'coreshape-sketch', version: 1, entities: [{ id: 1, type: 'point', at: [10, 8] }, { id: 2, type: 'point', at: [70, 8] }], constraints: [] } } });
await mutate('feature_add', { feature: { type: 'hole', sketch: 4, points: ['1', '2'], size: 'M4', end: 'blind', depth: 10 } });
await mutate('feature_add', { feature: { type: 'fillet', edges: await edge('f1:side.1', 'f1:side.2'), radius: 6 } });
await mutate('feature_add', { feature: { type: 'fillet', edges: await edge('f1:side.0', 'f3:side.1'), radius: 2 } });
await settle(500);
check('the block is built', await page.evaluate(() => window.schmishape.doc.features.length === 7 && window.schmishape.doc.steps.every((x) => x.state !== 'failed')));
await tool('part_look', { body: 'f1', name: 'Bearing block', material: 'Steel' });
const studio = (await tool('tabs_list')).json.tabs[0].id;
await tool('tab_new', { kind: 'drawing', of: studio });
await drawn();
const V = { front: 1, top: 2, cut: 3 };
await tool('drawing_edit', { sheet: 'A2', scale: 1, auto_dimensions: false, views: [{ id: V.front, type: 'front', at: [120, 330] }, { id: V.top, type: 'top', at: [120, 200] }, { id: V.cut, type: 'section', point: [40, 0, 0], normal: [1, 0, 0], letter: 'A', at: [320, 330] }] });

const kept = async () => JSON.stringify((await data()).drawing);
const blank = await kept();
for (const [what, dimension, why] of [
  ['a face where a point goes', { view: 1, type: 'diameter', near: 'f3:side.1' }, /dimensions\[0\]\.near is "f3:side\.1".*\[x, y, z\]/],
  ['a place of two numbers', { view: 1, type: 'distance', a: [0, 0, 0], b: [1, 2] }, /dimensions\[0\]\.b is \[1,2\].*three numbers/],
  ['a view that isn\'t there', { view: 77, type: 'distance', a: [0, 0, 0], b: [80, 0, 0] }, /dimensions\[0\]\.view is 77.*1, 2, 3/],
  ['a field there is none of', { view: 1, type: 'distance', from: [0, 0, 0], a: [0, 0, 0], b: [80, 0, 0] }, /dimensions\[0\]\.from/],
  ['a point 500 mm off', { view: 1, type: 'distance', a: [0, 0, 0], b: [580, 0, 0] }, /dimensions\[0\]\.b: \(580, 0, 0\) is 500 mm from anything/],
  ['a circle nowhere near', { view: 2, type: 'diameter', near: [40, 0, 60] }, /dimensions\[0\]\.near: .* mm from any circle/],
  ['a corner whose faces don\'t meet', { view: 1, type: 'distance', a: [0, 0, 0], b: { faces: ['f1:start', 'f1:end'] } }, /dimensions\[0\]/],
]) {
  const r = await tool('drawing_edit', { dimensions: [dimension] });
  check(`${what} is refused, and says so`, !r.ok && why.test(r.text) && (await kept()) === blank, r.text.slice(0, 220));
}
const noView = await tool('drawing_edit', { views: [{ type: 'front' }, { type: 'section', normal: 'x' }] });
check('a view with a wrong field is too', !noView.ok && /views\[1\]\.normal is "x"/.test(noView.text) && (await kept()) === blank, noView.text);

const given = await tool('drawing_edit', { dimensions: [
  { view: V.cut, type: 'distance', a: [40, 1, 45], b: [40, 1, 23], along: 'vertical', offset: -40 },
  { view: V.front, type: 'distance', a: [0, 0, 0], b: [80, 0, 0], along: 'horizontal', offset: -10 },
  { view: V.top, type: 'diameter', near: [10, 8, 60], text: '2x M4' },
  { view: V.top, type: 'radius', near: [78.24, 28.24, 60] },
  { view: V.front, type: 'distance', a: [0, 0, 0], b: [40, 0, 34], along: 'vertical', offset: 30 },
  { view: V.front, type: 'diameter', near: [53, 0, 34] },
] });
const now = async () => (await tool('drawing_show')).json;
let list = given.json?.dimensions ?? [];
check('dimensions are taken', given.ok && list.length === 6, given.text.slice(0, 300));
check('each says what it measures', list.map((x) => x.value).join() === '22,80,4.5,6,34,26', list.map((x) => x.value).join());
check('a place on a corner is kept by its faces', list[1]?.b.faces?.length === 3 && list[1].follows === undefined, JSON.stringify(list[1]));
check('one in the middle of a hole by the sketch it was made from, or for a diameter by its face', list[4]?.b.sketch === 2 && list[4].b.point === '1.center' && list[2]?.near.face === 'f5:bore.0', JSON.stringify([list[4], list[2]]));
check('what can\'t be tied is marked, and the notes say so', list[0]?.follows === false && [1, 2, 4].every((i) => list[i]?.follows === undefined) && /its point a, \(40, 1, 45\), is a fixed place/.test(given.json.notes.join()), given.json?.notes.join(' | '));
const loose = list.filter((x) => x.follows === false).length;
check('in the list and on the sheet too', loose > 0 && (await page.$$('.drawing-row.loose')).length === loose && (await page.$$('[data-testid=drawing-fixed]')).length >= 2, `${(await page.$$('.drawing-row.loose')).length} ${(await page.$$('[data-testid=drawing-fixed]')).length}`);
check('but nothing on it says check while it\'s right', !texts(await svg()).some((x) => /check|\n/.test(x)), texts(await svg()).join('|'));
await shot('d09-tied');
const back2 = await tool('drawing_edit', { dimensions: list });
check('given back as they were shown they stay as they were', back2.ok && JSON.stringify(back2.json.dimensions) === JSON.stringify(list), back2.text.slice(0, 300));

check('an empty title block says what the part is called and made of', texts(await svg()).includes('Bearing block') && texts(await svg()).includes('Steel') && !(await data()).drawing.title.material && given.json.title_filled_in?.material === 'Steel', JSON.stringify(given.json.title_filled_in));
await tool('drawing_edit', { title: { material: 'S235' } });
check('but not over what\'s written there', texts(await svg()).includes('S235') && !texts(await svg()).includes('Steel') && texts(await svg()).includes('Bearing block'), texts(await svg()).slice(-24).join('|'));

/** Changes the part, and gives the drawing as it is then. */
const after = async (id, feature) => { await tool('tab_open', { tab: studio }); await mutate('feature_edit', { id, feature }); await settle(500); await clickTab('Drawing 1'); await drawn(); return now(); };
let s2 = await after(2, bore(14));
list = s2.dimensions;
check('a bigger bore: a distance between fixed places is marked, on the sheet and in the notes', list[0].follows === false && texts(await svg()).includes('22 (check)') && !texts(await svg()).includes('22') && s2.notes.some((x) => x.startsWith(`dimension ${list[0].id}: `) && /isn't on the model/.test(x)), `${texts(await svg()).join('|')} ${s2.notes.join(' | ')}`);
check('one to the bore\'s middle still measures that', list[4].value === 34 && list[4].follows === undefined, JSON.stringify(list[4]));
const file = await page.evaluate(() => window.schmishape.drawing.drawingFile('svg'));
check('a file of it has the marks, and nothing private', texts(file).includes('22 (check)') && !/[\ue000-\uf8ff]/.test(file) && !/[\ue000-\uf8ff]/.test(await svg()));
await shot('d10-marked');
s2 = await after(1, { type: 'solid', shape: 'box', dx: 100, dy: 30, dz: 60 });
check('a longer block: what\'s tied to its corners and holes follows', s2.dimensions[1].value === 100 && s2.dimensions[2].value === 4.5 && [1, 2].every((i) => s2.dimensions[i].follows === undefined), JSON.stringify(s2.dimensions.map((x) => [x.value, x.follows])));
await tool('tab_open', { tab: studio });
await mutate('feature_suppress', { id: 6, suppressed: true });
await settle(500);
await clickTab('Drawing 1');
await drawn();
s2 = await now();
check('a radius whose fillet is gone never says another one\'s without a mark', !texts(await svg()).some((x) => /^R[\d.]+$/.test(x)) && s2.dimensions[3].follows === false && s2.notes.some((x) => x.startsWith(`dimension ${s2.dimensions[3].id}: `)), `${texts(await svg()).filter((x) => /^R/.test(x)).join('|')} ${s2.notes.join(' | ')}`);

console.log('a drawing from an old file with wrong things in it');
await page.evaluate(() => {
  const tab = window.schmishape.tabs.activeTabId(), key = `schmishape.drawing.${tab}`;
  window.schmishape.drawing.setDrawingData((v) => { const x = JSON.parse(JSON.stringify(v)); x.drawing.dimensions = [{ id: 90, view: 1, type: 'diameter', near: 'f7:side.1' }, { id: 91, view: 1, type: 'distance', a: { faces: 'x' }, b: 5 }, { id: 92, view: 1, type: 'distance', a: [0, 0, 0], b: [100, 0, 0], along: 'horizontal' }]; x.drawing.views.push({ id: 93, type: 'nonsense', breaks: 'no' }); return x; });
  localStorage.setItem(key, JSON.stringify(window.schmishape.drawing.drawingData()));
});
await page.reload({ waitUntil: 'load' });
await page.waitForSelector('[data-testid=drawing-sheet]', { timeout: 30000 }).catch(() => {});
await wait(500);
const rows = () => page.$$eval('[data-dimension], [data-view]', (r) => r.map((x) => x.textContent));
check('it opens', !!(await page.$('[data-testid=drawing-sheet]')) && !/schmishape stopped/.test(await page.evaluate(() => document.body.innerText)), (await page.evaluate(() => document.body.innerText)).slice(0, 120));
check('with what can\'t be read marked', (await rows()).filter((x) => /can't be read/.test(x)).length === 3 && texts(await svg()).some((x) => /^100/.test(x)), (await rows()).join('|'));
await shot('d11-old-file');
if (await page.$('[data-dimension="90"]')) for (const x of ['[data-dimension="90"]', '[data-dimension="91"]', '[data-view="93"]']) { await press(`${x} [aria-label^="Delete"]`); await drawn(); }
check('and it can be deleted', !(await rows()).some((x) => /can't be read/.test(x)) && (await rows()).length === 4, (await rows()).join('|'));
console.log('faces and edges as a dimension\'s points');
// An engine from before it took them is stood in for, so that what's kept can be checked. What it measures then can't be.
await page.reload({ waitUntil: 'load' });
await page.waitForFunction(() => document.querySelector('[data-testid=status-claude].on') && window.schmishape.drawing.rendered(), { timeout: 30000 });
const takesFaces = await page.evaluate(async () => {
  const kernel = Object.getPrototypeOf(window.schmishape.engine), { call, drawing } = kernel;
  const guide = (await call.call(window.schmishape.engine, 'format_guide')).text;
  if (/"face":/.test(/\n## Drawings\n[^]*?(?=\n## |$)/.exec(guide)[0])) return true;
  kernel.call = async function (name, args) { const r = await call.call(this, name, args); return name === 'format_guide' ? { ...r, text: r.text.replace('\n## Drawings\n', '\n## Drawings\n{"face": "f1:end"}\n') } : r; };
  const at = { 'f1:side.3': [0, 0, 0], 'f1:side.1': [100, 0, 0], 'f5:bore.0': [10, 8, 60] };
  const place = (x) => (x?.edge ? [56, 0, 34] : x?.face ? at[x.face] ?? x : x);
  kernel.drawing = function (args) {
    const dimensions = args.drawing.dimensions.map((d) => (d.near?.face === 'f3:side.1' ? { ...d, type: 'distance', a: [40, 30, 48], b: [40, 30, 20] } : Object.fromEntries(Object.entries(d).map(([k, v]) => [k, place(v)]))));
    return drawing.call(this, { ...args, drawing: { ...args.drawing, dimensions } });
  };
  return false;
});
console.log(takesFaces ? '  the engine takes them' : '  this engine doesn\'t take them, so it\'s stood in for');
const whole = await tool('drawing_edit', { dimensions: [
  { view: V.cut, type: 'diameter', near: [40, 10, 48] },
  { view: V.top, type: 'diameter', near: [10, 8, 60] },
  { view: V.front, type: 'distance', a: [0, 0, 20], b: [100, 0, 20], along: 'horizontal', offset: -10 },
  { view: V.front, type: 'diameter', near: [56, 0, 34] },
  { view: V.cut, type: 'diameter', near: { face: 'f3:side.1' }, offset: -10 },
] });
const tied = whole.json?.dimensions ?? [];
check('a click on a bore\'s edge in a section means the bore', whole.ok && tied[0].near.face === 'f3:side.1', whole.ok ? JSON.stringify(tied[0]) : whole.text.slice(0, 300));
check('a diameter at a hole\'s middle is kept by its face', tied[1]?.near.face === 'f5:bore.0', JSON.stringify(tied[1]));
check('a distance between two sides is kept by both', tied[2]?.a.face === 'f1:side.3' && tied[2].b.face === 'f1:side.1' && tied[2].value === 100, JSON.stringify(tied[2]));
check('a circle on no cylinder is kept by its edge', !!tied[3]?.near.edge, JSON.stringify(tied[3]));
check('none of them is marked, and each is listed', tied.length === 5 && tied.every((x) => x.follows === undefined) && (await page.$$('.drawing-row.loose')).length === 0 && (await rows()).some((x) => /Diameter of f3:side\.1 · Section A-A/.test(x)), (await rows()).join('|').replace(/\s+/g, ' '));
if (takesFaces) check('and they measure what they name', tied.map((x) => x.value).join() === '28,4.5,100,32,28', tied.map((x) => x.value).join());
const pointless = await tool('drawing_edit', { dimensions: [{ view: V.front, type: 'chamfer', a: { face: 'f1:end' }, b: [0, 0, 0] }] });
check('a chamfer\'s end can\'t be a face', !pointless.ok && /dimensions\[0\]\.a is .*has to be a point there/.test(pointless.text), pointless.text);
await shot('d12-faces');

console.log('sections that go along with their holes');
await tool('tab_new', { kind: 'part-studio', name: 'Lid' });
const lid = (await tool('tabs_list')).json.tabs.find((t) => t.name === 'Lid').id;
const lidHoles = (x, size, y = 10) => ({ type: 'hole', plane: 'f1:end', points: [[10, 10], [x, y], [x, 30], [10, 30]], size, tapped: true, end: 'through_all' });
await mutate('feature_add', { feature: { type: 'solid', shape: 'box', dx: 80, dy: 40, dz: 12 } });
await mutate('feature_add', { feature: lidHoles(70, 'M4') });
await mutate('feature_add', { feature: { type: 'hole', plane: 'f1:end', points: [[40, 20]], size: 'M8', end: 'through_all' } });
await settle(500);
const drawings = () => page.evaluate(() => { const P = Object.getPrototypeOf(window.schmishape.engine); if (!window.laid) { window.laid = 0; const f = P.drawing; P.drawing = function (a) { window.laid++; return f.call(this, a); }; } return window.laid; });
await tool('tab_new', { kind: 'drawing', of: lid, name: 'Lid drawing' });
await drawn();
s = texts(await svg());
check('a tapped hole says its thread among the automatic dimensions', s.filter((x) => x === 'M4').length === 4 && !s.some((x) => /3\.3/.test(x)) && s.includes('Ø9'), s.slice(0, 20).join('|'));
let r2 = await tool('drawing_edit', { sheet: 'A2', scale: 1, auto_dimensions: false, views: [{ id: 1, type: 'top', at: [120, 300] }, { id: 2, type: 'section', point: [70, 0, 6], normal: [1, 0, 0], letter: 'B', at: [300, 300] }, { id: 3, type: 'detail', of: 1, center: [70, 30, 0], radius: 6, letter: 'C', at: [120, 180] }],
  dimensions: [{ id: 10, view: 1, type: 'diameter', near: [10, 10, 12] }, { id: 11, view: 1, type: 'diameter', near: [70, 10, 12], text: '4x M4' }, { id: 12, view: 1, type: 'diameter', near: [40, 20, 12], offset: 6 }] });
check('a section typed through two holes is tied to one', r2.ok && r2.json.views[1].point.face === 'f2:bore.1' && r2.json.views[1].now_at[0] === 70, r2.ok ? JSON.stringify(r2.json.views) : r2.text);
check('and a detail round one to that', r2.json?.views[2].center.face === 'f2:bore.2', JSON.stringify(r2.json?.views[2]));
check('a dimension on a tapped hole says how many and which', r2.json?.dimensions[0].says === '4× M4' && r2.json.dimensions[0].value === 3.3 && texts(await svg()).includes('4× M4'), JSON.stringify(r2.json?.dimensions));
check('one on a clearance hole its size, and a typed text is left alone', r2.json?.dimensions[2].value === 9 && texts(await svg()).includes('Ø9') && r2.json.dimensions[1].says === undefined && texts(await svg()).includes('4x M4'), texts(await svg()).join('|'));
check('nothing is doubtful', r2.json?.notes.length === 0, r2.json?.notes.join(' | '));
const asShown = await tool('drawing_edit', { views: r2.json.views });
check('views given back as shown stay as they were', asShown.ok && JSON.stringify(asShown.json.views) === JSON.stringify(r2.json.views), asShown.text.slice(0, 300));
await drawings();
await tool('drawing_edit', { dimensions: [r2.json.dimensions[0], { ...r2.json.dimensions[1], text: '<>' }] });
const count = await drawings();
await ctrl('z');
check('undo doesn\'t lay out again what was just shown', count > 0 && (await drawings()) === count && texts(await svg()).includes('4x M4'), `${count} ${await drawings()}`);

const lidAs = async (feature) => { await tool('tab_open', { tab: lid }); await mutate('feature_edit', { id: 2, feature }); await settle(500); await clickTab('Lid drawing'); await drawn(); return now(); };
let L = await lidAs(lidHoles(64, 'M5'));
check('holes that move together take the section and the detail along', L.views[1].now_at[0] === 64 && L.views[2].now_at[0] === 64 && !/check/.test(texts(await svg()).join()), JSON.stringify(L.views));
check('the callout follows a new size', L.dimensions[0].says === '4× M5' && texts(await svg()).includes('4× M5'), JSON.stringify(L.dimensions));
check('and a typed one that\'s wrong now is said, in the list too', L.notes.length === 1 && /^dimension 11: its text says M4, and the hole is M5$/.test(L.notes[0]) && !!(await page.$('[data-dimension="11"].loose')) && /M4, and the hole is M5/.test(await page.$eval('[data-testid=drawing-notes]', (e) => e.textContent)), L.notes.join(' | '));
await tool('drawing_edit', { language: 'de' });
L = await lidAs({ ...lidHoles(64, 'M5'), tapped: { depth: 7.5 }, depth: 9, end: 'blind' });
check('a German sheet has a blind one\'s depth in German', L.dimensions[0].says === '4× M5, 7,5 tief' && texts(await svg()).includes('4× M5, 7,5 tief') && L.dimensions[0].value === 4.2, JSON.stringify(L.dimensions[0]));
await tool('drawing_edit', { language: 'en' });
L = await lidAs({ ...lidHoles(64, 'M5'), points: [[10, 10], [64, 10], [58, 30], [10, 30]] });
check('a section that lost one of its holes says so, and is marked on the sheet', L.notes.some((x) => /^view 2: it was cut through the middle of f2:bore\.2, which has moved off it since/.test(x)) && texts(await svg()).includes('SECTION B-B (check)') && !!(await page.$('[data-view="2"].loose')), `${L.notes.join(' | ')} ${texts(await svg()).join('|')}`);
const marked = await page.evaluate(async () => { const f = window.schmishape.drawing.drawingFile, out = { pdf: atob(await f('pdf')), dxf: await f('dxf'), svg: await f('svg'), png: atob(await f('png')).slice(1, 4) }; return out; });
const offsets = [...marked.pdf.matchAll(/^(\d{10}) 00000 n /gm)].map((x) => marked.pdf.slice(Number(x[1])).match(/^\d+ 0 obj/)?.[0]);
check('so are its files', marked.pdf.includes('(SECTION B-B \\(check\\)) Tj') && offsets.length === 5 && offsets.every((x, i) => x === `${i + 1} 0 obj`) && marked.dxf.includes('\nSECTION B-B (check)\n') && marked.svg.includes('>SECTION B-B (check)<') && marked.png === 'PNG', offsets.join());
await shot('d13-section-lost-a-hole');
await tool('tab_open', { tab: lid });
await mutate('feature_suppress', { id: 2, suppressed: true });
await settle(500);
await clickTab('Lid drawing');
await drawn();
L = await now();
check('one whose holes are gone stays where they were, and says so', L.notes.some((x) => /^view 2: its face f2:bore\.1 isn't on the model any more, so it's where that was/.test(x)) && texts(await svg()).includes('SECTION B-B (check)'), L.notes.join(' | '));
await tool('tab_open', { tab: lid });
await mutate('feature_suppress', { id: 2, suppressed: false });
await mutate('feature_edit', { id: 2, feature: lidHoles(70, 'M4') });
await settle(500);
await clickTab('Lid drawing');
await drawn();
const nowhere = await tool('drawing_edit', { views: [{ type: 'top' }, { type: 'section', point: { face: 'f9:side.1' }, normal: [1, 0, 0] }] });
check('a section through what isn\'t there is refused', !nowhere.ok && /views\[1\]\.point: its face f9:side\.1 isn't on the model/.test(nowhere.text), nowhere.text);
const mid = await tool('drawing_edit', { views: [{ id: 1, type: 'top', at: [120, 300], breaks: [{ along: 'horizontal', from: [20, 0, 0], to: { faces: ['f1:end', 'f1:side.0', 'f1:side.1'] } }] }, { id: 2, type: 'section', point: [0, 13, 0], normal: [0, 1, 0], letter: 'B' }], dimensions: [] });
check('a break\'s end is looked up, and a section on nothing stays where it is', !mid.ok && /its break isn't between two places inside the view/.test(mid.text), mid.text.slice(0, 200));

const ratio = await tool('drawing_edit', { views: [{ id: 1, type: 'top', scale: '1:2' }] });
check('a view\'s scale that isn\'t a number is refused, saying what it multiplies', !ratio.ok && /views\[0\]\.scale is .* that the sheet's scale is multiplied by/.test(ratio.text), ratio.text);

console.log('what lies over what');
const crowd = await tool('drawing_edit', { dimensions: [{ id: 20, view: 1, type: 'distance', a: [0, 0, 0], b: [80, 0, 0], along: 'horizontal', offset: -10 }, { id: 21, view: 1, type: 'distance', a: [10, 10, 12], b: [70, 10, 12], along: 'horizontal', offset: -20.5 }],
  views: [{ id: 1, type: 'top', at: [120, 300] }, { id: 2, type: 'front', at: [160, 310] }, { id: 3, type: 'right', at: [500, 30] }, { id: 4, type: 'back', at: [10, 200] }, { id: 5, type: 'iso', at: [330, 320] }] });
const saidOf = (id, re) => crowd.json?.notes.some((x) => re.test(x) && x.includes(` ${id}: `));
check('views over each other, on the title block and off the sheet are said', saidOf(1, /it lies over the front/i) && saidOf(3, /lies over the title block/) && saidOf(4, /hangs off the sheet/) && !saidOf(5, /./), crowd.ok ? crowd.json.notes.join(' | ') : crowd.text);
check('and texts over each other', saidOf(20, /lies over dimension 21's/), crowd.json?.notes.join(' | '));
await shot('d14-crowded');
const typed = await tool('drawing_edit', { views: [{ id: 1, type: 'top', at: [120, 300] }], dimensions: [{ id: 20, view: 1, type: 'distance', a: [0, 0, 0], b: [80, 0, 0], along: 'horizontal', offset: -10, text: '75' }, { id: 21, view: 1, type: 'distance', a: [0, 0, 0], b: [0, 40, 0], along: 'vertical', offset: 10, text: '40 ±0.1' }] });
check('a typed number that isn\'t the measured one is said', typed.json?.notes.join() === 'dimension 20: its text says 75, and it measures 80', typed.json?.notes.join(' | '));

const corners = await tool('drawing_edit', { views: [{ id: 1, type: 'iso', at: [330, 300] }, { id: 2, type: 'right', at: [382, 325] }], dimensions: [] });
const boxes = corners.json?.placed.map((x) => x.box) ?? [];
check('a view in an isometric one\'s empty corner isn\'t over it', boxes.length === 2 && boxes[1][0][0] < boxes[0][1][0] - 1 && boxes[1][0][1] < boxes[0][1][1] - 1 && corners.json.notes.length === 0, `${JSON.stringify(boxes)} ${corners.json?.notes.join(' | ')}`);

// As a kernel that writes German sheets with commas answers, and one that says the values itself.
const asLater = (values) => page.evaluate((values) => {
  const P = Object.getPrototypeOf(window.schmishape.engine);
  window.kernelDrawing ??= P.drawing;
  P.drawing = values === null ? window.kernelDrawing : async function (a) {
    const r = await window.kernelDrawing.call(this, a);
    return r.ok && a.format === 'svg' ? { ...r, data: r.data.replace(/>([^<]*)</g, (_, t) => `>${t.replace(/(\d)\.(?=\d)/g, '$1,')}<`), values } : r;
  };
}, values);
const half = (id, scale) => tool('drawing_edit', { language: 'de', scale, views: [{ id: 1, type: 'top', at: [120, 300] }], dimensions: [{ id, view: 1, type: 'distance', a: [0, 0, 0], b: { face: 'f3:bore.0' }, along: 'horizontal', offset: -10 }, { id: id + 1, view: 1, type: 'diameter', near: [10, 10, 12], text: '4x <>' }] });
await asLater(undefined);
const commas = await half(40, 1);
check('a number with a comma is read as one', commas.json?.dimensions[1].value === 3.3 && texts(await svg()).includes('4x Ø3,3') && commas.json.notes.length === 0, commas.text.slice(0, 600));
await asLater([{ dimension: 50, values: [40.0004] }]);
const exact = await half(50, 0.5);
check('and what the kernel says itself is taken before the text', exact.json?.dimensions[0].value === 40.0004 && exact.json.dimensions[1].value === 3.3, exact.text.slice(0, 600));
await asLater(null);
await tool('drawing_edit', { language: 'en', scale: 1 });

console.log('a section clicked on the sheet');
await tool('drawing_edit', { views: [{ id: 1, type: 'top', at: [120, 300] }], dimensions: [] });
await page.$eval('[aria-label="Fit sheet"]', (e) => e.click());
await open('section');
await press('[data-section-axis=right]');
await press('[data-testid=section-offset-pick]');
await clickSheet(120 + 30, 300 + 10, [2, -2]);
check('it takes the hole\'s middle', (await page.$eval('[data-testid=section-offset]', (e) => e.value)) === '70', await page.$eval('[data-testid=section-offset]', (e) => e.value));
await add('section');
check('and is tied to the hole', (await viewsNow())[1]?.point.face === 'f2:bore.2', JSON.stringify((await viewsNow())[1]));

console.log('on an assembly\'s instances');
await tool('tab_new', { kind: 'assembly', name: 'Two lids' });
await tool('instance_add', { tab: 'Lid' });
await tool('instance_add', { tab: 'Lid' });
const two = (await tool('assembly_show')).json.instances.map((x) => x.id);
const moveTo = async (x) => { await tool('tab_open', { tab: 'Two lids' }); await tool('instance_edit', { instance: two[1], position: [x, 0, 0] }); };
await moveTo(200);
await tool('tab_new', { kind: 'drawing', of: 'Two lids', name: 'Lids drawing' });
await drawn();
check('a new assembly drawing starts without hidden lines', (await data()).drawing.views.slice(0, 3).every((v) => v.hidden === false) && !(await svg()).includes('stroke-width="0.35"'), JSON.stringify((await data()).drawing.views));
const pair = await tool('drawing_edit', { views: [{ id: 1, type: 'top' }, { id: 2, type: 'section', point: [270, 0, 6], normal: [1, 0, 0], letter: 'A' }] });
check('a section through an instance\'s holes is tied to it', pair.ok && pair.json.views[1].point.instance === two[1] && /^f2:bore/.test(pair.json.views[1].point.face), pair.ok ? JSON.stringify(pair.json.views) : pair.text);
await moveTo(230);
await tool('tab_open', { tab: 'Lids drawing' });
await drawn();
const moved = await now();
check('and goes along with it', moved.views[1].now_at?.[0] === 300 && !moved.problem && moved.notes.length === 0, `${JSON.stringify(moved.views[1])} ${moved.notes.join(' | ')} ${moved.problem}`);
console.log('a parts list and balloons');
await tool('tab_new', { kind: 'part-studio', name: 'Pin' });
await tool('feature_add', { feature: { type: 'solid', shape: 'box', dx: 12, dy: 12, dz: 40 } });
const pinLook = await tool('part_look', { body: 'f1', name: 'Paßstift für die Gehäusehälfte aus gehärtetem Stahl', material: 'Steel' });
check('the pin has a name and material', pinLook.ok, pinLook.text);
// A studio with one part has the part by another name than the kernel does.
await tool('tab_new', { kind: 'drawing', of: 'Pin', body: 'f1', name: 'Pin drawing' });
await drawn();
const block = (await tool('drawing_edit', { language: 'de' })).json;
check('the title block has the part\'s name and material, in the sheet\'s language', /^Paßstift/.test(block.title_filled_in?.part) && !/ of /.test(block.title_filled_in.part) && block.title_filled_in.material === 'Stahl', JSON.stringify(block.title_filled_in));
await tool('tab_new', { kind: 'part-studio', name: 'Core' });
await tool('feature_add', { feature: { type: 'solid', shape: 'box', dx: 2, dy: 2, dz: 2 } });
await tool('tab_open', { tab: 'Two lids' });
const pin = (await tool('instance_add', { tab: 'Pin' })).json.added[0], core = (await tool('instance_add', { tab: 'Core' })).json.added[0];
await tool('instance_edit', { instance: pin, position: [0, 100, 0] });
await tool('instance_edit', { instance: core, position: [5, 105, 5] });
await tool('tab_open', { tab: 'Lids drawing' });
await drawn();
const bare = await tool('drawing_edit', { sheet: 'A2', scale: 1, views: [{ id: 1, type: 'top', at: [260, 280] }], dimensions: [] });
check('a sheet without them says nothing of them', bare.ok && !('parts_list_says' in bare.json) && !('balloons' in bare.json), bare.text.slice(0, 300));
const listed = await tool('drawing_edit', { parts_list: true, number_all: true });
const says = listed.json?.parts_list_says ?? [];
check('the parts list has each part once, with how many', says.length === 3 && says.map((x) => `${x.item}x${x.count}`).join() === '1x2,2x1,3x1' && says[1].material === 'Steel' && Math.abs(says[1].grams_each - 12 * 12 * 40 * 7.85e-3) < 0.1, JSON.stringify(says));
check('each part that\'s seen has a balloon with its number', listed.json?.balloons?.map((b) => b.item).sort().join() === '1,2', JSON.stringify(listed.json?.balloons));
check('and the one that isn\'t is said', listed.json?.not_numbered?.join() === '3 Part 1', JSON.stringify(listed.json?.not_numbered));
const extras = () => page.evaluate(() => { const x = window.schmishape.drawing.rendered().extras; return { list: x.list, balloons: [...x.balloons], placed: window.schmishape.drawing.rendered().views }; });
let ex = await extras();
const pinBalloon = ex.balloons.find(([, b]) => b.item === 2)[1], topBox = ex.placed[0].box;
// The view's middle is at 260, 280, and the pin takes up its upper left 12 mm, at a scale of 1.
check('its line ends on the part', pinBalloon.end[0] > topBox[0][0] && pinBalloon.end[0] < topBox[0][0] + 12 && pinBalloon.end[1] < topBox[1][1] && pinBalloon.end[1] > topBox[1][1] - 12, JSON.stringify([pinBalloon, topBox]));
check('and the balloon is beside the view', ex.balloons.every(([, b]) => b.at[0] < topBox[0][0] || b.at[0] > topBox[1][0] || b.at[1] < topBox[0][1] || b.at[1] > topBox[1][1]));
check('the list stands on the title block', ex.list.length === 1 && Math.abs(ex.list[0][0][0] - (594 - 190)) < 0.01 && Math.abs(ex.list[0][0][1] - 50) < 0.01, JSON.stringify(ex.list));
const files = async () => page.evaluate(async () => { const o = {}; for (const f of ['svg', 'pdf', 'dxf', 'png']) o[f] = await window.schmishape.drawing.drawingFile(f); o.pdf = atob(o.pdf); o.png = o.png.length; return o; });
await tool('drawing_edit', { language: 'de' });
const inAll = await files();
check('the SVG has them', texts(inAll.svg).includes('BENENNUNG') && texts(inAll.svg).includes('Stahl') && texts(inAll.svg).some((x) => /Paßstift/.test(x)) && (inAll.svg.slice(inAll.svg.lastIndexOf('<g fill="none"')).match(/<circle/g) ?? []).length === 4, texts(inAll.svg).slice(-24).join('|'));
check('the DXF has them', /\nBENENNUNG\n/.test(inAll.dxf) && inAll.dxf.split('\nCIRCLE\n').filter((c) => /^8\nTHIN\n10\n.*\n20\n.*\n30\n0\n40\n(.*)/.exec(c)?.[1] === String(pinBalloon.radius)).length === 2 && inAll.dxf.trimEnd().endsWith('EOF') && /^SOLID$/m.test(inAll.dxf));
const xref = Number(/startxref\s+(\d+)/.exec(inAll.pdf)?.[1]), length = Number(/\/Length (\d+)/.exec(inAll.pdf)?.[1]);
check('the PDF has them, and its table of places is right', inAll.pdf.includes('(BENENNUNG) Tj') && inAll.pdf.slice(xref, xref + 4) === 'xref' && inAll.pdf.slice(inAll.pdf.indexOf('stream\n') + 7 + length).trimStart().startsWith('endstream'), `${xref} ${length}`);
check('and it has a PNG', inAll.png > 10000, String(inAll.png));
await shot('d15-parts-list');
await tool('drawing_edit', { language: 'en' });
const balloonOf = (await data()).drawing.balloons[0];
check('a wrong instance is refused, with those there are', /balloons\[0\]\.instance is "i99"/.test((await tool('drawing_edit', { balloons: [{ view: 1, instance: 'i99' }] })).text));
check('and a wrong place for the list', !(await tool('drawing_edit', { parts_list: { at: [1] } })).ok);

// By hand: dragging, the list's button, undo.
const clientAt = (p) => onSheet(...p);
ex = await extras();
const [bid, bnow] = ex.balloons.find(([id]) => id === balloonOf.id), from = await clientAt(bnow.at), to = await clientAt([bnow.at[0] - 25, bnow.at[1] + 20]);
{
  await page.mouse.move(...from); await page.mouse.down(); await page.mouse.move((from[0] + to[0]) / 2, (from[1] + to[1]) / 2); await page.mouse.move(...to); await page.mouse.up();
  await wait(200); await drawn();
  const after = (await extras()).balloons.find(([id]) => id === bid)[1];
  check('a balloon can be dragged', Math.hypot(after.at[0] - bnow.at[0] + 25, after.at[1] - bnow.at[1] - 20) < 1.5, JSON.stringify([bnow.at, after.at]));
  await ctrl('z');
  check('and undone', !(await data()).drawing.balloons.find((b) => b.id === bid).at);
}
await page.$eval('[data-testid=drawing-list]', (e) => e.click());
await wait(200); await drawn();
check('the button takes the list off, and the balloons stay', !(await data()).drawing.parts_list && (await data()).drawing.balloons.length === 2 && !texts(await svg()).includes('MASS EACH'));
await ctrl('z');
check('and undo puts it back', !!(await data()).drawing.parts_list && texts(await svg()).includes('MASS EACH'));

// They follow the assembly.
await tool('tab_open', { tab: 'Two lids' });
await tool('instance_edit', { instance: pin, position: [100, 100, 0] });
const second = (await tool('instance_add', { tab: 'Pin' })).json.added[0];
await tool('instance_edit', { instance: second, position: [0, 100, 0] });
await tool('tab_open', { tab: 'Lids drawing' });
await drawn();
const later = await now(), endNow = (await extras()).balloons.find(([, b]) => b.item === 2)[1].end;
check('the list counts one more', later.parts_list_says[1].count === 2, JSON.stringify(later.parts_list_says));
check('and the line follows its part', endNow[0] - (await extras()).placed[0].box[0][0] > 95, JSON.stringify(endNow));
// The small part is inside the pin: a section cuts it, has it behind the cut, or leaves it out.
await tool('tab_open', { tab: 'Two lids' });
await tool('instance_edit', { instance: core, position: [105, 105, 5] });
await tool('tab_open', { tab: 'Lids drawing' });
await drawn();
const inCut = async (y) => (await tool('drawing_edit', { views: [{ id: 1, type: 'top', at: [260, 280] }, { id: 50, type: 'section', point: [0, y, 0], normal: [0, -1, 0], letter: 'B', at: [260, 150] }], balloons: [{ view: 50, instance: core }] })).json;
const through = await inCut(106), beside = [await inCut(104), await inCut(108)];
check('a part that\'s cut in a section is seen there', !through.notes.some((n) => /^balloon/.test(n)), through.notes.join(' | '));
check('one inside what\'s cut isn\'t', beside.every((b) => b.notes.some((n) => /^balloon \d+: Part 1 isn't seen in its view/.test(n))), beside.map((b) => b.notes.join(' | ')).join(' / '));
// Parts left whole: the pin isn't cut then, so it has no hatching, hides the one inside it, and is what's seen.
const inSection = async (whole, on = pin) => { const r = await tool('drawing_edit', { views: [{ id: 1, type: 'top', at: [260, 280] }, { id: 50, type: 'section', point: [0, 106, 0], normal: [0, -1, 0], letter: 'B', at: [260, 150], ...(whole ? { whole } : {}) }], balloons: [{ view: 50, instance: on }] }); await drawn(); return { ...r, lines: (await svg()).match(/<polyline/g).length }; };
const cutThrough = await inSection(null), around = await inSection([pin]), inside = await inSection([pin], core);
check('a part left whole in a section isn\'t cut', cutThrough.ok && around.ok && around.lines < cutThrough.lines - 5 && !around.json.notes.some((n) => /^balloon|whole/.test(n)), `${cutThrough.lines} then ${around.lines} lines, ${around.ok ? around.json.notes.join(' | ') : around.text}`);
check('and hides what\'s in it', inside.ok && inside.json.notes.some((n) => /isn't seen in its view/.test(n)), inside.ok ? inside.json.notes.join(' | ') : inside.text);
check('a list that isn\'t one is refused', /\.whole is "i1"/.test((await inSection('i1')).text));
await inSection(null);
await page.$eval('[data-view="50"]', (e) => e.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 200, clientY: 300 })));
await page.waitForSelector('.menu [data-item]');
await page.$$eval('.menu [data-item]', (l) => l.find((x) => /^Parts left whole/.test(x.textContent)).click());
await page.waitForSelector('[data-testid=whole-form] input[data-whole]');
await page.$$eval('[data-testid=whole-form] input[data-whole]', (l) => l.find((x) => /^Paßstift/.test(x.dataset.whole)).click());
await drawn();
check('ticked in the form it\'s left whole at once', JSON.stringify((await data()).drawing.views[1].whole?.includes(pin)) === 'true' && (await svg()).match(/<polyline/g).length <= around.lines, JSON.stringify((await data()).drawing.views[1].whole));
await shot('d15-whole');
await press('[data-testid=whole-ok]');
await tool('drawing_edit', { number_all: false, balloons: [] });
check('the balloons can go', !(await data()).drawing.balloons);

// The balloon form: a click on a part numbers it, and the check mark the rest.
await tool('drawing_edit', { views: [{ id: 1, type: 'top', at: [260, 280] }] });
await press('[data-testid=drawing-balloon]');
await wait(150);
const [b0] = (await extras()).placed;
await clickSheet(b0.box[0][0] + 20, b0.box[0][1] + 20);
await drawn();
const clicked = (await data()).drawing.balloons ?? [];
check('a click on a part gives it a balloon', clicked.length === 1 && clicked[0].instance === two[0], JSON.stringify(clicked));
await add('balloon');
await wait(200); await drawn();
const numbered = (await now()).balloons ?? [];
check('the check mark numbers the rest', numbered.map((b) => b.item).sort().join() === '1,2', JSON.stringify(numbered));

console.log('views keep off the parts list');
{
  // The list is put where the views would be.
  const over = (boxes, views) => views.some((v) => boxes.some((b) => v.box[0][0] < b[1][0] && v.box[1][0] > b[0][0] && v.box[0][1] < b[2][1] && v.box[1][1] > b[0][1]));
  await tool('drawing_edit', { parts_list: false, balloons: [], sheet: 'A4', scale: null, views: [{ id: 1, type: 'top' }, { id: 2, type: 'front' }] });
  const free = (await extras()).placed;
  await tool('drawing_edit', { parts_list: { at: [100, 170] } });
  const kept = await extras(), told = await now();
  check('they would be under it without that', over(kept.list, free), JSON.stringify([kept.list, free.map((v) => v.box)]));
  check('and are laid out clear of it', kept.list.length > 0 && !over(kept.list, kept.placed) && !told.notes.some((n) => /parts list|kept clear/.test(n)), told.notes.join(' | '));
  await shot('d16-clear-of-list');
}

console.log('sheet metal laid flat on the sheet');
{
  await tool('tab_new', { kind: 'part-studio', name: 'Bracket' });
  const line = (id, a, b) => ({ id, type: 'line', start: a, end: b });
  await tool('feature_add', { feature: { type: 'constrained_sketch', plane: { origin: [0, 0, 0] }, sketch: { format: 'coreshape-sketch', version: 1, entities: [line(1, [0, 0], [40, 0]), line(2, [40, 0], [40, 30])], constraints: [] } } });
  await tool('feature_add', { feature: { type: 'sheet_metal', sketch: 1, thickness: 2, bend_radius: 2, k_factor: 0.4, depth: 25 } });
  await wait(300);
  const size = await page.evaluate(() => [...window.schmishape.sheetParts()[0].flat.size].sort((a, b) => a - b));
  await tool('tab_new', { kind: 'drawing', of: 'Bracket', name: 'Bracket drawing' });
  await drawn();
  await menuItem('drawing-insert-view', 'drawing.view.flat');
  const flat = (await data()).drawing.views.find((v) => v.type === 'flat');
  check('the flat pattern is in the menu of views', !!flat && texts(await svg()).includes('FLAT PATTERN'), texts(await svg()).join('|'));
  check('its bend says which way, how far and how round', texts(await svg()).some((x) => /^(UP|DOWN) 90° R2$/.test(x)), texts(await svg()).join('|'));
  await tool('drawing_edit', { views: [flat], language: 'de' });
  check('in German too', texts(await svg()).includes('ABWICKLUNG') && texts(await svg()).some((x) => /^(HOCH|RUNTER) 90° R2$/.test(x)), texts(await svg()).join('|'));
  const { flat_corners: corners } = await now(), far = (a, b) => Math.hypot(...a.map((x, k) => x - b[k]));
  const [a, b] = corners.flatMap((p, i) => corners.slice(i + 1).map((q) => [p, q])).sort((x, y) => Math.abs(far(...x) - size[1]) - Math.abs(far(...y) - size[1]))[0];
  const measured = await tool('drawing_edit', { auto_dimensions: false, dimensions: [{ view: flat.id, type: 'distance', a, b, along: 'aligned' }] });
  check('a dimension on it measures the flat part', measured.ok && Math.abs(measured.json.dimensions[0].value - size[1]) < 0.002, `${size} ${measured.text.slice(0, 600)}`);
  check('and is said not to follow the model', measured.json?.notes.some((n) => /fixed places on the flat pattern/.test(n)), measured.json?.notes.join(' | '));
  const named = await tool('drawing_edit', { dimensions: [{ view: flat.id, type: 'distance', a: { face: 'f2:side.1' }, b, along: 'aligned' }] });
  check('names are refused there', !named.ok && /flat/.test(named.text), named.text);
  // Picked by hand, two corners are exactly where they are.
  await tool('drawing_edit', { dimensions: [] });
  const at = await page.evaluate((id, ps) => { const v = window.schmishape.drawing.rendered().views.find((x) => x.id === id), dot = (p, q) => p.reduce((n, x, k) => n + x * q[k], 0); return ps.map((p) => [v.at[0] + (dot(p, v.right) - dot(v.center, v.right)) * v.scale, v.at[1] + (dot(p, v.up) - dot(v.center, v.up)) * v.scale]); }, flat.id, [a, b]);
  await press('[data-testid=drawing-dimension]');
  await wait(200);
  await clickSheet(...at[0]); await clickSheet(...at[1]);
  await page.$eval('[data-along=aligned]', (e) => e.click());
  await add('dimension');
  await wait(200); await drawn();
  const picked = (await now()).dimensions;
  check('and so does one picked on the sheet', picked.length === 1 && Math.abs(picked[0].value - size[1]) < 1e-5, JSON.stringify(picked));
  await shot('d17-flat');
  const inDxf = await page.evaluate(() => window.schmishape.drawing.drawingFile('dxf'));
  check('the DXF has it', /ABWICKLUNG/.test(inDxf));
  await tool('tab_open', { tab: 'Pin drawing' });
  await drawn();
  await page.$eval('[data-testid=drawing-insert-view]', (e) => e.click());
  await wait(100);
  check('a part that isn\'t sheet metal isn\'t offered one', !(await page.$('.menu [data-command="drawing.view.flat"]')) && !!(await page.$('.menu [data-command="drawing.view.top"]')));
  await page.keyboard.press('Escape');
  const none = await tool('drawing_edit', { views: [{ type: 'flat' }] });
  check('and it\'s refused with the reason', !none.ok && /sheet metal/.test(none.text), none.text);
}
console.log('holes that start wider');
await tool('tab_new', { kind: 'part-studio', name: 'Cover' });
const cover = (await tool('tabs_list')).json.tabs.find((t) => t.name === 'Cover').id;
await mutate('feature_add', { feature: { type: 'solid', shape: 'box', dx: 90, dy: 40, dz: 20 } });
/** One row of holes for each way to start and to end, and what a sheet has to say of it in English and in German. */
const starts = [
  [{ size: 'M3', style: 'counterbore', cbore_diameter: 6.5, cbore_depth: 9, end: 'through_all' }, '2\u00d7 \u00d83.4 through, counterbore \u00d86.5 9 deep', '2\u00d7 \u00d83,4 durchgehend, Zylindersenkung \u00d86,5 9 tief'],
  [{ size: 'M3', style: 'counterbore', cbore_diameter: 6.5, cbore_depth: 4, end: 'blind', depth: 15 }, '2\u00d7 \u00d83.4, 15 deep, counterbore \u00d86.5 4 deep', '2\u00d7 \u00d83,4, 15 tief, Zylindersenkung \u00d86,5 4 tief'],
  [{ size: 'M4', style: 'countersink', csink_diameter: 9, csink_angle: 90, end: 'through_all' }, '2\u00d7 \u00d84.5 through, countersink \u00d89 \u00d7 90\u00b0', '2\u00d7 \u00d84,5 durchgehend, Kegelsenkung \u00d89 \u00d7 90\u00b0'],
  [{ size: 'M4', style: 'spot_face', cbore_diameter: 10, cbore_depth: 1.5, end: 'through_all' }, '2\u00d7 \u00d84.5 through, spot face \u00d810 1.5 deep', '2\u00d7 \u00d84,5 durchgehend, Anspiegelung \u00d810 1,5 tief'],
  [{ size: 'M4', tapped: true, style: 'counterbore', cbore_diameter: 8, cbore_depth: 5, end: 'through_all' }, '2\u00d7 M4 through, counterbore \u00d88 5 deep', '2\u00d7 M4 durchgehend, Zylindersenkung \u00d88 5 tief'],
  [{ size: 'M5', end: 'through_all' }, '2\u00d7 \u00d85.5', '2\u00d7 \u00d85,5'],
];
for (const [i, [hole]] of starts.entries()) {
  const made = await mutate('feature_add', { feature: { type: 'hole', plane: 'f1:end', points: [[10 + 14 * i, 10], [10 + 14 * i, 28]], ...hole } });
  if (made?.ok === false) check(`hole ${i + 1} can be made`, false, JSON.stringify(made));
}
await settle(500);
await tool('tab_new', { kind: 'drawing', of: cover, name: 'Cover drawing' });
await drawn();
const noted = await tool('drawing_edit', { sheet: 'A2', scale: 2, auto_dimensions: false, views: [{ id: 1, type: 'top', at: [200, 250] }], dimensions: starts.map((_, i) => ({ id: 10 + i, view: 1, type: 'diameter', near: { face: `f${i + 2}:bore.0` } })) });
for (const [k, language] of [[1, 'en'], [2, 'de']]) {
  await tool('drawing_edit', { language });
  await drawn();
  const sheet = texts(await svg());
  for (const x of starts) check(`${language}: ${x[k]}`, sheet.includes(x[k]), noted.ok ? sheet.join('|') : noted.text);
}
await shot('d18-counterbores');
await tool('drawing_edit', { language: 'en' });
const typing = async (text, i = 0) => (await tool('drawing_edit', { dimensions: [{ id: 10 + i, view: 1, type: 'diameter', near: { face: `f${i + 2}:bore.0` }, text }] })).json?.notes ?? ['refused'];
let doubt = await typing('4x \u00d83,4, 9 tief');
check('a typed note that gives a through hole its counterbore\'s depth is doubted', doubt.some((x) => /says 9 deep, and the hole goes through/.test(x)), doubt.join(' | '));
for (const [text, i] of [['2x \u00d83,4 durchgehend, Senkung \u00d86,5 9 tief', 0], ['2x \u23003.4 through, counterbore \u23006.5 9 deep', 0], ['\u00d83.4 THRU \u00d86.5 9 deep', 0], ['\u00d83.4 15 deep, c\'bore 4 deep', 1]]) { doubt = await typing(text, i); check(`but not \u201c${text}\u201d`, !doubt.length, doubt.join(' | ')); }
doubt = await typing('\u00d83.4 through, counterbore \u00d86.5 8 deep');
check('and one with another counterbore depth is', doubt.some((x) => /says 8 deep, and its counterbore is 9 deep/.test(x)), doubt.join(' | '));

bridge.stdin.end();

console.log(`\n${passed} passed, ${failures.length} failed`);
for (const p of problems) console.log(`problem: ${p}`);
await browser.close();
process.exit(failures.length || problems.filter((p) => !/favicon|404/.test(p)).length ? 1 : 0);
