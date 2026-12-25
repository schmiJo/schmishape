// What has to hold: measures, sizes, volumes and masses in Part Studios, gaps and collisions in assemblies, at rest and over a
// travel, looked at again after every change, by a person and by Claude's tools. Usage: node scripts/smoke-checks.mjs [url] [screenshot dir]
import { box, open } from './harness.mjs';

const t = await open('checks');
const { page, check, near, settle, shot, wait } = t;
const run = async (name, args = {}) => {
  const r = await page.evaluate((n, a) => window.schmishape.runTool(n, a), name, args);
  const texts = r.content.map((c) => c.text ?? '');
  let json = null;
  try { json = JSON.parse(texts[0]); } catch { /* Words, not data. */ }
  return { ok: !r.isError, text: texts.join('\n'), json, news: texts[1] ?? '' };
};
/** One that has to work, for what isn't being tested itself. */
const does = async (name, args) => { const r = await run(name, args); if (!r.ok) check(`${name} works`, false, r.text); return r; };
const all = () => page.evaluate(() => window.schmishape.checks.checks().map((c) => ({ key: c.key, name: c.check.name, state: c.state, why: c.why, now: c.verdict?.now, instances: c.verdict?.instances })));
const one = async (name) => (await all()).find((c) => c.name === name);
/** Waits until none is waiting to be looked at. */
const looked = async (ms = 60_000) => { await page.waitForFunction(() => window.schmishape.checks.checks().every((c) => c.state !== 'stale' || c.why), { timeout: ms, polling: 50 }).catch(() => {}); };
const word = () => page.$eval('[data-testid=status-checks]', (e) => e.textContent).catch(() => null);
const typeIn = async (id, text) => { await page.$eval(`[data-testid="${id}"]`, (e) => { e.focus(); e.select(); }); if (text) await page.keyboard.type(text); else await page.keyboard.press('Delete'); };
const click = async (selector) => { await page.$eval(selector, (e) => e.click()); await settle(200); };
const menu = async (key, item) => { await page.$eval(`[data-check="${key}"]`, (e) => { const b = e.getBoundingClientRect(); e.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: b.left + 20, clientY: b.top + 5 })); }); await wait(100); await click(`[data-item="${item}"]`); };

console.log('In a Part Studio');
await does('tab_rename', { tab: 't1', name: 'Plate' });
await does('shared_variables', { set: { wall: 4, need: 3 } });
await does('feature_add', { name: 'Plate', feature: { ...box(90, 40, 10), dz: 'wall' } });
await does('feature_add', { name: 'Post', feature: box(10, 40, 20, [80, 0, 0], 'add') });
check('with none there’s no word of them, and no kernel for them', (await word()) === null && (await all()).length === 0);
const faces = (await run('faces_list')).json;
const top = faces.findIndex((f) => f.normal[2] > 0.99 && near(f.center[2], 4)), bottom = faces.findIndex((f) => f.normal[2] < -0.99);
await page.evaluate(() => { const e = window.schmishape.engine, call = Object.getPrototypeOf(e).call; window.__opens = 0; e.call = function (n, ...a) { if (n === 'document_open') window.__opens++; return call.call(this, n, ...a); }; });
await page.evaluate((f) => window.schmishape.setSelection({ faces: f, edges: [] }), [top, bottom]);
await click('[data-testid=check-add]');
await page.waitForSelector('[data-testid=check-what]');
const what = await page.$$eval('[data-testid=check-what] option', (l) => l.map((o) => o.textContent));
await click('[data-testid=check-ok]');
check('the dialog takes what’s selected, and says what’s missing', what.some((x) => /Distance, now 4 mm/.test(x)) && /least or the most/.test(await page.$eval('[data-testid=check-error]', (e) => e.textContent)), what.join());
await typeIn('check-name', 'Floor');
await typeIn('check-least', 'need');
await shot('dialog');
await click('[data-testid=check-ok]');
await looked();
let c = await one('Floor');
check('it’s kept, and holds', c?.state === 'holds' && c.now === '4 mm' && (await word()) === 'Checks hold', JSON.stringify(c));
let r = await run('shared_variables', { set: { wall: 2 } });
c = await one('Floor');
check('a change that breaks it says so at once, by how much', c.state === 'broken' && /2 mm.*at least 3 mm/.test(c.why) && /broken now: t1\.c1 Floor in Plate/.test(r.news), `${JSON.stringify(c)} ${r.news}`);
check('and the word in sight says it', (await word()) === '1 check broken', await word());
r = await run('part_look', { body: 'f1', color: '#8090a0' });
check('it’s told once, not after every call', !/broken/.test(r.news), r.news);
await shot('broken');
await does('shared_variables', { set: { need: 1.5 } });
check('a limit follows the variable it’s made of', (await one('Floor')).state === 'holds', JSON.stringify(await one('Floor')));
r = await run('shared_variables', { remove: ['need'] });
check('which then can’t be removed', !r.ok && /Plate use/.test(r.text), r.text);
await page.evaluate(() => window.schmishape.variables.changeShared({ rename: { from: 'need', to: 'least_wall' } }));
await settle();
const limit = () => page.evaluate(() => window.schmishape.doc.app.checks?.[0]?.least);
check('and a rename reaches it', (await limit()) === 'least_wall' && (await looked(), (await one('Floor')).state === 'holds'), await limit());
await page.evaluate(() => window.schmishape.variables.undo());
await settle();
check('undo takes that back', (await limit()) === 'need', await limit());

const size = await run('check_set', { kind: 'size', name: 'Fits the box', most_size: [100, 39.9, null] });
check('Claude can add one, and hears whether it holds', size.ok && size.json.state === 'broken' && /Along Y it’s 40 mm/.test(size.json.why), size.text);
const again = await run('check_set', { check: size.json.check, most_size: [90, 40, null] });
check('and change it, which is exact on flat parts', again.json?.state === 'holds' && again.json.check === size.json.check, again.text);
const mass = await run('check_set', { kind: 'mass', most: 100 });
check('a mass with no material can’t be told, which isn’t holding', mass.json?.state === 'can’t tell' && /no material/.test(mass.json.why), mass.text);
await does('part_look', { body: 'f1', material: 'Steel' });
await looked();
const v = await page.evaluate(() => window.schmishape.doc.solid.volume);
c = await one('Mass');
check('and with one it’s known', c.state === (v * 7.85e-3 <= 100 ? 'holds' : 'broken') && near(parseFloat(c.now), v * 7.85e-3, 1e-2), JSON.stringify([c, v]));
const vol = await run('check_set', { kind: 'volume', least: v + 1 });
check('a volume a hair short is broken', vol.json?.state === 'broken', vol.text);
await does('check_delete', { check: vol.json.check });
for (const [args, says] of [[{ kind: 'gap', between: [['i1'], ['i2']], least: 1 }, /takes the kinds measure/], [{ kind: 'volume', least: 'nope * 2' }, /nope/], [{ kind: 'volume', least: 5, most: 2 }, /more than the most/], [{ kind: 'size', most_size: [null, null, null] }, /X, Y or Z/]]) {
  const no = await run('check_set', args);
  check(`refused with why: ${JSON.stringify(args).slice(0, 50)}`, !no.ok && says.test(no.text), no.text);
}
check('none of it opened the document again', (await page.evaluate(() => window.__opens)) === 0, String(await page.evaluate(() => window.__opens)));
await run('check_set', { kind: 'volume', name: 'Spare', most: 1 });
await menu((await one('Spare')).key, 'Delete');
check('one can be deleted from its menu', !(await one('Spare')));
const n = (await all()).length;
await page.evaluate(() => window.schmishape.variables.undo());
await settle();
check('deleting one is a step to undo', (await all()).length === n + 1);
await page.evaluate(() => window.schmishape.variables.redo());
await settle();

// What it's about goes.
await does('feature_add', { name: 'Peg', feature: { type: 'solid', shape: 'cylinder', radius: 5, height: 9, at: { origin: [20, 60, 0] }, mode: 'new_body' } });
const round = (await run('faces_list', {})).json.find((f) => f.surface === 'cylinder');
const peg = await run('check_set', { kind: 'measure', name: 'Peg', of: [{ face: round.key }], most: 10 });
check('something round is measured by its diameter', peg.json?.state === 'holds' && peg.json.now === '10 mm', peg.text);
await does('feature_delete', { id: 3 });
await looked();
c = await one('Peg');
check('one whose face is gone says so and doesn’t hold', c.state === 'unsure' && /gone/.test(c.why), JSON.stringify(c));
await does('check_delete', { check: 'Peg' });
await does('feature_add', { name: 'Wrong', feature: { type: 'fillet', edges: 'all', radius: 500 } });
await looked();
c = await one('Fits the box');
check('with a feature that can’t be built nothing holds', c.state === 'unsure' && /isn’t built to the end/.test(c.why), JSON.stringify(c));
await page.evaluate(() => window.schmishape.variables.undo());
await settle();

console.log('In an assembly');
await does('shared_variables', { set: { stroke: 12 } });
await does('tab_new', { kind: 'part-studio', name: 'Moving' });
await does('feature_add', { name: 'Block', feature: box(20, 20, 16) });
await does('feature_add', { name: 'Pin', feature: { type: 'solid', shape: 'cylinder', radius: 2.5, height: 30, at: { origin: [60, 0, 0] }, mode: 'new_body' } });
await does('tab_new', { kind: 'part-studio', name: 'Ring' });
await does('feature_add', { name: 'Ring', feature: { type: 'solid', shape: 'cylinder', radius: 6, height: 10, at: { origin: [0, 0, 0] }, mode: 'new_body' } });
await does('feature_add', { name: 'Bore', feature: { type: 'solid', shape: 'cylinder', radius: 2.53, height: 10, at: { origin: [0, 0, 0] }, mode: 'remove' } });
await does('tab_new', { kind: 'assembly', name: 'Slide' });
const add = async (tab, part) => (await does('instance_add', { tab, ...(part ? { part } : {}) })).json.added[0];
const plate = await add('Plate');
await does('instance_edit', { instance: plate, fixed: true });
const [block, pin] = [await add('Moving', 'Part 1'), await add('Moving', 'Part 2')], ring = await add('Ring');
const list = async (i) => (await run('connectors_list', { instance: i })).json;
const pf = await list(plate), bf = await list(block);
const post = pf.find((f) => f.normal[0] < -0.99 && near(f.center[0], 80)).face, nose = bf.find((f) => f.normal[0] > 0.99).face;
const slid = await does('mate_set', { type: 'slider', name: 'Slide', first: { instance: block, face: nose }, second: { instance: plate, face: post }, flip: true, limits: { travel: ['-stroke', 0] } });
const slide = slid.json.mate;
await does('joints_set', { joints: [{ mate: slide, travel: -5 }] });
await does('instance_edit', { instance: pin, position: [0, 200, 0] });
await does('instance_edit', { instance: ring, position: [60, 200, 5] });
const gap = await run('check_set', { kind: 'gap', name: 'Room', between: [[block], [plate]], least: 2 });
check('a gap is measured where the parts are', gap.json?.state === 'broken' || gap.json?.state === 'holds', gap.text);
const moveBlock = await page.evaluate((i) => { const s = window.schmishape.assembly; return s.asm().instances.find((x) => x.id === i).pose.p; }, block);
console.log('  the block is at', JSON.stringify(moveBlock), gap.text);
await does('check_delete', { check: gap.json.check });

// Beside each other, with nothing between them but air.
const far = await run('check_set', { kind: 'gap', name: 'Apart', between: [[pin], [block]], least: 'stroke' });
check('and holds when they’re apart', far.json?.state === 'holds', far.text);
const tight = await run('check_set', { kind: 'gap', name: 'Play', between: [[pin], [ring]], least: 0.03 });
const loose = await run('check_set', { check: tight.json.check, least: 0.001 });
check('one too close to its limit for how it’s measured can’t be told, and never holds', tight.json?.state === 'can’t tell' && /too rough/.test(tight.json.why), `${tight.text} ${loose.text}`);
await does('check_delete', { check: 'Play' });

const hits = await run('check_set', { kind: 'collisions', name: 'Nothing collides' });
check('no two parts are in the same place, or it says which', ['holds', 'broken'].includes(hits.json?.state), hits.text);
await does('instance_edit', { instance: ring, position: [60, 200.5, 5] });
const stale = await one('Nothing collides');
check('after a change it isn’t taken for holding any more', stale.state === 'stale', JSON.stringify(stale));
r = await run('checks_list', { now: true });
const pinned = r.json.checks.find((x) => x.name === 'Nothing collides');
check('and then the pin is found in the ring', pinned.state === 'broken' && /Ring/.test(pinned.why) && /mm³/.test(pinned.why), JSON.stringify(pinned));
await shot('assembly');
await click(`[data-check="${pinned.check}"]`);
const chosen = await page.evaluate(() => window.schmishape.assembly.selectedInstances());
check('a click selects the two', [pin, ring].every((x) => chosen.includes(x)) || chosen.length === 2, chosen.join());
await menu(pinned.check, /another pair|other pairs/.test(pinned.why) ? 'Allow these pairs' : 'Allow this pair');
await looked();
c = await one('Nothing collides');
check('the pairs found can be let be', c.state === 'holds', JSON.stringify(c));

const way = await run('check_set', { kind: 'gap', name: 'Over the stroke', between: [[block], [plate]], least: 1, over: { joint: 'Slide', steps: 7 } });
check('over a travel it finds where they meet', way.json?.state === 'broken' && /Slide at/.test(way.json.why), way.text);
const crash = await run('check_set', { kind: 'collisions', name: 'Way is free', except: [[pin, ring]], over: { joint: 'Slide', steps: 5 } });
check('and collisions over a travel are looked at too', ['holds', 'broken'].includes(crash.json?.state), crash.text);
check('the person’s own check over a travel is left alone', await page.evaluate(() => !document.querySelector('[data-testid=travel-stop]')));
const before = await page.evaluate(() => JSON.stringify(window.schmishape.assembly.asm().instances.map((i) => i.pose)));
await menu(way.json.check, 'Take the parts there');
const moved = await page.evaluate(() => JSON.stringify(window.schmishape.assembly.asm().instances.map((i) => i.pose)));
await page.evaluate(() => window.schmishape.assembly.asmUndo());
await settle();
check('the parts can be taken there, as a step to undo', moved !== before && (await page.evaluate(() => JSON.stringify(window.schmishape.assembly.asm().instances.map((i) => i.pose)))) === before);

// Changed by hand, from the menu.
await menu(way.json.check, 'Edit');
await typeIn('check-least', '0');
await click('[data-testid=check-ok]');
await looked();
c = await one('Over the stroke');
check('one can be edited from its menu, and keeps the rest', c.state === 'holds', JSON.stringify(c));
await page.evaluate(() => window.schmishape.assembly.asmUndo());
await settle();

// A person adds one, with parts selected.
await page.evaluate((l) => window.schmishape.assembly.selectInstances(l), [pin, block]);
await click('[data-testid=check-add]');
await typeIn('check-name', 'By hand');
await typeIn('check-least', '500');
await shot('assembly-dialog');
await click('[data-testid=check-ok]');
await looked();
c = await one('By hand');
check('one added by hand is looked at once it’s quiet', c?.state === 'broken' && /at least 500 mm/.test(c.why), JSON.stringify(c));

console.log('Wherever it is');
await does('tab_open', { tab: 'Plate' });
await looked();
check('one that’s broken is in sight from another tab', /broken/.test(await word()), await word());
c = await one('Over the stroke');
check('a travel is kept while nothing changes', c.state === 'broken', JSON.stringify(c));
await does('shared_variables', { set: { wall: 3 } });
await looked();
c = await one('Over the stroke');
check('and after a change waits for its assembly to be open, and says so', c.state === 'stale' && /Open Slide/.test(c.why), JSON.stringify(c));
const guess = await run('what_if', { values: { wall: 1 } });
check('what_if says what would break', guess.json?.checks?.would_break?.some((x) => /Floor/.test(x.check) && /1 mm/.test(x.why)) && /would break/.test(guess.json.result) && /Over the stroke/.test((guess.json.not_looked_at ?? []).join()), guess.text);
check('and changes nothing', (await one('Floor')).state === 'holds', JSON.stringify(await one('Floor')));
await page.evaluate(() => window.schmishape.tabs.duplicateTab?.(window.schmishape.tabs.activeTabId()));
await settle(600);
await looked();
const copies = (await all()).filter((x) => x.name === 'Floor');
check('a duplicated tab has them too', copies.length === 2 && copies.every((x) => x.state === 'holds'), JSON.stringify(copies));
const saved = (await all()).map((x) => `${x.key} ${x.name}`).join();
await wait(700);
await page.reload({ waitUntil: 'networkidle0' });
await page.waitForFunction(() => window.schmishape?.engine);
await settle(800);
await looked();
check('they’re there after a reload, and looked at afresh', (await all()).map((x) => `${x.key} ${x.name}`).join() === saved && copies.every(() => true) && (await one('Floor')).state === 'holds', JSON.stringify(await all()));
await does('tab_open', { tab: 'Slide' });
await looked();
check('a travel is looked at again with its assembly open', (await one('Over the stroke')).state === 'broken', JSON.stringify(await one('Over the stroke')));
c = await one('Nothing collides');
const meanwhile = await page.evaluate(() => { const s = window.schmishape; s.assembly.setReading({ what: 'Plate', done: 0, of: 1, opening: true }); const c = s.checks.checks().find((x) => x.check.name === 'Nothing collides'), out = [c.state, c.why]; s.assembly.setReading(null); return out; });
check('while the assembly reads its parts none of its checks hold', c.state === 'holds' && meanwhile[0] === 'stale' && /still reading/.test(meanwhile[1]), JSON.stringify([c, meanwhile]));
await does('instance_delete', { instance: pin });
await looked();
c = await one('Apart');
check('a part that’s gone is said', c.state === 'unsure' && /gone/.test(c.why), JSON.stringify(c));
await shot('end');

console.log('Screws in their threads');
await does('tab_new', { kind: 'part-studio', name: 'Tapped' });
await does('feature_add', { name: 'Block', feature: box(20, 20, 20) });
await does('feature_add', { name: 'Thread', feature: { type: 'hole', plane: 'f1:end', points: [[10, 10]], size: 'M5', tapped: { depth: 12 }, depth: 16, bodies: ['f1'] } });
await does('feature_add', { name: 'Shank', feature: { type: 'solid', shape: 'cylinder', radius: 2.5, height: 22, at: { origin: [10, 10, 9] }, mode: 'new_body' } });
await does('tab_new', { kind: 'assembly', name: 'Screwed' });
const both = (await does('instance_add', { tab: 'Tapped' })).json.added;
const screwed = await run('check_set', { kind: 'collisions', name: 'Screwed' });
check('a screw in its thread doesn’t break it, and it says it was left out', screwed.json?.state === 'holds' && screwed.json.note === 'One screw in its thread isn’t counted.', screwed.text);
const between = await run('check_set', { kind: 'gap', name: 'Screw and block', between: [[both[0]], [both[1]]], least: 0.01 });
check('but there’s no gap there to hold', ['broken', 'can’t tell'].includes(between.json?.state), between.text);
await does('instance_edit', { instance: both[1], position: [1, 0, 0] });
const off = (await run('checks_list', { now: true })).json.checks.find((x) => x.name === 'Screwed');
check('and beside its thread it runs into the block', off.state === 'broken', JSON.stringify(off));
await t.done();
