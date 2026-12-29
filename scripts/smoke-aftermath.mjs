// What a change of the parts does to an assembly that nobody asked for: parts that come to run into each other, standard
// parts that keep a size which no longer fits, and mates that lose their place, told to Claude before and after and to the
// person in a short notice. And a standard part put in where something's in the way.
// Usage: node scripts/smoke-aftermath.mjs [url] [screenshot dir]
import { box, open } from './harness.mjs';

const t = await open('aftermath');
const { page, check, near, settle, shot, wait } = t;
/** What a tool answers, block by block: a list and what it did come one after the other. */
const call = async (name, args = {}) => {
  const r = await page.evaluate((n, a) => window.schmishape.runTool(n, a), name, args);
  const blocks = r.content.map((c) => { try { return JSON.parse(c.text); } catch { return c.text; } });
  return { ok: !r.isError, blocks, json: blocks[0], text: r.content.map((c) => c.text ?? '').join('\n'), did: blocks.find((b) => b?.what_it_did || b?.not_looked_at) ?? null };
};
const does = async (name, args) => { const r = await call(name, args); if (!r.ok) check(`${name} works`, false, r.text.slice(0, 400)); await settle(100); return r.json; };
const faces = (instance) => does('connectors_list', { instance });
const flat = async (instance, axis, way = 1) => { const all = (await faces(instance)).filter((f) => f.surface === 'plane' && f.normal[axis] * way > 0.99); return all.sort((a, b) => way * (b.center[axis] - a.center[axis]))[0].face; };
const toasts = () => page.$$eval('.toast', (l) => l.map((e) => e.textContent));
const noToasts = () => page.waitForFunction(() => !document.querySelector('.toast'), { timeout: 20000 });
const drop = (points, more) => ({ type: 'hole', plane: 'f1:end', points, end: 'through_all', ...more });

console.log('A bearing in a seat, and an arm that reaches for a wall');
await does('shared_variables', { set: { bore: 22, reach: 100 } });
await does('feature_add', { name: 'Housing', feature: box(60, 60, 20) });
await does('feature_add', { name: 'Seat', feature: drop([[30, 30]], { style: 'counterbore', diameter: 12, cbore_diameter: 'bore', cbore_depth: 7 }) });
await does('tab_rename', { tab: 't1', name: 'Housing' });
await does('tab_new', { kind: 'part-studio', name: 'Bar' });
await does('feature_add', { feature: box('reach', 10, 10) });
await does('tab_new', { kind: 'part-studio', name: 'Wall' });
await does('feature_add', { feature: box(10, 3, 10, [112, 0, 0]) });
await does('tab_new', { kind: 'part-studio', name: 'Block' });
await does('feature_add', { feature: box(4, 4, 4) });
await does('tab_new', { kind: 'assembly', name: 'All' });
for (const tab of ['Housing', 'Bar', 'Wall']) await does('instance_add', { tab });
const [housing, bar, wall] = (await does('assembly_show')).instances.map((i) => i.id);
await does('instance_edit', { instance: housing, fixed: true, position: [0, -200, 0] });
for (const i of [bar, wall]) await does('instance_edit', { instance: i, fixed: true });
const seat = (await faces(housing)).find((f) => f.surface === 'cylinder' && near(f.radius, 11)).face;
const bearing = (await call('standard_part_add', { kind: 'bearing', instance: housing, face: seat })).json;
check('the bearing goes in, and nothing is said to be in its way', bearing.part.includes('608') && !bearing.runs_into && !bearing.side, JSON.stringify(bearing));
const blocks = [];
for (let n = 0; n < 8; n++) blocks.push((await does('instance_add', { tab: 'Block' })).added[0]);
await does('mate_set', { type: 'fastened', flip: false, first: { instance: blocks[0], face: await flat(blocks[0], 0, -1) }, second: { instance: bar, face: await flat(bar, 0) } });
for (const [n, i] of blocks.slice(1).entries()) await does('instance_edit', { instance: i, position: [90, 40 + 8 * n, 0] });
await does('group_add', { instances: blocks });
await t.fit();
await wait(1500);
await noToasts();

console.log('Asked beforehand');
const all = (r) => r.assemblies.find((a) => a.tab === 'All');
let w = await does('what_if', { values: { reach: 120 } }), a = all(w);
const hit = a.would_run_into_each_other?.[0];
check('what_if names the pair that would come to run into each other, and by how much', a.would_run_into_each_other?.length === 1 && [hit.a, hit.b].some((x) => x.startsWith(`${bar} `)) && [hit.a, hit.b].some((x) => x.startsWith(`${wall} `)) && near(hit.volume, 240), JSON.stringify(a.would_run_into_each_other));
check('and says so first', /^1 pair of parts would run into each other\. Nothing has been changed\./.test(w.result), w.result);
check('the connector that moves on its part is named, with where from and to', a.connectors_moved?.length === 1 && near(a.connectors_moved[0].from[0], 100) && near(a.connectors_moved[0].to[0], 120), JSON.stringify(a.connectors_moved));
check('eight parts that go as one are one line', a.moved.length === 1 && a.moved[0].as_one === 8 && a.moved[0].by.join() === '20,0,0', JSON.stringify(a.moved));
w = await does('what_if', { values: { reach: 105 } });
check('a value that brings nothing together says nothing of it', !all(w).would_run_into_each_other && /^Nothing looked at would break/.test(w.result), JSON.stringify([w.result, all(w)]));
w = await does('what_if', { values: { bore: 26 } });
let left = all(w).standard_parts_left_behind;
check('what_if names the bearing that would stay behind, with why and what to do', left?.length === 1 && /608/.test(left[0].part) && /⌀22 to ⌀26/.test(left[0].why) && /instance_edit with size 6000/.test(left[0].remedy), JSON.stringify(left));
check('and says that first too', /1 standard part would keep a size that no longer fits/.test(w.result), w.result);
w = await does('what_if', { values: { bore: 22.03 } });
check('one that still fits isn’t named', !all(w).standard_parts_left_behind, JSON.stringify(all(w)));
check('asking has changed nothing', (await does('assembly_show')).instances.every((i) => i.id !== blocks[0] || near(i.position[0], 100)));

console.log('And done');
await noToasts();
let r = await call('shared_variables', { set: { reach: 120 } });
let did = r.did?.what_it_did?.[0];
check('the answer has the variables as before', Array.isArray(r.json) && r.json.some((v) => v.name === 'reach' && v.value === 120), r.text.slice(0, 300));
check('and then what it did: the same pair', did?.assembly === 'All' && did.now_run_into_each_other?.length === 1 && near(did.now_run_into_each_other[0].volume, 240) && did.moved?.[0].as_one === 8, JSON.stringify(r.did));
await page.waitForFunction(() => [...document.querySelectorAll('.toast')].some((e) => /now runs into/.test(e.textContent)), { timeout: 30000 }).catch(() => {});
let said = await toasts();
check('the person is told in a notice', said.length === 1 && /Bar.* now runs into .*Wall|Wall.* now runs into .*Bar/.test(said[0]) && /Show them/.test(said[0]), JSON.stringify(said));
await shot('notice');
await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'dark' }]);
await shot('notice-dark');
await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'light' }]);
await page.evaluate(() => [...document.querySelectorAll('.toast button, .toast .link')].find((e) => /Show them/.test(e.textContent))?.click());
await settle(800);
check('and Show them opens the check with the pair', await page.evaluate(() => /Wall/.test(document.querySelector('[data-testid=report], .report')?.textContent ?? document.body.textContent)));
await page.keyboard.press('Escape');
r = await call('shared_variables', { set: { reach: 119 } });
check('a pair that was there already isn’t told again', !JSON.stringify(r.did ?? '').includes('now_run_into'), JSON.stringify(r.did));
await call('undo', { steps: 2 });
await settle(1800);
await noToasts();
r = await call('shared_variables', { set: { reach: 101 } });
await wait(2500);
check('where nothing went wrong there’s no notice', !(await toasts()).length, JSON.stringify(await toasts()));
r = await call('shared_variables', { set: { bore: 26 } });
left = r.did?.what_it_did?.[0].standard_parts_left_behind;
check('a bearing left behind is in the answer', left?.length === 1 && left[0].instance.startsWith(`${bearing.added[0]} `), JSON.stringify(r.did));
await call('instance_edit', { instance: bearing.added[0], size: '6000' });
r = await call('shared_variables', { set: { reach: 102 } });
check('and not once it has the size that was named', !JSON.stringify(r.did).includes('left_behind'), JSON.stringify(r.did));
await wait(1500);
await noToasts();

console.log('Changed from a Part Studio’s tab, and the assembly opened after');
await does('tab_open', { tab: 'Wall' });
await page.evaluate((feature) => window.schmishape.mutate('feature_edit', { id: 1, feature }), box(20, 3, 10, [92, 0, 0]));
await does('tab_open', { tab: 'All' });
await page.waitForFunction(() => [...document.querySelectorAll('.toast')].some((e) => /now runs into/.test(e.textContent)), { timeout: 30000 }).catch(() => {});
said = await toasts();
check('opening it tells what runs into something since it was left', said.some((x) => /now runs into/.test(x) && /Wall/.test(x)), JSON.stringify(said));
await noToasts();
await does('tab_open', { tab: 'Wall' });
await does('tab_open', { tab: 'All' });
await wait(2500);
check('and not a second time', !(await toasts()).length, JSON.stringify(await toasts()));

console.log('A subassembly in it');
await does('tab_new', { kind: 'assembly', name: 'Top' });
for (let n = 0; n < 2; n++) await does('instance_add', { tab: 'All' });
w = await does('what_if', { values: { bore: 30 } });
const [inner, top] = ['All', 'Top'].map((n) => w.assemblies.find((x) => x.tab === n));
check('what’s inside is told once, with its own assembly', inner?.standard_parts_left_behind?.length === 1 && !top?.standard_parts_left_behind && /All/.test(top?.inside_its_subassemblies ?? ''), JSON.stringify([inner, top]).slice(0, 900));

console.log('Screws where a part is in the way of their heads');
await does('tab_new', { kind: 'part-studio', name: 'Jaw' });
await does('feature_add', { name: 'Plate', feature: box(60, 30, 5) });
await does('feature_add', { name: 'Clear', feature: drop([[10, 15], [50, 15]], { size: 'M3', bodies: ['f1'] }) });
await does('tab_new', { kind: 'part-studio', name: 'Body' });
await does('feature_add', { feature: box(60, 30, 20) });
await does('feature_add', { name: 'Cores', feature: drop([[10, 15], [50, 15]], { size: 'M3' }) });
await does('tab_new', { kind: 'assembly', name: 'Gripper' });
await does('instance_add', { tab: 'Jaw' });
await does('instance_add', { tab: 'Body' });
const [jaw, body] = (await does('assembly_show')).instances.map((i) => i.id);
await does('instance_edit', { instance: jaw, fixed: true });
await does('instance_edit', { instance: body, fixed: true, position: [0, 0, 5] });
const wallOf = async () => (await faces(jaw)).find((f) => f.surface === 'cylinder').face;
const add = async (more) => (await call('standard_part_add', { kind: 'iso4762', size: 'M3', length: 8, instance: jaw, face: await wallOf(), every_like_hole: true, ...more })).json;
const poses = () => page.evaluate(() => { const a = window.schmishape.assembly; return a.asm().instances.slice(2).map((i) => i.pose.p[2]).concat(a.copies().map((c) => c.pose.p[2])); });
let screw = await add();
check('with the body over the holes they go in from the free side, and it’s said', /other side/.test(screw.side ?? '') && /Body/.test(screw.side) && !screw.runs_into && screw.copies === 1 && (await poses()).every((z) => near(z, 0)), JSON.stringify([screw, await poses()]));
let checked = (await call('assembly_check')).json;
check('so no two parts are in the same place', checked.in_the_same_place.length === 0, JSON.stringify(checked).slice(0, 500));
await shot('free-side');
await call('undo');
screw = await add({ other_side: false });
check('asked for on that side they stay there, with what they’re inside of and the remedy', screw.runs_into?.length === 1 && screw.runs_into[0].name.startsWith(`${body} `) && screw.runs_into[0].in_holes === 2 && screw.runs_into[0].volume > 10 && /other_side/.test(screw.remedy), JSON.stringify(screw));
await call('undo');
await does('instance_edit', { instance: body, position: [0, 0, -20] });
screw = await add({ other_side: true });
check('and the other way round', screw.runs_into?.length === 1 && /without other_side/.test(screw.remedy), JSON.stringify(screw));
await call('undo');
screw = await add();
check('with room where they’d go they go there, and nothing is said', !screw.side && !screw.runs_into && (await poses()).every((z) => near(z, 5)), JSON.stringify([screw, await poses()]));
await call('undo');
await does('instance_add', { tab: 'Body' });
await does('instance_edit', { instance: (await does('assembly_show')).instances[2].id, fixed: true, position: [0, 0, 5] });
screw = await add();
check('with something on both sides it says so', screw.runs_into?.length >= 1 && /no room on the hole's other side either/.test(screw.remedy), JSON.stringify(screw));

console.log('Screws put in by hand that run into something');
await does('instance_delete', { instance: (await call('undo')) && (await does('assembly_show')).instances[2].id });
await does('instance_edit', { instance: body, position: [0, 6, -20] });
await t.fit();
await t.command('asm.standard');
await page.waitForSelector('[data-testid=standard-place]');
await page.evaluate(() => window.schmishape.view.renderer.camera.animateTo({ target: [30, 15, 0], rot: window.schmishape.view.renderer.camera.viewRot('top'), halfH: 30 }, 0));
await settle(300);
await noToasts();
{
  const [x, y] = await t.toScreen(10 + 2.4, 15, 5);
  await page.mouse.move(x + 30, y + 30);
  await t.clickAt(x, y);
}
await page.waitForSelector('.toast', { timeout: 20000 }).catch(() => {});
said = await toasts();
check('the person is told, and not of what was there before', said.length === 1 && /M3.* now runs into .*Body|Body.* now runs into .*M3/.test(said[0]) && !/more pair/.test(said[0]), JSON.stringify(said));

console.log('A model with something broken in it already');
await does('tab_open', { tab: 'Bar' });
await page.evaluate(() => window.schmishape.mutate('feature_add', { name: 'Rounding', feature: { type: 'fillet', edges: { between: ['f1:side.1', 'f1:side.2'] }, radius: 500 } }));
await settle(300);
w = await does('what_if', { values: { reach: 130 } });
check('what_if doesn’t say that nothing would break, but that it couldn’t compare what depends on it', /^1 feature in Bar is broken already, so what depends on it couldn't be compared\. /.test(w.result) && !/Nothing looked at/.test(w.result) && w.part_studios.some((x) => x.failing_already?.length === 1), JSON.stringify([w.result, w.part_studios]));

await t.done();
