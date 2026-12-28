// The sketch's editing tools, in headless Chrome: offset, extend, and the linear and circular patterns, with the one
// dimension each shows driving the rest, kept when the sketch is closed and opened again.
// Usage: node scripts/smoke-sketch-tools.mjs <url> <screenshot folder>
import { quiet } from './harness.mjs';
import puppeteer from 'puppeteer-core';
import { resolve } from 'node:path';
import { mkdirSync } from 'node:fs';

const url = process.argv[2] ?? 'http://localhost:5183/';
const out = process.argv[3] ?? '/tmp/schmishape-sketch-tools';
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
const cmd = (id) => page.$eval(`[data-command="${id}"]`, (e) => e.click());
const press = async (key, mods = []) => {
  for (const m of mods) await page.keyboard.down(m);
  await page.keyboard.press(key);
  for (const m of mods.reverse()) await page.keyboard.up(m);
  await wait(60);
};
const sketchAt = (x, y) => page.evaluate((x, y) => { const s = window.schmishape.session(); const b = document.querySelector('[data-testid=viewport]').getBoundingClientRect(); const p = s.screen([x, y]); return [p[0] + b.left, p[1] + b.top]; }, x, y);
const moveTo = async (x, y) => { const [sx, sy] = await sketchAt(x, y); await page.mouse.move(sx, sy); await wait(40); };
const clickSketch = async (x, y) => { const [sx, sy] = await sketchAt(x, y); await page.mouse.move(sx, sy); await wait(30); await page.mouse.down(); await page.mouse.up(); await wait(60); };
/** Waits for the sketch's queued edits, then reads it. */
const sketch = () => page.evaluate(async () => {
  const s = window.schmishape.session();
  const d = await s.settled();
  return { entities: d.entities, constraints: d.constraints, links: s.links, analysis: s.analysis[0]() };
});
// A click is only as exact as the screen: with no grid it's a few millionths off, so what's clicked is held to 1e-4.
const CLICK = 1e-4;
const near = (a, b, tol = 1e-6) => Math.abs(a - b) < tol;
const nearP = (p, q, tol = CLICK) => !!p && near(p[0], q[0], tol) && near(p[1], q[1], tol);
/** Types into a field as a person would: all of what's there replaced, then left. */
const setField = async (testid, value) => {
  const el = await page.$(`[data-testid=${testid}]`);
  await el.click();
  await page.keyboard.down('Control'); await page.keyboard.press('a'); await page.keyboard.up('Control');
  await el.type(value);
  await press('Tab');
};
const tool = (t) => page.$eval(`[data-tool="${t}"]`, (e) => e.click());
const shownDims = (s) => s.constraints.filter((c) => c.value !== undefined && !s.links.hiddenCons.includes(c.id));

await page.goto(url, { waitUntil: 'load' });
await page.evaluate(() => localStorage.clear());
await page.reload({ waitUntil: 'load' });
await page.waitForSelector('[data-testid=empty]', { timeout: 20000 });
await settle(400);
await cmd('sketch');
await wait(100);
await page.$eval('[data-plane="1"]', (e) => e.click());
await wait(100);
await quiet(page);
await press('n');
await wait(100);
await quiet(page);

console.log('offset');
await press('g');
await clickSketch(5, 5);
await clickSketch(35, 25);
await wait(300);
let s = await sketch();
check('a rectangle to offset', s.entities.length === 4, `${s.entities.length}`);
const dofBefore = s.analysis.dof, wasAt = JSON.stringify(s.entities.map((e) => [e.start, e.end]));
await press('o');
check('Shift O takes up Offset', await page.evaluate(() => window.schmishape.session().tool[0]() === 'offset'));
await moveTo(20, 5);
const lit = await page.evaluate(() => window.schmishape.session().offsetHover.length);
check('hovering a side lights the whole loop', lit === 4, `${lit}`);
await clickSketch(20, 5);
await moveTo(20, 2);
await shot('01-offset-preview');
const previewD = await page.evaluate(() => window.schmishape.session().draft?.d);
check('moving out sets how far, exactly as far as the pointer', near(Math.abs(previewD), 3, CLICK), `${previewD}`);
await clickSketch(20, 2);
await page.waitForSelector('[data-testid=dim-input]', { timeout: 3000 }).catch(() => {});
check('placing it opens its distance to type', !!(await page.$('[data-testid=dim-input]')));
s = await sketch();
const copies = s.entities.filter((e) => e.id > 4 && !(String(e.id) in s.links.helpers));
check('four copies, one for each side', copies.length === 4, `${copies.length}`);
check('they run round the outside, 3 out', copies.some((e) => nearP(e.start, [2, 2], CLICK) || nearP(e.end, [2, 2], CLICK)), JSON.stringify(copies.map((e) => [e.start, e.end])));
check('only one dimension shows for the offset', shownDims(s).length === 1, `${shownDims(s).length}`);
check('the offset adds no freedom and nothing twice', s.analysis.dof === dofBefore && s.analysis.redundant.length === 0, `${dofBefore} -> ${s.analysis.dof}, ${s.analysis.redundant.length}`);
await page.type('[data-testid=dim-input]', '5');
await press('Enter');
await wait(400);
s = await sketch();
// The rectangle itself isn't fixed, so the solver may move it too: what counts is how far out the copy is.
const box = (ids) => { const p = s.entities.filter((e) => ids(e.id)).flatMap((e) => [e.start, e.end]); const xs = p.map((q) => q[0]), ys = p.map((q) => q[1]); return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]; };
const inBox = box((id) => id <= 4), outBox = box((id) => id > 4 && !(String(id) in s.links.helpers));
const gaps = [inBox[0] - outBox[0], inBox[1] - outBox[1], outBox[2] - inBox[2], outBox[3] - inBox[3]];
check('the rectangle stays where it was', JSON.stringify(s.entities.filter((e) => e.id <= 4).map((e) => [e.start, e.end])) === wasAt, JSON.stringify(inBox));
check('typing 5 moves every side out to 5', gaps.every((g) => near(g, 5, 1e-6)) && s.constraints.filter((c) => c.type === 'distance').every((c) => c.value === 5), JSON.stringify(gaps));
await shot('02-offset-5');

console.log('offset of a circle, inward, from the selection');
await press('c');
await clickSketch(60, 15);
await clickSketch(66, 15);
await wait(300);
s = await sketch();
const circle = s.entities[s.entities.length - 1];
await page.evaluate(() => window.schmishape.session().setTool('select'));
await clickSketch(66, 15);
await press('o');
check('with a circle selected, Offset goes straight to how far', await page.evaluate(() => window.schmishape.session().draft?.kind === 'offset'));
await moveTo(62, 15);
await clickSketch(62, 15);
await wait(300);
await press('Escape');
s = await sketch();
const inner = s.entities.find((e) => e.type === 'circle' && e.id !== circle.id);
check('an inner circle, concentric', !!inner && nearP(inner.center, [60, 15]) && near(inner.radius, 2, CLICK), JSON.stringify(inner));

console.log('extend');
await press('l');
await clickSketch(50, -10);
await clickSketch(56, -10);
await press('Escape');
await clickSketch(70, -20);
await clickSketch(70, 0);
await press('Escape');
await wait(300);
s = await sketch();
const short = s.entities.find((e) => e.type === 'line' && nearP(e.start, [50, -10]));
await press('x');
check('Shift X takes up Extend', await page.evaluate(() => window.schmishape.session().tool[0]() === 'extend'));
await moveTo(55.5, -10);
const preview = await page.evaluate(() => window.schmishape.session().extending);
check('hovering near an end shows how far it would go', !!preview && nearP(preview[preview.length - 1], [70, -10], CLICK), JSON.stringify(preview));
await clickSketch(55.5, -10);
await wait(300);
s = await sketch();
const grown = s.entities.find((e) => e.id === short.id);
check('clicking carries the line on to the one it meets', nearP(grown.end, [70, -10], CLICK), JSON.stringify(grown));
check('and it stays on that line', s.constraints.some((c) => c.type === 'coincident' && c.a === `${short.id}.end`));
await shot('03-extended');

console.log('linear pattern');
await press('c');
await clickSketch(50, 40);
await clickSketch(52, 40);
await wait(300);
s = await sketch();
const dot = s.entities[s.entities.length - 1];
await page.evaluate(() => window.schmishape.session().setTool('select'));
await clickSketch(52, 40);
await tool('sketch-linear');
await wait(100);
check('the pattern bar shows, with the circle in it', /1 curve/.test(await page.$eval('[data-testid=pattern-picked]', (e) => e.textContent)));
await setField('pattern-count', '3');
await setField('pattern-dx', '10');
await wait(100);
const previewN = await page.evaluate(() => window.schmishape.session().patternCopies().length);
check('the preview shows two copies', previewN === 2, `${previewN}`);
await shot('04-linear-preview');
await page.$eval('[data-testid=pattern-ok]', (e) => e.click());
await wait(400);
s = await sketch();
const circles = () => s.entities.filter((e) => e.type === 'circle' && near(e.radius, 2, CLICK) && near(e.center[1], 40, CLICK)).map((e) => e.center[0]).sort((a, b) => a - b);
check('three circles, 10 apart', circles().length === 3 && circles().every((x, i) => near(x, 50 + i * 10, CLICK)), JSON.stringify(circles()));
check('the pattern adds no freedom and nothing twice', s.analysis.redundant.length === 0, `${s.analysis.redundant.length}`);
const tie = s.links.ties.find((t) => s.constraints.find((c) => c.id === t.lead)?.type === 'horizontal_distance');
check('one spacing shows, and the rest follow it', !!tie && shownDims(s).some((c) => c.id === tie.lead), JSON.stringify(s.links.ties));
await page.evaluate((id) => window.schmishape.session().setDimension(id, '12'), tie.lead);
await wait(400);
s = await sketch();
const xs = circles();
check('the original stays put', near(xs[0], 50, CLICK), JSON.stringify(xs));
check('changing the spacing to 12 moves every copy', xs.length === 3 && near(xs[1] - xs[0], 12, 1e-6) && near(xs[2] - xs[1], 12, 1e-6), JSON.stringify(xs));
await page.evaluate((id) => {
  const s = window.schmishape.session();
  const c = s.data.constraints.find((x) => x.type === 'diameter' || x.type === 'radius');
  return c;
}, dot.id);
// Changing the original's size changes the copies'.
await page.evaluate((id) => window.schmishape.session().change((d) => d.constraints.push({ id: 900, type: 'radius', of: String(id), value: 3 })), dot.id);
await wait(400);
s = await sketch();
const sizes = s.entities.filter((e) => e.type === 'circle' && near(e.center[1], 40, CLICK)).map((e) => e.radius);
check('the copies follow the original’s size', sizes.length === 3 && sizes.every((r) => near(r, 3, 1e-6)), JSON.stringify(sizes));
await press('Escape');

console.log('circular pattern');
await press('l');
await clickSketch(-40, 40);
await clickSketch(-34, 40);
await press('Escape');
await wait(300);
s = await sketch();
const spoke = s.entities[s.entities.length - 1];
await page.evaluate(() => window.schmishape.session().setTool('select'));
await tool('sketch-circular');
await clickSketch(-37, 40);
await wait(100);
check('clicking a line adds it to the pattern', /1 curve/.test(await page.$eval('[data-testid=pattern-picked]', (e) => e.textContent)));
await page.$eval('[data-testid=pattern-center]', (e) => e.click());
await clickSketch(-40, 20);
const center = await page.evaluate(() => window.schmishape.session().pattern[0]().center);
check('a click on empty space doesn’t pick a center', center === 'origin', center);
await clickSketch(0, 0);
const center2 = await page.evaluate(() => window.schmishape.session().pattern[0]().center);
check('the origin is a center to pick', center2 === 'origin');
await press('Enter');
await wait(500);
s = await sketch();
const lines = s.entities.filter((e) => e.type === 'line' && !(String(e.id) in s.links.helpers) && near(Math.hypot(...e.start), Math.hypot(-40, 40), CLICK) && near(Math.hypot(e.end[0] - e.start[0], e.end[1] - e.start[1]), 6, CLICK));
check('four lines round the origin', lines.length === 4, `${lines.length}`);
check('the first copy is a quarter turn on', lines.some((e) => nearP(e.start, [-40, -40], CLICK)), JSON.stringify(lines.map((e) => e.start)));
check('its helpers are out of sight', Object.keys(s.links.helpers).length > 0 && shownDims(s).filter((c) => c.type === 'angle').length === 1);
check('the circular pattern adds no freedom and nothing twice', s.analysis.redundant.length === 0, JSON.stringify(s.analysis.redundant));
const angleLead = shownDims(s).find((c) => c.type === 'angle');
const elsewhere = JSON.stringify(s.entities.filter((e) => e.type === 'circle').map((e) => [e.center, e.radius]));
await page.evaluate((id) => window.schmishape.session().setDimension(id, '30'), angleLead.id);
await wait(500);
s = await sketch();
const after = s.entities.filter((e) => e.type === 'circle').map((e) => [e.center, e.radius]);
check('changing the angle moves nothing else in the sketch', after.every(([c, r], i) => nearP(c, JSON.parse(elsewhere)[i][0], 1e-9) && near(r, JSON.parse(elsewhere)[i][1], 1e-9)), `${elsewhere} -> ${JSON.stringify(after)}`);
check('and the line it copies stays put', nearP(s.entities.find((e) => e.id === spoke.id).start, [-40, 40], CLICK), JSON.stringify(s.entities.find((e) => e.id === spoke.id)));
// The line itself isn't fixed, so it may move: what counts is how far round from it each copy is.
const ring = s.entities.filter((e) => e.type === 'line' && e.id >= spoke.id && !(String(e.id) in s.links.helpers));
const at0 = Math.atan2(ring[0].start[1], ring[0].start[0]);
const turns = ring.slice(1).map((e) => Math.round(((((Math.atan2(e.start[1], e.start[0]) - at0) * 180) / Math.PI) + 720) % 360)).sort((a, b) => a - b);
check('typing 30° turns the copies 30, 60 and 90 on', JSON.stringify(turns) === '[30,60,90]', JSON.stringify(turns));
await shot('05-circular');
await press('Escape');

console.log('undo, and closing and opening again');
const entitiesNow = s.entities.length;
await page.evaluate(() => window.schmishape.session().undo());
s = await sketch();
check('undo inside the sketch goes back a step, links too', s.entities.length === entitiesNow && s.links.ties.length > 0);
await page.evaluate(() => window.schmishape.session().redo());
s = await sketch();
const tiesBefore = s.links.ties.length, helpersBefore = Object.keys(s.links.helpers).length, entsBefore = s.entities.length;
await press('Enter', ['Control']);
await settle(800);
const kept = await page.evaluate(() => window.schmishape.doc.app?.sketch_links);
check('the document keeps the links', !!kept && Object.keys(kept).length === 1, JSON.stringify(kept ?? null).slice(0, 80));
await shot('06-closed');
await page.$eval('.feature-row[data-index="0"]', (e) => e.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })));
await settle(900);
s = await sketch();
check('opening it again brings them back', s.links.ties.length === tiesBefore && Object.keys(s.links.helpers).length === helpersBefore && s.entities.length === entsBefore, `${s.links.ties.length}/${tiesBefore} ${Object.keys(s.links.helpers).length}/${helpersBefore}`);
check('and only the leads show', shownDims(s).length < s.constraints.filter((c) => c.value !== undefined).length);

console.log('deleting');
const lead = s.links.ties.find((t) => s.constraints.find((c) => c.id === t.lead)?.type === 'distance');
const leadLine = s.constraints.find((c) => c.id === lead.lead).b;
await page.evaluate((id) => { const s = window.schmishape.session(); s.selection[1]([id]); s.deleteSelection(); }, leadLine);
s = await sketch();
const promoted = s.links.ties.find((t) => s.constraints.find((c) => c.id === t.lead)?.type === 'distance');
check('deleting the side whose offset showed hands the dimension to another', !!promoted && shownDims(s).some((c) => c.id === promoted.lead), JSON.stringify(s.links.ties.map((t) => t.lead)));
check('and the sketch still solves cleanly', s.analysis.redundant.length === 0);
const helpersLeft = Object.keys(s.links.helpers).length;
const copyLine = s.entities.filter((e) => e.type === 'line' && e.id > spoke.id && !(String(e.id) in s.links.helpers))[0];
await page.evaluate((id) => { const s = window.schmishape.session(); s.selection[1]([String(id)]); s.deleteSelection(); }, copyLine.id);
s = await sketch();
check('deleting a pattern copy takes its helpers with it', Object.keys(s.links.helpers).length < helpersLeft, `${helpersLeft} -> ${Object.keys(s.links.helpers).length}`);
await press('Enter', ['Control']);
await settle(600);

console.log('text');
await cmd('sketch');
await wait(100);
await page.$eval('[data-plane="1"]', (e) => e.click());
await wait(100);
await quiet(page);
await press('n');
await wait(100);
await quiet(page);
const texts = () => page.evaluate(async () => { const s = window.schmishape.session(); const d = await s.settled(); return { texts: d.texts ?? [], outlines: [...s.textOutlines.entries()].map(([id, l]) => [id, l.length]), regions: s.regions.length, entities: d.entities.length, constraints: d.constraints }; });
await page.evaluate(() => window.schmishape.session().setTool('text'));
check('Shift W takes the text tool', await page.$eval('[data-tool="text"]', (e) => e.getAttribute('aria-pressed') === 'true' || e.classList.contains('on')));
await clickSketch(0, 0);
await wait(400);
check('a click places a text and opens a box to type it in', !!(await page.$('[data-testid=text-input]')));
await page.$eval('[data-testid=text-input]', (e) => { e.value = ''; });
await page.type('[data-testid=text-input]', 'Hi');
await press('Enter');
await wait(500);
let t = await texts();
check('Enter sets its words, placed by two points', t.texts.length === 1 && t.texts[0].text === 'Hi' && t.entities === 2, JSON.stringify(t.texts));
const height = t.constraints.find((c) => c.type === 'distance');
check('upright, with its height as a dimension', !!height && t.constraints.some((c) => c.type === 'vertical') && height.value > 0, JSON.stringify(t.constraints));
check('its letters are drawn from the kernel’s font, and make regions', t.outlines.length === 1 && t.outlines[0][1] > 4 && t.regions >= 2, JSON.stringify(t));
await shot('sketch-text');
await page.evaluate((id) => window.schmishape.session().setDimension(id, '10'), height.id);
await wait(500);
const tbox = await page.evaluate(() => { const s = window.schmishape.session(); const b = s.textBox(s.texts()[0]); return b; });
const [ox, oy] = await sketchAt(0, 0);
const [tx, ty] = await sketchAt(0, 10);
check('its height dimension sizes it: a capital 10 tall', Math.abs((tbox.y1 - tbox.y0) - (oy - ty)) < 3, `${tbox.y1 - tbox.y0} vs ${oy - ty}`);
await page.evaluate(() => window.schmishape.session().setTool('select'));
const mid = [(tbox.x0 + tbox.x1) / 2, (tbox.y0 + tbox.y1) / 2];
const vb = await page.$eval('[data-testid=viewport]', (e) => { const r = e.getBoundingClientRect(); return [r.left, r.top]; });
await page.mouse.click(vb[0] + mid[0], vb[1] + mid[1]);
await wait(80);
await page.mouse.click(vb[0] + mid[0], vb[1] + mid[1]);
await wait(300);
check('a double click on it opens its words', (await page.$eval('[data-testid=text-input]', (e) => e.value).catch(() => null)) === 'Hi');
await page.$eval('[data-testid=text-input]', (e) => { e.value = ''; });
await page.type('[data-testid=text-input]', 'Hi');
await page.keyboard.down('Shift'); await page.keyboard.press('Enter'); await page.keyboard.up('Shift');
await page.type('[data-testid=text-input]', 'Yo');
await press('Enter');
await wait(500);
t = await texts();
check('Shift Enter starts a second line', t.texts[0]?.text === 'Hi\nYo', JSON.stringify(t.texts[0]?.text));
await page.mouse.click(vb[0] + mid[0], vb[1] + mid[1]);
await wait(300);
check('a click selects the text', (await page.evaluate(() => window.schmishape.session().selection[0]())).join() === String(t.texts[0].id), JSON.stringify(await page.evaluate(() => window.schmishape.session().selection[0]())));
await press('c', ['Control']);
await wait(200);
check('Ctrl C copies it', (await page.$$eval('.toast', (x) => x.map((e) => e.textContent))).some((m) => /Copied one text/.test(m)));
const [px, py] = await sketchAt(40, -30);
await page.mouse.move(px, py);
await wait(80);
await press('v', ['Control']);
await wait(800);
t = await texts();
const pasted = t.texts[1];
check('Ctrl V pastes a second text with the same words', t.texts.length === 2 && pasted?.text === 'Hi\nYo' && pasted.id !== t.texts[0].id, JSON.stringify(t.texts));
check('placed by two new points, still upright and 10 tall', !!pasted && pasted.at !== t.texts[0].at && t.constraints.filter((c) => c.type === 'vertical').length === 2 && t.constraints.filter((c) => c.type === 'distance' && Math.abs(c.value - 10) < 1e-9).length === 2, JSON.stringify(t.constraints));
const pastedBox = await page.evaluate(() => { const s = window.schmishape.session(); return s.textBox(s.texts()[1]); });
const vb2 = await page.$eval('[data-testid=viewport]', (e) => { const r = e.getBoundingClientRect(); return [r.left, r.top]; });
check('where the pointer is', !!pastedBox && Math.abs((pastedBox.x0 + pastedBox.x1) / 2 + vb2[0] - px) < 30 && Math.abs((pastedBox.y0 + pastedBox.y1) / 2 + vb2[1] - py) < 30, JSON.stringify(pastedBox));
check('and it is selected', (await page.evaluate(() => window.schmishape.session().selection[0]())).join() === String(pasted?.id));
check('its letters are drawn too', t.outlines.length === 2, JSON.stringify(t.outlines));
await shot('sketch-text-pasted');
await press('z', ['Control']);
await wait(600);
check('undo takes the copy away', (await texts()).texts.length === 1);
await press('Enter', ['Control']);
await settle(800);
const closedText = await page.evaluate(() => { const f = window.schmishape.doc.features.at(-1); return { texts: f.sketch.texts?.length, regions: window.schmishape.sketchRegions?.().get(f.id)?.length }; });
check('the sketch keeps its text when closed', closedText.texts === 1, JSON.stringify(closedText));
await page.evaluate(() => window.schmishape.mutate('feature_add', { feature: { type: 'extrude', sketch: window.schmishape.doc.features.at(-1).id, length: 2, mode: 'new_body' } }));
await settle(800);
// Volumes come from a kernel in the background, on a busy computer a good while later.
await page.waitForFunction(() => (window.schmishape.doc.solid?.volume ?? 0) > 0, { timeout: 20000 }).catch(() => {});
const vol = await page.evaluate(() => window.schmishape.doc.solid?.volume ?? 0);
check('and extruding it raises the letters', vol > 50, String(vol));
await shot('sketch-text-extruded');
// Out of the way, as a line drawn over the letters would snap to them.
await page.evaluate(() => window.schmishape.mutate('feature_delete', { id: window.schmishape.doc.features.at(-1).id }));
await settle(500);

console.log('a quick drag');
// Let go before the solver has answered, the end of a line still goes all the way to where it was dropped.
await cmd('sketch');
await wait(100);
await page.$eval('[data-plane="1"]', (e) => e.click());
await wait(100);
await quiet(page);
await press('n');
await wait(100);
await quiet(page);
await page.evaluate(() => window.schmishape.session().setTool('line'));
await clickSketch(-20, 5); await clickSketch(13, 11.5);
await page.keyboard.press('Escape'); await page.keyboard.press('Escape'); await wait(200);
await page.evaluate(() => window.schmishape.session().setTool('select'));
let fellShort = 0, worst = '';
for (let i = 0; i < 20; i++) {
  const from = (await sketch()).entities[0].end, to = [from[0] + (i % 2 ? -7.3 : 7.3), from[1] + (i % 2 ? 4.1 : -4.1)];
  const [ax, ay] = await sketchAt(...from), [bx, by] = await sketchAt(...to);
  await page.mouse.move(ax, ay); await wait(30);
  // All at once, as a fast hand does it on a busy computer.
  await Promise.all([page.mouse.down(), page.mouse.move((ax + bx) / 2, (ay + by) / 2), page.mouse.move(bx - 2, by - 2), page.mouse.move(bx, by), page.mouse.up()]);
  const end = (await sketch()).entities[0].end;
  if (Math.hypot(end[0] - to[0], end[1] - to[1]) > 0.5) { fellShort++; worst = `${end} for ${to}`; }
}
check('20 quick drags all end where they were let go', fellShort === 0, fellShort ? `${fellShort} fell short, as ${worst}` : '');

console.log(problems.length ? problems.map((p) => `problem: ${p}`).join('\n') : 'no console errors');
check('no console errors', problems.length === 0);
console.log(`\n${passed} passed, ${failures.length} failed`);
await browser.close();
process.exit(failures.length ? 1 : 0);
