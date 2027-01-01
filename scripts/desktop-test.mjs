// The desktop app: it starts, models, opens files given to it and saves into them. It runs without a window, on a
// profile of its own. Needs a build in dist/. Usage: node scripts/desktop-test.mjs [the packaged app] [--windows | --outside | --rest | --tools | --kernel | --breaking | --breaking-dialog | --merge | --joining | --stl | --lending | --onshape | --claude | --slow]
import { project as makeProject, twoParts } from './onshape-project.mjs';
import puppeteer from 'puppeteer-core';
import { spawn, spawnSync } from 'node:child_process';
import { createHash, createHmac } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createServer } from 'node:net';
import { createServer as createSite } from 'node:http';
import { binary, box as block, grid, shifted, sphere, turned } from './stl-shapes.mjs';

const root = join(import.meta.dirname, '..');
const only = process.argv.includes('--slow') ? 'slow' : process.argv.includes('--claude') ? 'claude' : process.argv.includes('--onshape') ? 'onshape' : process.argv.includes('--lending') ? 'lending' : process.argv.includes('--stl') ? 'stl' : process.argv.includes('--joining') ? 'joining' : process.argv.includes('--outside') ? 'outside' : process.argv.includes('--windows') ? 'windows' : process.argv.includes('--rest') ? 'rest' : process.argv.includes('--tools') ? 'tools' : process.argv.includes('--kernel') ? 'kernel' : process.argv.includes('--breaking') ? 'breaking' : process.argv.includes('--breaking-dialog') ? 'breaking-dialog' : process.argv.includes('--merge') ? 'merge' : process.argv.includes('--ahead') ? 'ahead' : null;
const packaged = process.argv.slice(2).find((x) => !x.startsWith('--'));
const dir = mkdtempSync(join(tmpdir(), 'schmishape-desktop-'));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
const failures = [];
const check = (name, ok, detail = '') => { ok ? passed++ : failures.push(name); console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? `  (${detail})` : ''}`); };
// The sandbox needs the installed package's rights, which a test has no way to have.
const flags = ['--no-sandbox', '--password-store=basic', '--ozone-platform=headless', ...(process.env.REAL_GPU ? ['--use-gl=angle', '--use-angle=vulkan', '--enable-features=Vulkan', '--enable-gpu', '--ignore-gpu-blocklist'] : ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist']), `--user-data-dir=${join(dir, 'profile')}`];
const [bin, args] = packaged ? [packaged, []] : [createRequire(import.meta.url)('electron'), [join(root, 'desktop/test-main.mjs')]];
const env = { ...process.env, SCHMISHAPE_TEST_SAVE: join(dir, 'picked.sshape'), XDG_DATA_HOME: join(dir, 'data'), SCHMISHAPE_TEST_FOLDER: join(dir, 'library'), SCHMISHAPE_TEST_SHOWN: join(dir, 'shown'), SCHMISHAPE_TEST_DOCUMENTS: join(dir, 'documents'), SCHMISHAPE_TEST_ASKED: join(dir, 'asked'), SCHMISHAPE_TEST_ANSWER: join(dir, 'answer'), SCHMISHAPE_TEST_REACHED: join(dir, 'reached') };
delete env.ELECTRON_RUN_AS_NODE;
const problems = [];

/** Waits for something to be so, however busy the computer is. */
const until = async (is, most = 600_000) => { for (const t = Date.now(); Date.now() - t < most;) { if (await is()) return true; await wait(50); } return false; };

const started = [];
async function start(...files) {
  const child = spawn(bin, [...args, ...flags, '--remote-debugging-port=0', ...files], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  started.push(child);
  let said = '';
  child.stdout.on('data', (d) => { said += d; });
  const address = await new Promise((done, fail) => {
    const late = setTimeout(() => (child.kill(), fail(new Error(`It didn't start. It said: ${said}`))), 25000);
    child.stderr.on('data', (d) => {
      said += d;
      const m = /DevTools listening on (ws:\S+)/.exec(said);
      if (m) { clearTimeout(late); done(m[1]); }
    });
    child.on('exit', (code) => fail(new Error(`It stopped with ${code}. It said: ${said}`)));
  });
  const browser = await puppeteer.connect({ browserWSEndpoint: address, defaultViewport: null, protocolTimeout: 900_000 });
  const page = await (await browser.waitForTarget((t) => t.type() === 'page' && t.url().startsWith('app://'))).page();
  page.on('console', (m) => { if (m.type() === 'error') problems.push(m.text()); });
  page.on('pageerror', (e) => problems.push(e.message));
  await up(page);
  return { child, page, browser, said: () => said, stop: async () => { const gone = new Promise((r) => child.once('exit', r)); const open = (await browser.pages()).filter((x) => x.url().startsWith('app://')); if (!packaged && open.length === 1) await open[0].evaluate(() => console.log('close this window')).catch(() => {}); else for (const p of open) await p.close().catch(() => {}); await Promise.race([gone, wait(8000).then(() => child.kill())]); await browser.disconnect().catch(() => {}); } };
}
/** Up once it has opened what was there: what's modelled before that would be replaced by it. */
const up = async (page) => { await page.waitForFunction(() => window.schmishape && !window.schmishape.opens?.() && (document.querySelector('[data-testid=empty]') || window.schmishape.doc.features.length || ['assembly', 'drawing'].includes(window.schmishape.tabs.activeTab()?.kind)), { timeout: 600000 }); await wait(1500); };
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
const closeIt = async (page) => { await page.evaluate(() => console.log('close this window')); await wait(2500); };
const state = (page) => page.evaluate(() => (window.__held = window.schmishape.volumeNow().then(() => ({ n: window.schmishape.doc.features.length, volume: window.schmishape.doc.solid?.volume ?? 0, tabs: window.schmishape.tabs.tabs().map((t) => t.name), toasts: [...document.querySelectorAll('.toast')].map((t) => t.textContent) }))));
const box = (page, size) => page.evaluate((s) => window.schmishape.mutate('feature_add', { name: 'Box', feature: { type: 'solid', shape: 'box', dx: s, dy: s, dz: s, at: { origin: [0, 0, 0] }, mode: 'new_body' } }), size);
const keys = async (page, k, shift) => { await page.keyboard.down('Control'); if (shift) await page.keyboard.down('Shift'); await page.keyboard.press(k); if (shift) await page.keyboard.up('Shift'); await page.keyboard.up('Control'); await wait(1200); };
const pass = async (...files) => { const c = spawn(bin, [...args, ...flags, ...files], { env, stdio: 'ignore' }); await new Promise((r) => c.once('exit', r)); await wait(3000); };

const made = (name) => join(dir, 'documents/schmishape', `${name}.sshape`);
const holdsOf = (path) => { try { const e = JSON.parse(readFileSync(path, 'utf8')).entries; return Object.entries(e).filter(([k]) => k.startsWith('schmishape.document.')).reduce((n, [, v]) => n + (JSON.parse(v).features?.length ?? 0), 0); } catch { return -1; } };

/** What another program writes into the file of the open document. */
async function outsideChanges() {
  const a = await start(), opened = a.page;
  console.log('changes from outside');
  await opened.evaluate(() => { const t = document.querySelector('input.title'); t.value = 'Bracket left'; t.dispatchEvent(new Event('change', { bubbles: true })); });
  await box(opened, 7); await box(opened, 4);
  check('the document is in its file by itself', await until(() => holdsOf(made('Bracket left')) === 2, 15_000), `${holdsOf(made('Bracket left'))} features`);
  // Another program, such as Claude Code, writes into the file of an open document.
  const outside = (change) => { const d = JSON.parse(readFileSync(made('Bracket left'), 'utf8')); change(d); writeFileSync(made('Bracket left'), JSON.stringify(d)); };
  const studio = (d) => Object.keys(d.entries).find((k) => k.startsWith('schmishape.document.'));
  await wait(2500);
  await opened.evaluate(() => { window.stillHere = true; window.schmishape.view.renderer.camera.halfH = 33; });
  outside((d) => { const k = studio(d), t = JSON.parse(d.entries[k]); t.features.pop(); d.entries[k] = JSON.stringify(t); });
  const t0 = Date.now();
  check('a change from outside shows by itself', await until(async () => (await state(opened)).n === 1, 15_000), `${Date.now() - t0} ms, ${JSON.stringify(await state(opened))}`);
  check('without the page opening anew or the view moving', await opened.evaluate(() => window.stillHere === true && window.schmishape.view.renderer.camera.halfH === 33));
  await opened.bringToFront(); await opened.keyboard.down('Control'); await opened.keyboard.press('z'); await opened.keyboard.up('Control');
  check('and can be undone, which goes into the file', await until(async () => (await state(opened)).n === 2 && holdsOf(made('Bracket left')) === 2, 15_000), `${holdsOf(made('Bracket left'))}`);
  await wait(2500);
  outside((d) => { const t = JSON.parse(d.entries['schmishape.tabs']); t.tabs.find((x) => x.kind === 'part-studio').name = 'Renamed outside'; d.entries['schmishape.tabs'] = JSON.stringify(t); });
  check('so does a tab renamed outside', await until(() => state(opened).then((x) => x.tabs.includes('Renamed outside'), () => false), 20_000));
  await up(opened); await wait(1500);
  check('with the view as it was', await opened.evaluate(() => Math.abs(window.schmishape.view.renderer.camera.halfH - 33) < 0.01), String(await opened.evaluate(() => window.schmishape.view.renderer.camera.halfH)));
  // Both at once: neither is lost.
  await wait(2500);
  outside((d) => { const k = studio(d), t = JSON.parse(d.entries[k]); t.features.pop(); d.entries[k] = JSON.stringify(t); });
  await box(opened, 3);
  check('changed on both sides, the file’s is shown', await until(() => state(opened).then((x) => x.n === 1, () => false), 15_000), JSON.stringify(await state(opened)));
  check('and what was here is in Versions', await until(() => opened.evaluate(() => new Promise((r) => { const q = indexedDB.open('schmishape-versions'); q.onsuccess = () => { const g = q.result.transaction('versions').objectStore('versions').getAll(); g.onsuccess = () => { q.result.close(); r(g.result.some((v) => /changed from outside/.test(v.name) && Object.entries(v.entries).some(([k, t]) => k.startsWith('schmishape.document.') && JSON.parse(t).features?.length === 3))); }; }; })), 5000));
  // With branches the file has the open one's state, and what's written into it before that is the other one's.
  await up(opened); await wait(2500);
  const press = (sel) => opened.waitForSelector(sel, { timeout: 20_000 }).then(() => opened.$eval(sel, (e) => e.click()));
  const inFile = () => { try { const d = JSON.parse(readFileSync(made('Bracket left'), 'utf8')); return { on: d.graph?.name, n: holdsOf(made('Bracket left')) }; } catch { return {}; } };
  const over = async (f) => { await Promise.all([opened.waitForNavigation({ waitUntil: 'load', timeout: 60_000 }), f()]); };
  if (!(await opened.$('[data-testid=versions-panel]'))) await press('[data-testid=versions-button]');
  await opened.waitForSelector('[data-testid=version-now]');
  await opened.type('[data-testid=version-name]', 'Whole'); await press('[data-testid=version-create]');
  await opened.waitForSelector('[data-version=Whole]');
  await box(opened, 5);
  const onMain = (await state(opened)).n;
  await press('[data-version=Whole] [data-action=branch]');
  await opened.waitForSelector('[data-testid=branch-name]'); await opened.type('[data-testid=branch-name]', 'lighter');
  await over(() => press('[data-version=Whole] [data-action=confirm]'));
  check('the other branch was all in the file before this one opened', inFile().on === 'main' && inFile().n === onMain, JSON.stringify(inFile()));
  outside((d) => { const k = studio(d), t = JSON.parse(d.entries[k]); t.features.length = 1; t.features[0].name = 'Written outside'; d.entries[k] = JSON.stringify(t); });
  await up(opened);
  check('the branch that’s open is what’s in the file', await until(() => inFile().on === 'lighter' && inFile().n === onMain - 1, 30_000), JSON.stringify(inFile()));
  check('and is what’s on the screen', (await state(opened)).n === onMain - 1, JSON.stringify(await state(opened)));
  await over(() => press('[data-branch=main] [data-action=switch]'));
  await up(opened);
  check('what was written before that is on the branch it was written to', await opened.evaluate(() => window.schmishape.doc.features.map((f) => f.name).join()) === 'Written outside', JSON.stringify(await state(opened)));
  check('with what it had before in a version', await opened.waitForSelector('[data-version="Before main was changed from outside"]', { timeout: 15_000 }).then(() => true, () => false));
  check('and the file has that one again, with the panel open', await until(() => inFile().on === 'main' && inFile().n === 1, 20_000), JSON.stringify(inFile()));
  // What looks at the document mustn't count as a change to it, or nothing would ever be quiet enough to be saved.
  await opened.evaluate(() => { window.writes = 0; const set = Storage.prototype.setItem; Storage.prototype.setItem = function (...a) { if (/schmishape\.document\./.test(a[0])) window.writes++; return set.apply(this, a); }; });
  await wait(4000);
  check('and nothing is written while nothing is done', (await opened.evaluate(() => window.writes)) === 0, `${await opened.evaluate(() => window.writes)} writes`);
  await a.stop();
}

/** Claude Code opens the app: app_open in the bridge, and the plugin in claude-plugin/ that starts it. */
async function openedByClaude() {
  console.log('opened by Claude Code');
  const port = await new Promise((done) => { const s = createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => done(p)); }); });
  // The installed app, as far as the bridge can tell: this one, without a window and on the test's profile.
  const app = join(dir, 'schmishape'), said = join(dir, 'claude-said'), quote = (x) => `'${x.replaceAll("'", "'\\''")}'`;
  writeFileSync(app, `#!/bin/sh\n[ -z "$ELECTRON_RUN_AS_NODE" ] || exit 9\nexec ${[bin, ...args, ...flags, '--remote-debugging-port=0'].map(quote).join(' ')} "$@" 2>>${quote(said)}\n`);
  chmodSync(app, 0o755);
  const clients = [];
  const client = (more = {}, command = [process.execPath, join(root, 'scripts/claude-bridge.mjs')]) => {
    const c = spawn(command[0], command.slice(1), { cwd: dir, env: { ...env, SCHMISHAPE_PORT: String(port), SCHMISHAPE_APP: app, ...more }, stdio: ['pipe', 'pipe', 'inherit'] });
    clients.push(c);
    const asked = new Map();
    let n = 1, rest = '';
    c.stdout.setEncoding('utf8').on('data', (d) => { const l = (rest + d).split('\n'); rest = l.pop(); for (const x of l) { const m = JSON.parse(x); asked.get(m.id)?.(m); } });
    const rpc = (method, params) => new Promise((done) => { const id = n++; asked.set(id, done); c.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`); });
    const call = async (name, a = {}) => { const { result: x, error } = await rpc('tools/call', { name, arguments: a }); const text = x ? x.content.map((y) => y.text ?? '').join('\n') : error.message; let json = null; try { json = JSON.parse(text); } catch { /* Words. */ } return { ok: !!x && !x.isError, text, json }; };
    return { rpc, call, stop: () => new Promise((r) => { c.once('exit', r); c.stdin.end(); }) };
  };
  const nobody = (x) => spawnSync('pgrep', ['-f', x]).status !== 0;

  // What there is without an app, and with one from before.
  const none = client({ SCHMISHAPE_APP: join(dir, 'nothing') });
  const list = (await none.rpc('tools/list')).result.tools, opener = list.find((x) => x.name === 'app_open');
  check('app_open is among the tools, and isn’t said to change nothing', !!opener && opener.annotations.readOnlyHint === false);
  const missing = await none.call('app_open');
  check('without an app it says how to get it, and leaves that to the person', !missing.ok && /schmishape\.deb/.test(missing.text) && /Don't install it for them/.test(missing.text), missing.text.slice(0, 90));
  check('it refuses what it doesn’t know', !(await none.call('app_open', { file: '/etc/passwd' })).ok && !(await none.call('app_open', { name: 5 })).ok);
  mkdirSync(join(dir, 'old/resources'), { recursive: true });
  writeFileSync(join(dir, 'old/schmishape'), `#!/bin/sh\ntouch ${quote(join(dir, 'old/started'))}\n`); chmodSync(join(dir, 'old/schmishape'), 0o755);
  writeFileSync(join(dir, 'old/resources/app.asar'), 'export const SHELL = 6;');
  await none.stop();
  const old = client({ SCHMISHAPE_APP: join(dir, 'old/schmishape') }), older = await old.call('app_open');
  check('one from before this isn’t started, and it says so', !older.ok && /1\.0\.82/.test(older.text) && !existsSync(join(dir, 'old/started')), older.text.slice(0, 90));
  await old.stop();
  writeFileSync(join(dir, 'broken'), '#!/bin/sh\nexit 3\n'); chmodSync(join(dir, 'broken'), 0o755);
  const bad = client({ SCHMISHAPE_APP: join(dir, 'broken') }), failed = await bad.call('app_open');
  check('one that can’t start is said at once', !failed.ok && /ended with 3/.test(failed.text), failed.text.slice(0, 90));
  await bad.stop();

  // The plugin's own start picks the bridge the app would.
  const plugin = ['sh', join(root, 'claude-plugin/bridge.sh')], place = (at, name) => { mkdirSync(join(at, 'bridge/scripts'), { recursive: true }); writeFileSync(join(at, 'bridge/scripts/claude-bridge.mjs'), `process.stdin.on('data', () => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: 1, result: '${name}' }) + '\\n')).on('end', () => process.exit());`); };
  const own = join(dir, 'opt'), home = join(dir, 'home'), later = join(home, 'schmishape/current');
  const which = async (e) => { const c = client({ SCHMISHAPE_RESOURCES: own, XDG_DATA_HOME: home, ...e }, plugin), x = await c.rpc('ping'); await c.stop(); return x.result; };
  const bare = client({ SCHMISHAPE_RESOURCES: own, XDG_DATA_HOME: home }, plugin);
  check('the plugin without an app has only app_open', (await bare.rpc('tools/list')).result.tools.map((x) => x.name).join() === 'app_open' && /schmishape\.deb/.test((await bare.call('app_open')).text));
  await bare.stop();
  place(own, 'package'); writeFileSync(join(own, 'app.asar'), 'x{"built":100,"shell":7,"kernel":"a"}x export const SHELL = 7;');
  check('with one it starts the bridge that came with it', (await which()) === 'package');
  place(later, 'update');
  for (const [build, is] of [[{ built: 200, shell: 7 }, 'update'], [{ built: 50, shell: 7 }, 'package'], [{ built: 200, shell: 8 }, 'package']]) { writeFileSync(join(later, 'build.json'), JSON.stringify(build)); check(`an update ${build.built > 100 ? 'made later' : 'made before'}, for window code ${build.shell}: the ${is}’s`, (await which()) === is); }

  // Nothing is open: it starts the app.
  const a = client(), t0 = Date.now(), first = await a.call('app_open');
  check('it starts the app, which connects by itself', first.ok && /empty document/.test(first.text), `${Date.now() - t0} ms, ${first.text.slice(0, 200)}`);
  const address = /DevTools listening on (ws:\S+)/.exec(readFileSync(said, 'utf8'))?.[1];
  const browser = await puppeteer.connect({ browserWSEndpoint: address, defaultViewport: null, protocolTimeout: 900_000 }), all = () => windows({ browser });
  const one = (await all())[0];
  one.on('pageerror', (e) => problems.push(e.message));
  await up(one);
  check('in one window, with nothing in it', (await all()).length === 1 && (await state(one)).n === 0);
  check('the window says Claude Code is connected, with the switch', await one.waitForSelector('[data-testid=claude-connected]', { timeout: 10_000 }).then(() => one.$eval('[data-testid=claude-switch]', (e) => e.checked)));
  check('and the switch of the other windows is as it was', await one.evaluate(() => localStorage.getItem('schmishape.claude')) === null);
  const made1 = await a.call('feature_add', { name: 'Block', feature: { type: 'solid', shape: 'box', dx: 9, dy: 9, dz: 9, at: { origin: [0, 0, 0] }, mode: 'new_body' } });
  check('what it models is in it', made1.ok && (await state(one)).n === 1, made1.text.slice(0, 120));
  const again = await a.call('app_open');
  check('asked again it opens nothing', again.ok && /Nothing new/.test(again.text) && (await all()).length === 1, again.text);
  await one.reload({ waitUntil: 'load' }); await up(one);
  check('it’s connected again after a reload', (await a.call('tabs_list')).ok);

  // The person's own window is open, and another Claude Code comes.
  const theirs = await another({ browser }, () => one.evaluate(() => window.schmishapeDesktop.newWindow()));
  await box(theirs, 5);
  check('a window the person opens isn’t connected', await theirs.evaluate(() => !document.querySelector('[data-testid=status-claude]')));
  const b = client(), met = await b.call('app_open');
  check('another Claude Code is told one is open already', met.ok && /connected already/.test(met.text) && (await all()).length === 2, met.text.slice(0, 120));
  let fresh;
  const two = await another({ browser }, async () => { fresh = await b.call('app_open', { new_window: true }); });
  check('with new_window it gets one of its own', fresh.ok && (await all()).length === 3 && (await state(two)).n === 0, fresh.text.slice(0, 120));
  await theirs.bringToFront(); await one.bringToFront();
  await b.call('feature_add', { name: 'Hers', feature: { type: 'solid', shape: 'box', dx: 2, dy: 2, dz: 2, at: { origin: [0, 0, 0] }, mode: 'new_body' } });
  await a.call('feature_add', { name: 'Second', feature: { type: 'solid', shape: 'box', dx: 3, dy: 3, dz: 3, at: { origin: [20, 0, 0] }, mode: 'new_body' } });
  check('each works in its own, whichever was used last', (await state(one)).n === 2 && (await state(two)).n === 1 && (await state(theirs)).n === 1, `${(await state(one)).n}, ${(await state(two)).n}, ${(await state(theirs)).n}`);

  // Its document has a name and a file, and no other file is written over.
  const named = await a.call('document_name', { name: 'Phone stand' }), has = () => a.call('tabs_list').then((x) => x.json?.saved_as ?? '');
  check('it names its document, and is told where that’s saved', named.ok && /Phone stand\.sshape/.test(named.text) && await until(() => holdsOf(made('Phone stand')) === 2, 20_000), `${named.text} ${await has()}`);
  check('the file it had under no name is that one', !existsSync(made('Untitled document')) || holdsOf(made('Untitled document')) !== 2);
  const was = readFileSync(made('Phone stand'), 'utf8');
  const c = client();
  let third;
  const three = await another({ browser }, async () => { third = await c.call('app_open', { new_window: true, name: 'Phone stand' }); });
  check('app_open gives a name too', third.ok && /called Phone stand now/.test(third.text) && await three.$eval('input.title', (e) => e.value) === 'Phone stand', third.text.slice(-200));
  await c.call('feature_add', { name: 'Other', feature: { type: 'solid', shape: 'box', dx: 1, dy: 1, dz: 1, at: { origin: [0, 0, 0] }, mode: 'new_body' } });
  check('one of the same name gets a file of its own, and the first stays as it was', await until(() => holdsOf(made('Phone stand 2')) === 1, 20_000) && readFileSync(made('Phone stand'), 'utf8') === was && /Phone stand 2\.sshape$/.test((await c.call('tabs_list')).json.saved_as), (await c.call('tabs_list')).json?.saved_as);
  check('a document needs a name', !(await c.call('document_name', { name: '  ' })).ok);

  // Turned off there, nothing goes anywhere else.
  await two.$eval('[data-testid=claude-switch]', (e) => e.click());
  const off = await b.call('tabs_list');
  check('turned off in its window, it’s told so, and the call goes to no other', !off.ok && /turned Claude Code off/.test(off.text), off.text.slice(0, 120));
  check('and the window says it’s off', /is off in this window/.test(await two.$eval('[data-testid=claude-left]', (e) => e.textContent)) && !(await two.$('[data-testid=claude-command]')));
  await two.reload({ waitUntil: 'load' }); await up(two); await wait(4000);
  check('and it stays off after a reload', await two.evaluate(() => !document.querySelector('[data-testid=status-claude]')));
  check('the other’s goes on', (await a.call('tabs_list')).ok);

  // A page can't have a window opened, or send calls.
  const before = (await all()).length;
  const tries = await Promise.all([{ origin: 'https://example.com' }, { origin: 'http://localhost:5183' }, {}].map((headers) => fetch(`http://127.0.0.1:${port}/pass`, { method: 'POST', headers: { ...headers, 'x-schmishape-bridge': headers.origin ? '1' : '' }, body: JSON.stringify({ name: 'app_open', args: { new_window: true } }) }).then((r) => r.status)));
  await wait(1500);
  check('a page can’t have a window opened', tries.every((x) => x >= 400) && (await all()).length === before, tries.join());

  if (!(await one.$('[data-testid=claude-panel]'))) await one.click('[data-testid=status-claude]');
  await a.stop(); await b.stop(); await c.stop();
  const left = (p) => p.$eval('[data-testid=claude-left]', (e) => e.textContent).catch(() => '');
  check('once Claude Code has ended, its window says so, and that the document stays', await until(async () => /isn’t connected any more.*stays/.test(await left(one)), 15_000), await left(one));
  check('and doesn’t tell how to set it up', !(await one.$('[data-testid=claude-command]')));
  await one.reload({ waitUntil: 'load' }); await up(one);
  await one.click('[data-testid=status-claude]');
  check('after a reload too, with the document still there', await until(async () => /isn’t connected any more/.test(await left(one)), 10_000) && (await state(one)).n === 2, await left(one));
  const back = client();
  check('another Claude Code connects to it again', (await back.call('tabs_list')).ok && await one.waitForSelector('[data-testid=claude-connected]', { timeout: 10_000 }).then(() => true, () => false));
  await back.stop();
  // That nothing answers at the bridge's port is what this was about. The console says so a little after the bridge is gone.
  await until(() => problems.some((p) => /ERR_(INCOMPLETE_CHUNKED_ENCODING|CONNECTION_REFUSED)/.test(p)), 5_000);
  await wait(500);
  for (const p of problems.splice(0)) if (!/ERR_(INCOMPLETE_CHUNKED_ENCODING|CONNECTION_REFUSED)/.test(p)) problems.push(p);
  for (const p of await all()) await p.evaluate(() => console.log('close every window')).catch(() => {});
  const gone = await until(() => nobody(join(dir, 'profile')), 20_000);
  check('and the app ends when its windows are closed', gone);
  await browser.disconnect().catch(() => {});
  if (!gone) spawnSync('pkill', ['-f', join(dir, 'profile')]);
}

/** Many windows at once, with the questions they ask. */
async function manyWindows() {
  let a = await start();
  console.log('many windows');
  let questions = 0, says = 'cancel';
  const asked = () => questions;
  const answer = (what) => { says = what; };
  // The question is in the window, and is answered there.
  const close = async (page) => {
    await closeIt(page);
    if (page.isClosed() || !(await page.$('[data-testid=closing]').catch(() => null))) return;
    questions++;
    if (process.env.SCHMISHAPE_TEST_SHOTS) await page.screenshot({ path: join(process.env.SCHMISHAPE_TEST_SHOTS, 'closing.png') });
    await page.click(`[data-answer=${says}]`).catch(() => {});
    await wait(2500);
  };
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
  const names = () => readdirSync(join(dir, 'documents/schmishape')).sort();
  check('each was saved by itself, into a file of its own', await until(() => existsSync(join(dir, 'documents/schmishape')) && names().length === 3, 15_000), JSON.stringify(existsSync(join(dir, 'documents/schmishape')) && names()));
  await two.evaluate(() => { const t = document.querySelector('input.title'); t.value = 'Bracket / left'; t.dispatchEvent(new Event('change', { bubbles: true })); });
  check('a new name for the document is one for its file', await until(() => existsSync(made('Bracket left')) && names().length === 3, 10_000), names().join());
  const call = (page, name) => page.evaluate((v) => { const t = document.querySelector('input.title'); t.value = v; t.dispatchEvent(new Event('change', { bubbles: true })); }, name);
  // From before the ending was .sshape.
  const before = (name) => join(dir, 'documents/schmishape', `${name}.schmishape`);
  writeFileSync(before('Taken'), 'an older one');
  await call(two, 'Taken');
  check('a name that’s taken under the old ending is taken', await until(() => existsSync(made('Taken 2')), 10_000) && !existsSync(made('Taken')) && readFileSync(before('Taken'), 'utf8') === 'an older one', names().join());
  rmSync(before('Taken'));
  await call(two, 'Bracket left');
  await until(() => existsSync(made('Bracket left')), 10_000);
  await box(two, 4);
  await close(two);
  check('it closes without a question, with the last change in the file', asked() === 0 && (await windows(a)).length === 2 && holdsOf(made('Bracket left')) === 2, `${asked()} asked, ${holdsOf(made('Bracket left'))} features`);
  const opened = await another(a, () => pass(made('Bracket left')));
  check('that file opens in a window, with what was in it', (await state(opened)).n === 2);

  await close(opened);
  check('and closes without a question', asked() === 0 && (await windows(a)).length === 2, `${asked()} asked`);
  // Only when it can't be saved is there something to ask.
  rmSync(join(dir, 'documents'), { recursive: true }); writeFileSync(join(dir, 'documents'), 'in the way');
  await box(one, 5);
  answer('cancel');
  await close(one);
  check('one that can’t be saved asks, and stays if that’s called off', asked() === 1 && (await windows(a)).length === 2, `${asked()} asked`);
  rmSync(join(dir, 'documents'));
  await close(one);
  check('and closes once it can be', asked() === 1 && (await windows(a)).length === 1, `${asked()} asked`);
  const asks = asked();
  const ended = new Promise((r) => a.child.once('exit', r));
  await close(three);
  await Promise.race([ended, wait(8000)]);
  check('the last one closes without a question', asked() === asks && a.child.exitCode !== null, `${asked()} asked`);
  // Its file gets the old ending, as one from before has.
  const at = join(dir, 'profile/state.json'), was = JSON.parse(readFileSync(at, 'utf8')), last = Object.values(was.windows).find((w) => w.path?.endsWith('.sshape')), old = last.path.replace(/sshape$/, 'schmishape');
  if (existsSync(last.path)) renameSync(last.path, old);
  last.path = old;
  writeFileSync(at, JSON.stringify(was));
  a = await start();
  check('and is there at the next start, by itself', (await state(a.page)).n === 2 && (await windows(a)).length === 1, JSON.stringify([await state(a.page), (await windows(a)).length]));
  await call(a.page, 'From before');
  check('a file with the old ending keeps it with a new name', await until(() => existsSync(before('From before')), 10_000) && !existsSync(made('From before')) && holdsOf(before('From before')) === 2, `${names().join()}, ${JSON.stringify(Object.values(JSON.parse(readFileSync(at, 'utf8')).windows).map((w) => [w.path?.split('/').pop(), w.auto, !!w.stamp]))}`);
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
  // Quit from the dock: every window is told to close at once.
  const quit = new Promise((r) => a.child.once('exit', r));
  await a.page.evaluate(() => console.log('close every window'));
  await Promise.race([quit, wait(8000)]);
  check('told to close all at once, the app ends without a question', a.child.exitCode !== null);
  a = await start();
  await wait(2500);
  check('and they’re all there at the next start', (await windows(a)).length === 2, String((await windows(a)).length));
  // One that hangs can't hold up its own closing.
  const stuck = (await windows(a)).find((p) => p !== a.page);
  void stuck.evaluate(() => { console.log('close this window'); const t = Date.now(); while (Date.now() - t < 20000); }).catch(() => {});
  await wait(8000);
  check('one that hangs closes all the same', a.child.exitCode === null && (await windows(a)).length === 1, String((await windows(a)).length));
  await a.stop();
  a = await start();
  await wait(2500);
  check('and what was in it is there at the next start', (await windows(a)).length === 2, String((await windows(a)).length));
  for (const p of (await windows(a)).filter((p) => p !== a.page)) await p.close();
  await a.stop();
}

/** One window, what it's allowed, the files it opens and saves, the list of documents, and updates. */
/** The import from Onshape with the person's keys, against a server of the test's own: what it sends, counts, keeps and says. */
async function onshape() {
  console.log('Onshape');
  // A profile of its own, as what's imported would be in the way of the other tests.
  const at = flags.findIndex((f) => f.startsWith('--user-data-dir=')), before = [flags[at], env.SCHMISHAPE_TEST_DOCUMENTS];
  const profile = join(dir, 'onshape-profile');
  flags[at] = `--user-data-dir=${profile}`;
  env.SCHMISHAPE_TEST_DOCUMENTS = join(dir, 'onshape-documents');
  const ACCESS = 'AccessKeyOfTheTest123456', SECRET = 'ThisSecretMustNeverBeSeenAnywhere0123456789abcdef';
  const D = 'd'.repeat(24), W = 'a'.repeat(24), V = 'b'.repeat(24), E = ['1', '2', '3'].map((x) => x.repeat(24));
  const tab = (e, wvm = 'w', id = W, host = 'cad.onshape.com') => `https://${host}/documents/${D}/${wvm}/${id}${e ? `/e/${e}` : ''}`;

  const given = (btType, parameterId, more) => ({ btType, parameterId, ...more });
  const depth = (mm) => JSON.stringify({ btType: 'BTFeatureListResponse-2457', sourceMicroversion: 'b'.repeat(24), features: [
    { btType: 'BTMSketch-151', featureType: 'newSketch', featureId: 'Fs', name: 'Round', constraints: [], entities: [{ btType: 'BTMSketchCurve-4', entityId: 'c', centerId: 'c.center', geometry: { btType: 'BTCurveGeometryCircle-115', radius: 0.01, xCenter: 0, yCenter: 0, xDir: 1 } }],
      parameters: [given('BTMParameterQueryList-148', 'sketchPlane', { queries: [{ btType: 'BTMIndividualQuery-138', deterministicIds: ['JDC'] }] })] },
    { btType: 'BTMFeature-134', featureType: 'extrude', featureId: 'Fe', name: 'Disc', parameters: [given('BTMParameterEnum-145', 'bodyType', { value: 'SOLID' }), given('BTMParameterEnum-145', 'operationType', { value: 'NEW' }), given('BTMParameterEnum-145', 'endBound', { value: 'BLIND' }), given('BTMParameterQuantity-147', 'depth', { expression: `${mm} mm` }),
      given('BTMParameterQueryList-148', 'entities', { queries: [{ btType: 'BTMIndividualSketchRegionQuery-140', featureId: 'Fs', queryString: 'query = qSketchRegion(id + "Fs", true);' }] })] },
  ] });
  /** With a feature between the two that there's nothing for here. */
  const spring = (text) => { const d = JSON.parse(text); d.features.splice(1, 0, { btType: 'BTMFeature-134', featureType: 'helix', featureId: 'Fh', name: 'Spring', parameters: [] }); return JSON.stringify(d); };
  const TABS = JSON.stringify([{ id: E[0], name: 'Disc v1.2', type: 'Part Studio', elementType: 'PARTSTUDIO' }, { id: E[1], name: 'Response plate', type: 'Part Studio', elementType: 'PARTSTUDIO' }, { id: E[2], name: 'All of it', type: 'Assembly', elementType: 'ASSEMBLY' }]);

  // A whole project: one of each kind of tab there is.
  const P = 'f'.repeat(24), T = ['4', '5', '6', '7', '8', '9', 'ab', 'cd', 'ef'].map((x) => x.repeat(24 / x.length));
  const WHOLE = JSON.stringify([['Base', 'PARTSTUDIO'], ['Arm', 'PARTSTUDIO'], ['Sizes', 'VARIABLESTUDIO'], ['Joint', 'ASSEMBLY'], ['Machine', 'ASSEMBLY'], ['Machine parts', 'BILLOFMATERIALS'], ['Motor.step', 'BLOB'], ['Sheet', 'APPLICATION', 'onshape-app/drawing'], ['Odd one', 'TABLE']].map(([name, elementType, dataType], i) => ({ id: T[i], name, elementType, dataType })));

  const all0 = makeProject(P, T, D);
  const project = (path) => {
    const e = /\/e\/(\w+)/.exec(path)?.[1];
    if (path.endsWith('/elements')) return WHOLE;
    if (path.endsWith('/contents')) return JSON.stringify(all0.folders);
    if (path.endsWith('/variables')) return JSON.stringify(all0.variables);
    if (path.includes('/assemblies/')) return JSON.stringify(all0[e].assembly);
    if (path.endsWith('/bodydetails')) return JSON.stringify({ bodies: [] });
    return e === T[1] ? depth(3).replace('"3 mm"', '"#thick"') : twoParts(depth(5));
  };

  // What was sent, and what the next request gets if it's not the usual.
  const sent = [], badly = [];
  let next = null;
  const site = createSite((q, a) => {
    const [path, query = ''] = q.url.split('?');
    sent.push({ host: q.headers.host, path, method: q.method, headers: q.headers });
    const sign = createHmac('sha256', SECRET).update(`${q.method}\n${q.headers['on-nonce']}\n${q.headers.date}\n${q.headers['content-type']}\n${path}\n${query}\n`.toLowerCase()).digest('base64');
    if (q.headers.authorization !== `On ${ACCESS}:HmacSHA256:${sign}` || !/^[a-z0-9]{16,}$/i.test(q.headers['on-nonce'])) badly.push(q.url);
    if (next) return next(a, q);
    a.writeHead(200, { 'content-type': 'application/json', 'x-rate-limit-remaining': '2987' });
    a.end(path.includes(P) ? project(path) : path.endsWith('/elements') ? TABS : path.endsWith('/features') ? (path.includes(E[1]) ? spring(depth(3)) : depth(5)) : '{}');
  });
  await new Promise((r) => site.listen(0, '127.0.0.1', r));
  env.SCHMISHAPE_TEST_ONSHAPE = String(site.address().port);

  const heard = [], outputs = [];
  let a, page;
  const attend = (p) => p.on('console', (m) => heard.push(m.text()));
  const sel = (id) => `[data-testid=onshape-${id}]`;
  const text = (id) => page.$eval(sel(id), (e) => e.textContent).catch(() => null);
  const press = (id) => page.$eval(sel(id), (e) => e.click());
  const off = (id) => page.$eval(sel(id), (e) => e.disabled).catch(() => null);
  /** The number a button says. */
  const cost = async (id) => Number(/(\d+|no) calls?$/.exec(await text(id))?.[1].replace('no', '0'));
  /** Waits until nothing's going on. What was imported is opened, and the panel is back, as it closes for an import. */
  const idle = async () => {
    await wait(150);
    await page.waitForFunction(() => !['running', 'stopping'].includes(document.querySelector('[data-testid=onshape-job]')?.dataset.state), { timeout: 60000 });
    await page.evaluate(() => (document.querySelector('[data-testid=onshape-job-open]') ?? document.querySelector('[data-testid=onshape-job-details]'))?.click());
    if (!(await page.$(sel('panel')))) await panel();
    await page.waitForFunction(() => !document.querySelector('[data-testid=onshape-limit]')?.disabled);
    await wait(150);
  };
  const fill = async (id, value) => { await page.$eval(sel(id), (e, v) => { e.value = v; e.dispatchEvent(new InputEvent('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); }, value); await idle(); };
  const panel = async () => {
    await page.click('[data-testid=file-menu]');
    await page.waitForSelector('.app-menu [data-command="import.onshape"]'); await page.$eval('.app-menu [data-command="import.onshape"]', (e) => e.click());
    await page.waitForSelector(sel('calls'));
  };
  const begin = async () => { a = await start(); page = a.page; outputs.push(a.said); attend(page); await panel(); };
  const shot = async (name) => { if (!process.env.SCHMISHAPE_TEST_SHOTS) return; await page.setViewport({ width: 1280, height: 900 }); await wait(400); await page.screenshot({ path: join(process.env.SCHMISHAPE_TEST_SHOTS, `onshape-${name}.png`) }); await page.setViewport(null); };
  const enter = async (secret = SECRET) => { await page.type(sel('access'), ACCESS); await page.type(sel('secret'), secret); await press('keep'); await idle(); };
  const today = async () => Number(/^(\d+) of/.exec(await text('calls'))[1]);
  const onDisk = () => { try { return Object.values(JSON.parse(readFileSync(join(profile, 'onshape/calls.json'), 'utf8')).days).reduce((n, k) => n + k, 0); } catch { return 0; } };
  const all = (d) => (existsSync(d) ? readdirSync(d, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => join(e.parentPath, e.name)) : []);
  /** Everywhere the secret could have got to. */
  const leaked = async () => {
    const page1 = await page.evaluate(async () => JSON.stringify([document.documentElement.outerHTML, [...document.querySelectorAll('input, textarea')].map((e) => e.value), { ...localStorage }, { ...sessionStorage }, window.schmishape.documentText(), await window.schmishapeDesktop.onshape.state(), Object.values(window).filter((v) => typeof v === 'string')]));
    const forms = [SECRET, Buffer.from(SECRET).toString('base64'), Buffer.from(`${ACCESS}:${SECRET}`).toString('base64')];
    const places = [['the page', page1], ['the console', heard.join('\n')], ['the log', outputs.map((f) => f()).join('\n')], ['what was sent', JSON.stringify(sent)], ...[...all(profile), ...all(env.SCHMISHAPE_TEST_DOCUMENTS)].map((f) => { try { return [f, readFileSync(f, 'latin1')]; } catch { return [f, '']; } })];
    return places.filter(([, t]) => forms.some((f) => t.includes(f))).map(([w]) => w);
  };

  // Without a keyring.
  delete env.SCHMISHAPE_TEST_KEYRING;
  await begin();
  check('without a keyring it says that the keys go when the app closes', /only kept until the app closes/.test(await text('safe')));
  await fill('address', 'https://cad.onshape.com.example.org/documents/a/w/b/e/c');
  check('an address elsewhere is refused', (await page.$(sel('tabs'))) === null && /isn’t the address/.test(await page.$eval('.onshape-panel', (e) => e.textContent)));
  check('and by the app’s own side too', await page.evaluate(async () => {
    const o = window.schmishapeDesktop.onshape, w = { kind: 'tabs', host: 'cad.onshape.com', did: 'a', wvm: 'w', wvmid: 'b' };
    const tries = [{ ...w, host: 'cad.onshape.com.example.org' }, { ...w, host: 'example.org/x.onshape.com' }, { ...w, host: 'me@cad.onshape.com' }, { ...w, kind: 'users' }, { ...w, kind: 'constructor' }, { ...w, did: '../x' }, { ...w, wvm: 'x' }, { ...w, kind: 'features' }, null];
    return (await Promise.all(tries.map((t) => o.get(t, 'again')))).every((r) => /isn’t the address/.test(r.error));
  }));
  await fill('address', tab(E[0]));
  check('without keys nothing can be sent', (await off('bring')) === true && (await off('list')) === true && /need/.test(await page.evaluate((t) => window.schmishapeDesktop.onshape.get(t, 'fetch').then((r) => r.error), { kind: 'tabs', host: 'cad.onshape.com', did: D, wvm: 'w', wvmid: W })));
  await enter();
  check('they can be used', /until the app closes/.test(await text('keys')) && !existsSync(join(profile, 'onshape/keys')), await text('keys'));
  check('and none of that has sent or counted anything', sent.length === 0 && onDisk() === 0);
  let found = await leaked();
  check('the secret is nowhere', !found.length, found.join());
  await a.stop();
  await begin();
  check('and is forgotten at the next start', (await page.$(sel('keys-form'))) !== null);
  await a.stop();

  // With one.
  env.SCHMISHAPE_TEST_KEYRING = '1';
  await begin();
  check('with a keyring it says they’re encrypted', /encrypted with its keyring/.test(await text('safe')));
  await shot('keys');
  await enter('short');
  check('half a key is refused in words', /whole keys/.test(await text('wrong')), await text('wrong'));
  await enter();
  check('the keys are stored', /stored on this computer, encrypted/.test(await text('keys')) && existsSync(join(profile, 'onshape/keys')) && (await page.$(sel('keys-form'))) === null);

  await fill('address', tab(E[0]));
  check('a tab’s address says one call, and sends none yet', (await cost('bring')) === 1 && sent.length === 0, await text('bring'));
  // The count has to be on the disk by the time the request is here.
  let counted = -1;
  next = (r) => { counted = onDisk(); next = null; r.writeHead(200, { 'x-rate-limit-remaining': '2987' }); r.end(depth(5)); };
  await press('bring'); await idle();
  await page.waitForSelector(sel('result')); await up(page);
  check('one click is one call', sent.length === 1 && sent[0].method === 'GET' && sent[0].host === 'cad.onshape.com' && sent[0].path === `/api/v9/partstudios/d/${D}/w/${W}/e/${E[0]}/features`, JSON.stringify(sent.map((s) => s.path)));
  check('which was counted before it was sent', counted === 1 && (await today()) === 1, `${counted}`);
  check('and signed as Onshape wants it', badly.length === 0, badly.join());
  check('the part is built from it', near((await state(page)).volume, Math.PI * 500), `${(await state(page)).volume}`);
  check('what Onshape’s header says is left is shown', /2,987/.test(await text('calls')), await text('calls'));
  check('the second time says no calls', (await cost('bring')) === 0 && /saved/.test(await text('tabs')), await text('tabs'));
  await press('bring'); await idle(); await up(page);
  check('and sends none', sent.length === 1 && (await state(page)).tabs.length >= 2 && (await today()) === 1);
  check('fetching again says what it costs', (await cost('again')) === 1);
  await press('again'); await idle(); await up(page);
  check('and does just that', sent.length === 2 && (await today()) === 2);

  await press('list'); await idle();
  check('the document’s tabs take one', sent.length === 3 && sent[2].path === `/api/v10/documents/d/${D}/w/${W}/elements` && (await page.$$('.onshape-tabs [data-tab]')).length === 2, await text('tabs'));
  check('with the one of the address ticked', (await page.$eval(`[data-tab="${E[0]}"]`, (e) => e.checked)) && !(await page.$eval(`[data-tab="${E[1]}"]`, (e) => e.checked)));
  const ticks = () => page.$$eval('.onshape-tabs [data-tab]', (l) => l.map((e) => +e.checked).join('')), boxed = () => page.$eval('[data-all=tab]', (e) => (e.indeterminate ? 'some' : e.checked ? 'all' : 'none'));
  const some = await boxed();
  await page.click('[data-all=tab]');
  const every = [await ticks(), await boxed()];
  await page.click('[data-all=tab]');
  check('one box ticks all of them, and none', some === 'some' && every.join() === '11,all' && (await ticks()) === '00' && (await boxed()) === 'none' && (await off('bring')) === true, [some, every, await ticks()].join());
  await page.click(`[data-tab="${E[0]}"]`);
  await page.keyboard.down('Shift'); await page.click(`[data-tab="${E[1]}"]`); await page.keyboard.up('Shift');
  check('Shift ticks from the last one on', (await ticks()) === '11');
  await page.click(`[data-tab="${E[0]}"]`); await page.click(`[data-tab="${E[1]}"]`); await page.click(`[data-tab="${E[0]}"]`);
  await page.click(`[data-tab="${E[1]}"]`); await idle();
  check('ticking more counts only what isn’t saved', (await cost('bring')) === 1 && (await cost('again')) === 2, `${await text('bring')} / ${await text('again')}`);
  for (const value of ['dark', 'light']) { await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value }]); await wait(300); await shot(`tabs-${value}`); }
  await press('bring'); await idle(); await up(page);
  check('and that’s what’s sent', sent.length === 4 && sent[3].path.includes(E[1]));
  check('each opens under its tab’s name, whole', (await state(page)).tabs.filter((t) => t === 'Disc v1.2' || t === 'Response plate').length === 2, (await state(page)).tabs.join());

  // What didn't come over stays marked in the document: in its place in the list, above it and on the tab.
  const marks = () => page.evaluate(() => { const t = (e) => e.textContent.trim().replace(/\s+/g, ' '); return { line: [...document.querySelectorAll('[data-testid=fault-line]')].map(t), rows: [...document.querySelectorAll('[data-testid=fault-row]')].map((e) => `${t(e)}: ${e.dataset.tip}`), list: [...document.querySelectorAll('[data-testid=history] :is(.feature-row, .fault-row)')].map(t), tabs: [...document.querySelectorAll('.tabbar .tab')].filter((e) => e.querySelector('[data-testid=tab-fault]')).map(t) }; });
  const toTab = (name) => page.evaluate((n) => { const s = window.schmishape.tabs; return s.activateTab(s.tabs().find((t) => t.name === n).id); }, name);
  await page.evaluate(() => document.querySelector('[aria-label="Close Import from Onshape"]')?.click());
  await toTab('Response plate'); await up(page); await wait(600);
  let gone = await marks();
  check('a feature that’s missing has its place in the list, with why', gone.line.join() === '1 feature didn’t come over' && gone.rows.join() === 'Spring: Was left out: helix features aren’t carried over yet.' && gone.list.slice(-3).join() === 'Round,Spring,Disc' && gone.tabs.join() === 'Response plate', JSON.stringify(gone));
  for (const value of ['dark', 'light']) { await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value }]); await wait(300); await shot(`marked-${value}`); }
  await toTab('Disc v1.2'); await up(page); await wait(800);
  gone = await marks();
  check('and its tab says so while another is open', !gone.line.length && gone.tabs.join() === 'Response plate', JSON.stringify(gone));
  await toTab('Response plate'); await up(page); await wait(400);
  await page.click('[data-testid=fault-row]', { button: 'right' });
  await page.waitForSelector('[data-testid=context-menu]');
  await page.evaluate(() => [...document.querySelectorAll('[data-testid=context-menu] button')].find((e) => /Take off the list/.test(e.textContent)).click());
  await wait(800);
  gone = await marks();
  check('until it’s taken off', !gone.line.length && !gone.rows.length && !gone.tabs.length, JSON.stringify(gone));
  await panel(); await idle();

  // Two windows, and one that's asked twice at once.
  const other = await another(a, () => pass());
  attend(other);
  const what = { kind: 'features', host: 'cad.onshape.com', did: D, wvm: 'v', wvmid: V, eid: E[0] };
  next = (r) => setTimeout(() => { next = null; r.writeHead(200); r.end(depth(5)); }, 700);
  const twice = await Promise.all([page, other].map((p) => p.evaluate((w) => window.schmishapeDesktop.onshape.get(w, 'fetch'), what)));
  check('two windows asking for the same share one call', sent.length === 5 && twice.every((r) => r.is?.text === depth(5)) && onDisk() === 5, `${sent.length} sent, ${onDisk()} counted`);
  check('and both know the count', (await other.evaluate(() => window.schmishapeDesktop.onshape.state())).is.today === 5);
  await fill('address', tab(E[0], 'v', V));
  check('a version is never fetched again', /never changes/.test(await text('tabs')) && (await page.$(sel('again'))) === null && (await cost('bring')) === 0, await text('tabs'));
  await closeIt(other);

  // The limit.
  await fill('limit', 'abc');
  check('a limit has to be a number', /whole number/.test(await text('wrong')) && (await page.$eval(sel('limit'), (e) => e.value)) === '50');
  await fill('limit', '6');
  await fill('address', tab('', 'w', 'c'.repeat(24)));
  await press('list'); await idle();
  check('the last call under the limit goes out', sent.length === 6 && (await today()) === 6);
  check('at the limit the buttons are off, and it says so', /limit is reached/.test(await text('full')) && (await off('relist')) === true, await text('full'));
  const refused = await page.evaluate((w) => window.schmishapeDesktop.onshape.get(w, 'again'), what);
  check('and nothing is sent whoever asks', /today’s limit of 6 calls, so nothing was sent/.test(refused.error) && sent.length === 6 && onDisk() === 6, refused.error);
  await fill('address', tab(E[0]));
  await press('bring'); await idle(); await up(page);
  check('what’s saved can still be imported', sent.length === 6 && /2 of 2 features/.test(await text('result')), await text('result'));

  // After a crash, which nothing can be saved in.
  const died = new Promise((r) => a.child.once('exit', r));
  a.child.kill('SIGKILL');
  await died;
  await begin();
  check('the count, the limit and the keys are there after a crash', (await today()) === 6 && (await page.$eval(sel('limit'), (e) => e.value)) === '6' && (await page.$(sel('keys'))) !== null);
  await fill('limit', '60');

  // What goes wrong is said in words, and is one call each.
  const status = (code, headers = {}) => (r) => { r.writeHead(code, headers); r.end('{"message": "RAW TEXT", "moreInfoUrl": ""}'); };
  let elsewhere = 0;
  const foreign = createSite((q, r) => { elsewhere++; r.end(); });
  await new Promise((r) => foreign.listen(0, '127.0.0.1', r));
  const wrongs = [
    ['the wrong kind of tab', status(400), /may not be a Part Studio/], ['wrong keys', status(401), /doesn’t accept the keys/], ['the year used up', status(402), /year’s calls are used up/],
    ['no right to it', status(403), /aren’t allowed to read/], ['gone', status(404), /can’t find that/], ['too often', status(429, { 'retry-after': '450' }), /pause.*8 minutes/], ['a fault there', status(503), /fault of its own/],
    ['a redirect to another host', status(307, { location: `http://127.0.0.1:${foreign.address().port}/x` }), /another address, 127\.0\.0\.1.*doesn’t follow/], ['a redirect to the same one', status(307, { location: '/api/v9/other' }), /doesn’t follow/],
    ['too large', (r) => { r.writeHead(200, { 'content-length': String(3e8) }); r.write('['); }, /too large/], ['no JSON', (r) => { r.writeHead(200); r.end('<html>'); }, /understands/],
    ['cut off', (r) => { r.writeHead(200, { 'content-length': '999' }); r.write('['); setTimeout(() => r.destroy(), 50); }, /broke off/], ['no answer', () => {}, /too long/], ['hung up', (r) => r.destroy(), /broke off/],
  ];
  await fill('address', tab(E[0], 'w', 'e'.repeat(24)));
  for (const [name, answer, says] of wrongs) {
    const n = sent.length, c = onDisk();
    next = answer;
    await press('bring'); await idle(); await wait(300);
    const t = await text('wrong');
    check(`${name}: in words, and tried once`, says.test(t) && !/RAW|ECONN|Error|undefined|\d{3}\b/.test(t.replace(/127\.0\.0\.1:\d+/, '')) && sent.length === n + 1 && onDisk() === c + 1, `${t} ${sent.length - n} sent`);
  }
  check('the other host was never asked, with keys or without', elsewhere === 0);
  check('and no fault was saved as an answer', (await cost('bring')) === 1);
  // One of several fails: the rest isn't tried.
  next = null;
  await press('list'); await idle();
  await page.click(`[data-tab="${E[1]}"]`); await idle();
  next = status(403);
  const n = sent.length;
  check('two would be two calls', (await cost('bring')) === 2, await text('bring'));
  await press('bring'); await idle();
  check('after one that failed the others aren’t asked for', sent.length === n + 1 && /^Disc v1\.2: The keys/.test(await text('wrong')), await text('wrong'));
  next = null;

  // A whole document: what's saved is known, and only the rest is asked for.
  await fill('limit', '500');
  await fill('address', `https://cad.onshape.com/documents/${P}/w/${W}`);
  await press('list'); await idle();
  const inside = (x) => page.$eval(sel('project'), (e, q) => e.querySelector(q)?.textContent ?? '', x);
  check('a whole document says what it takes', (await cost('fetch')) === 6 && /2 Part Studios2 calls/.test(await text('project')) && /Folders of the tabs1 call/.test(await text('project')) && /1 Variable Studio1 call/.test(await text('project')), await text('project'));
  check('and what has nothing to fetch, by name', /Motor\.step/.test(await text('project')) && /drawing.*Sheet/.test(await text('project')) && /materials follow/.test(await text('project')) && /Odd one/.test(await text('project')));
  await page.click(`[data-tab="${T[0]}"]`); await idle();
  check('one by itself takes the Variable Studio along, as its sizes may be from there', (await cost('bring')) === 2, await text('bring'));
  await press('bring'); await idle(); await up(page);
  check('a Part Studio that was fetched by itself isn’t asked for again', (await cost('fetch')) === 4 && /1 saved, 1 call/.test(await inside('[data-sort=studios]')), await inside('[data-sort=studios]'));
  for (const value of ['dark', 'light']) { await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value }]); await wait(300); await shot(`project-${value}`); }
  const from = sent.length, asked = () => sent.slice(from).map((s) => s.path.replace(/.*\/api\/v\d+\//, '').replace(/d\/f+\/w\/a+/, '').replace(/[0-9a-f]{24}/, (e) => T.indexOf(e)));
  next = (r) => { next = status(503); r.writeHead(200); r.end(JSON.stringify(all0[T[3]].assembly)); };
  await press('fetch'); await idle();
  check('after a refusal no more is asked for, and what came is kept', sent.length === from + 2 && (await cost('fetch')) === 3 && /^Machine: .*fault of its own.*1 of 4 were fetched/.test(await text('wrong')), `${await text('wrong')} / ${await text('fetch')}`);
  next = null;
  await fill('limit', String((await today()) + 2));
  check('with less left for today it offers what fits', (await cost('fetch')) === 2 && /first 2 of 3/.test(await text('fetch')), await text('fetch'));
  await press('fetch'); await idle();
  check('and fetches just that', sent.length === from + 4 && (await off('fetch')) === true, await text('fetch'));
  await fill('limit', '500');
  await press('fetch'); await idle();
  check('and goes on later from there', sent.length === from + 5 && /saved on this computer/.test(await text('whole')), asked().join());
  check('each one asked for by its own address, the refused one last', asked().join() === 'assemblies//e/3,assemblies//e/4,partstudios//e/1/features,documents//contents,assemblies//e/4', asked().join());
  check('fetching all of it again says what that takes', (await cost('fetch-again')) === 6);
  check('a point in the history has no variables to ask for', /point in the history/.test((await page.evaluate((w) => window.schmishapeDesktop.onshape.get(w, 'fetch'), { kind: 'variables', host: 'cad.onshape.com', did: P, wvm: 'm', wvmid: W, eid: T[2] })).error) && sent.length === from + 5);

  // The finished shapes: only when they're ticked, and as they were when the features were fetched.
  const was = sent.length;
  await page.$eval(`${sel('shapes')} summary`, (e) => e.click());
  await page.waitForSelector(`[data-shape="${T[1]}"]`);
  check('finished shapes are only fetched if they’re ticked', (await off('fetch-shapes')) === true && sent.length === was, await text('fetch-shapes'));
  await page.click(`[data-shape="${T[1]}"]`);
  check('and say what it takes', (await cost('fetch-shapes')) === 1, await text('fetch-shapes'));
  await shot('shapes');
  await press('fetch-shapes'); await idle();
  check('they’re asked for as it was when the features were fetched', sent.length === was + 1 && sent.at(-1).path.endsWith(`/partstudios/d/${P}/m/${'b'.repeat(24)}/e/${T[1]}/bodydetails`), sent.at(-1).path);
  await page.waitForFunction((x) => document.querySelector(x)?.disabled, {}, `[data-shape="${T[1]}"]`);
  check('and never twice', (await off('fetch-shapes')) === true && (await page.$eval(`[data-shape="${T[1]}"]`, (e) => e.checked)));
  check('nor as it is now', /as they were/.test((await page.evaluate((w) => window.schmishapeDesktop.onshape.get(w, 'fetch'), { kind: 'shapes', host: 'cad.onshape.com', did: P, wvm: 'w', wvmid: W, eid: T[1] })).error) && sent.length === was + 1);

  // Putting it together from what's saved.
  const jobIs = (p, ...states) => p.waitForFunction((l) => l.includes(document.querySelector('[data-testid=onshape-job]')?.dataset.state ?? 'none'), { timeout: 60000 }, states);
  const nowIn = (p) => p.evaluate(() => { const s = window.schmishape; return { at: s.tabs.activeTabId(), tabs: s.tabs.tabs().length, shared: s.variables.shared().length, panel: !!document.querySelector('[data-testid=onshape-panel]') }; });
  const whole = async (p, during) => {
    const before = await nowIn(p);
    await p.$eval(sel('import-all'), (e) => e.click());
    await jobIs(p, 'running');
    if (during) await during();
    const meanwhile = await nowIn(p);
    if ((await p.$(sel('job'))) && (await p.$eval(sel('job'), (e) => e.dataset.state)) === 'running') check('nothing of it is in the document before all of it is', meanwhile.tabs === before.tabs && !meanwhile.panel, JSON.stringify([before, meanwhile]));
    await jobIs(p, 'done', 'failed');
    const after = await nowIn(p);
    check('it’s in, and the tab on show is the one that was', after.at === before.at && after.tabs > before.tabs - 1 && !after.panel && /2 Part Studios with \d+ of \d+ features, 2 assemblies with/.test(await p.$eval(sel('job-says'), (e) => e.textContent)), JSON.stringify([before, after, await p.$eval(sel('job-says'), (e) => e.textContent)]));
    if (p === page) await shot('job-done');
    await p.$eval(sel('job-open'), (e) => e.click());
    await wait(1500);
    await p.click('[data-testid=file-menu]'); await p.waitForSelector('.app-menu [data-command="import.onshape"]'); await p.$eval('.app-menu [data-command="import.onshape"]', (e) => e.click());
    await p.waitForFunction(() => document.querySelectorAll('[data-testid=onshape-result]').length > 4);
    await wait(1500);
    return p.evaluate(() => {
      const s = window.schmishape, a = s.assembly.asm(), tabs = s.tabs.tabs(), t = (id) => tabs.find((x) => x.id === id);
      return {
        tabs: tabs.map((x) => `${x.parent ? `${t(x.parent).name}/` : ''}${x.name}`), open: s.tabs.activeTab().name, kind: s.tabs.activeTab().kind,
        at: Object.fromEntries(a.instances.map((i) => [i.id.includes('/') ? `${s.assembly.instanceName(i).split(':')[0]} ${t(i.tab).name}` : `${i.number} ${t(i.tab).name}`, [...i.pose.p, ...i.pose.q]])), fixed: a.instances.filter((i) => i.fixed).map((i) => i.id.includes('/')), names: a.instances.map((i) => s.assembly.instanceName(i)), bodies: a.instances.filter((i) => t(i.tab).name === 'Base').map((i) => i.body),
        mates: a.mates.map((m) => ({ name: m.name, type: m.type, limits: m.limits, suppressed: m.suppressed, offset: m.offset })), groups: (a.groups ?? []).map((g) => [g.name, Object.keys(g.poses).length]), relations: a.relations ?? [], locked: (a.subs ?? []).map((x) => x.locked), failures: [...s.assembly.mateFailures()],
        shared: s.variables.shared().map((v) => [v.name, v.value, v.now]), said: [...document.querySelectorAll('[data-testid=onshape-result]')].map((e) => e.textContent),
      };
    });
  };
  const n0 = sent.length;
  // Stopped midway: as if it had never been.
  const was0 = await nowIn(page);
  await page.$eval(sel('import-all'), (e) => e.click());
  await jobIs(page, 'running');
  await page.$eval(sel('job-stop'), (e) => e.click());
  await jobIs(page, 'none');
  await wait(500);
  const is0 = await nowIn(page);
  check('one that’s stopped leaves nothing behind', is0.tabs === was0.tabs && is0.at === was0.at && is0.shared === was0.shared, JSON.stringify([was0, is0]));
  await idle();
  await page.evaluate(() => { window.schmishape.steps.stepSettings.least = 0; });
  let got = await whole(page, () => shot('job'));
  // What it takes to open them quickly is made in the background once they're in.
  await page.waitForFunction(() => !window.schmishape.readying(), { timeout: 60000 });
  const made0 = await page.evaluate(async () => {
    const open = (n) => new Promise((r, no) => { const q = indexedDB.open(n); q.onsuccess = () => r(q.result); q.onerror = no; });
    const all = async (n, s, how) => { const d = await open(n), x = await new Promise((r) => { const q = d.transaction(s).objectStore(s)[how](); q.onsuccess = () => r(q.result); }); d.close(); return x; };
    return { shapes: (await all('schmishape-parts', 'about', 'getAllKeys')).filter((k) => k.includes('shape:')).length, steps: (await all('schmishape-steps', 'lists', 'getAll')).filter((l) => l.keys.length).length, pictures: (await all('schmishape-pictures', 'about', 'getAllKeys')).length };
  });
  check('each has its shape, its steps and its picture kept, before any of them was opened', made0.shapes >= 2 && made0.steps >= 2 && made0.pictures >= 4, JSON.stringify(made0));
  // The areas of its sketches are found again too: a tab with many of them asked the kernel for each as it opened.
  const quick = await page.evaluate(async () => {
    const s = window.schmishape, P = Object.getPrototypeOf(s.engine), send = P.send, asked = [], from = s.tabs.activeTab().id, out = [];
    P.send = function (op, x, ...r) { if (op === 'call' && /^sketch_/.test(JSON.parse(x.message).name)) asked.push(JSON.parse(x.message).name); return send.call(this, op, x, ...r); };
    try {
      for (const t of s.tabs.tabs().filter((t) => t.kind === 'part-studio' && /"constrained_sketch"/.test(s.tabs.tabDocumentText(t.id) ?? '')).slice(-2)) {
        asked.length = 0;
        await s.tabs.activateTab(t.id);
        out.push([t.name, asked.length, s.doc.features.filter((f) => f.type === 'constrained_sketch').length, [...s.sketchRegions().values()].flat().length]);
      }
    } finally { P.send = send; await s.tabs.activateTab(from); }
    return out;
  });
  check('opening one doesn’t work its sketches’ areas out again', quick.length > 0 && quick.every(([, asked, sketches, areas]) => !asked && sketches && areas), JSON.stringify(quick));
  const told = got.said.join('\n');
  if (process.env.SCHMISHAPE_TEST_SAY) console.log(JSON.stringify(got, null, 1));
  check('all of it is imported without a call', sent.length === n0 && (await cost('import-all')) === 0 && got.said.length === 5, `${sent.length - n0} sent, ${told}`);
  check('beside what’s there, in a folder, with Onshape’s own folders in it', ['From Onshape 2/Base', 'From Onshape 2/Moving', 'Moving/Arm', 'Moving/Joint', 'From Onshape 2/Machine', 'Base'].every((x) => got.tabs.includes(x)), got.tabs.join());
  check('and the assembly nothing else uses is opened', got.open === 'Machine' && got.kind === 'assembly', got.open);
  check('the variables are shared, as they’re written', JSON.stringify(got.shared) === JSON.stringify([['half', 1.5, 1.5], ['thick', 'half*2', 3]]) || (got.shared.length === 2 && got.shared.every(([n, , v]) => v === { half: 1.5, thick: 3 }[n])), JSON.stringify(got.shared));
  const q = (turn) => [0, 0, Math.sin((turn * Math.PI) / 360), Math.cos((turn * Math.PI) / 360)];
  const where = { 'Joint <2> Base': [0, 200, 0, ...q(0)], 'Joint <2> Arm': [0, 200, 5, ...q(30)], 'Joint <1> Base': [100, 0, 0, ...q(90)], 'Joint <1> Arm': [100, 0, 5, ...q(140)], '2 Base': [150, 0, 0, ...q(0)], '3 Base': [200, 0, 0, ...q(0)], '3 Arm': [0, 50, 0, ...q(0)], '4 Arm': [0, 50, 14, Math.cos(Math.PI / 18), Math.sin(Math.PI / 18), 0, 0] };
  const off0 = Object.entries(where).filter(([k, v]) => { const g = got.at[k]; if (!g) return true; const sign = Math.sign(v.slice(3).reduce((n, x, i) => n + x * g[3 + i], 0)); return v.some((x, i) => Math.abs(x - g[i] * (i > 2 ? sign : 1)) > 1e-4); }).map(([k]) => `${k} ${got.at[k]}`);
  check('every part is where Onshape has it, in the subassembly too', !off0.length && Object.keys(got.at).length === 9, off0.join(' | '));
  check('two parts of one Part Studio are told apart by where their mates are, and one that can’t be isn’t placed', got.names.includes('Peg <1>') && new Set(got.bodies).size === 2 && /Ghost <1>: wasn’t placed, as it isn’t built in Base yet/.test(told) && /Plate, Peg: were only told/.test(told) && !/Lever: was only/.test(told), told);
  check('with its name', got.names.filter((x) => /Plate/.test(x)).length === 4 && got.names.filter((x) => /Lever/.test(x)).length === 4, got.names.join());
  const m = (x) => got.mates.find((y) => y.name.endsWith(x)), span = (r) => r && r[1] - r[0];
  check('the mates hold, and none had to be suppressed', got.mates.length === 4 && !got.failures.length && got.mates.every((x) => x.suppressed === /<2>/.test(x.name)), JSON.stringify([got.mates, got.failures]));
  check('with their limits, counted from where the mate here is', m('Hinge')?.limits?.turn.map(Math.round).join() === '-65,70' && near(span(m('Hinge')?.limits?.turn), 135) && near(span(m('Slide and turn')?.limits?.travel), 50) && !m('Slide and turn').limits.turn, JSON.stringify(got.mates.map((x) => x.limits)));
  check('fixed, patterned and coupled ones came over', got.fixed.filter((inner) => !inner).length === 1 && got.groups.some(([n, k]) => n === 'Row' && k === 2) && got.relations.length === 1 && got.relations[0].ratio === 2, JSON.stringify([got.fixed, got.groups, got.relations]));
  check('a group of one subassembly makes it one piece', got.locked.join() === 'false,true', got.locked.join());
  check('what couldn’t is named', /Motor <1>: is a part of another document/.test(told) && /Spare <1>: is suppressed/.test(told) && /M3 screw <1>: is standard content/.test(told) && /Motor mount: was left out/.test(told) && /tab that was deleted/.test(told), told);
  for (const value of ['dark', 'light']) { await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value }]); await wait(300); await shot(`whole-${value}`); }

  // What didn't come over stays marked in the assembly too.
  await page.evaluate(() => document.querySelector('[aria-label="Close Import from Onshape"]')?.click());
  await wait(800);
  let red = await marks();
  check('an assembly says which parts and mates are missing', red.line.join() === '3 parts didn’t come over,1 mate didn’t come over' && red.rows.some((x) => /^Motor <1>: Is a part of another document/.test(x)) && red.rows.some((x) => /^Motor mount: Was left out/.test(x)) && !red.rows.some((x) => /^Spare/.test(x)) && red.tabs.includes('Machine'), JSON.stringify(red));
  for (const value of ['dark', 'light']) { await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value }]); await wait(300); await shot(`marked-assembly-${value}`); }
  await panel(); await idle();

  // One that takes its sizes from a Variable Studio, by itself: they come along, and so does its folder.
  const single = await another(a, () => pass());
  attend(single);
  await single.click('[data-testid=file-menu]'); await single.$eval('.app-menu [data-command="import.onshape"]', (e) => e.click()); await single.waitForSelector(sel('address'));
  await single.$eval(sel('address'), (e, v) => { e.value = v; e.dispatchEvent(new InputEvent('input', { bubbles: true })); }, `https://cad.onshape.com/documents/${P}/w/${W}`);
  await single.waitForSelector(`[data-tab="${T[1]}"]`);
  await single.evaluate((t) => { for (const e of document.querySelectorAll('.onshape-tabs [data-tab]')) if (e.checked !== (e.dataset.tab === t)) e.click(); }, T[1]);
  await wait(600);
  await single.$eval(sel('bring'), (e) => e.click());
  await jobIs(single, 'done', 'failed');
  const lone = await single.evaluate(() => { const s = window.schmishape, l = s.tabs.tabs(), t = l.find((x) => x.name === 'Arm'); return { says: document.querySelector('[data-testid=onshape-job-says]')?.textContent, folder: l.find((x) => x.id === t?.parent)?.name, shared: s.variables.shared().map((v) => v.name).sort().join(), features: t && JSON.parse(s.tabs.tabDocumentText(t.id)).features.length }; });
  check('a single Part Studio has the document’s variables and its folder', /1 Part Studio with 2 of 2 features/.test(lone.says) && lone.folder === 'Moving' && lone.shared === 'half,thick' && lone.features === 2 && sent.length === n0, JSON.stringify(lone));
  await closeIt(single);

  // In a document with nothing in it there's no folder, and the empty tabs go.
  const fresh = await another(a, () => pass());
  attend(fresh);
  await fresh.click('[data-testid=file-menu]'); await fresh.$eval('.app-menu [data-command="import.onshape"]', (e) => e.click()); await fresh.waitForSelector(sel('address'));
  await fresh.$eval(sel('address'), (e, v) => { e.value = v; e.dispatchEvent(new InputEvent('input', { bubbles: true })); }, `https://cad.onshape.com/documents/${P}/w/${W}`);
  await fresh.waitForSelector(sel('import-all'));
  got = await whole(fresh);
  check('an empty document takes it as its own', got.tabs.join() === 'Base,Moving,Moving/Arm,Moving/Joint,Machine' && got.open === 'Machine' && sent.length === n0, got.tabs.join());
  got = await whole(fresh);
  check('and it can be done again', got.tabs.filter((x) => x.endsWith('/Machine') || x === 'Machine').length === 2 && got.shared.length === 2 && !got.failures.length, got.tabs.join());
  await closeIt(fresh);
  // Something made in the empty document while it's coming in is kept.
  const drawn = await another(a, () => pass());
  attend(drawn);
  await drawn.click('[data-testid=file-menu]'); await drawn.waitForSelector('.app-menu [data-command="import.onshape"]'); await drawn.$eval('.app-menu [data-command="import.onshape"]', (e) => e.click()); await drawn.waitForSelector(sel('address'));
  await drawn.$eval(sel('address'), (e, v) => { e.value = v; e.dispatchEvent(new InputEvent('input', { bubbles: true })); }, `https://cad.onshape.com/documents/${P}/w/${W}`);
  await drawn.waitForSelector(sel('import-all'));
  got = await whole(drawn, () => drawn.evaluate(() => window.schmishape.mutate('feature_add', { feature: { type: 'solid', shape: 'box', dx: 10, dy: 10, dz: 10, mode: 'new_body' }, name: 'Mine' })));
  const mine = await drawn.evaluate(() => { const s = window.schmishape.tabs, t = s.tabs().find((x) => x.name === 'Part Studio 1'); return t && s.tabDocumentText(t.id); });
  check('what’s made meanwhile stays, and the import goes beside it', /"Mine"/.test(mine ?? '') && got.tabs.includes('From Onshape/Machine') && got.open === 'Machine', `${got.tabs.join()} ${String(mine).slice(0, 80)}`);
  await closeIt(drawn);

  // The folders can be put otherwise before it's imported, with the mouse and with a new one.
  const sorted = await another(a, () => pass());
  attend(sorted);
  // As small as it is to start with, what's clicked can be scrolled under the panel's head.
  await sorted.setViewport({ width: 1280, height: 900 });
  await sorted.click('[data-testid=file-menu]'); await sorted.waitForSelector('.app-menu [data-command="import.onshape"]'); await sorted.$eval('.app-menu [data-command="import.onshape"]', (e) => e.click()); await sorted.waitForSelector(sel('address'));
  await sorted.$eval(sel('address'), (e, v) => { e.value = v; e.dispatchEvent(new InputEvent('input', { bubbles: true })); }, `https://cad.onshape.com/documents/${P}/w/${W}`);
  await sorted.waitForSelector(sel('import-all'));
  const tree = () => sorted.$$eval('.onshape-row', (l) => l.map((e) => `${'-'.repeat((parseFloat(e.style.paddingLeft) - 6) / 14)}${e.dataset.name}`).join());
  const rowAt = async (name) => { const e = await sorted.waitForSelector(`.onshape-row[data-name="${name}"]`); await e.evaluate((x) => x.scrollIntoView({ block: 'center' })); await wait(100); const b = await e.boundingBox(); return [b.x + 70, b.y + b.height / 2]; };
  const name = async (text) => { await sorted.waitForSelector('.onshape-row input'); await wait(100); await sorted.keyboard.type(text); await sorted.keyboard.press('Enter'); await wait(200); };
  await sorted.waitForFunction(() => document.querySelectorAll('.onshape-row').length === 5);
  check('the tree starts out with Onshape’s own folders', (await tree()) === 'Moving,-Arm,-Joint,Base,Machine', await tree());
  await sorted.mouse.click(...(await rowAt('Base')));
  await sorted.keyboard.down('Shift'); await sorted.mouse.click(...(await rowAt('Machine'))); await sorted.keyboard.up('Shift');
  await sorted.click(sel('folder-new'));
  await name('Rack');
  check('a new folder takes what’s selected, and its name can be typed right away', (await tree()) === 'Moving,-Arm,-Joint,Rack,-Base,-Machine', await tree());
  await sorted.mouse.move(...(await rowAt('Arm'))); await sorted.mouse.down();
  const [tx, ty] = await rowAt('Rack'); await sorted.mouse.move(tx, ty - 8, { steps: 4 }); await sorted.mouse.move(tx, ty, { steps: 3 });
  const lit = await sorted.$$eval('.onshape-row.into', (l) => l.map((e) => e.dataset.name).join());
  if (process.env.SCHMISHAPE_TEST_SHOTS) await sorted.screenshot({ path: join(process.env.SCHMISHAPE_TEST_SHOTS, 'onshape-folders-drag.png') });
  await sorted.mouse.up(); await wait(200);
  check('a tab is dragged into another folder, which lights up with what’s in it', lit === 'Rack,Base,Machine' && (await tree()) === 'Moving,-Joint,Rack,-Base,-Arm,-Machine', `${lit} ${await tree()}`);
  // Both at once: scrolling to the second would put it where the first was, and then nothing has moved.
  const [mx, my] = await rowAt('Moving'), [rx, ry] = await sorted.$eval('.onshape-row[data-name="Rack"]', (e) => { const b = e.getBoundingClientRect(); return [b.x + 70, b.y + b.height / 2]; });
  await sorted.mouse.move(mx, my); await sorted.mouse.down(); await sorted.mouse.move(rx, ry, { steps: 6 }); await sorted.mouse.up(); await wait(200);
  check('and so is a folder with all that’s in it', (await tree()) === 'Rack,-Moving,--Joint,-Base,-Arm,-Machine', await tree());
  await sorted.mouse.click(...(await rowAt('Moving'))); await sorted.keyboard.press('F2'); await name('Joints');
  await sorted.mouse.click(...(await rowAt('Base')), { button: 'right' }); await wait(200);
  const offers = await sorted.$$eval('[role=menuitem]', (l) => l.map((e) => e.textContent.trim()));
  await sorted.$$eval('[role=menuitem]', (l) => l.find((e) => /Move to Rack \/ Joints/.test(e.textContent))?.click()); await wait(200);
  check('it’s renamed with F2, and the menu moves things too', (await tree()) === 'Rack,-Joints,--Base,--Joint,-Arm,-Machine', `${await tree()} | ${offers.join(', ')}`);
  for (const value of ['dark', 'light']) { await sorted.emulateMediaFeatures([{ name: 'prefers-color-scheme', value }]); await wait(300); if (process.env.SCHMISHAPE_TEST_SHOTS) await sorted.screenshot({ path: join(process.env.SCHMISHAPE_TEST_SHOTS, `onshape-folders-${value}.png`) }); }
  got = await whole(sorted);
  check('and it’s imported into just those folders', got.tabs.join() === 'Rack,Joints,Joints/Base'.replace('Joints,', 'Rack/Joints,') + ',Rack/Arm,Joints/Joint,Rack/Machine' && sent.length === n0, got.tabs.join());
  await sorted.$eval(sel('folders-reset'), (e) => e.click()); await wait(300);
  check('and it can be as in Onshape again', (await tree()) === 'Moving,-Arm,-Joint,Base,Machine' && !(await sorted.$(sel('folders-reset'))), await tree());
  await closeIt(sorted);

  // Without the network and without keys.
  await press('forget'); await idle();
  check('forgetting the keys removes them', !existsSync(join(profile, 'onshape/keys')) && (await page.$(sel('keys-form'))) !== null);
  await a.stop();
  site.closeAllConnections(); foreign.closeAllConnections();
  await Promise.all([new Promise((r) => site.close(r)), new Promise((r) => foreign.close(r))]);
  await begin();
  const tabs0 = (await state(page)).tabs.length;
  await fill('address', tab(E[0]));
  await page.click(`[data-tab="${E[1]}"]`); await idle();
  check('offline and without keys it’s all still there', (await cost('bring')) === 0 && (await off('bring')) === false, await text('bring'));
  await press('bring'); await idle(); await up(page);
  check('and opens', (await state(page)).tabs.length === tabs0 + 2 && (await page.$$(sel('result'))).length === 2, (await state(page)).tabs.join());
  await enter();
  await press('again'); await idle();
  check('a call without a network is said so', /can’t be reached/.test(await text('wrong')), await text('wrong'));
  const answers = all(join(profile, 'onshape/answers'));
  check('the saved answers say what and when', answers.filter((f) => f.endsWith('.about.json')).every((f) => { const x = JSON.parse(readFileSync(f, 'utf8')); return x.when > 1.7e12 && /^https:\/\/cad\.onshape\.com\/api\//.test(x.from) && ['tabs', 'features', 'shapes', 'variables', 'assembly', 'folders'].includes(x.what); }) && answers.length >= 8, `${answers.length} files`);
  await wait(2500);
  found = await leaked();
  check('the secret is still nowhere', !found.length, found.join());
  check('and that would find it', (() => { const f = join(profile, 'here'); writeFileSync(f, `x${SECRET}x`); return all(profile).some((x) => x === f); })() && (await leaked()).length === 1);
  // A count that can't be read isn't none.
  writeFileSync(join(profile, 'onshape/calls.json'), '{');
  check('with the count damaged nothing is sent', /can’t be read, so nothing is sent/.test((await page.evaluate((w) => window.schmishapeDesktop.onshape.get(w, 'again'), what)).error));
  await a.stop();
  [flags[at], env.SCHMISHAPE_TEST_DOCUMENTS] = before;
  delete env.SCHMISHAPE_TEST_KEYRING;
}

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
  const part = join(dir, 'bracket é.cshape');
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
    await closeIt(first0);
    check('the first one closes, as it’s saved already', (await windows(a)).length === 1);
  }
  await box(a.page, 20);
  await keys(a.page, 's');
  check('Ctrl S saves into it', JSON.parse(readFileSync(part, 'utf8')).features.length === 2, (await state(a.page)).toasts.join());

  if (!packaged) {
    console.log('the whole document');
    const whole = env.SCHMISHAPE_TEST_SAVE;
    await a.page.evaluate(() => window.schmishape.saveWholeDocument(undefined, true));
    await wait(500);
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
    for (const f of ['top.sshape', 'grippers/old/nested.schmishape', '.hidden/hidden.schmishape', 'node_modules/package.schmishape', 'swapped.schmishape']) writeFileSync(join(library, f), file);
    writeFileSync(join(library, 'notes.txt'), 'x');
    writeFileSync(join(outside, 'secret.schmishape'), file);
    symlinkSync(outside, join(library, 'way-out'));
    symlinkSync(library, join(library, 'round'));
    symlinkSync(join(outside, 'secret.schmishape'), join(library, 'linked.schmishape'));
    const listing = () => a.page.evaluate(() => window.schmishapeDesktop.documents());
    const can = (what, id, more) => a.page.evaluate((w, i, m) => window.schmishapeDesktop[w](i, m).then(() => true, () => false), what, id, more);
    let found = await listing();
    const names = () => found.files.map((f) => f.name).sort().join();
    check('it has what was opened and saved with the app, and looks nowhere else unasked', names() === ['Untitled document.sshape', 'bracket é.cshape', 'other.schmishape', 'picked.sshape'].sort().join() && !found.folders.length, names());
    check('and knows which one is open', found.files.filter((f) => f.open).map((f) => f.name).join() === 'other.schmishape');
    await a.page.keyboard.down('Shift');
    await a.page.keyboard.press('D');
    await a.page.keyboard.up('Shift');
    await a.page.waitForSelector('[data-testid=documents-add]', { timeout: 10000 });
    await a.page.click('[data-testid=documents-add]');
    await a.page.waitForSelector('[data-document="nested.schmishape"]', { timeout: 10000 });
    found = await listing();
    check('a folder that’s added is looked through, but not hidden ones, packages or links', names() === ['Untitled document.sshape', 'bracket é.cshape', 'other.schmishape', 'picked.sshape', 'top.sshape', 'nested.schmishape', 'swapped.schmishape'].sort().join(), names());
    const idOf = (name) => found.files.find((f) => f.name === name).id;
    check('the page gets ids, not paths it could use', await can('read', idOf('top.sshape')) && !(await can('read', join(library, 'top.sshape'))) && !(await can('read', join(outside, 'secret.schmishape'))) && !(await can('read', join(library, 'notes.txt'))));
    check('one in the list can’t be written', !(await can('write', idOf('top.sshape'), 'x')) && readFileSync(join(library, 'top.sshape'), 'utf8') === file);
    rmSync(join(library, 'swapped.schmishape'));
    symlinkSync(join(outside, 'secret.schmishape'), join(library, 'swapped.schmishape'));
    check('nor read or opened once a link out of the folder is in its place', !(await can('read', idOf('swapped.schmishape'))) && !(await can('opened', idOf('swapped.schmishape'))) && !(await can('setDocument', idOf('swapped.schmishape'))));
    // Only cards in sight get theirs, and in a small window the last row isn't.
    const pictured = (all) => a.page.waitForFunction((all) => {
      const box = document.querySelector('[data-testid=documents-cards]').getBoundingClientRect();
      return [...document.querySelectorAll('.document')].filter((x) => all || (x.getBoundingClientRect().top < box.bottom - 2 && x.getBoundingClientRect().bottom > box.top + 2)).every((x) => x.querySelector('img, .document-why'));
    }, { timeout: 120000 }, all);
    await pictured(false);
    await a.page.$eval('[data-testid=documents-cards]', (e) => { e.scrollTop = e.scrollHeight; });
    await pictured(true);
    // Several are read at once, so its picture may have been made while it was still a file of the folder's own.
    const said = await a.page.$eval('[data-document="swapped.schmishape"]', (e) => (e.querySelector('img') ? 'pictured before' : e.querySelector('.document-why').textContent));
    check('which its card says, in words, unless it had its picture before', said === 'pictured before' || said === 'It can’t be read. That file isn’t in the list of documents any more.', said);
    check('they get their pictures here too', (await a.page.$$eval('.document', (e) => e.filter((x) => x.querySelector('img')).length)) >= 4);
    await a.page.click('[data-document="top.sshape"]');
    await a.page.waitForFunction(() => window.schmishape.documents.preview()?.shown, { timeout: 60000 });
    check('and one that’s chosen is previewed', true);
    if (process.env.SCHMISHAPE_TEST_SHOTS) await a.page.screenshot({ path: join(process.env.SCHMISHAPE_TEST_SHOTS, 'desktop.png') });
    await a.page.click('[data-testid=documents-show]');
    await wait(300);
    check('Show in folder shows it', existsSync(env.SCHMISHAPE_TEST_SHOWN) && readFileSync(env.SCHMISHAPE_TEST_SHOWN, 'utf8') === join(realpathSync(library), 'top.sshape'));
    const was = await state(a.page), old = a.page;
    a.page = await another(a, () => old.click('[data-testid=documents-open]'));
    check('opening one from the list takes a window of its own', (await state(a.page)).n === 2 && JSON.stringify((await state(old)).tabs) === JSON.stringify(was.tabs));
    await closeIt(old);
    check('and the one it was opened from, which is saved, closes', (await windows(a)).length === 1);
    writeFileSync(join(library, 'top.sshape'), '');
    await keys(a.page, 's', true);
    check('one that’s opened from it is saved into from then on', readFileSync(join(library, 'top.sshape'), 'utf8').length > 100, (await state(a.page)).toasts.join());
    await a.stop();
    a = await start();
    found = await listing();
    check('the folder is remembered after a restart', found.folders.length === 1 && found.files.some((f) => f.name === 'nested.schmishape') && found.files.find((f) => f.open)?.name === 'top.sshape', names());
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

/** The processes that came from one, by their number, with what each is. */
function family(from) {
  const all = new Map();
  for (const p of readdirSync('/proc').filter((n) => /^\d+$/.test(n))) {
    try {
      const [, name, rest] = /^\d+ \((.*)\) (.*)$/s.exec(readFileSync(`/proc/${p}/stat`, 'utf8'));
      all.set(Number(p), { name, state: rest.split(' ')[0], from: Number(rest.split(' ')[1]) });
    } catch { /* It ended meanwhile. */ }
  }
  const comes = (p) => p === from || (all.has(p) && comes(all.get(p).from));
  return [...all].filter(([p]) => p !== from && comes(p)).map(([p, x]) => ({ p, ...x }));
}
const kernelsOf = (a) => family(a.child.pid).filter((x) => x.name.startsWith('schmishape-kern') && x.state !== 'Z').map((x) => x.p);
const alive = (p) => { try { return !/^State:\s*Z/m.test(readFileSync(`/proc/${p}/status`, 'utf8')); } catch { return false; } };
const used = (p) => { try { const f = readFileSync(`/proc/${p}/stat`, 'utf8').replace(/^.*\) /s, '').split(' '); return (Number(f[11]) + Number(f[12])) / 100; } catch { return 0; } };

/** The native kernel: that it's what runs, that stops and crashes end only one, and that none is left over. */
async function theKernel() {
  const mine = [];
  const kernels = (a) => { const k = kernelsOf(a); for (const p of k) if (!mine.includes(p)) mine.push(p); return k; };
  const runs = (page) => page.evaluate(() => window.schmishape.engine.native);
  const settled = (page) => page.waitForFunction(() => !window.schmishape.busy() && !document.querySelector('.spinner'), { timeout: 900000 });
  const said = async (page) => { await keys(page, ','); const t = await page.$eval('[data-testid=setting-kernel]', (e) => e.textContent); if (process.env.SCHMISHAPE_TEST_SHOTS) await page.screenshot({ path: join(process.env.SCHMISHAPE_TEST_SHOTS, `settings-${t.length}.png`) }); await page.keyboard.press('Escape'); await wait(200); return t; };
  /** Starts something that takes a good while, and waits until the kernel is at it. */
  const long = async (a, page = a.page, n = 3000) => {
    const before = new Map(kernels(a).map((p) => [p, used(p)]));
    await page.evaluate((n) => {
      const holes = Array.from({ length: n }, (_, i) => ({ outer: { type: 'circle', cx: 10 + (i % 60) * 20, cy: 10 + Math.floor(i / 60) * 20, r: 4 } }));
      window.long = window.schmishape.engine.call('document_open', { text: JSON.stringify({ format: 'coreshape-document', version: 1, units: 'mm', next_id: 5, parameters: [], features: [
        { type: 'sketch', regions: [{ outer: { type: 'rect', w: 1200, h: 1000 } }] }, { type: 'extrude', sketch: 1, length: 10 }, { type: 'sketch', regions: holes }, { type: 'extrude', sketch: 3, length: 12, start: -1, mode: 'remove' },
      ].map((f, i) => ({ id: i + 1, name: `F${i + 1}`, ...f })) }) }).then(() => window.schmishape.engine.mesh(null)).then(() => 'done', (e) => e.message);
    }, n);
    let at;
    await until(() => (at = kernels(a).find((p) => used(p) - (before.get(p) ?? 0) > 0.3)));
    return at;
  };
  const back = async (page, volume) => { await settled(page); return until(async () => near((await state(page)).volume, volume), 60000); };

  console.log('the native kernel');
  rmSync(join(dir, 'profile'), { recursive: true, force: true });
  let a = await start();
  check('is what the app runs', await runs(a.page) && kernels(a).length >= 1, `${kernels(a).length} running`);
  check('which the settings say', (await said(a.page)) === 'Native kernel', await said(a.page));
  await box(a.page, 10);
  check('it builds', near((await state(a.page)).volume, 1000));
  check('it can’t be told which program to run', await a.page.evaluate(async () => {
    const port = await new Promise((done) => { const h = (e) => { if (e.data?.schmishapeKernel === '/bin/true') { removeEventListener('message', h); done(e.ports[0]); } }; addEventListener('message', h); window.schmishapeDesktop.kernel('/bin/true'); });
    const first = await new Promise((done) => { port.onmessage = (e) => done(e.data); port.postMessage({ build: 'another', path: '/bin/true', programs: ['/bin/true'] }); });
    return /another version/.test(first.unavailable ?? '');
  }));

  let at = await long(a);
  await a.page.evaluate(() => window.schmishape.stopEngine());
  check('a stop in the middle of a rebuild ends it at once', (await a.page.evaluate(() => window.long)) === 'Stopped' && await until(() => !alive(at), 5000));
  check('and the model is back, in a new one', await back(a.page, 1000) && await runs(a.page) && !kernels(a).includes(at));
  at = await long(a);
  process.kill(at, 'SIGABRT');
  check('one that crashes says so', /ended by itself \(SIGABRT\)/.test(await a.page.evaluate(() => window.long)), await a.page.evaluate(() => window.long));
  check('and the model is back', await back(a.page, 1000) && await runs(a.page));
  const [idle] = kernels(a);
  process.kill(idle, 'SIGKILL');
  check('one that ends with nothing to do is replaced too', await until(() => !alive(idle) && kernels(a).length > 0) && await back(a.page, 1000));
  await box(a.page, 12);
  check('and what’s done next works', near((await state(a.page)).volume, 1728) || near((await state(a.page)).volume, 2728), String((await state(a.page)).volume));
  const whole = (await state(a.page)).volume;
  const host = family(a.child.pid).find((x) => { try { return /node\.mojom\.NodeService/.test(readFileSync(`/proc/${x.p}/cmdline`, 'utf8')); } catch { return false; } });
  const had = kernels(a);
  process.kill(host.p, 'SIGKILL');
  check('when what runs them ends, they end, and new ones come', await until(() => had.every((p) => !alive(p))) && await until(() => kernels(a).length > 0) && await back(a.page, whole) && await runs(a.page));

  if (!packaged) {
    await keys(a.page, 's', true);
    const quietly = kernels(a);
    await a.page.keyboard.down('Shift'); await a.page.keyboard.press('D'); await a.page.keyboard.up('Shift');
    let more = 0;
    const drew = until(() => a.page.evaluate(() => { const all = [...document.querySelectorAll('.document')]; return all.length > 0 && all.every((x) => x.querySelector('img, .document-why')); }));
    let drawnAll = false;
    drew.then(() => { drawnAll = true; });
    while (!drawnAll) { more = Math.max(more, kernels(a).filter((p) => !quietly.includes(p)).length); await wait(20); }
    await a.page.keyboard.press('Escape');
    check('the list of documents draws its pictures with them, and they end after it', more > 0 && await until(() => kernels(a).every((p) => quietly.includes(p)), 60000), `${more} more meanwhile`);
  }

  console.log('its cores');
  /** The most threads any kernel had at once while it worked, but for the two that only listen. */
  const most = async (n) => {
    await keys(a.page, ',');
    await a.page.select('[data-testid=setting-cores]', n);
    await a.page.keyboard.press('Escape');
    // Another number of holes each time, or what's built already is taken again.
    const at = await long(a, a.page, 900 + 60 * Number(n));
    let seen = 0, on = true;
    const done = a.page.evaluate(() => window.long).finally(() => { on = false; });
    while (on) { try { seen = Math.max(seen, readdirSync(`/proc/${at}/task`).length - 2); } catch { /* It ended. */ } await wait(1); }
    await done;
    return seen;
  };
  const one = await most('1'), four = await most('4');
  check('are as many as the settings say', one === 1 && four > 1 && four <= 4, `${one} and ${four}`);
  await a.page.evaluate(() => localStorage.removeItem('schmishape.cores'));
  await a.page.evaluate(() => window.schmishape.stopEngine());
  await back(a.page, whole);
  await until(() => kernels(a).length > 0);

  console.log('windows');
  const first = kernels(a);
  if (!packaged) writeFileSync(env.SCHMISHAPE_TEST_ANSWER, 'Close without saving');
  const two = await another(a, () => pass());
  const second = kernels(a).filter((p) => !first.includes(p));
  await box(two, 7);
  check('each has kernels of its own', second.length > 0 && near((await state(two)).volume, 343) && near((await state(a.page)).volume, whole), `${first.length} and ${second.length}`);
  // The rest of what's kept between visits is tested in smoke-steps and smoke-answers. This is its way to the program and back.
  const answers = () => two.evaluate(async () => { const s = window.schmishape, { about } = await s.steps.listSteps(); return { native: s.engine.native, added: await s.engine.send('answers-added', {}, [], true), kept: about.filter((x) => x.key.startsWith('answers:')).map((x) => x.size) }; });
  await two.evaluate(async () => {
    const s = window.schmishape, last = () => s.doc.features.at(-1).id;
    Object.assign(s.steps.stepSettings, { least: 0, after: 100 });
    const wave = (plane) => ({ type: 'constrained_sketch', plane, sketch: { format: 'coreshape-sketch', version: 1, constraints: [], entities: [{ id: 1, type: 'line', start: [20, 0], end: [60, 0] }, { id: 2, type: 'line', start: [60, 0], end: [60, 25] }, { id: 3, type: 'spline', through: [[60, 25], [44, 29], [32, 21], [20, 25]] }, { id: 4, type: 'line', start: [20, 25], end: [20, 0] }] } });
    await s.mutate('feature_add', { name: 'Wave', feature: wave({ origin: [0, 0, 0] }) });
    await s.mutate('feature_add', { name: 'Block', feature: { type: 'extrude', sketch: last(), length: 40, mode: 'new_body' } });
    await s.mutate('feature_add', { name: 'Other wave', feature: wave({ origin: [0, 0, 0], z: [0, -1, 0], x: [1, 0, 0] }) });
    await s.mutate('feature_add', { name: 'Both', feature: { type: 'extrude', sketch: last(), length: 60, mode: 'remove', opposite: true } });
  });
  const stored = await until(async () => (await answers()).kept[0] > 0, 20000), before = await answers();
  await wait(500);
  await two.reload();
  await up(two);
  const after = await answers();
  check('where free-form surfaces meet is kept from this kernel, and handed to the next', stored && before.added > 0 && after.added === 0 && after.kept[0] === before.kept[0], JSON.stringify([before, after]));
  const during = await long(a, two);
  if (packaged) await two.close(); else await closeIt(two);
  check('closing one in the middle of something ends its own only', await until(() => !alive(during) && second.every((p) => !alive(p))) && first.every(alive));
  await a.page.reload();
  await up(a.page);
  check('loading the page again leaves none behind', await until(() => first.every((p) => !alive(p))) && near((await state(a.page)).volume, whole));
  at = await long(a);
  const all = kernels(a);
  a.child.kill('SIGKILL');
  check('when the app is killed they all end', await until(() => all.every((p) => !alive(p))), `${all.length}`);
  await a.browser.disconnect().catch(() => {});

  if (!packaged) {
    console.log('without a native kernel');
    const fake = (name, text) => { const p = join(dir, name); writeFileSync(p, text); chmodSync(p, 0o755); return p; };
    const hello = 'printf "\\001\\000\\000\\000\\000\\000\\000\\000\\005\\000\\000\\000\\000\\000\\000\\000other"';
    for (const [what, program, words] of [
      ['one that isn’t there', join(dir, 'nothing'), 'it isn’t in this package'],
      ['one that’s from another version', fake('other', `#!/bin/sh\n${hello}\nexec /bin/cat >/dev/null\n`), 'it’s from another version than the app'],
      ['one that doesn’t start', fake('broken', 'not a program'), 'it doesn’t start on this computer'],
      ['one that ends at once', fake('ends', '#!/bin/sh\nexit 1\n'), 'it doesn’t start on this computer'],
    ]) {
      env.SCHMISHAPE_KERNEL = program;
      a = await start();
      const had = (await state(a.page)).volume;
      await box(a.page, 9);
      const is = !(await runs(a.page)) && near((await state(a.page)).volume, had + 729), text = await said(a.page), n = (await state(a.page)).toasts.length;
      check(`with ${what} the model is built in WebAssembly, and the settings say why`, is && text.endsWith(words) && n === 0, text);
      await a.stop();
    }
    delete env.SCHMISHAPE_KERNEL;

    console.log('a document from one to the other');
    // Or others, as a list with colons between them. They're only copied.
    for (const file of (process.env.SCHMISHAPE_TEST_DOCUMENTS ?? join(root, 'examples/robot-arm.sshape')).split(':')) {
      const at = join(dir, `both-${basename(file)}`), saw = [];
      // Each from the file as it is, and then each from what the other saved.
      for (const [native, anew] of [[true, true], [false, true], [true, false], [false, false]]) {
        if (anew) writeFileSync(at, readFileSync(file));
        if (native) delete env.SCHMISHAPE_KERNEL; else env.SCHMISHAPE_KERNEL = '/nothing';
        a = await start(at);
        const p = (await windows(a)).at(-1);
        // It loads the page again to open it.
        const there = () => until(() => p.evaluate(() => window.schmishape?.tabs.tabs().length > 1).catch(() => false));
        // However long that takes on a busy PC: until the same page has been there for five seconds.
        for (let stays = false; !stays;) {
          await there();
          await p.evaluate(() => { window.__same = true; }).catch(() => {});
          await wait(5000);
          stays = await p.evaluate(() => !!window.__same).catch(() => false);
        }
        await there();
        for (const id of await p.evaluate(() => window.schmishape.tabs.tabs().filter((t) => t.kind).map((t) => t.id))) {
          await p.evaluate((id) => window.schmishape.tabs.activateTab(id), id);
          await settled(p);
          await wait(500);
          await p.waitForFunction(() => !window.schmishape.assembly.reading() && !window.schmishape.drawing.drawingBusy(), { timeout: 900000 });
          await wait(500);
          await settled(p);
        }
        saw.push({ native, was: await runs(p), changed: await p.evaluate(() => window.schmishape.unsaved()), entries: await p.evaluate(() => Object.fromEntries(Object.keys(localStorage).filter((k) => /^schmishape\.(document|assembly|drawing|variables)/.test(k)).map((k) => [k, localStorage.getItem(k)]))) });
        await keys(p, 's', true);
        await a.stop();
      }
      const differ = Object.keys(saw[0].entries).filter((k) => saw.some((x) => x.entries[k] !== saw[0].entries[k])), told = `${saw.map((x) => `${x.was ? 'native' : 'WebAssembly'}: ${x.changed ? 'changed' : 'not'}`).join(', ')}${differ.length ? `; texts that differ: ${differ}` : ', the same texts'}`;
      // One from an older version may get something added when it's first looked at, whichever kernel does it.
      check(`${basename(file)} comes to the same in both, every tab looked at`, saw.every((x, i) => x.was === !(i % 2)) && saw[0].changed === saw[1].changed, told);
      check('and what one saved isn’t counted as changed in the other', !saw[2].changed && !saw[3].changed);
      if (differ.length && process.env.SCHMISHAPE_TEST_SHOTS) writeFileSync(join(process.env.SCHMISHAPE_TEST_SHOTS, `${basename(file)}.json`), JSON.stringify(saw));
    }
    delete env.SCHMISHAPE_KERNEL;
  } else {
    console.log('updates');
    await new Promise((r) => spawn(process.execPath, [join(root, 'scripts/desktop-update.mjs')], { env, stdio: 'ignore' }).once('exit', r));
    const later = realpathSync(join(dir, 'data/schmishape/current')), program = join(later, 'kernel/schmishape-kernel');
    const from = (p) => { try { return realpathSync(`/proc/${p}/exe`); } catch { return ''; } };
    a = await start();
    check('the package’s own is used as long as it fits', await runs(a.page) && kernels(a).length > 0 && kernels(a).every((p) => !from(p).startsWith(join(dir, 'data'))));
    await a.stop();
    // As after a change of the kernel: the page and the program that came with it are of another build.
    const was = readFileSync(program), js = readdirSync(join(later, 'dist/assets')).map((f) => join(later, 'dist/assets', f)).filter((f) => f.endsWith('.js'));
    const old = spawnSync(program, ['--build'], { encoding: 'utf8' }).stdout.trim(), other = old.replace(/^./, (c) => (c === '0' ? '1' : '0'));
    for (const f of js) { const t = readFileSync(f, 'utf8'); if (t.includes(old)) writeFileSync(f, t.replaceAll(old, other)); }
    const changed = Buffer.from(was), spot = changed.indexOf(old);
    changed.write(other, spot);
    const put = (bytes, mode = 0o755) => { rmSync(program, { force: true }); writeFileSync(program, bytes); chmodSync(program, mode); };
    const made = join(later, 'build.json'), told = JSON.parse(readFileSync(made, 'utf8'));
    put(changed);
    a = await start();
    check('one that’s not as the update left it isn’t', !(await runs(a.page)) && (await said(a.page)).endsWith('it’s from another version than the app'));
    await a.stop();
    writeFileSync(made, JSON.stringify({ ...told, kernel: createHash('sha256').update(changed).digest('hex') }));
    a = await start();
    check('the update’s is when the kernel has changed', await runs(a.page) && kernels(a).every((p) => from(p) === program));
    await a.stop();
    put(changed, 0o775);
    a = await start();
    check('but not if others could write it', !(await runs(a.page)));
    await a.stop();
  }
  check('nothing is left running', await until(() => mine.every((p) => !alive(p)), 20000), `${mine.length} were started`);
}

/** A change made while the one before it is still built: the native kernel breaks that off, and what comes out is as if it hadn't. */
async function breakingOff(inDialog) {
  console.log('changed again before it’s built');
  rmSync(join(dir, 'profile'), { recursive: true, force: true });
  const a = await start(), page = a.page;
  // On one core building takes longer than drawing does, so that there's something to break off.
  await page.evaluate(() => localStorage.setItem('schmishape.cores', '1'));
  await page.reload();
  await up(page);
  await page.evaluate(async (n) => {
    const s = window.schmishape;
    // Without a graphics card, drawing thousands of holes holds the page up for longer than building them takes.
    s.view.renderer.invalidate = () => {};
    const holes = Array.from({ length: n }, (_, i) => ({ outer: { type: 'circle', cx: 10 + (i % 60) * 20, cy: 10 + Math.floor(i / 60) * 20, r: 'r' } }));
    const text = JSON.stringify({ format: 'coreshape-document', version: 1, units: 'mm', next_id: 6, parameters: [{ name: 'r', value: 4 }, { name: 'top', value: 3 }], features: [
      { type: 'sketch', regions: [{ outer: { type: 'rect', w: 1200, h: 1000 } }] }, { type: 'extrude', sketch: 1, length: 10 }, { type: 'sketch', regions: holes }, { type: 'extrude', sketch: 3, length: 12, start: -1, mode: 'remove' },
      { type: 'solid', shape: 'box', dx: 5, dy: 5, dz: 'top', at: { origin: [-50, 0, 0] }, mode: 'new_body' },
    ].map((f, i) => ({ id: i + 1, name: `F${i + 1}`, ...f })) });
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const w = window.t = {
      wait,
      quiet: async () => { for (let calm = 0; calm < 4; calm = s.busy() ? 0 : calm + 1) await wait(50); },
      /** Until the kernel is at the holes. */
      at: async (id = 4) => { for (const t = Date.now(); s.work()?.feature !== id;) { if (Date.now() - t > 15000) throw new Error(`the kernel never came to ${id}: ${JSON.stringify([s.work(), s.busy(), s.dialogError(), s.doc.features.find((f) => f.id === id), { ...s.dialogValues }]).slice(0, 700)}`); await wait(5); } },
      set: (values) => { const t = performance.now(); return s.variables.setParameters(values).then((r) => ({ broken: !!r?.broken, ms: performance.now() - t }), (e) => ({ error: e.message })); },
      now: () => { const m = s.mesh(), h = (x) => { let n = 7; for (const b of new Uint8Array(x.buffer, x.byteOffset, x.byteLength)) n = (Math.imul(n, 31) + b) | 0; return n; };
        return JSON.stringify({ mesh: [m.positions, m.indices, m.faceIds].map(h), parts: m.parts.map((p) => p.name), steps: s.doc.steps.map((x) => [x.id, x.state === 'failed', x.error ?? null]), values: s.doc.parameters.map((p) => p.value), features: s.doc.features.map((f) => f.id) }); },
      text: () => JSON.stringify(JSON.parse(s.documentText())),
    };
    await s.mutate('document_open', { text });
    // What it built for a value before would be taken again, and there'd be nothing to break off.
    await s.engine.send('earlier-limit', { feature: 0 }, [], true);
    await w.quiet();
  }, inDialog ? 1700 : 1300);
  const run = (fn, ...given) => page.evaluate(fn, ...given);
  /** What of the model isn't as it was. */
  const unlike = (is, was) => { if (is === was) return ''; const [x, y] = [is, was].map((v) => JSON.parse(v)); return Object.keys(y).filter((k) => JSON.stringify(x[k]) !== JSON.stringify(y[k])).map((k) => `${k}: ${JSON.stringify(x[k]).slice(0, 220)} for ${JSON.stringify(y[k]).slice(0, 220)}`).join('; '); };

  // As it comes out when each change is waited for, to hold the rest against.
  const waited = await run(async () => {
    const out = {};
    for (const r of [5, 5.5, 6]) { const x = await t.set({ r }); await t.quiet(); out[r] = { ms: x.ms, now: t.now(), text: t.text() }; }
    return out;
  });
  check('one change on its own isn’t broken off', !!waited[5].now && waited[5].now !== waited[6].now, `${Math.round(waited[5].ms)} ms`);

  if (!inDialog) {
    const twice = await run(async () => {
      const first = t.set({ r: 5 }); await t.at(); const from = performance.now(), second = t.set({ r: 5.5 });
      const x = await first, after = performance.now() - from, y = await second; await t.quiet();
      const now = t.now(), text = t.text();
      await window.schmishape.variables.undo(); await t.quiet(); const once = [t.now(), t.text()];
      await window.schmishape.variables.undo(); await t.quiet(); const back = [t.now(), t.text()];
      await window.schmishape.variables.redo(); await t.quiet(); const again = [t.now(), t.text()];
      return { x, y, after, now, text, once, back, again };
    });
    check('a second one breaks the first off at once', twice.x.broken && !twice.y.broken && twice.after < 500, `${Math.round(twice.after)} ms after it`);
    check('and it comes out as if both had been waited for', twice.now === waited[5.5].now && twice.text === waited[5.5].text);
    check('each is a step of its own to undo', twice.once[0] === waited[5].now && twice.once[1] === waited[5].text && twice.back[0] === waited[6].now && twice.back[1] === waited[6].text);
    check('and to redo', twice.again[0] === waited[5].now && twice.again[1] === waited[5].text);

    const many = await run(async () => {
      const all = []; for (const r of [4.1, 4.2, 4.3, 4.4]) { all.push(t.set({ r })); await t.wait(120); }
      all.push(t.set({ r: 6 })); const got = await Promise.all(all); await t.quiet();
      return { got: got.map((g) => g.broken), now: t.now() };
    });
    check('of many in a row only the last is built whole', many.got.slice(0, -1).filter(Boolean).length >= 3 && !many.got.at(-1) && many.now === waited[6].now, JSON.stringify(many.got));

    const same = await run(async () => {
      const first = t.set({ r: 5 }); await t.at(); const second = t.set({ r: 6 }); await first; const y = await second; await t.quiet();
      return { y, now: t.now() };
    });
    check('going back to the value before counts as a change too', same.now === waited[6].now, unlike(same.now, waited[6].now));

    const later = await run(async () => {
      const first = t.set({ r: 5 }); await t.at(); const second = t.set({ top: 4 }), x = await first; await second;
      const third = t.set({ r: 5.5 }); await t.at(); const named = window.schmishape.variables.commit('feature_rename', { id: 5, name: 'Lid' }), y = await third; await named; await t.quiet();
      const tall = window.schmishape.doc.parameters.find((p) => p.name === 'top').value;
      await t.set({ top: 3 }); await window.schmishape.variables.commit('feature_rename', { id: 5, name: 'F5' }); await t.quiet();
      return { x, y, tall, now: t.now(), text: t.text() };
    });
    check('one that changes only what’s after it, or nothing that’s built, lets it finish', !later.x.broken && !later.y.broken && later.tall === 4 && later.now === waited[5.5].now && later.text === waited[5.5].text, [later.x.broken, later.y.broken, later.tall, unlike(later.now, waited[5.5].now), later.text === waited[5.5].text].join(' '));

    const refused = await run(async () => {
      const first = t.set({ r: 5 }); await t.at(); const second = window.schmishape.variables.commit('feature_edit', { id: 2, feature: { type: 'extrude', sketch: 99, length: 10 } }).then(() => 'taken', () => 'refused');
      const x = await first, y = await second; await t.quiet();
      return { x, y, now: t.now(), text: t.text() };
    });
    check('when the second is refused the first is built after all', refused.x.broken && refused.y === 'refused' && refused.now === waited[5].now && refused.text === waited[5].text, [refused.x.broken, refused.y, unlike(refused.now, waited[5].now), refused.text === waited[5].text].join(' '));

    const asked = await run(async () => {
      const first = t.set({ r: 5.5 }); await t.at(); const faces = window.schmishape.faceList(), second = t.set({ r: 6 });
      const x = await first, n = (await faces).length; await second; await t.quiet();
      return { x, n, now: t.now() };
    });
    check('something that asks in between is told about the first', !asked.x.broken && asked.n > 1300 && asked.now === waited[6].now, `${asked.n} faces`);

    const claude = await run(async () => {
      const s = window.schmishape, first = s.runTool('parameter_set', { values: { r: 5 } }).then((r) => JSON.stringify(r), (e) => `threw ${e.message}`); await t.at(); const second = t.set({ r: 6 });
      const said = await first; await second; await t.quiet();
      return { said, now: t.now() };
    });
    check('a change of Claude’s is built whole, as Claude is told what came of it', /r to 5/i.test(claude.said) && claude.now === waited[6].now, claude.said.slice(0, 120));

    const undone = await run(async () => {
      const first = t.set({ r: 5 }); await t.at(); const from = performance.now(), second = window.schmishape.variables.undo(), x = await first, after = performance.now() - from; await second; await t.quiet();
      return { x, after, now: t.now(), text: t.text() };
    });
    check('undo while it’s built breaks it off, and takes back that change', undone.x.broken && undone.after < 500 && undone.now === waited[6].now && undone.text === waited[6].text, [undone.x.broken, `${Math.round(undone.after)} ms`, unlike(undone.now, waited[6].now), undone.text === waited[6].text].join(' '));
    await a.stop();
    return;
  }

  console.log('in a dialog');
  const dialog = await run(async () => {
    const s = window.schmishape, until = async (is) => { for (const t0 = Date.now(); !is();) { if (Date.now() - t0 > 60000) throw new Error('it took too long'); await t.wait(5); } };
    const before = t.now(), text = t.text();
    await s.openDialog('extrude', 4); await t.quiet();
    const e = s.engine, call = e.call, broken = [];
    e.call = async function (...x) { const r = await call.apply(this, x); if (x[0] === 'feature_edit') broken.push(!!r.broken); return r; };
    s.dialogSetValue('length', '8'); await t.at(); const from = performance.now(); s.dialogSetValue('length', '9');
    // The list has the first value as soon as that's broken off, or built.
    await until(() => s.doc.features[3].length !== 12); const after = performance.now() - from;
    await s.acceptDialog(); await t.quiet(); e.call = call;
    const taken = { now: t.now(), error: s.dialogError(), length: s.doc.features[3].length };
    await s.variables.undo(); await t.quiet(); const back = t.now() === before && t.text() === text;
    await s.variables.commit('feature_edit', { id: 4, feature: { type: 'extrude', sketch: 3, length: 9, start: -1, mode: 'remove' } }); await t.quiet();
    const plain = t.now(); await s.variables.undo(); await t.quiet();
    await s.openDialog('extrude', 4); await t.quiet(); s.dialogSetValue('length', '7'); await t.at(); await t.wait(600);
    const at = performance.now(); await s.cancelDialog(); const gone = performance.now() - at; await t.quiet();
    return { after, broken, taken, back, plain, gone, left: t.now() === before && t.text() === text };
  });
  check('a value typed while the last is built breaks that off', dialog.broken[0] && !dialog.broken.at(-1), `${Math.round(dialog.after)} ms, ${dialog.broken}`);
  check('and what’s accepted is as if it had been typed at once', dialog.taken.now === dialog.plain && dialog.taken.length === 9 && !dialog.taken.error, `${dialog.taken.length} ${dialog.taken.error} ${unlike(dialog.taken.now, dialog.plain)}`);
  check('it’s one step to undo', dialog.back);
  check('Cancel while it’s built leaves the model as it was', dialog.left, `${Math.round(dialog.gone)} ms`);

  console.log('and if it goes wrong');
  const stopped = await run(async () => {
    const s = window.schmishape, first = t.set({ r: 5 }); await t.at(); const second = t.set({ r: 5.5 }); await first; await t.at(); s.stopEngine(); const y = await second; await t.quiet();
    await t.wait(300); await t.quiet(); return { y, off: s.doc.features.find((f) => f.suppressed)?.id, steps: s.doc.steps.length, r: s.doc.parameters[0].value, toasts: [...document.querySelectorAll('.toast')].map((x) => x.textContent) };
  });
  check('a stop in the second leaves a model to go on with', stopped.off === 4 && stopped.steps === 5 && /Stopped/.test(stopped.y.error ?? ''), JSON.stringify(stopped));
  const kept = await run(async () => { const s = window.schmishape; await s.variables.commit('feature_suppress', { id: 4, suppressed: false }); await t.set({ r: 5.5 }); await t.quiet(); return t.now(); });
  check('and it builds as before', kept === waited[5.5].now);

  const tab = await run(async () => {
    const s = window.schmishape, here = s.tabs.activeTabId(), first = t.set({ r: 4.7 }); await t.at(); const second = t.set({ r: 6 });
    s.tabs.createTab('part-studio'); await Promise.all([first, second]); await t.quiet(); const there = s.doc.features.length;
    await s.tabs.activateTab(here); await t.quiet(); return { there, now: t.now() };
  });
  check('a tab left meanwhile has both when it’s come back to', tab.there === 0 && tab.now === waited[6].now, String(tab.there));

  // The kernel ends in the second, and again as the model is opened with both. Which one it is has to be known by then, as
  // looking takes longer than building does.
  // Another one measures volumes once nothing else goes on.
  const spent = () => kernelsOf(a).reduce((n, p) => n + used(p), 0);
  await until(async () => { const n = spent(); await wait(1000); return spent() === n; }, 20000);
  const all = kernelsOf(a), was = new Map(all.map((p) => [p, used(p)]));
  await run(async () => { const w = window; w.first = t.set({ r: 4.6 }); await t.at(); w.second = t.set({ r: 4.5 }); await w.first; await t.at(); await t.wait(150); });
  process.kill(all.sort((x, y) => used(y) - was.get(y) - used(x) + was.get(x))[0], 'SIGABRT');
  let fresh;
  const came = until(() => (fresh = kernelsOf(a).find((p) => !was.has(p))), 20000);
  await run(async () => { await window.second; await t.at(); });
  await came;
  process.kill(fresh, 'SIGABRT');
  const crashed = await run(async () => { const s = window.schmishape, y = await window.second; for (let i = 0; i < 200 && !(s.doc.parameters[0]?.value === 6 && !s.busy()); i++) await t.wait(100); await t.quiet(); return { y, now: t.now() }; });
  check('after two crashes in a row it’s back to what was built last', crashed.now === waited[6].now, unlike(crashed.now, waited[6].now));
  const undid = await run(async () => { await window.schmishape.variables.undo(); await t.quiet(); return window.schmishape.doc.parameters[0].value; });
  check('and Undo brings the change before back', undid === 4.6, String(undid));
  await a.stop();
}

/** Shortcuts of one's own, which every window goes by, and variables with notes, which are each document's. */
async function ownTools() {
  console.log('own shortcuts');
  let a = await start();
  const one = a.page, row = '[data-shortcut="fillet"]';
  const press = async (p, ...k) => { for (const x of k) await p.keyboard.down(x); for (const x of [...k].reverse()) await p.keyboard.up(x); await wait(150); };
  const there = (p, sel, ms = 20000) => p.waitForSelector(sel, { timeout: ms }).then(() => true, () => false);
  /** Whether the keys start a fillet. It's closed again. */
  const fillets = async (p, ...k) => {
    await press(p, ...k);
    const ok = await p.waitForFunction(() => [...document.querySelectorAll('.dock *')].some((e) => /^H[23]$/.test(e.tagName) && /Fillet/.test(e.textContent)), { timeout: 8000 }).then(() => true, () => false);
    await press(p, 'Escape');
    return ok;
  };
  await box(one, 20);
  await press(one, 'Control', ',');
  check('Ctrl , opens the settings', await there(one, '[data-testid=settings]'));
  await one.click('[data-settings-page=shortcuts]');
  await there(one, row);
  await one.$eval(row, (e) => e.scrollIntoView({ block: 'center' }));
  await one.click(`${row} .key-keys`);
  await there(one, '[data-testid=key-wait]');
  await press(one, 'Control', 'j');
  check('a tool takes other keys', (await one.$eval(`${row} .key-keys`, (e) => e.textContent)) === 'Ctrl J');
  for (let i = 0; i < 3 && await one.$('[data-testid=settings]'); i++) await press(one, 'Escape');
  check('they work, and the ones before don’t', await fillets(one, 'Control', 'j') && !(await fillets(one, 'Shift', 'F')));
  const two = await another(a, () => keys(one, 'N', true));
  await box(two, 10);
  check('in another window as well', await fillets(two, 'Control', 'j'));

  console.log('the variable studio');
  const variables = (p) => p.evaluate(() => { const v = window.schmishape.variables; return JSON.stringify([v.shared().map((x) => [x.name, x.value]), v.sharedNotes()]); });
  await one.click('[data-testid=studio-shared]');
  check('it opens over the view', await there(one, '[data-testid=variable-studio]'));
  const type = async (text, k) => { await one.keyboard.type(text); await press(one, k); };
  await type('wall', 'Enter'); await type('3', 'Tab'); await type('Never under 2', 'Enter');
  const mine = JSON.stringify([[['wall', 3]], { wall: 'Never under 2' }]);
  check('a variable and its note are typed in', await until(async () => (await variables(one)) === mine, 20000), await variables(one));
  check('the other window’s document has neither', (await variables(two)) === '[[],{}]', await variables(two));
  await two.evaluate(() => window.schmishape.variables.changeShared({ set: { wall: 9 }, notes: { wall: 'Another' } }));
  await wait(1500);
  check('and with one of the same name, each keeps its own', (await variables(one)) === mine && (await variables(two)) === JSON.stringify([[['wall', 9]], { wall: 'Another' }]), `${await variables(one)} ${await variables(two)}`);
  await press(one, 'Escape'); await press(one, 'Escape');
  await a.stop();
  a = await start();
  const all = [];
  await until(async () => { all.length = 0; for (const p of await windows(a)) all.push(await variables(p).catch(() => '')); return all.includes(mine); }, 20000);
  check('at the next start they’re there', all.includes(mine), all.join(' '));
  check('and so are the keys', await fillets(a.page, 'Control', 'j'));
  await a.stop();
}

/** Two branches of a document in a file are merged, and the file has what came of it. MERGE_FILE takes a copy of another document. */
async function merging() {
  console.log('Merging');
  const file = join(dir, 'merged.schmishape'), own = process.env.MERGE_FILE;
  if (own) writeFileSync(file, readFileSync(own));
  const a = await start(...(own ? [file] : [])), S = (f, ...x) => a.page.evaluate(f, ...x);
  const add = (name, height) => S((n, h) => window.schmishape.mutate('feature_add', { name: n, feature: { type: 'solid', shape: 'cylinder', radius: 5, height: h, mode: 'new_body' } }).then(() => {}), name, height);
  const names = () => S(() => window.schmishape.doc.features.map((f) => f.name));
  const still = () => a.page.waitForFunction(() => window.schmishape?.booted?.() !== false && window.schmishape?.engine && !window.schmishape.opens() && !window.schmishape.busy() && document.querySelector('[data-testid=versions-button]'), { timeout: Number(process.env.JOIN_WAIT ?? 200_000) });
  const again = async (f) => { await Promise.all([a.page.waitForNavigation({ waitUntil: 'load', timeout: 60000 }), f()]); await still(); await wait(500); };
  await still();
  if (!own) { await add('Base', 10); await S((f) => window.schmishape.saveWholeDocument?.(f).catch(() => {}), file); }
  await S(() => window.schmishape.branches.branchOff(null, 'trial'));
  // A document may open on its assembly: the parts are changed in the first Part Studio, and it's merged from where it was.
  const list = await S(() => window.schmishape.runTool('tabs_list', {}).then((r) => JSON.parse(r.content[0].text).tabs)), first = list.find((x) => x.kind === 'part-studio').id, at = (list.find((x) => x.open || x.active) ?? list.find((x) => x.kind === 'assembly')).id;
  const go = async (id) => { await S((t) => window.schmishape.runTool('tab_open', { tab: t }).then(() => {}), id); await still(); };
  await go(first);
  await add('Peg A', 40);
  await again(() => S(() => { const b = window.schmishape.branches; void b.openThe(b.branches().find((x) => x.name === 'main').id); }));
  await go(first);
  await add('Peg B', 20);
  const before = (await names()).length;
  await go(at);
  if (!(await a.page.$('[data-testid=version-now]'))) await a.page.click('[data-testid=versions-button]');
  await a.page.waitForSelector('[data-branch=trial] [data-action=merge]', { timeout: 20000 });
  const t = Date.now();
  await a.page.$eval('[data-branch=trial] [data-action=merge]', (e) => e.click());
  await a.page.waitForSelector('[data-testid=merge-studio]', { timeout: 20000 }).catch(async (e) => { throw new Error(`${e.message}: ${await S(() => [...document.querySelectorAll('.toasts, [role=status], [role=alert]')].map((x) => x.textContent).join(' | '))} ${await names()}`); });
  const listed = Date.now() - t;
  await wait(400);
  await a.page.waitForFunction(() => { const s = document.querySelector('[data-testid=merge-studio]'); return !s.dataset.busy && !s.querySelector('.spinner'); }, { timeout: Number(process.env.JOIN_WAIT ?? 200_000) });
  check('what the other branch has is there, and drawn', (await a.page.$$('[data-testid=merge-line]')).length === 1 && !(await a.page.$('.merge-stage .documents-says')), `listed after ${listed} ms, drawn after ${Date.now() - t} ms, ${await S(() => [...document.querySelectorAll('[data-testid=merge-line], .documents-says, .merge-broken')].map((e) => e.textContent).join(' | '))}`);
  await again(() => a.page.click('[data-testid=merge-accept]'));
  await go(first);
  const all = await names();
  check('both are in it', all.length === before + 1 && all.includes('Peg A') && all.includes('Peg B'), `${all.length} features`);
  if (own) {
    const saved = () => { try { return /Peg A/.test(readFileSync(file, 'utf8')) && /Peg B/.test(readFileSync(file, 'utf8')); } catch { return false; } };
    check('and in the file', await until(saved, 20000));
  }
  await a.stop();
}

/** An extrude added to a part shows at once and is joined after that. JOIN_FILE takes a copy of a document, JOIN_SKETCH one of its sketches. */
async function joining() {
  console.log('Joining in the background');
  const file = join(dir, 'joined.schmishape'), own = process.env.JOIN_FILE;
  if (own) writeFileSync(file, readFileSync(own));
  const a = await start(...(own ? [file] : [])), S = (f, ...x) => a.page.evaluate(f, ...x);
  const idle = () => a.page.waitForFunction(() => !window.schmishape.opens() && !window.schmishape.busy() && !document.querySelector('.spinner, [data-testid=status-joining]'), { timeout: 600_000 }).catch(async (e) => { throw new Error(`${e.message}: ${await S(() => JSON.stringify({ opens: window.schmishape.opens(), busy: window.schmishape.busy(), work: window.schmishape.work(), spinner: document.querySelector('.spinner')?.parentElement?.outerHTML.slice(0, 200) }))}`); });
  await idle();
  if (own) await S(async () => { const l = JSON.parse((await window.schmishape.runTool('tabs_list', {})).content[0].text).tabs; await window.schmishape.runTool('tab_open', { tab: l.find((x) => x.kind === 'part-studio').id }); });
  else for (const feature of [{ type: 'solid', shape: 'box', dx: 60, dy: 40, dz: 10, mode: 'new_body' }, { type: 'constrained_sketch', plane: { origin: [0, 0, 10], z: [0, 0, 1], x: [1, 0, 0] }, sketch: { format: 'coreshape-sketch', version: 1, next_entity: 2, next_constraint: 1, entities: [{ id: 1, type: 'circle', center: [20, 20], radius: 5 }], constraints: [] } }]) await S((f) => window.schmishape.mutate('feature_add', { feature: f }).then(() => {}), feature);
  await idle();
  await wait(1000);
  await idle();
  const sketch = Number(process.env.JOIN_SKETCH ?? (await S(() => window.schmishape.doc.features.filter((f) => f.type === 'constrained_sketch').at(-1).id)));
  const before = await S(() => ({ n: window.schmishape.doc.features.length, parts: window.schmishape.mesh().parts.length }));
  const drawn = (top) => a.page.waitForFunction((n, was) => { const r = window.schmishape.view.renderer, d = r.mesh?.data; if (window.schmishape.doc.features.length <= n || !r.ghostPreview || !d || d.parts.length !== 1) return false; const size = d.max.map((x, i) => x - d.min[i]).join(); return size !== was ? size : false; }, { timeout: Number(process.env.JOIN_WAIT ?? 200_000), polling: 10 }, before.n, top).then((h) => h.jsonValue());
  // JOIN_PART=<part> starts from the largest flat face of that part instead, so it's joined to that part only.
  const face = process.env.JOIN_PART && (await S(async (part) => {
    const all = JSON.parse((await window.schmishape.engine.call('faces_list')).text), m = window.schmishape.mesh(), own = new Set(m.parts.find((p) => p.name === part).faces);
    // As a click writes it down: by its own key where the other half of a split part has one of the same name.
    const f = all.filter((f, i) => own.has(i) && f.surface === 'plane').sort((x, y) => y.area - x.area)[0];
    return f && (all.filter((x) => x.name === f.name).length === 1 ? f.name : f.key);
  }, process.env.JOIN_PART));
  if (process.env.JOIN_PART) check('the part has a flat face', !!face, String(face));
  if (!face) await a.page.$eval(`[data-feature="${sketch}"]`, (e) => e.click());
  // JOIN_TIMES says what the kernel was asked for meanwhile, how long each took, and when the page was held up.
  if (process.env.JOIN_TIMES) await S(() => {
    const e = window.schmishape.engine, log = (window.__times = []), zero = performance.now();
    for (let o = Object.getPrototypeOf(e); o && o !== Object.prototype; o = Object.getPrototypeOf(o)) for (const k of Object.getOwnPropertyNames(o)) {
      const f = Object.getOwnPropertyDescriptor(o, k).value;
      if (typeof f !== 'function' || k === 'constructor' || Object.hasOwn(e, k)) continue;
      e[k] = function (...a) { const at = performance.now(), r = f.apply(this, a); if (r?.then) r.then(() => { const ms = performance.now() - at; if (ms > 20) log.push(`${Math.round(at - zero)} ${k} ${typeof a[0] === 'string' ? a[0] : ''} ${a[1]?.feature?.mode ?? ''} ${Math.round(ms)}`); }, () => log.push(`${Math.round(at - zero)} ${k} ${a[0]} broken off ${Math.round(performance.now() - at)}`)); return r; };
    }
    new PerformanceObserver((l) => { for (const x of l.getEntries()) if (x.duration > 100) log.push(`${Math.round(x.startTime - zero)} PAGE ${Math.round(x.duration)}`); }).observe({ entryTypes: ['longtask'] });
    window.__mark = (w) => log.push(`${Math.round(performance.now() - zero)} == ${w}`);
  });
  let t = Date.now();
  await S(() => { void window.schmishape.startFeature('extrude'); });
  if (face) {
    await a.page.waitForFunction(() => document.querySelector('[data-testid=dialog] [data-field=length]'), { timeout: 60_000 });
    await S((f) => window.schmishape.dialogSetValue('faces', [f]), face);
  }
  let size = await drawn('').catch(async (e) => {
    if (process.env.JOIN_SHOT) await a.page.screenshot({ path: process.env.JOIN_SHOT });
    throw new Error(`${e.message}: ${await S(() => { const r = window.schmishape.view.renderer, d = window.schmishape.doc, f = d.features.at(-1); return JSON.stringify({ dialog: document.querySelector('[data-testid=dialog]')?.innerText, ghost: !!r.ghostPreview, parts: r.mesh?.data?.parts.map((p) => p.name), last: f, step: d.steps.find((x) => x.id === f.id), busy: window.schmishape.busy() }); })}`);
  });
  const first = Date.now() - t;
  await S(() => window.__mark?.('shape shown'));
  const times = [];
  for (const length of ['12', '14', '9']) {
    // Some while it's being joined, which that breaks off.
    await wait(700);
    t = Date.now();
    await S((l) => window.schmishape.dialogSetValue('length', l), length);
    size = await drawn(size);
    await S((l) => window.__mark?.(`shown ${l}`), length);
    times.push(Date.now() - t);
  }
  check('its shape is there by itself', true, `after ${first} ms, and after a change ${times.join(', ')} ms`);
  if (process.env.JOIN_SHOT) await a.page.screenshot({ path: process.env.JOIN_SHOT });
  t = Date.now();
  await a.page.$eval('[data-testid=dialog-ok]', (e) => e.click());
  await a.page.waitForFunction(() => !document.querySelector('[data-testid=dialog]'), { timeout: Number(process.env.JOIN_WAIT ?? 200_000), polling: 10 });
  const closed = Date.now() - t;
  await idle();
  if (process.env.JOIN_TIMES) console.log(await S(() => { const g = document.createElement('canvas').getContext('webgl2'); return g.getParameter(g.getExtension('WEBGL_debug_renderer_info')?.UNMASKED_RENDERER_WEBGL ?? g.RENDERER); }), '\n' + (await S(() => window.__times)).join('\n'));
  const f = await S(() => { const d = window.schmishape.doc, x = d.features.at(-1); return { mode: x.mode, bodies: x.bodies, state: d.steps.find((s) => s.id === x.id)?.state, error: d.steps.find((s) => s.id === x.id)?.error, parts: window.schmishape.mesh().parts.map((p) => p.name) }; });
  check('it’s joined after the dialog has closed', f.mode === 'add' && f.state !== 'failed' && f.state !== 'blocked' && f.parts.length <= before.parts, `closed after ${closed} ms, joined after ${Date.now() - t} ms, ${JSON.stringify(f)}`);
  if (process.env.JOIN_SHOT) await a.page.screenshot({ path: process.env.JOIN_SHOT.replace('.png', '-after.png') });
  await a.stop();
}

/** A kernel that can't get going because the computer is busy, as opposed to one that's dead. */
async function slowKernel() {
  console.log('a kernel that’s slow to start');
  rmSync(join(dir, 'profile'), { recursive: true, force: true });
  const hold = join(dir, 'hold'), dead = join(dir, 'dead'), tried = join(dir, 'tried'), program = join(dir, 'kernel.sh'), own = env.SCHMISHAPE_KERNEL;
  // Stops itself before it's the kernel, as one that doesn't get its turn.
  writeFileSync(program, `#!/bin/sh\necho $$ >> '${tried}'\n[ -e '${dead}' ] && exit 1\n[ -e '${hold}' ] && kill -STOP $$\nexec '${own ?? join(root, 'desktop/kernel/schmishape-kernel')}'\n`);
  chmodSync(program, 0o755);
  env.SCHMISHAPE_KERNEL = program;
  const starts = () => (existsSync(tried) ? readFileSync(tried, 'utf8').trim().split('\n').map(Number) : []);
  const held = () => starts().filter((p) => { try { return /^State:\s+T/m.test(readFileSync(`/proc/${p}/status`, 'utf8')); } catch { return false; } });
  const letGo = () => { rmSync(hold, { force: true }); for (const p of held()) process.kill(p, 'SIGCONT'); };
  const native = (page) => page.evaluate(() => window.schmishape.engine.native);
  const now = (page) => page.evaluate(() => { const s = window.schmishape, m = s.mesh(); return JSON.stringify([s.documentText(), m.parts.map((p) => p.name), m.positions.length, m.indices.length, s.doc.solid?.volume?.toFixed(6), s.doc.rollback]); });
  const spoken = (page) => page.$eval('[data-testid=status-kernel]', (e) => e.dataset.tip).catch(() => '');
  const back = (page) => until(() => native(page), 120_000);
  try {
    // One slow to start, but there within a minute.
    writeFileSync(hold, '');
    const from = Date.now(), waits = start();
    await until(() => held().length > 0);
    await wait(30_000);
    const one = held();
    letGo();
    let a = await waits;
    check('one that takes half a minute is waited for', one.length > 0 && await native(a.page) && !(await spoken(a.page)), `${Math.round((Date.now() - from) / 1000)} s`);

    // One held up at its work.
    await a.page.evaluate(() => { const holes = Array.from({ length: 900 }, (_, i) => ({ outer: { type: 'circle', cx: 10 + (i % 60) * 20, cy: 10 + Math.floor(i / 60) * 20, r: 4 } }));
      window.long = window.schmishape.mutate('document_open', { text: JSON.stringify({ format: 'coreshape-document', version: 1, units: 'mm', next_id: 5, features: [
        { type: 'sketch', regions: [{ outer: { type: 'rect', w: 1200, h: 1000 } }] }, { type: 'extrude', sketch: 1, length: 10 }, { type: 'sketch', regions: holes }, { type: 'extrude', sketch: 3, length: 12, start: -1, mode: 'remove' }].map((f, i) => ({ id: i + 1, name: `F${i + 1}`, ...f })) }) }).then(() => 'done', (e) => e.message); });
    const [at] = kernelsOf(a);
    process.kill(at, 'SIGSTOP');
    await wait(25_000);
    const still = await native(a.page) && alive(at);
    process.kill(at, 'SIGCONT');
    check('one held up at its work is waited for, and finishes', still && (await a.page.evaluate(() => window.long)) === 'done' && await native(a.page) && kernelsOf(a).includes(at));
    const whole = await now(a.page);
    const [idle] = kernelsOf(a), killed = Date.now();
    process.kill(idle, 'SIGKILL');
    check('one that’s killed is replaced at once', await until(() => kernelsOf(a).some((p) => p !== idle), 5000) && await until(() => a.page.evaluate(() => !window.schmishape.busy() && !window.schmishape.engine.busy)) && await native(a.page), `${Date.now() - killed} ms until the model was back`);
    check('with the model as it was', await until(async () => await now(a.page) === whole, 60_000));
    await a.stop();

    // One too slow for that.
    rmSync(join(dir, 'profile'), { recursive: true, force: true });
    writeFileSync(hold, '');
    a = await start();
    const { page } = a;
    check('without one for a minute the app goes on in WebAssembly', !(await native(page)));
    check('and says so, but only after a while', !(await spoken(page)) && await until(() => spoken(page), 60_000) && /by itself/.test(await spoken(page)), await spoken(page));
    if (process.env.SCHMISHAPE_TEST_SHOTS) await page.screenshot({ path: join(process.env.SCHMISHAPE_TEST_SHOTS, 'slower-kernel.png') });
    await keys(page, ',');
    const words = await page.$eval('[data-testid=setting-kernel]', (e) => e.textContent);
    await page.keyboard.press('Escape');
    check('the settings say why', /too busy to start it\. It’s tried again/.test(words), words);
    await page.evaluate(async () => { const s = window.schmishape;
      await s.mutate('feature_add', { name: 'Outline', feature: { type: 'sketch', regions: [{ outer: { type: 'rect', w: 10, h: 10 } }] } });
      await s.mutate('feature_add', { name: 'Block', feature: { type: 'extrude', sketch: 1, length: 10 } });
      await s.volumeNow();
      // An assembly has an engine of its own, which is one in WebAssembly too.
      const tabs = s.tabs.tabs(), home = s.tabs.activeTabId();
      await s.tabs.activateTab(tabs.find((t) => t.kind === 'assembly').id); await s.tabs.activateTab(home);
      await s.openDialog('extrude', 2); s.dialogSetValue('length', '12'); });
    letGo();
    // It's tried again within the minute, and is there, but a dialog is open.
    const count = starts().length;
    await until(() => starts().length > count || held().length === 0, 90_000);
    await wait(20_000);
    const open = await page.evaluate(() => ({ native: window.schmishape.engine.native, length: String(window.schmishape.dialogValues.length), dialog: !!document.querySelector('.dialog-action.ok') }));
    check('a dialog that’s open stays, and nothing changes under it', open.dialog && open.length === '12' && !open.native, JSON.stringify(open));
    await page.evaluate(() => window.schmishape.acceptDialog());
    await page.evaluate(() => window.schmishape.volumeNow());
    await page.evaluate(async () => { const s = window.schmishape; await s.variables.undo(); await s.volumeNow(); s.setSelection({ faces: [1], edges: [2] }); });
    const picked = () => page.evaluate(async () => { const s = window.schmishape, { faces, edges } = s.selection(), list = await s.faceList(), all = JSON.parse((await s.engine.call('edges_list')).text); return JSON.stringify([faces.map((i) => list[i].key), edges.map((i) => [all[i].name, all[i].midpoint])]); }), chosen = await picked();
    const was = await now(page);
    check('with nothing being done, the native one takes over by itself', await back(page));
    await until(() => page.evaluate(() => !window.schmishape.busy() && !window.schmishape.engine.busy));
    check('with the same document and part', await now(page) === was, `${was.slice(-90)} and ${(await now(page)).slice(-90)}`);
    check('and nothing said about it any more', !(await spoken(page)));
    check('and what’s selected still is', await picked() === chosen, await picked());
    const history = await page.evaluate(async () => { const s = window.schmishape, seen = [], at = async () => { await s.volumeNow(); seen.push(Math.round(s.doc.solid.volume)); }; await at(); await s.variables.redo(); await at(); await s.variables.undo(); await at(); return seen.join(); });
    check('what was undone before it can be done again, and undone', history === '1000,1200,1000', history);
    await box(page, 3);
    check('and what comes next works', (await state(page)).n === 3 && await native(page));
    await page.evaluate(async () => { const s = window.schmishape; await s.tabs.activateTab(s.tabs.tabs().find((t) => t.kind === 'assembly').id); });
    const wasThere = await native(page);
    check('a tab left before that gets one as well when it’s gone back to', !wasThere && await back(page), String(wasThere));
    const added = await page.evaluate(async () => { const r = await window.schmishape.runTool('instance_add', { tab: 't1' }); return r.isError ? r.content[0].text : 'added'; });
    check('and it can be worked on', added === 'added' && await native(page), added);
    await a.stop();

    // One that's dead isn't waited for.
    rmSync(join(dir, 'profile'), { recursive: true, force: true });
    writeFileSync(dead, '');
    const then = Date.now(), before = starts().length;
    a = await start();
    const ms = Date.now() - then;
    check('one that ends as it starts isn’t waited for', !(await native(a.page)) && ms < 45_000, `${ms} ms`);
    const n = starts().length;
    await wait(20_000);
    check('nor tried again', n > before && starts().length === n, `${n - before} starts`);
    await a.stop();
  } finally {
    letGo();
    if (own === undefined) delete env.SCHMISHAPE_KERNEL; else env.SCHMISHAPE_KERNEL = own;
  }
}

/** What comes after a feature is built while its dialog rests, gives way to whatever comes, and changes nothing. */
async function buildingAhead() {
  console.log('building ahead of a dialog');
  rmSync(join(dir, 'profile'), { recursive: true, force: true });
  const a = await start(), page = a.page;
  await page.evaluate(() => localStorage.setItem('schmishape.cores', '1'));
  await page.reload();
  await up(page);
  const text = await page.evaluate(async () => {
    const s = window.schmishape, wait = (ms) => new Promise((r) => setTimeout(r, ms));
    s.view.renderer.invalidate = () => {};
    const holes = Array.from({ length: 1700 }, (_, i) => ({ outer: { type: 'circle', cx: 10 + (i % 60) * 20, cy: 10 + Math.floor(i / 60) * 20, r: 4 } }));
    const text = JSON.stringify({ format: 'coreshape-document', version: 1, units: 'mm', next_id: 6, features: [
      { type: 'sketch', regions: [{ outer: { type: 'rect', w: 1200, h: 1000 } }] }, { type: 'extrude', sketch: 1, length: 10 }, { type: 'sketch', regions: holes }, { type: 'extrude', sketch: 3, length: 30, start: -1, mode: 'remove' },
      { type: 'solid', shape: 'box', dx: 5, dy: 5, dz: 3, at: { origin: [-50, 0, 0] }, mode: 'new_body' },
    ].map((f, i) => ({ id: i + 1, name: `F${i + 1}`, ...f })) });
    const e = s.engine, call = e.call, sum = (x) => { let n = 7; for (const b of new Uint8Array(x.buffer, x.byteOffset, x.byteLength)) n = (Math.imul(n, 31) + b) | 0; return n; };
    const w = window.t = { wait, calls: [], aheads: [],
      quiet: async () => { for (let calm = 0; calm < 4; calm = s.busy() || s.engine.busy ? 0 : calm + 1) await wait(50); },
      until: async (is, what) => { for (const from = Date.now(); !is(); await wait(5)) if (Date.now() - from > 120000) throw new Error(`never came: ${what}`); },
      now: () => { const m = s.mesh(); return JSON.stringify([[m.positions, m.indices, m.faceIds].map(sum), m.parts.map((p) => p.name), s.doc.steps.map((x) => [x.id, x.state === 'failed'])]); } };
    const ahead = e.buildAhead;
    e.buildAhead = function (upto, back) { const x = { upto, from: performance.now() }; w.aheads.push(x); const p = ahead.call(this, upto, back); p.then((whole) => { x.whole = whole; x.ms = performance.now() - x.from; }); return p; };
    e.call = function (tool, args, ...rest) { const x = { tool, upto: args?.upto, from: performance.now() }; w.calls.push(x); const p = call.call(this, tool, args, ...rest); p.then(() => { x.ms = performance.now() - x.from; }, () => {}); return p; };
    await s.mutate('document_open', { text });
    await w.quiet();
    return text;
  });
  /** Opens the second of five, gives it a length, and waits for what's asked. */
  const first = await page.evaluate(async () => {
    const s = window.schmishape, was = t.now();
    await s.openDialog('extrude', 2); await t.quiet(); await t.wait(900);
    const untouched = t.aheads.length;
    s.dialogSetValue('length', '11');
    await t.until(() => t.aheads.length === 1, 'building ahead'); await t.wait(30);
    const shown = { busy: s.busy(), steps: s.doc.steps.map((x) => x.state) };
    await t.until(() => t.aheads[0].ms !== undefined, 'its end');
    t.calls.length = 0; const from = performance.now(); await s.acceptDialog(); const took = performance.now() - from; await t.quiet();
    return { calls: t.calls.map((c) => ({ tool: c.tool, upto: c.upto, ms: Math.round(c.ms) })), states: s.doc.steps.map((x) => x.state), was, untouched, shown, ahead: t.aheads[0], took, now: t.now() };
  });
  check('a dialog that was only opened builds nothing ahead', first.untouched === 0);
  check('one that rests builds all but the last step, without a word', first.ahead.whole && first.ahead.upto === 3 && !first.shown.busy && first.shown.steps.slice(2).every((x) => x === 'rolledback'), JSON.stringify(first.shown));
  // How long reading its many faces and drawing them takes is the same either way, so it's the kernel's building that counts.
  const rest = first.calls.filter((c) => c.tool === 'rebuild');
  check('closing it then builds next to nothing', rest.length === 1 && rest[0].upto === undefined && rest[0].ms < 0.2 * first.ahead.ms && first.states.length === 5 && first.states.every((x) => x === 'reused'), `${rest[0]?.ms} ms, ahead ${Math.round(first.ahead.ms)} ms`);
  check('and doesn’t take that for a part that’s measured quickly', !first.calls.some((c) => c.tool === 'mass_properties'), first.calls.map((c) => c.tool).join(' '));

  const second = await page.evaluate(async () => {
    const s = window.schmishape, was = t.now(); t.aheads.length = 0;
    await s.openDialog('extrude', 2); await t.quiet();
    s.dialogSetValue('length', '12');
    await t.until(() => t.aheads.length === 1, 'building ahead'); await t.wait(60); t.calls.length = 0;
    const from = performance.now(); s.dialogSetValue('length', '13');
    await t.until(() => t.calls.find((c) => c.tool === 'feature_edit')?.ms !== undefined, 'the next value');
    const next = performance.now() - from;
    await t.until(() => t.aheads[1], 'building ahead again'); await t.wait(60);
    const at = performance.now(), faces = JSON.parse((await s.engine.call('faces_list')).text).length, asked = performance.now() - at;
    // Whatever else asks something breaks it off too, and it tries again a second later.
    await t.until(() => t.aheads.some((x) => x.whole), 'going on');
    const gone = t.aheads.map((x) => x.whole);
    t.calls.length = 0; const back = performance.now(); await s.cancelDialog(); const cancel = performance.now() - back; await t.quiet();
    return { was, next, faces, asked, gone, cancel, now: t.now(), ahead: Math.max(...t.aheads.map((x) => x.ms)) };
  });
  check('another value breaks it off at once', second.gone[0] === false && second.next < 500, `${Math.round(second.next)} ms`);
  check('something that asks is answered for the model on show, and soon', second.faces === 6 && second.asked < 500, `${second.faces} faces after ${Math.round(second.asked)} ms`);
  check('it goes on after that', second.gone.length >= 3 && second.gone[1] === false && second.gone.at(-1) === true, JSON.stringify(second.gone));
  check('Cancel finds everything as it was, without building it again', second.now === second.was && second.cancel < 0.6 * second.ahead, `${Math.round(second.cancel)} ms, ahead ${Math.round(second.ahead)} ms`);

  const third = await page.evaluate(async () => {
    const s = window.schmishape; t.aheads.length = 0;
    await s.openDialog('extrude', 2); await t.quiet();
    s.dialogSetValue('length', '14');
    await t.until(() => t.aheads.length === 1, 'building ahead'); await t.wait(60);
    await s.acceptDialog(); await t.quiet(); const whole = t.aheads[0].whole, now = t.now();
    const text = (await s.engine.call('document_show')).text; await s.mutate('document_new', {}); await s.mutate('document_open', { text }); await t.quiet();
    return { whole, now, anew: t.now() };
  });
  check('closed while it’s at it, it’s let finish', third.whole === true);
  check('and what comes out is what building it anew gives', third.now === third.anew);

  // Values of a variable, tried beside the page's own kernel.
  await page.evaluate(() => { localStorage.setItem('schmishape.cores', '3'); window.dispatchEvent(new StorageEvent('storage', { key: 'schmishape.cores' })); });
  const tried = await page.evaluate(async (text) => {
    const s = window.schmishape, p = s.preview, d = JSON.parse(text), own = s.engine, proto = Object.getPrototypeOf(own), send = proto.send, dispose = proto.dispose, w = { opens: [], gone: 0 };
    d.parameters = [{ name: 'thick', value: 10 }]; d.features[1].length = 'thick'; d.features[2].regions = d.features[2].regions.slice(0, 700);
    await s.mutate('document_open', { text: JSON.stringify(d) }); await t.quiet();
    proto.send = function (op, extra, ...rest) { const got = send.call(this, op, extra, ...rest); if (this !== own && !this.measures && op === 'call' && extra.message.includes('"document_open"')) { const x = { on: this, from: performance.now() }; w.opens.push(x); const end = () => { x.ms = performance.now() - x.from; }; got.then(end, end); } return got; };
    proto.dispose = function () { if (this !== own && !this.measures) w.gone++; return dispose.call(this); };
    const shows = async (v) => { const from = performance.now(); p.slideTo('thick', v); await t.until(() => p.shown()?.values.thick === v && !p.shown().pending, `${v}`); return performance.now() - from; };
    p.openPreview('thick');
    const cold = await shows(12), was = w.opens.at(-1);
    // The one that measures the open model's volume isn't one of them.
    // Half way through one value the slider goes on to the next.
    p.slideTo('thick', 14); await t.until(() => w.opens.at(-1) !== was && w.opens.at(-1).from < performance.now() - 80, 'the next'); const left = w.opens.at(-1), at = performance.now();
    p.slideTo('thick', 15); await t.until(() => left.ms !== undefined, 'its end'); const ended = performance.now() - at;
    await t.until(() => p.shown()?.values.thick === 15 && !p.shown().pending, '15'); const next = w.opens.filter((x) => x.from > at && x.ms !== undefined)[0];
    const res = { cold, whole: left.ms - ended, ended, gone: w.gone, same: next.on === left.on };
    const row = () => p.rows()[0]; await t.until(() => !p.rangeOf(row()).left, 'the range');
    const g = p.rangeOf(row()), most = Math.max(...w.opens.map((x) => w.opens.filter((y) => y.from <= x.from && y.from + y.ms > x.from).length));
    proto.send = send; proto.dispose = dispose;
    const scene = p.shown().scene; p.closePreview();
    return { ...res, most, states: g.points.map((x) => x.state), engines: new Set(w.opens.map((x) => x.on)).size, scene: !!scene };
  }, text);
  check('the slider moving on ends what was worked out for it, and keeps the kernel', tried.ended < 400 && tried.gone === 0 && tried.same, `${Math.round(tried.ended)} ms, ${tried.gone} let go`);
  check('its range is looked for several values at once, in no more kernels than cores', tried.most > 1 && tried.engines <= 3 && tried.states.length > 5 && tried.states.every((x) => x === 'works'), JSON.stringify([tried.most, tried.engines, tried.states.length]));
  await a.stop();
}

/** STL files opened with the app, as by a double-click, kept in its own document, and a large one timed. */
/** What an assembly has to keep is asked of the kernel that has the model open, which builds nothing for it. */
async function lending() {
  console.log('checks ask the model that’s open');
  rmSync(join(dir, 'profile'), { recursive: true, force: true });
  const a = await start(), page = a.page, run = (f, ...x) => page.evaluate(f, ...x);
  await run(() => localStorage.setItem('schmishape.cores', '1'));
  await page.reload();
  await up(page);
  await run(async () => {
    const s = window.schmishape, E = s.engine.constructor, proto = E.prototype;
    s.view.renderer.invalidate = () => {};
    const w = window.t = { asked: [], opens: [], made: new Set([s.engine]), lent: 0, broke: 0,
      wait: (ms) => new Promise((r) => setTimeout(r, ms)),
      until: async (is, what) => { for (const from = Date.now(); !(await is()); await w.wait(5)) if (Date.now() - from > 60000) throw new Error(`never came: ${what} ${JSON.stringify([s.checks.checks().map((c) => [c.check.name, c.state, c.why]), s.busy(), s.engine.busy, w.asked.map((x) => [x.page, x.ms, x.failed, (x.said ?? '').slice(0, 200)])])}`); },
      quiet: async () => { for (let calm = 0; calm < 6; calm = s.busy() || s.engine.busy ? 0 : calm + 1) await w.wait(50); },
      tool: async (n, x = {}) => { const r = await s.runTool(n, x), said = r.content.map((c) => c.text ?? '').join(' '); if (r.isError) throw new Error(`${n}: ${said}`); try { return JSON.parse(r.content[0].text); } catch { return null; } },
      sum: () => { const m = s.mesh(), h = (x) => { let n = 7; for (const b of new Uint8Array(x.buffer, x.byteOffset, x.byteLength)) n = (Math.imul(n, 31) + b) | 0; return n; }; return JSON.stringify([m.positions, m.indices, m.faceIds].map(h)); } };
    const send = proto.send;
    // The volume the panel shows is measured beside it when it's quiet, which is something else.
    proto.send = function (op, extra, ...rest) {
      const x = { op, page: op === 'assembly' ? rest[3] === true : this === s.engine, from: performance.now() };
      if (op === 'assembly') { x.args = JSON.parse(extra.message); w.asked.push(x); }
      if (op === 'call' && /"document_open"/.test((extra?.message ?? '').slice(0, 200)) && extra.message.length > 5000 && !this.measures) w.opens.push(x);
      const p = send.call(this, op, extra, ...rest);
      if (op === 'assembly') p.then((r) => { x.said = r; x.ms = performance.now() - x.from; }, (e) => { x.failed = e.message; });
      return p;
    };
    const holes = Array.from({ length: 700 }, (_, i) => ({ outer: { type: 'circle', cx: 10 + (i % 40) * 20, cy: 10 + Math.floor(i / 40) * 20, r: 'r' } }));
    await s.mutate('document_open', { text: JSON.stringify({ format: 'coreshape-document', version: 1, units: 'mm', next_id: 6, parameters: [{ name: 'r', value: 4 }], features: [
      { type: 'sketch', regions: [{ outer: { type: 'rect', w: 820, h: 400 } }] }, { type: 'extrude', sketch: 1, length: 10 }, { type: 'sketch', regions: holes }, { type: 'extrude', sketch: 3, length: 12, start: -1, mode: 'remove' },
      { type: 'solid', shape: 'sphere', radius: 5, at: { origin: [-450, 3, 4] }, mode: 'new_body' },
    ].map((f, i) => ({ id: i + 1, name: `F${i + 1}`, ...f })) }) });
    await w.quiet();
    await w.tool('tab_new', { kind: 'part-studio', name: 'Post' });
    await w.tool('feature_add', { name: 'Post', feature: { type: 'solid', shape: 'cylinder', radius: 3, height: 20 } });
    await w.tool('tab_new', { kind: 'assembly', name: 'Both' });
    const got = (await w.tool('instance_add', { tab: 't1' })).added, post = (await w.tool('instance_add', { tab: 'Post' })).added[0];
    await w.tool('instance_edit', { instance: post, position: [900, 0, 0] });
    w.got = got; w.post = post;
    await w.tool('tab_open', { tab: 't1' });
    await w.quiet();
  });
  const add = (between, name) => run(async (between, name) => {
    const w = t; w.asked.length = 0; w.opens.length = 0;
    const of = (x) => (x === 'post' ? w.post : w.got[x]), before = [w.sum(), window.schmishape.documentText().length];
    await w.tool('tab_open', { tab: 'Both' });
    await w.tool('check_set', { kind: 'gap', name, between: between.map((x) => [of(x)]), least: 1 });
    await w.tool('tab_open', { tab: 't1' });
    await w.until(() => window.schmishape.checks.checks().find((c) => c.check.name === name)?.state === 'holds', name);
    await w.quiet();
    const rows = w.asked.filter((x) => x.args.do === 'distance');
    // One that builds all of it from nothing.
    const e = new window.schmishape.engine.constructor(), fresh = [];
    for (const x of rows) fresh.push(JSON.stringify(await e.assembly({ ...x.args, only: undefined })));
    e.dispose();
    return { asked: rows.map((x) => ({ page: x.page, ms: x.ms, docs: x.args.docs.length })), opens: w.opens.length, fresh, said: rows.map((x) => JSON.stringify(JSON.parse(x.said))), same: before[0] === w.sum() };
  }, between, name);
  const one = await add([0, 1], 'Within');
  check('a gap within one Part Studio is asked of the open model', one.asked.length > 0 && one.asked.every((x) => x.page), JSON.stringify(one.asked));
  check('no document is opened for it, and the model stays', one.opens === 0 && one.same, `${one.opens} opened`);
  check('the answer is a fresh kernel’s, to the last bit', one.said.length > 0 && one.said.every((x, i) => x === one.fresh[i]), JSON.stringify([one.said, one.fresh]).slice(0, 500));
  const two = await add([0, 'post'], 'Between');
  check('and so is one to a part of another', two.asked.some((x) => x.page && x.docs === 2) && two.opens === 0 && two.same && two.said.every((x, i) => x === two.fresh[i]), JSON.stringify(two.asked));

  const gives = await run(async () => {
    const s = window.schmishape, w = t, e = s.engine, args = w.asked.findLast((x) => x.args.do === 'distance').args;
    // A model it doesn't have, so that it takes a while.
    const d = JSON.parse(args.docs.reduce((x, y) => (y.length > x.length ? y : x))); d.parameters[0].value = 4.37; Object.assign(d.features[0].regions[0].outer, { w: 821, h: 1200 });
    d.features[2].regions.push(...[400, 800].flatMap((up) => d.features[2].regions.map((x) => ({ outer: { ...x.outer, cy: x.outer.cy + up } }))));
    const other = { ...args, docs: args.docs.map((x) => (x.length > 5000 ? JSON.stringify(d) : x)) }, was = w.sum();
    const busy = [], p = e.lend(other).then(() => 'answered', (x) => x.constructor.name + x.message);
    await w.wait(60); busy.push(s.busy(), e.busy);
    const from = performance.now(), faces = await e.call('faces_list'), ms = performance.now() - from;
    const q = e.lend(other).then(() => 'answered', (x) => x.constructor.name + x.message); await w.wait(60); e.takeBack();
    const back = await q;
    return { said: await p, back, ok: faces.ok, ms, busy, same: was === w.sum() };
  });
  check('it gives way to whatever is asked, or when it’s taken back', /broken off/.test(gives.said) && /broken off/.test(gives.back) && gives.ok && gives.ms < 700, JSON.stringify(gives));
  check('and nothing says it’s busy with that', !gives.busy.some(Boolean) && gives.same);

  const undone = await run(async () => {
    const s = window.schmishape, w = t, was = w.sum();
    await s.variables.setParameters({ r: 4.5 }); await w.quiet();
    await w.until(() => s.checks.checks().every((c) => c.state === 'holds'), 'checked again');
    w.opens.length = 0;
    await s.variables.undo(); await w.quiet();
    return { opens: w.opens.filter((x) => x.page).length, same: w.sum() === was };
  });
  check('undo after it opens nothing again', undone.opens === 0 && undone.same, JSON.stringify(undone));
  const freed = await run(async () => { const w = t; await w.until(() => w.asked.some((x) => x.page && x.args.docs.length === 0 && x.args.only), 'freed'); return true; });
  check('what was built for it goes when it’s no longer needed', freed);

  const lost = await run(async () => {
    const s = window.schmishape, w = t, proto = s.engine.constructor.prototype, lend = proto.lend;
    await w.until(() => s.checks.checks().every((c) => c.state === 'holds'), 'all');
    let tried = 0; const kind = s.EngineCrash;
    proto.lend = async function () { tried++; throw new kind('It stopped.'); };
    w.asked.length = 0;
    await s.variables.setParameters({ r: 4.2 }); await w.quiet();
    await w.until(() => s.checks.checks().every((c) => c.state === 'holds'), 'beside it');
    proto.lend = lend;
    return { tried, beside: w.asked.filter((x) => !x.page && x.args.do === 'distance').length };
  }).catch((e) => ({ error: e.message }));
  check('after a crash the same model is asked about beside it', lost.tried === 1 && lost.beside >= 1, JSON.stringify(lost));
  await a.stop();
}

async function stlFiles() {
  console.log('STL files');
  rmSync(join(dir, 'profile'), { recursive: true, force: true });
  const file = join(dir, 'bracket ü.stl'), bytes = binary(turned(grid(block(20, 30, 10), 2), [0.3, 0.7, 0.2]));
  writeFileSync(file, bytes);
  // On the graphics card a window without a screen starts over once, so there the first one is opened empty.
  let a = await start(...(process.env.REAL_GPU ? [] : [pathToFileURL(file).href]));
  if (process.env.REAL_GPU) a.page = await another(a, () => pass(pathToFileURL(file).href));
  const card = (page) => page.$eval('[data-testid=import-card]', (e) => ({ stage: e.dataset.stage, words: e.innerText.replace(/\s+/g, ' ') })).catch(() => null);
  const stage = (page, ...want) => page.waitForFunction((w) => w.includes(document.querySelector('[data-testid=import-card]')?.dataset.stage), { timeout: 40_000, polling: 50 }, want).catch(async () => { throw new Error(`Never ${want}. The page said: ${(await page.evaluate(() => document.body.innerText)).slice(0, 600)}`); });
  await stage(a.page, 'asking', 'failed');
  check('one opened with the app asks for its unit', (await card(a.page)).stage === 'asking', (await card(a.page)).words);
  await a.page.click('[data-testid=import-go]');
  await stage(a.page, 'done', 'failed');
  let now = await state(a.page);
  check('and becomes a part', now.n === 1 && near(now.volume, 6000), JSON.stringify(now));
  const lists = () => a.page.evaluate(() => window.schmishapeDesktop.documents()).then((d) => d.files.map((f) => f.name));
  const kept = () => readdirSync(join(dir, 'documents/schmishape')).filter((n) => holdsOf(join(dir, 'documents/schmishape', n)) === 1);
  check('its document saves by itself in a file of its own', await until(() => { try { return kept().length === 1; } catch { return false; } }, 20_000), String(kept()));
  check('the STL file stays as it was, and isn’t in the list of documents', Buffer.compare(readFileSync(file), Buffer.from(bytes)) === 0 && !(await lists()).some((n) => /stl$/.test(n)), String(await lists()));
  // Exported anew, it's read again, beside what was made of it before.
  writeFileSync(file, binary(block(5, 5, 5)));
  const other = await another(a, () => pass(file));
  await stage(other, 'asking', 'failed');
  check('opened once more it comes as it is by then, in another window', /5 × 5 × 5 mm/.test((await card(other)).words) && near((await state(a.page)).volume, 6000), (await card(other)).words);
  await closeIt(other);
  await a.stop();
  a = await start();
  // On the graphics card the empty window comes back too.
  for (const p of await a.browser.pages()) { const n = await state(p).catch(() => null); if (n?.n) now = n; }
  check('after a restart it’s there', now.n === 1 && near(now.volume, 6000), JSON.stringify(now));

  for (const n of (process.env.STL_BALLS ?? '110').split(',').map(Number)) {
    const ball = sphere(n, 40), big = join(dir, `ball ${n}.stl`);
    writeFileSync(big, binary(ball));
    const page = await another(a, () => pass(big));
    await page.evaluate(() => {
      window.__holds = []; let had = performance.now();
      const tick = () => { const now = performance.now(); if (now - had > 200) window.__holds.push([Math.round(had), Math.round(now - had)]); had = now; setTimeout(tick, 10); };
      tick();
    });
    await stage(page, 'asking', 'failed');
    const from = await page.evaluate(() => performance.now());
    await page.click('[data-testid=import-go]');
    await stage(page, 'done', 'failed', 'detailed');
    const whole = { page, big, asks: (await card(page)).stage === 'detailed', put: Math.round(await page.evaluate(() => performance.now()) - from) };
    if (whole.asks) {
      const pick = process.env.STL_OFF ?? '0.05', t0 = await page.evaluate(() => performance.now());
      if (process.env.STL_OFF !== 'null') await page.click(`[data-off="${pick}"]`);
      await page.waitForFunction(() => !document.querySelector('[data-testid=import-build]')?.disabled, { timeout: 100_000 });
      check('it’s asked whether to make it simpler', /nowhere more than|as in the file/.test((await card(page)).words), `put together in ${whole.put} ms, simpler in ${Math.round(await page.evaluate(() => performance.now()) - t0)} ms: ${(await card(page)).words}`);
      await page.click('[data-testid=import-build]');
      await stage(page, 'done', 'failed');
    }
    const end = await page.evaluate(() => performance.now()), said = await card(page);
    check(`a ball of ${ball.t.length} triangles comes in`, said.stage === 'done', `${Math.round(end - from)} ms, ${said.words}`);
    // Its tab's picture is taken once it has been quiet for a while, and it's saved.
    await wait(12_000);
    const holds = await page.evaluate(() => window.__holds), before = holds.filter((h) => h[0] < end && h[0] >= from).map((h) => h[1]), after = holds.filter((h) => h[0] >= end).map((h) => h[1]);
    check('without holding the window up for long, then or afterwards', Math.max(0, ...before, ...after) < 3000, `while it came in ${before}, afterwards ${after}`);
    await closeIt(page);
  }
  await a.stop();
}

try {
  if ((!only || only === 'joining') && !packaged) await joining();
  if ((!only || only === 'merge') && !packaged) await merging();
  if ((!only || only === 'windows') && !packaged) await manyWindows();
  if ((!only || only === 'outside') && !packaged) await outsideChanges();
  if ((!only || only === 'onshape') && !packaged) await onshape();
  if ((!only || only === 'claude') && !packaged) await openedByClaude();
  if (!only || only === 'rest') await theRest();
  if ((!only || only === 'tools') && !packaged) await ownTools();
  if (!only || only === 'kernel') await theKernel();
  if (!only || only === 'breaking') await breakingOff(false);
  if (!only || only === 'breaking-dialog') await breakingOff(true);
  if (!only || only === 'ahead') await buildingAhead();
  if (!only || only === 'stl') await stlFiles();
  if (!only || only === 'lending') await lending();
  if ((!only && !packaged) || only === 'slow') await slowKernel();
} catch (e) {
  check('it ran to the end', false, e.message);
  // What it broke off in is still open.
  for (const c of started) if (c.exitCode === null && c.signalCode === null) c.kill('SIGKILL');
}
if (!packaged) {
  const reached = readFileSync(join(dir, 'reached'), 'utf8').trim().split('\n');
  check('nothing tried to get to Onshape itself, and it would have been noticed', reached.length > 0 && reached.every((x) => x === 'guard.onshape.com.invalid'), [...new Set(reached)].join());
}
function near(a, b) { return Math.abs(a - b) < 1e-3 * b; }
for (const p of new Set(problems)) console.log(`  problem: ${p}`);
rmSync(dir, { recursive: true, force: true });
console.log(`\n${passed} passed, ${failures.length} failed`);
process.exit(failures.length || problems.length ? 1 : 0);
