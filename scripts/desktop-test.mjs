// The desktop app: it starts, models, opens files given to it and saves into them. It runs without a window, on a
// profile of its own. Needs a build in dist/. Usage: node scripts/desktop-test.mjs [the packaged app]
import puppeteer from 'puppeteer-core';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createServer } from 'node:net';

const root = join(import.meta.dirname, '..');
const packaged = process.argv[2];
const dir = mkdtempSync(join(tmpdir(), 'schmishape-desktop-'));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
const failures = [];
const check = (name, ok, detail = '') => { ok ? passed++ : failures.push(name); console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? `  (${detail})` : ''}`); };
// The sandbox needs the installed package's rights, which a test has no way to have.
const flags = ['--no-sandbox', '--ozone-platform=headless', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', `--user-data-dir=${join(dir, 'profile')}`];
const [bin, args] = packaged ? [packaged, []] : [createRequire(import.meta.url)('electron'), [join(root, 'desktop/test-main.mjs')]];
const env = { ...process.env, SCHMISHAPE_TEST_SAVE: join(dir, 'picked.schmishape'), XDG_DATA_HOME: join(dir, 'data') };
delete env.ELECTRON_RUN_AS_NODE;
const problems = [];

async function start(...files) {
  const child = spawn(bin, [...args, ...flags, '--remote-debugging-port=0', ...files], { env, stdio: ['ignore', 'ignore', 'pipe'] });
  const address = await new Promise((done, fail) => {
    let said = '';
    const late = setTimeout(() => (child.kill(), fail(new Error(`It didn't start. It said: ${said}`))), 25000);
    child.stderr.on('data', (d) => {
      said += d;
      const m = /DevTools listening on (ws:\S+)/.exec(said);
      if (m) { clearTimeout(late); done(m[1]); }
    });
    child.on('exit', (code) => fail(new Error(`It stopped with ${code}. It said: ${said}`)));
  });
  const browser = await puppeteer.connect({ browserWSEndpoint: address, defaultViewport: null });
  const page = await (await browser.waitForTarget((t) => t.type() === 'page' && t.url().startsWith('app://'))).page();
  page.on('console', (m) => { if (m.type() === 'error') problems.push(m.text()); });
  page.on('pageerror', (e) => problems.push(e.message));
  await up(page);
  return { child, page, stop: async () => { const gone = new Promise((r) => child.once('exit', r)); await page.close(); await Promise.race([gone, wait(8000).then(() => child.kill())]); await browser.disconnect().catch(() => {}); } };
}
/** Up once it has opened what was there: what's modelled before that would be replaced by it. */
const up = async (page) => { await page.waitForFunction(() => window.schmishape && (document.querySelector('[data-testid=empty]') || window.schmishape.doc.features.length), { timeout: 40000 }); await wait(1500); };
const state = (page) => page.evaluate(() => ({ n: window.schmishape.doc.features.length, volume: window.schmishape.doc.solid?.volume ?? 0, tabs: window.schmishape.tabs.tabs().map((t) => t.name), toasts: [...document.querySelectorAll('.toast')].map((t) => t.textContent) }));
const box = (page, size) => page.evaluate((s) => window.schmishape.mutate('feature_add', { name: 'Box', feature: { type: 'solid', shape: 'box', dx: s, dy: s, dz: s, at: { origin: [0, 0, 0] }, mode: 'new_body' } }), size);
const keys = async (page, k, shift) => { await page.keyboard.down('Control'); if (shift) await page.keyboard.down('Shift'); await page.keyboard.press(k); if (shift) await page.keyboard.up('Shift'); await page.keyboard.up('Control'); await wait(1200); };
const pass = async (...files) => { const c = spawn(bin, [...args, ...flags, ...files], { env, stdio: 'ignore' }); await new Promise((r) => c.once('exit', r)); await wait(3000); };

try {
  let a = await start();
  check('the kernel builds in the app', (await box(a.page, 10), near((await state(a.page)).volume, 1000)));
  check('the view draws with WebGL', await a.page.evaluate(() => !!window.schmishape.view.renderer && !document.querySelector('.gl-notice')));
  check('the kernel can have its 4 GB', await a.page.evaluate(() => { const m = new WebAssembly.Memory({ initial: 1, maximum: 65536 }); return m.grow(1) === 1; }));
  check('the page has no way to Node', await a.page.evaluate(() => typeof window.require === 'undefined' && typeof window.process === 'undefined'));
  check('nor to a file it wasn’t given', await a.page.evaluate(() => window.schmishapeDesktop.read('/etc/hostname').then(() => false, () => true)));
  const bridge = await a.page.evaluate(() => window.schmishapeDesktop.bridge);
  check('the bridge’s script is where it says', readFileSync(bridge, 'utf8').includes('Claude Code'), bridge);

  console.log('Claude Code');
  const port = await new Promise((done) => { const l = createServer().listen(0, '127.0.0.1', () => { const { port } = l.address(); l.close(() => done(port)); }); });
  const mcp = spawn(process.execPath, [bridge], { cwd: dir, env: { ...process.env, SCHMISHAPE_PORT: String(port) }, stdio: ['pipe', 'pipe', 'inherit'] });
  const answers = new Map();
  let rest = '';
  mcp.stdout.setEncoding('utf8').on('data', (d) => { const l = (rest + d).split('\n'); rest = l.pop(); for (const x of l) { const m = JSON.parse(x); answers.get(m.id)?.(m); } });
  const rpc = (id, method, params) => new Promise((done) => { answers.set(id, done); mcp.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`); });
  await rpc(1, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } });
  await a.page.evaluate((p) => { localStorage.setItem('schmishape.claude-port', String(p)); location.reload(); }, port);
  await wait(1500);
  await up(a.page);
  await a.page.click('[data-testid=file-menu]');
  await a.page.$eval('.app-menu [data-command=claude]', (e) => e.click());
  await wait(300);
  await a.page.click('[data-testid=claude-switch]');
  await a.page.waitForSelector('[data-testid=claude-connected]', { timeout: 10000 }).catch(() => {});
  const listed = await rpc(2, 'tools/call', { name: 'tabs_list', arguments: {} });
  check('its bridge connects to the app', !listed.result?.isError && /Part Studio 1/.test(JSON.stringify(listed.result)), JSON.stringify(listed.result).slice(0, 90));
  await a.page.click('[data-testid=claude-switch]');
  mcp.stdin.end();
  // Trying a bridge that's gone is said in the console, and is as it should be.
  problems.splice(0, problems.length, ...problems.filter((p) => !/ERR_(CONNECTION|INCOMPLETE|EMPTY)/.test(p)));
  const partText = await a.page.evaluate(() => window.schmishape.documentText());
  const part = join(dir, 'bracket é.coreshape');
  writeFileSync(part, partText);

  console.log('a file opened while it runs');
  // As a file manager gives it, with the space and the accent written as an address has them.
  await pass(pathToFileURL(part).href);
  let s = await state(a.page);
  check('opens in the window that’s there', s.tabs.includes('bracket é') && near(s.volume, 1000), s.tabs.join());
  await box(a.page, 20);
  await keys(a.page, 's');
  check('Ctrl S saves into it', JSON.parse(readFileSync(part, 'utf8')).features.length === 2, (await state(a.page)).toasts.join());

  if (!packaged) {
    console.log('the whole document');
    const whole = env.SCHMISHAPE_TEST_SAVE;
    await keys(a.page, 's', true);
    const first = JSON.parse(readFileSync(whole, 'utf8'));
    check('is saved where the dialog says', first.format && Object.keys(first.entries).length > 0, (await state(a.page)).toasts.join());
    const choose = async (name) => { await keys(a.page, ','); await a.page.click(`[data-theme-choice=${name}]`); await a.page.keyboard.press('Escape'); await wait(400); };
    const nights = () => a.page.evaluate(() => [document.documentElement.dataset.theme, matchMedia('(prefers-color-scheme: dark)').matches].join());
    await choose('light');
    const lit = await nights();
    await choose('dark');
    check('the window goes dark and light with the app', lit === 'light,false' && (await nights()) === 'dark,true', `${lit} ${await nights()}`);
    await a.stop();
    a = await start();
    check('and starts the way it was', (await nights()) === 'dark,true' && JSON.parse(readFileSync(join(dir, 'profile/state.json'), 'utf8')).theme === 'dark', await nights());
    s = await state(a.page);
    check('what was open is there after a restart', s.tabs.includes('bracket é') && s.n === 2, `${s.tabs.join()} ${s.n}`);
    await box(a.page, 5);
    writeFileSync(whole, '');
    await keys(a.page, 's', true);
    check('and is still saved into its file', readFileSync(whole, 'utf8').length > 100, (await state(a.page)).toasts.join());
    const other = join(dir, 'other.schmishape');
    writeFileSync(other, JSON.stringify(first));
    await a.stop();
    a = await start(other);
    await wait(3000);
    await up(a.page);
    s = await state(a.page);
    check('one given at the start opens', s.n === 2, `${s.tabs.join()} ${s.n}`);
    check('once, not each time the page loads', (await wait(2500), (await state(a.page)).n === 2));
    writeFileSync(other, '');
    await keys(a.page, 's', true);
    check('and is saved into from then on', readFileSync(other, 'utf8').length > 100, (await state(a.page)).toasts.join());
  }
  await a.stop();

  if (packaged) {
    console.log('updates');
    const update = () => new Promise((r) => spawn(process.execPath, [join(root, 'scripts/desktop-update.mjs')], { env, stdio: 'ignore' }).once('exit', r));
    await update();
    const at = realpathSync(join(dir, 'data/schmishape/current'));
    const marked = (p) => p.evaluate(() => document.documentElement.dataset.build === 'newer');
    const index = join(at, 'dist/index.html');
    writeFileSync(index, readFileSync(index, 'utf8').replace('<html', '<html data-build="newer"'));
    a = await start();
    check('a newer build in the person’s folder is what starts', await marked(a.page));
    check('with its own bridge for Claude Code', (await a.page.evaluate(() => window.schmishapeDesktop.bridge)).startsWith(join(dir, 'data')) && readFileSync(await a.page.evaluate(() => window.schmishapeDesktop.bridge), 'utf8').includes('Claude Code'));
    check('and what was modelled is still there', (await state(a.page)).tabs.includes('bracket é'));
    await a.stop();
    const made = join(at, 'build.json');
    const built = JSON.parse(readFileSync(made, 'utf8'));
    writeFileSync(made, JSON.stringify({ ...built, shell: built.shell + 1 }));
    a = await start();
    check('one for other window code is left alone', !(await marked(a.page)));
    await a.stop();
    writeFileSync(made, JSON.stringify({ ...built, built: 1 }));
    a = await start();
    check('and so is one older than the package', !(await marked(a.page)));
    await a.stop();
  }
} catch (e) {
  check('it ran to the end', false, e.message);
}
function near(a, b) { return Math.abs(a - b) < 1e-3 * b; }
for (const p of new Set(problems)) console.log(`  problem: ${p}`);
rmSync(dir, { recursive: true, force: true });
console.log(`\n${passed} passed, ${failures.length} failed`);
process.exit(failures.length || problems.length ? 1 : 0);
