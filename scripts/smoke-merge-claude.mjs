// Claude Code and branches, over its bridge: it makes one, works there, goes back, and prepares a merge that the person
// accepts in the merge view.
// Usage: node scripts/smoke-merge-claude.mjs <url> <screenshot folder>
import puppeteer from 'puppeteer-core';
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { createServer } from 'node:net';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const url = process.argv[2] ?? 'http://localhost:5183/', out = process.argv[3] ?? '/tmp/schmishape-merge-claude';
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
const drawn = () => page.waitForFunction(() => { const s = document.querySelector('[data-testid=merge-studio]'); return s && !s.dataset.busy && !s.querySelector('.spinner'); }, { timeout: 60000 }).then(() => wait(500));
const text = (sel) => page.$eval(sel, (e) => e.textContent).catch(() => null);
const shot = (name) => page.screenshot({ path: `${out}/${name}.png` });
const size = () => S(() => window.schmishape.runTool('bodies_list', {}).then((r) => { const all = JSON.parse(r.content[0].text); return (all.bodies ?? all).map((b) => b.box_max[2] - b.box_min[2]).sort((a, b) => a - b).map((x) => Math.round(x * 100) / 100); }));

await page.goto(url, { waitUntil: 'load' });
await quiet();

await box('Base');
await box('Second', 5);
await off('trial');
const port = await new Promise((done) => { const s = createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => done(p)); }); });
const child = spawn(process.execPath, [join(dirname(fileURLToPath(import.meta.url)), 'claude-bridge.mjs')], { env: { ...process.env, SCHMISHAPE_PORT: String(port) }, stdio: ['pipe', 'pipe', 'inherit'] });
const asked = new Map();
let next = 1, rest = '';
child.stdout.setEncoding('utf8').on('data', (d) => { const all = (rest + d).split('\n'); rest = all.pop(); for (const x of all) { const m = JSON.parse(x); asked.get(m.id)?.(m); asked.delete(m.id); } });
const call = async (name, args = {}) => {
  const { result, error } = await new Promise((done) => { const id = next++; asked.set(id, done); child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } })}\n`); });
  if (error) return { ok: false, text: error.message };
  const words = result.content.map((x) => x.text ?? '').join('\n');
  let json = null;
  try { json = JSON.parse(words); } catch { /* Words. */ }
  return { ok: !result.isError, text: words, json };
};
await reopened(() => S((p) => { localStorage.setItem('schmishape.claude-port', String(p)); location.reload(); }, port));
await page.click('[data-testid=file-menu]');
await page.$eval('.app-menu [data-command=claude]', (e) => e.click());
await page.waitForSelector('[data-testid=claude-switch]');
await page.click('[data-testid=claude-switch]');
await page.waitForSelector('[data-testid=claude-connected]', { timeout: 10000 });
await page.keyboard.press('Escape');
let r = await call('branches_list');
check('it sees the branches', r.json?.branches.length === 2 && r.json.branches.find((b) => b.open)?.name === 'trial', r.text);
r = await call('branch_new', { name: 'claude' });
check('it makes one and is on it', r.ok && (await call('branches_list')).json.branches.find((b) => b.open)?.name === 'claude', r.text);
check('a name that’s taken is refused', !(await call('branch_new', { name: 'claude' })).ok);
const base = (await call('features_list')).json, idOf = (name) => (base.features ?? base).find((f) => f.name === name)?.id;
r = await call('feature_edit', { id: idOf('Base'), feature: { type: 'solid', shape: 'box', dx: 20, dy: 20, dz: 44, mode: 'new_body' } });
check('what it does is on that one', r.ok, r.text);
r = await call('branch_open', { branch: 'trial' });
// Asked at once, as Claude does.
const after = await call('branches_list');
check('it opens another, and what it asks next waits for that', r.ok && after.json?.branches.find((b) => b.open)?.name === 'trial', `${r.text} ${after.text}`);
await quiet();
await edit('Base', { dz: 33 });
r = await call('merge_prepare', { branch: 'claude' });
const clash = r.json?.tabs.flatMap((t) => t.changes).find((x) => x.conflict);
check('it sees what a merge would bring, and what’s to decide', !!clash && r.json.undecided?.length === 1 && !(await page.$('[data-testid=merge-studio]')), r.text);
check('a choice that isn’t one is refused', !(await call('merge_prepare', { branch: 'claude', choices: { nothing: 'here' } })).ok);
r = await call('merge_prepare', { branch: 'claude', choices: { [clash?.id]: 'there' }, show: true, note: 'The base is higher, so the peg has room.' });
check('decided, it has what would change', !!r.json?.would_change && !r.json.undecided, r.text);
await page.waitForSelector('[data-testid=merge-studio]', { timeout: 10000 }).catch(() => {});
await drawn();
check('the person sees it with its choice and its note', /peg has room/.test((await text('[data-testid=merge-note]')) ?? '') && !(await page.$eval('[data-testid=merge-accept]', (e) => e.disabled)));
await shot('6-claude');
check('it isn’t merged before they accept', (await size()).includes(33), await size());
await reopened(() => page.click('[data-testid=merge-accept]'));
check('and then it is', (await size()).includes(44), await size());
child.stdin.end();

check('no errors on the page', !problems.length, problems.slice(0, 4).join(' | '));
await browser.close();
console.log(`\n${passed} passed, ${failures.length} failed`);
process.exit(failures.length ? 1 : 0);
