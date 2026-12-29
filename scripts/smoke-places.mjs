// Places that look alike: holes of one feature, patterns, mirrors of features and of parts, cut ends. A mate goes on the
// one that was clicked, and stays there when the part changes. Usage: node scripts/smoke-places.mjs <url> <screenshot folder>
import { box, circle, open, sketch } from './harness.mjs';

const t = await open('places');
const { page, check, settle } = t;
const tool = (name, args = {}) => page.evaluate((n, a) => window.schmishape.runTool(n, a).then((r) => ({ ok: !r.isError, text: r.content.map((c) => c.text ?? '').join('\n') })), name, args);
const does = async (name, args) => { const r = await tool(name, args); if (!r.ok) check(`${name} works`, false, r.text); try { return JSON.parse(r.text); } catch { return {}; } };
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/** Where a mate has put the pin's top, on the plate, and what's kept of the plate's connector. */
const pin = () => page.evaluate(() => {
  const a = window.schmishape.assembly, d = a.asm(), m = d.mates[0], i = d.instances.find((x) => x.id === 'i2');
  const q = i.pose.q, v = [0, 0, 10], c = (x, y) => [x[1] * y[2] - x[2] * y[1], x[2] * y[0] - x[0] * y[2], x[0] * y[1] - x[1] * y[0]];
  const w = c(q, v).map((x) => 2 * x), z = c(q, w);
  return { at: v.map((x, k) => x + q[3] * w[k] + z[k] + i.pose.p[k]), mate: m, failed: [...a.mateFailures().values()], n: d.mates.length };
});
/** Clicks a place on the plate, `off` from its middle, and then the rim of the pin's top. */
async function mate(p, off, how = 'fastened') {
  await page.evaluate(() => { const a = window.schmishape.assembly; for (const m of [...a.asm().mates]) a.deleteMate(m.id); });
  await does('instance_edit', { instance: 'i2', position: [80, -30, 0] });
  await t.fit();
  await page.$eval(`[data-command="asm.mate.${how}"]`, (e) => e.click());
  await settle();
  await t.clickWorld(p[0] + off[0], p[1] + off[1], p[2] + off[2]);
  const first = await page.evaluate(() => window.schmishape.assembly.mateDraft()?.first?.connector ?? null);
  const at = (await pin()).at;
  await t.clickWorld(at[0] + 1.5 * Math.SQRT1_2, at[1] - 1.5 * Math.SQRT1_2, at[2]);
  await page.$eval('[data-testid=mate-ok]', (e) => e.click());
  await settle();
  return first;
}

// The plate: four holes of one feature, a boss mirrored twice, a pocket in a row, and two rounded corners of one fillet.
const bodies = ['f1'];
await does('feature_add', { feature: box(60, 40, 5) });
const points = (gap) => sketch(Object.entries({ 1: [25, 5], 2: [gap, 5], 3: [25, 35], 4: [gap, 35] }).map(([id, at]) => ({ id: Number(id), type: 'point', at })), { origin: [0, 0, 5] });
const holes = (ids) => ({ type: 'hole', sketch: 2, points: ids.map(String), style: 'simple', diameter: 4, end: 'through_all', bodies });
await does('feature_add', { feature: points(50) });
await does('feature_add', { name: 'Holes', feature: holes([1, 2, 3, 4]) });
await does('feature_add', { feature: sketch([circle(1, 15, 12, 2)], { origin: [0, 0, 5] }) });
await does('feature_add', { feature: { type: 'extrude', sketch: 4, length: 4, mode: 'add', bodies } });
await does('feature_add', { feature: { type: 'mirror', of: [5], plane: { point: [27.5, 0, 0], normal: [1, 0, 0] } } });
await does('feature_add', { feature: { type: 'mirror', of: [5, 6], plane: { point: [0, 20, 0], normal: [0, 1, 0] } } });
await does('feature_add', { feature: sketch([circle(1, 14, 20, 1.5)], { origin: [0, 0, 5] }) });
await does('feature_add', { feature: { type: 'extrude', sketch: 8, length: 2, mode: 'remove', opposite: true, bodies } });
await does('feature_add', { feature: { type: 'pattern', of: [9], direction: [1, 0, 0], count: 4, spacing: 9 } });
await does('tab_new', { kind: 'part-studio', name: 'Pin' });
await does('feature_add', { feature: sketch([circle(1, 0, 0, 1.5)]) });
await does('feature_add', { feature: { type: 'extrude', sketch: 1, length: 10, mode: 'new_body' } });
await does('tab_new', { kind: 'assembly', name: 'Both' });
await does('instance_add', { tab: 't1' });
await does('instance_add', { tab: 'Pin' });
await does('instance_edit', { instance: 'i1', fixed: true });


const D = Math.SQRT1_2;
const places = [
  ...[[25, 5], [50, 5], [25, 35], [50, 35]].map(([x, y]) => ['hole', [x, y, 5], 2]),
  ...[[15, 12], [40, 12], [15, 28], [40, 28]].map(([x, y]) => ['mirrored boss', [x, y, 9], 2]),
  ...[14, 23, 32, 41].map((x) => ['patterned pocket', [x, 20, 5], 1.5]),
];
for (const [what, p, r] of places) {
  const side = what.startsWith('pat') ? -r : r;
  const first = await mate(p, [side * D, -side * D, 0]);
  const s = await pin();
  check(`the rim of the ${what} at ${p.slice(0, 2)} takes the pin there`, first?.kind === 'edge' && dist(s.at, p) < 1e-6 && !s.failed.length, JSON.stringify([first?.kind, s.at, s.failed]));
}
await t.shot('rims');
for (const [x, y] of [[15, 12], [40, 28]]) {
  const first = await mate([x, y, 7], [0, -2, 0]);
  const s = await pin();
  check(`and the side of the mirrored boss at ${x}, ${y}`, first?.kind === 'face' && dist([...s.at.slice(0, 2), 0], [x, y, 0]) < 1e-6 && !s.failed.length, JSON.stringify([first, s.at]));
}

console.log('Replicate, with a click on another hole than the pin’s');
await mate([25, 5, 5], [2 * D, -2 * D, 0]);
await page.evaluate(() => window.schmishape.assembly.selectInstances(['i2']));
await t.command('asm.replicate');
await t.clickWorld(50 + 2 * D, 35 - 2 * D, 5);
await t.shot('replicate');
const spots = await page.evaluate(() => window.schmishape.assembly.copies().map((c) => { const p = window.schmishape.assembly.instanceById('i2').pose.p; return c.pose.p.map((v, k) => Math.round((v - p[k]) * 1e3) / 1e3 + 0).join(); }).sort().join(' '));
check('its rim is taken, and a pin goes in each of the other three', spots === '0,30,0 25,0,0 25,30,0', spots);
await page.$eval('[data-testid=extra-ok]', (e) => e.click());
await settle();
await page.evaluate(() => { const a = window.schmishape.assembly; for (const r of [...a.asm().replicates]) a.deleteExtra('replicate', r.id); });

console.log('By Claude');
const faces = await does('connectors_list', { instance: 'i1' });
for (const [x, y] of [[25, 35], [50, 5]]) {
  await page.evaluate(() => { const a = window.schmishape.assembly; for (const m of [...a.asm().mates]) a.deleteMate(m.id); });
  const wall = faces.filter((f) => f.surface === 'cylinder' && Math.abs(f.radius - 2) < 1e-6).find((f) => Math.abs(Math.hypot(f.center[0] - x, f.center[1] - y) - 2) < 0.01);
  const own = (await does('connectors_list', { instance: 'i2' })).find((f) => f.normal?.[2] > 0.9);
  await does('mate_set', { type: 'fastened', flip: false, first: { instance: 'i2', face: own.face }, second: { instance: 'i1', face: wall.face, near: [x, y, 5] } });
  const s = await pin();
  check(`mate_set puts it in the hole at ${x}, ${y}`, dist(s.at, [x, y, 5]) < 1e-6, JSON.stringify([wall.face, s.at]));
}

console.log('When the plate changes');
const change = async (run) => { await does('tab_open', { tab: 't1' }); await run(); await does('tab_open', { tab: 'Both' }); await settle(); return pin(); };
const gap = (value) => page.evaluate((feature) => window.schmishape.mutate('feature_edit', { id: 2, feature }), points(value));
await mate([50, 5, 5], [2 * D, -2 * D, 0]);
let s = await change(() => gap(8));
check('it goes with its own hole, past another', dist(s.at, [8, 5, 5]) < 1e-6 && !s.failed.length, JSON.stringify(s.at));
s = await change(() => gap(50));
check('and back', dist(s.at, [50, 5, 5]) < 1e-6, JSON.stringify(s.at));
s = await change(() => does('feature_add', { name: 'Slot', feature: { ...box(3, 50, 2, [57, -5, 4], 'remove'), bodies } }));
check('a cut that splits the face around it leaves it there', dist(s.at, [50, 5, 5]) < 1e-6 && !s.failed.length, JSON.stringify([s.at, s.failed]));
const kept = await page.evaluate(() => ({ text: JSON.stringify(window.schmishape.assembly.asm()), tab: window.schmishape.tabs.activeTabId() }));
const holesAre = (ids) => page.evaluate((feature) => window.schmishape.mutate('feature_edit', { id: 3, feature }), holes(ids));
// The kernel numbers a hole's places by their order, so only without the last do the others keep their names.
await mate([50, 35, 5], [2 * D, -2 * D, 0]);
s = await change(() => holesAre([1, 2, 3]));
check('with its hole gone it says so, and goes to no other', s.failed.length === 1 && /gone from its part/.test(s.failed[0]), JSON.stringify([s.at, s.failed, s.mate.ca, s.mate.cb]));

console.log('One kept before');
const old = JSON.parse(kept.text);
for (const m of old.mates) { delete m.ca.select; delete m.cb.select; }
await does('tab_open', { tab: 't1' });
await holesAre([1, 2, 3, 4]);
await page.evaluate((k, v) => localStorage.setItem(`schmishape.assembly.${k}`, v), kept.tab, JSON.stringify(old));
await does('tab_open', { tab: 'Both' });
await settle();
s = await pin();
check('a mate without its edge’s selection opens where it was', dist(s.at, [50, 5, 5]) < 1e-6 && !s.failed.length && s.n === 1, JSON.stringify([s.at, s.failed]));
check('and has it from then on', !!s.mate.ca.select && !!s.mate.cb.select);

console.log('Several places on one face');
// A mate on a flat face at one of its holes, corners or edges. The face's key is the same for all of them, so only what makes the point says which it is.
const poly = (pts) => sketch(pts.map((p, i) => ({ id: i + 1, type: 'line', start: p, end: pts[(i + 1) % pts.length] })));
const hole = (at, diameter) => ({ type: 'hole', plane: { point: [0, 0, 5], normal: [0, 0, 1] }, points: at, style: 'simple', diameter, end: 'through_all', bodies });
/** An arm with a large hole at its end and four screw holes round that, all of which go along with its length. */
const arm = (l) => [poly([[0, 0], [l + 20, 0], [l + 20, 40], [0, 40]]), hole([[l, 20]], 8), hole([[l - 12, 8], [l + 12, 8], [l + 12, 32], [l - 12, 32]], 3)];
await does('tab_new', { kind: 'part-studio', name: 'Arm' });
const armTab = await page.evaluate(() => window.schmishape.tabs.activeTabId());
const [outline, big, screws] = arm(60);
await does('feature_add', { feature: outline });
await does('feature_add', { feature: { type: 'extrude', sketch: 1, length: 5, mode: 'new_body' } });
await does('feature_add', { feature: { ...big, bodies: ['f2'] } });
await does('feature_add', { feature: { ...screws, bodies: ['f2'] } });
await does('tab_new', { kind: 'assembly', name: 'Reach' });
const reachTab = await page.evaluate(() => window.schmishape.tabs.activeTabId());
await does('instance_add', { tab: 'Arm' });
await does('instance_add', { tab: 'Pin' });
await does('instance_edit', { instance: 'i1', fixed: true });
const topOf = async (id) => (await does('connectors_list', { instance: id })).find((f) => f.surface === 'plane' && f.normal[2] > 0.9).face;
const [armTop, pinTop] = [await topOf('i1'), await topOf('i2')];
const edits = async (list) => { await does('tab_open', { tab: 'Arm' }); for (const [id, feature] of list) await page.evaluate((id, feature) => window.schmishape.mutate('feature_edit', { id, feature }), id, feature); await does('tab_open', { tab: 'Reach' }); await settle(); return pin(); };
const reach = (l) => { const [a, b, c] = arm(l); return edits([[1, a], [3, { ...b, bodies: ['f2'] }], [4, { ...c, bodies: ['f2'] }]]); };
const mateAt = async (near, face = armTop) => {
  await page.evaluate(() => { const a = window.schmishape.assembly; for (const m of [...a.asm().mates]) a.deleteMate(m.id); });
  await does('mate_set', { type: 'fastened', flip: false, first: { instance: 'i2', face: pinTop }, second: { instance: 'i1', face, near } });
  return pin();
};
for (const [what, x, y] of [['large hole', 0, 20], ['screw hole beside it', 12, 32], ['corner', 20, 0], ['middle of its far edge', 20, 20]]) {
  s = await mateAt([60 + x, y, 5]);
  const first = dist(s.at, [60 + x, y, 5]) < 1e-6;
  s = await reach(72);
  check(`the ${what} keeps its mate when the arm is longer`, first && dist(s.at, [72 + x, y, 5]) < 1e-6 && !s.failed.length, JSON.stringify([s.at, s.failed, s.mate.cb]));
  s = await reach(35);
  check('and shorter', dist(s.at, [35 + x, y, 5]) < 1e-6 && !s.failed.length, JSON.stringify([s.at, s.failed]));
  s = await reach(60);
  check('and as it was', dist(s.at, [60 + x, y, 5]) < 1e-6 && !s.failed.length, JSON.stringify([s.at, s.failed]));
}
// Only one screw hole is left, and it's the first, so the third's gone.
s = await mateAt([72, 32, 5]);
s = await edits([[4, { ...screws, points: [[48, 8]], bodies: ['f2'] }]]);
check('one whose hole is gone says that it can\u2019t be told, and stays', dist(s.at, [72, 32, 5]) < 1e-6 && s.failed.length === 1 && /Which hole or arc its second connector was on can.t be told/.test(s.failed[0]), JSON.stringify([s.at, s.failed]));
const listed = await does('assembly_show');
check('and Claude is told too', /can.t be told/.test(listed.mates[0].problem ?? ''), JSON.stringify(listed.mates));
s = await edits([[4, { ...screws, bodies: ['f2'] }]]);
check('with the hole back it holds again', dist(s.at, [72, 32, 5]) < 1e-6 && !s.failed.length, JSON.stringify([s.at, s.failed]));

console.log('Mates kept before their place was');
const forget = async (l) => {
  await does('tab_open', { tab: 'Arm' });
  await page.evaluate((k) => { const d = JSON.parse(localStorage.getItem(`schmishape.assembly.${k}`)); for (const m of d.mates) for (const c of [m.ca, m.cb]) { delete c.at; delete c.way; } localStorage.setItem(`schmishape.assembly.${k}`, JSON.stringify(d)); }, reachTab);
  return reach(l);
};
s = await mateAt([60, 20, 5]);
s = await forget(60);
check('one opens where it was, and has its place from then on', dist(s.at, [60, 20, 5]) < 1e-6 && !s.failed.length && s.mate.cb.at?.length === 1, JSON.stringify([s.at, s.failed, s.mate.cb]));
s = await reach(72);
check('so it goes along', dist(s.at, [72, 20, 5]) < 1e-6 && !s.failed.length, JSON.stringify([s.at, s.failed]));
s = await forget(60);
check('one whose arm has changed since is never put on another hole', s.failed.length === 1 && /can.t be told/.test(s.failed[0]) && dist(s.at, [72, 20, 5]) < 1e-6, JSON.stringify([s.at, s.failed]));

console.log('A step whose two sides change places');
const step = (a, b) => poly([[0, 0], [a, 0], [a, 20], [b, 20], [b, 40], [0, 40]]);
const plain = [3, 4].map((id) => [id, null]);
await does('tab_open', { tab: 'Arm' });
for (const [id] of plain) await does('feature_suppress', { id, suppressed: true });
s = await edits([[1, step(60, 40)]]);
s = await mateAt([60, 20, 5]);
s = await edits([[1, step(30, 60)]]);
check('a corner goes with its own edges, though another is where it was', dist(s.at, [30, 20, 5]) < 1e-6 && !s.failed.length, JSON.stringify([s.at, s.failed, s.mate.cb]));

console.log('A pattern along an edge, and one of its copies gone');
const row = (count) => ({ type: 'pattern', of: [6], direction: [1, 0, 0], count, spacing: 14 });
await does('tab_open', { tab: 'Arm' });
await page.evaluate((f) => window.schmishape.mutate('feature_edit', { id: 1, feature: f }), arm(60)[0]);
await does('feature_add', { feature: sketch([circle(1, 10, 10, 2)], { origin: [0, 0, 5] }) });
await does('feature_add', { feature: { type: 'extrude', sketch: 5, length: 3, mode: 'remove', opposite: true, bodies: ['f2'] } });
await does('feature_add', { feature: row(4) });
await does('tab_open', { tab: 'Reach' });
s = await mateAt([52, 10, 5]);
s = await edits([[7, row(3)]]);
check('the last of a pattern that\u2019s gone doesn\u2019t become the first', s.failed.length === 1 && dist(s.at, [52, 10, 5]) < 1e-6, JSON.stringify([s.at, s.failed, s.mate.cb]));
s = await edits([[7, row(4)]]);
s = await mateAt([24, 10, 5]);
s = await edits([[7, { ...row(4), spacing: 20 }]]);
check('and the second goes along with the spacing', dist(s.at, [30, 10, 5]) < 1e-6 && !s.failed.length, JSON.stringify([s.at, s.failed]));

await t.shot('one-face');

console.log('A part mirrored whole');
await does('tab_new', { kind: 'part-studio', name: 'Half' });
await does('feature_add', { feature: box(30, 40, 5) });
await does('feature_add', { feature: { type: 'hole', plane: { point: [0, 0, 5], normal: [0, 0, 1] }, points: [[20, 10], [20, 30]], style: 'simple', diameter: 4, end: 'through_all' } });
await does('feature_add', { feature: { type: 'mirror', plane: 'right' } });
await does('tab_new', { kind: 'assembly', name: 'Mirrored' });
await does('instance_add', { tab: 'Half' });
await does('instance_add', { tab: 'Pin' });
await does('instance_edit', { instance: 'i1', fixed: true });
for (const [x, y] of [[20, 10], [-20, 10], [20, 30], [-20, 30]]) {
  const first = await mate([x, y, 5], [2 * D, -2 * D, 0]);
  s = await pin();
  check(`the hole at ${x}, ${y} takes the pin there`, first?.kind === 'edge' && dist(s.at, [x, y, 5]) < 1e-6 && !s.failed.length, JSON.stringify([first?.kind, s.at, s.failed]));
}
await t.shot('mirrored');
await t.done();
