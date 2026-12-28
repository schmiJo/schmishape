// What's done to splines and ellipses once they're drawn: closing one smoothly, mirroring, trimming, extending and
// offsetting, by hand. A curve cut, mirrored or carried on has to be exactly the curve it was, and an offset as close to a
// true one as it says. Where curves are is worked out here from their control points alone, not by the app.
// Usage: node scripts/smoke-curve-edits.mjs <url> <screenshot folder>
import { open } from './harness.mjs';
const t = await open('curve-edits');
const { page, check, settle, wait } = t;
const at = (x, y) => page.evaluate((x, y) => { const s = window.schmishape.session(), b = document.querySelector('[data-testid=viewport]').getBoundingClientRect(), p = s.screen([x, y]); return [p[0] + b.left, p[1] + b.top]; }, x, y);
const data = () => page.evaluate(async () => { const s = window.schmishape.session(); return JSON.parse(JSON.stringify(await s.settled())); });
const links = () => page.evaluate(() => JSON.parse(JSON.stringify(window.schmishape.session().links)));
const tool = (n) => page.evaluate((n) => window.schmishape.session().setTool(n), n);
/** A click a few pixels off, as a hand makes it. */
const click = async (x, y, off = [0, 0]) => { const p = await at(x, y); await t.clickAt(p[0] + off[0], p[1] + off[1]); };
const key = async (k) => { await page.keyboard.press(k); await settle(250); };
const drag = async (from, to) => {
  const a = await at(...from), b = await at(...to);
  await page.mouse.move(a[0] + 1, a[1] - 1); await wait(40); await page.mouse.down();
  for (let i = 1; i <= 12; i++) { const k = i / 12; await page.mouse.move(a[0] + (b[0] - a[0]) * k + Math.sin(i * 2) * 3 * (1 - k), a[1] + (b[1] - a[1]) * k + Math.cos(i) * 3 * (1 - k)); await wait(16); }
  await page.mouse.up(); await settle(300);
};
const start = async () => {
  await t.fresh();
  await page.$eval('[data-command="sketch"]', (e) => e.click()); await wait(100);
  await page.$eval('[data-plane="1"]', (e) => e.click()); await settle(500);
};
const line = async (a, b) => { await tool('line'); await click(...a); await click(...b); await key('Escape'); await tool('select'); };
const spline = async (pts) => { await tool('spline'); for (const p of pts) await click(...p); await key('Enter'); await tool('select'); await settle(150); };
const loop = async (pts) => { await tool('spline'); for (const p of pts) await click(...p); await click(...pts[0], [4, -3]); await settle(300); await tool('select'); };
const of = (d, type) => d.entities.filter((e) => e.type === type && !e.construction);
const said = () => page.evaluate(() => [...document.querySelectorAll('[data-testid=toast], .toast')].map((e) => e.textContent).join(' | '));
const twice = () => page.evaluate(() => window.schmishape.session().analysis[0]().redundant.length);
const regions = () => page.evaluate(async () => { const s = window.schmishape.session(); await s.settled(); return s.regions.length; });

/** Where a spline is at a parameter, and how it goes there. */
const S = (e, u) => {
  const p = e.degree, k = e.knots, n = e.points.length; let s = p;
  while (s < n - 1 && u >= k[s + 1]) s++;
  const d = Array.from({ length: p + 1 }, (_, j) => [...e.points[s - p + j]]);
  let v = [0, 0];
  for (let r = 1; r <= p; r++) {
    if (r === p) v = [0, 1].map((c) => ((d[p][c] - d[p - 1][c]) * p) / (k[s + 1] - k[s]));
    for (let j = p; j >= r; j--) { const i = s - p + j, a = (u - k[i]) / (k[i + p - r + 1] - k[i]); d[j] = [0, 1].map((c) => d[j - 1][c] * (1 - a) + d[j][c] * a); }
  }
  return { p: d[p], v };
};
const span = (e) => [e.knots[0], e.knots.at(-1)];
const D = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const near = (f, a, b, q) => {
  // The best few places are each looked at closely, as a closed one's ends are in one place.
  const w = (b - a) / 80, all = Array.from({ length: 81 }, (_, i) => ({ u: a + w * i, d: D(f(a + w * i), q) }));
  const lows = all.filter((x, i) => x.d <= (all[i - 1]?.d ?? Infinity) && x.d <= (all[i + 1]?.d ?? Infinity)).sort((x, y) => x.d - y.d).slice(0, 3);
  return lows.map((best) => {
    for (let v = w; v > 1e-12 * (b - a); v /= 8) for (let i = -10, m = best.u; i <= 10; i++) { const u = Math.min(b, Math.max(a, m + (v * i) / 10)), d = D(f(u), q); if (d < best.d) best = { u, d }; }
    return best;
  }).sort((x, y) => x.d - y.d)[0];
};
const off = (e, q) => near((u) => S(e, u).p, ...span(e), q);
/** The most a curve is off another anywhere along it. */
const strays = (e, from, n = 60) => { const [a, b] = span(e); let m = 0; for (let i = 0; i <= n; i++) m = Math.max(m, off(from, S(e, a + ((b - a) * i) / n).p).d); return m; };
const ends = (e) => (e.type === 'spline' ? [e.points[0], e.points.at(-1)] : [e.start, e.end]);
/** How sharply it turns where it closes, in degrees, and how much its bend jumps there. */
const seam = (e) => {
  const [a, b] = span(e), bend = (u, w) => { const h = w * (b - a) * 1e-4, p = S(e, u).v, q = S(e, u + h).v; return (p[0] * q[1] - p[1] * q[0]) / h / Math.hypot(...p) ** 3; };
  const p = S(e, a).v, q = S(e, b).v;
  return { gap: D(e.points[0], e.points.at(-1)), turn: Math.abs(Math.atan2(p[0] * q[1] - p[1] * q[0], p[0] * q[0] + p[1] * q[1])) * 57.3, jump: Math.abs(bend(a, 1) - bend(b, -1)) };
};
const smooth = (e) => { const s = seam(e); return s.gap < 1e-9 && s.turn < 1e-5 && s.jump < 1e-3; };
const through = (e, pts, tol = 1e-3) => pts.every((p) => off(e, p).d < tol);
const E = (e, a) => { const c = e.center, m = [e.major[0] - c[0], e.major[1] - c[1]], l = Math.hypot(...m), u = [m[0] / l, m[1] / l], x = l * Math.cos(a), y = e.minor * Math.sin(a); return [c[0] + u[0] * x - u[1] * y, c[1] + u[1] * x + u[0] * y]; };
const say = (x) => JSON.stringify(x, (_, v) => (typeof v === 'number' ? +v.toPrecision(4) : v));

const only = process.env.ONLY && process.env.ONLY.split(',');
const section = async (name, run) => { if (only && !only.includes(name)) return; console.log(name); await run(); };
const RING = [[-25, -8], [2, -15], [26, -4], [18, 14], [-14, 12]];
const WAVE = [[-30, 5], [-10, 14], [12, -10], [31, 6]];
let d, e, f, l;

await section('closed', async () => {
  await start();
  await tool('spline'); for (const p of RING) await click(...p);
  const first = await at(...RING[0]); await page.mouse.move(first[0] + 5, first[1] + 3); await wait(80); await t.shot('01-closing');
  await click(...RING[0], [5, 3]); await settle(300); await tool('select');
  d = await data(); e = of(d, 'spline')[0];
  check('clicking near the first point again closes it', of(d, 'spline').length === 1 && smooth(e), say(seam(e)));
  check('it goes through every point clicked', through(e, RING), say(RING.map((p) => off(e, p).d)));
  check('it makes a region, and nothing is held twice', (await regions()) === 1 && (await twice()) === 0);
  check('its points show once each', (await page.evaluate(() => { const s = window.schmishape.session(); return s.handles(s.data.entities.find((x) => x.type === 'spline')).length; })) === 5);
  await drag(RING[2], [33, -9]);
  e = of(await data(), 'spline')[0];
  check('a point dragged takes it along, still smooth and through the others', smooth(e) && through(e, [RING[0], RING[1], RING[3], RING[4]]) && off(e, [33, -9]).d < 0.05, say(seam(e)));
  await drag(RING[0], [-32, -2]);
  e = of(await data(), 'spline')[0];
  check('and so does the one it closes at', smooth(e) && through(e, [RING[1], RING[3], RING[4]]) && D(e.points[0], [-32, -2]) < 0.1, `${say(seam(e))} ${say(e.points[0])}`);
  await key('Control+z').catch(() => {}); 
  await page.evaluate(() => window.schmishape.session().undo()); await settle(200);
  e = of(await data(), 'spline')[0];
  check('undone, it’s as it was', smooth(e) && through(e, [RING[0], RING[1]]));
  await t.shot('02-closed');
  // Its control points moved by the solver alone, as when a variable changes with the sketch shut.
  const alone = await page.evaluate(async () => {
    const s = window.schmishape.session(), sketch = JSON.parse(JSON.stringify(s.data)), x = sketch.entities.find((q) => q.type === 'spline');
    sketch.constraints.push({ id: 90001, type: 'fix', what: `${x.id}.p2`, at: [x.points[2][0] + 3, x.points[2][1] - 2] }, { id: 90002, type: 'fix', what: `${x.id}.start`, at: [x.points[0][0] - 4, x.points[0][1] + 5] });
    const r = await window.schmishape.engine.call('sketch_solve', { sketch });
    return r.ok ? JSON.parse(r.text).sketch.entities.find((q) => q.id === x.id) : r.text;
  });
  check('moved by the solver alone, it still has no corner', alone.points && seam(alone).gap < 1e-6 && seam(alone).turn < 1e-3, say(alone.points ? seam(alone) : alone));
  await page.evaluate(() => window.schmishape.finishSketch()); await settle(400);
  const id = (await t.state()).features.at(-1).id;
  await t.mutate('feature_add', { feature: { type: 'extrude', sketch: id, length: 10 } }); await settle(400);
  const s = await t.state();
  let area = 0; { const [a, b] = span(e), n = 20000; let p = S(e, a).p; for (let i = 1; i <= n; i++) { const q = S(e, a + ((b - a) * i) / n).p; area += (p[0] * q[1] - p[1] * q[0]) / 2; p = q; } }
  check('extruded, it has the volume of what it goes round', t.near(s.volume, Math.abs(area) * 10, 1e-5), `${s.volume} ${Math.abs(area) * 10} ${s.steps.at(-1)?.error ?? ''}`);
});

const flip = (p, a, b) => { const l2 = D(a, b), u = [(b[0] - a[0]) / l2, (b[1] - a[1]) / l2], k = (p[0] - a[0]) * u[0] + (p[1] - a[1]) * u[1]; return [2 * (a[0] + u[0] * k) - p[0], 2 * (a[1] + u[1] * k) - p[1]]; };
const mirrored = (x, y, m) => { const [a, b] = span(x); let w = 0; for (let i = 0; i <= 80; i++) { const u = a + ((b - a) * i) / 80; w = Math.max(w, D(flip(S(x, u).p, m.start, m.end), S(y, u).p)); } return w; };
await section('mirror', async () => {
  await start();
  const Q = [[-34, 4], [-26, 14], [-14, 2], [-5, 12]];
  await spline(Q); await line([2, -16], [6, 17]);
  await tool('mirror'); await click(4, 0.5, [3, 1]); await click(-26, 14, [1, 2]); await settle(300); await tool('select');
  d = await data(); l = of(d, 'line')[0]; [e, f] = of(d, 'spline');
  check('its mirror image is exactly the same curve', !!f && mirrored(e, f, l) < 1e-9, f && say(mirrored(e, f, l)));
  check('nothing is held twice, and one mark says it’s mirrored', (await twice()) === 0 && d.constraints.filter((c) => c.type === 'symmetric').length - (await links()).hiddenCons.length === 1);
  await drag(Q[1], [-24, 8]);
  d = await data(); l = of(d, 'line')[0]; [e, f] = of(d, 'spline');
  check('a point dragged on one moves the other, exactly', mirrored(e, f, l) < 1e-9 && off(e, [-24, 8]).d < 0.05 && through(e, [Q[0], Q[2], Q[3]]), say(mirrored(e, f, l)));
  const m = flip([-14, 2], l.start, l.end), to = [m[0] + 3, m[1] - 5];
  await drag(m, to);
  d = await data(); l = of(d, 'line')[0]; [e, f] = of(d, 'spline');
  check('and the other way round', mirrored(e, f, l) < 1e-9 && off(f, to).d < 0.05 && through(e, [Q[0], [-24, 8], Q[3]], 0.05), `${say(mirrored(e, f, l))} ${say(off(f, to).d)}`);
  await drag(Q[3], [-8, 15]);
  d = await data(); l = of(d, 'line')[0]; [e, f] = of(d, 'spline');
  // The line may give way a little here, as with anything mirrored, and the far ends with it.
  check('by its end too, and it still goes through the point between', mirrored(e, f, l) < 1e-9 && D(e.points.at(-1), [-8, 15]) < 0.1 && off(e, [-24, 8]).d < 0.05, say(mirrored(e, f, l)));
  await t.shot('03-mirrored');
  await start(); await loop(RING.map(([x, y]) => [x * 0.5 - 18, y * 0.8])); await line([0, -16], [0, 16]);
  await tool('mirror'); await click(0, 5, [2, 0]); d = await data(); e = of(d, 'spline')[0]; await click(...S(e, span(e)[1] * 0.3).p); await settle(300); await tool('select');
  d = await data(); l = of(d, 'line')[0]; [e, f] = of(d, 'spline');
  check('a closed one mirrors as well, and stays smooth', !!f && mirrored(e, f, l) < 1e-9 && smooth(f) && (await twice()) === 0 && (await regions()) === 2, `${await twice()} ${await regions()}`);
});

await section('trim', async () => {
  await start(); await spline(WAVE); await line([-15, -16], [-13, 18]); await line([16, -16], [14, 18]);
  const whole = of(await data(), 'spline')[0];
  await tool('trim');
  const mid = S(whole, span(whole)[1] * 0.5).p, p = await at(...mid); await page.mouse.move(p[0] + 3, p[1] - 3); await wait(80); await t.shot('04-trimming');
  await click(...mid, [3, -3]); await settle(300);
  d = await data(); let [a, b] = of(d, 'spline'); const [x, y] = of(d, 'line');
  const onLine = (q, n) => Math.abs((n.end[0] - n.start[0]) * (q[1] - n.start[1]) - (n.end[1] - n.start[1]) * (q[0] - n.start[0])) / D(n.start, n.end);
  check('a piece out of the middle leaves two', of(d, 'spline').length === 2);
  check('each exactly the curve it was', strays(a, whole) < 1e-9 && strays(b, whole) < 1e-9, `${say(strays(a, whole))} ${say(strays(b, whole))}`);
  check('from their own ends to where the lines cross', D(a.points[0], whole.points[0]) < 1e-9 && onLine(a.points.at(-1), x) < 1e-9 && onLine(b.points[0], y) < 1e-9 && D(b.points.at(-1), whole.points.at(-1)) < 1e-9);
  check('and held there', d.constraints.filter((c) => c.type === 'coincident').length === 2 && (await twice()) === 0);
  check('nothing is outlined any more', await page.evaluate(() => !window.schmishape.session().trimming));
  await click(-24, S(a, off(a, [-24, 9]).u).p[1], [0, 2]); await settle(300);
  check('a piece that nothing crosses goes whole', of(await data(), 'spline').length === 1);
  await start(); await spline(WAVE); await line([-15, -16], [-13, 18]);
  const long = of(await data(), 'spline')[0]; await tool('trim'); await click(-28, S(long, off(long, [-28, 7]).u).p[1], [1, 2]); await settle(300);
  d = await data(); a = of(d, 'spline')[0];
  check('an end trimmed off leaves the rest exactly', of(d, 'spline').length === 1 && strays(a, long) < 1e-9 && a.points[0][0] > -16 && D(a.points.at(-1), long.points.at(-1)) < 1e-9, say(strays(a, long)));
  await tool('select'); const h = S(a, (span(a)[0] + span(a)[1]) / 2).p; await drag(h, [h[0] + 1, h[1] + 4]);
  check('and what’s left can be dragged', strays(of(await data(), 'spline')[0], a) > 0.5);
});

await section('trim closed', async () => {
  for (const [name, spot] of [['away from where it closes', [18, 14]], ['round where it closes', RING[0]]]) {
    await start(); await loop(RING); await line([-4, -18], [6.1, 18.75]);
    const whole = of(await data(), 'spline')[0]; await tool('trim'); await click(...spot, [1, 1]); await settle(300);
    d = await data(); e = of(d, 'spline')[0];
    check(`a closed one trimmed ${name} is one piece of the same curve`, of(d, 'spline').length === 1 && strays(e, whole) < 1e-9 && D(...ends(e)) > 10 && off(e, spot).d > 1, `${say(strays(e, whole))} ${say(ends(e))}`);
    if (name[0] === 'a') check('the line that ended on it still does', e.points.some((q) => D(q, of(d, 'line')[0].end) < 1e-9), say(of(d, 'line')[0]));
    check('with no knot left where it was closed, and nothing hidden left', new Set(e.knots).size === e.knots.length - 6 && (await twice()) === 0 && Object.keys((await links()).helpers).length === 0, say(e.knots));
  }
  await start(); await loop(RING); await tool('trim'); await click(...RING[1]); await settle(200);
  check('one that nothing crosses goes whole', of(await data(), 'spline').length === 0);
});

await section('extend', async () => {
  await start(); await spline([[-30, 0], [-18, 8], [-4, 6], [8, 9]]); await line([2, 17], [26, 15]);
  const was = of(await data(), 'spline')[0];
  await tool('extend'); const q = S(was, span(was)[1] * 0.93).p, p = await at(...q); await page.mouse.move(p[0] + 2, p[1] + 2); await wait(80); await t.shot('05-extending');
  check('where it would go shows', await page.evaluate(() => window.schmishape.session().extending?.length > 5));
  await click(...q, [2, 2]); await settle(300);
  d = await data(); e = of(d, 'spline')[0]; l = of(d, 'line')[0];
  const [a, b] = span(was); let kept = 0, on = 0; for (let i = 0; i <= 100; i++) kept = Math.max(kept, D(S(e, a + ((b - a) * i) / 100).p, S(was, a + ((b - a) * i) / 100).p));
  for (let i = 0; i <= 20; i++) { const u = b + ((span(e)[1] - b) * i) / 20; on = Math.max(on, D(S(e, u).p, S(was, u).p)); }
  check('a spline is carried on to the line, and is exactly as it was up to there', kept < 1e-9 && on < 1e-8 && e.points.at(-1)[1] > 15 && d.constraints.some((c) => c.type === 'coincident'), `${say(kept)} ${say(on)} ${say(e.points.at(-1))}`);
  check('nothing is outlined any more', await page.evaluate(() => !window.schmishape.session().extending));
  await tool('select'); await drag([-18, 8], [-18, 3]); e = of(await data(), 'spline')[0];
  check('its points can still be dragged', off(e, [-18, 3]).d < 0.05 && off(e, [-4, 6]).d < 0.01, say(off(e, [-4, 6]).d));
  await start(); await tool('line'); await click(-20, 0); await click(-6, 2); await key('Escape'); await line([12, -10], [12, 14]); await tool('extend'); await click(-8, 1.7); await wait(400);
  check('a line’s extension isn’t left outlined either', await page.evaluate(() => !window.schmishape.session().extending));
  await start(); await tool('ellipse'); await click(0, 0); await click(26, 0); await click(0, 13); await key('Escape'); await line([-30, 4], [30, 4]);
  await tool('trim'); await click(0, 13, [2, 1]); await settle(300); await tool('select');
  d = await data(); e = of(d, 'elliptical_arc')[0]; await page.evaluate((id) => { const s = window.schmishape.session(); s.selection[1]([id]); }, String(of(d, 'line')[0].id)); await key('Delete'); await line([-30, 9], [30, 9]);
  await tool('extend'); await click(...E(e, Math.atan2(e.end[1] / 13, e.end[0] / 26) - 0.1)); await settle(300);
  d = await data(); f = of(d, 'elliptical_arc')[0];
  const angle = (p) => Math.atan2(p[1] / f.minor, p[0] / D(f.major, f.center));
  check('an elliptical arc is carried on round its ellipse', D(f.major, e.major) < 1e-9 && Math.abs(f.minor - e.minor) < 1e-9 && Math.abs(Math.max(f.end[1], f.start[1]) - of(d, 'line')[0].start[1]) < 1e-9 && D(E(f, angle(f.end)), f.end) < 1e-9, JSON.stringify([e, f]));
});

/** How far a copy is from a true offset, at its worst. */
const wrong = (copy, orig, by, inner = [0, 1]) => { const [a, b] = span(copy); let w = 0; for (let i = 0; i <= 150; i++) { const q = S(copy, a + (b - a) * (inner[0] + ((inner[1] - inner[0]) * i) / 150)).p, g = orig.type === 'spline' ? off(orig, q).d : near((u) => E(orig, u), 0, 7, q).d; w = Math.max(w, Math.abs(g - by)); } return w; };
const type = async (text) => { await page.waitForSelector('[data-testid=dim-input]'); await page.$eval('[data-testid=dim-input]', (x) => { x.focus(); x.select(); }); await page.keyboard.type(text); await key('Enter'); await settle(300); };
await section('offset', async () => {
  await start(); await spline(WAVE); await tool('offset');
  await click(-10, 14, [2, 2]); await click(-12, 19, [3, 1]); await settle(300);
  check('it says how close the copy is', /0\.001 mm/.test(await said()), await said());
  await type('4'); await tool('select');
  d = await data(); [e, f] = of(d, 'spline');
  check('a spline’s copy is within 0.001 of a true offset', wrong(f, e, 4) < 1e-3, say(wrong(f, e, 4)));
  check('its ends are straight across from the original’s', Math.abs(D(f.points[0], e.points[0]) - 4) < 1e-6 && Math.abs(D(f.points.at(-1), e.points.at(-1)) - 4) < 1e-6);
  check('nothing is held twice, and one distance shows', (await twice()) === 0 && d.constraints.filter((c) => c.value !== undefined).length - (await links()).hiddenCons.filter((id) => d.constraints.find((c) => c.id === id)?.value !== undefined).length === 1);
  await t.shot('06-offset');
  await drag([12, -10], [10, -6]); d = await data(); [e, f] = of(d, 'spline');
  check('it follows when the original is dragged', off(e, [10, -6]).d < 0.05 && wrong(f, e, 4) < 1e-3, say(wrong(f, e, 4)));
  const lead = Object.keys((await links()).offsets)[0];
  await page.evaluate((id) => window.schmishape.session().openEditor(Number(id), false), lead); await type('2.5'); d = await data(); [e, f] = of(d, 'spline');
  check('and when another distance is typed', wrong(f, e, 2.5) < 1e-3, say(wrong(f, e, 2.5)));
  const keep = JSON.stringify(f.points);
  await page.evaluate((id) => window.schmishape.session().openEditor(Number(id), false), lead); await type('40'); d = await data();
  check('one that would fold over is refused, plainly, and nothing changes', /too big for this shape/.test(await said()) && JSON.stringify(of(d, 'spline')[1].points) === keep, await said());
  await key('Escape');
  await page.evaluate((id) => { const s = window.schmishape.session(); s.selection[1]([`c${id}`]); }, lead); await tool('select'); await page.evaluate((id) => window.schmishape.session().selection[1]([`c${id}`]), lead); await key('Delete'); d = await data();
  check('without its distance the copy is a curve of its own', of(d, 'spline').length === 2 && !d.constraints.some((c) => c.type === 'fix') && !Object.keys((await links()).offsets).length, say(d.constraints));
});

await section('offset round', async () => {
  await start(); await tool('ellipse'); await click(0, 0); await click(26, 3); await click(0, 13); await key('Escape');
  for (const [out, to] of [[true, [0, 17]], [false, [0, 9]]]) {
    await tool('offset'); await click(0, 13, [1, 1]); await click(...to); await type('3'); await tool('select');
    d = await data(); e = of(d, 'ellipse')[0]; f = of(d, 'spline').at(-1);
    check(`an ellipse ${out ? 'outwards' : 'inwards'}: closed, smooth, and within 0.001`, smooth(f) && wrong(f, e, 3) < 1e-3, `${say(wrong(f, e, 3))} ${say(seam(f))}`);
  }
  check('all three make regions, and nothing is held twice', (await regions()) === 3 && (await twice()) === 0, `${await regions()} ${await twice()}`);
  await t.shot('07-offset-ellipse');
  await drag(e.major, [30, 0]); d = await data(); e = of(d, 'ellipse')[0];
  check('both follow the ellipse', of(d, 'spline').every((x) => wrong(x, e, 3) < 1e-3), say(of(d, 'spline').map((x) => wrong(x, e, 3))));
  await start(); await loop(RING); await tool('offset'); await click(...RING[1]); await click(2, -20); await type('2'); await tool('select');
  d = await data(); [e, f] = of(d, 'spline');
  check('a closed spline: closed, smooth, and within 0.001', smooth(f) && wrong(f, e, 2) < 1e-3, `${say(wrong(f, e, 2))} ${say(seam(f))}`);
});

await section('offset chain', async () => {
  await start(); await tool('line'); for (const p of [[-25, 6], [-25, -14], [24, -14], [24, 8]]) await click(...p); await key('Escape');
  await tool('spline'); for (const p of [[-25, 6], [-8, 14], [8, 5], [24, 8]]) await click(...p); await settle(300); await key('Escape');
  for (const [name, spot] of [['outside', [0, -17]], ['inside', [0, -11]]]) {
    await tool('offset'); await click(0, -14); await click(...spot); await type('2'); await tool('select');
    d = await data(); const s = of(d, 'spline'), n = of(d, 'line').slice(-3), low = n.map((x) => (Math.abs(x.start[1] - x.end[1]) < 1e-6 ? x.start[1] : 1e9)).filter((y) => Math.abs(Math.abs(y - of(d, 'line')[1].start[1]) - 2) < 1e-6); e = s[0]; f = s.at(-1);
    const all = [...n, f].flatMap(ends), met = all.every((p, i) => all.some((q, j) => i !== j && D(p, q) < 1e-9));
    check(`a shape with a spline for a side, ${name}: every corner meets`, s.length === (name === 'outside' ? 2 : 3) && met, say(all));
    check('its lines are the distance away, and its spline within 0.001', low.length === 1 && wrong(f, e, 2, [0.1, 0.9]) < 1e-3, say(wrong(f, e, 2, [0.1, 0.9])));
  }
  check('three regions, one in another', (await regions()) === 3, `${await regions()}`);
  await t.shot('08-offset-chain');
  await page.evaluate(() => window.schmishape.finishSketch()); await settle(400);
  await t.edit((await t.state()).features.at(-1).id);
  check('it’s all still there once the sketch is opened again', Object.keys((await links()).offsets).length === 2);
  await drag([-8, 14], [-8, 17]); d = await data(); const s = of(d, 'spline');
  check('and still follows', off(s[0], [-8, 17]).d < 0.05 && s.slice(1).every((x) => wrong(x, s[0], 2, [0.1, 0.9]) < 1e-3), say(s.slice(1).map((x) => wrong(x, s[0], 2, [0.1, 0.9]))));
});

await section('together', async () => {
  // A distance that goes by a variable, copies pasted, and a curve trimmed that others hang on.
  await start();
  await page.evaluate(() => window.schmishape.finishSketch()); await settle(300);
  await page.click('[aria-label="Add a variable"]');
  await page.waitForSelector('[aria-label="New variable name"]');
  for (const [box, text] of [['New variable name', 'gap'], ['New variable value', '3']]) { await page.$eval(`[aria-label="${box}"]`, (x) => { x.value = ''; x.focus(); }); await page.keyboard.type(text); await key('Enter'); }
  await settle(300);
  await page.$eval('[data-command="sketch"]', (x) => x.click()); await wait(100); await page.$eval('[data-plane="1"]', (x) => x.click()); await settle(500);
  await loop(RING.map(([x, y]) => [x * 0.5 - 16, y * 0.6])); await tool('offset'); await click(-15, -9); await click(-15, -11.5); await type('2'); await tool('select');
  const lead = Object.keys((await links()).offsets)[0], was = JSON.stringify(of(await data(), 'spline')[1].points);
  await page.evaluate((id) => window.schmishape.session().openEditor(Number(id), false), lead); await type('gap'); await wait(200);
  check('its distance can’t be a variable yet, and it says so', /has to be a number/.test(await said()) && JSON.stringify(of(await data(), 'spline')[1].points) === was, await said());
  await key('Escape');
  const all = (await data()).entities.filter((x) => !(x.construction)).map((x) => String(x.id));
  await page.evaluate((ids) => { const s = window.schmishape.session(); s.selection[1](ids); s.copySelection(); }, all);
  const p = await at(22, 2); await page.mouse.move(p[0], p[1]); await wait(100); await page.evaluate(() => window.schmishape.session().pasteClipboard()); await settle(400);
  d = await data(); const s4 = of(d, 'spline');
  check('pasted, both are the same curves, closed and smooth', s4.length === 4 && s4.every(smooth) && [2, 3].every((i) => s4[i].points.every((q, k) => D([q[0] - s4[i].points[0][0], q[1] - s4[i].points[0][1]], [s4[i - 2].points[k][0] - s4[i - 2].points[0][0], s4[i - 2].points[k][1] - s4[i - 2].points[0][1]]) < 1e-6)), say(s4.map(seam)));
  check('and nothing is held twice', (await twice()) === 0, `${await twice()}`);
  await page.evaluate(() => window.schmishape.session().selection[1]([]));
  const q = S(s4[2], span(s4[2])[1] * 0.37).p, moved = [q[0] + 2, q[1] + 5]; await drag(q, moved);
  check('the pasted one is dragged by itself', JSON.stringify(of(await data(), 'spline')[0].points) === JSON.stringify(s4[0].points) && smooth(of(await data(), 'spline')[2]));
  await start(); await spline([[-34, 4], [-26, 14], [-14, 2], [-5, 12]]); await line([2, -16], [6, 17]); await tool('mirror'); await click(4, 0.5); await click(-26, 14); await settle(300); await tool('select'); await line([-20, -14], [-19, 18]);
  const [e0, f0] = of(await data(), 'spline'); await tool('trim'); await click(-34, 4.3, [3, -2]); await settle(300);
  d = await data(); [e, f] = of(d, 'spline');
  check('one with a mirrored copy, trimmed: the rest exact, the copy left as it was, and it says it’s on its own', strays(e, e0) < 1e-9 && e.points[0][0] > -21 && strays(f, f0) < 1e-9 && !d.constraints.some((c) => c.type === 'symmetric') && /no longer tied/.test(await said()), `${say(strays(e, e0))} ${await said()}`);
  await page.evaluate(() => window.schmishape.session().undo()); await settle(300); d = await data();
  check('undone, they’re tied again', d.constraints.some((c) => c.type === 'symmetric') && Object.keys((await links()).copies).length === 1);
  await start(); await loop(RING.map(([x, y]) => [x * 0.5 - 16, y * 0.6]));
  await page.evaluate(() => { const s = window.schmishape.session(); s.selection[1]([String(s.data.entities.find((x) => x.type === 'spline').id)]); });
  await tool('sketch-linear'); await page.evaluate(() => window.schmishape.session().setPattern({ count: 2, dx: 32, dy: 0 })); await key('Enter'); await settle(400); await tool('select');
  d = await data(); [e, f] = of(d, 'spline');
  const same = (x, y) => x.points.every((q, i) => D([q[0] + 32, q[1]], y.points[i]) < 1e-6) && JSON.stringify(x.knots) === JSON.stringify(y.knots);
  check('a closed one patterned: the same, smooth, and nothing held twice', !!f && same(e, f) && smooth(f) && (await twice()) === 0, `${await twice()}`);
  await drag([-15, -9], [-13, -12]); d = await data(); [e, f] = of(d, 'spline');
  check('a point dragged moves its copy the same way, both smooth', off(e, [-13, -12]).d < 0.05 && same(e, f) && smooth(e) && smooth(f), `${say(off(e, [-13, -12]).d)} ${say(seam(e))} ${say(seam(f))} ${e.knots.join() === f.knots.join()}`);
});

await t.done();
