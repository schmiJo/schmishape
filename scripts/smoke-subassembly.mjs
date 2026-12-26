// An assembly in another: its parts go on moving there, follow their own assembly, and count in the parts list, the checks
// and a drawing. Usage: node scripts/smoke-subassembly.mjs <url> <screenshot folder>
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { box, open } from './harness.mjs';

const t = await open('subassembly');
const { page, check, near, settle, shot } = t;
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const port = await new Promise((done) => { const s = createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => done(p)); }); });
const child = spawn(process.execPath, [join(root, 'scripts/claude-bridge.mjs')], { cwd: t.out, env: { ...process.env, SCHMISHAPE_PORT: String(port) }, stdio: ['pipe', 'pipe', 'inherit'] });
const asked = new Map();
let next = 1, rest = '';
child.stdout.setEncoding('utf8').on('data', (d) => {
  const lines = (rest + d).split('\n');
  rest = lines.pop();
  for (const l of lines) { const m = JSON.parse(l); asked.get(m.id)?.(m); asked.delete(m.id); }
});
const rpc = (method, params) => new Promise((done) => { const id = next++; asked.set(id, done); child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`); });
const call = async (name, args = {}) => {
  const { result, error } = await rpc('tools/call', { name, arguments: args });
  if (error) return { ok: false, text: error.message };
  const text = result.content.map((c) => c.text ?? '').join('\n');
  let json = null;
  try { json = JSON.parse(text); } catch { /* Words, not data. */ }
  return { ok: !result.isError, text, json };
};
/** One that has to work, for what isn't being tested itself. */
const does = async (name, args) => { const r = await call(name, args); if (!r.ok) check(`${name} works`, false, r.text); return r.json ?? {}; };
const show = () => does('assembly_show');
const typeIn = async (id, text) => { await page.$eval(`[data-testid="${id}"]`, (e) => { e.focus(); e.select(); }); if (text) await page.keyboard.type(text); else await page.keyboard.press('Delete'); await page.keyboard.press('Tab'); await settle(300); };
const click = async (selector) => { await page.$eval(selector, (e) => e.click()); await settle(300); };

await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } });
await page.evaluate((p) => { localStorage.setItem('schmishape.claude-port', String(p)); localStorage.setItem('schmishape.claude', 'on'); }, port);
await page.reload({ waitUntil: 'load' });
await page.waitForFunction(() => window.schmishape?.engine);
await settle(800);

// A gripper: a body with a finger that turns on it. Two of them go on a base.
await does('shared_variables', { set: { tall: 10 } });
await does('feature_add', { name: 'Body', feature: box(40, 40, 'tall') });
await does('feature_add', { name: 'Finger', feature: { type: 'solid', shape: 'box', dx: 30, dy: 6, dz: 6, at: { origin: [60, 0, 0] }, mode: 'new_body' } });
await does('part_look', { body: 'f1', name: 'Body' });
await does('part_look', { body: 'f2', name: 'Finger' });
await does('tab_new', { kind: 'part-studio', name: 'Base' });
await does('feature_add', { name: 'Plate', feature: box(200, 60, 5) });
await does('tab_new', { kind: 'assembly', name: 'Gripper' });
const facesOf = async (instance) => does('connectors_list', { instance });
const facing = (list, normal) => list.find((f) => f.normal.every((v, i) => Math.abs(v - normal[i]) < 1e-3)).face;
const top = [0, 0, 1], under = [0, 0, -1];
const [body, finger] = (await does('instance_add', { tab: 't1' })).added;
await does('instance_edit', { instance: body, fixed: true });
const hinge = (await does('mate_set', { type: 'revolute', name: 'Hinge', first: { instance: finger, face: facing(await facesOf(finger), under) }, second: { instance: body, face: facing(await facesOf(body), top) }, flip: true, limits: { turn: [-90, 90] } })).mate;
check('the gripper holds by itself', !!hinge && (await show()).ways_to_move === 1);

console.log('Putting it in');
await does('tab_new', { kind: 'assembly', name: 'Robot' });
const plate = (await does('instance_add', { tab: 'Base' })).added[0];
await does('instance_edit', { instance: plate, fixed: true });
const one = await call('instance_add', { tab: 'Gripper' }), sub = one.json?.subassembly;
check('an assembly goes in as a subassembly, with its parts', one.ok && one.json.added.join() === `${sub}/${body},${sub}/${finger}`, one.text);
let now = await show();
check('its hinge is there, and named after it', now.mates.length === 1 && now.mates[0].name === 'Gripper <1>: Hinge' && now.subassemblies[0].name === 'Gripper <1>', JSON.stringify(now.mates));
const mated = await call('mate_set', { type: 'fastened', name: 'Mount', first: { instance: `${sub}/${body}`, face: facing(await facesOf(`${sub}/${body}`), under) }, second: { instance: plate, face: facing(await facesOf(plate), top) }, flip: true });
now = await show();
const part = (id) => now.instances.find((i) => i.id === id);
check('a mate on one of its parts takes all of it along', mated.ok && near(part(`${sub}/${body}`).position[2], 5) && near(part(`${sub}/${finger}`).position[2], 15) && now.ways_to_move === 1, JSON.stringify([mated.text, now.instances]));
const turned = await call('joints_set', { joints: [{ mate: `${sub}/${hinge}`, turn: 40 }] });
now = await show();
check('its finger still turns here', turned.ok && near(now.mates.find((m) => m.id === `${sub}/${hinge}`).now.turn, 40), turned.text);
const second = await does('instance_add', { tab: 'Gripper' });
check('another of the same is numbered, and a little way off', (await show()).subassemblies[1].name === 'Gripper <2>' && second.added.length === 2);
const loop = await call('instance_add', { tab: 'Robot' });
check('an assembly can’t go into itself', !loop.ok && /itself/.test(loop.text), loop.text);
const inner = await call('mate_set', { id: `${sub}/${hinge}`, limits: { turn: [0, 10] } });
check('its own mates are changed in its own assembly', !inner.ok && /Open its assembly/.test(inner.text), inner.text);

console.log('In the window');
check('the list has a row for each, not for their parts', (await page.$$eval('[data-testid="instances"] > .asm-row', (e) => e.length)) === 3 && (await page.$$eval('[data-testid="mates"] [data-mate]', (e) => e.length)) === 1);
await click(`[data-sub="${sub}"] .sub-fold`);
check('unfolded, its parts are under it', (await page.$$eval('.sub-parts [data-instance]', (e) => e.map((x) => x.textContent.trim()))).join('|').includes('Finger'));
await click(`[data-sub="${sub}"]`);
await shot('subassembly');
await click('[data-sub] .row-eye');
now = await show();
check('its eye hides all of it', part(`${sub}/${body}`).hidden && part(`${sub}/${finger}`).hidden && !part(second.added[0]).hidden);
await page.keyboard.down('Control'); await page.keyboard.press('z'); await page.keyboard.up('Control');
await settle(300);
now = await show();
check('and it’s one step to undo', !part(`${sub}/${body}`).hidden && !part(`${sub}/${finger}`).hidden);

console.log('Following its assembly');
await does('tab_open', { tab: 'Gripper' });
const extra = (await does('instance_add', { tab: 't1', part: 'Finger' })).added[0];
await does('tab_open', { tab: 'Robot' });
now = await show();
check('a part added there is here, in both', !!part(`${sub}/${extra}`) && !!part(`${second.subassembly}/${extra}`));
check('and the finger is still turned as it was left', near(now.mates.find((m) => m.id === `${sub}/${hinge}`).now.turn, 40));
const parts = (await does('assembly_check')).parts;
check('the parts list counts them all', parts.length === 3 && JSON.stringify(parts.find((p) => JSON.stringify(p).includes('Finger'))).includes(':4'), JSON.stringify(parts));
await does('instance_edit', { instance: sub, locked: true });
now = await show();
check('locked, it’s as its own assembly has it, and moves as one', now.subassemblies[0].locked && !now.mates.find((m) => m.id === `${sub}/${hinge}`).now && near(part(`${sub}/${body}`).position[2], 5), JSON.stringify(now.subassemblies));
await does('instance_edit', { instance: sub, locked: false });

console.log('Undo, what if, and one in one in one');
const undo = async () => { await page.keyboard.down('Control'); await page.keyboard.press('z'); await page.keyboard.up('Control'); await settle(500); };
await does('instance_edit', { instance: sub, name: 'Left' });
check('it can be given a name, which its mates have too', (await show()).mates.some((m) => m.name === 'Left: Hinge'));
await does('tab_open', { tab: 'Gripper' });
await does('instance_delete', { instance: extra });
await does('tab_open', { tab: 'Robot' });
await undo();
now = await show();
check('undo doesn’t bring back what its own assembly has lost', now.subassemblies[0].name === 'Gripper <1>' && !part(`${sub}/${extra}`) && !!part(`${sub}/${finger}`), JSON.stringify(now.instances.map((i) => i.id)));
await does('instance_edit', { instance: sub, fixed: true });
now = await show();
check('fixed, its body stands still and its finger still turns', part(`${sub}/${body}`).fixed && !part(`${sub}/${finger}`).fixed && now.subassemblies[0].fixed);
await does('instance_edit', { instance: sub, fixed: false });
const near2 = await call('instance_edit', { instance: `${sub}/${finger}`, name: 'X' });
check('a part of it isn’t renamed here', !near2.ok && /belongs to a subassembly/.test(near2.text), near2.text);
await does('tab_new', { kind: 'assembly', name: 'Line' });
await page.keyboard.press('i');
await settle(1500);
const rows = await page.$$eval('.insert-group', (e) => e.map((x) => x.textContent.trim()));
await click('.insert-group[data-studio="t5"] .studio');
await settle(1500);
await page.keyboard.press('Escape');
now = await show();
const robot = now.subassemblies?.[0]?.id;
check('the Insert dialog has assemblies, and one with subassemblies goes in whole', rows.includes('Robot') && now.subassemblies.length === 1 && !!part(`${robot}/${sub}/${finger}`), JSON.stringify([rows, now.subassemblies, now.instances.map((i) => i.id)]));
await shot('nested');
await does('tab_open', { tab: 'Gripper' });
const back = await call('instance_add', { tab: 'Line' });
check('and none of them can go into the one at the bottom', !back.ok && /is in Line/.test(back.text), back.text);
await does('tab_open', { tab: 'Robot' });
const gap = await call('check_set', { kind: 'gap', name: 'Finger above plate', between: [[`${sub}/${finger}`], [plate]], least: 9 });
const states = async () => JSON.stringify((await does('checks_list', { now: true })).checks);
check('a check can be about its parts', gap.ok && /"holds"/.test(await states()), `${gap.text} ${await states()}`);
const what = await call('what_if', { values: { tall: 6 } });
check('what_if sees it move, and the check break', what.ok && what.text.includes(`${sub}/${finger}`) && /Finger above plate/.test(what.text), what.text.slice(0, 1500));
await does('shared_variables', { set: { tall: 6 } });
now = await show();
check('a change to its part moves it here', near(part(`${sub}/${finger}`).position[2], 11), JSON.stringify(part(`${sub}/${finger}`)));
check('and the check says it’s broken', /"broken".*Between Gripper <1>: /.test(await states()), await states());
await does('shared_variables', { set: { tall: 10 } });

console.log('In a drawing, and gone');
const drawn = await call('tab_new', { kind: 'drawing', of: 'Robot', name: 'Sheet' });
const sheet = await call('drawing_show', {});
check('a drawing shows it', drawn.ok && sheet.ok && !/can.t be drawn|no part shown/.test(sheet.text), `${drawn.text} ${sheet.text.slice(0, 300)}`);
await does('tab_open', { tab: 'Robot' });
const gone = await call('instance_delete', { instance: sub });
now = await show();
check('deleted, its parts and mates go with it', gone.ok && now.subassemblies.length === 1 && !now.instances.some((i) => i.id.startsWith(`${sub}/`)) && !now.mates.some((m) => m.id.startsWith(`${sub}/`) || m.name === 'Mount'), gone.text);
await page.reload({ waitUntil: 'load' });
await page.waitForFunction(() => window.schmishape?.engine);
await settle(1500);
check('it’s kept over a reload', (await show()).subassemblies?.length === 1);

child.stdin.end();
await t.done();
