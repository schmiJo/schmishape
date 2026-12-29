// A third desk lamp built by hand: parts put hole on hole, mates that leave alone what sits right, points called by their
// name, holes seen through others, and what's told when a part ends up inside another.
// Usage: node scripts/smoke-lamp3-assembly.mjs [url] [screenshot dir] [only=part of a heading]
import { readFileSync } from 'node:fs';
import { open } from './harness.mjs';

const t = await open('lamp3-assembly');
const { page, check, settle, shot, wait, near } = t;
const only = process.argv.find((a) => a.startsWith('only='))?.slice(5);
const say = (v) => JSON.stringify(v, (_, x) => (typeof x === 'number' ? Number(x.toFixed(4)) : x));
const LAMP = readFileSync(new URL('./desk-lamp-3.schmishape', import.meta.url), 'utf8');

const lamp = async () => {
  await Promise.all([page.waitForNavigation({ waitUntil: 'load' }), page.evaluate((x) => void window.schmishape.openDocumentFile(x, 'desk-lamp-3.schmishape'), LAMP)]);
  await page.waitForFunction(() => window.schmishape?.engine && !document.querySelector('.spinner'), { timeout: 60000 });
  await settle(500);
  await page.evaluate(() => window.schmishape.tabs.activateTab('t2'));
  await page.waitForFunction(() => window.schmishape.assembly.asm().instances.length === 14 && window.schmishape.mesh()?.indices.length, { timeout: 60000 });
  await settle(500);
};
/** Where a place on a part is on the screen. */
const onScreen = (id, local) => page.evaluate((id, [a, b, c]) => {
  const s = window.schmishape, { p, q: [x, y, z, w] } = s.assembly.instanceById(id).pose, tx = 2 * (y * c - z * b), ty = 2 * (z * a - x * c), tz = 2 * (x * b - y * a);
  const o = s.view.renderer.camera.project([a + w * tx + y * tz - z * ty + p[0], b + w * ty + z * tx - x * tz + p[1], c + w * tz + x * ty - y * tx + p[2]]), r = document.querySelector('[data-testid=viewport]').getBoundingClientRect();
  return [o[0] + r.left, o[1] + r.top];
}, id, local);
const keys = async (...k) => { for (const x of k.slice(0, -1)) await page.keyboard.down(x); await page.keyboard.press(k.at(-1)); for (const x of k.slice(0, -1).reverse()) await page.keyboard.up(x); };
const look = async (way, target, halfH) => { await page.evaluate((w, target, halfH) => { const c = window.schmishape.view.renderer.camera; c.animateTo({ target, rot: c.viewRot(w), halfH }, 0); }, way, target, halfH); await settle(200); };
const text = (id) => page.evaluate((i) => document.querySelector(`[data-testid="${i}"]`)?.textContent ?? null, id);
const press = async (s) => { await page.$eval(s, (e) => e.click()); await settle(200); };
const part = async (name, run) => { if (only && !name.toLowerCase().includes(only.toLowerCase())) return; console.log(`\n${name}`); await lamp(); await run(); };
const undo = async () => { await keys('Control', 'KeyZ'); await settle(250); };
/** A click as a hand does it, a little beside where it's meant. */
const click = async ([x, y], [dx, dy] = [2, -1]) => { await page.mouse.move(x + 25, y + 18); await wait(30); await page.mouse.move(x + dx, y + dy, { steps: 3 }); await settle(500); await page.mouse.down(); await page.mouse.up(); await settle(400); };
const data = () => page.evaluate(() => { const a = window.schmishape.assembly; return JSON.parse(JSON.stringify({ ...a.asm(), names: a.asm().instances.map((i) => a.instanceName(i)), copies: a.copies().map((c) => ({ id: c.id, of: c.of.id, p: c.pose.p })) })); });
const drop = (...ids) => page.evaluate((ids) => window.schmishape.assembly.deleteInstances(ids), ids).then(() => settle(300));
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
/** A part from the Insert list, following the pointer. */
const carry = async (studio, name, fasten = true) => {
  await t.command('asm.insert');
  await page.waitForSelector('[data-testid=insert-dialog] .insert-row', { timeout: 8000 });
  await page.evaluate((f) => { const box = [...document.querySelectorAll('label.check')].find((l) => /Fasten/.test(l.innerText)).querySelector('input'); if (box.checked !== f) box.click(); }, fasten);
  const h = await page.evaluateHandle((n, p) => [...[...document.querySelectorAll('.insert-group')].find((x) => x.querySelector('.studio').textContent.trim() === n).querySelectorAll('.part')].find((e) => e.textContent.trim() === p), studio, name);
  const r = await h.asElement().boundingBox();
  await page.mouse.click(r.x + 40, r.y + r.height / 2);
  await page.waitForFunction(() => window.schmishape.placing.placing(), { timeout: 8000 });
  await settle(200);
};
/** The pointer over something, a little beside where it's meant, and what's said there. */
const over = async ([x, y], [dx, dy] = [2, -1]) => { await page.mouse.move(x + 25, y + 18); await wait(30); await page.mouse.move(x + dx, y + dy, { steps: 3 }); await settle(400); return page.evaluate(() => ({ now: window.schmishape.placing.placingNow(), said: document.body.innerText })); };
const line = (said, what) => said.match(what)?.[0] ?? said.slice(-300);
/** Only these parts, with the mates between them that `mates` lets through. */
const keep = async (ids, mates = () => true) => {
  const stay = (await data()).mates.filter((m) => ids.includes(m.a) && ids.includes(m.b) && mates(m)).map((m) => m.id);
  await page.evaluate((ids, stay) => window.schmishape.assembly.change((d) => Object.assign(d, { mates: d.mates.filter((m) => stay.includes(m.id)), replicates: [], explodes: [], positions: [], instances: d.instances.filter((i) => ids.includes(i.id)) })), ids, stay);
  await settle(400);
};
const hide = (...ids) => page.evaluate((ids) => { const a = window.schmishape.assembly; for (const i of a.asm().instances) if (i.hidden !== ids.includes(i.id)) a.setHidden(i.id, ids.includes(i.id)); }, ids).then(() => settle(300));
/** From where to where the arm is along Y and X when it stands so. */
const boxOfArm = ({ p, q: [x, y, z, w] }) => {
  const xs = [], ys = [];
  for (const a of [-10, 150]) for (const b of [-8, 0]) for (const c of [-10, 10]) { const tx = 2 * (y * c - z * b), ty = 2 * (z * a - x * c), tz = 2 * (x * b - y * a); xs.push(a + w * tx + y * tz - z * ty + p[0]); ys.push(b + w * ty + z * tx - x * tz + p[1]); }
  return [[Math.min(...ys), Math.max(...ys)], [Math.min(...xs), Math.max(...xs)]];
};
const RUNS = /now runs? into/;
/** What's told once it has been quiet for long enough to be told. */
const told = async (what) => { await page.waitForFunction((w) => new RegExp(w).test([...document.querySelectorAll('.toast')].map((e) => e.innerText).join(' ')), { timeout: 12000 }, what.source).catch(() => {}); return toasts(); };
const moved = (was, is) => Math.max(...was.instances.map((i) => { const n = is.instances.find((k) => k.id === i.id); return Math.hypot(...i.pose.p.map((v, k) => v - n.pose.p[k])) + 100 * (1 - Math.abs(i.pose.q.reduce((s, v, k) => s + v * n.pose.q[k], 0))); }));
/** The clamp's place, whose holes run along Y at x = -15.644 and z = 83. Its cheeks are from y = -12.667 to -4.867 and from 3.533 on. */
const CLAMP = [-15.644, 3.333, 83], onAxis = (pose, x) => { const [a, , c] = [x * (1 - 2 * (pose.q[1] ** 2 + pose.q[2] ** 2)) + pose.p[0], 0, x * 2 * (pose.q[0] * pose.q[2] - pose.q[3] * pose.q[1]) + pose.p[2]]; return Math.hypot(a - CLAMP[0], c - CLAMP[2]) < 1e-2; };

await part('Hole on hole', async () => {
  const arm = (await data()).instances.find((i) => i.id === 'i2');
  await keep(['i1']);
  const box = (pose) => boxOfArm(pose)[0];
  await look('iso', [0, 0, 60], 70);
  await carry('Arm and clamp', 'Arm');
  let o = await over(await onScreen('i1', [0, -16, 0]));
  let y = o.now && box(o.now.pose);
  check('an arm over the clamp’s hole has its own hole on it', !!o.now && (onAxis(o.now.pose, 0) || onAxis(o.now.pose, 140)), say(o.now));
  check('and lies outside against it', !!y && near(y[1], -12.667, 1e-2), say(y));
  check('its hole is called one, with its size and side', /Held by the ⌀5\.5 hole, (front|back) side/.test(o.said), line(o.said, /Held by[^\n]*/));
  check('and so is the one under the pointer', /Clamp <1>: center of the ⌀5\.5 hole/.test(o.said), line(o.said, /Clamp <1>:[^\n]*/));
  await shot('arm-on-hole');
  const holes = [];
  for (let k = 0; k < 3; k++) { await page.keyboard.press('Tab'); await settle(250); holes.push(await page.evaluate(() => [window.schmishape.placing.placingNow()?.hole, document.body.innerText.match(/Held by[^\n]*/)?.[0]])); }
  check('Tab goes through the other holes first', holes.every(([h, s]) => near(h, 5.5, 0.01) && /hole.*\(\d+ of \d+\)/.test(s)), say(holes));
  await keys('Escape');
  await keys('Escape');
  await look('iso', [0, 0, 60], 70);
  await carry('Arm and clamp', 'Arm');
  o = await over(await onScreen('i1', [0, 0.2, 0]));
  y = o.now && box(o.now.pose);
  check('over the hole of the cheek behind, it fits between the two', !!y && near(y[1], 3.533, 1e-2) && near(y[0], -4.467, 1e-2), say([o.now, y]));
  await shot('arm-between');
  await page.mouse.down();
  await page.mouse.up();
  await settle(500);
  const d = await data();
  check('and is put down and fastened there', d.instances.length === 2 && d.mates.length === 1 && d.instances[1].body === arm.body && near(d.instances[1].pose.p[1], o.now.pose.p[1], 1e-4), say([d.instances, d.mates.length]));
  await wait(2500);
  check('with nothing to be told of', !RUNS.test(await toasts()), await toasts());
});

await part('A head on an arm', async () => {
  const head = (await data()).instances.find((i) => i.id === 'i4');
  await keep(['i1', 'i2', 'i3']);
  await look('front', [156, -16, 240], 60);
  await carry('Head', 'Head');
  const o = await over(await onScreen('i3', [140, 0, 0]));
  const h = o.now && (await page.evaluate(({ p, q: [x, y, z, w] }) => { const at = (a, b, c) => { const tx = 2 * (y * c - z * b), ty = 2 * (z * a - x * c), tz = 2 * (x * b - y * a); return [a + w * tx + y * tz - z * ty + p[0], b + w * ty + z * tx - x * tz + p[1], c + w * tz + x * ty - y * tx + p[2]]; }, i = window.schmishape.assembly.instanceById('i3'); return [at(30, -4, 83), at(30, 4, 83), i.pose.p]; }, o.now.pose));
  check('it’s held by the hole of its bracket without Tab', !!o.now && near(o.now.hole, 5.5, 0.01), say(o.now));
  check('which lies against the arm from outside', !!h && near(Math.max(h[0][1], h[1][1]), -12.667, 1e-2) && near(h[0][0], h[1][0], 1e-3), say(h));
  await shot('head-on-arm');
  await page.mouse.down();
  await page.mouse.up();
  await settle(500);
  check('and it’s put down', (await data()).instances.some((i) => i.tab === head.tab));
  await wait(2500);
  check('clear of everything', !RUNS.test(await toasts()), await toasts());
});

await part('Mates of parts that sit right', async () => {
  for (const type of ['revolute', 'fastened', 'cylindrical', 'slider', 'planar']) {
    if (type !== 'revolute') await lamp();
    await keep(['i1', 'i2', 'i3', 'i4'], (m) => m.id !== 'm7');
    const was = await data();
    await t.command('asm.mate.revolute');
    await page.$eval(`[data-mate-type="${type}"]`, (e) => e.click());
    await hide('i3');
    await look('back', [156, -16, 240], 40);
    await click(await onScreen('i4', [30, -4, 83]));
    await hide('i4');
    await look('front', [156, -16, 240], 40);
    await click(await onScreen('i3', [140, 0, 0]));
    const seen = await data();
    await page.keyboard.press('Enter');
    await settle(500);
    const is = await data();
    check(`${type}: the head stays where it is`, is.mates.length === was.mates.length + 1 && moved(was, seen) < 0.01 && moved(was, is) < 0.01, say([is.mates.length, moved(was, seen), moved(was, is)]));
    if (type === 'fastened') {
      await page.evaluate((id) => window.schmishape.assembly.editMate(id), is.mates.at(-1).id);
      await settle(300);
      check('opened again, it’s still there', moved(was, await data()) < 0.01);
      await keys('Escape');
    }
  }
  await lamp();
  await keep(['i1', 'i2', 'i3', 'i4'], (m) => m.id !== 'm7');
  const was = await data();
  const r = await call('mate_set', { type: 'revolute', first: { instance: 'i4', face: 'f12:end', near: [30, -4, 83] }, second: { instance: 'i3', face: 'f3:start', near: [140, 0, 0] } });
  check('and so it does with Claude’s tool', r.ok && moved(was, await data()) < 0.01, r.said.slice(0, 400));
  const at = await does('connectors_list', { instance: 'i3', face: 'f3:start' });
  check('and it’s told what each point is', at.some((x) => x.name === 'center of the ⌀5.5 hole') && at.some((x) => x.name === 'middle of the face'), say(at.map((x) => x.name)));
  check('which is told so', /already sat right/.test(r.said), r.said.slice(0, 400));
});

await part('Points by their names', async () => {
  await keep(['i1', 'i2']);
  await hide('i1');
  await look('front', [0, 0, 140], 100);
  await t.command('asm.mate.revolute');
  await page.$eval('[data-mate-type="revolute"]', (e) => e.click());
  await look('front', await page.evaluate(() => window.schmishape.assembly.instanceById('i2').pose.p), 30);
  let o = await over(await onScreen('i2', [0, -8, 0]), [6, -2]);
  check('the middle of the hole', /Arm <1>: center of the ⌀5\.5 hole/.test(o.said), line(o.said, /Arm <1>:[^\n]*/));
  o = await over(await onScreen('i2', [-10, -8, 0]), [1, 0]);
  check('at the end’s outer edge, a mate that turns takes its centre', /Arm <1>: center of the round end/.test(o.said), line(o.said, /Arm <1>:[^\n]*/));
  await shot('round-end');
  await page.$eval('[data-mate-type="fastened"]', (e) => e.click());
  await settle(200);
  await look('front', [CLAMP[0], 0, 160], 100);
  o = await over(await onScreen('i2', [70, -8, 10]), [1, 1]);
  check('the middle of a straight edge', /Arm <1>: middle of the edge/.test(o.said), line(o.said, /Arm <1>:[^\n]*/));
  o = await over(await onScreen('i2', [2, -8, 10]), [0, 0]);
  check('and its end', /Arm <1>: (end of the edge|corner)/.test(o.said), line(o.said, /Arm <1>:[^\n]*/));
  await keys('Escape');
});

await part('In every hole like it', async () => {
  await drop('i17', 'i23');
  await look('front', [17, -16, 219], 40);
  await standard('iso4762', true, true);
  await page.select('[data-testid=standard-size]', 'M5');
  const n = (await data()).instances.length, o = await over(await onScreen('i9', [0, 0, 0]), [9, 1]);
  check('the hint says when there’s no other', /the only one like it on that part/.test(o.said), line(o.said, /ISO 4762[^\n]* in [^\n]*/));
  await page.mouse.down();
  await page.mouse.up();
  await settle(500);
  const said = await toasts();
  check('and so does what’s told once it’s in', (await data()).instances.length === n + 1 && /ISO 7089 M5 <1> has no other hole like it, so it’s only in this one\. Other parts aren’t looked at\./.test(said), say([(await data()).instances.length - n, said]));
  await shot('only-hole');
});

await part('One part inside another', async () => {
  await keep(['i1']);
  await look('iso', [0, 0, 60], 70);
  await carry('Arm and clamp', 'Arm', true);
  let o = await over(await onScreen('i1', [0, -16, 0]));
  // On until it's held by something that has it inside the clamp: by its middle, turned to go through it.
  let inside = false;
  for (let k = 0; k < 14 && !inside; k++) { await page.keyboard.press('Tab'); await settle(200); const b = await page.evaluate(() => { const n = window.schmishape.placing.placingNow(); return n && [n.pose.p, n.pose.q]; }); if (b) { const [y, x] = boxOfArm({ p: b[0], q: b[1] }); inside = y[1] > -8 && y[0] < -8 && x[0] < -20 && !/hole/.test(await page.evaluate(() => document.body.innerText.match(/Held by[^\n(]*/)?.[0] ?? '')); } }
  check('it can still be put inside the other with Tab', inside);
  const t0 = Date.now();
  await page.mouse.down();
  await page.mouse.up();
  await page.waitForFunction(() => window.schmishape.assembly.asm().instances.length === 2, { timeout: 5000 });
  const took = Date.now() - t0;
  const said = await told(RUNS);
  check('which is told once it’s placed', /Arm <1> now runs into Clamp <1>|Clamp <1> now runs into Arm <1>/.test(said), said);
  check('without the placing waiting for it', took < 1000, `${took} ms`);
  await shot('told-placed');
  await lamp();
  await keep(['i1', 'i2']);
  await page.evaluate(() => window.schmishape.assembly.editMate('m5'));
  await settle(300);
  await write('[data-testid=mate-offset-z]', -5);
  await page.keyboard.press('Enter');
  const mated = await told(RUNS);
  check('and so is one that a mate brings inside another', /(Arm|Clamp) <1> now runs into (Arm|Clamp) <1>/.test(mated), mated);
  await lamp();
  await drop('i23');
  await page.evaluate(() => { const c = window.schmishape.view.renderer.camera; c.animateTo({ target: [17, 0, 219], rot: c.viewRot('back'), halfH: 40 }, 0); });
  await settle(300);
  await standard('iso4032', true, false);
  const n = (await data()).instances.length;
  await click(await page.evaluate(() => { const s = window.schmishape, i = s.assembly.instanceById('i17'), o = s.view.renderer.camera.project(i.pose.p), r = document.querySelector('[data-testid=viewport]').getBoundingClientRect(); return [o[0] + r.left, o[1] + r.top]; }));
  await wait(3000);
  check('a nut on its thread isn’t', (await data()).instances.length === n + 1 && !RUNS.test(await toasts()), say([(await data()).instances.length - n, await toasts()]));
});

await part('A hole behind another', async () => {
  await keep(['i1', 'i2']);
  await hide('i2');
  await look('iso', [-15, 0, 83], 30);
  await t.command('asm.mate.revolute');
  await page.$eval('[data-mate-type="revolute"]', (e) => e.click());
  const far = await onScreen('i1', [0, 0.2, 0]), got = [];
  for (const by of [[0, 0], [2, -1], [-3, 2], [4, 3], [0, 7]]) {
    await over(far, by);
    await page.mouse.down();
    await page.mouse.up();
    await settle(300);
    got.push(await page.evaluate(() => { const d = window.schmishape.assembly.mateDraft(), o = d?.first?.connector.frame.o; return o ?? null; }));
    await keys('Escape');
    await settle(200);
    if (!(await page.evaluate(() => !!window.schmishape.assembly.mateDraft()))) { await t.command('asm.mate.revolute'); await page.$eval('[data-mate-type="revolute"]', (e) => e.click()); await settle(200); }
  }
  check('pointing at the far cheek’s hole takes that one, not the rim in front of it', got.every((o) => o && near(o[1], 0.2, 1e-3) && near(o[0], 0, 1e-3)), say(got));
  await over(far, [2, -1]);
  await shot('far-hole');
});

await part('What the list says', async () => {
  const cut = () => page.$$eval('.asm-row[data-instance]', (l) => l.filter((r) => { const p = r.querySelector('.asm-part'); return p && p.scrollWidth > p.clientWidth + 1; }).map((r) => r.innerText));
  const names = (await data()).names.slice(0, 4);
  check('a part goes by its own name', names.join() === 'Clamp <1>,Arm <1>,Arm <2>,Head <1>', say(names));
  check('and none is cut', !(await cut()).length, say(await cut()));
  const rows = await page.$$eval('.asm-row[data-mate]', (l) => l.map((r) => ({ id: r.dataset.mate, name: r.querySelector('.feature-name').textContent, who: r.querySelector('.asm-who')?.textContent, high: r.offsetHeight, seen: [...r.querySelectorAll('.asm-who > span')].every((s) => !s.textContent || s.offsetWidth >= 10), over: r.scrollWidth > r.clientWidth })));
  const who = Object.fromEntries(rows.map((r) => [r.id, r.who]));
  check('each mate says what it joins', who.m5 === 'Arm <1>–Clamp' && who.m7 === 'Head–Arm <2>' && rows.at(-1).who === 'M8×50–Clamp', say(who));
  check('in its one line', rows.every((r) => r.high === 24 && r.seen && !r.over), say(rows));
  check('and keeps its name', rows[0].name === 'Revolute 1' && rows.at(-1).name === 'Fastened 10', say(rows.map((r) => r.name)));
  await shot('list');
  for (const name of ['Pin A', 'Pin B', 'Rod']) {
    await does('tab_new', { kind: 'part-studio', name });
    await does('feature_add', { name: 'Body', feature: { type: 'solid', shape: 'cylinder', radius: 3, height: 9, at: { origin: [0, 0, 0] }, mode: 'new_body' } });
    if (name === 'Rod') continue;
    const now = await call('text_read'), wrote = await call('text_write', { stamp: now.said.match(/stamp (\S+)/)?.[1], text: `${now.said.slice(now.said.indexOf('schmishape text')).trimEnd()}\npart Body { name: "Pin" }\n` });
    if (!wrote.ok) check('the pin gets its name', false, `${wrote.said} ${now.said}`.slice(0, 600));
  }
  await page.evaluate(() => window.schmishape.tabs.activateTab('t2'));
  await page.waitForFunction(() => window.schmishape.assembly.asm().instances.length === 14 && window.schmishape.mesh()?.indices.length, { timeout: 60000 });
  await settle(400);
  for (const [k, [studio, name]] of [['Pin A', 'Pin'], ['Pin B', 'Pin'], ['Rod', 'Part 1']].entries()) { await carry(studio, name, false); await page.mouse.move(600 + 90 * k, 200, { steps: 3 }); await settle(200); await page.mouse.down(); await page.mouse.up(); await settle(400); await keys('Escape'); }
  const both = (await data()).names.slice(-3);
  check('two of the same name say which Part Studio they’re from, and so does one nobody has named', both.join() === 'Pin A: Pin <1>,Pin B: Pin <1>,Rod: Part 1 <1>', say(both));
  await page.evaluate(() => window.schmishape.assembly.change((d) => { const [a, b, c] = d.instances.slice(-3).map((i) => i.id), end = d.mates.at(-1); for (const [n, o] of [[1, a], [2, b]]) d.mates.push({ ...end, id: `m${d.next++}`, name: `Fastened ${10 + n}`, a: o, b: c }); }));
  await settle(500);
  const pins = await page.$$eval('.asm-row[data-mate]', (l) => l.slice(-2).map((r) => r.querySelector('.asm-who').textContent));
  check('and so do their mates', pins.join() === 'Pin A: Pin–Rod,Pin B: Pin–Rod', say(pins));
  const long = await call('instance_edit', { instance: 'Arm and clamp: Arm <1>', hidden: true });
  check('and Claude can still say the long name', long.ok && (await data()).instances.find((i) => i.id === 'i2').hidden, long.said.slice(0, 200));
});

await t.done();
