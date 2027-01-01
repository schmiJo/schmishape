// A Part Studio while the kernel opens it: its shape of last time is there to look at, if it's exactly its shape, and
// nothing that's done meanwhile may change, empty or replace what's kept. The kernel is held back here until the test lets
// it go on, so that the middle lasts as long as it's looked at. Usage: node scripts/smoke-opening.mjs <url> <screenshot folder>
import { box, open } from './harness.mjs';

const t = await open('opening');
const { page, check, settle, shot, wait } = t;
/** Another text for the first Part Studio, from the next reload on: the page that goes away writes its own once more. */
const put = (text) => page.evaluate((x) => sessionStorage.setItem('put', x), text);
const S = (f, ...a) => page.evaluate(f, ...a);
const tool = (name, args = {}, on = page) => on.evaluate((n, a) => window.schmishape.runTool(n, a).then((r) => ({ ok: !r.isError, text: r.content.map((c) => c.text ?? '').join('\n') })), name, args);
const does = async (name, args) => { const r = await tool(name, args); if (!r.ok) check(`${name} works`, false, r.text); return r; };

/** With `hold` set, the kernel gets nothing from the first document it's to open on, until `release`. Set in the session, so a reload keeps it. */
const holding = () => {
  const text = sessionStorage.getItem('put');
  if (text) { localStorage.setItem('schmishape.document.t1', text); sessionStorage.removeItem('put'); }
  const post = Worker.prototype.postMessage;
  window.held = new Map();
  window.asked = 0;
  Worker.prototype.postMessage = function (m, ...more) {
    const opens = m?.op === 'call' && m.message.startsWith('{"name":"document_open"');
    if (opens) window.asked++;
    if (opens && sessionStorage.getItem('hold') && !window.held.has(this)) window.held.set(this, []);
    const line = window.held.get(this);
    if (line) line.push([m, more]);
    else post.call(this, m, ...more);
  };
  window.release = () => { const all = window.held; window.held = new Map(); for (const [w, line] of all) for (const [m, more] of line) post.call(w, m, ...more); };
  // What's drawn, picture by picture, from the first with a model in it.
  window.pictures = [];
  const look = () => {
    const s = window.schmishape, c = s?.view?.renderer?.camera;
    if (c && (window.pictures.length || s.mesh()?.indices.length)) window.pictures.push([s.mesh()?.indices.length ?? 0, [...c.target, ...c.rot, c.halfH].map((x) => x.toFixed(6)).join()]);
    requestAnimationFrame(look);
  };
  requestAnimationFrame(look);
};
await page.evaluateOnNewDocument(holding);
const hold = (on) => S((x) => (x ? sessionStorage.setItem('hold', 'yes') : sessionStorage.removeItem('hold')), on);
const start = async (on = page) => { await on.reload({ waitUntil: 'load' }); await on.waitForFunction(() => window.schmishape?.engine && window.schmishape.opens(), { timeout: 60000, polling: 50 }); };
const isHeld = (on = page) => on.waitForFunction(() => window.held.size > 0, { timeout: 60000, polling: 50 });
const release = async () => { await S(() => window.release()); await page.waitForFunction(() => !window.schmishape.opens(), { timeout: 60000, polling: 50 }); };
/** Reloaded in the middle: held, and with its last shape on show if it has one, which it's given time to find. */
const shown = (ms = 60000) => page.waitForFunction(() => window.schmishape.lastTime(), { timeout: ms, polling: 50 }).catch(() => {});
const middle = async (ms) => { await hold(true); await start(); await isHeld(); await shown(ms); };
/** Until something is so, however busy the computer is. The check after it says whether it is. */
const until = async (f) => { for (let i = 0; i < 600 && !(await f()); i++) await wait(50); };
const seen = () => S(() => {
  const s = window.schmishape, m = s.mesh();
  return {
    opens: s.opens(), last: s.lastTime(), said: document.querySelector('[data-testid=last-time]')?.textContent ?? null, corners: m?.indices.length ?? 0, parts: (m?.parts ?? []).map((p) => p.name).join(),
    features: document.querySelectorAll('.feature-row').length, rows: document.querySelectorAll('[data-body]').length, off: document.querySelectorAll('[data-body].off').length,
    variables: [...document.querySelectorAll('[data-variable]')].map((e) => `${e.dataset.variable}=${e.querySelector('.variable-value').value}`).join(), volume: s.doc.solid?.volume ?? 0, work: document.querySelector('[data-testid=status-work]')?.textContent ?? '',
  };
});
const kept = (id = 't1') => S((i) => localStorage.getItem(`schmishape.document.${i}`), id);
const shapes = () => S(() => new Promise((done) => {
  const r = indexedDB.open('schmishape-parts');
  r.onsuccess = () => { try { const q = r.result.transaction('about').objectStore('about').getAll(); q.onsuccess = () => { r.result.close(); done(q.result.filter((x) => x.key.startsWith('shape:'))); }; } catch { r.result.close(); done([]); } };
  r.onerror = () => done([]);
}));
/** Until one has been kept after a moment. */
const keptShape = async (since) => { for (let i = 0; i < 1200; i++) { if ((await shapes()).some((x) => x.size && x.build !== 'another' && x.used > since)) return true; await wait(100); } return false; };
const toasts = () => S(() => [...document.querySelectorAll('.toast')].map((x) => x.textContent));
const said = async (what) => { for (let i = 0; i < 600; i++) { if ((await toasts()).some((x) => what.test(x))) return true; await wait(50); } return false; };
const quietToasts = () => page.waitForFunction(() => !document.querySelector('.toast'), { timeout: 20000, polling: 50 });
const STILL = /still being opened/;

await does('parameter_set', { name: 'width', value: 60 });
await does('feature_add', { name: 'Plate', feature: box('width', 40, 8) });
await does('feature_add', { name: 'Post', feature: box(10, 10, 40, [80, 10, 0]) });
await does('feature_add', { name: 'Cap', feature: box(20, 20, 5, [75, 5, 60]) });
await settle();
const parts = (await seen()).parts.split(',');
await S((b) => window.schmishape.runTool('part_look', { body: b, color: '#3b7dd8' }), parts[1]);
await settle();

console.log('A quick one');
await wait(4000);
check('the shape of a Part Studio that opens quickly isn’t kept', (await shapes()).length === 0, `${(await shapes()).length}`);
await middle(8000);
let s = await seen();
check('so in the middle of opening it there’s nothing of it yet', s.opens && !s.last && !s.corners && !s.features, JSON.stringify(s));
check('and it isn’t said to be empty', !(await page.$('[data-testid=empty]')));
const text = await kept();
// Half a second, as a Part Studio with a hundred features takes: one like it was waited for again at each start.
await wait(500);
let since = Date.now();
await release();
await settle();
check('it opens as it was', (await seen()).parts === parts.join() && (await kept()) === text);

console.log('One that takes half a second, the second time');
check('its shape is kept once it’s quiet', await keptShape(since), JSON.stringify((await shapes()).map((x) => [x.key.slice(0, 14), x.size])));
await page.$eval(`[data-body="${parts[2]}"] .row-eye`, (e) => e.click());
await until(async () => (await shapes()).some((x) => x.note?.length));
await middle();
s = await seen();
check('its shape of last time is there before the kernel has it', s.opens && s.last && s.corners > 0, JSON.stringify(s));
check('with its features, parts and variables, and its volume', s.features === 3 && s.rows === 3 && s.variables === 'width=60' && t.near(s.volume, 60 * 40 * 8 + 4000 + 2000), JSON.stringify(s));
check('and the hidden part hidden', s.off === 1 && (await S(() => [...document.querySelectorAll('[data-body].off')].map((e) => e.dataset.body).join())) === parts[2]);
check('it says so, and that it’s being opened', /from last time/.test(s.said ?? '') && /Opening/.test(s.work), `${s.said} | ${s.work}`);
check('the tools that change it are off', await S(() => ['extrude', 'sketch', 'undo'].every((id) => { const e = document.querySelector(`[data-command="${id}"]`) ?? document.querySelector('[aria-label=Undo]'); return e.disabled; })));
await wait(500);
await shot('middle-light');
await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'dark' }]);
await wait(300);
await shot('middle-dark');
await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'light' }]);

console.log('Looked at meanwhile');
const view = () => S(() => { const c = window.schmishape.view.renderer.camera; return [...c.target, ...c.rot, c.halfH].join(); });
const was = await view();
await page.mouse.move(700, 420);
await page.mouse.down({ button: 'right' });
await page.mouse.move(780, 470, { steps: 5 });
await page.mouse.up({ button: 'right' });
await page.mouse.wheel({ deltaY: -200 });
await until(async () => (await view()) !== was);
await wait(300);
check('it can be turned and zoomed', (await view()) !== was);
await page.click(`[data-body="${parts[1]}"]`);
check('and a part selected', await S(() => window.schmishape.selection().faces.length === 6));

console.log('Changed meanwhile');
const before = await kept();
const tries = {
  'a value typed': async () => { await page.click('[data-variable=width] .variable-value', { clickCount: 3 }); await page.keyboard.type('90'); await page.keyboard.press('Enter'); },
  'the key for an extrude': async () => { await S(() => document.activeElement?.blur()); await page.keyboard.down('Shift'); await page.keyboard.press('e'); await page.keyboard.up('Shift'); },
  'Ctrl Z': async () => { await page.keyboard.down('Control'); await page.keyboard.press('z'); await page.keyboard.up('Control'); },
  'Delete, with a feature selected': async () => { await page.click('.feature-row'); await page.keyboard.press('Delete'); },
  'a double-click on a feature': () => page.$eval('.feature-row', (e) => e.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))),
  'the rollback bar': async () => { await page.focus('.rollback'); await page.keyboard.press('ArrowUp'); },
  'a feature renamed': async () => { await page.click('.feature-row', { button: 'right' }); await page.waitForSelector('[role=menuitem]'); await S(() => [...document.querySelectorAll('[role=menuitem]')].find((e) => e.textContent.startsWith('Rename')).click()); await page.waitForSelector('.feature-rename'); await wait(100); await page.keyboard.type('Other'); await page.keyboard.press('Enter'); },
};
for (const [what, run] of Object.entries(tries)) {
  await quietToasts();
  await run();
  check(`${what} is refused, with the reason`, await said(STILL), (await toasts()).join(' | '));
}
await shot('refused');
check('no dialog or sketch has opened', await S(() => !document.querySelector('[data-testid=dialog-ok]') && !window.schmishape.session()));
s = await seen();
check('all of it is as it was, the typed value too', s.variables === 'width=60' && s.features === 3 && (await S(() => document.querySelector('.feature-row .feature-name').textContent)) === 'Plate' && (await kept()) === before, JSON.stringify(s));
check('a change by the app’s own functions is refused too', await S(() => window.schmishape.mutate('document_new').then(() => false, (e) => /still being opened/.test(e.message))));
await S(() => { window.done = null; window.schmishape.runTool('parameter_set', { name: 'height', value: 7, max_seconds: 1 }).then((r) => { window.done = { ok: !r.isError, text: r.content[0]?.text }; }); });
await wait(1500);
check('a tool of Claude’s waits, and its time limit doesn’t stop the opening', (await S(() => window.done === null)) && (await seen()).opens);

console.log('The kernel is done');
const mine = await view();
await page.click(`[data-body="${parts[1]}"]`);
await S(() => { window.pictures.length = 0; });
await release();
await page.waitForFunction(() => window.done, { timeout: 60000, polling: 50 });
check('then Claude’s change is made', await S(() => window.done.ok && window.schmishape.doc.parameters.some((p) => p.name === 'height')), await S(() => JSON.stringify(window.done)));
await settle();
s = await seen();
check('the real one takes its place', !s.opens && !s.last && s.said === null && s.features === 3 && s.corners > 0, JSON.stringify(s));
// A busy computer may not have drawn one yet.
await until(() => S(() => window.pictures.length > 0));
const drawn = await S(() => window.pictures);
check('without the view moving, or a picture without the model', (await view()) === mine && new Set(drawn.map((p) => p.join())).size === 1 && drawn[0][0] > 0, `${drawn.length} pictures, ${new Set(drawn.map((p) => p.join())).size} different`);
check('the hidden part is still hidden, and the selected one selected', s.off === 1 && (await S(() => window.schmishape.selection().faces.length === 6)));
check('it was opened once', (await S(() => window.asked)) === 1, `${await S(() => window.asked)}`);
await does('undo');
await settle();
check('undoing goes back to what was opened, and no further', JSON.stringify(JSON.parse(await kept()).parameters) === JSON.stringify(JSON.parse(before).parameters) && !(await S(() => window.schmishape.doc.features.length === 0)));
check('and with nothing left to undo', await S(() => document.querySelector('[aria-label=Undo]').disabled));

console.log('Gone in the middle');
await middle();
check('it’s shown again', (await seen()).last);
await start();
await isHeld();
check('reloaded in the middle, what’s kept is what was', (await kept()) === before);
await S(() => window.dispatchEvent(new Event('pagehide')));
await wait(600);
check('and when the page goes away, too', (await kept()) === before);
const other = await t.browser.newPage();
await other.evaluateOnNewDocument(holding);
await other.goto(t.url, { waitUntil: 'load' });
await other.waitForFunction(() => window.schmishape?.engine && !window.schmishape.opens(), { timeout: 60000, polling: 50 });
await tool('parameter_set', { name: 'width', value: 61 }, other);
await other.waitForFunction(() => JSON.parse(localStorage.getItem('schmishape.document.t1')).parameters.some((p) => p.name === 'width' && p.value === 61), { timeout: 60000, polling: 50 });
const theirs = await kept();
await page.bringToFront();
await start();
await isHeld();
await S(() => window.dispatchEvent(new Event('pagehide')));
await tool('parameter_set', { name: 'width', value: 62 }, other);
await other.waitForFunction(() => JSON.parse(localStorage.getItem('schmishape.document.t1')).parameters.some((p) => p.name === 'width' && p.value === 62), { timeout: 60000, polling: 50 });
const newer = await kept();
await start();
const left = await kept(), widths = [theirs, newer, left].map((d) => JSON.parse(d).parameters.find((p) => p.name === 'width').value).join();
check('a change made in another window stays when this one goes away in the middle', newer !== theirs && left === newer, `widths ${widths}, ${left === newer ? 'nothing else' : `${newer.length} and ${left.length} characters`}`);

await isHeld();
await tool('parameter_set', { name: 'width', value: 63 }, other);
await other.waitForFunction(() => /63/.test(localStorage.getItem('schmishape.document.t1')), { timeout: 60000, polling: 50 });
const newest = await kept();
await page.bringToFront();
await release();
await wait(1000);
await S(() => window.dispatchEvent(new Event('pagehide')));
check('and so does one made while this one was opening, once it’s open and nothing was changed here', (await kept()) === newest);
await tool('parameter_set', { name: 'width', value: 62 }, other);
await other.waitForFunction(() => JSON.parse(localStorage.getItem('schmishape.document.t1')).parameters.some((p) => p.name === 'width' && p.value === 62), { timeout: 60000, polling: 50 });
await page.bringToFront();
await start();

console.log('Not its shape any more');
await isHeld();
await shown(8000);
s = await seen();
check('after a change, in another window here, the old shape isn’t shown', s.opens && !s.last && s.corners === 0, JSON.stringify(s));
await tool('parameter_set', { name: 'width', value: 60 }, other);
await other.waitForFunction(() => !JSON.parse(localStorage.getItem('schmishape.document.t1')).parameters.some((p) => p.name === 'width' && p.value === 62), { timeout: 60000, polling: 50 });
await other.close();
await page.bringToFront();
await middle();
check('and once it’s changed back, it is', (await seen()).last);
await S(() => new Promise((done) => { const r = indexedDB.open('schmishape-parts'); r.onsuccess = () => { const x = r.result.transaction('about', 'readwrite'), a = x.objectStore('about'), q = a.getAll(); q.onsuccess = () => { for (const e of q.result) a.put({ ...e, build: 'another' }); }; x.oncomplete = () => { r.result.close(); done(); }; }; }));
await middle(8000);
check('one kept by another build of the app isn’t shown', !(await seen()).last);

console.log('Stopped');
await S(() => window.schmishape.stopEngine());
check('stopped in the middle, it says it isn’t opened, and why', await said(/couldn't be opened\. It was stopped\./), (await toasts()).join(' | '));
await hold(false);
await S(() => window.release());
await settle();
s = await seen();
check('it’s empty for now', !s.opens && s.features === 0, JSON.stringify(s));
await wait(800);
check('and what’s kept is what was', (await kept()) === before);
await shot('stopped');
await S(() => window.dispatchEvent(new Event('pagehide')));
check('also when the page goes away', (await kept()) === before);
await S(() => [...document.querySelectorAll('.toast-action')].find((b) => b.textContent === 'Try again').click());
await page.waitForFunction(() => !window.schmishape.opens() && window.schmishape.doc.features.length === 3, { timeout: 60000, polling: 50 });
await settle();
check('Try again opens it', (await seen()).features === 3 && (await kept()) === before);
await middle();
await S(() => { window.schmishape.engine.onProgress({ feature: 2, stage: 'rebuild', done: 1, total: 3 }); window.held.clear(); window.schmishape.stopEngine(); });
await isHeld();
s = await seen();
check('stopped on a feature, it’s opened without that one, and the shape with it goes', s.opens && !s.last && s.corners === 0 && (await kept()) === before, JSON.stringify(s));
await S(() => { window.held.clear(); window.schmishape.stopEngine(); });
await page.waitForFunction(() => !window.schmishape.opens(), { timeout: 60000, polling: 50 });
await wait(900);
check('stopped again, it’s empty, and what’s kept is what was', (await seen()).features === 0 && (await kept()) === before);
await hold(false);
await S(() => window.release());
await middle();
await S(() => { sessionStorage.removeItem('hold'); window.schmishape.engine.onProgress({ feature: 2, stage: 'rebuild', done: 1, total: 3 }); window.held.clear(); window.schmishape.stopEngine(); });
await page.waitForFunction(() => !window.schmishape.opens(), { timeout: 60000, polling: 50 });
// The notice is only there for three seconds, which settling can take longer than.
const toldOff = await said(/is suppressed/);
await settle();
check('left to it, it opens with that one off, which can be turned on again', await S(() => window.schmishape.doc.features.map((f) => !!f.suppressed).join()) === 'false,true,false' && toldOff, (await toasts()).join(' | '));
await tool('feature_suppress', { id: 2, suppressed: false });
const same = async () => JSON.stringify(JSON.parse(await kept()).features) === JSON.stringify(JSON.parse(before).features);
await until(same);
check('and then it’s what it was', await same());

console.log('One that can’t be opened');
const broken = before.replace('"solid"', '"no_such_thing"');
await put(broken);
await page.reload({ waitUntil: 'load' });
await page.waitForFunction(() => window.schmishape?.engine && !window.schmishape.opens(), { timeout: 60000, polling: 50 });
await settle(1000);
check('it says so', await said(/couldn't be opened/), (await toasts()).join(' | '));
check('and it stays kept as it was', (await kept()) === broken, (await kept()).slice(0, 80));
await does('parameter_set', { name: 'new_one', value: 5 });
await until(async () => /new_one/.test(await kept()));
check('until something is made in the empty one', /new_one/.test(await kept()));
const inVersions = () => S((x) => window.schmishape.versionTexts().then((all) => all.includes(x)), broken);
await until(inVersions);
check('and then a version has it', await inVersions());

console.log('Another tab');
await put(before);
await middle();
await wait(1300);
since = Date.now();
await release();
await hold(false);
check('its shape is kept again', await keptShape(since));
await does('shared_variables', { set: { deep: 12 } });
await does('tab_new', { kind: 'part-studio', name: 'Second' });
await does('feature_add', { name: 'Block', feature: box(30, 30, 'deep') });
await does('feature_add', { name: 'Rail', feature: box(30, 5, 5, [0, 40, 0]) });
await settle();
const second = (await S(() => window.schmishape.tabs.activeTabId())), secondText = await kept(second);
await hold(true);
await start();
await isHeld();
await wait(1300);
since = Date.now();
await release();
await hold(false);
check('and the second’s', await keptShape(since));
since = Date.now();
await S(() => window.schmishape.setRollback(0));
await settle();
check('and the one at the rollback bar', await keptShape(since));
await S(() => window.schmishape.setRollback(null));
await settle();
await S(() => { const c = window.schmishape.view.renderer.camera; c.animateTo({ target: [5, 6, 7], halfH: 33 }, 0); });
const away = await view();
/** Opens enough others that the second’s engine is let go of. */
const letGo = async () => { for (const id of ['t1', ...others]) { await S((i) => window.schmishape.tabs.activateTab(i), id); await settle(); } };
const others = [];
for (const name of ['Third', 'Fourth']) { await does('tab_new', { kind: 'part-studio', name }); await does('feature_add', { name: 'Bit', feature: box(3, 3, 3) }); others.push(await S(() => window.schmishape.tabs.activeTabId())); }
await letGo();
const fourth = others[1], fourthText = await kept(fourth);
const go = async (id) => { await S((i) => { window.asked = 0; void window.schmishape.tabs.activateTab(i); }, id); await isHeld(); };
await hold(true);
await go(second);
await shown();
s = await seen();
check('switched to, its shape of last time is there at once', s.last && s.features === 2 && t.near(s.volume, 30 * 30 * 12 + 750), JSON.stringify(s));
check('seen as it was left', (await view()) === away, `${await view()} | ${away}`);
check('its text is its own meanwhile, for whatever is made from it', await S((i, x) => window.schmishape.tabs.tabDocumentText(i) === x, second, secondText));
await shot('tab');
await S(() => window.dispatchEvent(new Event('pagehide')));
await wait(600);
check('gone in the middle of that, both are kept as they were', (await kept(second)) === secondText && (await kept(fourth)) === fourthText, (await kept(second)).slice(0, 60));
await release();
await settle();
await until(async () => { const n = await seen(); return n.features === 2 && !n.last; });
const after = await seen(), looks = await view(), asked = await S(() => window.asked);
check('it opens, once, and stays in view', after.features === 2 && !after.last && looks === away && asked === 1, `${asked} opened, ${after.features} features, last ${after.last}, ${looks} | ${away}`);
await hold(false);

await letGo();
await hold(true);
await go(second);
await start();
await isHeld();
check('reloaded in the middle of that, both are kept too, and it opens there', (await kept(second)) === secondText && (await kept(fourth)) === fourthText && (await S(() => window.schmishape.tabs.activeTabId())) === second);
await release();
await hold(false);
await settle();

await S(() => window.schmishape.setRollback(0));
await settle();
await letGo();
await hold(true);
await go(second);
await shown();
s = await seen();
check('rolled back, it’s the shape at the bar', s.last && t.near(s.volume, 30 * 30 * 12), JSON.stringify(s));
await release();
await settle();
check('and so it opens', t.near((await seen()).volume, 30 * 30 * 12) && (await S(() => window.schmishape.doc.rollback)) === 0);
await S(() => window.schmishape.setRollback(null));
await hold(false);
await letGo();
await does('shared_variables', { set: { deep: 20 } });
await hold(true);
await go(second);
await until(async () => (await seen()).features === 0);
await shown(8000);
s = await seen();
check('with another value of a shared variable it uses, the old shape isn’t shown, nor the tab that was left', !s.last && s.corners === 0 && s.features === 0, JSON.stringify(s));
await release();
await settle();
check('and it opens with that', t.near((await seen()).volume, 30 * 30 * 20 + 750), `${(await seen()).volume}`);
await hold(false);

console.log('The whole document from its file');
await S(() => window.schmishape.tabs.activateTab('t1'));
await settle();
const file = await S(() => window.schmishape.documentFile());
// As another program would write it, which the app then writes in its own way.
const odd = JSON.stringify({ ...JSON.parse(file), entries: Object.fromEntries(Object.entries(JSON.parse(file).entries).map(([k, v]) => [k, k === 'schmishape.document.t1' ? JSON.stringify(JSON.parse(v)) : v])) });
const openFile = async () => { const gone = page.waitForNavigation({ waitUntil: 'load' }); await S((x) => { void window.schmishape.openDocumentFile(x, 'Two.schmishape'); }, odd); await gone; await page.waitForFunction(() => window.schmishape?.opens?.()); await isHeld(); };
await hold(true);
await openFile();
await wait(1300);
since = Date.now();
await release();
check('opened from a file, its shape is kept', await keptShape(since), JSON.stringify([await S(() => [window.schmishape.busy(), window.schmishape.opens(), window.schmishape.tabs.activeTab()?.kind, window.schmishape.doc.ms, window.held.size]), (await shapes()).map((x) => [x.key.slice(0, 12), x.size, x.of?.slice(0, 12)])]));
await openFile();
await shown();
check('and it’s there when the file is opened a second time', (await seen()).last && (await seen()).features === 3, JSON.stringify(await seen()));
await release();
await hold(false);
await settle();

console.log('Its shape before the areas of its sketches');
{
  const line = { format: 'coreshape-sketch', version: 1, entities: [{ id: 1, type: 'line', start: [-5, 8], end: [90, 8] }], constraints: [] };
  const make = async (name, x) => {
    const id = await S((n) => window.schmishape.tabs.addQuietly('part-studio', n, null), name);
    await S((i) => window.schmishape.tabs.activateTab(i), id);
    await settle();
    await does('feature_add', { name: 'Plate', feature: box(x, 20, 10) });
    for (let i = 0; i < 9; i++) await does('feature_add', { name: `Across ${i + 1}`, feature: { type: 'constrained_sketch', plane: { origin: [0, 0, 10], on_face: 'f1:end' }, sketch: line } });
    await settle();
    return S(() => window.schmishape.documentText());
  };
  const long = await make('Long', 70);
  await make('Short', 40);
  // Its lines lie elsewhere each time, so the kernel was never asked about it and nothing of it is kept or built.
  const fresh = (y) => {
    const d = JSON.parse(long);
    for (const f of d.features) for (const e of f.sketch?.entities ?? []) e.start[1] = e.end[1] = y;
    return S((text) => window.schmishape.tabs.addQuietly('part-studio', 'Fresh', null, text), JSON.stringify(d));
  };
  /** Opens a tab with the questions about areas held back, and says how it all is when the first of them is asked. */
  const opensHeld = (id, leave) => S(async (to, back) => {
    const s = window.schmishape, proto = Object.getPrototypeOf(s.engine), call = proto.call;
    const look = () => { const c = s.view.renderer.camera, m = s.mesh(); return { opens: s.opens(), long: m ? Math.round(m.max[0] - m.min[0]) : 0, features: s.doc.features.length, areas: [...s.sketchRegions().values()].flat().length, card: !!document.querySelector('[data-testid=last-time]'), view: [...c.target, ...c.rot, c.halfH].map((v) => v.toFixed(5)).join() }; };
    let half = null, go, said = '';
    const held = new Promise((r) => { go = r; });
    proto.call = async function (name, args) {
      if (name === 'sketch_arrangement') await held;
      return call.call(this, name, args);
    };
    try {
      const done = s.tabs.activateTab(to);
      for (let i = 0; i < 600 && !(s.opens() && s.lastTime() && s.mesh()); i++) await new Promise((r) => setTimeout(r, 20));
      await new Promise((r) => setTimeout(r, 300));
      half = look();
      said = await s.mutate('document_new').then(() => 'taken', (e) => e.message);
      const left = back ? s.tabs.activateTab(back) : null;
      go();
      await done; await left;
    } finally { proto.call = call; }
    for (let i = 0; i < 600 && (s.opens() || s.busy()); i++) await new Promise((r) => setTimeout(r, 20));
    return { half, said, then: look(), sizes: [...s.sketchRegions().values()].flat().filter((r) => r.imprint).map((r) => Math.round(r.area)), last: s.lastTime() };
  }, id, leave ?? null);
  let o = await opensHeld(await fresh(7));
  check('the shape is there while the kernel is still asked for the areas', o.half.opens && o.half.long === 70 && o.half.features === 10, JSON.stringify(o.half));
  check('with none of the areas of the tab that was left, and not said to be from last time', o.half.areas === 0 && !o.half.card, JSON.stringify(o.half));
  check('it can’t be changed yet', /still being opened/.test(o.said), o.said);
  check('then the areas come, and are its own', !o.last && o.sizes.length === 18 && o.sizes.every((a) => a === 490 || a === 910), `${o.sizes}`);
  check('and the view hasn’t moved meanwhile', o.half.view === o.then.view, `${o.half.view} / ${o.then.view}`);
  const back = await S(() => window.schmishape.tabs.tabs().find((x) => x.name === 'Short').id);
  o = await opensHeld(await fresh(6), back);
  check('left for another tab at that moment, that one is what’s there', o.then.long === 40 && !o.last && !o.then.opens && o.sizes.every((a) => a === 320 || a === 480), JSON.stringify(o));
}
await t.done();
