// The ellipse by hand: center, first radius, second radius; sizes typed and changed, dragged by its points and its rim,
// constraints, trimming, copies, regions, extruding, and a file saved and opened again.
// Usage: node scripts/smoke-ellipse.mjs <url> <screenshot folder>
import { open } from './harness.mjs';
const t = await open('ellipse');
const { page, check, settle, wait, near } = t;
const at = (x, y) => page.evaluate((x, y) => { const s = window.schmishape.session(), b = document.querySelector('[data-testid=viewport]').getBoundingClientRect(), p = s.screen([x, y]); return [p[0] + b.left, p[1] + b.top]; }, x, y);
const data = () => page.evaluate(async () => { const s = window.schmishape.session(); return JSON.parse(JSON.stringify(await s.settled())); });
const tool = (n) => page.evaluate((n) => window.schmishape.session().setTool(n), n);
const click = async (x, y) => t.clickAt(...await at(x, y));
const drag = async (from, to, rough = 0) => {
  const a = await at(...from), b = await at(...to);
  await page.mouse.move(a[0] + rough, a[1] - rough); await wait(40); await page.mouse.down();
  for (let i = 1; i <= 12; i++) { const k = i / 12; await page.mouse.move(a[0] + (b[0] - a[0]) * k + Math.sin(i * 2) * 3 * (1 - k), a[1] + (b[1] - a[1]) * k + Math.cos(i) * 3 * (1 - k)); await wait(16); }
  await page.mouse.up(); await settle(250);
};
const start = async () => {
  await t.fresh();
  await page.$eval('[data-command="sketch"]', (e) => e.click()); await wait(100);
  await page.$eval('[data-plane="1"]', (e) => e.click()); await settle(500);
};
const key = async (k) => { await page.keyboard.press(k); await settle(250); };
const oval = async (type = 'ellipse') => {
  const e = (await data()).entities.filter((x) => x.type === type).at(-1);
  return e && { ...e, a: Math.hypot(e.major[0] - e.center[0], e.major[1] - e.center[1]), b: e.minor };
};
const cons = async () => (await data()).constraints.map((c) => c.type);
const close = (p, q, tol = 1e-3) => !!p && Math.hypot(p[0] - q[0], p[1] - q[1]) < tol;
const con = async (type, ...keys) => { const ok = await page.evaluate(async (type, keys) => { const s = window.schmishape.session(); await s.settled(); s.setTool('select'); s.selection[1](keys); const can = !!s.constraintsFor(type); if (can) s.addConstraint(type); await s.settled(); return can; }, type, keys); await settle(250); return ok; };
const areas = () => page.evaluate(async () => { const s = window.schmishape.session(); await s.settled(); return s.regions.length; });
const on = (e, p) => { const c = e.center, a = Math.hypot(e.major[0] - c[0], e.major[1] - c[1]), u = [(e.major[0] - c[0]) / a, (e.major[1] - c[1]) / a], d = [p[0] - c[0], p[1] - c[1]]; return ((d[0] * u[0] + d[1] * u[1]) / a) ** 2 + ((d[1] * u[0] - d[0] * u[1]) / e.minor) ** 2 - 1; };
const say = (e) => JSON.stringify(e && { c: e.center, a: e.a, b: e.b, major: e.major });

/** The place on an ellipse's rim so many degrees round, and one so far along its axes. */
const rim = (e, deg) => { const c = e.center, u = [(e.major[0] - c[0]) / e.a, (e.major[1] - c[1]) / e.a], x = e.a * Math.cos(deg * Math.PI / 180), y = e.b * Math.sin(deg * Math.PI / 180); return [c[0] + u[0] * x - u[1] * y, c[1] + u[1] * x + u[0] * y]; };
const out = (e, x, y) => { const u = [(e.major[0] - e.center[0]) / e.a, (e.major[1] - e.center[1]) / e.a]; return [e.center[0] + u[0] * x - u[1] * y, e.center[1] + u[1] * x + u[0] * y]; };
let e, f, d, two, st;

/** One part of the suite. ONLY=name,name runs just those. */
const only = process.env.ONLY?.split(',');
const section = async (name, run) => {
  if (only && !only.includes(name)) return;
  console.log(name);
  await run();
};

await section('drawing', async () => {
  await start();
  await page.$eval('[data-tool=ellipse]', (e) => e.click());
  await click(0, 0);
  await click(24, 0.1);
  const [mx, my] = await at(7, 13); await page.mouse.move(mx, my); await wait(60);
  await t.shot('01-drawing');
  await click(7, 13);
  await settle(300);
  e = await oval();
  check('center, first radius, second radius', !!e && close(e.center, [0, 0]) && near(e.a, 24) && Math.abs(e.b - 13) < 1e-3, say(e));
  check('it starts on the origin, and lies level, as it was snapped', (await cons()).includes('coincident') && e.major[1] === 0, JSON.stringify(await cons()));
  await page.keyboard.type('30'); await key('Tab'); await page.keyboard.type('12'); await t.shot('02-sizes'); await key('Enter');
  e = await oval();
  check('both radii can be typed', near(e.a, 30, 1e-6) && near(e.b, 12, 1e-6), say(e));
  check('and are dimensions then, nothing said twice', (await cons()).filter((c) => /_radius$/.test(c)).length === 2 && await page.evaluate(() => window.schmishape.session().analysis[0]().redundant.length === 0 && window.schmishape.session().analysis[0]().dof === 0), JSON.stringify(await cons()));
  check('it closes an area', (await areas()) === 1);
  await t.shot('03-dimensions');
});

await section('dragging', async () => {
  await start();
  await tool('ellipse'); await click(10, 5); await click(30, 5); await click(14, 15); await key('Escape'); await tool('select');
  e = await oval();
  await drag([10, 5], [-6, 12], 1);
  e = await oval();
  check('by its center it moves', close(e.center, [-6, 12]), say(e));
  await start();
  await tool('ellipse'); await click(5, 7); await click(25, 12); await click(5, 19); await key('Escape'); await tool('select');
  e = await oval();
  const was = e;
  await drag(rim(e, 90), out(e, 2, 20), 1);
  e = await oval();
  check('by the top of its rim, its second radius follows', Math.abs(e.b - 20) < 0.01 && near(e.a, was.a, 1e-6) && close(e.center, was.center), say(e));
  await drag(rim(e, 45), out(e, 24, 17), 1);
  e = await oval();
  check('between its axes, the rim comes to the pointer and the center stays', Math.abs(on(e, out(was, 24, 17))) < 0.01 && close(e.center, was.center), `${say(e)} ${on(e, out(was, 24, 17))}`);
  await drag(e.major, [28, -3], 1);
  e = await oval();
  check('by the end of its first axis, that turns and grows', close(e.major, [28, -3], 0.01), say(e));
  await start();
  await tool('ellipse'); await click(5, 7); await click(25, 7); await click(5, 17); await page.keyboard.type('20'); await key('Tab'); await page.keyboard.type('10'); await key('Enter'); await tool('select');
  e = await oval();
  await drag(rim(e, 60), [rim(e, 60)[0] - 9, rim(e, 60)[1] + 6], 1);
  f = await oval();
  check('with both sizes set, the rim takes it along', near(f.a, 20, 1e-6) && near(f.b, 10, 1e-6) && Math.hypot(f.center[0] - e.center[0] + 9, f.center[1] - e.center[1] - 6) < 0.6, say(f));
});

await section('dimensions', async () => {
  await start();
  await tool('ellipse'); await click(5, 7); await click(25, 7); await click(5, 17); await key('Escape');
  await tool('dimension');
  await click(...rim(await oval(), 130)); await click(5, 24); await settle(300);
  check('pulled out over its second axis, that is measured', (await data()).constraints.at(-1).type === 'minor_radius' && !!(await page.$('[data-testid=dim-input]')));
  await page.type('[data-testid=dim-input]', '8'); await key('Enter');
  await click(...rim(await oval(), 220)); await click(38, 8); await settle(300);
  check('and over its first one, that', (await data()).constraints.at(-1).type === 'major_radius');
  await page.type('[data-testid=dim-input]', '22'); await key('Enter');
  e = await oval();
  check('both typed', near(e.a, 22, 1e-6) && near(e.b, 8, 1e-6), say(e));
});

await section('constraints', async () => {
  await start();
  await tool('ellipse'); await click(5, 7); await click(25, 9); await click(5, 17); await key('Escape');
  await tool('circle'); await click(-28, -10); await click(-22, -10); await key('Escape');
  await tool('line'); await click(-30, 25); await click(20, 32); await key('Escape');
  d = await data();
  const E = d.entities.find((x) => x.type === 'ellipse').id, C = d.entities.find((x) => x.type === 'circle').id, L = d.entities.find((x) => x.type === 'line').id;
  check('concentric with a circle', await con('concentric', `${E}`, `${C}`));
  d = await data();
  check('has their centers together', close(d.entities.find((x) => x.id === E).center, d.entities.find((x) => x.id === C).center, 1e-6));
  check('tangent to a line', await con('tangent', `${E}`, `${L}`));
  d = await data(); e = await oval();
  const line = d.entities.find((x) => x.id === L), dir = [line.end[0] - line.start[0], line.end[1] - line.start[1]], len = Math.hypot(...dir), n = [-dir[1] / len, dir[0] / len];
  const u = [(e.major[0] - e.center[0]) / e.a, (e.major[1] - e.center[1]) / e.a], reach = Math.hypot(e.a * (n[0] * u[0] + n[1] * u[1]), e.b * (n[1] * u[0] - n[0] * u[1])), away = Math.abs((e.center[0] - line.start[0]) * n[0] + (e.center[1] - line.start[1]) * n[1]);
  check('just touches it', Math.abs(reach - away) < 1e-6, `${reach} ${away}`);
  check('level by its center and its axis', await con('horizontal', `${E}.center`, `${E}.major`) && near((e = await oval()).major[1], e.center[1], 1e-9), say(e));
  check('fixed', await con('fix', `${E}`) && (await cons()).includes('fix'));
  await t.shot('04-constraints');
});

await section('snapping and trimming', async () => {
  await start();
  await tool('ellipse'); await click(0, 0); await click(28, 0); await click(0, 14); await key('Escape');
  await tool('line'); await click(-34, 6); await click(34, 6); await key('Escape'); await settle(200);
  e = await oval();
  const cross = 28 * Math.sqrt(1 - (6 / 14) ** 2);
  await tool('point');
  const snap = async (x, y) => { const [sx, sy] = await at(x, y); await page.mouse.move(sx + 2, sy - 2); await wait(80); return page.evaluate(() => window.schmishape.session().snap); };
  const s1 = await snap(cross, 6);
  check('it snaps to exactly where a line crosses it', close(s1.p, [cross, 6], 2e-3) && Math.abs(on(e, s1.p)) < 1e-9 && !!s1.cross, `${JSON.stringify(s1.p)} ${on(e, s1.p)}`);
  const s2 = await snap(...rim(e, 200));
  check('and onto its rim exactly', !!s2.edge && Math.abs(on(e, s2.p)) < 1e-12, JSON.stringify(s2));
  check('the line parts it in two areas', (await areas()) === 2, `${await areas()}`);
  await tool('trim');
  const [tx, ty] = await at(0, 14); await page.mouse.move(tx, ty); await wait(80); await t.shot('05-trim');
  await click(0, 14); await settle(300);
  e = await oval('elliptical_arc');
  check('trimmed above the line, the rest of it stays', !!e && near(e.a, 28, 1e-4) && near(e.b, 14, 1e-4) && !!e.start && Math.abs(on(e, e.start)) < 1e-9 && Math.abs(on(e, e.end)) < 1e-9 && Math.abs(e.start[1] - 6) < 2e-3, say(e));
  check('which still closes an area', (await areas()) === 1, `${await areas()}`);
  await tool('line'); await click(-10, -30); await click(-10, 20); await key('Escape'); await click(10, -30); await click(10, 20); await key('Escape');
  await tool('trim'); await click(0, -14); await settle(400);
  d = await data();
  const pieces = d.entities.filter((x) => x.type === 'elliptical_arc');
  check('a piece out of its middle leaves two, of the one ellipse', pieces.length === 2 && close(pieces[0].center, pieces[1].center, 1e-9) && close(pieces[0].major, pieces[1].major, 1e-9) && Math.abs(pieces[0].minor - pieces[1].minor) < 1e-9, JSON.stringify(pieces));
  await t.shot('06-trimmed');
});

await section('the outline of a trimmed piece', async () => {
  // It's drawn while the pointer is over a piece, and goes with it: at the click, with the pointer still there, and
  // also when the hand shakes a little while the rest is being solved.
  const outline = () => page.evaluate(() => window.schmishape.session().trimming?.length ?? 0);
  const cross = async () => { for (const x of [-10, 10]) { await click(x, -30); await click(x, 30); await key('Escape'); } };
  const draw = {
    line: async () => { await tool('line'); await click(-30, 0); await click(30, 0); await key('Escape'); },
    circle: async () => { await tool('circle'); await click(0, 0); await click(20, 0); await key('Escape'); },
    ellipse: async () => { await tool('ellipse'); await click(0, 0); await click(28, 0); await click(0, 14); await key('Escape'); },
    spline: async () => { await tool('spline'); for (const p of [[-30, 5], [0, 14], [30, 5]]) await click(...p); await key('Enter'); await key('Escape'); },
  };
  for (const [kind, place] of [['line', [0, 0]], ['circle', [0, 20]], ['ellipse', [0, 14]], ['spline', [0, 14]]]) {
    await start();
    await draw[kind](); await settle(200);
    // A spline goes only whole, so nothing crosses it here.
    if (kind !== 'spline') { await tool('line'); await cross(); await settle(200); }
    await tool('trim');
    const [x, y] = await at(...place), was = JSON.stringify((await data()).entities);
    await page.mouse.move(x + 1, y); await page.mouse.move(x, y); await wait(80);
    const over = await outline();
    await page.mouse.down(); await page.mouse.up();
    const now = await outline();
    await page.mouse.move(x + 1, y); await page.mouse.move(x, y);
    const shaken = await outline();
    await settle(400);
    const after = await outline();
    if (kind === 'circle') await t.shot('06b-outline-gone');
    await page.mouse.move(...(await at(-45, -45))); await wait(80);
    const away = await outline(), gone = JSON.stringify((await data()).entities) !== was;
    check(`${kind}: outlined under the pointer, and not once it's clicked away`, over > 1 && gone && !now && !shaken && !after && !away, JSON.stringify({ over, gone, now, shaken, after, away }));
  }
});

await section('copies', async () => {
  await start();
  await tool('ellipse'); await click(12, 7); await click(24, 10); await click(12, 13); await key('Escape');
  await tool('line'); await click(0, -20); await click(0, 25); await key('Escape');
  d = await data();
  const E2 = d.entities.find((x) => x.type === 'ellipse').id, L2 = d.entities.find((x) => x.type === 'line').id;
  await page.evaluate((e) => window.schmishape.session().selection[1]([`${e}`]), E2);
  await tool('mirror'); await click(0, 20); await settle(400);
  d = await data();
  two = d.entities.filter((x) => x.type === 'ellipse');
  check('mirrored', two.length === 2 && close(two[1].center, [-two[0].center[0], two[0].center[1]], 1e-6) && close(two[1].major, [-two[0].major[0], two[0].major[1]], 1e-6) && Math.abs(two[0].minor - two[1].minor) < 1e-9, JSON.stringify(two));
  await tool('select');
  await page.evaluate((e) => { const s = window.schmishape.session(); s.selection[1]([`${e}`]); s.copySelection(); }, E2);
  const [cx, cy] = await at(20, -15); await page.mouse.move(cx, cy); await wait(50);
  await page.evaluate(() => window.schmishape.session().pasteClipboard()); await settle(300);
  two = (await data()).entities.filter((x) => x.type === 'ellipse');
  check('copied and pasted, it is as large and lies the same way', two.length === 3 && close([two[2].major[0] - two[2].center[0], two[2].major[1] - two[2].center[1]], [two[0].major[0] - two[0].center[0], two[0].major[1] - two[0].center[1]], 1e-9), JSON.stringify(two));
  await page.evaluate((e) => window.schmishape.session().selection[1]([`${e}`]), E2);
  await tool('sketch-linear'); await key('Enter'); await settle(400);
  two = (await data()).entities.filter((x) => x.type === 'ellipse');
  check('in a row', two.length > 3 && Math.abs(two.at(-1).minor - two[0].minor) < 1e-9 && close([two.at(-1).major[0] - two.at(-1).center[0], two.at(-1).major[1] - two.at(-1).center[1]], [two[0].major[0] - two[0].center[0], two[0].major[1] - two[0].center[1]], 1e-6), `${two.length}`);
  await t.shot('07-copies');
});

await section('extruded and saved', async () => {
  await start();
  await tool('ellipse'); await click(0, 0); await click(28, 0); await click(0, 14); await page.keyboard.type('30'); await key('Tab'); await page.keyboard.type('12'); await key('Enter');
  await page.evaluate(() => window.schmishape.finishSketch()); await settle(500);
  const sk = (await t.state()).features.at(-1).id;
  await t.mutate('feature_add', { feature: { type: 'extrude', sketch: sk, length: 10, mode: 'new_body' } }); await settle(500);
  st = await t.state();
  check('extruded, it has the volume of an ellipse', !st.failed && near(st.volume, Math.PI * 30 * 12 * 10, 1e-6), `${st.volume} ${Math.PI * 3600}`);
  await t.fit(); await t.shot('08-extruded');
  const text = await page.evaluate(() => window.schmishape.documentText());
  await t.edit(sk);
  e = await oval();
  check('opened again, it is the same', near(e.a, 30, 1e-9) && near(e.b, 12, 1e-9), say(e));
  await tool('select');
  const place = await page.evaluate(() => { const s = window.schmishape.session(), c = s.data.constraints.find((x) => x.type === 'minor_radius'); const l = s.labels.find((x) => x.key === `c${c.id}`), b = document.querySelector('[data-testid=viewport]').getBoundingClientRect(); return l && [l.x + l.w / 2 + b.left, l.y + l.h / 2 + b.top]; });
  await page.mouse.click(...place, { clickCount: 1 }); await page.mouse.click(...place); await settle(300);
  check('its size opens with two clicks', !!(await page.$('[data-testid=dim-input]')));
  await page.evaluate(() => document.querySelector('[data-testid=dim-input]').select()); await page.keyboard.type('15'); await key('Enter');
  await page.evaluate(() => window.schmishape.finishSketch()); await settle(600);
  st = await t.state();
  check('and the part follows', near(st.volume, Math.PI * 30 * 15 * 10, 1e-6), `${st.volume}`);
  await page.evaluate(async (text) => { await window.schmishape.mutate('document_open', { text }); }, text); await settle(600);
  st = await t.state();
  check('a file with one opens as it was', near(st.volume, Math.PI * 30 * 12 * 10, 1e-6) && !st.failed, `${st.volume}`);
});

await section('another value previewed', async () => {
  await t.fresh();
  const run = (name, args) => page.evaluate((n, a) => window.schmishape.runTool(n, a).then((r) => r.isError ? r.content.map((c) => c.text ?? '').join() : ''), name, args);
  await run('parameter_set', { name: 'r', value: 20 });
  const entities = [{ id: 1, type: 'ellipse', center: [0, 0], major: [20, 0], minor: 8 }];
  const constraints = [{ id: 1, type: 'coincident', a: '1.center', b: 'origin' }, { id: 2, type: 'horizontal', a: '1.center', b: '1.major' }, { id: 3, type: 'major_radius', of: '1', value: 'r' }, { id: 4, type: 'minor_radius', of: '1', value: 8 }];
  const said = [await run('feature_add', { feature: { type: 'constrained_sketch', plane: { origin: [0, 0, 0] }, sketch: { format: 'coreshape-sketch', version: 1, entities, constraints } } }), await run('feature_add', { feature: { type: 'extrude', sketch: 1, length: 10, mode: 'new_body' } })];
  await settle(500);
  st = await t.state();
  check('a radius can be a variable', !st.failed && near(st.volume, Math.PI * 20 * 8 * 10, 1e-6), `${st.volume} ${said}`);
  await page.evaluate(() => window.schmishape.preview.openPreview('r')); await settle(400);
  await page.$eval('[aria-label="Value to try for r"]', (el) => { el.focus(); el.select(); });
  await page.keyboard.type('33'); await page.keyboard.press('Enter');
  await page.waitForFunction(() => !window.schmishape.preview.unfinished(), { timeout: 60000 }); await settle(500);
  const max = await page.evaluate(() => window.schmishape.view.renderer.other?.now?.data?.max ?? null);
  check('trying another shows the part so', !!max && Math.abs(max[0] - 33) < 0.05 && Math.abs(max[1] - 8) < 0.05, JSON.stringify(max));
  await t.shot('09-preview');
  await page.evaluate(() => window.schmishape.preview.closePreview()); await settle(400);
  check('and closing it leaves the part alone', near((await t.state()).volume, st.volume, 1e-9));
});

await t.done();
