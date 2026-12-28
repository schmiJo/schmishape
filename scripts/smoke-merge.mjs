// Merging branches, in headless Chrome: what both changed is chosen between, the rest comes together, what's left out and
// what can't be built then, merging again, and the other way.
// Usage: node scripts/smoke-merge.mjs <url> <screenshot folder>
import puppeteer from 'puppeteer-core';
import { mkdirSync } from 'node:fs';

const url = process.argv[2] ?? 'http://localhost:5183/', out = process.argv[3] ?? '/tmp/schmishape-merge';
mkdirSync(out, { recursive: true });
const browser = await puppeteer.launch({
  executablePath: process.env.CHROME ?? '/usr/bin/google-chrome', headless: 'new',
  args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
  defaultViewport: { width: 1440, height: 900 },
});
let passed = 0;
const failures = [], problems = [];
const check = (name, ok, detail = '') => {
  if (ok) { passed++; console.log(`  ok   ${name}`); } else { failures.push(name); console.log(`  FAIL ${name}  ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`); }
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const open = async () => {
  const p = await browser.newPage();
  await p.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'light' }]);
  p.on('console', (m) => { if (m.type() === 'error') problems.push(`console: ${m.text()}`); });
  p.on('pageerror', (e) => problems.push(`page: ${e.message}`));
  return p;
};
let page = await open();
const quiet = async (p = page) => {
  await p.waitForFunction(() => window.schmishape?.engine && window.schmishape.booted?.() !== false && document.querySelector('[data-testid=file-menu]') && !window.schmishape.opens() && !window.schmishape.busy() && !document.querySelector('.spinner'), { timeout: 60000 });
  await wait(300);
};
const S = (f, ...a) => page.evaluate(f, ...a);
const add = async (name, feature, args = {}) => { await S((n, f, a) => window.schmishape.mutate('feature_add', { feature: f, name: n, ...a }).then(() => {}), name, feature, args); await wait(150); };
const box = (name, dz = 10) => add(name, { type: 'solid', shape: 'box', dx: 20, dy: 20, dz, mode: 'new_body' });
const features = (p = page) => p.evaluate(() => window.schmishape.doc.features.map((f) => f.name));
const panel = async () => { if (!(await page.$('[data-testid=versions-panel]'))) await page.click('[data-testid=versions-button]'); await page.waitForSelector('[data-testid=version-now]'); };
const names = () => page.$$eval('[data-version]', (l) => l.map((x) => x.dataset.version));
const heads = () => page.$$eval('[data-branch]', (l) => l.map((x) => x.dataset.branch));
const save = async (name) => { await panel(); await page.type('[data-testid=version-name]', name); await page.click('[data-testid=version-create]'); await page.waitForSelector(`[data-version="${name}"]`); await wait(150); };
/** What a row says once it's worked out. */
const says = async (row, want) => {
  const at = `${row} .version-summary`;
  const ok = await page.waitForFunction((s, w) => document.querySelector(s)?.textContent.includes(w), { timeout: 12000 }, at, want).then(() => true, () => false);
  return [ok, await page.$eval(at, (e) => e.textContent).catch(() => 'no such row')];
};
const act = (row, what) => page.$eval(`${row} [data-action=${what}]`, (e) => e.click());
const reopened = async (f) => { await Promise.all([page.waitForNavigation({ waitUntil: 'load' }), f()]); await quiet(); };
const branch = async (row, name) => { await act(row, 'branch'); await page.waitForSelector('[data-testid=branch-name]'); await page.type('[data-testid=branch-name]', name); await act(row, 'confirm'); };
const now = '[data-testid=version-now]', head = (n) => `[data-branch="${n}"]`, version = (n) => `[data-version="${n}"]`;

await page.goto(url, { waitUntil: 'load' });
await quiet();


const to = (name) => reopened(() => S((n) => { const b = window.schmishape.branches; void b.openThe(b.branches().find((x) => x.name === n).id); }, name));
const off = (name) => S((n) => window.schmishape.branches.branchOff(null, n), name);
const edit = async (name, change) => {
  await S((n, c) => { const f = window.schmishape.doc.features.find((x) => x.name === n), { id, name, label, state, error, suppressed, ...own } = JSON.parse(JSON.stringify(f.feature ?? f)); return window.schmishape.mutate('feature_edit', { id: f.id, feature: { ...own, ...c } }).then(() => {}); }, name, change);
  await wait(150);
};
const merge = async (name) => {
  await panel();
  await act(head(name), 'merge');
  await page.waitForSelector('[data-testid=merge-studio]', { timeout: 15000 });
  await drawn();
};
const drawn = () => page.waitForFunction(() => { const s = document.querySelector('[data-testid=merge-studio]'); return s && !s.dataset.busy && !s.querySelector('.spinner'); }, { timeout: 60000 }).then(() => wait(500));
const clashes = () => page.$$eval('[data-testid=merge-clash]', (l) => l.map((x) => [x.dataset.id, x.innerText.replace(/\n+/g, ' ')]));
const lines = () => page.$$eval('[data-testid=merge-line]', (l) => l.map((x) => [x.dataset.id, x.innerText.replace(/\n+/g, ' ')]));
const take = (id, side) => page.click(`[data-testid=merge-clash][data-id="${id}"] [data-side=${side}]`);
const text = (sel) => page.$eval(sel, (e) => e.textContent).catch(() => null);
const shot = (name) => page.screenshot({ path: `${out}/${name}.png` });
const size = () => S(() => window.schmishape.runTool('bodies_list', {}).then((r) => { const all = JSON.parse(r.content[0].text); return (all.bodies ?? all).map((b) => b.box_max[2] - b.box_min[2]).sort((a, b) => a - b).map((x) => Math.round(x * 100) / 100); }));

await page.goto(url, { waitUntil: 'load' });
await quiet();

console.log('Both changed something');
await box('Base');
await box('Second', 5);
await save('One');
await off('trial');
await edit('Base', { dz: 30 });
await add('Peg', { type: 'solid', shape: 'cylinder', radius: 3, height: 50, mode: 'new_body' });
await to('main');
check('the open branch has its own', JSON.stringify(await size()) === '[5,10]', await size());
await edit('Base', { dz: 15 });
await edit('Second', { dz: 7 });
await add('Knob', { type: 'solid', shape: 'sphere', radius: 4, mode: 'new_body' });
await merge('trial');
let c = await clashes(), l = await lines();
check('what both changed is there once, with what each did', c.length === 1 && /main.*10 → 15 mm/.test(c[0][1]) && /trial.*10 → 30 mm/.test(c[0][1]), c);
check('what only the other did comes in by itself', l.length === 1 && /Peg added/.test(l[0][1]), l);
check('it can’t be merged with something undecided', await page.$eval('[data-testid=merge-accept]', (e) => e.disabled) && (await text('[data-testid=merge-count]')) === '1 to decide', await text('[data-testid=merge-count]'));
await shot('1-undecided');
await take(c[0][0], 'theirs');
await drawn();
check('nothing changed yet', JSON.stringify(await size()) === '[7,8,15]', await size());
check('decided, it can', !(await page.$eval('[data-testid=merge-accept]', (e) => e.disabled)) && (await text('[data-testid=merge-count]')) === '2 of 2 taken', await text('[data-testid=merge-count]'));
await shot('2-decided');
await page.click('[data-testid=merge-view-ours]');
await drawn();
await page.click('[data-testid=merge-view-theirs]');
await drawn();
check('either branch can be looked at', !(await page.$('.merge-stage p.documents-says:not(.aside)')));
await shot('3-theirs');
await page.click('[data-testid=merge-close]');
check('it closes, and nothing is changed', !(await page.$('[data-testid=merge-studio]')) && JSON.stringify(await size()) === '[7,8,15]');
await merge('trial');
check('what was decided is still there', (await text('[data-testid=merge-count]')) === '2 of 2 taken', await text('[data-testid=merge-count]'));
await reopened(() => page.click('[data-testid=merge-accept]'));
check('both are in it', JSON.stringify((await features()).sort()) === '["Base","Knob","Peg","Second"]', await features());
check('with the size that was chosen', JSON.stringify(await size()) === '[7,8,30,50]', await size());
await panel();
check('the versions say so', (await names()).includes('trial merged') && (await names()).includes('Before merging trial'), await names());
await act(version('trial merged'), 'more').catch(() => {});
await shot('4-merged');

console.log('Again, and the other way');
await panel();
await act(head('trial'), 'merge');
check('merged once, there’s nothing more to merge, and it says so', await page.waitForFunction(() => /on main already/.test(document.body.innerText), { timeout: 8000 }).then(() => true, () => false) && !(await page.$('[data-testid=merge-studio]')));
await to('trial');
await edit('Peg', { height: 60 });
await to('main');
await merge('trial');
[c, l] = [await clashes(), await lines()];
check('later only what’s new since comes, on the same step', !c.length && l.length === 1 && /Peg.*50 → 60/.test(l[0][1]), [c, l]);
await reopened(() => page.click('[data-testid=merge-accept]'));
check('and it’s in', JSON.stringify(await size()) === '[7,8,30,60]', await size());
await to('trial');
await merge('main');
[c, l] = [await clashes(), await lines()];
check('the other way it brings what main had', !c.length && l.some(([, x]) => /Knob added/.test(x)) && l.some(([, x]) => /Second.*5 → 7/.test(x)), [c, l]);
await reopened(() => page.click('[data-testid=merge-accept]'));
check('and both are the same', JSON.stringify(await size()) === '[7,8,30,60]', await size());

console.log('Left out, and what can’t be built');
await off('parts');
const line = (id, start, end) => ({ id, type: 'line', start, end });
await add('Extra', { type: 'constrained_sketch', plane: { origin: [0, 0, 0] }, sketch: { format: 'coreshape-sketch', version: 1, entities: [line(1, [50, 0], [60, 0]), line(2, [60, 0], [60, 10]), line(3, [60, 10], [50, 0])], constraints: [] } });
await add('Turned', { type: 'extrude', sketch: await S(() => window.schmishape.doc.features.find((f) => f.name === 'Extra').id), length: 12, mode: 'new_body' });
await box('More', 2);
await to('trial');
await merge('parts');
l = await lines();
const extra = l.find(([, x]) => /^\+?\s*Extra/.test(x)), more = l.find(([, x]) => /More added/.test(x));
await page.click(`[data-testid=merge-line][data-id="${more[0]}"] input`);
await drawn();
check('one that’s left out is counted out', (await text('[data-testid=merge-count]')) === `${l.length - 1} of ${l.length} taken`, await text('[data-testid=merge-count]'));
if (l.some(([, x]) => /Turned added/.test(x))) {
  await page.click(`[data-testid=merge-line][data-id="${extra[0]}"] input`);
  await page.waitForSelector('[data-testid=merge-broken]', { timeout: 20000 }).catch(() => {});
  check('a step without what it’s made from is told, and it can’t be merged so', /Turned needs Extra, which isn’t taken/.test((await text('[data-testid=merge-broken]')) ?? '') && (await page.$eval('[data-testid=merge-accept]', (e) => e.disabled)), await text('.merge-view'));
  await shot('5-broken');
  await page.click(`[data-testid=merge-line][data-id="${extra[0]}"] input`);
  await page.waitForFunction(() => !document.querySelector('[data-testid=merge-broken]'), { timeout: 20000 }).catch(() => {});
  check('and not once it has it again', !(await page.$('[data-testid=merge-broken]')));
} else check('a step made from another was there to test with', false, l);
await reopened(() => page.click('[data-testid=merge-accept]'));
check('without what was left out', !(await features()).includes('More') && (await features()).includes('Extra'), await features());

check('no errors on the page', !problems.length, problems.slice(0, 4).join(' | '));
await browser.close();
console.log(`\n${passed} passed, ${failures.length} failed`);
process.exit(failures.length ? 1 : 0);
