// An assembly in motion: going between named positions, the simulator, and the export as a URDF robot.
// Usage: node scripts/smoke-robot.mjs [url] [screenshot dir]
import { readFileSync } from 'node:fs';
import { open } from './harness.mjs';

const t = await open('robot');
const { page, check, near, wait, settle, shot } = t;
const example = readFileSync(new URL('../examples/robot-arm.schmishape', import.meta.url), 'utf8');
await page.evaluate((text) => {
  window.showOpenFilePicker = async () => [{ name: 'robot-arm.schmishape', getFile: async () => new File([text], 'robot-arm.schmishape') }];
}, example);
await page.keyboard.down('Control'); await page.keyboard.press('o'); await page.keyboard.up('Control');
await page.waitForFunction(() => document.querySelectorAll('[data-testid=instances] .asm-row').length === 18, { timeout: 60000 });
await settle(1500);
// Opening a project loads the page again, so this comes after it.
await page.evaluate(() => {
  window.saves = [];
  window.showSaveFilePicker = async (o) => ({ name: o.suggestedName, createWritable: async () => ({ write: async (b) => { const d = new Uint8Array(await b.arrayBuffer()); let s = ''; for (const x of d) s += String.fromCharCode(x); window.saves.push({ name: o.suggestedName, data: btoa(s) }); }, close: async () => {} }) });
});
const joints = () => page.evaluate(() => Object.fromEntries(window.schmishape.robot.mechanism().joints.map((j) => [j.name, (j.value * 180) / Math.PI])));
const row = (name) => page.evaluate((n) => [...document.querySelectorAll('[data-testid=positions] .asm-row')].find((r) => r.textContent.includes(n)).click(), name);
const wrist = () => page.evaluate(() => { const i = window.schmishape.robot.mechanism().links.findIndex((l) => l.name === 'Wrist'); const m = window.schmishape.robot.mechanism(); return window.schmishape.robot.linksAt(m, m.joints.map((j) => j.value))[i].p; });

console.log('the example');
check('the example robot arm opens', near((await joints()).Shoulder, 118, 1e-3), JSON.stringify(await joints()));

console.log('between named positions');
const ready = await joints();
// Noted in the page at every picture it draws, as asking from here can take longer than the way does.
await page.evaluate(() => {
  const seen = (window.__shoulder = []), end = performance.now() + 5000;
  const note = () => { seen.push((window.schmishape.robot.mechanism().joints.find((j) => j.name === 'Shoulder').value * 180) / Math.PI); if (performance.now() < end) requestAnimationFrame(note); };
  note();
});
await row('Upright');
await page.waitForFunction(() => Math.abs(window.__shoulder.at(-1) - 90) < 1e-3, { timeout: 5000, polling: 50 }).catch(() => {});
const way = await page.evaluate(() => window.__shoulder);
check('the parts are on their way, not there at once', way.some((x) => x < ready.Shoulder - 0.5 && x > 90.5), `${way.length} pictures, ${[...new Set(way.map((x) => x.toFixed(1)))].slice(0, 8)}`);
const w = await wrist();
check('and stay together while they move', near(Math.hypot(w[0], w[1], w[2] - 0.144) > 0.2 ? 1 : 0, 1), w.join());
await wait(2200);
const upright = await joints();
check('and arrive exactly', near(upright.Shoulder, 90, 1e-6) && near(upright.Elbow, 0, 1e-6) && near((await wrist())[2], 0.504, 1e-6), JSON.stringify(upright));
await page.keyboard.down('Control'); await page.keyboard.press('z'); await page.keyboard.up('Control');
await settle(500);
check('one undo takes them back', near((await joints()).Shoulder, 118, 1e-6));
await row('Pick'); await wait(200); await row('Reach'); await wait(2300);
check('another one clicked on the way wins', near((await joints()).Shoulder, 38, 1e-6), JSON.stringify(await joints()));
await page.click('[data-testid=positions-play]');
// By where the parts get to, not by how long it takes, as that depends on how busy the computer is.
const seen = [];
for (const until = Date.now() + 20000; Date.now() < until && !(seen.includes(90) && seen.includes(43)); await wait(60)) seen.push(Math.round((await joints()).Shoulder * 10) / 10);
check('playing them all goes from one to the next', seen.indexOf(90) >= 0 && seen.indexOf(43) > seen.indexOf(90), seen.join());
await page.click('[data-testid=positions-play]');
const stopped = await joints();
await wait(500);
check('and stops where it is', near((await joints()).Shoulder, stopped.Shoulder, 1e-6) && (await page.$eval('[data-testid=positions-play]', (e) => e.getAttribute('aria-label'))) === 'Play them all');
await page.keyboard.down('Control'); await page.keyboard.press('z'); await page.keyboard.up('Control');
await settle(400);
check('all of it one step to undo', near((await joints()).Shoulder, 38, 1e-6), `${(await joints()).Shoulder}`);

console.log('the simulator');
await page.$eval('[data-command="asm.simulate"]', (e) => e.click());
await page.waitForSelector('[data-testid=simulator]');
const run = (s) => page.evaluate((x) => window.schmishape.robot.simulation.run(x), s);
const read = (name) => page.$eval(`[data-joint="${name}"]`, (e) => ({ at: parseFloat(e.querySelector('.sim-value').textContent), load: parseFloat(e.querySelector('.sim-load').textContent), text: e.querySelector('.sim-load').textContent }));
check('it lists the joints that move', (await page.$$('.sim-joint')).length === 7);
await run(1);
const held = await read('Shoulder');
// By hand: every moving part's weight, times how far out from the shoulder it is.
const byHand = await page.evaluate(() => { const R = window.schmishape.robot, m = R.mechanism(), at = R.linksAt(m, m.joints.map((j) => j.value)); const s = m.links.findIndex((l) => l.name === 'Upper arm'); let T = 0; for (let i = s; i < m.links.length; i++) { const [a, b, g, h] = at[i].q, v = m.links[i].com; const tx = 2 * (b * v[2] - g * v[1]), ty = 2 * (g * v[0] - a * v[2]), tz = 2 * (a * v[1] - b * v[0]); const x = at[i].p[0] - at[s].p[0] + v[0] + h * tx + b * tz - g * ty, y = at[i].p[1] - at[s].p[1] + v[1] + h * ty + g * tx - a * tz; T += m.links[i].mass * 9.81 * (x * Math.cos(-m.joints[0].value) + y * Math.sin(-m.joints[0].value)); } return Math.abs(T); });
check('the motors hold the arm still, and the shoulder gives what the weight asks', near(held.at, 38, 1e-3) && near(held.load, byHand, 0.01), `${held.text}, ${byHand.toFixed(3)} by hand`);
await shot('simulator');
await page.$eval('[data-joint="Shoulder"] input', (e) => { e.value = 80; e.dispatchEvent(new Event('input', { bubbles: true })); });
await run(3);
check('a slider sends a joint somewhere', near((await read('Shoulder')).at, 80, 1e-2), JSON.stringify(await read('Shoulder')));
await row('Upright');
await run(4);
check('a named position sends them all', near((await read('Shoulder')).at, 90, 1e-2) && near((await read('Elbow')).at, 0, 1e-2));
await row('Reach'); await run(4);
await page.click('[data-testid=sim-strength]'); await page.keyboard.type('2'); await page.keyboard.press('Tab');
await run(2);
const weak = await read('Shoulder');
check('a motor that’s too weak lets the arm down, and is marked', weak.at < 30 && !!(await page.$('.sim-load.weak')), JSON.stringify(weak));
await page.click('[data-testid=sim-motors]');
await run(20);
const limp = await read('Shoulder');
check('with the motors off it hangs at its limit', limp.text === 'Off' && Math.abs(limp.at) < 1.5, JSON.stringify(limp));
await page.click('[data-testid=sim-run]');
await page.waitForFunction((t0) => window.schmishape.robot.simulation.now.time > t0, { timeout: 10000 }, await page.evaluate(() => window.schmishape.robot.simulation.now.time)).catch(() => {});
const time = await page.evaluate(() => window.schmishape.robot.simulation.now.time);
check('it runs by itself', await page.waitForFunction((t0) => window.schmishape.robot.simulation.now.time > t0 + 0.1, { timeout: 10000 }, time).then(() => true, () => false), `from ${time}`);
const box = await (await page.$('[data-testid=viewport]')).boundingBox();
await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.5);
check('a click in the view doesn’t close it', !!(await page.$('[data-testid=simulator]')));
await shot('simulator-limp');
await page.click('[data-testid=sim-reset]');
check('reset puts it back', near((await joints()).Shoulder, 38, 1e-6) && (await page.$eval('[data-testid=sim-run]', (e) => e.textContent.trim())) === 'Run');
await page.click('[data-testid=sim-motors]');
await page.click('[data-testid=sim-strength]', { count: 3 }); await page.keyboard.press('Backspace'); await page.keyboard.press('Tab');
await row('Pick'); await run(4);
await page.click('[data-testid=sim-keep]');
await settle(400);
check('a pose can be kept, as one change', !(await page.$('[data-testid=simulator]')) && near((await joints()).Shoulder, 43, 1e-2), JSON.stringify(await joints()));
await page.keyboard.down('Control'); await page.keyboard.press('z'); await page.keyboard.up('Control');
await settle(400);
check('that undo takes back', near((await joints()).Shoulder, 38, 1e-6));

console.log('the robot as a file');
await page.click('[data-testid=file-menu]');
await page.$eval('.app-menu [data-command="export.urdf"]', (e) => e.click());
await page.waitForSelector('[data-testid=robot-panel]');
check('it says what the robot is', /8 links and 7 moving joints/.test(await page.$eval('[data-testid=robot-what]', (e) => e.textContent)), await page.$eval('[data-testid=robot-what]', (e) => e.textContent));
await shot('robot-panel');
const hit = await page.$eval('[data-testid=robot-save]', (e) => { const r = e.getBoundingClientRect(); const o = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return o === e ? 'the button' : `${o?.tagName} ${o?.className}`; });
check('nothing covers the button', hit === 'the button', hit);
await page.click('[data-testid=robot-save]');
await page.waitForFunction(() => window.saves.length === 1, { timeout: 15000, polling: 100 });
const saved = await page.evaluate(() => window.saves[0]);
const zip = Buffer.from(saved.data, 'base64').toString('latin1');
check('it saves one zip, with the URDF and each mesh once', saved.name === 'Robot arm.zip' && zip.includes('robot_arm/robot_arm.urdf') && zip.split('robot_arm/meshes/').length - 1 === 26, saved.name);
await page.select('[data-testid=robot-paths]', 'package');
await page.click('[data-testid=robot-save]');
await page.waitForFunction(() => window.saves.length === 2);
check('or a ROS package', Buffer.from((await page.evaluate(() => window.saves[1].data)), 'base64').toString('latin1').includes('package://robot_arm/meshes/'));
await t.done();
