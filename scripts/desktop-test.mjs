// The desktop app: it starts, models, opens files given to it and saves into them. It runs without a window, on a
// profile of its own. Needs a build in dist/. Usage: node scripts/desktop-test.mjs [the packaged app] [--windows | --rest]
import puppeteer from 'puppeteer-core';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createServer } from 'node:net';

const root = join(import.meta.dirname, '..');
const only = process.argv.includes('--windows') ? 'windows' : process.argv.includes('--rest') ? 'rest' : null;
const packaged = process.argv.slice(2).find((x) => !x.startsWith('--'));
const dir = mkdtempSync(join(tmpdir(), 'schmishape-desktop-'));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
const failures = [];
const check = (name, ok, detail = '') => { ok ? passed++ : failures.push(name); console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? `  (${detail})` : ''}`); };
// The sandbox needs the installed package's rights, which a test has no way to have.
const flags = ['--no-sandbox', '--ozone-platform=headless', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', `--user-data-dir=${join(dir, 'profile')}`];
const [bin, args] = packaged ? [packaged, []] : [createRequire(import.meta.url)('electron'), [join(root, 'desktop/test-main.mjs')]];
const env = { ...process.env, SCHMISHAPE_TEST_SAVE: join(dir, 'picked.schmishape'), XDG_DATA_HOME: join(dir, 'data'), SCHMISHAPE_TEST_FOLDER: join(dir, 'library'), SCHMISHAPE_TEST_SHOWN: join(dir, 'shown'), SCHMISHAPE_TEST_ASKED: join(dir, 'asked'), SCHMISHAPE_TEST_ANSWER: join(dir, 'answer') };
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
  return { child, page, browser, stop: async () => { const gone = new Promise((r) => child.once('exit', r)); const open = (await browser.pages()).filter((x) => x.url().startsWith('app://')); if (!packaged && open.length === 1) await open[0].evaluate(() => console.log('close this window')).catch(() => {}); else for (const p of open) await p.close().catch(() => {}); await Promise.race([gone, wait(8000).then(() => child.kill())]); await browser.disconnect().catch(() => {}); } };
}
/** Up once it has opened what was there: what's modelled before that would be replaced by it. */
const up = async (page) => { await page.waitForFunction(() => window.schmishape && !window.schmishape.opens?.() && (document.querySelector('[data-testid=empty]') || window.schmishape.doc.features.length), { timeout: 40000 }); await wait(1500); };
const windows = async (a) => (await a.browser.pages()).filter((p) => p.url().startsWith('app://'));
/** The window that comes up when something is done. */
const another = async (a, make) => {
  const before = await windows(a);
  await make();
  for (let i = 0; i < 60; i++) {
    const page = (await windows(a)).find((p) => !before.includes(p));
    if (page) {
      page.on('console', (m) => { if (m.type() === 'error') problems.push(m.text()); });
      page.on('pageerror', (e) => problems.push(e.message));
      await up(page);
      await wait(1500);
      await up(page);
      return page;
    }
    await wait(250);
  }
  throw new Error('No other window came up.');
};
/** Closes a window as its cross does. Cut off from outside it's there again at the next start, as after a crash. */
const close = async (page) => { await page.evaluate(() => console.log('close this window')); await wait(2500); };
const state = (page) => page.evaluate(() => ({ n: window.schmishape.doc.features.length, volume: window.schmishape.doc.solid?.volume ?? 0, tabs: window.schmishape.tabs.tabs().map((t) => t.name), toasts: [...document.querySelectorAll('.toast')].map((t) => t.textContent) }));
const box = (page, size) => page.evaluate((s) => window.schmishape.mutate('feature_add', { name: 'Box', feature: { type: 'solid', shape: 'box', dx: s, dy: s, dz: s, at: { origin: [0, 0, 0] }, mode: 'new_body' } }), size);
const keys = async (page, k, shift) => { await page.keyboard.down('Control'); if (shift) await page.keyboard.down('Shift'); await page.keyboard.press(k); if (shift) await page.keyboard.up('Shift'); await page.keyboard.up('Control'); await wait(1200); };
const pass = async (...files) => { const c = spawn(bin, [...args, ...flags, ...files], { env, stdio: 'ignore' }); await new Promise((r) => c.once('exit', r)); await wait(3000); };

/** Many windows at once, with the questions they ask. */
async function manyWindows() {
  let a = await start();
  console.log('many windows');
  const asked = () => (existsSync(env.SCHMISHAPE_TEST_ASKED) ? readFileSync(env.SCHMISHAPE_TEST_ASKED, 'utf8').trim().split('\n').filter(Boolean).length : 0);
  const answer = (text) => writeFileSync(env.SCHMISHAPE_TEST_ANSWER, text);
  await box(a.page, 10);
  const one = a.page, start1 = await state(one);
  const two = await another(a, () => pass()), three = await another(a, async () => { await two.keyboard.down('Control'); await two.keyboard.down('Shift'); await two.keyboard.press('N'); await two.keyboard.up('Shift'); await two.keyboard.up('Control'); });
  check('a second start and Ctrl Shift N each open an empty one', (await state(two)).n === 0 && (await state(three)).n === 0 && (await windows(a)).length === 3, `${(await windows(a)).length} open`);
  await box(two, 7); await box(three, 8); await box(three, 9);
  await wait(1200);
  await two.reload(); await up(two); await three.reload(); await up(three);
  check('each keeps a document of its own', near((await state(two)).volume, 343) && (await state(three)).n === 2 && (await state(one)).n === start1.n, JSON.stringify([await state(one), await state(two), await state(three)].map((x) => [x.n, x.volume])));
  if (process.env.SCHMISHAPE_TEST_SHOTS) await three.screenshot({ path: join(process.env.SCHMISHAPE_TEST_SHOTS, 'window.png') });
  await two.evaluate(() => window.schmishape && localStorage.setItem('schmishape.theme', 'light')); await wait(600);
  check('settings are the same in all of them', (await one.evaluate(() => document.documentElement.dataset.theme)) === 'light');
  await close(await another(a, () => pass()));
  check('an empty one closes without a question', asked() === 0 && (await windows(a)).length === 3, `${asked()} asked, ${(await windows(a)).length} open`);
  answer('Cancel');
  await close(two);
  check('one with something in no file asks first, and stays if that’s called off', asked() === 1 && (await windows(a)).length === 3, `${asked()} asked`);
  answer('Save');
  await close(two);
  check('it’s saved if that’s the answer, and closes', asked() === 2 && (await windows(a)).length === 2 && JSON.parse(readFileSync(join(dir, 'picked.schmishape'), 'utf8')).entries, `${asked()} asked`);
  const opened = await another(a, () => pass(join(dir, 'picked.schmishape')));
  check('that file opens in a window, with what was in it', near((await state(opened)).volume, 343));
  await wait(1500);
  await close(opened);
  check('and closes without a question when nothing was changed', asked() === 2 && (await windows(a)).length === 2, `${asked()} asked`);
  answer('Close without saving');
  await close(one);
  const asks = asked();
  check('or closed without, if that’s the answer', asks === 3 && (await windows(a)).length === 1, `${asks} asked`);
  const ended = new Promise((r) => a.child.once('exit', r));
  await close(three);
  await Promise.race([ended, wait(8000)]);
  check('the last one closes without a question', asked() === asks && a.child.exitCode !== null, `${asked()} asked`);
  a = await start();
  check('and is there at the next start, by itself', (await state(a.page)).n === 2 && (await windows(a)).length === 1, JSON.stringify([await state(a.page), (await windows(a)).length]));
  const fresh = await another(a, () => pass());
  check('a number that’s used again starts empty', (await state(fresh)).n === 0);
  await box(fresh, 6); await wait(1200);
  // As when the computer is shut down.
  const down = new Promise((r) => a.child.once('exit', r));
  a.child.kill('SIGTERM');
  await Promise.race([down, wait(8000)]);
  a = await start();
  await wait(2500);
  check('ended with several open, all are there again', (await windows(a)).length === 2, String((await windows(a)).length));
  for (const p of (await windows(a)).filter((p) => p !== a.page)) await p.close();
  await a.stop();
}

/** One window, what it's allowed, the files it opens and saves, the list of documents, and updates. */
async function theRest() {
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
  const first0 = a.page;
  a.page = await another(a, () => pass(pathToFileURL(part).href));
  let s = await state(a.page);
  check('opens in a window of its own', s.tabs.includes('bracket é') && near(s.volume, 1000), s.tabs.join());
  check('and the one that was there keeps what it had', !(await state(first0)).tabs.includes('bracket é') && (await state(first0)).n === 1, JSON.stringify(await state(first0)));
  await pass(part);
  check('opened again it’s still one window', (await windows(a)).length === 2);
  if (!packaged) {
    writeFileSync(env.SCHMISHAPE_TEST_ANSWER, 'Close without saving');
    await close(first0);
    check('the first one closes, once it has asked', (await windows(a)).length === 1);
  }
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

    console.log('the list of documents');
    const library = join(dir, 'library'), outside = join(dir, 'outside');
    for (const d of [join(library, 'grippers/old'), join(library, '.hidden'), join(library, 'node_modules'), outside]) mkdirSync(d, { recursive: true });
    const file = JSON.stringify(first);
    for (const f of ['top.schmishape', 'grippers/old/nested.schmishape', '.hidden/hidden.schmishape', 'node_modules/package.schmishape', 'swapped.schmishape']) writeFileSync(join(library, f), file);
    writeFileSync(join(library, 'notes.txt'), 'x');
    writeFileSync(join(outside, 'secret.schmishape'), file);
    symlinkSync(outside, join(library, 'way-out'));
    symlinkSync(library, join(library, 'round'));
    symlinkSync(join(outside, 'secret.schmishape'), join(library, 'linked.schmishape'));
    const listing = () => a.page.evaluate(() => window.schmishapeDesktop.documents());
    const can = (what, id, more) => a.page.evaluate((w, i, m) => window.schmishapeDesktop[w](i, m).then(() => true, () => false), what, id, more);
    let found = await listing();
    const names = () => found.files.map((f) => f.name).sort().join();
    check('it has what was opened and saved with the app, and looks nowhere else unasked', names() === ['bracket é.coreshape', 'other.schmishape', 'picked.schmishape'].sort().join() && !found.folders.length, names());
    check('and knows which one is open', found.files.filter((f) => f.open).map((f) => f.name).join() === 'other.schmishape');
    await a.page.keyboard.down('Shift');
    await a.page.keyboard.press('D');
    await a.page.keyboard.up('Shift');
    await a.page.waitForSelector('[data-testid=documents-add]', { timeout: 10000 });
    await a.page.click('[data-testid=documents-add]');
    await a.page.waitForSelector('[data-document="nested.schmishape"]', { timeout: 10000 });
    found = await listing();
    check('a folder that’s added is looked through, but not hidden ones, packages or links', names() === ['bracket é.coreshape', 'other.schmishape', 'picked.schmishape', 'top.schmishape', 'nested.schmishape', 'swapped.schmishape'].sort().join(), names());
    const idOf = (name) => found.files.find((f) => f.name === name).id;
    check('the page gets ids, not paths it could use', await can('read', idOf('top.schmishape')) && !(await can('read', join(library, 'top.schmishape'))) && !(await can('read', join(outside, 'secret.schmishape'))) && !(await can('read', join(library, 'notes.txt'))));
    check('one in the list can’t be written', !(await can('write', idOf('top.schmishape'), 'x')) && readFileSync(join(library, 'top.schmishape'), 'utf8') === file);
    rmSync(join(library, 'swapped.schmishape'));
    symlinkSync(join(outside, 'secret.schmishape'), join(library, 'swapped.schmishape'));
    check('nor read or opened once a link out of the folder is in its place', !(await can('read', idOf('swapped.schmishape'))) && !(await can('opened', idOf('swapped.schmishape'))) && !(await can('setDocument', idOf('swapped.schmishape'))));
    await a.page.waitForFunction(() => [...document.querySelectorAll('.document')].every((x) => x.querySelector('img, .document-why')), { timeout: 120000 });
    const said = await a.page.$eval('[data-document="swapped.schmishape"] .document-why', (e) => e.textContent);
    check('which its card says, in words', said === 'It can’t be read. That file isn’t in the list of documents any more.', said);
    check('they get their pictures here too', (await a.page.$$eval('.document', (e) => e.filter((x) => x.querySelector('img')).length)) >= 4);
    await a.page.click('[data-document="top.schmishape"]');
    await a.page.waitForFunction(() => window.schmishape.documents.preview()?.shown, { timeout: 60000 });
    check('and one that’s chosen is previewed', true);
    if (process.env.SCHMISHAPE_TEST_SHOTS) await a.page.screenshot({ path: join(process.env.SCHMISHAPE_TEST_SHOTS, 'desktop.png') });
    await a.page.click('[data-testid=documents-show]');
    await wait(300);
    check('Show in folder shows it', existsSync(env.SCHMISHAPE_TEST_SHOWN) && readFileSync(env.SCHMISHAPE_TEST_SHOWN, 'utf8') === join(realpathSync(library), 'top.schmishape'));
    const was = await state(a.page), old = a.page;
    a.page = await another(a, () => old.click('[data-testid=documents-open]'));
    check('opening one from the list takes a window of its own', (await state(a.page)).n === 2 && JSON.stringify((await state(old)).tabs) === JSON.stringify(was.tabs));
    await close(old);
    check('and the one it was opened from, which is saved, closes', (await windows(a)).length === 1);
    writeFileSync(join(library, 'top.schmishape'), '');
    await keys(a.page, 's', true);
    check('one that’s opened from it is saved into from then on', readFileSync(join(library, 'top.schmishape'), 'utf8').length > 100, (await state(a.page)).toasts.join());
    await a.stop();
    a = await start();
    found = await listing();
    check('the folder is remembered after a restart', found.folders.length === 1 && found.files.some((f) => f.name === 'nested.schmishape') && found.files.find((f) => f.open)?.name === 'top.schmishape', names());
    check('and only the window closed last is there again', (await windows(a)).length === 1, `${(await windows(a)).length} open`);
    const nested = idOf('nested.schmishape');
    await a.page.evaluate((id) => window.schmishapeDesktop.removeFolder(id), found.folders[0].id);
    check('and taken away, its files can’t be read any more, and are still there', !(await can('read', nested)) && existsSync(join(library, 'grippers/old/nested.schmishape')));
    rmSync(join(dir, 'other.schmishape'));
    found = await listing();
    check('a file that’s gone isn’t listed', !names().includes('other.schmishape') && !names().includes('nested') && names().includes('top'), names());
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
    check('and what was modelled is still there', (await Promise.all((await windows(a)).map(state))).some((s) => s.tabs.includes('bracket é')));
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
}

try {
  if (only !== 'rest' && !packaged) await manyWindows();
  if (only !== 'windows') await theRest();
} catch (e) {
  check('it ran to the end', false, e.message);
}
function near(a, b) { return Math.abs(a - b) < 1e-3 * b; }
for (const p of new Set(problems)) console.log(`  problem: ${p}`);
rmSync(dir, { recursive: true, force: true });
console.log(`\n${passed} passed, ${failures.length} failed`);
process.exit(failures.length || problems.length ? 1 : 0);
