// What went wrong in sketches when the desk lamp was built by hand a third time: a circle trimmed between two tangent
// lines that came apart, ends that touch a curve, small shapes begun on a point, a level line beside a part's edge, boxes
// from right to left, Concentric with an arc whose own center is beside the origin, and drags that move nothing.
// Everything is done with the mouse and the keyboard, some pixels off, as a hand does it. ONLY=1,4 runs those alone.
// Usage: node scripts/smoke-lamp3-sketch.mjs <url> <screenshot folder>
import { open, sketch, rect } from './harness.mjs';
const t = await open('lamp3-sketch');
const { page, check, settle, wait } = t;
const S = (f, ...a) => page.evaluate(f, ...a);
const at = (x, y) => S((x, y) => { const s = window.schmishape.session(), b = document.querySelector('[data-testid=viewport]').getBoundingClientRect(), p = s.screen([x, y]); return [p[0] + b.left, p[1] + b.top]; }, x, y);
// Held on to in the page, as Chrome can otherwise clear the promise away before it's kept.
const data = () => S(() => (window.__held = (async () => { const s = window.schmishape.session(); return JSON.parse(JSON.stringify(await s.settled())); })()));
/** A click a few pixels off, as a hand makes it. */
const click = async (x, y, off = [2, -1], options) => { const p = await at(x, y); await page.mouse.move(p[0] + off[0] - 6, p[1] + off[1] + 5); await wait(20); await t.clickAt(p[0] + off[0], p[1] + off[1], options); await settle(120); };
const drag = async (from, to) => { await page.mouse.move(...from); await page.mouse.down(); await page.mouse.move(from[0] + (to[0] - from[0]) / 3, from[1] + (to[1] - from[1]) / 3, { steps: 3 }); await page.mouse.move(...to, { steps: 8 }); await wait(150); };
const pull = async (from, to) => { await drag(from, to); await page.mouse.up(); await settle(300); };
const fromTop = async (halfH = 40) => { await S((halfH) => { const c = window.schmishape.view.renderer.camera; c.animateTo({ target: [0, 0, 0], rot: c.viewRot('top'), halfH }, 0); }, halfH); await settle(200); };
const key = async (k) => { await page.keyboard.press(k); await settle(200); };
const shift = async (k) => { await page.keyboard.down('Shift'); await page.keyboard.press(k); await page.keyboard.up('Shift'); await settle(200); };
const ctrl = async (k) => { await page.keyboard.down('Control'); await page.keyboard.press(k); await page.keyboard.up('Control'); await settle(200); };
const type = async (text) => { await page.keyboard.type(text, { delay: 50 }); await settle(150); };
const use = async (name) => { await S((name) => window.schmishape.session().setTool(name), name); await settle(100); };
const px = () => S(() => window.schmishape.session().camera.worldPerPixel);
const said = () => S(() => [...document.querySelectorAll('[data-testid=toast], .toast')].map((e) => e.textContent).join(' | '));
const hush = () => S(() => window.schmishape.session()?.setTool('select')).then(() => wait(100));
const freedoms = () => S(() => window.schmishape.session().analysis[0]().dof);
const areas = () => S(() => window.schmishape.session().regions.length);
const picked = () => S(() => window.schmishape.session().selection[0]());
const finish = async () => { await S(() => window.schmishape.finishSketch()); await settle(400); };
const say = (x) => JSON.stringify(x, (_, v) => (typeof v === 'number' ? +v.toPrecision(5) : v));
const near = (a, b, tol = 1e-3) => Math.abs(a - b) < tol;
const apart = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]);
const section = async (name, run) => { if (process.env.ONLY && !process.env.ONLY.split(',').includes(name)) return; console.log(name); await run(); };
const last = (d, type) => d.entities.filter((e) => e.type === type).at(-1);
const start = async (halfH) => { await t.fresh(); await page.$eval('[data-command="sketch"]', (e) => e.click()); await wait(100); await page.$eval('[data-plane="1"]', (e) => e.click()); await settle(500); await fromTop(halfH); };
const done = async () => { await key('Escape'); await key('Escape'); };
/** How far the arc's ends are from the nearest ends of the lines. */
const gaps = (d) => { const a = last(d, 'arc'), ends = d.entities.filter((e) => e.type === 'line').flatMap((e) => [e.start, e.end]); return a ? [a.start, a.end].map((p) => Math.min(...ends.map((q) => apart(p, q)))) : [Infinity]; };

/** The tester's outline: a circle Ø16, and three lines round from its top to its bottom. */
const tab = async (more = 1.5) => {
  await start();
  await key('c'); await click(-20, -15); await click(-12, -15); await type('16'); await key('Enter'); await done();
  const c = last(await data(), 'circle'), [x, y] = c.center;
  await key('l'); await click(x, y + 8, [2, 2]); await click(15, y + 8, [1, 2]); await click(15, y - 8 - more, [1, 0]); await click(x, y - 8, [2, 2]); await done();
  return c;
};

await section('1', async () => {
  const c = await tab(), [x, y] = c.center, free = await freedoms();
  await key('m'); await click(x + 8, y, [1, 1]); await done();
  let d = await data();
  check('1 trimming the circle between its two tangent lines frees nothing', free === 4 && (await freedoms()) === 4, `${free} ${await freedoms()} ${say(d.constraints)}`);
  check('1 the arc’s ends are the lines’ ends', Math.max(...gaps(d)) < 1e-7 && (await areas()) === 1, say(gaps(d)));
  const a = last(d, 'arc'), grip = await at(a.center[0] - 8, a.center[1]);
  await pull(grip, [grip[0] - 4, grip[1] + 40]); await done();
  d = await data();
  check('1 and still are once the arc is dragged', Math.abs(last(d, 'arc').center[1] - a.center[1]) > 1 && Math.max(...gaps(d)) < 1e-7 && (await areas()) === 1, `${say(gaps(d))} ${say(last(d, 'arc'))}`);
  await t.shot('1-dragged');
  await finish();
  await t.mutate('feature_add', { feature: { type: 'extrude', sketch: 1, length: 5, mode: 'new_body' }, name: 'Tab' });
  const s = await t.state();
  check('1 and it makes a solid', !s.failed && s.volume > 1000, `${s.failed} ${s.volume}`);

  // Lines that end on the circle anywhere, not only where they touch it, and a line cut at a circle that's trimmed after.
  await start(); await key('c'); await click(-20, 0); await click(-10, 0, [0, 0]); await done();
  const r = last(await data(), 'circle');
  const spot = (deg) => [r.center[0] + r.radius * Math.cos((deg * Math.PI) / 180), r.center[1] + r.radius * Math.sin((deg * Math.PI) / 180)];
  await key('l'); await click(...spot(35), [1, 1]); await click(20, 14); await click(22, -12); await click(...spot(-40), [1, 1]); await done();
  const before = await freedoms();
  await key('m'); await click(...spot(0), [1, 1]); await done();
  d = await data();
  check('1 a circle cut where two lines end on it at a slant stays joined to both', Math.max(...gaps(d)) < 1e-7 && (await freedoms()) === before && (await areas()) === 1, `${say(gaps(d))} ${before} ${await freedoms()}`);

  await start(); await key('c'); await click(-20, 0); await click(-10, 0, [0, 0]); await done();
  const q = last(await data(), 'circle'), up = q.center[1] + q.radius * 0.5;
  await key('l'); await click(q.center[0] - 3, up, [0, 0]); await click(25, up, [0, 0]); await click(25, up - 9, [0, 0]); await click(q.center[0] - 3, up - 9, [0, 0]); await done();
  await key('m'); await click(q.center[0], up, [1, 1]); await click(q.center[0], up - 9, [1, 1]); await click(q.center[0] + q.radius, up - 4.5, [1, 0]); await done();
  d = await data();
  check('1 lines cut at a circle and then the circle cut at them are joined', d.entities.some((e) => e.type === 'arc') && Math.max(...gaps(d)) < 1e-7 && d.constraints.filter((k) => k.type === 'coincident' && [k.a, k.b].every((v) => /\.(start|end)$/.test(v))).length === 4, `${say(gaps(d))} ${say(d.constraints)}`);

  // The same for an ellipse, and for a piece out of the middle of an arc, which leaves two.
  for (const [name, curve, left] of [['an ellipse', { type: 'ellipse', center: [-15, 0], major: [-1, 0], minor: 9 }, 1], ['the middle of an arc', { type: 'arc', center: [-15, 0], radius: 12, start: [-15, -12], end: [-15, 12] }, 2]]) {
    await start();
    await S((curve) => { const s = window.schmishape.session(); return s.change((d) => { d.entities.push({ id: s.nextEntity++, ...curve }); }); }, curve); await settle(200);
    const onIt = (deg) => { const r = (deg * Math.PI) / 180; return curve.type === 'arc' ? [-15 + 12 * Math.cos(r), 12 * Math.sin(r)] : [-15 + 14 * Math.cos(r), 9 * Math.sin(r)]; };
    await S(() => { const s = window.schmishape.session(); s.setTool('line'); });
    await click(...onIt(40), [1, 1]); await click(20, 14); await click(22, -12); await click(...onIt(-35), [1, 1]); await done();
    const was = await freedoms();
    await key('m'); await click(...onIt(5), [1, 0]); await done();
    const e = await data(), arcs = e.entities.filter((x) => x.type !== 'line'), lines = e.entities.filter((x) => x.type === 'line').flatMap((x) => [x.start, x.end]), met = arcs.flatMap((x) => [x.start, x.end]).filter((p) => p && lines.some((q) => apart(p, q) < 1e-7)).length;
    check(`1 ${name} trimmed between two lines that end on it stays joined to both`, arcs.length === left && met === 2 && e.constraints.filter((k) => k.type === 'coincident' && [k.a, k.b].every((v) => /\.(start|end)$/.test(v))).length === 4 && (await freedoms()) <= was, `${met} ${was} ${await freedoms()} ${say(e)}`);
  }

  // An end that only lies there, with snapping off, isn't joined to anything: nobody said so.
  await start(); await key('c'); await click(-20, 0); await click(-10, 0, [0, 0]); await done();
  const w = last(await data(), 'circle');
  await page.keyboard.down('Shift'); await key('l'); await S(() => window.schmishape.session().setTool('line'));
  for (const p of [[w.center[0], 4], [20, 4]]) { const [a1, b1] = await at(...p); await page.mouse.move(a1, b1); await t.clickAt(a1, b1); await settle(120); }
  await page.keyboard.up('Shift'); await done();
  await page.keyboard.down('Shift'); await S(() => window.schmishape.session().setTool('line'));
  for (const p of [[w.center[0], -4], [20, -4]]) { const [a1, b1] = await at(...p); await page.mouse.move(a1, b1); await t.clickAt(a1, b1); await settle(120); }
  await page.keyboard.up('Shift'); await done();
  await key('m'); await click(w.center[0] + w.radius, 0, [1, 0]); await done();
  d = await data();
  check('1 a line that runs on into the circle isn’t joined at its end', d.entities.some((e) => e.type === 'arc') && !d.constraints.some((k) => k.type === 'coincident' && [k.a, k.b].every((v) => /\.(start|end)$/.test(v))), say(d.constraints));
});

/** The same outline as the app left it until now: the arc's ends held on the lines, and the lines' on the arc's circle. */
const old = (joinTop) => {
  const f = sketch([
    { id: 1, type: 'arc', center: [-20.177693342289558, -17.133338418100386], radius: 8, start: [-20.17769334228957, -9.133338418100385], end: [-20.021541068329245, -25.131814303123218] },
    { id: 2, type: 'line', start: [-20.17769334228957, -9.133338418100385], end: [15.08707236016121, -9.133338418100298] },
    { id: 3, type: 'line', start: [15.08707236016121, -9.133338418100298], end: [15.08707236016121, -24.4470867170882] },
    { id: 4, type: 'line', start: [15.08707236016121, -24.4470867170882], end: [-20.021698028080515, -25.131817364613156] }]);
  f.sketch.constraints = [[1, 'diameter', { of: '1', value: 16 }], [2, 'coincident', { a: '2.start', b: '1' }], [3, 'vertical', { a: '2.start', b: '1.center' }], [4, 'tangent', { a: '2', b: '1' }], [6, 'coincident', { a: '3.start', b: '2.end' }], [7, 'vertical', { a: '3' }], [8, 'coincident', { a: '4.start', b: '3.end' }], [9, 'coincident', { a: '4.end', b: '1' }], [10, 'tangent', { a: '4', b: '1' }], [12, 'coincident', { a: '1.end', b: '4' }], ...(joinTop ? [[13, 'coincident', { a: '1.start', b: '2.start' }]] : [])].map(([id, type, rest]) => ({ id, type, ...rest }));
  return f;
};
await section('2', async () => {
  await t.fresh(); await t.mutate('feature_add', { feature: old(true), name: 'Tab' }); await t.edit(1); await fromTop();
  let d = await data();
  check('2 a sketch from before opens with its ends together', Math.max(...gaps(d)) < 1e-7 && (await areas()) === 1, `${say(gaps(d))} ${await areas()}`);
  check('2 with as many freedoms as it had', (await freedoms()) === 4, `${await freedoms()}`);
  await finish();
  check('2 and finishes as closed', !/isn’t closed/.test(await said()), await said());
  await t.mutate('feature_add', { feature: { type: 'extrude', sketch: 1, length: 5, mode: 'new_body' }, name: 'Solid' });
  check('2 and makes a solid', !(await t.state()).failed, String((await t.state()).failed));

  // The ends joined by hand with Coincident, as the tester did.
  await t.fresh(); await t.mutate('feature_add', { feature: old(false), name: 'Tab' }); await t.edit(1); await fromTop();
  const arc = last(await data(), 'arc'), grip = await at(arc.center[0] - 8, arc.center[1]);
  await pull(grip, [grip[0] - 3, grip[1] + 30]); await done();
  d = await data();
  const top = last(d, 'arc').start, line = d.entities.find((e) => e.id === 2).start;
  if (apart(top, line) > 1e-6) {
    await shift('I'); const p = await at(...top), l = await at(...line);
    await S(() => window.schmishape.session().useConstraint('coincident'));
    await t.clickAt(...p); await settle(150); await t.clickAt(...l); await settle(300); await done();
  } else await S(async () => { const s = window.schmishape.session(); s.selection[1](['1.start', '2.start']); s.useConstraint('coincident'); await s.settled(); });
  d = await data();
  check('2 joined by hand the area stays', Math.max(...gaps(d)) < 1e-7 && (await areas()) === 1, `${say(gaps(d))} ${await areas()} ${await said()}`);
  for (const by of [25, -35]) { const a = last(await data(), 'arc'), g = await at(a.center[0] - 8, a.center[1]); await pull(g, [g[0] + 3, g[1] + by]); await done(); }
  d = await data();
  check('2 and through drags after', Math.max(...gaps(d)) < 1e-7 && (await areas()) === 1, `${say(gaps(d))} ${await areas()}`);
  await finish();
  check('2 and Finish has nothing to say of gaps', !/miss each other/.test(await said()), await said());
});

await section('3', async () => {
  // Each shape begun on the origin with its next click 7 to 9 px off, which is within its pull.
  const reach = async (dx, dy) => { const [x, y] = await at(0, 0); await page.mouse.move(x + dx + 4, y + dy + 3); await t.clickAt(x + dx, y + dy); await settle(150); };
  for (const [dx, dy] of [[9, 0], [6, -5], [5, 4], [-7, 2]]) {
    await start(); await use('circle'); await click(0, 0, [2, -1]);
    const [x, y] = await at(0, 0); await page.mouse.move(x + dx, y + dy); await settle(100);
    const rim = await S(() => Math.hypot(...window.schmishape.session().snap.p)), w = await px();
    await reach(dx, dy);
    const c = last(await data(), 'circle');
    check(`3 a circle on the origin with its rim ${dx}, ${dy} px off`, !!c && near(c.radius, Math.hypot(dx, dy) * w, 0.6 * w) && near(rim, c.radius, 1e-6), `${say(c)} ${rim / w} px`);
    await type('5.5'); await key('Enter');
    const d = await data();
    check('3 and 5.5 typed is its size', near(last(d, 'circle')?.radius, 2.75, 1e-6) && d.constraints.some((k) => k.type === 'diameter' && k.value === 5.5) && apart(last(d, 'circle').center, [0, 0]) < 1e-9, say(d));
  }
  // On the end of a line through it, as the tester's arm had.
  await start(); await use('line'); await click(0, 0); await click(30, 0, [0, 0]); await done();
  for (const [dx, dy] of [[6, -6], [-6, 5], [1, 8]]) {
    await use('circle'); await click(0, 0, [1, 1]); await reach(dx, dy);
    const c = last(await data(), 'circle'), w = await px();
    check(`3 and where a line begins too, ${dx}, ${dy} px off`, !!c && near(c.radius, Math.hypot(dx, dy) * w, 0.6 * w), say(c));
    await done(); await ctrl('z');
  }
  // The others.
  for (const [tool, dx, dy, kind, n] of [['line', 7, 4, 'line', 1], ['rect', 7, 5, 'line', 4], ['rect', 20, 4, 'line', 4], ['rect-center', 7, 5, 'line', 6], ['rect-center', 5, 24, 'line', 6], ['polygon', 6, 5, 'line', 6]]) {
    await start(); await use(tool); await click(0, 0, [1, -1]); await reach(dx, dy);
    const d = await data();
    check(`3 ${tool} begun on the origin, ${dx}, ${dy} px off`, d.entities.filter((e) => e.type === kind).length === n, say(d.entities));
    await done();
  }
  for (const [tool, kind] of [['ellipse', 'ellipse'], ['arc-center', 'arc'], ['slot', 'arc']]) {
    await start(); await use(tool); await click(0, 0, [1, -1]); await reach(8, 1); await reach(tool === 'slot' ? 4 : 1, tool === 'slot' ? 12 : -8);
    check(`3 ${tool} begun on the origin, 8 px off`, (await data()).entities.some((e) => e.type === kind), say((await data()).entities));
    await done();
  }
});

/** An arm: 100 by 30 and 8 thick. */
const arm = async () => {
  await t.fresh();
  await t.mutate('feature_add', { feature: sketch(rect(1, -15, -15, 100, 30)), name: 'Outline' });
  await t.mutate('feature_add', { feature: { type: 'extrude', sketch: 1, length: 8, mode: 'new_body' }, name: 'Arm' });
  await page.$eval('[data-command="sketch"]', (e) => e.click()); await wait(100); await page.$eval('[data-plane="1"]', (e) => e.click()); await settle(500);
  await fromTop();
};
await section('4', async () => {
  await arm();
  const w = await px();
  const draw = async (below, dy) => {
    await use('line');
    const [x, y] = await at(0, -15 - below * w), [x1] = await at(33, 0);
    // The first point goes in with snapping off, so that it's just where it's put.
    await page.keyboard.down('Shift'); await page.mouse.move(x, y); await t.clickAt(x, y); await page.keyboard.up('Shift');
    await page.mouse.move(x1 - 5, y + dy + 3); await wait(30); await t.clickAt(x1, y + dy); await settle(150); await done();
    const d = await data(), l = last(d, 'line'); await ctrl('a'); await key('Delete');
    return { l, cons: d.constraints };
  };
  for (const [below, dy] of [[8.5, 2], [8.5, -2], [9, 1], [10, -3]]) {
    const { l, cons } = await draw(below, dy);
    check(`4 a line ${below} px below the arm’s edge, let go ${dy} px off level, is level`, !!l && near(l.start[1], l.end[1], 1e-7) && cons.some((c) => c.type === 'horizontal'), say({ l, cons }));
  }
  const { l, cons } = await draw(8.5, -8);
  check('4 with the pointer on the edge it still goes to the edge', !!l && near(l.end[1], -15, 1e-6) && cons.some((c) => c.type === 'coincident'), say({ l, cons }));
  // Across to the arm's side both hold: level, and exactly on it.
  await use('line'); await page.keyboard.down('Shift'); const [x, y] = await at(-36, 3); await page.mouse.move(x, y); await t.clickAt(x, y); await page.keyboard.up('Shift');
  await click(-15, 3, [-3, 2]); await done();
  const d = await data(), e = last(d, 'line');
  check('4 a line to the arm’s side ends on it and is level', near(e.end[0], -15, 1e-6) && near(e.start[1], e.end[1], 1e-7), say(d));
  // The sketch's own lines are no different.
  await start(); await use('line'); await click(-30, 0, [2, 14]); await click(30, 0, [0, 14]); await done();
  const own = last(await data(), 'line').start[1]; const k = await px();
  await use('line'); await page.keyboard.down('Shift'); const [a, b] = await at(-10, own - 6.5 * k); await page.mouse.move(a, b); await t.clickAt(a, b); await page.keyboard.up('Shift');
  const [a1] = await at(15, 0); await page.mouse.move(a1 - 4, b + 2); await t.clickAt(a1, b - 1); await settle(150); await done();
  const m = last(await data(), 'line');
  check('4 nor beside a line of the sketch', near(m.start[1], m.end[1], 1e-7) && m.id !== 1, say(m));
});

await section('5', async () => {
  await tab(); const c = last(await data(), 'circle'), [x, y] = c.center;
  await key('m'); await click(x + 8, y, [1, 1]); await done();
  const d = await data(), arc = last(d, 'arc').id, top = d.entities.find((e) => e.type === 'line').id;
  const box = async (p, q) => { await key('Escape'); const [a, b] = [await at(...p), await at(...q)]; await drag(a, b); await t.shot(`5-${a[0] < b[0] ? 'right' : 'left'}`); await page.mouse.up(); await settle(200); return picked(); };
  // Round where the arc and the upper line meet, which are both far longer than the box.
  let got = await box([x + 5, y + 11], [x - 5, y + 4]);
  check('5 from right to left a box takes the arc and the line it crosses', got.includes(`${arc}`) && got.includes(`${top}`) && !got.includes('3'), say(got));
  check('5 and the end in it', got.some((k) => /\.(start|end)$/.test(k)), say(got));
  got = await box([x - 5, y + 11], [x + 5, y + 4]);
  check('5 from left to right only what’s all inside it, which is the end', got.length === 1 && /\.(start|end)$/.test(got[0]), say(got));
  got = await box([14, y + 12], [18, y - 13]);
  check('5 a line all inside goes as a whole, without its own ends', got.includes('3') && !got.some((k) => k.startsWith('3.')), say(got));
  got = await box([x + 14, y + 4], [x + 8, y - 4]);
  check('5 a box inside the area touches nothing', got.length === 0, say(got));
  // What's boxed still takes a constraint, and Delete takes no more than what's marked as a whole.
  await start(); await use('line'); await click(-30, 10); await click(-5, 16); await done(); await use('line'); await click(-30, -10); await click(-8, -6); await done(); await use('circle'); await click(-18, 0); await click(20, 0, [0, 0]); await done();
  got = await box([-34, 20], [0, -14]);
  check('5 two lines boxed with the middle of a big circle', got.length === 3 && got.includes('3.center'), say(got));
  await key('e'); await settle(200);
  check('5 are made equal all the same', (await data()).constraints.some((k) => k.type === 'equal'), `${say((await data()).constraints)} ${await said()}`);
  await box([-34, 20], [0, -14]); await key('Delete');
  check('5 and deleted without the circle', (await data()).entities.map((e) => e.type).join() === 'circle', say((await data()).entities));
  // Two loose ends boxed and Coincident.
  await start(); await use('line'); await click(-30, 0, [0, 13]); await click(-3, 0, [0, 13]); await done(); await use('line'); await click(3, 6, [0, 0]); await click(28, 14, [0, 0]); await done();
  got = await box([7, 10], [-7, -8]); await S(() => window.schmishape.session().useConstraint('coincident')); await settle(300);
  { const e = await data(); check('5 two loose ends in a box are joined by Coincident', got.length === 4 && apart(e.entities[0].end, e.entities[1].start) < 1e-7, `${say(got)} ${say(e)}`); }
  await finish();

  // The model, without a sketch open: the same two ways.
  await t.fresh();
  await t.mutate('feature_add', { feature: { type: 'solid', shape: 'box', dx: 20, dy: 20, dz: 10 }, name: 'A' });
  await t.mutate('feature_add', { feature: { type: 'solid', shape: 'box', dx: 20, dy: 20, dz: 10, at: { origin: [30, 0, 0] } }, name: 'B' });
  await fromTop(); await done();
  const chosen = () => S(() => { const m = window.schmishape.mesh(), s = window.schmishape.selection(); return { faces: s.faces.map((f) => m.parts.findIndex((p) => p.faces.includes(f))), edges: s.edges.length }; });
  const view = async (p, q) => { const [a, b] = [await t.toScreen(...p, 10), await t.toScreen(...q, 10)]; await drag(a, b); const dashed = await page.$eval('[data-testid=select-box]', (e) => getComputedStyle(e).borderTopStyle); await page.mouse.up(); await settle(200); return { ...(await chosen()), dashed }; };
  let v = await view([-5, 25], [35, -5]);
  check('5 in the view, left to right takes what shows of the part inside, and of the one it crosses only the edge that’s all in it', v.faces.join() === '0' && v.edges === 5 && v.dashed === 'solid', say(v));
  v = await view([35, 25], [15, -5]);
  check('5 and right to left takes both, with a dashed box', v.faces.includes(0) && v.faces.includes(1) && v.dashed === 'dashed', say(v));
  v = await view([28, 15], [22, 5]);
  check('5 and between them nothing', !v.faces.length && !v.edges, say(v));
});

await section('6', async () => {
  // An arc whose center is a pixel and a half from the origin.
  const setup = async () => {
    await start(); const w = await px();
    await S((w) => { const s = window.schmishape.session(); return s.change((d) => { d.entities.push({ id: s.nextEntity++, type: 'arc', center: [1.5 * w, 0], radius: 12, start: [1.5 * w + 12, 0], end: [1.5 * w, 12] }); }); }, w);
    await use('select'); await settle(200);
  };
  const arcAt = 0.7;
  for (const [name, first] of [['the tool first', true], ['both selected first', false]]) {
    await setup(); if (first) await shift('O');
    await click(12 * Math.cos(arcAt), 12 * Math.sin(arcAt), [1, 1]); await click(0, 0, [3, 1]);
    if (!first) await shift('O');
    await settle(300);
    const a = last(await data(), 'arc');
    check(`6 Concentric with ${name} puts the arc on the origin`, apart(a.center, [0, 0]) < 1e-7, `${say(a)} ${await said()}`);
    await done();
  }
  await setup(); await S(() => window.schmishape.session().change((d) => { d.entities[0].center = [20, 5]; d.entities[0].start = [32, 5]; d.entities[0].end = [20, 17]; })); await settle(200);
  await click(20 + 12 * Math.cos(arcAt), 5 + 12 * Math.sin(arcAt), [1, 1]); await click(20, 5, [2, 1]); await shift('O');
  check('6 with only its own center there it says what it needs', /Concentric takes/.test(await said()), `${await said()} ${say(await picked())}`);
  await done();
});

await section('7', async () => {
  const steps = () => S(() => { const s = window.schmishape.session(); return [s.canUndo[0](), s.canRedo[0]()]; });
  await start(); await use('spline'); for (const p of [[-30, 5], [-14, 14], [6, -6]]) await click(...p, [1, 1]); await key('Enter'); await done();
  await click(-14, 14, [1, 1]); await S(() => window.schmishape.session().useConstraint('fix')); await settle(300); await done();
  const pins = (await data()).constraints.length;
  const g = await at(-14, 14); await pull([g[0] + 1, g[1] + 1], [g[0] + 40, g[1] + 25]); await done();
  let d = await data();
  check('7 a pinned point of a spline doesn’t move', pins === 1 && d.constraints.length === 1, say(d.constraints));
  await ctrl('z');
  d = await data();
  check('7 and the first undo after pulling at it undoes something', d.constraints.length === 0, say(d.constraints));
  await pull([g[0] + 1, g[1] + 1], [g[0] + 1, g[1] + 25]); await done();
  check('7 one that moves is a step still', (await steps())[0] && !(await steps())[1], say(await steps()));
  await ctrl('z'); await ctrl('z');
  // Nothing moved leaves what can be redone.
  await start(); await use('circle'); await click(0, 0); await click(10, 0, [0, 0]); await type('20'); await key('Enter'); await done(); await use('line'); await click(-30, 20); await click(-20, 30); await done();
  await ctrl('z');
  const r = await at(10 * Math.cos(0.8), 10 * Math.sin(0.8)); await pull(r, [r[0] + 30, r[1] - 20]); await done();
  check('7 a pull at what’s fully set leaves redo as it was', (await steps())[1], say(await steps()));
  await S(() => window.schmishape.session().redo()); await settle(300);
  check('7 which then brings the line back', (await data()).entities.length === 2, say((await data()).entities));
  await finish();
});

// Last, as it leaves an assembly open. The boxes of 5 again, which here take whole parts.
await section('8', async () => {
  const does = (name, args) => S(async (name, args) => { const r = await window.schmishape.runTool(name, args); if (r.isError) throw new Error(r.content.map((c) => c.text).join(' ')); try { return JSON.parse(r.content[0].text); } catch { return null; } }, name, args);
  await t.fresh();
  await does('feature_add', { feature: { type: 'solid', shape: 'box', dx: 20, dy: 20, dz: 10 }, name: 'A' });
  await does('feature_add', { feature: { type: 'solid', shape: 'box', dx: 20, dy: 20, dz: 10, at: { origin: [30, 0, 0] } }, name: 'B' });
  await does('tab_new', { kind: 'assembly', name: 'Two' });
  const added = (await does('instance_add', { tab: 't1' })).added;
  await page.waitForFunction(() => window.schmishape.mesh()?.indices.length); await fromTop(); await key('Escape');
  const box = async (p, q) => { await drag(await t.toScreen(...p, 10), await t.toScreen(...q, 10)); await page.mouse.up(); await settle(200); const l = await S(() => window.schmishape.assembly.selectedInstances()); await key('Escape'); return l; };
  let got = await box([-5, 25], [35, -5]);
  check('8 in an assembly, left to right takes the part that’s all inside', added.length === 2 && got.join() === added[0], say({ added, got }));
  got = await box([35, 25], [15, -5]);
  check('8 and right to left both that it touches', got.length === 2, say(got));
  got = await box([28, 15], [22, 5]);
  check('8 and between them neither', !got.length, say(got));
});

await t.done();
