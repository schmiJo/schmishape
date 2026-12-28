// Versions with branches, in headless Chrome: what was done in each version, in words; branching off, going back and
// forth with changes on both sides, renaming and deleting; versions from before there were branches; two documents; two
// pages of one browser; and a long list.
// Usage: node scripts/smoke-branches.mjs <url> <screenshot folder>
import puppeteer from 'puppeteer-core';
import { mkdirSync, readFileSync } from 'node:fs';

const url = process.argv[2] ?? 'http://localhost:5183/', out = process.argv[3] ?? '/tmp/schmishape-branches';
mkdirSync(out, { recursive: true });
const browser = await puppeteer.launch({
  executablePath: process.env.CHROME ?? '/usr/bin/google-chrome', headless: 'new',
  args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
  defaultViewport: { width: 1440, height: 900 },
});
let passed = 0, last = 'the start';
const failures = [], problems = [];
let page = null;
const check = (name, ok, detail = '') => {
  last = name;
  if (ok) { passed++; console.log(`  ok   ${name}`); } else { failures.push(name); console.log(`  FAIL ${name}  ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`); }
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
// It once ended in the middle with nothing said that could be found again: errors of the page can have any name.
process.on('uncaughtException', async (e) => {
  console.log(`  FAIL it goes on after “${last}”  ${e?.stack ?? e}\n       ${problems.join(' | ')}`);
  await Promise.race([page?.screenshot({ path: `${out}/stopped.png` }), wait(5000)]).catch(() => {});
  await Promise.race([browser.close(), wait(5000)]).catch(() => {});
  process.exit(1);
});
const open = async () => {
  const p = await browser.newPage();
  await p.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'light' }]);
  p.on('console', (m) => { if (m.type() === 'error') problems.push(`console: ${m.text()}`); });
  p.on('pageerror', (e) => problems.push(`page: ${e.message}`));
  return p;
};
page = await open();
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

console.log('What was done');
await panel();
check('a new document has nothing in it', (await says(now, 'Nothing in it yet'))[0]);
await box('Base');
check('what’s added shows while it’s done', ...(await says(now, 'Base added, 20 × 20 × 10 mm')));
await save('One');
check('and is what the version did', ...(await says(version('One'), 'Base added, 20 × 20 × 10 mm')));
check('with nothing done since', ...(await says(now, 'Nothing changed since One')));

// Whatever a version holds of a document has to be each desktop window's own as well, or two open documents would mix.
const source = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
const held = /const WORKSPACE = \/\^schmishape\\\.\(([^(]+)\|\(([^)]+)\)/.exec(source('src/store/versions.ts')), own = new RegExp(/const OWN = \/(.+)\/;/.exec(source('public/window.js'))[1]);
const keys = held ? [...held[1].split('|'), ...held[2].split('|').map((k) => `${k}.t1`)] : [];
check('all a version holds is each window’s own', keys.length > 6 && keys.every((k) => own.test(`schmishape.${k}`)), keys.filter((k) => !own.test(`schmishape.${k}`)).join() || keys.join());

const told = await S(async () => {
  const f = (id, name, more) => ({ id, name, ...more });
  const box = (id, name, dz) => f(id, name, { type: 'solid', shape: 'box', dx: 20, dy: 20, dz, mode: 'new_body' });
  const line = (id, x) => ({ id, type: 'line', p0: [0, 0], p1: [x, 0] });
  const sketch = (entities, constraints, more = {}) => ({ type: 'constrained_sketch', plane: 'XY', sketch: { entities, constraints }, ...more });
  const doc = (features, more = {}) => JSON.stringify({ features, parameters: [], ...more });
  const tabs = (...t) => JSON.stringify({ tabs: t.map(([id, kind, name]) => ({ id, kind, name, parent: null })), active: t[0][0] });
  const T = 'schmishape.tabs', D = 'schmishape.document.t1', A = 'schmishape.assembly.t2', studio = ['t1', 'part-studio', 'Part Studio 1'];
  const words = async (a, b) => (await window.schmishape.changesBetween(a, b)).map((g) => [g.name, ...g.changes.map((c) => c.text)]);
  const one = async (a, b, more = [{}, {}]) => (await words({ [T]: tabs(studio), [D]: doc(a, more[0]) }, { [T]: tabs(studio), [D]: doc(b, more[1]) })).flat().slice(1);
  const asm = (d) => JSON.stringify({ format: 'schmishape-assembly', version: 1, instances: [], mates: [], ...d }), pose = (x) => ({ p: [x, 0, 0], q: [0, 0, 0, 1] });
  const inst = (id, x, more = {}) => ({ id, tab: 't1', body: '1', number: 1, pose: pose(x), fixed: false, hidden: false, ...more });
  const both = [studio, ['t2', 'assembly', 'Assembly 1']];
  return {
    same: await one([box(1, 'Base', 10)], [box(1, 'Base', 10)]),
    changed: await one([box(1, 'Base', 10)], [box(1, 'Base', 12.5)]),
    typed: await one([box(1, 'Base', 10)], [box(1, 'Base', 'wall * 2')]),
    deleted: await one([box(1, 'Base', 10), box(2, 'Top', 5)], [box(1, 'Base', 10)]),
    renamed: await one([box(1, 'Plate', 10)], [box(1, 'Base', 10)]),
    suppressed: await one([box(1, 'Base', 10)], [{ ...box(1, 'Base', 10), suppressed: true }]),
    moved: await one([box(1, 'A', 1), box(2, 'B', 1), box(3, 'C', 1)], [box(3, 'C', 1), box(1, 'A', 1), box(2, 'B', 1)]),
    extrude: await one([f(1, 'S', sketch([line(1, 5)], [])), f(2, 'Extrude 1', { type: 'extrude', sketch: 1, length: 20, mode: 'new_body' })], [f(1, 'S', sketch([line(1, 5)], [])), f(2, 'Extrude 1', { type: 'extrude', sketch: 1, length: 25, mode: 'new_body' })]),
    drawn: await one([f(5, 'Sketch 5', sketch([line(1, 5)], []))], [f(5, 'Sketch 5', sketch([line(1, 5), line(2, 6), line(3, 7)], [{ id: 1, type: 'horizontal', a: 2 }]))]),
    dimension: await one([f(5, 'Sketch 5', sketch([line(1, 5)], [{ id: 1, type: 'length', a: 1, value: 5 }]))], [f(5, 'Sketch 5', sketch([line(1, 8)], [{ id: 1, type: 'length', a: 1, value: 8 }]))]),
    dragged: await one([f(5, 'Sketch 5', sketch([line(1, 5)], []))], [f(5, 'Sketch 5', sketch([line(1, 8)], []))]),
    variables: await one([], [], [{ parameters: [{ name: 'wall', value: 2 }, { name: 'gap', value: 1 }] }, { parameters: [{ name: 'wall', value: 3 }, { name: 'slot', value: 1 }] }]),
    tabs: await words({ [T]: tabs(studio, ['t3', 'part-studio', 'Lid']), [D]: doc([]), 'schmishape.document.t3': doc([]) }, { [T]: tabs(['t1', 'part-studio', 'Body'], ['t2', 'assembly', 'Assembly 1']), [D]: doc([]), [A]: asm({}), 'schmishape.title': 'Bracket' }),
    shared: await words({ [T]: tabs(studio), [D]: doc([]) }, { [T]: tabs(studio), [D]: doc([]), 'schmishape.variables': JSON.stringify([{ name: 'wall', value: 3, now: 3 }]) }),
    notes: await one([], [], [{ parameters: [{ name: 'wall', value: 2 }, { name: 'gap', value: 1 }], app: { variable_notes: { gap: 'For glue' } } }, { parameters: [{ name: 'wall', value: 2 }, { name: 'gap', value: 1 }], app: { variable_notes: { wall: 'Never under 2' } } }]),
    sharedNotes: await words({ [T]: tabs(studio), [D]: doc([]), 'schmishape.variables': JSON.stringify([{ name: 'wall', value: 3, now: 3 }]) }, { [T]: tabs(studio), [D]: doc([]), 'schmishape.variables': JSON.stringify([{ name: 'wall', value: 3, now: 3 }]), 'schmishape.variable-notes': JSON.stringify({ wall: 'Same as the lid' }) }),
    assembly: await words({ [T]: tabs(...both), [D]: doc([]), [A]: asm({ instances: [inst('a', 0), inst('b', 0, { number: 2 })] }) }, { [T]: tabs(...both), [D]: doc([]), [A]: asm({ instances: [inst('a', 12, { fixed: true }), inst('c', 0, { number: 3 })] }) }),
  };
});
const is = (name, got, ...want) => check(name, want.every((w) => got.flat().includes(w)) && got.flat().length >= want.length, got);
check('nothing is said where nothing changed', !told.same.length, told.same);
is('a changed size says from what to what', told.changed, 'Base: height 10 → 12.5 mm');
is('an expression is shown as it was typed', told.typed, 'Base: height 10 mm → wall * 2');
is('notes on variables, written and removed', told.notes, 'Note on wall: Never under 2', 'Note on gap removed');
is('and on shared ones', told.sharedNotes, 'Note on wall: Same as the lid');
is('a deleted feature', told.deleted, 'Top deleted');
is('a renamed one', told.renamed, 'Plate renamed Base');
is('a suppressed one', told.suppressed, 'Base suppressed');
is('one that was moved, and only that one', told.moved, 'C moved before A');
check('and only that one', told.moved.length === 1, told.moved);
is('an extrude’s depth', told.extrude, 'Extrude 1: depth 20 → 25 mm');
is('lines drawn in a sketch', told.drawn, 'Sketch 5 changed: 2 lines added');
is('a dimension', told.dimension, 'Sketch 5 changed: length 5 → 8 mm');
is('curves that were dragged', told.dragged, 'Sketch 5 changed: curves moved');
is('variables', told.variables, 'Variable wall 2 → 3', 'Variable gap renamed slot');
is('tabs and the document’s name', told.tabs, 'Document renamed Bracket', 'Part Studio Lid deleted', 'Part Studio 1 renamed Body', 'Assembly added');
is('shared variables', told.shared, 'Shared variable wall added, 3');
is('an assembly', told.assembly, 'Part Studio 1 <3> added', 'Part Studio 1 <2> deleted', 'Part Studio 1 <1>: fixed in place');
check('no ids and no raw data in any of it', !/[{}[\]"]|undefined|NaN|_/.test(JSON.stringify(Object.values(told).flat(3)).replace(/["[\]]/g, '')), told);

console.log('Branching off');
await box('Top', 30);
await save('Two');
await act(version('One'), 'restore');
await wait(100);
check('unfolded, what was done is grouped by tab', (await page.$eval(`${version('One')} .version-changes h4`, (e) => e.textContent)).includes('Part Studio 1'));
await page.keyboard.press('Escape');
await box('Loose', 3);
await page.click(`${version('One')} .version-row`);
await wait(100);
if (!(await page.$(`${version('One')}.unfolded`))) await page.click(`${version('One')} .version-row`);
await act(version('One'), 'branch');
await page.waitForSelector('[data-testid=branch-name]');
await page.type('[data-testid=branch-name]', 'Main');
check('a name that’s taken is refused where it’s typed', await page.$eval('.version-wrong', (e) => /already/.test(e.textContent)).catch(() => false));
await page.$eval('[data-testid=branch-name]', (e) => e.select());
await page.keyboard.type('lighter');
await reopened(() => act(version('One'), 'confirm'));
check('the new branch is open, with what the version had', JSON.stringify(await features()) === '["Base"]', await features());
check('the panel is still open', !!(await page.waitForSelector('[data-testid=version-now]', { timeout: 5000 }).catch(() => null)));
await page.waitForSelector(head('main'));
check('it says which branch is open', JSON.stringify(await heads()) === '["lighter","main"]' && (await page.$eval('[data-testid=open-branch]', (e) => e.textContent)) === 'lighter', await heads());
check('the other one says what isn’t in a version', ...(await says(head('main'), 'Loose added')));
check('no version was made for it', JSON.stringify(await names()) === '["Two","One"]', await names());
await box('Rib', 2);
await page.screenshot({ path: `${out}/two-branches.png` });

console.log('Back and forth');
await reopened(() => act(head('main'), 'switch'));
check('main is as it was left', JSON.stringify(await features()) === '["Base","Top","Loose"]', await features());
await panel();
check('and the other is kept as it was left', ...(await says(head('lighter'), 'Rib added')));
await box('More', 4);
await reopened(() => act(head('lighter'), 'switch'));
check('again with changes on both sides', JSON.stringify(await features()) === '["Base","Rib"]', await features());
await S(() => window.schmishape.undo?.());
await page.reload({ waitUntil: 'load' });
await quiet();
check('a reload stays on the branch', (await S(() => JSON.parse(localStorage.getItem('schmishape.branch')).name)) === 'lighter');
await panel();
await page.waitForSelector(head('main'));
await reopened(() => act(head('main'), 'switch'));
check('and loses nothing of the other', JSON.stringify(await features()) === '["Base","Top","Loose","More"]', await features());
// The page is gone right after it began to go over.
await panel();
await page.waitForSelector(head('lighter'));
await act(head('lighter'), 'switch');
await wait(30);
await page.reload({ waitUntil: 'load' }).catch(() => {});
await quiet();
const half = await S(() => JSON.parse(localStorage.getItem('schmishape.branch')).name);
check('a reload in the middle has one or the other, whole', JSON.stringify(await features()) === (half === 'main' ? '["Base","Top","Loose","More"]' : '["Base","Rib"]') || (half === 'lighter' && (await features()).length === 1), [half, await features()]);
await panel();
await page.waitForSelector('[data-branch]:not([data-testid])');
if (half === 'main') { await reopened(() => act(head('lighter'), 'switch')); await panel(); }

console.log('From here');
await branch(now, 'thin');
await page.waitForFunction(() => document.querySelector('[data-testid=version-now]')?.dataset.branch === 'thin');
check('a branch off what’s open opens nothing anew', (await names()).includes('Start of thin') && JSON.stringify(await heads()) === '["thin","main","lighter"]', [await names(), await heads()]);
await box('Fin', 1);
await save('Thin one');
check('its version tells what’s new on it alone', ...(await says(version('Thin one'), 'Fin added')));
await act(head('lighter'), 'remove').catch(() => {});
check('one that others go off can’t be deleted', await page.$eval(`${head('lighter')} [data-action=remove]`, (e) => e.disabled));
await act(now, 'rename');
await page.waitForSelector('[data-testid=branch-name]');
await page.$eval('[data-testid=branch-name]', (e) => e.select());
await page.keyboard.type('fins');
await page.keyboard.press('Enter');
check('a branch can be renamed', await page.waitForSelector(head('fins'), { timeout: 5000 }).then(() => true, () => false));
await page.waitForFunction(() => document.querySelector('[data-testid=open-branch]')?.textContent === 'fins');
check('one that’s open can’t be deleted', await page.$eval(`${now} [data-action=remove]`, (e) => e.disabled));
await box('Unkept', 7);
await reopened(() => act(head('main'), 'switch'));
await panel();
await page.waitForSelector(head('fins'));
await act(head('fins'), 'remove');
await page.waitForSelector(`${head('fins')} .version-confirm`);
const warned = await page.$eval(`${head('fins')} .version-confirm`, (e) => e.textContent);
check('deleting one says what goes with it', /its 1 version and changes that aren’t in any version/.test(warned), warned);
await act(head('fins'), 'confirm');
await page.waitForFunction(() => !document.querySelector('[data-branch=fins]'));
check('and it’s gone with its versions, and nothing else', !(await names()).includes('Thin one') && (await names()).includes('Start of thin') && (await names()).includes('Two'), await names());

console.log('Without the panel');
await page.click('[data-testid=versions-panel] [aria-label="Close versions"]');
const on = () => S(() => window.schmishape.branches.openBranch().name);
await S(() => window.schmishape.branches.branchOff(null, 'trial'));
await box('Tried', 6);
check('a branch can be made and worked on', (await on()) === 'trial' && (await features()).includes('Tried'), [await on(), await features()]);
const refused = await S(() => window.schmishape.branches.branchOff(null, 'trial').then(() => '', (e) => e.message));
check('what can’t be done says why', /already/.test(refused), refused);
await reopened(() => S(() => { const b = window.schmishape.branches; void b.openThe(b.branches().find((x) => x.name === 'main').id); }));
check('left again, with main as it was', (await on()) === 'main' && !(await features()).includes('Tried'), [await on(), await features()]);
await S(() => { const b = window.schmishape.branches; return b.removeBranch(b.branches().find((x) => x.name === 'trial').id); });
check('and thrown away', !(await S(() => window.schmishape.branches.branches().map((b) => b.name))).includes('trial'));
await panel();
await page.waitForSelector(version('One'));

console.log('Deleting a version a branch needs');
const before = await names();
await act(version('One'), 'delete');
await act(version('One'), 'confirm');
await page.waitForFunction(() => !document.querySelector('[data-version=One]'));
await reopened(() => act(head('lighter'), 'switch'));
check('the branch still opens', (await features()).includes('Base'), [before, await features()]);

console.log('Two pages of one browser');
const second = await open();
await second.goto(url, { waitUntil: 'load' });
await quiet(second);
await page.bringToFront();
await panel();
await page.waitForSelector(head('main'));
const over = second.waitForNavigation({ waitUntil: 'load', timeout: 30000 }).then(() => true, () => false);
await reopened(() => act(head('main'), 'switch'));
check('the other page goes along to the branch', await over);
await quiet(second);
check('and has the same in it', JSON.stringify(await features(second)) === JSON.stringify(await features()), [await features(second), await features()]);
await second.close();
await page.bringToFront();

console.log('Two documents');
// What the engine writes around the features and the variables.
const around = await S(() => { const { features, parameters, app, ...rest } = JSON.parse(window.schmishape.documentText()); return rest; });
const graph = async () => ({ v: await names(), h: await heads() });
await panel();
await page.waitForSelector(head('lighter'));
const first = await graph();
const file = await S(() => window.schmishape.documentFile());
check('a file says which branch it has', JSON.parse(file).graph?.name === 'main' && file.startsWith('{"format"'), file.slice(0, 200));
const other = JSON.stringify({ format: 'schmishape-document', version: 1, title: 'Other', entries: { 'schmishape.title': 'Other', 'schmishape.tabs': JSON.stringify({ tabs: [{ id: 't1', kind: 'part-studio', name: 'Part Studio 1', parent: null }], active: 't1' }), 'schmishape.document.t1': JSON.stringify({ ...around, features: [{ id: 1, name: 'Ball', type: 'solid', shape: 'sphere', radius: 9, mode: 'new_body' }], parameters: [] }) }, blobs: {} });
await reopened(() => S((t) => window.schmishape.openDocumentFile(t, 'Other.schmishape'), other).catch(() => {}));
await panel();
await wait(400);
check('another document has none of the versions of the first', !(await names()).length && JSON.stringify(await heads()) === '["main"]', await graph());
check('but says that there are some', /\d+ versions of other documents/.test(await page.$eval('[data-testid=versions-others]', (e) => e.textContent)));
await save('Ball one');
await reopened(() => S((t) => window.schmishape.openDocumentFile(t, 'First.schmishape'), file).catch(() => {}));
await panel();
await page.waitForSelector(head('lighter'));
const again = await graph();
check('the first one has its own back, and what was open as it was replaced', again.v[0] === 'Before opening Other.schmishape' && JSON.stringify({ ...again, v: again.v.slice(1) }) === JSON.stringify(first), [again, first]);

console.log('Versions from before there were branches');
const old = async (list) => {
  await S(async (list) => {
    localStorage.removeItem('schmishape.branch');
    const db = await new Promise((r) => { const q = indexedDB.open('schmishape-versions', 1); q.onsuccess = () => r(q.result); });
    await new Promise((r) => { const t = db.transaction('versions', 'readwrite'), s = t.objectStore('versions'); s.clear(); for (const v of list) s.put(v); t.oncomplete = r; });
    db.close();
  }, list);
};
const entriesOf = (title, features) => ({ 'schmishape.title': title, 'schmishape.tabs': JSON.stringify({ tabs: [{ id: 't1', kind: 'part-studio', name: 'Part Studio 1', parent: null }], active: 't1' }), 'schmishape.document.t1': JSON.stringify({ ...around, features, parameters: [] }) });
const solid = (id, name, dz) => ({ id, name, type: 'solid', shape: 'box', dx: 20, dy: 20, dz, mode: 'new_body' });
const flat = (id, name, created, title, f, auto = false) => ({ id, name, description: '', created, auto, entries: entriesOf(title, f) });
await old([
  flat('a1', 'V1', 1000, 'Hinge', [solid(1, 'Leaf', 3)]), flat('b1', 'V1 of the clamp', 2000, 'Clamp', [solid(1, 'Jaw', 8)]),
  flat('a2', 'V2', 3000, 'Hinge', [solid(1, 'Leaf', 3), solid(2, 'Pin', 40)]), flat('a3', 'Before restoring V1', 4000, 'Hinge', [solid(1, 'Leaf', 4), solid(2, 'Pin', 40)], true),
  flat('b2', 'V2 of the clamp', 5000, 'Clamp', [solid(1, 'Jaw', 9)]),
]);
await reopened(() => S((t) => window.schmishape.openDocumentFile(t, 'Hinge.schmishape'), JSON.stringify({ format: 'schmishape-document', version: 1, title: 'Hinge', entries: entriesOf('Hinge', [solid(1, 'Leaf', 3)]), blobs: {} })).catch(() => {}));
await panel();
await page.waitForSelector(version('V1'));
const line = (await names()).filter((n) => !/^Before opening/.test(n));
check('they’re one line by time, with only this document’s', JSON.stringify(line) === '["Before restoring V1","V2","V1"]', await names());
check('on the main branch', JSON.stringify(await heads()) === '["main"]', await heads());
check('and tell what was done', ...(await says(version('V2'), 'Pin added, 20 × 20 × 40 mm')));
check('the automatic ones too', ...(await says(version('Before restoring V1'), 'Leaf: height 3 → 4 mm')));
const kept = await S(async () => { const db = await new Promise((r) => { const q = indexedDB.open('schmishape-versions', 1); q.onsuccess = () => r(q.result); }); return new Promise((r) => { const q = db.transaction('versions').objectStore('versions').getAllKeys(); q.onsuccess = () => r(q.result); }); });
check('none is lost', ['a1', 'a2', 'a3', 'b1', 'b2'].every((k) => kept.includes(k)), kept);

console.log('A long list');
await old(Array.from({ length: 200 }, (_, i) => flat(`h${i}`, `H${i}`, 10_000 + i, 'Hinge', [solid(1, 'Leaf', 3 + i), ...Array.from({ length: 40 }, (_, k) => solid(k + 2, `Part ${k}`, 5))])));
await page.reload({ waitUntil: 'load' });
await quiet();
await page.waitForFunction(() => window.schmishape.versions().length === 200, { timeout: 60000 });
const took = await S(async () => {
  document.querySelector('[data-testid=versions-panel] [aria-label="Close versions"]')?.click();
  const t = performance.now();
  document.querySelector('[data-testid=versions-button]').click();
  await new Promise((r) => requestAnimationFrame(() => setTimeout(r)));
  return performance.now() - t;
});
check('200 versions open at once', (await names()).length === 200 && took < 600, `${took.toFixed(0)} ms, ${(await names()).length} rows`);
console.log(`       ${took.toFixed(0)} ms`);
await page.setViewport({ width: 1024, height: 700 });
// The last one that's whole in the list, unfolded, has what can be done below the edge.
const low = await page.$$eval('[data-version]', (l) => { const b = document.querySelector('[data-testid=versions-panel]').getBoundingClientRect().bottom; return l.filter((x) => x.getBoundingClientRect().bottom < b).at(-1).dataset.version; });
await page.click(`${version(low)} .version-row`);
await act(version(low), 'delete');
await wait(200);
check('what’s asked is all in sight in a small window', await page.$eval(`${version(low)} [data-action=confirm]`, (e) => { const r = e.getBoundingClientRect(), b = document.querySelector('[data-testid=versions-panel]').getBoundingClientRect(); return r.top >= b.top && r.bottom <= b.bottom; }));
await page.$eval(`${version(low)} .version-confirm button[type=button]`, (e) => e.click());
await page.$eval('[data-testid=versions-panel]', (e) => { e.scrollTop = 0; });
check('those in view are told first', ...(await says(version('H199'), 'Leaf: height 201 → 202 mm')));
check('and those out of view not at all', (await page.$eval(`${version('H20')} .version-summary`, (e) => e.textContent.trim())) === '');

check('no console errors', problems.length === 0, problems.join(' | '));
console.log(`\n${passed} passed, ${failures.length} failed`);
await browser.close();
process.exit(failures.length ? 1 : 0);
