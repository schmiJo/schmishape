// Where the pointer lands while drawing: exactly where it is, or exactly on what a constraint then holds it to. Never on a
// grid, and never beside what it was meant to meet. Usage: node scripts/smoke-snaps.mjs <url> <screenshot folder>
import { circle, open, sketch } from './harness.mjs';

const t = await open('snaps');
const { page, check, settle, shot } = t;
let seed = 7;
const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const line = (id, a, b) => ({ id, type: 'line', start: a, end: b });
await t.mutate('feature_add', { name: 'Sketch 1', feature: sketch([
  circle(1, 3.137, 2.713, 7.777), line(2, [-21.313, -9.171], [18.919, 12.377]), line(3, [-14.271, 13.913], [16.333, -11.129]), line(4, [18.919, 12.377], [24.417, -3.331]),
]) });
await settle(300);
await t.edit(1);
await page.waitForFunction(() => window.schmishape.session?.());
await settle(600);

console.log('the pointer');
const looks = await page.evaluate((n) => {
  const s = window.schmishape.session(), px = s.camera.worldPerPixel, out = { free: 0, on: 0, off: [], loose: [], far: [], beside: [], kinds: {} };
  let seed = 11; const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const [cx, cy] = s.screen([0, 0]);
  const ends = s.data.entities.flatMap((e) => (e.type === 'line' ? [[`${e.id}.start`, e.start], [`${e.id}.end`, e.end]] : e.type === 'circle' ? [[`${e.id}.center`, e.center]] : []));
  const far = (e, p) => { if (e.type === 'circle') return Math.abs(Math.hypot(p[0] - e.center[0], p[1] - e.center[1]) - e.radius); const u = [e.end[0] - e.start[0], e.end[1] - e.start[1]]; return Math.abs(u[0] * (p[1] - e.start[1]) - u[1] * (p[0] - e.start[0])) / Math.hypot(...u); };
  for (let i = 0; i < n; i++) {
    const at = [cx + (rand() - 0.5) * 700, cy + (rand() - 0.5) * 500], raw = s.local(...at);
    const from = i % 2 ? (i % 4 === 1 ? [18.919, 12.377] : [-24.123 + rand(), 3.377]) : undefined;
    const g = s.makeSnap(...at, from), tags = Object.keys(g).filter((k) => !['p', 'corner'].includes(k));
    const moved = Math.hypot(g.p[0] - raw[0], g.p[1] - raw[1]);
    for (const k of tags) out.kinds[k] = (out.kinds[k] ?? 0) + 1;
    if (!tags.length) { out.free++; if (moved > 1e-9) out.off.push(moved); continue; }
    out.on++;
    if (moved > px * 19) out.far.push([moved / px, g]);
    const is = [];
    if (g.ref && g.ref !== 'origin') { const p = s.pointAt(g.ref); is.push(Math.hypot(p[0] - g.p[0], p[1] - g.p[1])); }
    if (g.edge) is.push(far(s.entity(Number(g.edge)), g.p));
    if (g.cross) is.push(far(s.entity(Number(g.cross)), g.p));
    if (g.h) is.push(Math.abs(g.p[1] - from[1]));
    if (g.v) is.push(Math.abs(g.p[0] - from[0]));
    if (g.alignX) is.push(Math.abs(g.p[0] - s.pointAt(g.alignX)[0]));
    if (g.alignY) is.push(Math.abs(g.p[1] - s.pointAt(g.alignY)[1]));
    for (const id of [g.perp, g.para]) if (id) { const e = s.entity(Number(id)), u = [e.end[0] - e.start[0], e.end[1] - e.start[1]], w = [g.p[0] - from[0], g.p[1] - from[1]]; is.push(Math.abs(id === g.perp ? u[0] * w[0] + u[1] * w[1] : u[0] * w[1] - u[1] * w[0]) / Math.hypot(...u)); }
    if (Math.max(0, ...is) > 1e-7) out.loose.push([is, g]);
    // On a curve but right beside a point, which would be a gap too small to see.
    if (g.edge && !g.cross) for (const [ref, p] of ends) { const d = Math.hypot(p[0] - g.p[0], p[1] - g.p[1]) / px; if (d > 1e-6 && d < 3) out.beside.push([ref, d, g]); }
  }
  return out;
}, 6000);
const say = (x) => `${x.length} ${JSON.stringify(x[0] ?? '')}`;
check('with nothing to hold on to, it’s exactly where it is', looks.free > 500 && !looks.off.length, `${looks.free} free, ${say(looks.off)}`);
check('held, it’s exactly on what holds it', looks.on > 500 && !looks.loose.length, `${looks.on} held, ${say(looks.loose)}`);
check('and never from far off', !looks.far.length, say(looks.far));
check('never right beside an end', !looks.beside.length, say(looks.beside));
check('every kind of hold comes up', ['ref', 'edge', 'cross', 'mid', 'h', 'v', 'perp', 'para', 'alignX', 'alignY', 'tangent'].every((k) => looks.kinds[k]), JSON.stringify(looks.kinds));

console.log('drawn with an unsteady hand');
const press = async (p) => { await page.mouse.move(p[0] - 3, p[1] + 2); await page.mouse.move(...p); await settle(40); await page.mouse.down(); await page.mouse.up(); await settle(140); };
const spot = (p) => page.evaluate((p) => { const b = document.querySelector('[data-testid=viewport]').getBoundingClientRect(), v = window.schmishape.session().screen(p); return [b.left + v[0], b.top + v[1]]; }, p);
const bad = [];
for (let i = 0; i < 12; i++) {
  await page.evaluate(() => window.schmishape.finishSketch());
  await t.fresh();
  await t.mutate('feature_add', { name: 'Sketch 1', feature: sketch([circle(1, 0, 0, 16.523), circle(2, 40, 0, 1), circle(3, -40, 0, 1)]) });
  await settle(200);
  await t.edit(1);
  await page.waitForFunction(() => window.schmishape.session?.());
  await settle(300);
  await page.keyboard.press('l');
  // Corners on the circle, each clicked a few pixels beside where it should be, and the last beside the first.
  const n = 3 + (i % 3), turn = rand() * 6, pts = Array.from({ length: n }, (_, k) => turn + ((k + 0.3 * rand()) * 2 * Math.PI) / n).map((a) => [16.523 * Math.cos(a), 16.523 * Math.sin(a)]);
  for (const p of [...pts, pts[0]]) { const q = await spot(p); await press([q[0] + (rand() - 0.5) * 8, q[1] + (rand() - 0.5) * 8]); }
  await page.keyboard.press('Escape');
  await settle(150);
  const got = await page.evaluate(() => { const s = window.schmishape.session(); const l = s.data.entities.filter((e) => e.type === 'line'), c = s.data.entities[0]; return { n: l.length, areas: s.regions.length, off: Math.max(...l.flatMap((e) => [e.start, e.end]).map((p) => Math.abs(Math.hypot(p[0] - c.center[0], p[1] - c.center[1]) - c.radius))) }; });
  // The outline itself, a piece of the circle beside each side, and the two marks.
  if (got.n !== n || got.areas !== n + 3 || got.off > 1e-6) bad.push({ i, n, ...got });
}
await shot('last');
check('every outline is closed, with its corners on the circle', !bad.length, `${bad.length} of 12: ${JSON.stringify(bad.slice(0, 3))}`);
await page.evaluate(() => window.schmishape.finishSketch());
await t.done();
