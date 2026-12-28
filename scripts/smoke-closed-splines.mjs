// A spline closed on its first point: held closed by the solver, without a corner, on the points it was drawn through.
// Those take constraints, dimensions and variables, are dragged, added and taken away. Then what's done to such a curve:
// tangent, offset, mirrored, patterned, trimmed, copied, used on a part, written as text, and one closed by the app alone
// before the solver could. Where curves are is worked out here from their control points, not by the app.
// Usage: node scripts/smoke-closed-splines.mjs <url> <screenshot folder>. ONLY=name,name runs just those parts.
import { registerHooks } from 'node:module';
import { open } from './harness.mjs';
const t = await open('closed-splines');
const { page, check, settle, wait } = t;
const at = (x, y) => page.evaluate((x, y) => { const s = window.schmishape.session(), b = document.querySelector('[data-testid=viewport]').getBoundingClientRect(), p = s.screen([x, y]); return [p[0] + b.left, p[1] + b.top]; }, x, y);
const data = () => page.evaluate(async () => { const s = window.schmishape.session(); return JSON.parse(JSON.stringify(await s.settled())); });
const tool = (n) => page.evaluate((n) => window.schmishape.session().setTool(n), n);
/** A click a few pixels off, as a hand makes it. */
const click = async (x, y, off = [0, 0]) => { const p = await at(x, y); await t.clickAt(p[0] + off[0], p[1] + off[1]); };
const key = async (k) => { await page.keyboard.press(k); await settle(250); };
const drag = async (from, to) => {
  const a = await at(...from), b = await at(...to);
  await page.mouse.move(a[0] + 2, a[1] - 1); await wait(40); await page.mouse.down();
  for (let i = 1; i <= 14; i++) { const k = i / 14; await page.mouse.move(a[0] + (b[0] - a[0]) * k + Math.sin(i * 2) * 4 * (1 - k), a[1] + (b[1] - a[1]) * k + Math.cos(i) * 4 * (1 - k)); await wait(16); }
  await page.mouse.up(); await settle(300);
};
const start = async () => {
  await t.fresh();
  await page.$eval('[data-command="sketch"]', (e) => e.click()); await wait(100);
  await page.$eval('[data-plane="1"]', (e) => e.click()); await settle(500);
};
const line = async (a, b) => { await tool('line'); await click(...a); await click(...b); await key('Escape'); await tool('select'); };
const spline = async (pts) => { await tool('spline'); for (const p of pts) await click(...p); await key('Enter'); await tool('select'); await settle(150); };
const undo = async () => { await page.keyboard.down('Control'); await key('z'); await page.keyboard.up('Control'); };
const finish = async () => { await page.evaluate(() => window.schmishape.finishSketch()); await settle(600); return (await t.state()).features.at(-1).id; };
const of = (d, type) => d.entities.filter((e) => e.type === type && !e.construction);
/** Picks these with the mouse, a few pixels off, and presses a constraint's button. */
const tie = async (type, ...places) => {
  await key('Escape'); await tool('select');
  for (const [i, p] of places.entries()) { if (i) await page.keyboard.down('Shift'); await click(...p, [2, -2]); if (i) await page.keyboard.up('Shift'); }
  await page.evaluate(async (type) => { const s = window.schmishape.session(); s.addConstraint(type); await s.settled(); }, type);
  await settle(250);
};

const S = (e, u) => {
  const p = e.degree, k = e.knots, n = e.points.length; let s = p;
  while (s < n - 1 && u >= k[s + 1]) s++;
  const d = Array.from({ length: p + 1 }, (_, j) => [...e.points[s - p + j]]);
  for (let r = 1; r <= p; r++) for (let j = p; j >= r; j--) { const i = s - p + j, a = (u - k[i]) / (k[i + p - r + 1] - k[i]); d[j] = [0, 1].map((c) => d[j - 1][c] * (1 - a) + d[j][c] * a); }
  return d[p];
};
const D = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
/** The points a spline says it's kept through. */
const kept = (e) => (e.through_at ?? []).map((u) => S(e, u));
const off = (e, q) => {
  let lo = e.knots[0], hi = e.knots.at(-1), best = Infinity;
  for (let round = 0; round < 14; round++) { const many = round ? 80 : 1200, w = (hi - lo) / many; let u = lo; best = Infinity; for (let i = 0; i <= many; i++) { const d = D(S(e, lo + w * i), q); if (d < best) { best = d; u = lo + w * i; } } lo = Math.max(e.knots[0], u - w); hi = Math.min(e.knots.at(-1), u + w); }
  return best;
};
const strays = (e, from) => { let m = 0; for (let i = 0; i <= 50; i++) m = Math.max(m, off(from, S(e, e.knots[0] + ((e.knots.at(-1) - e.knots[0]) * i) / 50))); return m; };
/** All but these are where they were. One held on something that can move itself is met halfway, a few ten-millionths off. */
const others = (now, was, but, tol = 1e-6) => now.length === was.length && was.every((p, i) => but.includes(i) || D(p, now[i]) < tol || void console.log(`       ${i} is ${D(p, now[i]).toPrecision(3)} off`));
const say = (l) => JSON.stringify(l, (_, v) => (typeof v === 'number' ? +v.toPrecision(9) : v));
const twice = () => page.evaluate(() => window.schmishape.session().analysis[0]().redundant.length);
const free = () => page.evaluate(() => [...window.schmishape.session().analysis[0]().free]);
const said = () => page.evaluate(() => [...document.querySelectorAll('[data-testid=toast], .toast')].map((e) => e.textContent).join(' | '));
const set = (value) => page.evaluate((value) => window.schmishape.mutate('parameter_set', { name: 'reach', value }).then(() => {}), value);


/** The way it goes at its first and its last place, from its control points: a corner or a jump there is where it doesn't run on. */
const seam = (e) => {
  const q = e.points, k = e.knots, n = e.degree, m = q.length - 1, way = (a, b, w) => [n * (b[0] - a[0]) / w, n * (b[1] - a[1]) / w];
  const first = way(q[0], q[1], k[n + 1] - k[1]), last = way(q[m - 1], q[m], k[m + n] - k[m]);
  return { gap: D(q[0], q[m]), slope: D(first, last) / Math.hypot(...first) };
};
const smooth = (e) => { const s = seam(e); return e.closed === true && s.gap < 1e-9 && s.slope < 1e-7; };
const area = (e) => { let a = 0; const n = 20000, u = e.knots[0], w = e.knots.at(-1) - u; let p = S(e, u); for (let i = 1; i <= n; i++) { const q = S(e, u + (w * i) / n); a += (p[0] * q[1] - p[1] * q[0]) / 2; p = q; } return Math.abs(a); };
const regions = () => page.evaluate(async () => { const s = window.schmishape.session(); await s.settled(); return s.regions.length; });
const links = () => page.evaluate(() => JSON.parse(JSON.stringify(window.schmishape.session().links)));
const loop = async (pts) => { await tool('spline'); for (const [i, p] of pts.entries()) await click(...p, [[2, -1], [-1, 2], [1, 1]][i % 3]); await click(...pts[0], [5, 3]); await settle(300); await tool('select'); };
const menu = async (p, off = [1, -1]) => { const q = await at(...p); await page.mouse.move(q[0] + 4, q[1] + 4); await page.mouse.click(q[0] + off[0], q[1] + off[1], { button: 'right' }); await wait(150); return page.$$eval('.menu [data-item]', (all) => all.map((e) => e.dataset.item)); };
const choose = async (item) => { await page.$eval(`.menu [data-item="${item}"]`, (e) => e.click()); await settle(400); };
const one = async () => of(await data(), 'spline')[0];
const place = (e, k) => S(e, e.knots[0] + (e.knots.at(-1) - e.knots[0]) * k);
const why = async (what) => { const m = await said(); return what.test(m) || void console.log(`       it said: ${m}`); };

const R = [[-30, -2], [-14, 15], [12, 12], [30, -4], [4, -16]];
const only = process.env.ONLY?.split(',');
const section = async (name, run) => { if (only && !only.includes(name)) return; console.log(name); await run(); };
let d, e, f, l, was, now;

await section('drawn', async () => {
  await start(); await tool('spline'); for (const p of R) await click(...p, [2, -2]);
  const a = await at(...R[0]); await page.mouse.move(a[0] + 6, a[1] - 4); await wait(100);
  check('near the first point it says it will close', await page.evaluate(() => !!window.schmishape.session().snap?.closes));
  await t.shot('01-closing');
  await click(...R[0], [6, -4]); await settle(300); await tool('select');
  d = await data(); e = of(d, 'spline')[0]; was = kept(e);
  check('it’s closed without a corner', of(d, 'spline').length === 1 && smooth(e), say(seam(e)));
  check('kept on each point clicked, once', was.length === 5 && was.every((p, i) => D(p, R[i]) < 0.9) && e.points.length === 8, say(was));
  check('with nothing hidden to hold it', d.entities.length === 1 && d.constraints.length === 0 && !Object.keys((await links()).helpers).length, say(d));
  check('its points are free, each once', (await free()).join() === ['start', 't1', 't2', 't3', 't4'].map((p) => `${e.id}.${p}`).join(), (await free()).join());
  check('and it goes round an area', (await regions()) === 1);
  await undo(); check('undo takes it away', of(await data(), 'spline').length === 0);
  await page.keyboard.down('Control'); await key('y'); await page.keyboard.up('Control'); e = await one(); check('and redo brings it back', !!e && smooth(e));
  const id = await finish();
  await t.mutate('feature_add', { feature: { type: 'extrude', sketch: id, length: 10 } }); await settle(400);
  const s = await t.state();
  check('extruded, it has the volume it goes round', t.near(s.volume, area(e) * 10, 1e-5), `${s.volume} ${area(e) * 10} ${s.steps.at(-1)?.error ?? ''}`);
  await t.shot('02-extruded');
});

await section('held', async () => {
  await start(); await loop(R); e = await one(); was = kept(e);
  await tie('horizontal', was[2], [0, 0]);
  e = await one(); now = kept(e);
  check('a point of it is held level with the origin, and the rest stay', Math.abs(now[2][1]) < 1e-9 && others(now, was, [2]) && smooth(e), say([was, now]));
  was = now;
  await tie('vertical', now[0], now[1]);
  e = await one(); now = kept(e);
  check('the one where it closes too', Math.abs(now[0][0] - now[1][0]) < 1e-7 && others(now, was, [0, 1]) && smooth(e), say([now[0][0] - now[1][0], seam(e), was, now]));
  was = now;
  await tool('dimension'); await click(...now[3], [2, 1]); await click(0, 0, [1, -2]); await click(16, 26); await settle(300);
  if (await page.$('[data-testid=dim-input]')) { await page.type('[data-testid=dim-input]', '27'); await key('Enter'); } await tool('select');
  d = await data(); e = of(d, 'spline')[0]; now = kept(e);
  const c = d.constraints.find((x) => x.value !== undefined), m = !c ? 0 : c.type === 'horizontal_distance' ? Math.abs(now[3][0]) : c.type === 'vertical_distance' ? Math.abs(now[3][1]) : D(now[3], [0, 0]);
  check('a point is measured, and put just so far off', Math.abs(m - 27) < 1e-9 && others(now, was, [3]) && smooth(e), say([c, now]));
  check('nothing is held twice', (await twice()) === 0);
  was = now;
  for (const to of [[8, -22], [-2, -12], [6, -20]]) await drag(kept(await one())[4], to);
  e = await one(); now = kept(e);
  check('one dragged about is at the pointer, and the others haven’t crept', D(now[4], [6, -20]) < 0.05 && others(now, was, [4]) && smooth(e), say([was, now]));
  await t.shot('03-held');
  for (let i = 0; i < 3; i++) await undo();
  check('undo brings it back', kept(await one()).every((p, i) => D(p, was[i]) < 1e-9));
  await start(); await loop(R); e = await one(); was = kept(e);
  await drag(was[0], [-36, 6]);
  e = await one(); now = kept(e);
  check('dragged where it closes, it still runs on there', D(now[0], [-36, 6]) < 0.05 && others(now, was, [0]) && smooth(e), say([seam(e), now]));
  was = e; await drag(place(e, 0.5), [place(e, 0.5)[0] + 3, place(e, 0.5)[1] + 5]);
  e = await one(); check('and by the curve itself', smooth(e) && strays(e, was) > 0.5);
});

await section('variable', async () => {
  await start(); await loop(R); await set(18);
  d = await data(); e = of(d, 'spline')[0];
  await page.evaluate(async (id) => { const s = window.schmishape.session(); await s.change((d) => { d.constraints.push({ id: 900, type: 'vertical_distance', a: 'origin', b: `${id}.t1`, value: 'reach' }); }); }, e.id);
  was = kept(await one());
  const id = await finish();
  await t.mutate('feature_add', { feature: { type: 'extrude', sketch: id, length: 1 } });
  for (const value of [24, 10]) {
    await set(value); await settle(500);
    const v = (await t.state()).volume; await t.edit(id);
    e = await one(); now = kept(e);
    check(`from outside the sketch it follows to ${value}, still smooth, and the others stay`, Math.abs(now[1][1] - value) < 1e-8 && smooth(e) && others(now, was, [1]), say([now[1][1] - value, seam(e), now]));
    check('and so does the part', t.near(v, area(e), 1e-5), `${v} ${area(e)}`);
    await page.evaluate(() => window.schmishape.finishSketch()); await settle(400);
  }
});

await section('points', async () => {
  await start(); await loop(R); e = await one();
  await tie('horizontal', kept(e)[3], [0, 0]); e = await one(); was = kept(e);
  const spot = S(e, (e.through_at[1] + e.through_at[2]) / 2);
  let items = await menu(spot);
  check('a right click on the curve offers a point there', items.includes('Add a point here'), items.join());
  await t.shot('04-menu');
  await choose('Add a point here');
  d = await data(); f = of(d, 'spline')[0]; now = kept(f);
  check('it has one more, and is the same curve', now.length === 6 && D(now[2], spot) < 0.3 && strays(f, e) < 1e-7 && smooth(f), say([strays(f, e), now]));
  check('what held a later one still holds that', d.constraints.some((c) => [c.a, c.b].includes(`${f.id}.t4`)) && Math.abs(now[4][1]) < 1e-9, say(d.constraints));
  await drag(now[2], [now[2][0], now[2][1] + 6]);
  f = await one(); check('and it’s dragged like any', others(kept(f), now, [2]) && D(kept(f)[2], now[2]) > 5 && smooth(f), say(kept(f)));
  await page.keyboard.press('Escape'); items = await menu(kept(f)[2]);
  check('on a point it offers to take it away', items.includes('Remove this point') && !items.includes('Add a point here'), items.join());
  was = kept(f); await choose('Remove this point');
  d = await data(); f = of(d, 'spline')[0]; now = kept(f);
  check('the rest are where they were', now.length === 5 && others(now, was.filter((_, i) => i !== 2), []) && smooth(f) && d.constraints.some((c) => [c.a, c.b].includes(`${f.id}.t3`)), say(now));
  was = now; await menu(now[0]); await choose('Remove this point');
  f = await one(); now = kept(f);
  check('even without the one where it closed', now.length === 4 && others(now, was.slice(1), []) && smooth(f), say(now));
  await menu(now.find((p) => Math.abs(p[1]) < 1e-9)); await choose('Remove this point');
  check('one that’s held says its constraint went with it', (await why(/constraint on that point went with it/)) && (await data()).constraints.length === 0);
  items = await menu(kept(await one())[0]);
  check('three are the least it can have', kept(await one()).length === 3 && !items.includes('Remove this point'), items.join());
  await key('Escape');
  await start(); await spline(R); e = await one(); was = kept(e);
  await menu(S(e, (e.through_at[1] + e.through_at[2]) / 2)); await choose('Add a point here');
  f = await one(); check('an open one takes a point as well, and stays as it is', f.through_at.length === 6 && strays(f, e) < 1e-7, say(strays(f, e)));
  await menu(kept(f)[0]); await choose('Remove this point');
  f = await one(); check('and does without its first', kept(f).length === 5 && D(f.points[0], was[1]) < 1e-6, say(kept(f)));
});

await section('tangent', async () => {
  await start(); await loop(R); e = await one(); was = kept(e);
  await line([14, 22], [38, 23]); l = of(await data(), 'line')[0];
  await tie('coincident', l.start, was[2]);
  const before = await one(), on = of(await data(), 'line')[0];
  await tie('tangent', [(on.start[0] + on.end[0]) / 2, (on.start[1] + on.end[1]) / 2], place(before, 0.7));
  const met = () => { l = of(d, 'line')[0]; e = of(d, 'spline')[0]; const p = kept(e)[0], h = 1e-5, q = S(e, e.knots[0] + h), a = [q[0] - p[0], q[1] - p[1]], b = [l.end[0] - l.start[0], l.end[1] - l.start[1]]; return { on: D(p, l.start), turn: Math.abs(a[0] * b[1] - a[1] * b[0]) / Math.hypot(...a) / Math.hypot(...b) }; };
  d = await data(); let m = met();
  check('a line held on one of its points can be tangent there', d.constraints.some((c) => c.type === 'tangent') && m.on < 1e-9 && m.turn < 1e-5 && smooth(e), `${say([m, seam(e), d.constraints, l, kept(e)])} ${await said()}`);
  check('no point is thrown off by it', kept(e).every((p) => kept(before).some((q) => D(p, q) < 10)), say([kept(before), kept(e)]));
  check('nothing is held twice', (await twice()) === 0);
  await drag(l.end, [40, 34]); d = await data(); m = met();
  check('turned, it stays tangent and smooth', m.on < 1e-9 && m.turn < 1e-5 && smooth(e), say([m, seam(e)]));
  await t.shot('05-tangent');
  now = kept(e); await line([-40, -20], [-20, -28]); const other = of(await data(), 'line')[1];
  const third = now.reduce((a, b) => (D(b, other.end) < D(a, other.end) ? b : a));
  await tie('coincident', other.end, third); d = await data(); const count = d.constraints.length;
  await tie('tangent', [(of(d, 'line')[1].start[0] + of(d, 'line')[1].end[0]) / 2, (of(d, 'line')[1].start[1] + of(d, 'line')[1].end[1]) / 2], place(of(d, 'spline')[0], 0.55));
  check('at a second point it’s refused in plain words', (await why(/tangent at one of its points only/)) && (await data()).constraints.length === count);
  // On the curve, but between its points.
  await start(); await loop(R); e = await one(); const spot = S(e, (e.through_at[1] + e.through_at[2]) / 2);
  await line([spot[0] + 1, spot[1] + 10], [spot[0] - 20, spot[1] + 14]); d = await data();
  await page.evaluate(async (a, b) => { const s = window.schmishape.session(); await s.change((d) => { d.constraints.push({ id: 700, type: 'coincident', a, b }); }); }, `${of(d, 'line')[0].id}.start`, `${e.id}`);
  d = await data(); l = of(d, 'line')[0]; const n = kept(of(d, 'spline')[0]).length;
  await tie('tangent', [(l.start[0] + l.end[0]) / 2, (l.start[1] + l.end[1]) / 2], place(of(d, 'spline')[0], 0.7));
  d = await data(); m = met();
  check('held between two points, it becomes a point and is tangent there', m.on < 1e-9 && m.turn < 1e-5 && smooth(e) && kept(e).length === n + 1, `${say([m, seam(e), kept(e).length])} ${await said()}`);
});

const flip = (p, a, b) => { const l2 = D(a, b), u = [(b[0] - a[0]) / l2, (b[1] - a[1]) / l2], k = (p[0] - a[0]) * u[0] + (p[1] - a[1]) * u[1]; return [2 * (a[0] + u[0] * k) - p[0], 2 * (a[1] + u[1] * k) - p[1]]; };
const small = R.map(([x, y]) => [x * 0.45 - 22, y * 0.6]);
await section('copies', async () => {
  await start(); await loop(small); await line([0, -16], [0, 18]);
  await tool('mirror'); await click(0, 5, [2, 0]); await click(...place(await one(), 0.3), [1, 1]); await settle(300); await tool('select');
  d = await data(); l = of(d, 'line')[0]; [e, f] = of(d, 'spline');
  const mirrored = () => Math.max(...Array.from({ length: 60 }, (_, i) => D(flip(place(e, i / 60), l.start, l.end), place(f, i / 60))));
  check('mirrored, it’s the same curve the other way round, closed too', !!f && mirrored() < 1e-9 && smooth(f) && (await twice()) === 0 && (await regions()) === 2, f && `${say(mirrored())} ${await twice()} ${await regions()}`);
  const to = [kept(f)[2][0] + 4, kept(f)[2][1] + 5]; was = kept(f); await drag(was[2], to);
  d = await data(); l = of(d, 'line')[0]; [e, f] = of(d, 'spline');
  check('dragged by the copy, both move alike', D(kept(f)[2], to) < 0.05 && mirrored() < 1e-7 && smooth(e) && smooth(f), say([mirrored(), kept(f)[2], to]));
  const count = kept(e).length; await menu(place(e, 0.5)); await choose('Add a point here');
  check('its points can’t be added to while it’s tied, and it says so', (await why(/tied to its mirrored or patterned copies/)) && kept(of(await data(), 'spline')[0]).length === count);
  for (const kind of ['linear', 'circular']) {
    await start(); await loop(small); e = await one();
    await page.evaluate(async (kind, id) => { const s = window.schmishape.session(); s.selection[1]([`${id}`]); s.setTool(`sketch-${kind}`); s.setPattern(kind === 'linear' ? { count: 2, dx: 40, dy: 0 } : { count: 3 }); }, kind, e.id); await settle(200);
    await t.shot(`06-${kind}`); await key('Enter'); await settle(400); await tool('select');
    d = await data(); const all = of(d, 'spline');
    check(`patterned ${kind}: copies of it, closed, and nothing held twice`, all.length > 1 && all.every(smooth) && (await twice()) === 0, `${all.length} ${say(all.map(seam))} ${await twice()} ${await said()}`);
    if (all.length > 1) { was = kept(all[0]); await drag(was[1], [was[1][0] - 3, was[1][1] + 4]); const after = of(await data(), 'spline'); check('and a point dragged on one goes along on all', D(kept(after[0])[1], was[1]) > 3 && after.every(smooth) && t.near(area(after[0]), area(after[1]), 1e-6), say(after.map(area))); }
  }
  await start(); await loop(small); await tie('horizontal', kept(await one())[2], kept(await one())[1]); e = await one();
  await tool('select'); await click(...place(e, 0.5)); await page.keyboard.down('Control'); await key('c'); await page.keyboard.up('Control');
  const p = await at(20, 5); await page.mouse.move(...p); await page.keyboard.down('Control'); await key('v'); await page.keyboard.up('Control'); await settle(300);
  d = await data(); const both = of(d, 'spline');
  check('copied and pasted, it’s closed with its constraint', both.length === 2 && both.every(smooth) && t.near(area(both[0]), area(both[1]), 1e-9) && d.constraints.filter((c) => /\.t2/.test(c.a) && /\.t1/.test(c.b)).length === 2 && (await regions()) === 2, `${both.length} ${say(d.constraints)} ${await regions()}`);
});

await section('edits', async () => {
  await start(); await loop(R); e = await one();
  await tool('offset'); const s = place(e, 0.35), p = await at(...s); await click(...s, [1, 1]); await page.mouse.move(p[0] + 8, p[1] - 20); await wait(100); await page.mouse.move(p[0] + 10, p[1] - 26); await wait(100); await page.mouse.down(); await page.mouse.up(); await settle(400); await key('Enter'); await tool('select');
  d = await data(); [e, f] = of(d, 'spline');
  const gaps = () => Array.from({ length: 60 }, (_, i) => off(e, place(f, i / 60))), span = (g) => Math.max(...g) - Math.min(...g);
  check('offset, the copy is as far off all the way round, and closed', !!f && span(gaps()) < 2.2e-3 && seam(f).gap < 1e-9 && seam(f).slope < 1e-4 && (await regions()) === 2, f && `${span(gaps())} ${say(seam(f))} ${await regions()} ${await said()}`);
  await drag(kept(e)[3], [36, -8]); d = await data(); [e, f] = of(d, 'spline');
  check('and follows when a point is dragged', span(gaps()) < 2.2e-3 && smooth(e), `${span(gaps())}`);
  for (const [name, spot] of [['away from where it closes', 0.55], ['round where it closes', 0]]) {
    await start(); await loop(R); await line([-10, -30], [-8, 30]); await tie('horizontal', kept(await one())[name[0] === 'a' ? 1 : 3], [0, 0]); const whole = await one();
    await tool('trim'); await click(...place(whole, spot), [2, 1]); await settle(300); await tool('select');
    d = await data(); e = of(d, 'spline')[0];
    check(`trimmed ${name}, it’s one open piece of the same curve`, of(d, 'spline').length === 1 && !e.closed && strays(e, whole) < 1e-7 && D(e.points[0], e.points.at(-1)) > 5 && (await twice()) === 0, `${say([strays(e, whole), !!e.closed, kept(whole), kept(e), whole.through_at, e.through_at])} ${await said()}`);
    check('still on its points', (e.through_at ?? []).length === e.points.length && kept(whole).filter((q) => off(e, q) < 1e-6).every((q) => kept(e).some((x) => D(x, q) < 1e-6)), say([kept(whole), kept(e)]));
  }
  await start(); await loop(R); await line([40, -20], [40, 20]); await tool('extend'); await click(...place(await one(), 0.02), [1, 1]);
  check('it can’t be extended, and it says so', await why(/no end to extend/)); await tool('select');
  e = await one(); await click(...place(e, 0.4)); await page.evaluate(() => window.schmishape.session().toggleConstruction()); await settle(300);
  f = (await data()).entities.find((x) => x.type === 'spline');
  check('as construction it’s closed and bounds nothing', f.construction && smooth(f) && (await regions()) === 0);
});

await section('used', async () => {
  await start(); await loop(R); e = await one(); const id = await finish();
  await t.mutate('feature_add', { feature: { type: 'extrude', sketch: id, length: 10 } }); await settle(400);
  await page.evaluate(() => window.schmishape.mutate('feature_add', { feature: { type: 'constrained_sketch', plane: { origin: [0, 0, 10] }, sketch: { format: 'coreshape-sketch', version: 1, entities: [], constraints: [] } } })); await settle(300);
  // The part has it as a few edges one after another. Its top face takes all of them.
  await t.edit((await t.state()).features.at(-1).id); await tool('use'); await click(3, 0); await settle(500); await tool('select');
  d = await data(); const got = d.entities.filter((x) => x.type === 'projected').map((x) => x.geometry).filter((g) => g?.type === 'spline');
  check('its edges on a part come into another sketch as the same curve, all round', got.length > 0 && got.every((g) => strays({ degree: 3, ...g }, e) < 1e-6) && kept(e).every((p) => got.some((g) => off({ degree: 3, ...g }, p) < 1e-6)) && (await regions()) === 1, `${say(d.entities).slice(0, 600)} ${await regions()} ${await said()}`);
  await t.shot('07-used');
});

await section('from before', async () => {
  // As an earlier version left it: two more control points beside where it closes, held there by a hidden line and a point.
  registerHooks({ resolve: (specifier, context, next) => next(/^\.\.?\//.test(specifier) && !/\.\w+$/.test(specifier) ? `${specifier}.ts` : specifier, context) });
  const { roundThrough, chordSpots } = await import('../src/sketch/curves.ts'), u = chordSpots([...R, R[0]]), old = roundThrough(u, [...R, R[0]]), n = old.points.length;
  const con = (id, more) => ({ id, ...more }), co = (id, a, b) => con(id, { type: 'coincident', a, b });
  await start();
  const mid = S(old, u.at(-1) / 2);
  await page.evaluate(async (old, u, cons, mid, n) => {
    const s = window.schmishape.session();
    s.links.splines[1] = { u, pins: {} }; s.links.helpers = { 2: [1], 3: [1] }; s.links.hiddenCons = cons.map((c) => c.id);
    await s.change((d) => { d.entities.push({ id: 1, type: 'spline', ...old }, { id: 2, type: 'point', at: mid, construction: true }, { id: 3, type: 'line', start: old.points[n - 2], end: old.points[1], construction: true }); d.constraints.push(...cons); });
  }, old, u, [co(1, '2', '1'), co(2, '1.start', '1.end'), co(3, '3.start', `1.p${n - 2}`), co(4, '3.end', '1.p1'), con(5, { type: 'midpoint', point: '1.start', line: '3' })], mid, n);
  d = await data(); check('it’s in the document as one had it', d.entities.length === 3 && (await regions()) === 1 && (await twice()) === 0, `${d.entities.length} ${await regions()} ${await twice()} ${await said()}`);
  const id = await finish(), text = () => page.evaluate(() => window.schmishape.documentText()), wrote = await text();
  await t.edit(id); await page.evaluate(() => window.schmishape.finishSketch()); await settle(400);
  check('only looking at it changes nothing', (await text()) === wrote);
  await t.edit(id); d = await data(); e = d.entities.find((x) => x.id === 1);
  await drag(R[2], [14, 17]); f = (await data()).entities.find((x) => x.id === 1);
  check('a point dragged goes along as it did, and the rest stay', off(f, [14, 17]) < 0.05 && [0, 1, 3, 4].every((i) => off(f, R[i]) < 1e-6) && seam(f).slope < 1e-4, say(R.map((p) => off(f, p))));
  await undo();
  await tie('horizontal', R[1], [0, 0]);
  d = await data(); f = d.entities.find((x) => x.id === 1); now = kept(f);
  check('once a point is held the solver keeps it, with nothing hidden left', smooth(f) && d.entities.length === 1 && d.constraints.length === 1 && Math.abs(now[1]?.[1]) < 1e-9 && others(now, R, [1], 1e-6), say(d));
  check('nothing hidden is left beside the sketch either', await links().then((k) => !Object.keys(k.helpers).length && !k.hiddenCons.length && !Object.keys(k.splines).length));
  await undo(); d = await data(); check('undo gives it back as it was', d.entities.length === 3 && d.constraints.length === 5);
});

await section('closing', async () => {
  await start(); await spline(R); e = await one(); await drag(kept(e)[4], [kept(e)[0][0] + 0.5, kept(e)[0][1] - 0.4]);
  d = await data(); e = of(d, 'spline')[0];
  check('an open one whose ends are put together stays open', !e.closed && D(e.points[0], e.points.at(-1)) < 1, say([e.points[0], e.points.at(-1), d.constraints]));
  const items = await menu(place(e, 0.4)); check('and a right click offers to close it', items.includes('Close smoothly'), items.join());
  was = kept(e); await choose('Close smoothly');
  d = await data(); f = of(d, 'spline')[0];
  check('then it’s smooth there, on the same points', smooth(f) && kept(f).length === 4 && others(kept(f), was.slice(0, 4), []) && d.constraints.length === 0 && (await twice()) === 0, `${say([kept(f), d.constraints])} ${await said()}`);
  await undo(); check('undo opens it', !(await one()).closed);
  // A constraint can't hold the ends together, and says what can. A line held on each end stays on the closed one.
  await start(); await spline(R); e = await one(); await line([-44, -20], [-40, -6]); l = of(await data(), 'line')[0];
  await tie('coincident', kept(e)[4], kept(e)[0]);
  check('holding its ends together by a constraint says to close it', (await why(/choose Close smoothly/)) && (await data()).constraints.length === 0);
  await tie('coincident', l.end, kept(e)[4]); e = await one(); await drag(kept(e)[0], [kept(e)[4][0] + 0.5, kept(e)[4][1] - 0.4]); e = await one(); was = kept(e);
  await menu(place(e, 0.4)); await choose('Close smoothly');
  d = await data(); f = of(d, 'spline')[0]; l = of(d, 'line')[0];
  check('closed, what held its last point holds its first', smooth(f) && kept(f).length === 4 && others(kept(f), was.slice(0, 4), [0]) && D(l.end, kept(f)[0]) < 1e-9 && d.constraints.length === 1 && (await twice()) === 0, `${say([d.constraints, kept(f), was])} ${await said()}`);
});

await section('text', async () => {
  await start(); await loop(R); e = await one(); const id = await finish();
  const run = (name, input = {}) => page.evaluate(async (name, input) => { const r = await window.schmishape.runTool(name, input); return r.content.map((c) => c.text ?? '').join('\n'); }, name, input);
  const doc = async () => JSON.parse(await page.evaluate(() => window.schmishape.documentText())).features.find((x) => x.id === id).sketch;
  const text = await run('text_read'), mine = text.split('\n').find((x) => /^\s*spline |: spline|spline \d/.test(x)) ?? text, stamp = async () => /stamp (?:is now |is )?(\S+?)\.?(?:\n|$|\. )/.exec(await run('text_read'))?.[1];
  check('its text says it’s closed', /closed: true/.test(mine) && /through_at/.test(mine), mine?.slice(0, 400));
  const wrote = await run('text_write', { stamp: await stamp(), edits: [{ old: mine, new: `${mine}\n  dy(origin, ${e.id}.t1) = 20\n  spline 40: {through: [[50, 0], [60, 9], [70, 1], [60, -8]], closed: true}` }] }); await settle(300);
  let s = await doc(); const a = s.entities.find((x) => x.id === e.id), b = s.entities.find((x) => x.id === 40);
  check('written back with one of its points held, it’s held', a && a.closed && s.constraints.some((c) => [c.a, c.b].includes(`${e.id}.t1`)), wrote.slice(0, 400));
  check('and one written by its points is closed on them', b && smooth(b) && kept(b).length === 4 && kept(b).every((p, i) => D(p, [[50, 0], [60, 9], [70, 1], [60, -8]][i]) < 1e-9), say(b));
  const no = await run('text_write', { stamp: await stamp(), edits: [{ old: 'closed: true', new: 'closed: true, weights: [1, 2, 1, 1, 1, 1, 1, 1]' }] }).catch((x) => String(x));
  check('what can’t be closed is refused in plain words', !/degree \d and|control point \d/.test(no) && no.length > 0 && say(await doc()) === say(s), no.slice(0, 400));
  await t.edit(id); d = await data(); check('and all of it opens, solved', of(d, 'spline').every(smooth) && (await regions()) === 2 && Math.abs(kept(of(d, 'spline').find((x) => x.id === e.id))[1][1] - 20) < 1e-8, `${await regions()} ${say(d.constraints)}`);
});

await t.done();
