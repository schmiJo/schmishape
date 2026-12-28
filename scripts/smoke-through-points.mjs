// A spline stays on the points it was drawn through, and those are points like any other: held on something, measured,
// moved by a variable from outside the sketch, dragged, with all the others where they were. Then what's done to such a
// spline: trimmed, extended, mirrored, patterned, offset, written as text, and one drawn before there was any of this.
// Where curves are is worked out here from their control points alone, not by the app.
// Usage: node scripts/smoke-through-points.mjs <url> <screenshot folder>. ONLY=name,name runs just those parts.
import { open } from './harness.mjs';
const t = await open('through-points');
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
  for (let round = 0; round < 14; round++) { const w = (hi - lo) / 80; let u = lo; best = Infinity; for (let i = 0; i <= 80; i++) { const d = D(S(e, lo + w * i), q); if (d < best) { best = d; u = lo + w * i; } } lo = Math.max(e.knots[0], u - w); hi = Math.min(e.knots.at(-1), u + w); }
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

const P = [[-34, 4], [-18, 16], [5, -8], [16, 12], [32, 2]];
const only = process.env.ONLY?.split(',');
const section = async (name, run) => { if (only && !only.includes(name)) return; console.log(name); await run(); };
let d, e, f, l, was, now;

await section('held', async () => {
  await start(); await spline(P);
  d = await data(); e = of(d, 'spline')[0]; was = kept(e);
  check('a drawn spline has a point for each click', was.length === 5 && was.every((p, i) => D(p, P[i]) < 0.2), say(was));
  check('and all of them are free', (await free()).join() === ['start', 't1', 't2', 't3', 'end'].map((p) => `${e.id}.${p}`).join(), (await free()).join());
  await line([-20, 30], [-40, 33]);
  l = of(await data(), 'line')[0];
  await tie('coincident', l.start, was[1]);
  d = await data(); [e, l] = [of(d, 'spline')[0], of(d, 'line')[0]]; now = kept(e);
  check('a point of it is held on a line’s end, exactly', D(now[1], l.start) < 1e-9 && others(now, was, [1]), say([now, l.start]));
  check('by the point itself, with nothing more in the sketch', d.entities.length === 2 && d.constraints.some((c) => c.type === 'coincident' && [c.a, c.b].includes(`${e.id}.t1`)), say(d.constraints));
  was = now;
  await tie('horizontal', now[2], [0, 0]);
  e = of(await data(), 'spline')[0]; now = kept(e);
  check('another is level with the origin, and the rest stay', Math.abs(now[2][1]) < 1e-8 && others(now, was, [2]), say(now));
  was = now;
  await tool('dimension'); await click(...now[3], [2, 1]); await click(0, 0, [1, -2]); await click(8, 26); await settle(300);
  check('a point can be measured', !!(await page.$('[data-testid=dim-input]')));
  await page.type('[data-testid=dim-input]', '24'); await key('Enter'); await tool('select');
  d = await data(); e = of(d, 'spline')[0]; now = kept(e);
  const c = d.constraints.find((x) => x.value !== undefined), m = c.type === 'horizontal_distance' ? Math.abs(now[3][0]) : c.type === 'vertical_distance' ? Math.abs(now[3][1]) : D(now[3], [0, 0]);
  check('and put just so far off', Math.abs(m - 24) < 1e-9 && others(now, was, [3]), say([c, now]));
  check('nothing is held twice', (await twice()) === 0);
  await t.shot('01-held');
  was = now;
  await drag(now[4], [40, -9]);
  d = await data(); e = of(d, 'spline')[0]; now = kept(e);
  check('an end dragged is at the pointer, and the rest stay', D(now[4], [40, -9]) < 0.05 && others(now, was, [4]), say(now));
  was = now;
  await drag(now[2], [now[2][0] - 4, 14]);
  e = of(await data(), 'spline')[0]; now = kept(e);
  check('one that’s held goes where it can', Math.abs(now[2][1]) < 1e-9 && Math.abs(now[2][0] - was[2][0] + 4) < 0.05 && others(now, was, [2]), say(now));
  const long = now;
  for (const to of [[-10, 22], [-24, 9], [-12, 25], [-24, 12], [-18, 20]]) { d = await data(); await drag(kept(of(d, 'spline')[0])[1], to); }
  d = await data(); [e, l] = [of(d, 'spline')[0], of(d, 'line')[0]]; now = kept(e);
  check('dragged about for long, the others haven’t crept', D(now[1], [-18, 20]) < 0.05 && D(now[1], l.start) < 1e-9 && others(now, long, [1]), say([now, long]));
  for (let i = 0; i < 5; i++) await undo();
  e = of(await data(), 'spline')[0];
  check('undo brings it back to the last digit', kept(e).every((p, i) => D(p, long[i]) < 1e-9), say([kept(e), long]));
});

await section('variable', async () => {
  await start(); await spline(P); await line(P[4], [32, -30]); await line([32, -30], [-34, -30]); await line([-34, -30], P[0]);
  await set(21);
  d = await data(); e = of(d, 'spline')[0];
  await page.evaluate(async (id) => { const s = window.schmishape.session(); await s.change((d) => { d.constraints.push({ id: 900, type: 'vertical_distance', a: 'origin', b: `${id}.t1`, value: 'reach' }); }); }, e.id);
  d = await data(); e = of(d, 'spline')[0]; was = kept(e);
  check('a point goes by a variable', Math.abs(was[1][1] - 21) < 1e-9, say([was, d.constraints, await said()]));
  const id = await finish();
  await page.evaluate((sketch) => window.schmishape.mutate('feature_add', { feature: { type: 'extrude', sketch, length: 1, mode: 'new_body' }, name: 'Block' }).catch((e) => { window.__why = e.message; }), id); await settle(600);
  const area = (e, corners) => { let a = 0; const n = 20000, [u, v] = [e.knots[0], e.knots.at(-1)], pts = Array.from({ length: n + 1 }, (_, i) => S(e, u + ((v - u) * i) / n)).concat(corners); pts.forEach((p, i) => { const q = pts[(i + 1) % pts.length]; a += (p[0] * q[1] - p[1] * q[0]) / 2; }); return Math.abs(a); };
  const volume = () => page.evaluate(() => window.schmishape.doc.solid?.volume ?? 0);
  for (const value of [27, 12, 21]) {
    await set(value); await settle(500);
    const v = await volume();
    await t.edit(id);
    d = await data(); e = of(d, 'spline')[0]; now = kept(e);
    const corners = [...new Map(of(d, 'line').flatMap((x) => [x.start, x.end]).filter((p) => p[1] < -20).map((p) => [p[0].toFixed(4), p])).values()].sort((a, b) => b[0] - a[0]);
    check(`from outside the sketch it follows to ${value}, and the others stay`, Math.abs(now[1][1] - value) < 1e-9 && others(now, was, [1], 1e-6), say(now));
    check('and so does the part', t.near(v, area(e, corners), 1e-5), `${v} ${area(e, corners)} ${await page.evaluate(() => window.__why ?? '')}`);
    await page.evaluate(() => window.schmishape.finishSketch()); await settle(400);
  }
});

await section('from before', async () => {
  await start(); await spline(P);
  // As an earlier version left it: control points and knots, where it was drawn through beside the sketch, and a point held on it.
  const before = await page.evaluate(async () => {
    const s = window.schmishape.session(); await s.settled();
    await s.change((d) => {
      const e = d.entities.find((x) => x.type === 'spline'), u = e.through_at, p = s.pointAt(`${e.id}.t2`);
      delete e.through_at;
      d.entities.push({ id: 70, type: 'point', at: p }); d.constraints.push({ id: 800, type: 'coincident', a: '70', b: `${e.id}` });
      s.links.splines[e.id] = { u, pins: { 2: '70' } };
    });
    const e = s.data.entities.find((x) => x.type === 'spline');
    return { e: JSON.parse(JSON.stringify(e)), u: s.links.splines[e.id].u };
  });
  check('it’s put in the document as one had it', !before.e.through_at && before.e.points.length === 5);
  const id = await finish(), text = () => page.evaluate(() => window.schmishape.documentText());
  const wrote = await text();
  await t.edit(id);
  d = await data(); e = of(d, 'spline')[0];
  check('opened, the solver keeps it there from now on', say(e.through_at) === say(before.u) && d.constraints.some((c) => [c.a, c.b].includes(`${e.id}.t2`)), say([e, d.constraints]));
  check('and the curve hasn’t moved', e.points.every((p, i) => D(p, before.e.points[i]) < 1e-9) && say(e.knots) === say(before.e.knots), say([e.points, before.e.points]));
  await page.evaluate(() => window.schmishape.finishSketch()); await settle(400);
  check('only looking at it changes nothing in the document', (await text()) === wrote);
  await t.edit(id);
  d = await data(); was = kept(of(d, 'spline')[0]);
  await drag(was[2], [4, -16]);
  d = await data(); e = of(d, 'spline')[0]; now = kept(e);
  check('its point goes along when dragged, and the rest stay', D(now[2], [4, -16]) < 0.05 && D(d.entities.find((x) => x.id === 70).at, now[2]) < 1e-9 && others(now, was, [2]), say([now, d.entities]));
  await undo();
  check('undo', kept(of(await data(), 'spline')[0]).every((p, i) => D(p, was[i]) < 1e-9));
});

await section('cut', async () => {
  await start(); await spline(P); await line([8, -24], [9, 26]); await line([-50, 30], [-60, 30]);
  d = await data(); e = of(d, 'spline')[0]; was = kept(e);
  await tie('horizontal', was[1], [0, 0]);
  const whole = of(await data(), 'spline')[0];
  await tool('trim'); await click(25, 9.5); await settle(300); await tool('select');
  d = await data(); e = of(d, 'spline')[0]; now = kept(e);
  check('trimmed, what’s left is the curve it was', strays(e, whole) < 1e-7, say(strays(e, whole)));
  check('with the points that are left', kept(whole).slice(0, 3).every((p) => now.some((q) => D(p, q) < 1e-6)) && now.length === e.points.length, say(now));
  check('and what held one of them', d.constraints.some((c) => c.type === 'horizontal') && Math.abs(kept(whole)[1][1]) < 1e-9 && (await twice()) === 0, say(d.constraints));
  await t.shot('02-trimmed');
  was = now; const k = now.findIndex((p) => D(p, kept(whole)[2]) < 1e-6);
  await drag(now[k], [now[k][0] - 3, now[k][1] - 7]);
  e = of(await data(), 'spline')[0]; now = kept(e);
  check('its points still drag by themselves', D(now[k], [was[k][0] - 3, was[k][1] - 7]) < 0.05 && others(now, was, [k], 1e-6), say([now, was]));

  await start(); await spline([[-30, 0], [-15, 10], [0, 4], [12, 6]]); await line([22, -20], [23, 30]);
  d = await data(); e = of(d, 'spline')[0]; was = kept(e);
  await tie('horizontal', was[1], [0, 0]);
  const short = of(await data(), 'spline')[0];
  await tool('extend'); await click(11, 6.2); await settle(300); await tool('select');
  d = await data(); e = of(d, 'spline')[0]; now = kept(e); l = of(d, 'line')[0];
  check('extended, it’s the same curve and goes on to the line', strays(short, e) < 1e-7 && Math.abs((now.at(-1)[0] - l.start[0]) * (l.end[1] - l.start[1]) - (now.at(-1)[1] - l.start[1]) * (l.end[0] - l.start[0])) < 1e-6, say([strays(short, e), now]));
  check('and its points are where they were', kept(short).slice(0, 3).every((p, i) => D(p, now[i]) < 1e-6) && Math.abs(now[1][1]) < 1e-9, say(now));
});

await section('copies', async () => {
  const flip = (p, a, b) => { const n = D(a, b), u = [(b[0] - a[0]) / n, (b[1] - a[1]) / n], k = (p[0] - a[0]) * u[0] + (p[1] - a[1]) * u[1]; return [2 * (a[0] + u[0] * k) - p[0], 2 * (a[1] + u[1] * k) - p[1]]; };
  await start();
  const Q = [[-34, 4], [-26, 14], [-14, 2], [-5, 12]];
  await spline(Q); await line([4, -20], [4, 24]);
  await page.evaluate(async () => { const s = window.schmishape.session(), l = s.data.entities.find((e) => e.type === 'line'); await s.change((d) => d.constraints.push({ id: 700, type: 'fix', what: `${l.id}`, at: [...l.start, ...l.end] })); });
  await tool('mirror'); await click(4, 0.5, [2, 1]); await click(-26, 14, [1, 2]); await settle(300); await tool('select');
  d = await data(); l = of(d, 'line')[0]; [e, f] = of(d, 'spline');
  const same = () => Math.max(...kept(e).map((p, i) => D(flip(p, l.start, l.end), kept(f)[i])), ...e.points.map((p, i) => D(flip(p, l.start, l.end), f.points[i])));
  check('a mirror image is kept through its points too', f?.through_at?.length === 4 && same() < 1e-9, f && say(same()));
  was = kept(e);
  await line([30, 28], [50, 28]); const said2 = await twice();
  const m = kept(f)[1];
  await tie('coincident', [30, 28], m);
  d = await data(); [e, f] = of(d, 'spline'); const l2 = of(d, 'line')[1];
  check('a point of the copy can be held, and the original goes with it', D(kept(f)[1], l2.start) < 1e-9 && same() < 1e-9 && others(kept(e), was, [1]), say([kept(e), kept(f), l2.start]));
  await drag(kept(f)[2], [kept(f)[2][0] + 2, -10]);
  d = await data(); [e, f] = of(d, 'spline');
  check('dragged by the copy, both move alike', same() < 1e-9 && Math.abs(kept(f)[2][1] + 10) < 0.05 && (await twice()) === said2, say([same(), kept(f), await twice()]));
  await t.shot('03-mirrored');

  await start(); await spline([[-34, 4], [-28, 12], [-20, 2], [-14, 9]]);
  d = await data(); e = of(d, 'spline')[0];
  // On the curve itself, as how far a click may be off depends on the zoom the sketches before have left.
  await click(...S(e, e.knots[0] + (e.knots.at(-1) - e.knots[0]) * 0.2)); await tool('sketch-linear'); await settle(200);
  for (const [name, v] of [['count', '3'], ['dx', '24'], ['dy', '0']]) await page.$eval(`[data-testid=pattern-${name}]`, (el, v) => { el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); }, v);
  await page.$eval('[data-testid=pattern-ok]', (el) => el.click()); await settle(400); await tool('select');
  d = await data(); const row = of(d, 'spline');
  const alike = (row) => Math.max(...row.flatMap((x, k) => kept(x).map((p, i) => D(p, [kept(row[0])[i][0] + 24 * k, kept(row[0])[i][1]]))), ...row.flatMap((x, k) => x.points.map((p, i) => D(p, [row[0].points[i][0] + 24 * k, row[0].points[i][1]]))));
  check('patterned, each copy is kept through its points', row.length === 3 && row.every((x) => x.through_at?.length === 4) && alike(row) < 1e-9, `${row.length} ${row.length > 1 && alike(row)}`);
  if (row.length === 3) {
    was = kept(row[0]);
    await drag(was[1], [-30, 20]);
    const r = of(await data(), 'spline');
    check('a point dragged moves in all of them, and nothing else does', D(kept(r[0])[1], [-30, 20]) < 0.05 && alike(r) < 1e-7 && others(kept(r[0]), was, [1], 1e-5), say([alike(r), kept(r[0]), was]));
  }
});

await section('text', async () => {
  await start(); await spline(P); await line([-20, 30], [-40, 33]);
  d = await data(); e = of(d, 'spline')[0];
  await tie('coincident', of(d, 'line')[0].start, kept(e)[1]);
  e = of(await data(), 'spline')[0];
  await finish();
  const run = async (name, args = {}) => { const r = await page.evaluate((n, a) => window.schmishape.runTool(n, a), name, args); await settle(200); return r.content.map((c) => c.text ?? '').join('\n'); };
  const doc = () => page.evaluate(() => JSON.parse(window.schmishape.documentText()).features.at(-1).sketch);
  const read = await run('text_read'), stamp = /stamp (?:is now |is )?(\S+?)\.?(?:\n|$|\. )/.exec(read)?.[1];
  const row = read.split('\n').find((x) => x.includes('through_at')) ?? '', held = read.split('\n').find((x) => x.includes(`${e.id}.t1`)) ?? '';
  check('text says what it’s kept through, and names its points', !!row && !!held, read.slice(0, 1500));
  const wrote = await run('text_write', { stamp, edits: [{ old: held, new: `${held}\n  dy(origin, ${e.id}.t3) = 15` }] });
  const now = (await doc()), g = now.entities.find((x) => x.type === 'spline');
  check('a dimension on one written there goes in', now.constraints.some((c) => c.b === `${e.id}.t3` && Number(c.value) === 15), wrote.slice(0, 600));
  check('and the list is as it was, to the last digit', JSON.stringify(g.through_at) === JSON.stringify(e.through_at), say([g.through_at, e.through_at]));
  const again = await run('text_read'), next = /stamp (?:is now |is )?(\S+?)\.?(?:\n|$|\. )/.exec(again)?.[1], list = /through_at: \[[^\]]*\]/.exec(again)?.[0];
  const no = await run('text_write', { stamp: next, edits: [{ old: list, new: 'through_at: [0, 1, 2]' }] });
  check('a list that doesn’t fit is refused in plain words', !/bad_spline|through-point/.test(no) && JSON.stringify((await doc()).entities.find((x) => x.type === 'spline').through_at) === JSON.stringify(e.through_at), no.slice(0, 500));
  const more = await run('text_write', { stamp: /stamp (?:is now |is )?(\S+?)\.?(?:\n|$|\. )/.exec(await run('text_read'))?.[1], edits: [{ old: held, new: `${held}\n  spline 40: {through: [[50, 0], [60, 9], [70, 1], [80, 6]]}` }] });
  const fresh = (await doc()).entities.find((x) => x.id === 40);
  check('one written by its points stays on them', !!fresh && kept(fresh).length === 4 && kept(fresh).every((p, i) => D(p, [[50, 0], [60, 9], [70, 1], [80, 6]][i]) < 1e-9), more.slice(0, 400));
  console.log(`       ${no.slice(0, 240).replace(/\n/g, ' ')}`);
});

await section('closed', async () => {
  await start(); await tool('spline');
  const R = [[-20, 0], [0, 14], [22, 2], [2, -15]];
  for (const p of R) await click(...p);
  await click(...R[0], [3, -2]); await settle(300); await tool('select');
  await line([30, 26], [45, 26]);
  await tie('coincident', [30, 26], R[1]);
  d = await data(); e = of(d, 'spline')[0]; l = of(d, 'line')[0];
  check('a closed one can be held by a point as before, and goes through the others', off(e, l.start) < 1e-9 && [R[0], R[2], R[3]].every((p) => off(e, p) < 0.2) && D(e.points[0], e.points.at(-1)) < 1e-9, say([l.start, off(e, l.start)]));
});
if (await said()) console.log(`  said: ${await said()}`);
await t.done();
