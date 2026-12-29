// A second desk lamp built by hand, and what got in the way of its assembly: nuts on copied screws, screws on washers,
// holes looked straight into, one hinge of a chain, mates that put parts into each other, and how large it's all shown.
// Usage: node scripts/smoke-lamp2-assembly.mjs [url] [screenshot dir] [only=part of a heading]
import { readFileSync } from 'node:fs';
import { open } from './harness.mjs';

const t = await open('lamp2-assembly');
const { page, check, settle, shot, wait, near } = t;
const only = process.argv.find((a) => a.startsWith('only='))?.slice(5);
const say = (v) => JSON.stringify(v, (_, x) => (typeof x === 'number' ? Number(x.toFixed(4)) : x));
const LAMP = readFileSync(new URL('./desk-lamp-2.schmishape', import.meta.url), 'utf8');

const lamp = async () => {
  await Promise.all([page.waitForNavigation({ waitUntil: 'load' }), page.evaluate((x) => void window.schmishape.openDocumentFile(x, 'desk-lamp-2.schmishape'), LAMP)]);
  await page.waitForFunction(() => window.schmishape?.engine && !document.querySelector('.spinner'), { timeout: 60000 });
  await settle(500);
  await page.evaluate(() => window.schmishape.tabs.activateTab('t2'));
  await page.waitForFunction(() => window.schmishape.assembly.asm().instances.length === 13 && window.schmishape.mesh()?.indices.length, { timeout: 60000 });
  await settle(500);
};
/** Where a place on a part is on the screen. */
const onScreen = (id, local) => page.evaluate((id, [a, b, c]) => {
  const s = window.schmishape, { p, q: [x, y, z, w] } = s.assembly.instanceById(id).pose, tx = 2 * (y * c - z * b), ty = 2 * (z * a - x * c), tz = 2 * (x * b - y * a);
  const o = s.view.renderer.camera.project([a + w * tx + y * tz - z * ty + p[0], b + w * ty + z * tx - x * tz + p[1], c + w * tz + x * ty - y * tx + p[2]]), r = document.querySelector('[data-testid=viewport]').getBoundingClientRect();
  return [o[0] + r.left, o[1] + r.top];
}, id, local);
const joints = () => page.evaluate(() => Object.fromEntries([...window.schmishape.assembly.jointValues()].filter(([, v]) => v.turn !== undefined).map(([k, v]) => [k, v.turn])));
/** A drag as a hand does it, with the button still down at the end. */
const drag = async (from, to, steps = 14) => {
  await page.mouse.move(from[0] - 9, from[1] + 6);
  await page.mouse.move(...from, { steps: 3 });
  await wait(30);
  await page.mouse.down();
  for (let k = 1; k <= steps; k++) { await page.mouse.move(from[0] + ((to[0] - from[0]) * k) / steps + Math.sin(k) * 2 * (1 - k / steps), from[1] + ((to[1] - from[1]) * k) / steps); await wait(25); }
  await wait(250);
};
const keys = async (...k) => { for (const x of k.slice(0, -1)) await page.keyboard.down(x); await page.keyboard.press(k.at(-1)); for (const x of k.slice(0, -1).reverse()) await page.keyboard.up(x); };
const look = async (way, target = [80, 0, 60], halfH = 170) => { await page.evaluate((w, target, halfH) => { const c = window.schmishape.view.renderer.camera; c.animateTo({ target, rot: c.viewRot(w), halfH }, 0); }, way, target, halfH); await settle(200); };
const text = (id) => page.evaluate((i) => document.querySelector(`[data-testid="${i}"]`)?.textContent ?? null, id);
const press = async (s) => { await page.$eval(s, (e) => e.click()); await settle(200); };
const interference = async () => { if (!(await page.$('[data-testid=travel-check]'))) { await t.command('asm.interference'); await page.waitForSelector('[data-testid=travel-check]'); } await page.waitForFunction(() => !document.querySelector('[data-testid=clashes-busy], .report-busy') && /./.test(document.querySelector('[data-testid=no-clashes], [data-testid=clashes]')?.textContent ?? ''), { timeout: 100000 }); await settle(100); };
const part = async (name, run) => { if (only && !name.toLowerCase().includes(only.toLowerCase())) return; console.log(`\n${name}`); await lamp(); await run(); };
const undo = async () => { await keys('Control', 'KeyZ'); await settle(250); };
/** A click as a hand does it, a little beside where it's meant. */
const click = async ([x, y], [dx, dy] = [2, -1]) => { await page.mouse.move(x + 25, y + 18); await wait(30); await page.mouse.move(x + dx, y + dy, { steps: 3 }); await settle(500); await page.mouse.down(); await page.mouse.up(); await settle(400); };
const data = () => page.evaluate(() => { const a = window.schmishape.assembly; return JSON.parse(JSON.stringify({ ...a.asm(), names: a.asm().instances.map((i) => a.instanceName(i)), copies: a.copies().map((c) => ({ id: c.id, of: c.of.id, p: c.pose.p })) })); });
const drop = (...ids) => page.evaluate((ids) => window.schmishape.assembly.deleteInstances(ids), ids).then(() => settle(300));
const front = async () => { await keys('Shift', 'Digit1'); await settle(600); await page.keyboard.press('KeyF'); await settle(600); };
const free = () => page.evaluate(() => document.body.innerText.match(/(\d+) freedoms? left/)?.[1]);
const toasts = () => page.evaluate(() => [...document.querySelectorAll('.toast')].map((e) => e.innerText).join(' | '));
const write = async (sel, v) => { await page.focus(sel); await page.$eval(sel, (e) => e.select()); await page.keyboard.type(String(v)); await page.keyboard.press('Tab'); await settle(300); };
/** The dialog for standard parts with this kind, fastened or not, and in every place like it or not. */
const standard = async (kind, fasten, every) => {
  await t.command('asm.standard');
  await page.waitForSelector('[data-testid=standard-kind]');
  await page.select('[data-testid=standard-kind]', kind);
  await page.evaluate((f, e) => { const box = [...document.querySelectorAll('label.check')].find((l) => /Fasten/.test(l.innerText)).querySelector('input'); if (box.checked !== f) box.click(); const all = document.querySelector('[data-testid=standard-every]'); if (all.checked !== e) all.click(); }, fasten, every);
  await settle(400);
};
/** A tool as Claude calls it. */
const call = async (tool, args = {}) => {
  const r = await page.evaluate((n, a) => window.schmishape.runTool(n, a), tool, args), said = r.content.map((c) => c.text ?? '').join('\n');
  await settle(200);
  let json = null;
  try { json = JSON.parse(said); } catch { /* Refused in words. */ }
  return { ok: !r.isError, json, said };
};
const does = async (tool, args) => { const r = await call(tool, args); if (!r.ok) check(`${tool} works`, false, r.said.slice(0, 300)); return r.json; };
/** A part of one's own from the Insert list, following the pointer. */
const carry = async (studio, fasten = true) => {
  await t.command('asm.insert');
  await page.waitForSelector('[data-testid=insert-dialog] .insert-row', { timeout: 8000 });
  await page.evaluate((f) => { const box = [...document.querySelectorAll('label.check')].find((l) => /Fasten/.test(l.innerText)).querySelector('input'); if (box.checked !== f) box.click(); }, fasten);
  const h = await page.evaluateHandle((n) => [...document.querySelectorAll('.insert-group')].find((x) => x.querySelector('.studio').textContent.trim() === n)?.querySelector('.part'), studio);
  const r = await h.asElement().boundingBox();
  await page.mouse.click(r.x + 40, r.y + r.height / 2);
  await page.waitForFunction(() => window.schmishape.placing.placing(), { timeout: 8000 });
  await settle(200);
};
/** Studios with a round pin each, by their names, radii and lengths, and back in the lamp's assembly. */
const pins = async (...list) => {
  for (const [name, radius, height] of list) {
    await does('tab_new', { kind: 'part-studio', name });
    await does('feature_add', { feature: { type: 'solid', shape: 'cylinder', radius, height, at: { origin: [0, 0, 0] }, mode: 'new_body' } });
  }
  await page.evaluate(() => window.schmishape.tabs.activateTab('t2'));
  await page.waitForFunction(() => window.schmishape.assembly.asm().instances.length > 5 && window.schmishape.mesh()?.indices.length, { timeout: 60000 });
  await settle(400);
};
/** Where the shaft of a screw or of its copy comes out, `up` mm from its end, on the screen. */
const tip = (id, up = 1) => page.evaluate((id, up) => {
  const s = window.schmishape, a = s.assembly, c = a.copies().find((x) => x.id === id), { p, q: [x, y, z, w] } = c ? c.pose : a.instanceById(id).pose, h = a.partOf(c ? c.of : a.instanceById(id)).min[2] + up;
  const o = s.view.renderer.camera.project([p[0] + h * 2 * (x * z + w * y), p[1] + h * 2 * (y * z - w * x), p[2] + h * (1 - 2 * (x * x + y * y))]), r = document.querySelector('[data-testid=viewport]').getBoundingClientRect();
  return [o[0] + r.left, o[1] + r.top];
}, id, up);
/** From behind, a little from above, where the screws come out. */
const behind = async () => { await page.evaluate(() => { const c = window.schmishape.view.renderer.camera, q = [0.18, 0.47, 0.8, 0.32], n = Math.hypot(...q); c.animateTo({ target: c.target, rot: q.map((v) => v / n), halfH: c.halfH }, 0); }); await settle(200); await page.keyboard.press('KeyF'); await settle(600); };

await part('A nut on a copied screw', async () => {
  check('the copy is counted with the instances, and has a row under its screw', /\(14\)/.test(await page.$eval('.panel.features h2', (e) => e.innerText)) && (await page.$$eval('.asm-copies', (r) => r.map((e) => `${e.dataset.copies} ${e.innerText.trim()}`))).join() === 'i19 1 copy');
  await drop('i24');
  await front();
  await behind();
  await standard('iso4032', true, false);
  await click(await tip('r21.1.i19'));
  let d = await data();
  check('with one on the screw already, that one is copied along', d.replicates[0].of.join() === 'i19,i22' && d.copies.length === 2 && d.instances.length === 12 && near(d.copies[1].p[1], 4, 1e-3), say([d.replicates[0].of, d.copies]));
  await shot('copied-nut');
  await keys('Escape');
  await undo();
  check('as one step to undo', (await data()).copies.length === 1);
  await drop('i22');
  await standard('iso4032', true, false);
  await click(await tip('r21.1.i19'));
  d = await data();
  const m = d.mates.at(-1), nut = d.instances.at(-1);
  check('with none there it goes on the screw itself, with a mate, and from there on its copy', m.b === 'i19' && m.a === nut.id && d.replicates[0].of.includes(nut.id) && d.copies.some((c) => c.of === nut.id && near(c.p[0], d.copies[0].p[0], 1e-3) && near(c.p[2], d.copies[0].p[2], 1e-3)), say([m.a, m.b, d.copies]));
  check('and nothing is loose', (await free()) === '3', await free());
  await keys('Escape');
  await undo();
  await standard('iso4032', true, true);
  await click(await tip('i19'));
  d = await data();
  check('ticked, one on the screw goes on every copy of it', d.replicates[0].of.length === 2 && d.copies.length === 2, say(d.copies));
  await keys('Escape');
  await undo();
  await standard('iso4032', false, false);
  await click(await tip('r21.1.i19'));
  d = await data();
  check('without a mate asked for, it’s put down on the copy alone', d.copies.length === 1 && near(d.instances.at(-1).pose.p[0], d.copies[0].p[0], 1e-3) && near(d.instances.at(-1).pose.p[1], 4, 1e-3), say(d.instances.at(-1).pose.p));
});

await part('A screw on a washer', async () => {
  await drop('i11', 'i13');
  await front();
  await standard('iso4762', true, false);
  await click(await onScreen('i9', [0, 0, 0]));
  let d = await data(), m = d.mates.at(-1);
  check('pointed at the washer’s hole, its head lies on the washer and not in it', m.b === 'i9' && near(d.instances.at(-1).pose.p[1], -11.2, 1e-3), say([m.b, d.instances.at(-1).pose.p]));
  check('it’s as long as before, and nothing runs into anything', /M5×30/.test(d.names.at(-1)), d.names.at(-1));
  await keys('Escape');
  await undo();
  await standard('iso4032', true, false);
  await click(await onScreen('i9', [4, 0, 0]));
  d = await data(); m = d.mates.at(-1);
  check('a nut lies on it too, pointed at the washer’s ring', m.b === 'i9' && near(d.instances.at(-1).pose.p[1], -11.2, 1e-3), say([m.b, d.instances.at(-1).pose.p]));
  await keys('Escape');
  await undo();
  await standard('iso7089', true, false);
  await click(await onScreen('i9', [0, 0, 0]));
  await click(await onScreen('i9', [0, 0, 0]), [-2, 2]);
  d = await data();
  check('washers go on washers', near(d.instances.at(-1).pose.p[1], -12.2, 1e-3) && near(d.instances.at(-2).pose.p[1], -11.2, 1e-3), say(d.instances.slice(-2).map((i) => i.pose.p)));
  await keys('Escape');
  await lamp();
  await standard('iso4762', true, false);
  await page.$eval('[data-testid=standard-length]', (e) => { e.value = '16'; e.dispatchEvent(new Event('change', { bubbles: true })); });
  await settle(200);
  await page.click('button[aria-label="Put it at the origin"]');
  await wait(400);
  await page.click('button[aria-label="Put it at the origin"]');
  await page.waitForFunction(() => /runs into/.test([...document.querySelectorAll('.toast')].map((e) => e.innerText).join()), { timeout: 20000 }).catch(() => {});
  check('put where something is, it’s said, and of two put in quickly after each other for both', /now runs into.*and so do(es)? \d+ more/.test(await toasts()), await toasts());
});

await part('A hole looked straight into', async () => {
  await drop('i26');
  await keys('Shift', 'Digit6');
  await settle(600);
  await page.keyboard.press('KeyF');
  await settle(600);
  const hole = await onScreen('i1', [30, -4, -80.2]);
  await standard('iso4762', true, false);
  await page.mouse.move(hole[0] + 60, hole[1]);
  await page.mouse.move(hole[0] + 2, hole[1] + 1, { steps: 4 });
  await settle(600);
  check('in its middle, with the other jaw behind it, it’s found', /M8 tapped in/.test(await text('standard-place')), await text('standard-place'));
  await shot('hole-from-below');
  await click(hole);
  const d = await data(), m = d.mates.at(-1);
  check('and a click puts the screw in it', m.b === 'i1' && /M8/.test(d.names.at(-1)) && near(d.instances.at(-1).pose.p[0], 12.5018, 1e-3), say([m.b, d.names.at(-1), d.instances.at(-1).pose.p]));
  await keys('Escape');
  await undo();
  await t.command('asm.mate.revolute');
  await click(hole, [5, 4]);
  const first = await page.evaluate(() => window.schmishape.assembly.mateDraft()?.first);
  check('a mate connector is had in its middle too', first?.instance === 'i1' && first.connector.how === 'center' && near(first.connector.frame.z[2], -1) && near(first.connector.frame.o[2], -80.2, 1e-3), say(first));
});

await part('One hinge by itself', async () => {
  await front();
  const start = await joints(), o = await page.evaluate(() => { const a = window.schmishape.assembly; return a.asm().mates.find((m) => m.id === 'm7').ca.frame.o; });
  const hinge = await onScreen('i4', o), grab = await onScreen('i4', [-20, -45, 20]), r = Math.hypot(grab[0] - hinge[0], grab[1] - hinge[1]), a0 = Math.atan2(grab[1] - hinge[1], grab[0] - hinge[0]);
  await page.mouse.move(...grab);
  await page.mouse.down();
  for (let k = 1; k <= 14; k++) { const a = a0 + k * 0.03; await page.mouse.move(hinge[0] + r * Math.cos(a) + ((k % 3) - 1) * 5, hinge[1] + r * Math.sin(a) + (k % 2 ? 4 : -4)); await wait(30); }
  await page.mouse.up();
  await settle(300);
  let now = await joints();
  check('dragged round its hinge by a rough hand, the head turns and the arms stay', near(now.m5, start.m5, 1e-3) && near(now.m6, start.m6, 1e-3) && Math.abs(Math.abs(now.m7 - start.m7) - 24) < 4, say([start, now]));
  await undo();
  await drag(grab, [grab[0] - 140, grab[1] - 120]);
  await page.mouse.up();
  await settle(300);
  now = await joints();
  check('pulled further than its hinge goes, the arms come along', Math.abs(now.m6 - start.m6) > 3, say(now));
  await undo();
  check('each hinge says its angle', (await page.$$eval('[data-mate] .asm-joint', (b) => b.map((e) => e.innerText))).join() === '-92°,108.2°,160.8°', say(await page.$$eval('[data-mate] .asm-joint', (b) => b.map((e) => e.innerText))));
  const type = async (v) => { await page.click('[data-mate=m7] .asm-joint'); await wait(100); await page.keyboard.type(v); await page.keyboard.press('Enter'); await settle(400); };
  await type('200');
  now = await joints();
  check('and takes another, with the others as they were', near(now.m7, 200, 1e-3) && near(now.m5, start.m5, 1e-3) && near(now.m6, start.m6, 1e-3), say(now));
  await type('300');
  check('but none past its limits, which it says', near((await joints()).m7, 200, 1e-3) && /goes from 90° to 270°/.test(await toasts()), await toasts());
  await undo();
  check('as one step to undo', near((await joints()).m7, start.m7, 1e-3));
});

await part('Mates that keep parts out of each other', async () => {
  const was = (await data()).mates.find((m) => m.id === 'm5');
  check('mates that were there have what they had', was.back === undefined && was.flip === true && was.offset.z === -0.2);
  await page.evaluate(() => window.schmishape.assembly.change((d) => { Object.assign(d, { mates: [], replicates: [], explodes: [], positions: [], instances: d.instances.filter((i) => ['i1', 'i2', 'i3', 'i4'].includes(i.id)) }); d.instances.forEach((i, n) => { i.pose = { p: [n * 150, 0, 0], q: [0, 0, 0, 1] }; }); }));
  await settle(300);
  await keys('Shift', 'Digit7');
  await settle(500);
  await page.keyboard.press('KeyF');
  await settle(600);
  const draft = () => page.evaluate(() => { const d = window.schmishape.assembly.mateDraft(); return { flip: d.flip, back: d.back }; }), at = (id) => page.evaluate((i) => window.schmishape.assembly.instanceById(i).pose.p, id);
  await t.command('asm.mate.revolute');
  await click(await onScreen('i2', [0, -8, 0]));
  await click(await onScreen('i1', [-17.5, -10.2, 0]).then(() => page.evaluate(() => { const s = window.schmishape, a = s.assembly, i = a.instanceById('i1'), e = a.partOf(i).edges.find((x) => x?.center && x.radius > 2.5 && x.radius < 3 && Math.abs(x.center[1] - i.pose.p[1]) > 9 && x.center[1] < 0), o = s.view.renderer.camera.project(e.center.map((v, k) => v + i.pose.p[k])), r = document.querySelector('[data-testid=viewport]').getBoundingClientRect(); return [o[0] + r.left, o[1] + r.top]; })));
  const side = await draft(), zero = await at('i2');
  check('the first part goes on the side where it isn’t in the second', side.flip === true, say([side, zero]));
  await shot('mate-side');
  await write('[data-testid=mate-offset-z]', 5);
  const five = await at('i2');
  check('a positive offset takes them apart', near(five[1] - zero[1], -5, 1e-3), say([zero, five]));
  await page.keyboard.press('Enter');
  await settle(400);
  check('nothing runs into anything', await page.evaluate(() => window.schmishape.assembly.asm().mates[0]?.offset.z) === 5);
  await page.evaluate(() => window.schmishape.assembly.editMate(window.schmishape.assembly.asm().mates[0].id));
  await settle(300);
  check('opened again it’s as it was', near((await at('i2'))[1], five[1], 1e-3) && await page.$eval('[data-testid=mate-offset-z]', (e) => e.value) === '5');
  await page.keyboard.press('Escape');
  await settle(300);
  const kept = await page.evaluate(() => window.schmishape.runTool('assembly_show', {}).then((r) => r.content.map((c) => c.text ?? '').join('')));
  check('Claude is told which way its offset goes', /offset_z_away_from_second/.test(kept));
});

await part('All of it in view', async () => {
  const wide = () => page.evaluate(() => { const s = window.schmishape, c = s.view.renderer.camera, m = s.mesh().positions; let b = [Infinity, Infinity, -Infinity, -Infinity]; for (let i = 0; i < m.length; i += 3) { const [x, y] = c.project([m[i], m[i + 1], m[i + 2]]); b = [Math.min(b[0], x), Math.min(b[1], y), Math.max(b[2], x), Math.max(b[3], y)]; } return b; });
  await keys('Shift', 'Digit7');
  await settle(600);
  await page.keyboard.press('KeyF');
  await settle(700);
  let b = await wide();
  check('F has it fill the window', b[3] - b[1] > 640 && b[1] > 40 && b[3] < 860, say(b));
  await shot('fitted');
  await t.command('asm.explode');
  await settle(300);
  check('an exploded view with nothing in it can be undone', !(await page.$eval('button[aria-label^="Undo"]', (e) => e.disabled)));
  await undo();
  check('which takes it away again', !(await page.$('[data-testid=explode-all]')) && (await data()).explodes.length === 1);
  await t.command('asm.explode');
  await press('[data-testid=explode-all]');
  await page.waitForFunction(() => window.schmishape.assembly.asm().explodes.at(-1).steps.length > 3, { timeout: 30000 });
  await settle(800);
  const steps = (await data()).explodes.at(-1).steps, std = (i) => ['i9', 'i11', 'i13', 'i15', 'i17', 'i19', 'i22', 'i24'].includes(i);
  check('every screw, nut and washer leaves along its screw', steps.filter((s) => s.instances.every(std)).length >= 5 && steps.filter((s) => s.instances.every(std)).every((s) => near(s.shift[0], 0, 1e-3) && near(s.shift[2], 0, 1e-3)), say(steps));
  await page.keyboard.press('KeyF');
  await settle(800);
  b = await wide();
  check('and F fills the window with that too', Math.max((b[3] - b[1]) / 900, (b[2] - b[0]) / 900) > 0.65 && b[1] > 40 && b[3] < 860 && b[0] > 230 && b[2] < 1140, say(b));
  await shot('exploded');
});

await part('From where to where they touch', async () => {
  await page.evaluate(() => window.schmishape.assembly.change((d) => { delete d.mates.find((m) => m.id === 'm7').limits; }));
  await interference();
  await page.select('[data-testid=travel-what]', 'm7.turn');
  await write('[data-testid=travel-from]', -60);
  await write('[data-testid=travel-to]', 60);
  await write('[data-testid=travel-places]', 13);
  await page.evaluate(() => window.schmishape.assembly.selectInstances(['i3', 'i4']));
  await page.select('[data-testid=travel-of]', 'between');
  await press('[data-testid=travel-check]');
  await page.waitForSelector('[data-testid=travel-clashes]', { timeout: 100000 });
  const said = await text('travel-stretch'), tips = await page.$$eval('[data-testid=travel-stretch] div', (l) => l.map((e) => e.dataset.tip));
  check('the check says from which angle to which', /^From -?\d+° to -?\d+°$/.test(said), said);
  check('and where they’re clear of each other beside that', tips.every((x) => /Clear of each other at -?\d+°/.test(x)), say(tips));
  await shot('stretch');
});

await part('A place that’s taken on the original', async () => {
  await drop('i24', 'i22');
  await front();
  await behind();
  await standard('iso7089', true, false);
  await click(await tip('i19'));
  let d = await data();
  check('a washer goes on the screw, and only on that one', d.mates.at(-1).b === 'i19' && d.copies.length === 1, say([d.mates.at(-1).b, d.copies]));
  await page.keyboard.press('Escape');
  await settle(200);
  const mates = d.mates.length;
  await standard('iso4032', true, false);
  await click(await tip('r21.1.i19'));
  d = await data();
  const nut = d.instances.at(-1).pose.p;
  check('a nut on its copy, where the washer is on the original, is put down there without a mate', d.names.length === 13 && d.mates.length === mates && d.copies.length === 1 && near(nut[0], d.copies[0].p[0], 1e-3) && near(nut[2], d.copies[0].p[2], 1e-3), say([d.mates.length - mates, nut, d.copies]));
  check('and it’s said why', /M5×25 <1> has something else there, so this one is only put down, without a mate/.test(await toasts()), await toasts());
});

await part('Own parts on copies', async () => {
  await pins(['Cap', 2.5, 4], ['Long cap', 2.5, 9]);
  await front();
  await behind();
  await carry('Cap');
  const end = await tip('r21.1.i19', 0);
  await page.mouse.move(end[0] + 30, end[1] + 20);
  await page.mouse.move(end[0] + 2, end[1] - 1, { steps: 4 });
  await settle(300);
  const hint = await page.evaluate(() => document.querySelector('.hint, [data-testid=hint]')?.textContent ?? '');
  check('it snaps to the copy, and says it’s one', (await page.evaluate(() => window.schmishape.placing.placingNow()?.onto?.instance)) === 'r21.1.i19' && /a copy, and on 1 more like it/.test(await page.evaluate(() => document.body.innerText)), hint);
  await shot('own-on-copy');
  await click(end);
  let d = await data(), m = d.mates.at(-1), cap = d.instances.at(-1);
  check('a click fastens it to the original, and it comes along on the copy', m.a === cap.id && m.b === 'i19' && d.replicates[0].of.includes(cap.id) && d.copies.some((c) => c.of === cap.id && near(c.p[0], d.copies[0].p[0], 1e-3) && near(c.p[2], d.copies[0].p[2], 1e-3)), say([m.a, m.b, d.copies]));
  const held = await free();
  check('and nothing is loose', held === '3', held);
  await page.keyboard.press('Escape');
  await undo();
  check('as one step to undo', (await data()).copies.length === 1);
  await carry('Cap');
  await click(await tip('i19', 0));
  d = await data();
  check('on the original it’s only there', d.mates.at(-1).b === 'i19' && d.copies.length === 1);
  await page.keyboard.press('Escape');
  await carry('Long cap');
  await click(await tip('r21.1.i19', 0));
  let e = await data();
  check('another part, where that one is on the original, is put down without a mate, and it’s said', e.instances.length === d.instances.length + 1 && e.mates.length === d.mates.length && e.copies.length === 1 && /has something else there/.test(await toasts()), say([e.mates.length, d.mates.length, await toasts()]));
  await page.keyboard.press('Escape');
  await undo();
  await carry('Cap');
  await click(await tip('r21.1.i19', 0));
  e = await data();
  check('the same one again has the one there copied along', e.instances.length === d.instances.length && e.copies.length === 2, say(e.copies));
  await page.keyboard.press('Escape');
  await undo();
  await carry('Cap', false);
  await click(await tip('r21.1.i19', 0));
  e = await data();
  check('without a mate asked for, it’s put down on the copy alone', e.mates.length === d.mates.length && e.copies.length === 1 && near(e.instances.at(-1).pose.p[0], e.copies[0].p[0], 1e-3), say(e.instances.at(-1).pose.p));
});

await part('Own parts in a hole looked straight into', async () => {
  await drop('i26');
  await pins(['Stud', 3.3, 20], ['Drum', 20, 5]);
  await keys('Shift', 'Digit6');
  await settle(600);
  await page.keyboard.press('KeyF');
  await settle(600);
  const hole = await onScreen('i1', [30, -4, -80.2]), onto = () => page.evaluate(() => window.schmishape.placing.placingNow()?.onto ?? null);
  await carry('Stud');
  await page.mouse.move(hole[0] + 60, hole[1]);
  await page.mouse.move(hole[0] + 3, hole[1] - 2, { steps: 4 });
  await settle(300);
  check('a pin that fits goes in from its open middle', (await onto())?.instance === 'i1', say(await onto()));
  await shot('own-in-hole');
  await click(hole, [4, 3]);
  const d = await data(), m = d.mates.at(-1), p = d.instances.at(-1).pose.p;
  check('and a click fastens it there', m.a === d.instances.at(-1).id && m.b === 'i1' && near(p[0], 12.5018, 1e-3) && near(p[1], 0, 1e-3), say([m.b, p]));
  await page.keyboard.press('Escape');
  await undo();
  await carry('Drum');
  await page.mouse.move(hole[0] + 60, hole[1]);
  await page.mouse.move(hole[0] + 3, hole[1] - 2, { steps: 4 });
  await settle(300);
  const z = await page.evaluate(() => window.schmishape.placing.placingNow()?.pose.p[2]);
  check('one that doesn’t go in goes on what’s seen through it', z > 5, say([z, await onto()]));
});

await part('A countersunk screw’s size', async () => {
  await drop('i26');
  const add = await does('standard_part_add', { kind: 'iso10642', size: 'M5', length: 20, instance: 'i1', face: 'f19:bore.3' }), id = add.added[0];
  const now = () => page.evaluate((id) => { const a = window.schmishape.assembly, m = a.asm().mates.find((x) => x.a === id); return { z: a.instanceById(id).pose.p[2], offset: m.offset.z, back: !!m.back }; }, id);
  const five = await now();
  await does('instance_edit', { instance: id, size: 'M6' });
  const six = await now(), up = (13.44 - 11.2) / 2;
  check('a larger head stands higher, by half of what it’s wider, on a mate as they always were', near(six.z - five.z, up, 1e-6) && near(six.offset - five.offset, up, 1e-6) && !six.back, say([five, six]));
  await does('instance_edit', { instance: id, size: 'M5' });
  check('and back', near((await now()).z, five.z, 1e-6));
  await page.evaluate((id) => window.schmishape.assembly.change((d) => { const m = d.mates.find((x) => x.a === id); m.back = true; m.offset.z = -m.offset.z; }), id);
  await settle(300);
  const other = await now();
  check('a mate whose offset counts the other way has it in the same place', near(other.z, five.z, 1e-6) && near(other.offset, -five.offset, 1e-6) && other.back, say(other));
  await does('instance_edit', { instance: id, size: 'M6' });
  const its = await now();
  check('and its larger head stands just as high', near(its.z, six.z, 1e-6) && near(its.offset, -six.offset, 1e-6), say([six, its]));
});

await part('What Claude puts on washers', async () => {
  await drop('i11', 'i13');
  const hole = { instance: 'i1', face: 'f15:side.1{f10:end}' }, y = async (r) => (await data()).instances.find((i) => i.id === r.added[0]).pose.p[1];
  let r = await does('standard_part_add', { kind: 'iso4762', ...hole });
  check('the end with nothing on it takes a screw, and the washer on the other is told of', near(await y(r), 10.2, 1e-3) && /^i9 .*other_side: true/.test(r.on_the_other_side ?? ''), say([await y(r), r.on_the_other_side]));
  await undo();
  r = await does('standard_part_add', { kind: 'iso4762', ...hole, other_side: true });
  check('a screw lies on the washer, and it’s said', near(await y(r), -11.2, 1e-3) && /^i9 /.test(r.lies_on ?? '') && !r.runs_into, say(r));
  await undo();
  for (const kind of ['iso4032', 'iso7089']) {
    r = await does('standard_part_add', { kind, ...hole, other_side: true });
    check(`and so does a ${kind === 'iso4032' ? 'nut' : 'washer'}`, near(await y(r), -11.2, 1e-3) && /^i9 /.test(r.lies_on ?? ''), say(r.lies_on));
    await undo();
  }
  for (const face of ['f2:side.0', 'f2:hole.0.side.0']) {
    r = await does('standard_part_add', { kind: 'iso4762', instance: 'i9', face });
    check(`given the washer’s ${face === 'f2:side.0' ? 'outside' : 'hole'}, it’s on its free side`, near(await y(r), -11.2, 1e-3) && /M5×30/.test(r.part), say([await y(r), r.part]));
    await undo();
  }
  await does('standard_part_add', { kind: 'iso7089', ...hole, other_side: true });
  r = await does('standard_part_add', { kind: 'iso4762', ...hole, other_side: true });
  check('on two washers it’s on the upper one', near(await y(r), -12.2, 1e-3), say(await y(r)));
  await drop('i19', 'i22', 'i17', 'i24', 'i15');
  const arm = { instance: 'i3', face: 'f2:side.6' };
  const w = await does('standard_part_add', { kind: 'iso7089', size: 'M5', ...arm, every_like_hole: true });
  r = await does('standard_part_add', { kind: 'iso4762', length: 25, ...arm, every_like_hole: true });
  let d = await data();
  check('with every_like_hole it’s copied along with the washers', new RegExp(`^${w.added[0]} `).test(r.lies_on ?? '') && r.copied_by?.join() === w.replicate && r.copies === 1 && d.copies.filter((c) => c.of === r.added[0]).length === 1, say([w, r]));
});

await part('The side Claude’s mates are on', async () => {
  await page.evaluate(() => window.schmishape.assembly.change((d) => { Object.assign(d, { mates: [], replicates: [], explodes: [], positions: [], instances: d.instances.filter((i) => ['i1', 'i2'].includes(i.id)) }); d.instances.forEach((i, n) => { i.pose = { p: [n * 150, 0, 0], q: [0, 0, 0, 1] }; }); }));
  await settle(300);
  const ends = { type: 'revolute', first: { instance: 'i2', face: 'f2:end', near: [0, -8, 0] }, second: { instance: 'i1', face: 'f15:side.1{f10:end}', near: [0, -14, 0] } }, y = async () => (await data()).instances[1].pose.p[1];
  let r = await does('mate_set', ends);
  const clear = await y(), chosen = (await data()).mates[0];
  check('with no side given it’s the clear one, which the answer says', r.side_chosen?.flip === false && !r.side_chosen.note && /positive/.test(r.side_chosen.offset_z) && near(clear, -22.2, 1e-3) && !chosen.flip, say([r.side_chosen, clear]));
  await does('mate_set', { id: r.mate, offset: { z: 5 } });
  check('and a positive offset takes them apart', near((await y()) - clear, -5, 1e-3), say([clear, await y()]));
  const shown = (await call('assembly_show')).json.mates[0];
  await undo();
  await undo();
  r = await does('mate_set', { type: shown.type, first: shown.first, second: shown.second, flip: shown.flip, offset: shown.offset, offset_z_away_from_second: shown.offset_z_away_from_second });
  check('what assembly_show says of it makes the same one again', near((await y()) - clear, -5, 1e-3) && !r.side_chosen, say([shown, await y()]));
  await undo();
  r = await does('mate_set', { ...ends, flip: true });
  check('a side that’s given is kept, though they’re in each other', !r.side_chosen && (await data()).mates[0].flip === true && Math.abs((await y()) - clear) > 1, say([r.side_chosen, await y()]));
  await undo();
  r = await does('mate_set', { ...ends, flip: false, offset: { z: 5 } });
  check('and its offset counts as it always did', near((await y()) - clear, 5, 1e-3) && !(await data()).mates[0].back, say(await y()));
});

if (!only || 'the parts list'.includes(only)) {
  console.log('\nThe parts list');
  await lamp();
  await t.command('asm.parts');
  await page.evaluate(() => { window.said = new Set(); const look = () => { const e = document.querySelector('[data-testid=parts-none]'); if (e) window.said.add(e.textContent); }; new MutationObserver(look).observe(document.body, { subtree: true, childList: true, characterData: true }); look(); });
  await page.evaluate(() => window.schmishape.tabs.activateTab('t1'));
  await settle(300);
  await page.evaluate(() => window.schmishape.tabs.activateTab('t2'));
  await page.waitForFunction(() => /Head/.test(document.querySelector('[data-testid=parts-list]')?.innerText ?? ''), { timeout: 60000 }).catch(() => {});
  const said = await page.evaluate(() => [...window.said]);
  check('while it’s being worked out it never says there are no parts', !said.some((s) => /Insert parts/.test(s)), say(said));
  check('and then it’s there', /Head/.test(await page.evaluate(() => document.querySelector('[data-testid=parts-list]')?.innerText ?? '')));
}

if (!only || 'a version that’s restored'.includes(only)) {
  console.log('\nA version that’s restored');
  await lamp();
  await page.click('[data-testid=file-menu]');
  await wait(100);
  await t.command('versions');
  await page.waitForSelector('[data-testid=version-name]');
  await page.type('[data-testid=version-name]', 'Whole');
  await page.click('[data-testid=version-create]');
  await page.waitForSelector('[data-version=Whole]');
  await drop('i26');
  // The page is loaded anew, so what's said there is noted from its start on.
  await page.evaluateOnNewDocument(() => { window.said = []; new MutationObserver(() => { const s = document.querySelector('[data-testid=parts-none]')?.textContent; if (s && window.said.at(-1) !== s) window.said.push(s); }).observe(document, { subtree: true, childList: true, characterData: true }); });
  // Slower, so that every step of it is long enough to be seen.
  await page.emulateCPUThrottling(4);
  await page.$eval('[data-version=Whole] [data-action=restore]', (e) => e.click());
  await settle(200);
  await Promise.all([page.waitForNavigation({ waitUntil: 'domcontentloaded' }), page.$eval('[data-version=Whole] [data-action=confirm]', (e) => e.click())]);
  // As soon as there's a window to ask, with the parts still being built.
  for (let k = 0; k < 400 && !(await page.$('[data-testid=parts-none], [data-testid=parts-list]')); k++) { await t.command('asm.parts').catch(() => {}); await wait(20); }
  await shot('restoring');
  await page.waitForFunction(() => /Head/.test(document.querySelector('[data-testid=parts-list]')?.innerText ?? ''), { timeout: 90000 }).catch(() => {});
  await page.emulateCPUThrottling(null);
  const said = await page.evaluate(() => window.said);
  check('while its parts are built again the list says so, and not that there are none', said.length > 0 && !said.some((s) => /Insert parts/.test(s)), say(said));
  check('and then it’s all there', (await data()).instances.length === 13 && /Head/.test(await page.evaluate(() => document.querySelector('[data-testid=parts-list]')?.innerText ?? '')));
}

await t.done();
