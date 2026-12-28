// Splines by hand: drawn through clicked points, then taken by those points and by their ends with a hand that shakes. The
// curve has to follow the pointer and still go through all its other points, with constraints and dimensions on it as well.
// Usage: node scripts/smoke-spline-drag.mjs <url> <screenshot folder>
import { open } from './harness.mjs';
const t = await open('spline-drag');
const { page, check, settle, wait } = t;
const at = (x, y) => page.evaluate((x, y) => { const s = window.schmishape.session(), b = document.querySelector('[data-testid=viewport]').getBoundingClientRect(), p = s.screen([x, y]); return [p[0] + b.left, p[1] + b.top]; }, x, y);
const data = () => page.evaluate(async () => { const s = window.schmishape.session(); return JSON.parse(JSON.stringify(await s.settled())); });
const tool = (n) => page.evaluate((n) => window.schmishape.session().setTool(n), n);
const click = async (x, y) => { const p = await at(x, y); await t.clickAt(...p); };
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
const P = [[-30, 5], [-10, 14], [12, -10], [31, 6]];
const draw = async (pts) => { await tool('spline'); for (const p of pts) await click(...p); await key('Enter'); await tool('select'); };
/** Where the spline's handles are, and how far each of some places is off the curve. */
const look = (places = []) => page.evaluate(async (places) => {
  const s = window.schmishape.session(); await s.settled();
  const e = s.data.entities.find((x) => x.type === 'spline');
  const off = places.map((p) => { const id = window.__near(e, p); return Math.hypot(id[0] - p[0], id[1] - p[1]); });
  return { handles: s.handles(e).map((h) => h.p), refs: s.handles(e).map((h) => h.ref), off, points: e.points, redundant: s.analysis[0]().redundant.length };
}, places);
/** The nearest point of a spline, worked out here from its control points alone, not by the app. */
const teach = () => page.evaluate(() => {
  const at = (e, t) => {
    const p = e.degree, k = e.knots, n = e.points.length; let s = p;
    while (s < n - 1 && t >= k[s + 1]) s++;
    const d = Array.from({ length: p + 1 }, (_, j) => [...e.points[s - p + j]]);
    for (let r = 1; r <= p; r++) for (let j = p; j >= r; j--) { const i = s - p + j, a = (t - k[i]) / (k[i + p - r + 1] - k[i]); d[j] = [0, 1].map((c) => d[j - 1][c] * (1 - a) + d[j][c] * a); }
    return d[p];
  };
  window.__near = (e, q) => {
    let lo = e.knots[0], hi = e.knots.at(-1), best = lo;
    const far = (t) => Math.hypot(at(e, t)[0] - q[0], at(e, t)[1] - q[1]);
    for (let round = 0; round < 12; round++) {
      const w = (hi - lo) / 60; let d = Infinity;
      for (let i = 0; i <= 60; i++) { const f = far(lo + w * i); if (f < d) { d = f; best = lo + w * i; } }
      lo = Math.max(e.knots[0], best - w); hi = Math.min(e.knots.at(-1), best + w);
    }
    return at(e, best);
  };
});
const close = (p, q, tol = 1e-3) => !!p && Math.hypot(p[0] - q[0], p[1] - q[1]) < tol;
const all = (got, want, tol) => got.length === want.length && want.every((q, i) => close(got[i], q, tol));
const text = (h) => JSON.stringify(h.map((p) => p.map((v) => +v.toFixed(3))));
await teach();

const line = async () => (await data()).entities.find((e) => e.type === 'line');
let s, l;

/** One part of the suite. ONLY=name,name runs just those. */
const only = process.env.ONLY?.split(',');
const section = async (name, run) => {
  if (only && !only.includes(name)) return;
  console.log(name);
  await run();
};

await section('free', async () => {
  await start();
  await tool('spline');
  for (const p of P) await click(...p);
  await t.shot('01-drawing');
  await key('Enter'); await tool('select');
  s = await look(P);
  check('it goes through where it was clicked, and has its points there', all(s.handles, P) && s.off.every((d) => d < 1e-3), text(s.handles));
  const first = s;
  await drag(P[1], [-14, 24], 2);
  s = await look();
  check('a point dragged is at the pointer, and the others stay', all(s.handles, [P[0], [-14, 24], P[2], P[3]]), text(s.handles));
  check('and the curve goes through them all', (await look([P[0], [-14, 24], P[2], P[3]])).off.every((d) => d < 1e-3));
  await t.shot('02-point-dragged');
  await drag(P[3], [37, 16], 2);
  s = await look();
  check('so with an end', all(s.handles, [P[0], [-14, 24], P[2], [37, 16]]), text(s.handles));
  await drag([-14, 24], P[1], 1);
  await drag([37, 16], P[3], 1);
  s = await look();
  check('dragged back, it is the curve it was', all(s.points, first.points, 1e-2), `${text(s.points)} ${text(first.points)}`);
  await page.keyboard.down('Control'); await key('z'); await key('z'); await key('z'); await key('z'); await page.keyboard.up('Control');
  s = await look();
  check('undo takes each drag back', all(s.points, first.points, 1e-9), text(s.handles));
  const mid = await page.evaluate(() => { const s = window.schmishape.session(), e = s.data.entities.find((x) => x.type === 'spline'); return window.__near(e, [1, 2]); });
  await drag(mid, [mid[0] + 6, mid[1] + 9], 1);
  s = await look();
  check('taken between its points, it moves as it is', all(s.handles, P.map((p) => [p[0] + 6, p[1] + 9]), 0.02) || s.handles.every((p, i) => Math.abs((p[1] - s.handles[0][1]) - (P[i][1] - P[0][1])) < 0.01 && Math.abs((p[0] - s.handles[0][0]) - (P[i][0] - P[0][0])) < 0.01), text(s.handles));
});

await section('joined to a line', async () => {
  await start();
  await tool('line'); await click(31, 6); await click(50, 6); await key('Escape');
  await draw(P);
  await drag(P[3], [28, 17], 1);
  s = await look();
  l = await line();
  check('its end takes the line along and its other points stay', close(l.start, [28, 17]) && all(s.handles, [P[0], P[1], P[2], [28, 17]]), `${text(s.handles)} ${JSON.stringify(l.start)}`);
  await drag(P[2], [10, -22], 2);
  s = await look();
  l = await line();
  check('and a point of it leaves the line alone', close(l.start, [28, 17]) && close(l.end, [50, 17]) && all(s.handles, [P[0], P[1], [10, -22], [28, 17]]), `${text(s.handles)} ${JSON.stringify([l.start, l.end])}`);
  await t.shot('03-joined');

  const con = (...cons) => page.evaluate(async (cons) => { const s = window.schmishape.session(); return s.change((d) => { for (const c of cons) d.constraints.push({ ...c, id: 900 + d.constraints.length }); }); }, cons);
  const ids = Object.fromEntries((await data()).entities.map((e) => [e.type, e.id]));
  await con({ type: 'fix', what: `${ids.line}`, at: [...l.start, ...l.end] }, { type: 'tangent', a: `${ids.spline}`, b: `${ids.line}` });
  const slope = async () => { const d = await look(), [a, b] = d.points.slice(-2); return Math.abs(b[1] - a[1]) / Math.hypot(b[0] - a[0], b[1] - a[1]); };
  const before = await look();
  await drag(before.handles[1], [-12, 25], 1);
  s = await look([[-12, 25]]);
  check('a point dragged keeps the tangent and is under the pointer', (await slope()) < 1e-6 && s.off[0] < 1e-3, `${await slope()} ${s.off}`);
  check('and nothing is thrown far off', s.points.every((p) => Math.abs(p[0]) < 120 && Math.abs(p[1]) < 120), text(s.points));
  await t.shot('04-tangent');
});

await section('dimensions on a point of it', async () => {
  await start();
  await draw(P);
  const id = (await data()).entities.find((e) => e.type === 'spline').id;
  await tool('dimension');
  const [ox, oy] = await at(0, 0), [px, py] = await at(...(await look()).handles[1]);
  await t.clickAt(px, py); await t.clickAt(ox, oy);
  await t.clickAt(...await at(-5, 24)); await settle(300);
  check('a point on the way can be measured', !!(await page.$('[data-testid=dim-input]')));
  await page.type('[data-testid=dim-input]', '16'); await key('Enter');
  s = await look();
  check('typing its distance moves the curve, and the other points stay', Math.abs(Math.abs(s.handles[1][0]) - 16) < 1e-6 && close(s.handles[0], P[0]) && close(s.handles[2], P[2]) && close(s.handles[3], P[3]), text(s.handles));
  check('nothing is said twice', s.redundant === 0, `${s.redundant}`);
  await tool('select');
  await drag(s.handles[1], [s.handles[1][0] + 5, 27], 1);
  s = await look();
  check('dragged, it keeps its size and goes where it can', Math.abs(Math.abs(s.handles[1][0]) - 16) < 1e-6 && Math.abs(s.handles[1][1] - 27) < 0.01 && close(s.handles[2], P[2]), text(s.handles));
  await drag(P[2], [9, -20], 1);
  s = await look();
  check('another point beside it can be dragged too', close(s.handles[2], [9, -20]) && Math.abs(Math.abs(s.handles[1][0]) - 16) < 1e-6 && Math.abs(s.handles[1][1] - 27) < 0.01, text(s.handles));
  await t.shot('05-dimension');
});

await section('joined to something on the way', async () => {
  await start();
  await draw(P);
  await tool('line'); await click(-20, 30); await click(-40, 34); await key('Escape'); await tool('select');
  l = await line();
  await page.evaluate(async (a, b) => { const s = window.schmishape.session(); await s.settled(); s.selection[1]([a, b]); s.addConstraint('coincident'); await s.settled(); }, `${l.id}.start`, (await look()).refs[1]);
  await settle(300);
  s = await look();
  l = await line();
  check('a line put on a point of it meets it there', close(l.start, s.handles[1], 1e-6) && close(s.handles[2], P[2]) && close(s.handles[3], P[3]), `${text(s.handles)} ${JSON.stringify(l.start)}`);
  await drag(s.handles[1], P[1], 0);
  await drag(P[1], [-16, 20], 0);
  s = await look();
  l = await line();
  check('dragged, both go together', close(l.start, s.handles[1], 1e-6) && close(l.start, [-16, 20]) && all(s.handles, [P[0], [-16, 20], P[2], P[3]]), `${text(s.handles)} ${JSON.stringify(l.start)}`);
});

await section('kept', async () => {
  await start();
  await draw([...P, [45, -8], [60, 12]]);
  await drag([45, -8], [44, -20], 1);
  const was = await look();
  await page.evaluate(() => window.schmishape.finishSketch()); await settle(600);
  const f = (await t.state()).features.at(-1).id;
  await t.edit(f);
  s = await look();
  check('opened again, it has the same points', all(s.handles, was.handles, 1e-9), text(s.handles));
    await tool('select');
  await drag(s.handles[2], [14, -3], 1);
  s = await look();
  check('and they drag as before', close(s.handles[2], [14, -3]) && close(s.handles[4], was.handles[4], 1e-6) && close(s.handles[1], P[1]), text(s.handles));
  await t.shot('06-again');
});

await t.done();
