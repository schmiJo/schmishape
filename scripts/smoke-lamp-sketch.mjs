// What went wrong in sketches while someone built a desk lamp by hand: a hole's rim that got lost once a variable moved
// the hole, dimensions to a part's edges and corners, a spline's end tangent to a line, clicks near a hole's quadrant,
// names typed into the size boxes, F in an empty studio, a sketch over an open dialog, and Offset and Use on a part.
// Everything is done with the mouse and the keyboard, some pixels off, as a hand does it. ONLY=1,4 runs those alone.
// Usage: node scripts/smoke-lamp-sketch.mjs <url> <screenshot folder>
import { open, sketch, rect } from './harness.mjs';
const t = await open('lamp-sketch');
const { page, check, settle, wait } = t;
const S = (f, ...a) => page.evaluate(f, ...a);
const at = (x, y) => S((x, y) => { const s = window.schmishape.session(), b = document.querySelector('[data-testid=viewport]').getBoundingClientRect(), p = s.screen([x, y]); return [p[0] + b.left, p[1] + b.top]; }, x, y);
const data = () => S(async () => { const s = window.schmishape.session(); return JSON.parse(JSON.stringify(await s.settled())); });
/** A click a few pixels off, as a hand makes it. */
const click = async (x, y, off = [2, -1], options) => { const p = await at(x, y); await page.mouse.move(p[0] + off[0] - 6, p[1] + off[1] + 5); await wait(20); await t.clickAt(p[0] + off[0], p[1] + off[1], options); await settle(120); };
/** The view from above, with 40 mm to either side in it, whatever the section before left. */
const fromTop = async () => { await S(() => { const c = window.schmishape.view.renderer.camera; c.animateTo({ target: [0, 0, 0], rot: c.viewRot('top'), halfH: 40 }, 0); }); await settle(200); };
const key = async (k) => { await page.keyboard.press(k); await settle(200); };
const shift = async (k) => { await page.keyboard.down('Shift'); await page.keyboard.press(k); await page.keyboard.up('Shift'); };
const ctrl = async (k) => { await page.keyboard.down('Control'); await page.keyboard.press(k); await page.keyboard.up('Control'); await settle(150); };
const type = async (text, delay = 60) => { await page.keyboard.type(text, { delay }); await settle(150); };
const tool = () => S(() => window.schmishape.session()?.tool[0]());
const waits = () => S(() => window.schmishape.session()?.constraintTool[0]() ?? null);
const said = () => S(() => [...document.querySelectorAll('[data-testid=toast], .toast')].map((e) => e.textContent).join(' | '));
const box = () => S(() => { const e = document.querySelector('[data-testid=dim-input]'); return e ? { text: e.value, on: document.activeElement === e } : null; });
const sizes = () => S(() => [...document.querySelectorAll('.size-field input')].map((e) => ({ text: e.value, on: document.activeElement === e })));
const clash = () => S(() => !!document.querySelector('[data-testid=size-clash]'));
const finish = async () => { await S(() => window.schmishape.finishSketch()); await settle(400); };
const vars = async (v) => { await S((v) => window.schmishape.variables.setParameters(v), v); await settle(500); };
const say = (x) => JSON.stringify(x, (_, v) => (typeof v === 'number' ? +v.toPrecision(5) : v));
const near = (a, b, tol = 1e-3) => Math.abs(a - b) < tol;
const section = async (name, run) => { if (process.env.ONLY && !process.env.ONLY.split(',').includes(name)) return; console.log(name); await run(); };
const drawn = (e) => ({ ...e, ...(e.geometry ?? {}) });
const ent = (d, id) => { const e = d.entities.find((x) => String(x.id) === String(id).split('.')[0]); return e && drawn(e); };
const made = (d) => d.entities.filter((e) => e.type !== 'projected');
const linked = (d) => d.entities.filter((e) => e.type === 'projected');
/** A place on the spline drawn, off its points: the middle of its second stretch. */
const onSpline = async () => {
  const e = (await data()).entities.find((x) => x.type === 'spline'), n = e.degree ?? 3, k = e.knots, u = k[0] + (k.at(-1) - k[0]) * 0.45;
  let i = n; while (i < k.length - n - 2 && u >= k[i + 1]) i++;
  const p = e.points.slice(i - n, i + 1).map((q) => [...q]);
  for (let r = 1; r <= n; r++) for (let j = n; j >= r; j--) { const a = (u - k[j + i - n]) / (k[j + 1 + i - r] - k[j + i - n]); p[j] = p[j].map((c, m) => c * a + p[j - 1][m] * (1 - a)); }
  return p[n];
};
const spline = async (pts) => { await key('s'); for (const p of pts) await click(...p, [1, 1]); await key('Enter'); await key('Escape'); };

/** An arm: 100 by 30 and 8 thick, with a hole 5 in radius where `arm_length` has it, and another at the origin. */
const arm = async (more = {}) => {
  await t.fresh();
  await vars({ arm_length: '60', gap: '1', ...more });
  const f = sketch([...rect(1, -15, -15, 100, 30), { id: 5, type: 'circle', center: [60, 0], radius: 5 }, { id: 6, type: 'circle', center: [0, 0], radius: 5 }]);
  f.sketch.constraints = [{ id: 1, type: 'horizontal_distance', a: 'origin', b: '5.center', value: 'arm_length' }, { id: 2, type: 'horizontal', a: 'origin', b: '5.center' }, { id: 3, type: 'coincident', a: '6.center', b: 'origin' }];
  await t.mutate('feature_add', { feature: f, name: 'Outline' });
  await t.mutate('feature_add', { feature: { type: 'extrude', sketch: 1, length: 8, mode: 'new_body' }, name: 'Arm' });
  await S(() => window.schmishape.view.renderer.camera.animateTo({ rot: window.schmishape.view.renderer.camera.viewRot('top') }, 0)); await settle(200);
  await t.fit();
};
/** A sketch on its upper face, begun as a person does: the face, then Shift S. */
const onTop = async () => { await t.clickWorld(30, -9, 8); await shift('S'); await settle(500); };
const start = async () => { await t.fresh(); await page.$eval('[data-command="sketch"]', (e) => e.click()); await wait(100); await page.$eval('[data-plane="1"]', (e) => e.click()); await settle(500); };
const errors = () => t.problems.length;

await section('1', async () => {
  await arm(); await onTop();
  check('1 a sketch opens on the arm’s face', await S(() => !!window.schmishape.session()?.placement?.on_face));
  // A square round the hole, which brings its rim in.
  await key('g'); await click(48, -11); await click(73, 11); await key('Escape'); await key('Escape');
  let d = await data(), rims = linked(d);
  check('1 the hole’s rim comes in as one whole circle', rims.length === 1 && drawn(rims[0]).type === 'circle' && near(drawn(rims[0]).radius, 5), say(rims));
  check('1 it goes by the faces it’s between, not by a place', rims.length > 0 && !/near|tolerance/.test(JSON.stringify(rims.map((e) => e.from))), say(rims.map((e) => e.from)));
  await finish();
  for (const v of ['85', '45', '60']) {
    await vars({ arm_length: v });
    const s = await t.state(), e = await S(() => { const f = JSON.parse(JSON.stringify(window.schmishape.doc.features.at(-1))); return f.sketch.entities.filter((x) => x.type === 'projected').length; });
    check(`1 with arm_length ${v} the sketch still holds`, !s.failed && s.steps.every((x) => x.state !== 'failed') && e === 1, `${s.failed} ${say(s.steps.map((x) => x.state))}`);
  }
  await t.edit(3); await vars({ arm_length: '75' });
  d = await data();
  check('1 and the rim goes where the hole goes', near(drawn(linked(d)[0]).center[0], 75), say(linked(d)));
  await finish(); await vars({ arm_length: '60' });

  // An old document, with the two halves by their places, as the app wrote them until now.
  await arm();
  const half = await S(async () => {
    const l = JSON.parse((await window.schmishape.engine.call('edges_list', {})).text);
    const list = Array.isArray(l) ? l : l.edges; const mine = list.filter((e) => e.curve === 'circle' && Math.abs(e.midpoint[2] - 8) < 1e-6 && Math.abs(e.midpoint[0] - 60) < 6);
    return mine.map((e) => ({ both: [e.select, { near: e.midpoint, tolerance: 4.5 }] }));
  });
  const f = sketch([...rect(1, 48, -11, 25, 22), { id: 5, type: 'projected', from: { edge: half[0] }, construction: false }, { id: 6, type: 'projected', from: { edge: half[1] }, construction: false }, { id: 7, type: 'line', start: [48, 13], end: [73, 13] }], { origin: [0, 0, 8] });
  f.sketch.constraints = [{ id: 1, type: 'horizontal_distance', a: '6.center', b: '7.end', value: 13 }];
  await t.mutate('feature_add', { feature: f, name: 'Old pocket' });
  await t.mutate('feature_add', { feature: { type: 'extrude', sketch: 3, length: 3, mode: 'add' }, name: 'Pad' });
  const was = await t.state();
  check('1 a document with the halves by place is as it was', half.length === 2 && !was.failed, `${half.length} ${was.failed}`);
  await t.edit(3); await finish();
  const now = await t.state(), left = now.features.find((x) => x.id === 3).sketch;
  check('1 opening the sketch makes its two halves one circle by its faces', left.entities.filter((e) => e.type === 'projected').length === 1 && !/near/.test(JSON.stringify(left.entities)), say(left.entities.filter((e) => e.type === 'projected')));
  check('1 what hung on the half gone hangs on the circle', left.constraints[0]?.a === '5.center', say(left.constraints));
  check('1 and nothing of the model changes', !now.failed && near(now.volume, was.volume, 1e-6 * was.volume), `${was.volume} ${now.volume}`);
  await vars({ arm_length: '70' });
  const s = await t.state();
  check('1 and then it follows the variable', !s.failed && s.steps.every((x) => x.state !== 'failed'), String(s.failed));

  // One that's lost for good says so in words.
  await arm();
  await t.mutate('feature_add', { feature: { ...sketch([...rect(1, 48, -11, 25, 22), { id: 5, type: 'projected', from: { edge: { both: [half[0].both[0], { near: [60, 4, 8], tolerance: 0.5 }] } } }]), plane: { origin: [0, 0, 8] } }, name: 'Pocket' }).catch(() => {});
  await vars({ arm_length: '80' });
  const lost = String((await t.state()).failed);
  check('1 a lost edge is told in words, with the sketch’s name and what to do', /^Pocket: /.test(lost) && /Open the sketch/.test(lost) && !/[{}]|entity|tolerance|between/.test(lost), lost);
});

await section('2', async () => {
  await arm(); await onTop();
  await key('l'); await click(20, -12, [0, 0]); await click(20, 9, [1, 0]); await key('Escape'); await key('Escape');
  const line = made(await data()).find((e) => e.type === 'line');
  const last = async () => { const d = await data(); return d.constraints.filter((c) => c.value !== undefined).at(-1); };
  const undo = async () => { await S(() => { const s = window.schmishape.session(); s.closeEditor(); s.setTool('select'); }); await ctrl('z'); await settle(300); };
  const place = async (name, first, second, wanted, put) => {
    await key('d'); await first(); await second(); await click(...put, [0, 0]);
    const c = await last(), b = await box(), d = await data();
    check(`2 ${name}`, !!b && !(await clash()) && near(Math.abs(c?.value), wanted, 1e-2) && linked(d).length === 1, `${say(c)} ${say(b)} ${say(linked(d))}`);
    check(`2 ${name}: by a reference that lasts`, linked(d).length > 0 && !/tolerance/.test(JSON.stringify(linked(d))), say(linked(d).map((e) => e.from)));
    return c;
  };
  const x = ent(await data(), line.id).start[0];
  const own = () => click(x, 2, [2, 1]);
  await place('from a line to the part’s edge', own, () => click(-15, 3, [1, 2]), x + 15, [0, 11]);
  await undo();
  await place('from the part’s edge to a line', () => click(-15, 3, [-1, 2]), own, x + 15, [0, 11]);
  await undo();
  await place('from a line to a corner', own, () => click(-15, 15, [2, 2]), x + 15, [0, 11]);
  await undo();
  await place('from a corner to a line', () => click(-15, 15, [2, -2]), own, x + 15, [0, 11]);
  await undo();
  await place('from a line to a hole, by its rim', own, () => click(60, 5, [1, 2]), 60 - x, [40, 11]);
  await undo();
  await place('from a hole’s centre to a line', () => click(60, 0, [3, 2]), own, 60 - x, [40, 11]);
  // The size is then typed, and the line goes where it says and stays there as the hole moves.
  await type('30'); await key('Enter');
  check('2 the size typed moves the line and not the part', near(ent(await data(), line.id).start[0], 30, 1e-6), say(ent(await data(), line.id)));
  await vars({ arm_length: '70' });
  check('2 and the line follows the hole', near(ent(await data(), line.id).start[0], 40, 1e-6), say(ent(await data(), line.id)));
  await vars({ arm_length: '60' });
  await undo(); await undo();
  // Both selected first, then D.
  const x2 = ent(await data(), line.id).start[0];
  await click(x2, 2, [2, 1]); await click(-15, 3, [1, 2]); await key('d'); await click(0, 11, [0, 0]);
  const c = await last();
  check('2 with both selected first, D measures between them', !!(await box()) && near(Math.abs(c?.value ?? 0), x2 + 15, 1e-2), say(c));
  await undo();
  // A slanted line against an edge has an angle.
  await key('l'); await click(28, -10, [0, 0]); await click(38, 6, [0, 0]); await key('Escape'); await key('Escape');
  await key('d'); await click(33, -2, [1, 1]); await click(35, 15, [1, 1]); await click(43, 11, [0, 0]);
  const a = await last(), want = Math.atan2(16, 10) * 57.29578;
  check('2 from a slanted line to an edge it’s an angle', a?.type === 'angle' && (near(Math.abs(a.value), want, 0.5) || near(180 - Math.abs(a.value), want, 0.5)), say(a));
  await type(Math.abs(a.value) > 90 ? '135' : '45'); await key('Enter');
  const sl = made(await data()).filter((e) => e.type === 'line').at(-1);
  check('2 which can be typed, and keeps the side it’s on', sl.end[1] > sl.start[1] && sl.end[0] > sl.start[0] && near(Math.abs((sl.end[1] - sl.start[1]) / (sl.end[0] - sl.start[0])), 1, 1e-4), say(sl));
  await undo(); await undo();
  // What only the part decides is shown and can't be typed.
  await key('d'); await click(85, 3, [1, 1]); await click(-15, 3, [1, 1]); await click(40, 11, [0, 0]);
  const only = await last();
  check('2 between two of the part’s edges the size only shows', only?.reference === true && near(Math.abs(only.value), 100, 1e-6) && !(await clash()) && !(await box()), say(only));
  await finish();
  await vars({ arm_length: '72' });
  const s = await t.state();
  check('2 the sketch holds when the part changes', !s.failed && s.steps.every((q) => q.state !== 'failed'), String(s.failed));
});

await section('3', async () => {
  const wave = [[-30, 5], [-14, 14], [6, -6], [20, 4]];
  const tangents = (d) => d.constraints.filter((c) => c.type === 'tangent');
  /** How far off the spline's end is from the way the line goes, in degrees. */
  const off = (d) => { const e = d.entities.find((x) => x.type === 'spline'), l = d.entities.find((x) => x.type === 'line'), p = e.points, a = [p.at(-1)[0] - p.at(-2)[0], p.at(-1)[1] - p.at(-2)[1]], b = [l.end[0] - l.start[0], l.end[1] - l.start[1]]; return Math.abs(Math.atan2(a[0] * b[1] - a[1] * b[0], Math.abs(a[0] * b[0] + a[1] * b[1]))) * 57.29578; };
  const both = async () => { await start(); await spline(wave); await key('l'); await click(20, 4, [2, 2]); await click(42, -9); await key('Escape'); await key('Escape'); };
  await both();
  await click(...await onSpline(), [1, 1]); await click(31, -2.5, [1, 1]);
  let picked = await S(() => window.schmishape.session().selection[0]());
  // Right beside them, where a hand also lands.
  await click(38, 12, [0, 0], { button: 'right' });
  let menu = await S(() => [...document.querySelectorAll('[role=menuitem], .menu-item, .context-menu button')].map((e) => e.textContent).join('|'));
  check('3 a right click offers the constraints that fit what’s selected', /Tangent/.test(menu) && !/Equal/.test(menu), `${say(picked)} ${menu}`);
  await key('Escape');
  picked = await S(() => window.schmishape.session().selection[0]());
  if (picked.length !== 2) { await key('Escape'); await click(...await onSpline(), [1, 1]); await click(31, -2.5, [1, 1]); }
  await key('t');
  let d = await data();
  check('3 a spline and the line on its end selected, T makes them tangent', tangents(d).length === 1 && off(d) < 1e-3, `${say(d.constraints)} ${off(d)} ${await said()}`);
  await both(); await key('t'); await click(...await onSpline(), [1, 1]); await click(31, -2.5, [1, 1]);
  d = await data();
  check('3 T first and then the two does it too', tangents(d).length === 1 && off(d) < 1e-3, `${say(d.constraints)} ${await said()}`);
  await both(); await key('t'); await click(20, 4, [2, 2]); await click(31, -2.5, [1, 1]);
  d = await data();
  check('3 and so does clicking the end they share', tangents(d).length === 1 && off(d) < 1e-3, `${say(d.constraints)} ${say(await S(() => window.schmishape.session().selection[0]()))} ${await said()}`);
  // A line that isn't on its end yet.
  await start(); await spline(wave); await key('l'); await click(23, 2, [0, 0]); await click(42, -9, [0, 0]); await key('Escape'); await key('Escape');
  await click(...await onSpline(), [1, 1]); await click(33, -3.8, [0, 0]); await key('t');
  d = await data();
  check('3 a line near the spline’s end is joined to it and made tangent', tangents(d).length === 1 && off(d) < 1e-3 && d.constraints.some((c) => c.type === 'coincident' && /\.(start|end)$/.test(c.a) && /\.(start|end)$/.test(c.b)), `${say(d.constraints)} ${await said()}`);
  check('3 and it says so', /join/i.test(await said()), await said());
});

await section('4', async () => {
  await arm(); await onTop();
  const arc = async () => { await key('a'); await click(30, -8, [0, 0]); await click(44, -8, [0, 0]); await click(37, -2, [0, 0]); await key('Escape'); await key('Escape'); };
  for (const [name, p] of [['left', [55, 0]], ['right', [65, 0]], ['upper right', [63.5, 3.5]], ['top', [60, 5]]]) {
    await arc();
    const before = errors();
    await shift('O'); await settle(150);
    await click(37, -2, [1, 1]); await click(...p, [1, 1]);
    const d = await data(), e = made(d).find((x) => x.type === 'arc');
    check(`4 concentric with the hole picked at its ${name}`, !!e && near(e.center[0], 60, 1e-6) && near(e.center[1], 0, 1e-6), `${say(e)} ${say(d.constraints)} ${await said()}`);
    check(`4 without an error in the console, ${name}`, errors() === before, t.problems.slice(before).join());
    await key('Escape'); await key('Escape');
    await ctrl('a'); await key('Delete');
  }
  // The end of an arc means the arc.
  await arc(); await shift('O'); await settle(150);
  await click(44, -8, [1, 1]); await click(55, 0, [1, 1]);
  let e = made(await data()).find((x) => x.type === 'arc');
  check('4 and with the arc picked at its end', near(e.center[0], 60, 1e-6) && near(e.center[1], 0, 1e-6), say(e));
  await key('Escape'); await key('Escape'); await ctrl('a'); await key('Delete');
  // A line at an angle to the hole, whose level sign is where the rim is.
  await key('l'); await click(44, 7.5, [0, 0]); await click(76, 7.5, [0, 0]); await key('Escape'); await key('Escape');
  await arc();
  const spot = async () => S(() => {
    const s = window.schmishape.session(), b = document.querySelector('[data-testid=viewport]').getBoundingClientRect();
    let best = null;
    for (const l of s.labels.filter((x) => !('text' in x))) for (let a = 0; a < 360; a += 0.5) { const p = s.screen([60 + 5 * Math.cos(a / 57.3), 5 * Math.sin(a / 57.3)]), d = Math.max(Math.abs(p[0] - l.x - l.w / 2) - l.w / 2, Math.abs(p[1] - l.y - l.h / 2) - l.h / 2); if (!best || d < best.d) best = { d, x: p[0] + b.left, y: p[1] + b.top }; }
    return best;
  });
  // The sign keeps its distance from the line on the screen, so zooming brings the rim under it.
  let q = await spot();
  const [mx, my] = await at(60, 7.5); await page.mouse.move(mx, my);
  for (let n = 0; n < 14 && q && q.d > -2; n++) { await page.mouse.wheel({ deltaY: 60 }); await settle(150); q = await spot(); }
  check('4 a sign lies over the rim', !!q && q.d <= -2, say(q));
  const arcAt = drawn(made(await data()).find((x) => x.type === 'arc'));
  await shift('O'); await settle(150);
  await click(...arcAt.center.map((c, k) => c + (k ? arcAt.radius : 0)), [0, 0]);
  await t.clickAt(q.x, q.y); await settle(300);
  e = made(await data()).find((x) => x.type === 'arc');
  check('4 and doesn’t take its click', near(e.center[0], 60, 1e-6) && near(e.center[1], 0, 1e-6), `${say(e)} ${await said()}`);
  await finish();
});

await section('5', async () => {
  const constraint = async () => { const d = await data(); return d.constraints.filter((c) => c.value !== undefined).map((c) => c.value); };
  await t.fresh(); await vars({ arm_length: '60', gap: '2', length: '35' });
  const clear = async () => { await S(() => window.schmishape.session().setTool('select')); await ctrl('a'); await key('Delete'); };
  await page.$eval('[data-command="sketch"]', (e) => e.click()); await wait(100); await page.$eval('[data-plane="1"]', (e) => e.click()); await settle(500);
  const shape = async () => { await clear(); await key('g'); await click(-20, -10); await click(22, 14); };
  await shape(); await type('arm_length', 90);
  check('5 a variable’s name typed after a shape goes to its size', (await sizes())[0]?.text === 'arm_length' && (await tool()) === 'rect', `${say(await sizes())} ${await tool()}`);
  await key('Tab'); await type('gap*8'); await key('Enter');
  check('5 and Tab goes on to the next', say(await constraint()) === '["arm_length","gap*8"]', say(await constraint()));
  await shape(); await key('Tab'); await type('arm_length'); await key('Enter');
  check('5 Tab first does as well', say(await constraint()) === '["arm_length"]', say(await constraint()));
  await shape(); await key('l'); await settle(700);
  check('5 L alone after a shape still takes the line tool, though a variable starts with it', (await tool()) === 'line', String(await tool()));
  await shape(); await page.keyboard.press('l'); await click(-40, -24); await click(-30, -18);
  check('5 and at once when the hand goes on drawing', (await tool()) === 'line' && made(await data()).filter((e) => e.type === 'line').length === 5, `${await tool()} ${say(made(await data()))} ${await S(() => JSON.stringify(window.schmishape.session().draft))} ${await said()}`);
  await shape(); await page.keyboard.press('d'); await settle(60);
  check('5 D after a shape is Dimension', (await tool()) === 'dimension', String(await tool()));
  // Offset's box.
  const offset = async () => { await clear(); await key('c'); await click(0, 0); await click(12, 0); await key('Escape'); await key('Escape'); await key('o'); await click(12, 0, [1, 0]); await click(16, 0, [0, 0]); };
  await offset();
  check('5 after Offset its box is open', !!(await box())?.on, say(await box()));
  await type('gap'); await key('Enter');
  check('5 a name typed there is its distance', (await constraint()).includes('gap'), say(await constraint()));
  await offset(); await key('Tab');
  check('5 Tab first keeps the box', !!(await box())?.on, say(await box()));
  await type('gap'); await key('Enter');
  check('5 and the name goes in it', (await constraint()).includes('gap'), say(await constraint()));
  await finish();
});

await section('6', async () => {
  await t.fresh(); await vars({ wall: '2' });
  await page.$eval('[data-command="sketch"]', (e) => e.click()); await wait(100); await page.$eval('[data-plane="1"]', (e) => e.click()); await settle(500);
  await spline([[-30, 5], [-14, 14], [6, -6], [20, 4]]);
  await key('o'); await click(...await onSpline(), [1, 1]); const by = await onSpline(); await click(by[0] + 1.5, by[1] + 1.5, [0, 0]); await type('wall'); await key('Enter');
  const m = await said(), d = await data();
  check('6 a spline’s offset still can’t go by a variable, and says why and what to do', /number/.test(m) && /isn’t open|closed/.test(m) && !d.constraints.some((c) => c.value === 'wall'), m);
  await finish();
});

await section('7', async () => {
  // The view takes a while to get there, longer on a busy computer.
  const fit = async () => { await t.fit(); let was; for (let n = 0; n < 20; n++) { const now = await S(() => { const c = window.schmishape.view.renderer.camera; return JSON.stringify([c.halfH, c.target]); }); if (now === was) return; was = now; await wait(250); } };
  await start();
  const [cx, cy] = await at(0, 0); await page.mouse.move(cx, cy);
  for (let n = 0; n < 12 && !(await at(12, 190)).every((v, k) => (k ? v > 80 && v < 780 : v > 260 && v < 1180)); n++) { await page.mouse.wheel({ deltaY: 120 }); await settle(150); }
  await key('l'); await click(10, 12, [0, 0]); await click(12, 185, [0, 0]); await key('Escape'); await key('Escape');
  const seen = (pts) => S((pts) => { const s = window.schmishape.session(), c = window.schmishape.view.renderer.camera, [l, tp, r, b] = c.margins(); return pts.every((p) => { const q = s.screen(p); return q[0] > l && q[0] < c.width - r && q[1] > tp && q[1] < c.height - b; }); }, pts);
  const e = made(await data())[0];
  await fit();
  check('7 F in the first sketch shows all that’s drawn', await seen([e.start, e.end]), say(e));
  const wide = await S((a, b) => { const s = window.schmishape.session(), p = s.screen(a), q = s.screen(b); return Math.hypot(p[0] - q[0], p[1] - q[1]) / window.schmishape.view.renderer.camera.width; }, e.start, e.end);
  check('7 and as large as fits', wide > 0.25, String(wide));
  await finish(); await fit();
  const all = await S(([a, b]) => { const c = window.schmishape.view.renderer.camera; return [a, b].every((p) => { const q = c.project([p[0], p[1], 0]); return q[0] > 0 && q[0] < c.width && q[1] > 0 && q[1] < c.height; }); }, [e.start, e.end]);
  check('7 and outside the sketch too, with no part yet', all);
  // On a part the drawing beside it comes into view as well.
  await arm(); await onTop();
  for (let n = 0; n < 12 && (await at(84, 90))[1] < 120; n++) { await page.mouse.wheel({ deltaY: 120 }); await settle(150); }
  await key('l'); await click(80, 12, [0, 0]); await click(84, 90, [0, 0]); await key('Escape'); await key('Escape');
  const far = made(await data()).at(-1); await fit();
  check('7 with a part, F shows it and the drawing', !!far && (await seen([far.start, far.end, [-15, -15], [85, 15]])), say(far));
  await finish();
});

await section('8', async () => {
  const dialog = () => S(() => !!document.querySelector('[data-testid=dialog]'));
  await arm(); await t.edit(2);
  check('8 the extrude’s dialog is open', await dialog());
  await page.$eval('[data-plane="2"]', (e) => e.click()); await settle(200);
  await S(() => document.activeElement?.blur()); await shift('S'); await settle(700);
  if (!(await S(() => !!window.schmishape.session()))) { await page.$eval('[data-plane="2"]', (e) => e.click()); await settle(500); }
  let s = await S(() => ({ session: !!window.schmishape.session(), bar: window.schmishape.doc.rollback, at: window.schmishape.session()?.context?.position }));
  check('8 a sketch begun then closes the dialog first', s.session && !(await dialog()), `${say(s)} ${await dialog()}`);
  check('8 and it comes after everything, not where the dialog had rolled back to', s.bar === null && s.at === 2, say(s));
  await finish();
  // What was typed is kept, as when any other tool is taken up.
  await t.edit(2); await t.type('distance', '12').catch(async () => { await t.type('length', '12'); });
  await S(() => { const e = document.querySelector('[data-plane="1"]'); e.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 60, clientY: 300 })); }); await settle(200);
  const had = await S(() => { const b = [...document.querySelectorAll('[role=menuitem], .menu-item, .context-menu button')].find((x) => /New sketch/.test(x.textContent)); b?.click(); return !!b; }); await settle(800);
  s = await S(() => ({ session: !!window.schmishape.session(), length: window.schmishape.doc.features.find((f) => f.id === 2).length }));
  check('8 what was typed in the dialog is kept', had && s.session && String(s.length) === '12' && !(await dialog()), `${had} ${say(s)} ${await dialog()}`);
  await finish();
});

await section('9', async () => {
  const before = errors();
  await arm(); await onTop();
  await key('o'); await click(60, 5, [1, 1]);
  const p = await at(60, 7.5); await page.mouse.move(...p); await wait(60); await t.clickAt(...p); await settle(300);
  let d = await data();
  check('9 Offset takes a hole’s edge', made(d).some((e) => e.type === 'circle' && e.radius > 6) && linked(d).length === 1 && !!(await box())?.on, `${say(d.entities)} ${await said()}`);
  await type('gap'); await key('Enter');
  d = await data();
  check('9 by a variable', made(d).some((e) => e.type === 'circle' && near(e.radius, 6, 1e-6)), say(made(d)));
  await vars({ arm_length: '70', gap: '1' });
  check('9 and follows the hole, by more than its distance', near(made(await data()).find((e) => e.type === 'circle')?.center[0], 70, 1e-6), `${say(await data())} ${await said()}`);
  await vars({ arm_length: '60', gap: '1' });
  await key('Escape'); await key('Escape');
  // The outline goes round as a chain does.
  await key('o'); await click(30, 15, [1, 1]); const q = await at(30, 11); await page.mouse.move(...q); await wait(60); await t.clickAt(...q); await settle(300); await type('3'); await key('Enter');
  d = await data();
  check('9 an outline’s edges come along end to end', made(d).filter((e) => e.type === 'line').length === 4, `${say(made(d))} ${await said()}`);
  await finish();

  await arm(); await onTop();
  await key('u'); await click(30, -9, [0, 0]);
  d = await data();
  check('9 Use and a click on a face bring in all its edges', linked(d).length === 6 && linked(d).every((e) => e.construction === false), `${say(linked(d).map((e) => e.geometry?.type))} ${await said()}`);
  await finish();
  await vars({ arm_length: '75' });
  const s = await t.state();
  check('9 which follow the part', !s.failed && s.steps.every((x) => x.state !== 'failed'), String(s.failed));
  // The offset of a hole in a sketch that's closed, with the hole gone by more than the distance.
  await arm(); await onTop(); await key('o'); await click(60, 5, [1, 1]); const u = await at(60, 7.5); await page.mouse.move(...u); await wait(60); await t.clickAt(...u); await settle(300); await type('gap'); await key('Enter'); await finish();
  await vars({ arm_length: '70', gap: '1' });
  check('9 a closed sketch’s offset stays round the hole, however far it goes', !(await t.state()).failed, String((await t.state()).failed));
  await t.edit(3); const ring = made(await data()).find((e) => e.type === 'circle'); await finish();
  check('9 and opened it’s round it', near(ring.center[0], 70, 1e-6) && near(ring.radius, 6, 1e-6), say(ring));
  // Frames drawn while the kernel hasn't said yet where the rim tied to is.
  await arm(); await onTop();
  await S(() => { const e = window.schmishape.engine, call = e.call; e.call = async function (name, ...a) { if (name === 'sketch_solve') await new Promise((r) => setTimeout(r, 250)); return call.call(this, name, ...a); }; window.__call = () => { e.call = call; }; });
  await key('a'); await click(30, -8, [0, 0]); await click(44, -8, [0, 0]); await click(37, -2, [0, 0]); await key('Escape'); await key('Escape'); await wait(900);
  await shift('O'); await wait(100); await click(37, -2, [1, 1]);
  const rim = await at(60, 5); await t.clickAt(...rim);
  for (let n = 0; n < 12; n++) { await page.mouse.move(rim[0] + n * 3, rim[1] + 20); await wait(40); }
  await wait(800); await S(() => window.__call()); await settle(300);
  check('9 and nothing is said in the console', errors() === before, t.problems.slice(before).join(' | '));
});

/** A plate as wide as `width`, from the origin to the right, with a hole where `hole_x` has it. */
const plate = async () => {
  await t.fresh(); await vars({ width: '60', hole_x: '40' });
  const f = sketch([...rect(1, 0, -15, 60, 30), { id: 5, type: 'circle', center: [40, 0], radius: 4 }]);
  f.sketch.constraints = [...[[1, 2], [2, 3], [3, 4], [4, 1]].map(([a, b], i) => ({ id: i + 1, type: 'coincident', a: `${a}.end`, b: `${b}.start` })), { id: 5, type: 'horizontal', a: '1' }, { id: 6, type: 'vertical', a: '2' }, { id: 7, type: 'horizontal', a: '3' }, { id: 8, type: 'vertical', a: '4' },
    { id: 9, type: 'horizontal_distance', a: 'origin', b: '1.start', value: 0 }, { id: 10, type: 'vertical_distance', a: 'origin', b: '1.start', value: -15 }, { id: 11, type: 'distance', a: '2.start', b: '2.end', value: 30 }, { id: 12, type: 'distance', a: '1.start', b: '1.end', value: 'width' },
    { id: 13, type: 'horizontal', a: 'origin', b: '5.center' }, { id: 14, type: 'horizontal_distance', a: 'origin', b: '5.center', value: 'hole_x' }, { id: 15, type: 'radius', of: '5', value: 4 }];
  await t.mutate('feature_add', { feature: f, name: 'Outline' });
  await t.mutate('feature_add', { feature: { type: 'extrude', sketch: 1, length: 8, mode: 'new_body' }, name: 'Plate' });
  await S(() => window.schmishape.view.renderer.camera.animateTo({ rot: window.schmishape.view.renderer.camera.viewRot('top') }, 0)); await settle(200); await t.fit();
};
/** Where the third step's sketch is built, as the kernel has it without the sketch open. */
const built = () => S(async () => {
  const w = window.schmishape, f = w.doc.features.find((x) => x.id === 3), parameters = Object.fromEntries(w.doc.parameters.map((p) => [p.name, p.value]));
  const r = await w.engine.call('sketch_solve', { sketch: f.sketch, parameters, context: { plane: f.plane, position: 2 } });
  return r.ok ? JSON.parse(r.text).sketch : { entities: [], refused: r.text };
});
const lineIn = (d) => made(d).find((e) => e.type === 'line'), ringIn = (d) => made(d).find((e) => e.type === 'circle');

await section('10', async () => {
  // Things drawn beside a part's edge stay on that side of it, wherever the edge goes.
  await plate(); await onTop();
  await key('l'); await click(53, -9, [0, 0]); await click(53, 8, [1, 0]); await key('Escape'); await key('Escape');
  await key('d'); await click(53, -2, [2, 1]); await click(60, 4, [1, 2]); await click(56, 11, [0, 0]); await type('3'); await key('Enter'); await key('Escape'); await key('Escape');
  await key('o'); await click(40, 4, [1, 1]); const p = await at(40, 6.5); await page.mouse.move(...p); await wait(60); await t.clickAt(...p); await settle(300); await type('1'); await key('Enter'); await key('Escape'); await key('Escape');
  let d = await data(), l = lineIn(d), c = ringIn(d);
  check('10 a line 3 inside an edge, and a ring 1 round a hole', near(l?.start[0], 57, 1e-6) && near(c?.radius, 5, 1e-6), `${say(d)} ${await said()}`);
  await t.shot('10-beside'); await finish();
  const saved = async () => JSON.stringify(JSON.parse(await S(() => window.schmishape.documentText())).features.find((x) => x.id === 3).sketch), kept = await saved();
  for (const [width, hole_x] of [['50', '42'], ['80', '20'], ['45', '38'], ['60', '40']]) {
    await vars({ width, hole_x }); d = await built(); l = lineIn(d); c = ringIn(d);
    check(`10 shut, with the edge at ${width} and the hole at ${hole_x}`, near(l?.start[0], width - 3, 1e-6) && near(c?.center[0], +hole_x, 1e-6) && near(c?.radius, 5, 1e-6) && !(await t.state()).failed, `${say(made(d))} ${d.refused ?? ''}`);
  }
  check('10 which changes nothing in what’s saved of it', (await saved()) === kept);
  await vars({ width: '50', hole_x: '42' }); await t.edit(3); d = await data();
  check('10 opened, it’s the same', near(lineIn(d).start[0], 47, 1e-6) && near(ringIn(d).center[0], 42, 1e-6), say(made(d)));
  await vars({ width: '44', hole_x: '30' }); d = await data();
  check('10 and while it’s open', near(lineIn(d).start[0], 41, 1e-6) && near(ringIn(d).center[0], 30, 1e-6), say(made(d)));
  // Something else changed there, so it's saved: where the edge is and where the curves are go together.
  await key('c'); await click(12, 0, [0, 0]); await click(15, 0, [0, 0]); await key('Escape'); await key('Escape'); await finish();
  d = JSON.parse(await S(() => window.schmishape.documentText())).features.find((x) => x.id === 3).sketch;
  const edge = linked(d).find((e) => e.geometry?.type === 'line');
  check('10 saved, the edge and the line are from the same time', near(edge?.geometry.start[0], 44, 1e-6) && near(lineIn(d).start[0], 41, 1e-6), say(d.entities));
  await vars({ width: '60', hole_x: '40' }); d = await built();
  check('10 and it still follows on its side', near(lineIn(d)?.start[0], 57, 1e-6), `${say(made(d))} ${d.refused ?? ''}`);
});

await section('11', async () => {
  // Written as text beside an edge that has moved since the sketch was drawn, and a side that can't be kept.
  await plate(); await onTop();
  await key('l'); await click(53, -9, [0, 0]); await click(53, 8, [1, 0]); await key('Escape'); await key('Escape');
  await key('d'); await click(53, -2, [2, 1]); await click(60, 4, [1, 2]); await click(56, 11, [0, 0]); await type('3'); await key('Enter'); await finish();
  await vars({ width: '50', hole_x: '25' });
  const run = (name, input = {}) => S(async (name, input) => { const r = await window.schmishape.runTool(name, input); return r.content.map((c) => c.text ?? '').join('\n'); }, name, input);
  const stamp = async () => /stamp (?:is now |is )?(\S+?)\.?(?:\n|$|\. )/.exec(await run('text_read'))?.[1];
  let text = await run('text_read'), mine = text.split('\n').find((x) => /^\s*line .*\[5\d/.test(x)) ?? '';
  await run('text_write', { stamp: await stamp(), edits: [{ old: mine, new: `${mine}\n  circle 30: [20, 0], radius = 2` }] }); await settle(300);
  let d = await built();
  check('11 with a circle written into it, the line stays on its side', near(lineIn(d)?.start[0], 47, 1e-6), `${mine} ${say(d.entities)} ${d.refused ?? ''}`);
  // All of its curves drawn anew by where the edge is now: 5 outside it.
  text = await run('text_read'); mine = text.split('\n').find((x) => /^\s*line .*\[5\d/.test(x)) ?? ''; const ring = text.split('\n').find((x) => /^\s*circle #?30/.test(x)) ?? '';
  const wrote = await run('text_write', { stamp: await stamp(), edits: [{ old: mine, new: mine.replace(/\[5\d[^,]*,/g, '[53,') }, { old: ring, new: '' }] }); await settle(300);
  d = await built();
  check('11 drawn anew beside the edge as it is now, it’s on that side', near(lineIn(d)?.start[0], 53, 1e-6), `${mine} ${say(d.entities)} ${d.refused ?? ''} ${wrote.slice(0, 300)}`);
  // A circle held where it is, tangent to the edge from inside: past its middle that could only be met from outside.
  await plate();
  await t.mutate('feature_add', { name: 'Round', feature: { type: 'constrained_sketch', plane: { origin: [0, 0, 8] }, sketch: { format: 'coreshape-sketch', version: 1,
    entities: [{ id: 1, type: 'projected', from: { edge: { between: ['f2:end', 'f2:side.2'] } } }, { id: 2, type: 'circle', center: [55, 0], radius: 5 }],
    constraints: [{ id: 1, type: 'horizontal_distance', a: 'origin', b: '2.center', value: 55 }, { id: 2, type: 'tangent', a: '2', b: '1' }, { id: 3, type: 'radius', of: '2', value: 5 }] } } });
  const first = (await t.state()).failed; await vars({ width: '50', hole_x: '25' });
  const no = String((await t.state()).failed);
  check('11 where the side can’t be kept, it says so in words', !first && /^Round: /.test(no) && /stay on its side/.test(no) && !/arrangement|c\d /.test(no), `${first} ${no}`);
});

// The second lamp, built by someone who knew nothing: what was left over after the first.
/** Types a variable's value where the sidebar has it. */
const typed = async (name, value) => {
  await page.$eval(`[aria-label="Value of ${name}"]`, (e) => { e.focus(); e.select(); });
  await page.keyboard.type(value, { delay: 30 }); await page.keyboard.press('Enter'); await settle(700);
};
const dragged = async (from, to, steps = 14) => {
  const a = await at(...from), b = await at(...to);
  await page.mouse.move(a[0] + 2, a[1] - 2); await wait(60); await page.mouse.down();
  for (let i = 1; i <= steps; i++) { const k = i / steps; await page.mouse.move(a[0] + (b[0] - a[0]) * k + Math.sin(i * 2) * 3 * (1 - k), a[1] + (b[1] - a[1]) * k + Math.cos(i) * 3 * (1 - k)); await wait(20); }
  await page.mouse.up(); await settle(300);
};
/** Tries a variable's value under Preview values, and what's said of it then. */
const tried = async (name, value) => {
  await page.$eval(`[aria-label="Value to try for ${name}"]`, (e) => { e.focus(); e.select(); });
  await page.keyboard.type(value); await page.keyboard.press('Enter');
  await wait(100); await page.waitForFunction(() => !window.schmishape.preview.unfinished(), { timeout: 90000 }); await wait(250);
  return S(() => { const p = window.schmishape.preview.shown(); return { error: p?.error, studio: JSON.parse(JSON.stringify(p?.result?.part_studios?.[0] ?? null)), panel: document.querySelector('[data-testid=preview-panel]')?.textContent.replaceAll('\u00a0', ' ') ?? '' }; });
};

await section('12', async () => {
  const R = 9.2, area = (L) => 2 * R * L + Math.PI * R * R;
  await t.fresh(); await vars({ arm_length: '140', gap: '0.2' });
  const f = sketch([{ id: 1, type: 'arc', center: [0, 0], radius: 9, start: [0, 9], end: [0, -9] }, { id: 2, type: 'line', start: [0, -9], end: [140, -9] }, { id: 3, type: 'arc', center: [140, 0], radius: 9, start: [140, -9], end: [140, 9] }, { id: 4, type: 'line', start: [140, 9], end: [0, 9] }]);
  f.sketch.constraints = [['coincident', '1.center', 'origin'], ['coincident', '1.end', '2.start'], ['coincident', '2.end', '3.start'], ['coincident', '3.end', '4.start'], ['coincident', '4.end', '1.start'], ['tangent', '1', '2'], ['tangent', '2', '3'], ['tangent', '3', '4'], ['tangent', '4', '1'], ['horizontal', 'origin', '3.center']].map(([type, a, b], i) => ({ id: i + 1, type, a, b }));
  f.sketch.constraints.push({ id: 20, type: 'diameter', of: '1', value: 18 }, { id: 22, type: 'equal', a: '1', b: '3' }, { id: 21, type: 'horizontal_distance', a: 'origin', b: '3.center', value: 'arm_length' });
  await t.mutate('feature_add', { feature: f, name: 'Slot' });
  await t.mutate('feature_add', { feature: { type: 'extrude', sketch: 1, length: 8, mode: 'new_body' }, name: 'Arm' });
  await S(() => window.schmishape.view.renderer.camera.animateTo({ rot: window.schmishape.view.renderer.camera.viewRot('top') }, 0)); await settle(200); await t.fit();
  await t.clickWorld(30, -4, 8); await shift('S'); await settle(500);
  await key('o'); await click(60, 9, [1, 1]); const q = await at(60, 14); await page.mouse.move(...q); await wait(80); await t.clickAt(...q); await settle(300); await type('gap'); await key('Enter');
  let d = await data();
  const arcs = (d) => made(d).filter((e) => e.type === 'arc' && !e.construction), whole = (d) => arcs(d).length === 2 && arcs(d).every((e) => near(e.radius, R, 1e-6));
  check('12 the offset goes round the slot', whole(d), `${say(made(d))} ${await said()}`);
  await key('Escape'); await key('Escape'); await finish();
  await t.mutate('feature_add', { feature: { type: 'extrude', sketch: 3, start: 0, length: 1, mode: 'new_body' }, name: 'Cover' });
  const cover = () => S(async () => { const l = JSON.parse((await window.schmishape.engine.call('bodies_list', {})).text); return l.map((b) => b.volume).at(-1); });
  check('12 and closes an area', near(await cover(), area(140), 1e-3), `${await cover()} ${area(140)}`);
  for (const L of [120, 166, 82, 140]) {
    await typed('arm_length', String(L));
    const s = await t.state(), v = await cover();
    check(`12 with arm_length typed as ${L} it’s still outside and closed`, !s.failed && near(v, area(L), 1e-3) && s.features.length === 4, `${v} ${area(L)} ${s.failed} ${await said()}`);
  }
  await page.click('[data-testid=preview-own]'); await settle(300);
  await page.click('[data-testid=preview-add]'); await settle(200); await page.click('[data-pick="arm_length"]'); await settle(300);
  for (const L of [120, 166, 82]) {
    const x = await tried('arm_length', String(L)), p = x.studio?.parts?.find?.((p) => /f4/.test(p.body));
    check(`12 Preview values has it so with ${L}`, !x.error && !x.studio?.breaks && near(p?.volume?.[1], area(L), 1e-3), `${say(x.studio)} ${area(L)}`);
  }
  await page.click('[data-testid=preview-discard]'); await settle(300);
});

await section('13', async () => {
  // Two areas, one of them closed by a line that a variable lifts off the others.
  await t.fresh(); await vars({ lid: '8' });
  const f = sketch([...rect(1, 40, 0, 10, 10), { id: 5, type: 'line', start: [0, 0], end: [20, 0] }, { id: 6, type: 'line', start: [0, 0], end: [0, 10] }, { id: 7, type: 'line', start: [20, 0], end: [20, 10] }, { id: 8, type: 'line', start: [-5, 8], end: [25, 8] }]);
  f.sketch.constraints = [...f.sketch.constraints ?? [], ...['1.start', '5.start', '5.end', '6.end', '7.end'].map((what, i) => ({ id: 50 + i, type: 'fix', what, at: [[40, 0], [0, 0], [20, 0], [0, 10], [20, 10]][i] })), { id: 60, type: 'horizontal', a: '8' }, { id: 61, type: 'vertical_distance', a: 'origin', b: '8.start', value: 'lid' }];
  await t.mutate('feature_add', { feature: f, name: 'Tray' });
  await t.mutate('feature_add', { feature: { type: 'extrude', sketch: 1, length: 1, mode: 'new_body' }, name: 'Bottom' });
  const volume = async () => (await t.state()).volume, notes = () => S(() => window.schmishape.doc.steps.find((x) => x.id === 1)?.notes ?? []);
  check('13 it starts with both areas, and lines past the corners say nothing', near(await volume(), 260, 1e-3) && !(await notes()).length, `${await volume()} ${say(await notes())}`);
  await typed('lid', '9');
  check('13 nor does a change that leaves them closed', near(await volume(), 280, 1e-3) && !/closed any more/.test(await said()), `${await volume()} ${await said()}`);
  await page.click('[data-testid=preview-own]'); await settle(300);
  let x = await tried('lid', '12');
  check('13 Preview values says that the sketch would open', x.studio?.breaks?.length === 1 && /Tray/.test(x.studio.breaks[0].sketch) && /closed any more, so Bottom goes without/.test(x.studio.breaks[0].why) && /Tray isn’t closed/.test(x.panel), `${say(x.studio)} ${x.panel}`);
  await t.shot('opened-preview');
  x = await tried('lid', '5');
  check('13 and nothing of one that’s fine', !x.studio?.breaks && !/closed any more/.test(x.panel), `${say(x.studio)}`);
  await page.click('[data-testid=preview-discard]'); await settle(300);
  await typed('lid', '12');
  let told = await said();
  check('13 once it’s set, the app says which sketch opened and what goes without', /Tray: Its outline isn’t closed any more, so Bottom goes without that area/.test(told) && near(await volume(), 100, 1e-3), `${told} ${await volume()}`);
  check('13 and the sketch’s row keeps it', /closed any more/.test(say(await notes())) && !!(await page.$('[data-testid=feature-note]')), say(await notes()));
  await typed('lid', '13');
  check('13 as long as it’s open', /closed any more/.test(say(await notes())), say(await notes()));
  await typed('lid', '8');
  check('13 closed again, it’s gone', !(await notes()).length && near(await volume(), 260, 1e-3), `${say(await notes())} ${await volume()}`);

  // A line that never closed anything is nothing new, whatever is made from the sketch, or looked at in between.
  await t.fresh(); await vars({ wide: '40' });
  const g = sketch([...rect(1, 0, 0, 40, 10), { id: 5, type: 'line', start: [60, 0], end: [70, 5] }]);
  await t.mutate('feature_add', { feature: { type: 'solid', shape: 'box', dx: 'wide', dy: 5, dz: 5, at: { origin: [0, 40, 0], z: [0, 0, 1], x: [1, 0, 0] } }, name: 'Block' });
  await t.mutate('feature_add', { feature: g, name: 'Plate' });
  await t.mutate('feature_add', { feature: { type: 'extrude', sketch: 2, length: 2, mode: 'new_body' }, name: 'Sheet' });
  check('13 a stray line isn’t told of as its first feature is made', !(await t.state()).failed && !/Plate: Its outline/.test(await said()), await said());
  await t.edit(1); await settle(300); await key('Escape'); await settle(500);
  await typed('wide', '50');
  check('13 nor after an earlier dialog, nor with another value', !/Plate: Its outline/.test(await said()) && !(await S(() => window.schmishape.doc.steps.flatMap((x) => x.notes ?? []))).some((n) => /closed any more/.test(n)), await said());
});

await section('14', async () => {
  // The bell's outline: a neck, a spline that leaves it tangent, its third point measured and its fifth fixed.
  await start();
  await t.fit(); const P = [[14, 32.5], [19.7, 19], [33, 4], [43.3, -11], [50.5, -24], [55, -40]];
  await key('l'); await click(14, 42.5, [0, 0]); await click(14, 32.5, [0, 0]); await key('Escape'); await key('Escape');
  await key('s'); for (const p of P) await click(...p, [0, 0]); await key('Enter'); await key('Escape'); await key('Escape');
  let d = await data(); const id = d.entities.find((e) => e.type === 'spline')?.id, line = d.entities.find((e) => e.type === 'line')?.id;
  const spots = () => S((id) => { const s = window.schmishape.session(); return s.handles(s.entity(id)).map((h) => h.p); }, id);
  await S((line, id) => { const s = window.schmishape.session(); s.selection[1]([`${line}`, `${id}`]); s.addConstraint('tangent'); }, line, id); await settle(400);
  let now = await spots(); const off = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  check('14 made tangent, it still goes through its points', now.length === 6 && now.every((p, i) => off(p, P[i]) < 0.6), say(now));
  await S((id, line, p) => { const s = window.schmishape.session(); s.selection[1]([]); return s.change((d) => { d.constraints.push({ id: 901, type: 'fix', what: `${line}.start`, at: [14, 42.5] }, { id: 902, type: 'horizontal_distance', a: 'origin', b: `${id}.t2`, value: p[2][0] }, { id: 903, type: 'vertical_distance', a: 'origin', b: `${id}.t2`, value: p[2][1] }, { id: 904, type: 'fix', what: `${id}.t4`, at: p[4] }, { id: 905, type: 'fix', what: `${id}.end`, at: p[5] }, { id: 906, type: 'vertical', a: `${line}` }, { id: 907, type: 'distance', a: `${line}`, value: 10 }); }); }, id, line, now); await settle(300);
  const was = await spots();
  const slope = async () => { const e = (await data()).entities.find((x) => x.id === id); return Math.abs(e.points[1][0] - e.points[0][0]); };
  for (const [name, dx, dy] of [['a little out', 2.2, 0.4], ['further back', -3.5, 0], ['down', 0, -2]]) {
    const from = (await spots())[1]; await dragged(from, [was[1][0] + dx, was[1][1] + dy]);
    now = await spots();
    check(`14 the second point dragged ${name} is where it was let go`, off(now[1], [was[1][0] + dx, was[1][1] + dy]) < 0.6, say([now[1], was[1]]));
    check(`14 and the free fourth stays where it is`, off(now[3], was[3]) < 1e-3, `${off(now[3], was[3])}`);
    check(`14 with all that’s held held`, off(now[2], was[2]) < 1e-6 && off(now[4], was[4]) < 1e-6 && (await slope()) < 1e-6, `${say(now)} ${await slope()}`);
  }
  // Much further too: the start's own control point takes it all up, where the fourth went along by 12 and more.
  const spare = async () => { const e = (await data()).entities.find((x) => x.id === id); return e.points.length - e.through_at.length; };
  check('14 with a control point to spare for the tangent', (await spare()) === 1, `${await spare()}`);
  for (const dx of [4, 9, 14, -9]) {
    const from = (await spots())[1]; await dragged(from, [was[1][0] + dx, was[1][1]]); now = await spots();
    check(`14 dragged by ${dx}, only the second point moves`, off(now[1], [was[1][0] + dx, was[1][1]]) < 0.6 && [0, 2, 3, 4, 5].every((i) => off(now[i], was[i]) < 1e-3) && (await slope()) < 1e-6, `${say(now)} ${await slope()}`);
  }
  // Without the tangent the spare goes too, and the points stay. Undo brings both back, and redo takes them again.
  const before = say((await data()).entities.find((e) => e.id === id)), at = await spots(), stays = async () => (await spots()).every((p, i) => off(p, at[i]) < 1e-3);
  await S(() => { const s = window.schmishape.session(); return s.change((d) => { d.constraints = d.constraints.filter((c) => c.type !== 'tangent'); }); }); await settle(400);
  check('14 with the tangent off, the spare is gone and the points stay', (await spare()) === 0 && (await stays()), `${await spare()} ${say(await spots())}`);
  await ctrl('z'); await settle(400);
  check('14 undo has it as it was', say((await data()).entities.find((e) => e.id === id)) === before);
  await S((line, id) => { const s = window.schmishape.session(); s.selection[1]([`${line}`, `${id}`]); s.addConstraint('horizontal'); s.selection[1]([]); }, line, id); await settle(300);
  await key('l'); await click(55, -40, [0, 0]); await click(55, -52, [0, 0]); await key('Escape'); await key('Escape');
  const last = (await data()).entities.filter((e) => e.type === 'line').at(-1).id, still = await spots();
  await S((line, id) => { const s = window.schmishape.session(); s.selection[1]([`${line}`, `${id}`]); s.addConstraint('tangent'); }, last, id); await settle(400);
  now = await spots();
  check('14 tangent at its other end as well, every point stays', (await spare()) === 2 && now.every((p, i) => off(p, still[i]) < 1e-3), `${await spare()} ${say([now, still])}`);
  // Held at every point, with a tangent at both ends, nothing's left over: the ends' own control points aren't counted.
  const dof = () => S(() => window.schmishape.session().analysis[0]());
  check('14 with the points free, what’s free is named by the curve’s points', (await dof()).dof > 0, say(await dof()));
  await S((id, last) => { const s = window.schmishape.session(), H = s.handles(s.entity(id)).map((h) => h.p); return s.change((d) => { d.constraints = d.constraints.filter((c) => c.id < 902 || c.id > 906); H.forEach((p, i) => i && d.constraints.push({ id: 920 + i, type: 'fix', what: i === 5 ? `${id}.end` : `${id}.t${i}`, at: [...p] })); d.constraints.push({ id: 930, type: 'distance', a: `${last}`, value: 12 }); }); }, id, last); await settle(400);
  check('14 held at every point, it reads fully defined', (await dof()).dof === 0 && !(await dof()).free.length && /Fully defined/.test(await S(() => document.body.textContent)), say(await dof()));
  await t.shot('bell-spline'); await finish();
});

await section('15', async () => {
  await arm(); await onTop();
  // The upper edge runs from -15 to 85 and is level at 15.
  await key('l'); let p = await at(35, 15); await page.mouse.move(p[0] - 14, p[1] + 9); await wait(80); await page.mouse.move(p[0] + 3, p[1] + 2); await wait(120);
  const snap = await S(() => window.schmishape.session().snap);
  check('15 near its middle, a part’s edge offers it', /^pe\d+$/.test(snap?.mid ?? '') && near(snap.p[0], 35, 1e-6) && near(snap.p[1], 15, 1e-6), say(snap));
  await t.clickAt(p[0] + 3, p[1] + 2); await settle(200); await click(35, 2, [0, 0]); await key('Escape'); await key('Escape');
  let d = await data(), mid = d.constraints.find((c) => c.type === 'midpoint'), l = made(d).find((e) => e.type === 'line');
  check('15 what’s drawn there is held in the middle', !!mid && linked(d).some((e) => String(e.id) === mid.line) && near(l?.start[0], 35, 1e-6) && near(l?.start[1], 15, 1e-6), say(d));
  p = await at(50, 15); await key('l'); await page.mouse.move(p[0] + 8, p[1] + 5); await wait(60); await page.mouse.move(p[0] + 1, p[1] + 2); await wait(120);
  check('15 elsewhere it’s only on the edge', await S(() => { const n = window.schmishape.session().snap; return !n.mid && !!(n.edge || n.ref); }), say(await S(() => window.schmishape.session().snap)));
  await key('Escape'); await finish();
});

await section('16', async () => {
  await start();
  await key('e'); if ((await tool()) !== 'ellipse') await S(() => window.schmishape.session().setTool('ellipse'));
  await click(20, 0, [0, 0]); await click(32, 0, [0, 0]); await click(20, 6, [0, 0]); await key('Escape'); await key('Escape');
  await S(() => window.schmishape.session().toggleConstruction()); await key('l'); await click(0, -15, [0, 0]); await click(0, 15, [0, 0]); await key('Escape'); await key('Escape');
  let d = await data(); const oval = d.entities.find((e) => e.type === 'ellipse'), axis = d.entities.find((e) => e.type === 'line');
  check('16 the mirror line is construction, and the toggle still on', axis?.construction === true && !oval?.construction && (await S(() => window.schmishape.session().constructing[0]())), say(d.entities));
  await S((id) => { const s = window.schmishape.session(); s.selection[1]([`${id}`]); s.setTool('mirror'); }, oval.id); await settle(200);
  await click(0, 8, [1, 0]); await settle(300); d = await data();
  const ovals = d.entities.filter((e) => e.type === 'ellipse');
  check('16 the copy is as its original is, not dashed', ovals.length === 2 && ovals.every((e) => !e.construction), `${await tool()} ${say(d.entities)}`);
  await key('Escape'); await finish();
  await t.mutate('feature_add', { feature: { type: 'extrude', sketch: 1, length: 1, mode: 'new_body' }, name: 'Pads' });
  check('16 and an extrude takes both', (await S(() => window.schmishape.mesh().parts.length)) === 2);
});

await section('17', async () => {
  // A circle on the arm's round hole, whose edge is used, crossed by a line.
  await arm(); await onTop();
  await key('u'); await click(65, 0, [0, 0]); await key('Escape'); await key('Escape');
  await S(() => window.schmishape.session().change((d) => { d.entities.push({ id: 100, type: 'circle', center: [60, 0], radius: 5 }, { id: 101, type: 'line', start: [50, 1], end: [70, 1] }); })); await settle(200);
  let d = await data(); const rim = linked(d)[0]?.id;
  check('17 a circle lies on a used edge', linked(d).length === 1 && drawn(linked(d)[0]).type === 'circle', say(d.entities));
  await key('t'); if ((await tool()) !== 'trim') await S(() => window.schmishape.session().setTool('trim'));
  await click(60, 5, [1, 1]); await settle(200); d = await data();
  const cut = d.entities.find((e) => e.id === 100);
  check('17 the first click trims the circle that was drawn', cut?.type === 'arc' && linked(d).some((e) => e.id === rim) && d.entities.some((e) => e.id === 101), say(d.entities));
  await key('Escape'); await finish();
});

await section('18', async () => {
  // A drum with slots all round: seen from the front, those behind lie right over those in front.
  await t.fresh();
  await t.mutate('feature_add', { feature: { type: 'solid', shape: 'cylinder', radius: 20, height: 40 }, name: 'Drum' });
  const slot = { ...sketch([{ id: 1, type: 'ellipse', center: [6, 20], major: [6, 32], minor: 4 }], { origin: [0, 0, 0], x: [1, 0, 0], z: [0, -1, 0] }) };
  await t.mutate('feature_add', { feature: slot, name: 'Slot' });
  await t.mutate('feature_add', { feature: { type: 'extrude', sketch: 2, start: -50, length: 100, mode: 'remove' }, name: 'Slots' });
  // A curve drawn on Front, past the drum's middle.
  await t.mutate('feature_add', { feature: sketch([{ id: 1, type: 'line', start: [-15, 5], end: [-3, 30] }], { origin: [0, 0, 0], x: [1, 0, 0], z: [0, -1, 0] }), name: 'Guide' });
  await S(() => window.schmishape.view.renderer.camera.animateTo({ rot: window.schmishape.view.renderer.camera.viewRot('front') }, 0)); await settle(200); await t.fit();
  await S(() => [...document.querySelectorAll('[data-plane]')].find((e) => /Front/.test(e.textContent)).click()); await settle(300); await shift('S'); await settle(700);
  check('18 a sketch on Front', await S(() => !!window.schmishape.session()));
  await key('u'); if ((await tool()) !== 'use') await S(() => window.schmishape.session().useSelection());
  await click(-9, 17.5, [1, 0]);
{ const [x, y] = await at(-9, 17.5); await page.mouse.move(x - 5, y + 4); await page.mouse.move(x + 1, y); await settle(150); }
  check('18 a curve of another sketch lights up under the pointer', say(await S(() => window.schmishape.session().partHover)) === '["sk4e1"]', say(await S(() => window.schmishape.session().partHover)));
  await click(-9, 17.5, [1, 0]); await settle(500);
  let d = await data(), one = d.entities[0];
  check('18 a click brings it in, and the face behind it is left alone', d.entities.length === 1 && say(one.from) === '{"sketch":4,"entity":1}' && one.construction === false && Math.hypot(drawn(one).start[0] + 15, drawn(one).start[1] - 5) < 1e-6 && Math.hypot(drawn(one).end[0] + 3, drawn(one).end[1] - 30) < 1e-6, `${say(d.entities)} ${await said()}`);
  await click(-9, 17.5, [1, 0]); await settle(300);
  check('18 a second click doesn’t bring it in twice', (await data()).entities.length === 1);
  await click(-15, 32, [0, 0]); await settle(500); d = await data();
  // Both rims and the near slot's four quarters; the far slot's four are right behind those.
  const L = linked(d).filter((e) => e.from.edge);
  check('18 a face’s edges come in once each, and not those right behind others', L.length === 6 && L.filter((e) => drawn(e).type === 'spline').length === 4, say(L.map((e) => [e.from, drawn(e).type])));
  await key('Escape'); await finish();
});

await section('19', async () => {
  // A circle, a line and a point on Top, brought into a sketch on a plane at 60 degrees to it, seen square on.
  await t.fresh();
  const base = sketch([{ id: 1, type: 'circle', center: [0, 0], radius: 10 }, { id: 2, type: 'line', start: [-30, -20], end: [30, -20] }, { id: 3, type: 'point', at: [22, 12] }]);
  base.sketch.constraints = [{ id: 1, type: 'coincident', a: '1.center', b: 'origin' }, { id: 2, type: 'radius', of: '1', value: 10 }];
  await t.mutate('feature_add', { feature: base, name: 'Base' });
  const c = Math.cos(Math.PI / 3), s = Math.sin(Math.PI / 3), plane = { origin: [0, 0, 0], x: [1, 0, 0], z: [0, -s, c] };
  await t.mutate('feature_add', { feature: sketch([{ id: 1, type: 'point', at: [0, 30] }], plane), name: 'Slanted' });
  await t.edit(2); await settle(800); await t.fit();
  await S(() => window.schmishape.session().useSelection()); await settle(200);
  const clickAt = async (...p) => { const [x, y] = await t.toScreen(...p); await page.mouse.move(x - 5, y + 4); await t.clickAt(x + 1, y); await settle(500); }, on = (p, q) => !!p && Math.hypot(p[0] - q[0], p[1] - q[1]) < 1e-3;
  await clickAt(10 * Math.cos(0.6), 10 * Math.sin(0.6), 0);
  let d = await data(); const E = () => linked(d).map(drawn);
  check('19 a circle comes into a slanted sketch as an ellipse', E().length === 1 && E()[0].type === 'ellipse' && Math.abs(E()[0].minor - 5) < 1e-6 && Math.abs(Math.hypot(...E()[0].major.map((v, i) => v - E()[0].center[i])) - 10) < 1e-6, `${say(d.entities)} ${await said()}`);
  await clickAt(-12, -20, 0); await clickAt(22, 12, 0); d = await data();
  check('19 a line and a point do too', E().length === 3 && on(E()[1].start, [-30, -10]) && on(E()[1].end, [30, -10]) && on(E()[2].at, [22, 6]), say(d.entities));
  const line = E()[1].id, dot = E()[2].id;
  await S((line, dot) => { const x = window.schmishape.session(); return x.change((d) => { d.constraints.push({ id: 50, type: 'vertical_distance', a: `${line}.start`, b: '1', value: 40 }, { id: 51, type: 'vertical', a: `${dot}`, b: '1' }); }); }, line, dot); await settle(500);
  d = await data();
  check('19 dimensions and constraints hold on to them', on(d.entities.find((e) => e.id === 1).at, [22, 30]), say(d.entities[0]));
  await key('Escape'); await key('Escape'); await S(() => window.schmishape.finishSketch()); await settle(800);
  // The first sketch changes, and the second goes along.
  const entities = () => S(() => JSON.parse(JSON.stringify(window.schmishape.doc.features.find((f) => f.name === 'Slanted').sketch.entities)));
  const edit = async (change) => { const f = await S(() => JSON.parse(JSON.stringify(window.schmishape.doc.features.find((x) => x.name === 'Base')))); change(f); const { id, name, ...feature } = f; await t.mutate('feature_edit', { id, feature }); await settle(500); };
  await edit((f) => { f.sketch.constraints[1].value = 14; f.sketch.entities[1] = { ...f.sketch.entities[1], start: [-30, -24], end: [30, -24] }; });
  await t.edit(2); await settle(800); d = await data();
  check('19 all of it follows the first sketch', E()[0]?.type === 'ellipse' && Math.abs(E()[0].minor - 7) < 1e-6 && on(E()[1].start, [-30, -12]) && on(d.entities.find((e) => e.id === 1).at, [22, 28]), say(d.entities));
  await S(() => window.schmishape.finishSketch()); await settle(500);
  await page.$eval('[data-feature="1"]', (e) => e.click()); await settle(200); await page.keyboard.press('Delete'); await settle(500);
  check('19 the first can’t be deleted while the second uses it, in words', (await S(() => window.schmishape.doc.features.length)) === 2 && /Base can.t be deleted while Slanted uses it/.test(await said()), await said());
  const off = async (suppressed) => { await t.mutate('feature_suppress', { id: 1, suppressed }); await settle(500); };
  await off(true);
  const failed = await S(() => window.schmishape.doc.failed ?? '');
  check('19 with the first suppressed, the second says so without numbers or brackets', /uses a curve of Base, which is suppressed/.test(failed) && !/\{|entity|f1/.test(failed), failed);
  await off(false);
  check('19 turned on again, it’s back', !(await S(() => window.schmishape.doc.failed)) && (await entities()).length === 4, `${await S(() => window.schmishape.doc.failed)} ${say(await entities())}`);
  await edit((f) => { f.sketch.entities = f.sketch.entities.filter((e) => e.id !== 2); });
  const gone = await S(() => window.schmishape.doc.failed ?? '');
  check('19 a curve that’s gone is told in words', /a curve of Base that this sketch uses isn.t there any more/.test(gone) && !/\{|entity/.test(gone), gone);
  // A sketch of plain shapes, as an agent or a file may have, has no curves to use.
  await t.fresh();
  await t.mutate('feature_add', { feature: { type: 'sketch', plane: { origin: [0, 0, 0] }, regions: [{ outer: { type: 'circle', r: 5 } }] }, name: 'Shapes' }).catch(() => {});
  const plain = await S(() => window.schmishape.doc.features.length);
  const refused = await t.mutate('feature_add', { feature: sketch([{ id: 1, type: 'projected', from: { sketch: 1, entity: 1 } }]), name: 'On it' }).then(() => '', (e) => e.message);
  const none = refused || (await S(() => window.schmishape.doc.failed ?? ''));
  check('19 one of plain shapes is told in words', plain === 1 && /Shapes wasn.t drawn, so it has no curves/.test(none) && !/\{|entity/.test(none), `${plain} ${none}`);
  await finish();
});

await section('20', async () => {
  // Offset and trim on curves of another sketch, that sketch moved below its user, and the whole studio copied.
  await t.fresh();
  await fromTop();
  await t.mutate('feature_add', { feature: sketch([{ id: 1, type: 'circle', center: [0, 0], radius: 15 }]), name: 'Ring' });
  await t.mutate('feature_add', { feature: sketch([]), name: 'User' });
  await t.edit(2); await t.fit();
  await key('u'); if ((await tool()) !== 'use') await S(() => window.schmishape.session().useSelection());
  await click(15 * Math.cos(2), 15 * Math.sin(2), [1, 0]); await key('Escape'); await key('Escape');
  let d = await data(); const ring = linked(d)[0]?.id;
  check('20 a circle of another sketch is brought in', drawn(linked(d)[0] ?? {}).radius === 15 && d.entities.length === 1, `${say(d.entities)} ${await said()}`);
  await key('o'); await click(15, 0, [1, 0]); await click(20, 0, [0, 0]); await type('4'); await key('Enter'); await key('Escape'); await key('Escape'); d = await data();
  const outer = made(d).find((e) => e.type === 'circle');
  check('20 Offset takes it', !!outer && near(outer.radius, 19) && linked(d).length === 1, `${say(d.entities)} ${await said()}`);
  await key('l'); await click(-30, 5, [0, 0]); await click(30, 5, [0, 0]); await key('Escape'); await key('Escape');
  const lineOf = async () => made(await data()).filter((e) => e.type === 'line');
  await key('t'); if ((await tool()) !== 'trim') await S(() => window.schmishape.session().setTool('trim'));
  await click(0, 5, [1, 1]); await settle(300);
  const x = Math.sqrt(200), pieces = await lineOf();
  check('20 a line is trimmed where it meets it', pieces.length === 2 && pieces.every((l) => [l.start, l.end].some((p) => near(Math.abs(p[0]), x, 0.01))), say(pieces));
  await click(15 * Math.cos(-1.5), 15 * Math.sin(-1.5), [1, 0]); await settle(300);
  check('20 trimmed itself it goes as a whole, as a used edge does', !linked(await data()).length && (await lineOf()).length === 2, say((await data()).entities));
  await ctrl('z'); await settle(400);
  check('20 and undo brings it back', linked(await data()).length === 1, say((await data()).entities));
  await S(() => window.schmishape.session().setTool('select')); await finish(); await settle(600);
  // It follows with all that was made of it.
  const resize = async (radius) => { const f = await S(() => JSON.parse(JSON.stringify(window.schmishape.doc.features.find((x) => x.name === 'Ring')))); const { id, name, ...feature } = f; feature.sketch.entities[0].radius = radius; await t.mutate('feature_edit', { id, feature }); await settle(600); };
  await resize(18); await t.edit(2); d = await data();
  check('20 the offset and the trimmed line follow the first sketch', near(made(d).find((e) => e.type === 'circle')?.radius, 22, 1e-2), say(d.entities));
  await finish(); await settle(400);
  // Dragged in the list, or by Claude, the first doesn't go below its user.
  const order = () => S(() => window.schmishape.doc.features.map((f) => f.name).join());
  const row = (id) => page.$eval(`[data-feature="${id}"]`, (e) => { const b = e.getBoundingClientRect(); return [b.x + 60, b.y + b.height / 2, b.height]; });
  const [x1, y1] = await row(1), [, y2, h] = await row(2);
  await page.mouse.move(x1, y1); await page.mouse.down(); await page.mouse.move(x1 + 3, y1 + 9, { steps: 3 }); await page.mouse.move(x1 + 2, y2 + h / 2 + 3, { steps: 8 }); await wait(100); await page.mouse.up(); await settle(600);
  check('20 dragged below its user in the list, it goes back, and says why by name', (await order()) === 'Ring,User' && /Ring can’t go below User, which uses it/.test(await said()), `${await order()} ${await said()}`);
  // The studio's copy has both, and its second follows its own first.
  await S(() => { const T = window.schmishape.tabs; return T.duplicateTab(T.activeTabId()); }); await settle(1500);
  await resize(12); await t.edit(2); d = await data();
  check('20 in a copy of the studio the second follows the copy’s first', near(drawn(linked(d)[0]).radius, 12) && (await S(() => window.schmishape.tabs.activeTabId())) !== 't1', say(d.entities));
  await finish(); await settle(400);
  await S(() => window.schmishape.tabs.activateTab('t1')); await settle(1500); await t.edit(2); d = await data();
  check('20 and the first studio is as it was', near(drawn(linked(d)[0]).radius, 18), say(d.entities));
  await finish();
});

await section('21', async () => {
  // Short splines: two, three and four points, tangent to a line at either end, turned a good way, and every point stays.
  // The line is turned from outside the sketch, by a variable, so the kernel alone has to bring the spline along.
  await t.fresh(); await fromTop();
  // Esc pressed on at once, before the kernel has answered for the first curve: the sketch stays open, with the curve in it.
  await start(); await S(() => window.schmishape.session().setTool('spline')); await click(0, 0, [0, 0]); await click(30, 10, [0, 0]);
  await S(() => { for (const key of ['Enter', 'Escape', 'Escape', 'Escape', 'Escape']) window.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })); }); await settle(500);
  check('21 Esc right after the first curve leaves the sketch open', await S(() => window.schmishape.session()?.data.entities.length === 1));
  await start(); await key('Escape'); await key('Escape');
  check('21 and still closes an empty one', await S(() => !window.schmishape.session()));
  const SHAPES = [[[0, 0], [30, 10]], [[0, 0], [12, 14], [40, 6]], [[0, 0], [28, 14], [40, 6]], [[0, 0], [10, 12], [24, -4], [40, 8]], [[0, 0], [18, 12], [34, -4], [40, 8]]];
  for (const P of SHAPES) for (const end of [0, 1]) {
    await start(); await vars({ turn: '0' }); await S(() => window.schmishape.session().setTool('spline'));
    for (const p of P) await click(...p, [0, 0]); await key('Enter'); await key('Escape'); await key('Escape');
    const open = await S((n) => window.schmishape.session()?.data.entities.find((x) => x.type === 'spline')?.through_at?.length === n, P.length);
    if (!open) { check(`21 ${P.length} points by ${P[1]} drawn`, false, await said()); continue; }
    const w = await S(async (end) => {
      const s = window.schmishape.session(), e = s.data.entities.find((x) => x.type === 'spline'), n = e.points.length, [a, b] = end ? [e.points[n - 2], e.points[n - 1]] : [e.points[1], e.points[0]], w = Math.atan2(b[1] - a[1], b[0] - a[0]), to = [b[0] + 12 * Math.cos(w), b[1] + 12 * Math.sin(w)], id = `${e.id}`;
      const pins = s.handles(e).map((h, i) => ({ id: 910 + i, type: 'fix', what: `${id}.t${i}`, at: [...h.p] })), across = `${b[0]} + 12 * cos(${(w * 180) / Math.PI} + turn)`, up = `${b[1]} + 12 * sin(${(w * 180) / Math.PI} + turn)`;
      await s.change((d) => { d.entities.push({ id: 90, type: 'line', start: [...b], end: to }); d.constraints.push(...pins, { id: 900, type: 'coincident', a: '90.start', b: `${id}.${end ? 'end' : 'start'}` }, { id: 901, type: 'horizontal_distance', a: 'origin', b: '90.end', value: across }, { id: 902, type: 'vertical_distance', a: 'origin', b: '90.end', value: up }); });
      await s.change((d) => { d.constraints.push({ id: 903, type: 'tangent', a: id, b: '90' }); });
      return w;
    }, end); await settle(200); await finish(); await settle(300);
    for (const turn of [-40, 40]) {
      await vars({ turn: `${turn}` });
      const failed = await S(() => window.schmishape.doc.failed);
      await t.edit(1); const d = await data(), e = d.entities.find((x) => x.type === 'spline'), spots = await S((id) => { const s = window.schmishape.session(); return s.handles(s.entity(id)).map((h) => h.p); }, e.id); await finish();
      const got = { failed, e, held: d.constraints.some((c) => c.type === 'tangent') }, off = Math.max(...spots.map((p, i) => Math.hypot(p[0] - P[i][0], p[1] - P[i][1])));
      const n = got.e.points.length, [a, b] = end ? [got.e.points[n - 2], got.e.points[n - 1]] : [got.e.points[1], got.e.points[0]], g = Math.atan2(b[1] - a[1], b[0] - a[0]) - w - (turn * Math.PI) / 180;
      check(`21 ${P.length} points by ${P[1]}, tangent at its ${end ? 'end' : 'start'}, the line turned by ${turn}`, !got.failed && got.held && got.e.points.length === got.e.through_at.length + 1 && Math.abs(Math.sin(g)) < 1e-6 && off < 0.2, `${got.failed} ${say({ off, angle: g, held: got.held, points: n })}`);
    }
  }
});

await t.done();
