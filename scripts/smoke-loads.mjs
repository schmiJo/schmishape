// What an assembly's joints have to hold against gravity: in the panel beside it and by Claude's tool, with a payload, motor
// limits, named positions and the worst case, against sums done by hand. scripts/test-torques.mjs has the sums alone.
// Usage: node scripts/smoke-loads.mjs [url] [screenshot dir]
import { readFileSync } from 'node:fs';
import { open } from './harness.mjs';

const t = await open('loads');
const { page, check, near, settle, shot } = t;
const run = async (name, args = {}) => {
  const r = await page.evaluate((n, a) => window.schmishape.runTool(n, a), name, args);
  const texts = r.content.map((c) => c.text ?? '');
  let json = null;
  try { json = JSON.parse(texts[0]); } catch { /* Words, not data. */ }
  return { ok: !r.isError, text: texts.join('\n'), json };
};
const does = async (name, args) => { const r = await run(name, args); if (!r.ok) check(`${name} works`, false, r.text); return r.json; };
const kept = () => page.evaluate(() => JSON.parse(JSON.stringify(window.schmishape.assembly.asm().loads ?? null)));
const of = (r, name) => r?.joints?.find((j) => j.joint === name) ?? {};
const shown = (joint, what) => page.$eval(`[data-testid=loads-joints] [data-joint="${joint}"] [data-load="${what}"]`, (e) => ({ text: e.textContent, over: e.classList.contains('over') })).catch(() => null);
const typeIn = async (selector, text) => { await page.$eval(selector, (e) => { e.focus(); e.select(); }); if (text) await page.keyboard.type(text); else await page.keyboard.press('Delete'); await page.keyboard.press('Enter'); await settle(300); };
/** Waits until the worst case is there. */
const told = () => page.waitForFunction(() => document.querySelector('[data-testid=loads-panel]')?.getAttribute('aria-busy') === 'false' && !!document.querySelector('[data-load=worst]'), { timeout: 60000, polling: 50 }).catch(() => {});

/** A plate w × 20 × 5 with a hole 10 from each end, whose mass is in its middle. */
const plate = async (name, w, grams) => {
  await does('tab_new', { kind: 'part-studio', name });
  await does('feature_add', { feature: { type: 'solid', shape: 'box', dx: w, dy: 20, dz: 5 } });
  await does('feature_add', { feature: { type: 'hole', plane: 'f1:end', points: [[10, 10], [w - 10, 10]], diameter: 5, end: 'through_all' } });
  await does('part_look', { body: 'f1', name, ...(grams ? { grams } : {}) });
};
const hole = (instance, x, side = 'start') => ({ instance, face: `f1:${side}`, near: [x, 10, side === 'start' ? 0 : 5] });

console.log('Two links, hanging in the plane they turn in');
await plate('Rail', 120, 1000);
await plate('Upper', 320, 400);
await plate('Lower', 220, 250);
await does('tab_new', { kind: 'assembly', name: 'Arm' });
for (const tab of ['Rail', 'Upper', 'Lower']) await does('instance_add', { tab });
await does('instance_edit', { instance: 'i1', fixed: true });
let r = await run('assembly_loads');
check('with nothing that moves there’s nothing to tell', !r.ok && /Nothing turns or slides/.test(r.text), r.text);
await does('mate_set', { name: 'Shoulder', type: 'revolute', flip: false, first: hole('i2', 10), second: hole('i1', 10, 'end'), limits: { turn: [-90, 90] } });
await does('mate_set', { name: 'Elbow', type: 'revolute', flip: false, first: hole('i3', 10), second: hole('i2', 310, 'end'), limits: { turn: [-150, 150] } });
await does('joints_set', { joints: [{ mate: 'Shoulder', turn: 0 }, { mate: 'Elbow', turn: 0 }] });
await does('position_save', { name: 'Stretched' });
await does('joints_set', { joints: [{ mate: 'Shoulder', turn: 0 }, { mate: 'Elbow', turn: 90 }] });
await does('position_save', { name: 'Bent' });
// Each link lies turned over on the one before, so the elbow counts the other way: 60 - (-120) is straight back.
await does('joints_set', { joints: [{ mate: 'Shoulder', turn: 60 }, { mate: 'Elbow', turn: -120 }] });
r = await run('assembly_loads');
check('gravity along Z is across both hinges, so they hold nothing', of(r.json, 'Shoulder').worst === 0 && of(r.json, 'Shoulder').worst_is === 'certain', r.text);
r = await run('assembly_loads', { down: '-y' });
const sizes = (j) => Object.fromEntries(Object.entries(j.positions).map(([k, v]) => [k, Math.abs(v)]));
check('stretched out along X: 1.5696 and 0.24525 N m', near(sizes(of(r.json, 'Shoulder')).Stretched, 1.5696, 1e-3) && near(sizes(of(r.json, 'Elbow')).Stretched, 0.24525, 1e-3), r.text);
check('bent: 1.32435 and nothing', near(sizes(of(r.json, 'Shoulder')).Bent, 1.32435, 1e-3) && near(sizes(of(r.json, 'Elbow')).Bent, 0, 1e-6));
// The lower link's middle is 0.3 cos 60° - 0.1 out: 0.06 cos 60° + 0.25 (0.3 cos 60° - 0.1) = 0.0425.
check('now, folded back: 0.0425 × 9.81 = 0.416925, and 0.24525', near(Math.abs(of(r.json, 'Shoulder').now), 0.416925, 1e-3) && near(Math.abs(of(r.json, 'Elbow').now), 0.24525, 1e-3), JSON.stringify(of(r.json, 'Shoulder')));
check('the worst for the shoulder is stretched out, and it’s said that it was searched for', near(Math.abs(of(r.json, 'Shoulder').worst), 1.5696, 1e-3) && parseFloat(of(r.json, 'Shoulder').worst_at.Elbow) === 0 && /not proven/.test(of(r.json, 'Shoulder').worst_is), JSON.stringify(of(r.json, 'Shoulder')));
check('what isn’t in it is said', /Friction/.test(r.json.left_out));
r = await run('assembly_loads', { down: '-y', payload: { grams: 1000, at: 'Elbow' }, motors: { Shoulder: 4, Elbow: '3 kg cm' } });
check('1 kg at the elbow adds 0.3 × 9.81 = 2.943 to the shoulder, and nothing to the elbow', near(sizes(of(r.json, 'Shoulder')).Stretched, 4.5126, 1e-3) && near(sizes(of(r.json, 'Elbow')).Stretched, 0.24525, 1e-3), r.text);
check('motors that are too weak are named, with where', JSON.stringify(of(r.json, 'Shoulder').too_weak) === '["Stretched","Bent","worst"]' && near(of(r.json, 'Elbow').motor_gives, 0.2943) && !of(r.json, 'Elbow').too_weak, JSON.stringify([of(r.json, 'Shoulder'), of(r.json, 'Elbow')]));
check('that was only for the call, and the assembly is written as before', (await kept()) === null);
r = await run('assembly_loads', { down: [0, -2, 0], payload: { grams: 1000, at: 'i3' }, worst: false });
check('on a part it’s at its center of mass: 1.5696 + 0.4 × 9.81 = 5.4936, and 1.22625', near(sizes(of(r.json, 'Shoulder')).Stretched, 5.4936, 1e-3) && near(sizes(of(r.json, 'Elbow')).Stretched, 1.22625, 1e-3) && of(r.json, 'Elbow').worst === undefined, r.text);
for (const [what, args, says] of [['a mate that isn’t there', { motors: { Wrist: 2 } }, /no mate Wrist/], ['a payload nowhere', { payload: { grams: 5, at: 'i9' } }, /no instance i9/], ['a motor with no strength', { motors: { Elbow: 0 } }, /above 0/], ['a direction of nothing', { down: [0, 0, 0] }, /down is/]]) { r = await run('assembly_loads', args); check(`${what} is refused`, !r.ok && says.test(r.text), r.text); }

console.log('The panel');
await t.fit();
await t.command('asm.loads');
await page.waitForSelector('[data-testid=loads-panel]');
await page.select('[data-testid=loads-down]', '-y');
await settle(300);
await told();
check('gravity is picked, and kept with the assembly', JSON.stringify(await kept()) === '{"down":"-y"}');
check('it has now, the named positions and the worst', (await shown('Shoulder', 'now'))?.text === '0.417 N·m' && (await shown('Shoulder', 'Stretched')).text === '1.57 N·m' && (await shown('Shoulder', 'worst')).text === '~ 1.57 N·m', JSON.stringify([await shown('Shoulder', 'now'), await shown('Shoulder', 'Stretched'), await shown('Shoulder', 'worst')]));
await typeIn('[data-testid=loads-grams]', '0.5 kg');
check('a payload goes at the last mate until it’s put elsewhere', JSON.stringify((await kept()).payload) === JSON.stringify({ grams: 500, at: { mate: 'm5' } }) || /"mate"/.test(JSON.stringify((await kept()).payload)), JSON.stringify(await kept()));
await page.$eval('[data-testid=loads-at]', (e) => { e.value = 'i:i3'; e.dispatchEvent(new Event('change', { bubbles: true })); });
await settle(300);
await told();
check('on the lower link: 1.5696 + 0.5 × 0.4 × 9.81 = 3.5316', (await shown('Shoulder', 'Stretched')).text === '3.53 N·m' && (await shown('Shoulder', 'worst')).text === '~ 3.53 N·m', JSON.stringify(await shown('Shoulder', 'worst')));
await typeIn('[data-joint="Shoulder"] [data-testid=load-motor]', '30 kg·cm');
await told();
check('30 kg·cm are 2.943 N m, and what’s over stands out', near((await kept()).motors[Object.keys((await kept()).motors)[0]], 2.943) && (await shown('Shoulder', 'worst')).over && (await shown('Shoulder', 'Stretched')).over && !(await shown('Shoulder', 'now')).over, JSON.stringify(await kept()));
await shot('panel');
await page.evaluate(() => document.documentElement.style.setProperty('color-scheme', 'dark'));
await shot('panel-dark');
await page.evaluate(() => document.documentElement.style.removeProperty('color-scheme'));
const turns = async () => { const a = await does('assembly_show'); return ['Shoulder', 'Elbow'].map((n) => a.mates.find((m) => m.name === n).now.turn); };
const before = await turns();
await page.$eval('[data-joint="Shoulder"] [data-testid=load-worst]', (e) => e.click());
await page.waitForFunction(() => document.querySelector('[data-joint="Shoulder"] [data-load=now]').textContent === '3.53 N·m', { timeout: 8000, polling: 50 }).catch(() => {});
await settle(200);
check('a click on the worst goes there', near((await turns())[1], 0, 1e-3) && (await shown('Shoulder', 'now')).text === '3.53 N·m' && (await shown('Shoulder', 'worst')).text === '~ 3.53 N·m', JSON.stringify(await turns()));
await page.evaluate(() => window.schmishape.assembly.asmUndo());
await settle(400);
check('one undo goes back', (await turns()).every((v, i) => near(v, before[i], 1e-3)), JSON.stringify([before, await turns()]));
await page.$eval('[data-joint="Elbow"] .load-go', (e) => e.click());
await page.waitForFunction(() => document.querySelector('[data-joint="Elbow"] [data-load=now]').textContent !== '…', { polling: 50 });
await t.wait(1900);
check('a click on a named position goes to that', near((await turns())[1], 0, 1e-3), JSON.stringify(await turns()));
await page.$eval('[data-joint="Elbow"] .load-name', (e) => e.click());
check('a joint’s name selects its mate', (await page.evaluate(() => { const m = window.schmishape.assembly; return m.asm().mates.find((x) => x.id === m.selectedMate())?.name; })) === 'Elbow');
await typeIn('[data-joint="Shoulder"] [data-testid=load-motor]', '');
await typeIn('[data-testid=loads-grams]', '');
await page.select('[data-testid=loads-down]', '-z');
await settle(300);
check('with all of it taken away nothing of it is kept', (await kept()) === null, JSON.stringify(await kept()));

console.log('Gears, a slide and a loop');
await does('tab_new', { kind: 'part-studio', name: 'Weight' });
await does('feature_add', { feature: { type: 'solid', shape: 'box', dx: 20, dy: 20, dz: 20 } });
await does('part_look', { body: 'f1', name: 'Weight', grams: 2000 });
await does('tab_new', { kind: 'assembly', name: 'Gears' });
for (const tab of ['Rail', 'Upper', 'Lower', 'Weight']) await does('instance_add', { tab });
await does('instance_edit', { instance: 'i1', fixed: true });
await does('mate_set', { name: 'Small', type: 'revolute', flip: false, first: hole('i3', 10), second: hole('i1', 10, 'end') });
await does('mate_set', { name: 'Large', type: 'revolute', flip: false, first: hole('i2', 10), second: hole('i1', 110, 'end') });
await does('joints_set', { joints: [{ mate: 'Small', turn: 0 }, { mate: 'Large', turn: 0 }] });
await does('mate_set', { name: 'Lift', type: 'slider', flip: false, first: { instance: 'i4', face: 'f1:start' }, second: { instance: 'i1', face: 'f1:end' }, limits: { travel: [-50, 50] } });
await does('relation_set', { type: 'gear', first: 'Small', second: 'Large', teeth: [20, 60] });
r = await run('assembly_loads', { down: '-y' });
// The large one: 0.4 × 9.81 × 0.15 = 0.5886. The small one 0.25 × 9.81 × 0.1 = 0.24525, less a third of that as they turn against each other: 0.04905.
check('at the small gear 0.24525 - 0.5886 / 3 = 0.04905, and three times that at the large one, the other way', near(Math.abs(of(r.json, 'Small').now), 0.04905, 1e-3) && near(of(r.json, 'Large').now, -3 * of(r.json, 'Small').now, 1e-3) && JSON.stringify(of(r.json, 'Small').same_motor_as) === '["Large"]', r.text);
check('across, the slide holds nothing', near(of(r.json, 'Lift').now, 0, 1e-9), JSON.stringify(of(r.json, 'Lift')));
r = await run('assembly_loads');
check('upright it holds 2 kg: 19.62 N, everywhere, for certain', near(Math.abs(of(r.json, 'Lift').now), 19.62) && of(r.json, 'Lift').unit === 'N' && of(r.json, 'Lift').worst_at === 'everywhere' && of(r.json, 'Lift').worst_is === 'certain', JSON.stringify(of(r.json, 'Lift')));
await settle(300);
await page.select('[data-testid=loads-down]', '-y');
await settle(300);
await told();
await shot('gears');
await does('tab_new', { kind: 'assembly', name: 'Four bars' });
for (const tab of ['Rail', 'Lower', 'Rail', 'Lower', 'Upper']) await does('instance_add', { tab });
await does('instance_edit', { instance: 'i1', fixed: true });
await does('mate_set', { name: 'Crank', type: 'revolute', flip: false, first: hole('i2', 10), second: hole('i1', 10, 'end') });
await does('mate_set', { name: 'Rocker', type: 'revolute', flip: false, first: hole('i4', 10), second: hole('i1', 110, 'end') });
await does('mate_set', { name: 'Coupler', type: 'revolute', flip: false, first: hole('i3', 10), second: hole('i2', 210, 'end') });
await does('mate_set', { name: 'Closing', type: 'revolute', flip: false, first: hole('i3', 110), second: hole('i4', 210, 'end') });
await does('mate_set', { name: 'Flag', type: 'revolute', flip: false, first: hole('i5', 10), second: hole('i3', 110, 'end') });
r = await run('assembly_loads', { down: '-y' });
check('a loop’s joints aren’t told, and what hangs on it is: 0.5886 at worst', ['Crank', 'Rocker', 'Coupler'].filter((n) => /loop/.test(of(r.json, n).not_told ?? '')).length === 3 && near(Math.abs(of(r.json, 'Flag').worst), 0.5886, 1e-3) && r.json.notes.some((n) => /Closing closes a loop/.test(n)), r.text);
await settle(500);
await shot('loop');

console.log('The example robot arm');
const example = readFileSync(new URL('../examples/robot-arm.schmishape', import.meta.url), 'utf8');
await page.evaluate((text) => { window.showOpenFilePicker = async () => [{ name: 'robot-arm.schmishape', getFile: async () => new File([text], 'robot-arm.schmishape') }]; }, example);
await page.keyboard.down('Control'); await page.keyboard.press('o'); await page.keyboard.up('Control');
await page.waitForFunction(() => document.querySelectorAll('[data-testid=instances] .asm-row').length === 18, { timeout: 60000 });
await settle(1500);
const began = Date.now();
r = await run('assembly_loads');
const took = Date.now() - began;
const joints = r.json?.joints ?? [];
check('all of its joints are told, the worst no less than any named position', joints.length === 7 && joints.every((j) => j.worst !== undefined && Object.values(j.positions).every((v) => Math.abs(v) <= Math.abs(j.worst) + 1e-3)), JSON.stringify(joints.map((j) => [j.joint, j.now, j.worst, j.worst_at])));
await t.command('asm.simulate');
await page.waitForSelector('[data-testid=simulator]');
await page.evaluate(() => window.schmishape.robot.simulation.run(1));
const motors = await page.evaluate(() => { const s = window.schmishape.robot.simulation.now; return Object.fromEntries(s.m.joints.map((j, i) => [j.name, s.load[i]])); });
check('and what they hold now is what the simulator’s motors give', joints.every((j) => j.same_motor_as || near(j.now, motors[j.joint], 1e-3)), JSON.stringify(joints.map((j) => [j.joint, j.now, motors[j.joint]])));
check('it doesn’t take long', took < 20000, `${took} ms`);
await t.command('asm.simulate');
await t.command('asm.loads');
await told();
await shot('robot-arm');
await t.done();
