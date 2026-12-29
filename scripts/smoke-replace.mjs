// Another part in an instance's place: what holds it stays, where it's certain which face or edge of the new part it is,
// and anything else asks for a new place and is never guessed. By Claude, and from the right-click menus.
// Usage: node scripts/smoke-replace.mjs [url] [screenshot dir]
import { box, open } from './harness.mjs';

const t = await open('replace');
const { page, check, near, settle, shot } = t;
const call = async (name, args = {}) => {
  const r = await page.evaluate((n, a) => window.schmishape.runTool(n, a), name, args);
  const text = r.content.map((c) => c.text ?? '').join('\n');
  let json = null;
  try { json = JSON.parse(r.content[0]?.text); } catch { /* Plain words. */ }
  await settle(100);
  return { ok: !r.isError, text, json };
};
const does = async (name, args) => { const r = await call(name, args); if (!r.ok) check(`${name} works`, false, r.text.slice(0, 400)); return r.json; };
const faces = (instance) => does('connectors_list', { instance });
const upper = async (instance) => (await faces(instance)).find((f) => f.surface === 'plane' && f.normal[2] > 0.9).face;
const now = () => page.evaluate(() => { const a = window.schmishape.assembly, d = JSON.parse(JSON.stringify(a.asm())); return { ...d, names: Object.fromEntries(d.instances.map((i) => [i.id, a.instanceName(i)])), failed: Object.fromEntries(a.mateFailures()) }; });
const at = (d, id) => d.instances.find((i) => i.id === id).pose.p;
const tabNamed = (name) => page.evaluate((n) => window.schmishape.tabs.tabs().find((x) => x.name === n).id, name);
const edit = (id, feature) => page.evaluate((id, feature) => window.schmishape.mutate('feature_edit', { id, feature }), id, feature);
const drill = (points, diameter = 6) => ({ type: 'hole', plane: 'f1:end', points, diameter, end: 'through_all' });

console.log('A plate with two pins, and other plates for it');
await does('feature_add', { name: 'Slab', feature: box(80, 40, 10) });
await does('feature_add', { name: 'Holes', feature: drill([[15, 20], [60, 20]]) });
await does('feature_add', { name: 'Notch', feature: { ...box(10, 10, 10, [70, 30, 0], 'remove'), bodies: ['f1'] } });
await does('tab_rename', { tab: 't1', name: 'Plate' });
// A copy with a hole moved, as a next version is made.
await page.evaluate(() => window.schmishape.tabs.duplicateTab('t1'));
await settle(500);
const copy = await page.evaluate(() => window.schmishape.tabs.tabs().filter((x) => x.kind === 'part-studio').at(-1).id);
await does('tab_rename', { tab: copy, name: 'Plate 2' });
await does('tab_open', { tab: 'Plate 2' });
await edit(2, drill([[15, 20], [50, 25]]));
// One made apart, whose features happen to have the same numbers, with one hole where the first plate has one.
await does('tab_new', { kind: 'part-studio', name: 'Other' });
await does('feature_add', { name: 'Block', feature: box(100, 60, 10) });
await does('feature_add', { name: 'Drilled', feature: drill([[15, 20], [90, 50]]) });
await does('tab_new', { kind: 'part-studio', name: 'Pin' });
await does('feature_add', { feature: { type: 'solid', shape: 'cylinder', radius: 3, height: 30, mode: 'new_body' } });
await does('tab_new', { kind: 'assembly', name: 'Asm' });
for (const tab of ['Plate', 'Pin', 'Pin', 'Pin']) await does('instance_add', { tab });
let d = await now();
const [plate, one, two, loose] = d.instances.map((i) => i.id);
await does('instance_edit', { instance: plate, fixed: true, name: 'Carrier' });
const bottom = (await faces(one)).find((f) => f.surface === 'plane' && f.normal[2] < -0.9).face, top = await upper(plate);
await does('mate_set', { type: 'revolute', name: 'Left', flip: false, first: { instance: one, face: bottom }, second: { instance: plate, face: top, near: [15, 20, 10] } });
await does('mate_set', { type: 'revolute', name: 'Right', flip: false, first: { instance: two, face: bottom }, second: { instance: plate, face: top, near: [60, 20, 10] } });
d = await now();
const [left, right] = d.mates.map((m) => m.id);
check('the pins stand in their holes', near(at(d, one)[0], 15) && near(at(d, two)[0], 60) && !Object.keys(d.failed).length, JSON.stringify([d.instances.map((i) => i.pose.p), d.failed]));
await does('relation_set', { type: 'gear', first: left, second: right, ratio: 2 });
await does('position_save', { name: 'Start' });
await does('instance_edit', { instance: loose, position: [15, 100, 0] });
await does('group_add', { instances: [plate, loose] });
await does('pattern_set', { instances: [loose], type: 'linear', axis: { instance: plate, face: top, near: [60, 20, 10] }, spacing: 20, count: 2 });
const before = await now();
const kept = (x) => JSON.stringify([x.mates.map((m) => [m.id, m.name, m.type, m.a, m.b, m.flip]), (x.relations ?? []).map((r) => [r.id, r.first, r.second, r.ratio]), (x.groups ?? []).map((g) => [g.id, Object.keys(g.poses ?? {}).sort()]), (x.patterns ?? []).map((p) => [p.id, p.of, p.count]), (x.positions ?? []).map((p) => p.name)]);

console.log('By its next version');
let r = await call('instance_replace', { instance: 'Carrier', with: { tab: 'Plate 2' } });
d = await now();
check('the instance is the same one, with its name and place, and the new part', r.ok && r.json.replaced.length === 1 && d.instances[0].id === plate && d.instances[0].tab === copy && d.names[plate] === 'Carrier' && d.instances[0].fixed && at(d, plate).every((v) => near(v, 0)), r.text);
check('its mates, relation, group, pattern and position stay', kept(d) === kept(before) && d.relations.length === 1 && d.groups.length === 1 && d.patterns.length === 1 && d.positions.length === 1, kept(d));
check('each pin is in its own hole, where that is on the new one', near(at(d, one)[0], 15) && near(at(d, two)[0], 50) && near(at(d, two)[1], 25) && !Object.keys(d.failed).length, JSON.stringify([at(d, one), at(d, two), d.failed]));
check('and nothing is asked for', !r.json?.need_a_new_place && !!r.json?.kept, r.text);
await call('undo');
d = await now();
check('one undo puts the old one back', d.instances[0].tab === 't1' && near(at(d, two)[0], 60) && kept(d) === kept(before));

console.log('By one that was made apart');
r = await call('instance_replace', { instance: plate, with: { tab: 'Other', part: 'Part 1' } });
d = await now();
const asked = (r.json?.need_a_new_place ?? []).map((x) => x.id);
check('a hole at the very same place is taken for the same', !d.failed[left] && near(at(d, one)[0], 15) && !asked.includes(left), JSON.stringify([d.failed, r.text]));
check('one that isn’t there asks for a new place, though its face has the same name', asked.includes(right) && !!d.failed[right] && near(at(d, two)[0], 60), JSON.stringify([d.failed, at(d, two), asked]));
check('so does the pattern’s direction, and nothing else', asked.length === 2 && asked.includes(before.patterns[0].id), r.text);
check('all of it is still there', kept(d) === kept(before), kept(d));
await shot('asks');
await does('mate_set', { id: right, second: { instance: plate, face: await upper(plate), near: [90, 50, 10] } });
d = await now();
check('given one, it holds again', !d.failed[right] && near(at(d, two)[0], 90) && near(at(d, two)[1], 50), JSON.stringify([d.failed, at(d, two)]));
await call('undo');
r = await call('instance_replace', { instance: plate, with: { tab: 'Plate' } });
d = await now();
check('back to the part it was picked on, everything is certain again', !Object.keys(d.failed).length && !r.json?.need_a_new_place && near(at(d, two)[0], 60), JSON.stringify([d.failed, r.text]));
await call('undo', { steps: 2 });
d = await now();
check('undone to the start', d.instances[0].tab === 't1' && !Object.keys(d.failed).length, JSON.stringify(d.failed));

console.log('What can’t be');
r = await call('instance_replace', { instance: plate, with: { tab: 'Plate' } });
check('by itself', !r.ok && /already/.test(r.text), r.text);
r = await call('instance_replace', { instance: plate, with: { tab: 'Asm' } });
check('by an assembly', !r.ok && /Part Studio/.test(r.text), r.text);
r = await call('instance_replace', { instance: plate, with: { tab: 'Other', part: 'Lid' } });
check('by a part there isn’t, with those there are', !r.ok && /Part 1/.test(r.text), r.text);

console.log('All of them, from the menu');
const items = () => page.$$eval('.menu [data-item]', (l) => l.map((e) => e.dataset.item));
await page.$eval(`[data-instance="${one}"]`, (e) => { const b = e.getBoundingClientRect(); e.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: b.left + 40, clientY: b.top + 8 })); });
await page.waitForSelector('.menu [data-item]');
check('the list’s menu has it', (await items()).includes('Replace with…'), (await items()).join());
await page.keyboard.press('Escape');
await t.fit();
// The one that stands free.
const spot = await t.toScreen(15, 100, 5);
await page.mouse.move(...spot);
await t.wait(200);
await page.mouse.click(...spot, { button: 'right' });
await page.waitForSelector('.menu [data-item]');
check('and so has the view’s', (await items()).includes('Replace with…'), (await items()).join());
await shot('menu');
await page.evaluate(() => [...document.querySelectorAll('.menu [data-item]')].find((e) => e.dataset.item === 'Replace with…').click());
await page.waitForFunction(() => document.querySelectorAll('[data-testid=insert-dialog] [data-studio]').length >= 4, { timeout: 30000 });
await settle(300);
const dialog = () => page.$eval('[data-testid=insert-dialog]', (e) => e.textContent);
check('the list says what it replaces, and has parts only', /Replace Pin/.test(await dialog()) && !/Asm/.test(await dialog()) && !/standard part/.test(await dialog()), await dialog());
check('the part it is can’t be picked', await page.$eval(`[data-studio="${await tabNamed('Pin')}"] [data-part-body]`, (e) => e.disabled));
await shot('dialog');
await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'dark' }]);
await shot('dialog-dark');
await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'light' }]);
await page.evaluate(() => [...document.querySelectorAll('[data-testid=replace-which] button')].find((e) => /All 3/.test(e.textContent)).click());
await page.$eval(`[data-studio="${await tabNamed('Other')}"] [data-part-body]`, (e) => e.click());
await page.waitForFunction(() => !document.querySelector('[data-testid=insert-dialog]'), { timeout: 20000 });
await settle(300);
d = await now();
const other = await tabNamed('Other');
check('all three are the new part, numbered apart', [one, two, loose].every((i) => d.instances.find((x) => x.id === i).tab === other) && new Set([one, two, loose].map((i) => d.names[i])).size === 3, JSON.stringify(d.names));
const toast = await page.$$eval('.toast', (l) => l.map((e) => e.textContent).join(' '));
check('the person is told which mates to pick a place for', /Left/.test(toast) && /Right/.test(toast), toast);
check('and both are failed, not guessed', !!d.failed[left] && !!d.failed[right], JSON.stringify(d.failed));
await shot('all-replaced');
await page.keyboard.down('Control'); await page.keyboard.press('z'); await page.keyboard.up('Control');
await settle(500);
d = await now();
check('one Ctrl Z takes all of it back', kept(d) === kept(before) && !Object.keys(d.failed).length && [one, two].every((i) => d.names[i].startsWith('Pin')), JSON.stringify([d.names, d.failed]));
await page.keyboard.press('i');
await settle(800);
check('Insert is still Insert after that', /Insert parts/.test(await dialog()) && /standard part/.test(await dialog()), await dialog());

await t.done();
