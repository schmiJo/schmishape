// The list of documents: files in the folders added to it, their pictures, search and keys, the preview of each kind of
// tab, files that are broken, too new or too large, opening one, and that looking at them changes nothing of the open
// document or of what's kept. The folders are in the browser's own private storage, so no file of this computer is read.
// Usage: node scripts/smoke-documents.mjs <url> <screenshot folder>
import { box, open } from './harness.mjs';

const t = await open('documents');
const { page, check, near, settle, shot, wait } = t;
const session = await page.createCDPSession();
await session.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: t.out }).catch(() => {});

const does = async (name, args = {}) => {
  const r = await page.evaluate((n, a) => window.schmishape.runTool(n, a), name, args), text = r.content.map((c) => c.text ?? '').join('\n');
  if (r.isError) check(`${name} works`, false, text);
  try { return JSON.parse(text); } catch { return text; }
};
const press = async (key, ...held) => { for (const h of held) await page.keyboard.down(h); await page.keyboard.press(key); for (const h of held) await page.keyboard.up(h); await wait(60); };
const list = () => page.$$eval('.document', (e) => e.map((x) => x.dataset.document));
const chosen = () => page.$eval('.document.on', (e) => e.dataset.document).catch(() => null);
/** Every card in sight has its picture, or says why not. */
const pictures = () => page.waitForFunction(() => { const c = [...document.querySelectorAll('.document')]; return c.length && c.every((x) => x.querySelector('img, .document-why')); }, { timeout: 180000, polling: 100 });
const shown = async () => {
  await page.waitForFunction(() => { const p = window.schmishape.documents.preview(); return p && (p.why || p.tabWhy || (p.shown && !p.busy)); }, { timeout: 150000, polling: 50 });
  await wait(80);
  return page.evaluate(() => {
    const p = window.schmishape.documents.preview(), m = p.shown?.mesh;
    return { name: p.item.name, why: p.why ?? p.tabWhy, broken: !!p.broken, kind: p.shown?.kind, size: m && m.indices.length ? m.max.map((v, k) => v - m.min[k]) : null, parts: p.shown?.parts?.map((x) => [x.name, x.count]), svg: p.shown?.svg?.length ?? 0, tabs: p.content?.tabs.map((x) => x.name), says: document.querySelector('[data-testid=documents-says]')?.textContent ?? null };
  });
};
const choose = async (name) => { await page.click(`[data-document="${name}"]`); return shown(); };
const tab = async (name) => { await page.click(`[data-testid=documents-tabs] [data-tab="${name}"]`); await wait(50); return shown(); };
/** All that's kept by the page but what the list keeps for itself, and how the open document is. */
const everything = () => page.evaluate(async () => {
  const kept = {};
  for (const { name } of await indexedDB.databases()) {
    if (name === 'schmishape-documents' || name === 'schmishape-pictures') continue;
    const db = await new Promise((r, no) => { const q = indexedDB.open(name); q.onsuccess = () => r(q.result); q.onerror = no; });
    for (const store of db.objectStoreNames) {
      const get = (what) => new Promise((r) => { const q = db.transaction(store).objectStore(store)[what](); q.onsuccess = () => r(q.result); });
      // What a preview shows is kept beside the parts read for assemblies.
      const keys = await get('getAllKeys'), all = await get('getAll'), rest = keys.flatMap((k, i) => (String(k).startsWith('preview:') ? [] : [i]));
      kept[`${name} ${store}`] = [rest.map((i) => keys[i]), rest.map((i) => all[i]).map((v) => (typeof v === 'string' ? v : JSON.stringify(v)?.length))];
    }
    db.close();
  }
  const s = window.schmishape, c = s.view.renderer.camera;
  return JSON.stringify({ local: Object.entries(localStorage).filter(([k]) => k !== 'schmishape.tab-pictures').sort(), session: Object.entries(sessionStorage), kept, text: s.documentText(), title: s.doc.title, tabs: s.tabs.tabs(), active: s.tabs.activeTabId(), undo: document.querySelector('[aria-label=Undo]').disabled, faces: s.mesh()?.faces, camera: [c.target, c.rot, c.halfH], shared: s.variables.shared() });
});
/** Counts what the open document's engine, and any other of the page itself, is asked. */
const listen = () => page.evaluate(() => {
  const kernel = Object.getPrototypeOf(window.schmishape.engine);
  window.__asked = [];
  for (const name of ['call', 'mesh', 'drawing', 'assembly', 'stop']) { const was = kernel[name]; kernel[name] = function (...a) { window.__asked.push(`${name} ${typeof a[0] === 'string' ? a[0] : ''}`); return was.apply(this, a); }; }
});
const put = (files, at = []) => page.evaluate(async (files, at) => {
  let d = await (await navigator.storage.getDirectory()).getDirectoryHandle('CAD', { create: true });
  for (const x of at) d = await d.getDirectoryHandle(x, { create: true });
  for (const [name, text] of files) {
    const w = await (await d.getFileHandle(name, { create: true })).createWritable();
    if (typeof text === 'number') await w.truncate(text);
    else await w.write(text);
    await w.close();
    await new Promise((r) => setTimeout(r, 15));
  }
}, files, at);
const picker = () => page.evaluate(() => { window.showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle('CAD', { create: true }); });
/** Forgets what previews showed, and with `all` the tabs' pictures too, so that they're built again. */
const forget = (all = false) => page.evaluate(async (all) => {
  for (const [name, stores] of [['schmishape-parts', ['about', 'parts']], ...(all ? [['schmishape-pictures', null]] : [])]) {
    const db = await new Promise((r) => { const q = indexedDB.open(name); q.onsuccess = () => r(q.result); });
    const use = stores ?? [...db.objectStoreNames];
    if (use.length) await new Promise((r) => {
      const c = db.transaction(use, 'readwrite');
      c.oncomplete = r;
      for (const x of use) { const o = c.objectStore(x), q = o.getAllKeys(); q.onsuccess = () => { for (const k of q.result) if (!stores || String(k).startsWith('preview:')) o.delete(k); }; }
    });
    db.close();
  }
}, all);
/** Counts the frames that are made to build something in. */
const countFrames = () => page.evaluate(() => { window.__frames = 0; window.__watch ??= new MutationObserver((l) => { for (const m of l) for (const n of m.addedNodes) if (n.tagName === 'IFRAME') window.__frames++; }); window.__watch.observe(document.body, { childList: true, subtree: true }); });
const frames = () => page.evaluate(() => window.__frames);

console.log('A document to look at');
await page.evaluate(async () => { const r = await navigator.storage.getDirectory(); for await (const n of r.keys()) await r.removeEntry(n, { recursive: true }); });
await does('feature_add', { name: 'Plate', feature: box(90, 60, 5) });
const plate = await page.evaluate(() => window.schmishape.documentText());
await t.fresh();
await does('feature_add', { name: 'Body', feature: box(40, 30, 20) });
await does('feature_add', { name: 'Finger', feature: box(50, 6, 4, [80, 0, 0]) });
await does('part_look', { body: 'f1', name: 'Housing' });
await does('part_look', { body: 'f2', name: 'Finger' });
await does('tab_new', { kind: 'assembly', name: 'Gripper' });
await does('instance_add', { tab: 'Part Studio 1', part: 'Housing' });
const finger = (await does('instance_add', { tab: 'Part Studio 1', part: 'Finger' })).added[0];
await does('instance_edit', { instance: finger, position: [0, 0, 100] });
await does('pattern_set', { instances: [finger], type: 'linear', axis: 'z', spacing: 10, count: 3 });
await does('tab_new', { kind: 'drawing', name: 'Sheet', of: 'Part Studio 1' });
await does('tab_new', { kind: 'drawing', name: 'Assembly sheet', of: 'Gripper' });
await does('tab_open', { tab: 'Gripper' });
await settle(300);
const saved = async () => {
  await page.evaluate(() => { window.__saved = null; window.showSaveFilePicker = async ({ suggestedName }) => ({ name: suggestedName, createWritable: async () => ({ write: async (b) => { window.__saved = await b.text(); }, close: async () => {} }) }); });
  await press('s', 'Control', 'Shift');
  await page.waitForFunction(() => window.__saved);
  return page.evaluate(() => window.__saved);
};
const gripper = await saved(), parsed = JSON.parse(gripper);
check('there’s a document with every kind of tab', parsed.format === 'schmishape-document' && JSON.parse(parsed.entries['schmishape.tabs']).tabs.length >= 5 && /"features"/.test(plate), plate.slice(0, 80));
// One with an import long enough to be kept apart from the document.
await does('tab_new', { kind: 'part-studio', name: 'Import' });
await does('feature_add', { name: 'Body', feature: box(33, 22, 11) });
await page.evaluate(async () => {
  const r = await window.schmishape.engine.call('export', { format: 'step' }), step = r.content.map((c) => c.text).find((x) => x?.includes('ISO-10303-21;'));
  await window.schmishape.mutate('feature_delete', { id: 1 });
  await window.schmishape.mutate('feature_add', { feature: { type: 'import_step', text: step.slice(step.indexOf('ISO-10303-21;')).replace('ISO-10303-21;', `ISO-10303-21;\n/*${' padding'.repeat(20000)}*/`), mode: 'new_body' }, name: 'Bought' });
});
await settle(500);
const bought = await saved();
check('and one with an import', Object.keys(JSON.parse(bought).blobs ?? {}).length === 1, bought.length);
// The browser forgets the import's text, so that only the file has it.
await t.fresh();
await page.evaluate(() => new Promise((r) => { const q = indexedDB.open('schmishape-blobs'); q.onsuccess = () => { const c = q.result.transaction('texts', 'readwrite'); c.objectStore('texts').clear(); c.oncomplete = () => { q.result.close(); r(); }; }; }));
await does('tab_new', { kind: 'part-studio', name: 'Open one' });
await does('feature_add', { name: 'Block', feature: box(11, 12, 13) });
await settle(500);

console.log('Opening the list');
await listen();
const before = await everything();
await page.click('[data-testid=file-menu]');
await page.click('.app-menu [data-command=documents]');
await page.waitForSelector('[data-testid=documents]');
await settle(200);
check('the menu has it, and it opens', !!(await page.$('[data-testid=documents-nothing]')), await page.$eval('[data-testid=documents-nothing]', (e) => e.textContent).catch(() => ''));
await shot('nothing');
await press('Escape');
check('Esc closes it', !(await page.$('[data-testid=documents]')));
await press('D', 'Shift');
check('Shift D opens it', !!(await page.$('[data-testid=documents]')));
await page.mouse.click(4, 450);
await wait(60);
check('a click beside it closes it', !(await page.$('[data-testid=documents]')));

await put([['old plate.coreshape', plate], ['gripper.schmishape', gripper]]);
await put([['nested one.schmishape', gripper]], ['parts', 'printed']);
await put([['hidden.schmishape', gripper]], ['.trash']);
await put([['package.schmishape', gripper]], ['node_modules']);
await put([['deep.schmishape', gripper]], ['1', '2', '3', '4', '5', '6', '7']);
await put([['notes.txt', 'x'], ['A document with quite a long name, as they come from an export of a whole machine, revision 12.schmishape', gripper]]);
await picker();
await press('D', 'Shift');
await page.click('[data-testid=documents-add]');
await page.waitForSelector('.document');
const names = await list();
check('a folder’s documents are listed, those in its folders too, newest first', names.length === 4 && names[0].startsWith('A document') && names[1] === 'nested one.schmishape' && names[3] === 'old plate.coreshape', names.join(' | '));
check('and it says there’s more than it goes through', (await page.$eval('[data-testid=documents-folders]', (e) => e.textContent)).includes('There’s more'));
await pictures();
check('each gets a picture', (await page.$$('.document img')).length === 4);
check('the frames they’re made in are gone', (await page.$$('iframe')).length === 0);
await shot('cards');

console.log('Search and keys');
await page.keyboard.type('NEST');
await wait(100);
check('search finds by name, whatever the case', (await list()).join() === 'nested one.schmishape');
await page.keyboard.type('zz');
await wait(100);
check('and says when there’s none', (await page.$eval('[data-testid=documents-nothing]', (e) => e.textContent)).includes('NESTzz'));
await page.$eval('[data-testid=documents-search]', (e) => { e.value = ''; e.dispatchEvent(new InputEvent('input', { bubbles: true })); });
await press('ArrowDown');
check('an arrow key chooses the first', (await chosen()) === names[0], await chosen());
await press('ArrowRight');
await press('ArrowRight');
check('and goes along', (await chosen()) === names[2], await chosen());
await press('ArrowLeft');
await press('p');
await press('Delete');
await press('z', 'Control');
check('no key reaches the app behind', (await everything()) === before);
await page.$eval('[data-testid=documents-search]', (e) => { e.value = ''; e.dispatchEvent(new InputEvent('input', { bubbles: true })); });
await wait(100);

console.log('The preview');
let s = await choose('gripper.schmishape');
check('an assembly shows first, as it was open, with its parts in place', s.kind === 'model' && s.size && near(s.size[2], 124) && s.parts.length === 2, JSON.stringify(s));
check('its copies are counted', s.parts.find((p) => p[0].endsWith('Finger'))?.[1] === 3, JSON.stringify(s.parts));
await shot('assembly');
const at = await page.$eval('[data-testid=documents-model]', (e) => { const b = e.getBoundingClientRect(); return [b.left + b.width / 2, b.top + b.height / 2]; });
const camera = () => page.evaluate(() => { const c = window.schmishape.documents.stage().camera; return JSON.stringify({ rot: c.rot, target: c.target, halfH: c.halfH }); });
const drag = async (button) => { const was = JSON.parse(await camera()); await page.mouse.move(...at); await page.mouse.down({ button }); await page.mouse.move(at[0] + 50, at[1] + 30, { steps: 4 }); await page.mouse.up({ button }); await wait(60); const now = JSON.parse(await camera()); return { turned: JSON.stringify(was.rot) !== JSON.stringify(now.rot), moved: JSON.stringify(was.target) !== JSON.stringify(now.target) }; };
const left = await drag('left'), right = await drag('right'), middle = await drag('middle');
check('the right button turns it, the middle one moves it and the left one does nothing', right.turned && middle.moved && !middle.turned && !left.turned && !left.moved, JSON.stringify({ left, right, middle }));
const zoomed = JSON.parse(await camera()).halfH;
await page.mouse.wheel({ deltaY: -200 });
await wait(60);
check('and the wheel zooms', JSON.parse(await camera()).halfH < zoomed);
await shot('turned');
s = await tab('Part Studio 1');
check('a Part Studio shows, with its parts by name', s.kind === 'model' && s.size && near(s.size[0], 130) && s.parts.map((p) => p[0]).join() === 'Housing,Finger', JSON.stringify(s));
s = await tab('Sheet');
check('a drawing of a Part Studio shows as a finished sheet', s.kind === 'sheet' && s.svg > 2000, JSON.stringify(s));
await shot('drawing');
s = await tab('Assembly sheet');
check('and so does one of an assembly', s.kind === 'sheet' && s.svg > 2000, JSON.stringify(s));
s = await choose('old plate.coreshape');
check('a .coreshape file shows its part', s.kind === 'model' && s.size && near(s.size[0], 90), JSON.stringify(s));
await put([['bought.schmishape', bought]]);
await press('Escape');
await press('D', 'Shift');
await page.waitForSelector('[data-document="bought.schmishape"]');
s = await choose('bought.schmishape');
check('one with an import shows it, from the file alone', s.kind === 'model' && s.size && near(s.size[0], 33), JSON.stringify(s));
await pictures();
await forget();
await choose(names[0]);
await forget();
await page.evaluate(() => { window.schmishape.documents.patience.preview = 1; });
s = await choose('nested one.schmishape');
check('one that takes too long is given up, in words', /took longer/.test(s.says ?? ''), JSON.stringify(s));
await page.evaluate(() => { window.schmishape.documents.patience.preview = 120000; });
await forget();
for (const n of [names[0], 'nested one.schmishape', 'old plate.coreshape', names[0]]) { await page.click(`[data-document="${n}"]`); await wait(30); }
await page.click('[data-document="gripper.schmishape"]');
s = await shown();
// None is left at all when what it shows was kept.
check('choosing another ends the one before', s.name === 'gripper.schmishape' && s.kind === 'model' && (await page.$$('iframe')).length <= 1, `${s.name} ${(await page.$$('iframe')).length}`);

console.log('What’s kept');
await choose('old plate.coreshape');
const first = await choose('gripper.schmishape');
await choose('old plate.coreshape');
await countFrames();
s = await choose('gripper.schmishape');
check('one looked at before is there without building it', (await frames()) === 0 && JSON.stringify(s) === JSON.stringify(first), `${await frames()} frames`);
await choose('old plate.coreshape');
await forget();
await countFrames();
await page.evaluate(() => { window.__order = []; const say = () => { const p = window.schmishape.documents.preview(), now = p?.item.name !== 'gripper.schmishape' ? null : p.shown ? 'model' : document.querySelector('[data-testid=documents-image]') ? 'picture' : null; if (now && window.__order.at(-1) !== now) window.__order.push(now); if (now !== 'model') setTimeout(say, 4); }; say(); });
await choose('gripper.schmishape');
check('without that its picture stands there until it’s built', (await page.evaluate(() => window.__order.join())) === 'picture,model' && (await frames()) > 0, await page.evaluate(() => window.__order.join()));
check('and then goes', !(await page.$('[data-testid=documents-image]')));
await choose('old plate.coreshape');
// The same file with a longer finger.
const longer = JSON.parse(gripper);
for (const k of Object.keys(longer.entries)) if (k.startsWith('schmishape.document.')) longer.entries[k] = longer.entries[k].replace(/(["\s:[(])50(?=[",\s\])])/g, '$170');
check('(a changed file differs)', JSON.stringify(longer) !== JSON.stringify(parsed));
await put([['gripper.schmishape', JSON.stringify(longer)]]);
await press('Escape'); await press('D', 'Shift');
await page.waitForSelector('[data-document="gripper.schmishape"]');
await wait(200); await pictures();
s = await choose('gripper.schmishape');
check('one that has changed is built again', s.kind === 'model' && JSON.stringify(s.size) !== JSON.stringify(first.size), JSON.stringify([first.size, s.size]));
await choose('old plate.coreshape');
await put([['gripper.schmishape', gripper]]);
// A file of the document that's open has the picture that was taken from the view.
await press('Escape');
await page.waitForFunction(() => { const v = window.schmishape, c = v.tabView.tabCards[v.tabs.activeTabId()]; return c?.picture && !c.old; }, { timeout: 60000, polling: 50 });
await put([['mine.schmishape', await page.evaluate(() => window.schmishape.documentFile())]]);
await countFrames();
await press('D', 'Shift');
await page.waitForSelector('[data-document="mine.schmishape"] img', { timeout: 60000 });
await pictures();
check('a file of what’s open has its picture without building it', (await frames()) === 0, `${await frames()} frames`);
await page.evaluate(async () => (await (await navigator.storage.getDirectory()).getDirectoryHandle('CAD')).removeEntry('mine.schmishape'));

console.log('Files that can’t be shown');
const wrong = JSON.parse(gripper), doc = Object.keys(wrong.entries).find((k) => k.startsWith('schmishape.document.'));
wrong.entries['schmishape.tabs'] = JSON.stringify({ tabs: [{ id: doc.split('.')[2], kind: 'part-studio', name: 'Torn', parent: null }], active: '' });
wrong.entries[doc] = '{"features": [{"type": "nonsense"}], "format": 7}';
await put([['cut.schmishape', gripper.slice(0, 900)], ['newer.schmishape', JSON.stringify({ ...parsed, version: 9 })], ['other.schmishape', '{"a": 1}'], ['torn.schmishape', JSON.stringify(wrong)], ['large.schmishape', 30e6], ['huge.schmishape', 130e6]]);
await press('Escape');
await press('D', 'Shift');
await page.waitForSelector('[data-document="cut.schmishape"]');
check('pictures that were made are there at once', (await page.$$eval('.document', (e) => e.filter((x) => x.querySelector('img')).length)) === 5);
await pictures();
const why = Object.fromEntries(await page.$$eval('.document', (e) => e.map((x) => [x.dataset.document.split('.')[0], x.querySelector('.document-why')?.textContent ?? ''])));
check('each says why on its card', /damaged/.test(why.cut) && /newer/.test(why.newer) && /isn’t a schmishape/.test(why.other) && why.torn.length > 5 && /30 MB/.test(why.large) && /130 MB/.test(why.huge), JSON.stringify(why));
await shot('broken');
s = await choose('cut.schmishape');
check('and in the preview, where it can’t be opened', s.broken && /damaged/.test(s.says) && await page.$eval('[data-testid=documents-open]', (e) => e.disabled), JSON.stringify(s));
await press('Enter');
check('not with Enter either', !!(await page.$('[data-testid=documents]')));
s = await choose('torn.schmishape');
check('a Part Studio the kernel refuses says so', !!s.says && !s.kind, JSON.stringify(s));
s = await choose('huge.schmishape');
check('one that’s too large isn’t read, and can be opened', /too large/.test(s.says) && !s.broken, JSON.stringify(s));
await page.setViewport({ width: 800, height: 560 });
s = await choose('gripper.schmishape');
await wait(200);
await shot('small');
const inside = await page.evaluate(() => { const b = document.querySelector('[data-testid=documents]').getBoundingClientRect(), o = document.querySelector('[data-testid=documents-open]').getBoundingClientRect(), v = document.querySelector('.documents-view').getBoundingClientRect(); return b.left >= 0 && b.bottom <= innerHeight && o.right <= b.right && o.bottom <= b.bottom && v.height > 120; });
check('it all fits a window of 800 by 560', inside);
await page.setViewport({ width: 1440, height: 900 });

console.log('Nothing has changed');
await press('Escape');
await wait(300);
check('its frames are gone', (await page.$$('iframe')).length === 0);
const after = await everything();
check('the open document, the storage and what’s kept are as they were', after === before, after === before ? '' : [...after].findIndex((c, i) => c !== before[i]) + after.slice(0, 200));
check('and its engine wasn’t asked for anything', (await page.evaluate(() => window.__asked)).length === 0, (await page.evaluate(() => window.__asked)).slice(0, 5).join());
check('the main view still draws', await page.evaluate(() => !window.schmishape.view.renderer.gl.isContextLost()));

await does('feature_add', { name: 'Block 2', feature: box(5, 5, 5, [30, 0, 0]) });
await settle(500);
check('both of which would have been noticed', (await everything()) !== before && (await page.evaluate(() => window.__asked)).length > 0);

console.log('Opening one');
const ready = async () => { await page.waitForFunction(() => window.schmishape?.engine && document.querySelector('[data-testid=file-menu]')); await settle(800); };
const tabNames = () => page.evaluate(() => window.schmishape.tabs.tabs().map((x) => x.name));
await press('D', 'Shift');
await page.waitForSelector('[data-document="gripper.schmishape"]');
await choose('gripper.schmishape');
await Promise.all([page.waitForNavigation({ waitUntil: 'networkidle0' }), press('Enter')]);
await ready();
check('Enter opens it', !(await tabNames()).includes('Open one') && (await tabNames()).includes('Gripper'), (await tabNames()).join());
await press('D', 'Shift');
await page.waitForSelector('.document-open');
check('the folder is remembered, and it’s marked as open', (await page.$eval('.document:has(.document-open)', (e) => e.dataset.document)) === 'gripper.schmishape' && (await page.$$('.document-open')).length === 1);
await choose('gripper.schmishape');
await press('Enter');
await wait(400);
check('opening that one again only goes back to it', !(await page.$('[data-testid=documents]')) && (await tabNames()).includes('Gripper'));
await press('D', 'Shift');
await page.click('[data-testid=documents-versions]');
await page.waitForSelector('.document');
await pictures();
check('what was open is kept as a version, and is among the versions', (await list())[0] === 'Before opening gripper.schmishape', (await list()).join());
s = await choose('Before opening gripper.schmishape');
check('which can be looked at', s.kind === 'model' && s.size && near(s.size[0], 35), JSON.stringify(s));
await shot('versions');
await Promise.all([page.waitForNavigation({ waitUntil: 'networkidle0' }), page.click('[data-testid=documents-open]')]);
await ready();
check('and opened', (await tabNames()).includes('Open one'), (await tabNames()).join());
await press('D', 'Shift');
await page.waitForSelector('[data-document="old plate.coreshape"]');
check('then no file is marked as open', !(await page.$('.document-open')));
const spot = await page.$eval('[data-document="old plate.coreshape"]', (e) => { const b = e.getBoundingClientRect(); return [b.left + b.width / 2, b.top + 40]; });
await page.mouse.click(...spot, { count: 2 });
await page.waitForFunction(() => window.schmishape.tabs.tabs().some((x) => x.name === 'old plate'), { timeout: 30000 });
await settle(300);
check('a double-click opens a .coreshape file as a tab', (await tabNames()).includes('Open one'), (await tabNames()).join());

console.log('A folder taken away, and a browser that has none');
await press('D', 'Shift');
await page.waitForSelector('.document');
// The list is read again as it opens. The folder's row stays the same one, or a click on it just then would be lost.
const row = await page.$('[data-testid=documents-folders] .mini');
await settle(900);
check('a folder’s row stays put while the list is read again', await row.evaluate((e) => e.isConnected));
await page.click('[data-testid=documents-folders] .mini');
await page.waitForSelector('[data-testid=documents-nothing]');
check('its files are gone from the list, not from the disk', !(await page.$('.document')) && await page.evaluate(async () => !!(await (await (await navigator.storage.getDirectory()).getDirectoryHandle('CAD')).getFileHandle('gripper.schmishape'))));
await press('Escape');
await page.evaluate(() => { delete Window.prototype.showDirectoryPicker; delete window.showDirectoryPicker; });
await press('D', 'Shift');
await page.waitForSelector('.document');
check('without a way to look into folders it begins with the versions', (await page.$eval('[data-testid=documents-versions]', (e) => e.getAttribute('aria-pressed'))) === 'true');
await page.click('[data-testid=documents-files]');
await wait(150);
check('and says so under Files', (await page.$eval('[data-testid=documents-limits]', (e) => e.textContent)).includes('This browser can’t'));
await shot('no-folders');
await page.keyboard.press('Escape');

console.log('The desktop app’s window as it was before there was a list');
await page.evaluateOnNewDocument((text) => {
  const given = { id: 'one', name: 'gripper.schmishape' };
  window.schmishapeDesktop = { bridge: '', pickOpen: async () => null, pickSave: async () => null, read: async () => new TextEncoder().encode(text), write: async () => { window.__wrote = true; }, document: async () => given, setDocument: async () => {}, onOpen: async () => {} };
}, gripper);
await page.reload({ waitUntil: 'networkidle0' });
await ready();
await press('D', 'Shift');
await page.waitForSelector('.document');
await pictures();
check('it lists the open file, with its picture', (await list()).join() === 'gripper.schmishape' && !!(await page.$('.document img')) && !!(await page.$('.document-open')));
check('and says what the rest needs', (await page.$eval('[data-testid=documents-limits]', (e) => e.textContent)).includes('needs the new desktop package') && !(await page.$('[data-testid=documents-folders]')));
s = await choose('gripper.schmishape');
check('it can be previewed, and shown in no folder', s.kind === 'model' && !(await page.$('[data-testid=documents-show]')), JSON.stringify(s));
await shot('old-package');
await page.click('[data-testid=documents-versions]');
await page.waitForSelector('[data-document^="Before"]');
check('and has the versions', (await list()).length >= 2 && !(await page.evaluate(() => window.__wrote)));

await page.click('[data-testid=documents-files]');
await page.waitForSelector('.document img');
/** How bright a picture's corner is, from 0 to 255. */
const corner = (src) => page.evaluate(async (src) => { const i = new Image(); i.src = src; await i.decode(); const g = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d'); g.drawImage(i, 2, 2, 1, 1, 0, 0, 1, 1); return g.getImageData(0, 0, 1, 1).data[1]; }, src);
const pictureCorner = async () => corner(await page.$eval('.document img', (e) => e.src));
const inLight = await pictureCorner();
await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'dark' }]);
await wait(300);
await pictures();
await choose('gripper.schmishape');
check('going dark, the cards get dark pictures', inLight > 225 && (await pictureCorner()) < 80, `${inLight}, ${await pictureCorner()}`);
const stageAt = await page.$eval('.documents-view', (e) => { const b = e.getBoundingClientRect(); return { x: b.left + 8, y: b.bottom - 12, width: 4, height: 4 }; });
const ground = await corner(`data:image/png;base64,${await page.screenshot({ clip: stageAt, encoding: 'base64' })}`);
check('and so does the preview', ground < 80, `${ground}`);
await shot('dark');
await t.done();
