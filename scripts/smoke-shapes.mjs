// What a sweep, a hole and a loft take beyond the plain ones: how a sweep's profile turns, inch and pipe sizes, spot faces,
// counterdrills, holes up to something and on a round face, and lofts along guides, round in a ring and between open curves.
// Usage: node scripts/smoke-shapes.mjs <url> <screenshot folder>
import { box, circle, last, open, rect, sketch } from './harness.mjs';

const t = await open('shapes');
const { check, near, page, settle, mutate, state } = t;
const add = (feature, name) => mutate('feature_add', { feature, ...(name ? { name } : {}) });
const FRONT = { on_plane: 'front' };
const choose = async (field, value) => { await page.select(`[data-field=${field}]`, value); await settle(120); };
const segment = async (label, name) => { await page.$$eval(`[aria-label="${label}"] button`, (b, n) => b.find((x) => x.textContent === n).click(), name); await settle(120); };
const tick = async (field) => { await page.$eval(`[data-field=${field}]`, (e) => e.click()); await settle(120); };
const row = async (at, text) => { await page.$eval(`[data-step="${at}"]`, (e) => { e.focus(); e.select(); }); await page.keyboard.type(text); await settle(120); };
const value = (field) => page.$eval(`[data-field=${field}]`, (e) => e.value);
const rows = (key) => page.$$eval(`[data-pick=${key}] .pick-row .pick-name`, (n) => n.map((x) => x.textContent));
const activeBox = () => page.$eval('[aria-current=true][data-pick]', (e) => e.dataset.pick).catch(() => null);
const error = () => page.$eval('[data-testid=dialog-error]', (e) => e.textContent).catch(() => null);
const iso = async () => { await page.evaluate(() => document.activeElement?.blur()); await page.keyboard.press('0'); await t.fit(); };
const cancel = async () => { await page.evaluate(() => document.activeElement?.blur()); await page.keyboard.press('Escape'); await settle(120); };
/** Opens a feature's dialog, presses its tick with nothing changed, and says whether the feature is as it was. */
const unchanged = async (what) => {
  const id = last(await state()).id;
  const before = JSON.stringify((await state()).features.find((f) => f.id === id));
  await page.$eval(`[data-feature="${id}"]`, (e) => e.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })));
  await page.waitForSelector('[data-testid=dialog]');
  await settle(60);
  await page.$eval('[data-testid=dialog-ok]', (e) => e.click());
  await page.waitForFunction(() => !document.querySelector('[data-testid=dialog]'), { timeout: 8000 }).catch(() => {});
  await settle(60);
  const s = await state();
  const after = JSON.stringify(s.features.find((f) => f.id === id));
  check(`${what} opens and saves back as it was`, before === after && !(await page.$('[data-testid=dialog]')), before === after ? '' : `${before} -> ${after}`);
};

console.log('How a sweep’s profile turns');
{
  await t.fresh();
  await add(sketch(rect(1, -3, -2, 6, 4)), 'Profile');
  await add(sketch([{ id: 1, type: 'line', start: [0, 0], end: [0, 40] }], FRONT), 'Path');
  await add(sketch([{ id: 1, type: 'line', start: [3, 0], end: [6, 40] }], FRONT), 'Guide');
  await settle(300);
  await iso();
  await page.$eval('[data-feature="1"]', (e) => e.click());
  await t.command('sweep');
  await t.clickWorld(0, 0, 20);
  let s = await state();
  check('it follows the path to start with', near(s.volume, 24 * 40) && last(s).orientation === undefined, JSON.stringify(last(s)));
  await choose('turn', 'twist');
  s = await state();
  check('a twist turns it by an angle', last(s).twist_degrees === 90 && near(s.volume, 24 * 40) && !s.failed, JSON.stringify(last(s)));
  await segment('Twist by', 'Turns');
  await t.type('twistTurns', '1.5');
  s = await state();
  check('or by turns', last(s).twist_turns === 1.5 && last(s).twist_degrees === undefined && !s.failed, JSON.stringify(last(s)));
  await t.shot('sweep-twist');
  await choose('turn', 'guide');
  check('a guide’s box takes the clicks', (await activeBox()) === 'guidePick', `${await activeBox()}`);
  await t.clickWorld(5.25, 0, 30);
  s = await state();
  check('and a click takes the guide sketch, which the profile grows along', last(s).guide === 3 && JSON.stringify(await rows('guidePick')) === '["Curves of Guide"]' && near(s.volume, 24 * 40 * (1 + 2 + 4) / 3, 1e-4), `${JSON.stringify(last(s))} ${s.volume} ${await error()}`);
  await t.shot('sweep-guide');
  await t.accept();
  await unchanged('a sweep along a guide');
  await t.edit(last(await state()).id);
  check('its dialog shows the guide', (await value('turn')) === 'guide' && (await rows('guidePick')).length === 1);
  await choose('turn', 'keep');
  s = await state();
  check('keeping its orientation is one choice, so the guide goes', last(s).orientation === 'keep' && last(s).guide === undefined, JSON.stringify(last(s)));
  await cancel();

  // Along splines and round corners, from a sketch.
  await t.fresh();
  await add(sketch([circle(1, 0, 0, 2)]), 'Profile');
  await add(sketch([{ id: 1, type: 'line', start: [0, 0], end: [0, 20] }, { id: 2, type: 'line', start: [0, 20], end: [25, 20] }, { id: 3, type: 'spline', points: [[25, 20], [35, 20], [45, 35], [55, 30]] }], FRONT), 'Path');
  await settle(300);
  await iso();
  await page.$eval('[data-feature="1"]', (e) => e.click());
  await t.command('sweep');
  await t.clickWorld(12, 0, 20);
  s = await state();
  check('a path can have a corner and a spline', JSON.stringify(last(s).path) === '{"sketch":2}' && !s.failed && s.volume > Math.PI * 4 * 75, `${s.volume} ${await error()}`);
  await cancel();

  // Along a part's edges, corner and all, and held to a face.
  await t.fresh();
  await add(box(40, 30, 20), 'Block');
  await add(sketch([circle(1, 0, 20, 1)], FRONT), 'Bead');
  await settle(300);
  await iso();
  const edges = await page.evaluate(() => window.schmishape.engine.call('edges_list', {}).then((r) => JSON.parse(r.text)));
  const along = edges.find((e) => near(e.midpoint[0], 0, 1e-6) && near(e.midpoint[1], 15) && near(e.midpoint[2], 20));
  const across = edges.find((e) => near(e.midpoint[0], 20) && near(e.midpoint[1], 30) && near(e.midpoint[2], 20));
  await add({ type: 'sweep', sketch: 2, path: { edges: { any: [along.select, across.select] } }, mode: 'new_body' }, 'Bead round');
  s = await state();
  check('a path of edges goes round their corner', !s.failed && near(s.volume - 24000, Math.PI * 70, 5e-3), `${s.volume} ${s.steps.at(-1).error}`);
  await unchanged('a sweep along edges');
  await mutate('feature_edit', { id: 3, feature: { type: 'sweep', sketch: 2, path: { edges: { any: [along.select] } }, twist_degrees: '10 * 9', mode: 'new_body' } });
  await unchanged('a list of one edge, with a twist by a formula,');
  await t.edit(last(await state()).id);
  await choose('turn', 'face');
  check('keeping to a face asks for it', (await activeBox()) === 'keepFace' && (await page.$eval('[data-testid=dialog-ok]', (e) => e.disabled)));
  await t.clickWorld(20, 20, 20);
  s = await state();
  check('and a click on the face the path runs along gives it', last(s).keep_to_face !== undefined && !(await error()), `${JSON.stringify(last(s))} ${await error()}`);
  await t.shot('sweep-face');
  await t.accept();
  await unchanged('a sweep kept to a face');
}

console.log('A sweep’s path picked from a part’s edges');
{
  await t.fresh();
  await add(box(40, 30, 20), 'Block');
  await add(sketch([circle(1, 0, 20, 1)], FRONT), 'Bead');
  await settle(300);
  await iso();
  await page.$eval('[data-feature="2"]', (e) => e.click());
  await t.command('sweep');
  await t.clickWorld(0, 15, 20);
  const s = await state();
  check('a click on an edge takes it', (await rows('pathPick')).length === 1 && !!last(s).path?.edges, `${JSON.stringify(await rows('pathPick'))} ${JSON.stringify(last(s))} ${await error()}`);
  await cancel();
}

console.log('Hole sizes and styles');
{
  const block = 40 * 30 * 20, bore = (d, h = 20) => (Math.PI * d * d * h) / 4;
  await t.fresh();
  await add(box(40, 30, 20), 'Block');
  await add(sketch([{ id: 1, type: 'point', at: [20, 15] }], { origin: [0, 0, 20] }), 'Point');
  await settle(300);
  await iso();
  await page.click('[data-feature="2"]');
  await t.command('hole');
  await choose('end', 'through_all');
  await segment('Standard', 'Inch');
  let s = await state();
  check('an inch size drills its clearance hole', last(s).size === '1/4' && near(s.volume, block - bore(0.281 * 25.4)), `${JSON.stringify(last(s))} ${s.volume}`);
  await tick('tapped');
  s = await state();
  check('tapped, it has its coarse thread', last(s).size === '1/4-20 UNC' && last(s).tapped === true && near(s.volume, block - bore(5.1)), JSON.stringify(last(s)));
  await segment('Thread', 'UNF, fine');
  s = await state();
  check('or its fine one', last(s).size === '1/4-28 UNF' && near(s.volume, block - bore(5.5)), JSON.stringify(last(s)));
  await t.type('threadDepth', '8');
  s = await state();
  check('as deep as it’s told', JSON.stringify(last(s).tapped) === '{"depth":8}', JSON.stringify(last(s)));
  await choose('inchSize', '#0');
  s = await state();
  check('a size with one thread has that one, and nothing to choose', last(s).size === '#0-80 UNF' && !s.failed && !(await page.$('[aria-label="Thread"]')), JSON.stringify(last(s)));
  await segment('Standard', 'Pipe');
  s = await state();
  check('a pipe thread is tapped', last(s).size === '1/4 NPT' && !!last(s).tapped && near(s.volume, block - bore((7 / 16) * 25.4)), `${JSON.stringify(last(s))} ${s.volume}`);
  await t.shot('hole-pipe');
  // Every size on offer is one the kernel knows.
  const offered = [];
  for (const [standard, field] of [['Metric', 'size'], ['Inch', 'inchSize'], ['Pipe', 'pipeSize']]) {
    await segment('Standard', standard);
    offered.push(...(await page.$$eval(`[data-field=${field}] option`, (o) => o.map((x) => x.value))));
  }
  await cancel();
  await add({ type: 'hole', sketch: 2, size: 'M5', end: 'through_all' });
  const unknown = await page.evaluate(async (sizes) => {
    const id = window.schmishape.doc.features.at(-1).id, out = [];
    for (const size of sizes) {
      const r = await window.schmishape.engine.call('feature_edit', { id, feature: { type: 'hole', sketch: 2, size, tapped: true, end: 'through_all' } });
      if (/isn't a size/.test(r.text)) out.push(size);
    }
    return out;
  }, [...offered, 'M7']);
  check('the kernel knows every size on offer', offered.length === 16 + 26 + 13 + 12 + 9 && JSON.stringify(unknown) === '["M7"]', `${offered.length} ${JSON.stringify(unknown)}`);
  await mutate('feature_delete', { id: last(await state()).id });

  await page.click('[data-feature="2"]');
  await t.command('hole');
  await choose('end', 'through_all');
  await choose('style', 'spot_face');
  check('a spot face on a flat face needs a depth, and the kernel says so', /already flat/.test((await error()) ?? ''), `${await error()}`);
  await t.type('spotDepth', '1');
  s = await state();
  check('and has it once it’s typed, as wide as the size’s counterbore', last(s).cbore_depth === 1 && last(s).cbore_diameter === undefined && near(s.volume, block - bore(11, 1) - bore(6.6, 19)), `${JSON.stringify(last(s))} ${s.volume}`);
  await t.shot('hole-spot-face');
  await choose('style', 'counterdrill');
  s = await state();
  const drilled = s.volume;
  check('a counterdrill has a width, a depth and an angle of its own', last(s).style === 'counterdrill' && last(s).cbore_diameter === 11 && last(s).csink_angle === 118 && !s.failed, `${JSON.stringify(last(s))} ${await error()}`);
  await t.type('cdrillDepth', '8');
  s = await state();
  check('and is as deep as it’s told', near(drilled - s.volume, bore(11, 3) - bore(6.6, 3), 1e-3), `${drilled - s.volume}`);
  await t.shot('hole-counterdrill');
  await t.type('ownDiameter', '7');
  s = await state();
  check('a size’s hole can be given its own diameter', last(s).diameter === 7 && last(s).size === 'M6', JSON.stringify(last(s)));
  await t.page.$eval('[data-field=ownDiameter]', (e) => { e.focus(); e.select(); });
  await page.keyboard.press('Backspace');
  await settle(120);
  s = await state();
  check('and emptied, it’s the size’s again', last(s).diameter === undefined && !s.failed, JSON.stringify(last(s)));
  await cancel();

  // What a file or an AI can say about a hole.
  const cases = [
    ['a fine pitch and a thread depth', { sketch: 2, size: 'M8', tapped: { pitch: 1, depth: '5 + 5' }, depth: 15, tip_angle: 140 }],
    ['an inch size said another way', { sketch: 2, size: '1/4-28', tapped: true, end: 'through_all' }],
    ['a size with some dimensions of its own', { sketch: 2, points: ['1'], size: '3/8', fit: 'close', style: 'counterbore', cbore_depth: 6, depth: 12, tip_angle: 118 }],
    ['a pipe thread with its threads per inch', { sketch: 2, size: '1/4-18 NPT', tapped: true, end: 'up_to_next' }],
    ['a countersink with no angle said', { sketch: 2, diameter: 5, style: 'countersink', csink_diameter: 10, end: 'through_all' }],
    ['a counterdrill at points on a plane', { plane: 'top', points: [[10, 10], ['15 * 2', 10]], opposite: true, diameter: 5, style: 'counterdrill', cbore_diameter: 9, cbore_depth: 4, end: 'through_all', bodies: ['f1'] }],
  ];
  await add({ type: 'hole', sketch: 2, size: 'M5', end: 'through_all' }, 'Hole');
  for (const [what, feature] of cases) {
    await mutate('feature_delete', { id: last(await state()).id });
    await add({ type: 'hole', ...feature });
    s = await state();
    if (s.failed) check(what, false, s.steps.at(-1).error);
    await unchanged(what);
  }
}

console.log('Holes up to something, and on a round face');
{
  await t.fresh();
  await add(box(40, 30, 10), 'Block');
  await add(box(40, 30, 5, [0, 0, 20]), 'Lid');
  await add(sketch([{ id: 1, type: 'point', at: [20, 15] }], { origin: [0, 0, 25] }), 'Point');
  await settle(300);
  await iso();
  await page.click('[data-feature="3"]');
  await t.command('hole');
  await choose('end', 'up_to_face');
  check('up to a face asks for it', (await activeBox()) === 'endFace' && (await page.$eval('[data-testid=dialog-ok]', (e) => e.disabled)));
  await cancel();
  await add({ type: 'hole', sketch: 3, diameter: 6, end: { type: 'up_to_part', part: 'f1' } });
  let s = await state();
  check('a hole goes up to a part, leaving it whole', near(s.volume, 40 * 30 * 15 - Math.PI * 9 * 5) && !s.failed, `${s.volume} ${s.steps.at(-1).error}`);
  await unchanged('a hole up to a part');
  await t.edit(last(await state()).id);
  check('its dialog shows the part', JSON.stringify(await rows('endPart')) === '["Part 1"]', JSON.stringify(await rows('endPart')));
  await choose('end', 'up_to_vertex');
  await t.clickWorld(38, 0, 0);
  s = await state();
  check('or up to a vertex, clicked near the end of an edge', last(s).end?.type === 'up_to_vertex' && near(s.volume, 40 * 30 * 15 - Math.PI * 9 * 15), `${JSON.stringify(last(s).end)} ${s.volume} ${await error()}`);
  await t.shot('hole-up-to');
  await t.accept();
  await unchanged('a hole up to a vertex');
  await mutate('feature_edit', { id: last(await state()).id, feature: { type: 'hole', sketch: 3, diameter: 6, end: { type: 'up_to_face', face: 'top' } } });
  await unchanged('a hole up to a plane');

  await t.fresh();
  await add({ type: 'solid', shape: 'cylinder', radius: 10, height: 60, mode: 'new_body' }, 'Shaft');
  await settle(300);
  await iso();
  await t.command('hole');
  await segment('Holes at', 'Round face');
  check('places on a round face take the clicks', (await activeBox()) === 'places', `${await activeBox()}`);
  const spot = await page.evaluate(() => { const b = window.schmishape.view.renderer.camera.back(); const l = Math.hypot(b[0], b[1]); return [b[0] * 10 / l, b[1] * 10 / l]; });
  await t.clickWorld(spot[0], spot[1], 30);
  s = await state();
  const place = last(s).points?.[0] ?? [];
  const degrees = (Math.atan2(spot[1], spot[0]) * 180) / Math.PI;
  check('a click gives the face and where on it', last(s).type === 'hole' && !!last(s).face && Math.abs(place[0] - 30) < 0.5 && Math.abs(((place[1] - degrees + 540) % 360) - 180) < 3, `${JSON.stringify(last(s))} at ${degrees}`);
  await row('0.along', '20');
  await row('0.around', '90');
  s = await state();
  check('and both can be typed', JSON.stringify(last(s).points) === '[[20,90]]' && !s.failed && s.volume < Math.PI * 6000, JSON.stringify(last(s)));
  await t.clickWorld(spot[0], spot[1], 45);
  s = await state();
  check('another click adds a hole', last(s).points.length === 2 && !s.failed, `${JSON.stringify(last(s))} ${await error()}`);
  await t.shot('hole-round-face');
  await row('0.along', '80');
  check('a place off the end is refused in the kernel’s words', /off the end of the face/.test((await error()) ?? ''), `${await error()}`);
  await row('0.along', '20');
  await t.accept();
  await unchanged('holes on a round face');
  await t.edit(last(await state()).id);
  await page.$eval('[aria-label="Remove hole 1"]', (e) => e.click());
  await settle(120);
  check('one can be taken out', last(await state()).points.length === 1);
  await cancel();
}

console.log('Lofts');
{
  await t.fresh();
  const at = (deg, r, z, entities) => { const a = (deg * Math.PI) / 180; return sketch(entities, { origin: [r * Math.cos(a), r * Math.sin(a), z], z: [Math.sin(a), -Math.cos(a), 0], x: [Math.cos(a), Math.sin(a), 0] }); };
  for (const d of [0, 90, 180, 270]) await add(at(d, 20, 0, rect(1, -3, -3, 6, 6)), `Square ${d}`);
  for (const [r, z] of [[17, -3], [23, -3], [23, 3], [17, 3]]) await add(sketch([circle(1, 0, 0, r)], { origin: [0, 0, z] }), `Ring ${r} ${z}`);
  await add({ type: 'loft', sections: [1, 2, 3, 4], closed: true, mode: 'new_body' }, 'Loft');
  await settle(300);
  await iso();
  await t.edit(9);
  for (const id of [5, 6, 7, 8]) await page.$eval(`[data-field=guides] [data-sketch="${id}"]`, (e) => e.click());
  await settle(700);
  let s = await state();
  check('a closed loft follows guides that go all the way round', JSON.stringify(last(s).guides) === '[5,6,7,8]' && last(s).closed === true && near(s.volume, 2 * Math.PI * 20 * 36, 1e-4), `${s.volume} ${await error()}`);
  await t.shot('loft-ring');
  await t.accept();
  await unchanged('a ring along guides');

  // Square ends with a guide that leaves square, and a thin wall along one.
  await t.fresh();
  await add(sketch(rect(1, -10, -5, 20, 10)), 'Bottom');
  await add(sketch(rect(1, -10, -5, 20, 10), { origin: [0, 0, 40] }), 'Top');
  const line = (id, a, b) => ({ id, type: 'line', start: a, end: b });
  await add(sketch([line(1, [10, 0], [10, 10]), line(2, [10, 10], [15, 20]), line(3, [15, 20], [10, 30]), line(4, [10, 30], [10, 40])], { origin: [0, 5, 0], z: [0, -1, 0], x: [1, 0, 0] }), 'Bump');
  await add({ type: 'loft', sections: [1, 2], mode: 'new_body' }, 'Loft');
  await settle(300);
  await iso();
  await t.edit(4);
  await page.$eval('[data-field=guides] [data-sketch="3"]', (e) => e.click());
  await segment('Start', 'Normal');
  await segment('End', 'Normal');
  s = await state();
  check('guides and square ends go together', near(s.volume, 8000, 1e-6) && !!last(s).start && !!last(s).end && !(await error()), `${s.volume} ${await error()}`);
  await segment('Start', 'Free');
  await segment('End', 'Free');
  await tick('thinOn');
  s = await state();
  check('a thin loft follows a guide', last(s).thin?.thickness === 2 && last(s).guides?.length === 1 && near(s.volume, (200 - 96) * 40, 1e-4), `${s.volume} ${await error()}`);
  await t.shot('loft-thin-guide');
  await t.accept();
  await unchanged('a thin loft along a guide');

  // A region that's all its sketch makes is saved as whichever it was.
  const region = await page.evaluate(() => window.schmishape.sketchRegions().get(1)[0].id);
  await mutate('feature_edit', { id: 4, feature: { type: 'loft', sections: [{ sketch: 1, region }, 2], mode: 'new_body', start: { normal: '3 / 2' } } });
  s = await state();
  check('a loft can name a region', !!region && !s.failed, `${region} ${s.steps.at(-1).error}`);
  await unchanged('a loft with a region and a pull by a formula');

  // Corners meet a circle by themselves, and a profile can be told where to start.
  await t.fresh();
  await add(sketch(rect(1, -20, -20, 40, 40)), 'Square');
  await add(sketch([{ id: 1, type: 'circle', center: [0, 0], radius: 15 }], { origin: [0, 0, 40] }), 'Circle');
  await add({ type: 'loft', sections: [1, 2], mode: 'new_body' }, 'Loft');
  s = await state();
  check('a square goes to a circle without a twist', near(s.volume, 45096.01, 1e-5), `${s.volume}`);
  const straight = s.volume;
  await mutate('feature_edit', { id: 3, feature: { type: 'loft', sections: [1, { sketch: 2, start: [15, 0, 40] }], mode: 'new_body' } });
  s = await state();
  check('a profile told to start elsewhere turns it', !s.failed && s.volume < straight - 100, `${s.volume} ${s.steps.at(-1).error}`);
  await unchanged('a loft with a start on a profile');
  await t.edit(3);
  await tick('align');
  await page.waitForFunction((v) => Math.abs((window.schmishape.doc.solid?.volume ?? 0) - v) < 0.05, { timeout: 10000 }, straight).catch(() => {});
  s = await state();
  check('without it the corners are matched again', last(s).sections.join() === '1,2' && near(s.volume, straight, 1e-6), `${JSON.stringify(last(s).sections)} ${s.volume}`);
  await t.accept();

  await t.fresh();
  const arc = (r) => [{ id: 1, type: 'arc', center: [0, 0], radius: r, start: [r, 0], end: [-r, 0] }];
  await add(sketch(arc(20)), 'Low');
  await add(sketch(arc(12), { origin: [0, 0, 16] }), 'High');
  await settle(300);
  await iso();
  await t.command('loft');
  await page.$$eval('.dialog-tabs button', (b) => b.find((x) => x.textContent === 'Surface').click());
  await settle(300);
  await t.clickWorld(0, 20, 0);
  await t.clickWorld(0, 12, 16);
  s = await state();
  const area = await page.evaluate(() => window.schmishape.doc.solid?.area);
  check('a surface goes between open curves, clicked in the view', JSON.stringify(last(s).sections) === '[1,2]' && s.parts[0]?.sheet && !(await error()), `${JSON.stringify(last(s))} ${JSON.stringify(s.parts)} ${area} ${await error()}`);
  await t.shot('loft-open-curves');
  await t.clickWorld(0, 12, 16);
  check('and a click on one again drops it', (await rows('sections')).length === 1, JSON.stringify(await rows('sections')));
  await t.clickWorld(0, 12, 16);
  await t.accept();
  await unchanged('a surface loft between open curves');

  await t.fresh();
  await add(sketch([circle(1, 0, 0, 10)], { origin: [0, 0, 30] }), 'Rim');
  await t.command('loft');
  check('one sketch is enough to loft from, as it can go to a point', !!(await page.$('[data-pick=sections]')));
  await cancel();
}

console.log('Lofts between open curves along rails and to a point, and a thin one to a point');
{
  await t.fresh();
  const arc = (r) => [{ id: 1, type: 'arc', center: [0, 0], radius: r, start: [r, 0], end: [-r, 0] }];
  const rail = (side) => [{ id: 1, type: 'line', start: [20 * side, 0], end: [12 * side, 16] }];
  const area = () => page.evaluate(() => window.schmishape.doc.solid?.area);
  await add(sketch(arc(20)), 'Low');
  await add(sketch(arc(12), { origin: [0, 0, 16] }), 'High');
  await add(sketch(rail(1), FRONT), 'Right rail');
  await add(sketch(rail(-1), FRONT), 'Left rail');
  await add({ type: 'loft', sections: [1, 2], mode: 'surface' }, 'Loft');
  await settle(300);
  await iso();
  await t.edit(5);
  for (const id of [3, 4]) await page.$eval(`[data-field=guides] [data-sketch="${id}"]`, (e) => e.click());
  await settle(300);
  let s = await state();
  const half = (Math.PI / 2) * (20 + 12) * Math.hypot(8, 16);
  check('a surface goes between two curves along two rails', JSON.stringify(last(s).guides) === '[3,4]' && s.parts[0]?.sheet && near(await area(), half, 1e-4) && !(await error()), `${await area()}, half a cone is ${half} ${await error()}`);
  await t.shot('loft-rails');
  await t.accept();
  await unchanged('a surface loft along rails');

  await mutate('feature_edit', { id: 5, feature: { type: 'loft', sections: [1], to: [0, 0, 30], mode: 'surface' } });
  s = await state();
  const cone = (Math.PI / 2) * 20 * Math.hypot(20, 30);
  check('an open curve goes to a point', !s.failed && near(await area(), cone, 1e-3), `${await area()}, half a cone is ${cone} ${s.steps.at(-1).error}`);
  await unchanged('a surface loft to a point');

  await t.fresh();
  await add(sketch([circle(1, 0, 0, 10)]), 'Rim');
  await add({ type: 'loft', sections: [1], to: [0, 0, 30], mode: 'new_body' }, 'Loft');
  await settle(300);
  await iso();
  await t.edit(2);
  await tick('thinOn');
  s = await state();
  const wall = (Math.PI / 3) * (100 * 30 - 64 * 24);
  check('a thin loft goes to a point, as a cone in a cone', last(s).thin?.thickness === 2 && near(s.volume, wall, 1e-4) && !(await error()), `${s.volume}, by formula ${wall} ${await error()}`);
  await t.accept();
  await unchanged('a thin loft to a point');
}

console.log('A bite or a boss on a rim, under an offset and a shell');
{
  // A ball at the rim of an elliptical block. Offset out past it, the kernel used to fill the bite in without a word, and
  // a shell used to leave the boss solid.
  const R = 4, at = [14.4, 0, 25];
  const ball = { regions: [{ outer: { type: 'path', start: [0, -R], moves: [{ arc_to: [0, R], center: [0, 0], ccw: true }, { line_to: [0, -R] }] } }] };
  const build = async (mode) => {
    await t.fresh();
    await add({ type: 'sketch', regions: [{ outer: { type: 'ellipse', rx: 14.4, ry: 11.55 } }] }, 'Outline');
    await add({ type: 'extrude', sketch: 1, length: 25 }, 'Block');
    const block = (await state()).volume;
    await add({ type: 'sketch', plane: { origin: at, z: [0, -1, 0], x: [1, 0, 0] }, ...ball }, 'Half disc');
    await add({ type: 'revolve', sketch: 3, axis: { point: at, direction: [0, 0, 1] }, mode }, 'Ball');
    return block;
  };
  await build('remove');
  const bitten = (await state()).volume;
  await add({ type: 'offset', distance: 1.7 }, 'Offset').catch(() => {});
  let s = await state();
  const said = s.steps.at(-1)?.error ?? '';
  const row = await page.$eval('[data-feature="5"]', (e) => e.textContent).catch(() => '');
  check('an offset that would fill the bite in is refused, saying where', /would be filled in/.test(said) && /near \(/.test(said) && near(s.volume, bitten), `${s.volume} of ${bitten}: ${said}`);
  check('and it stays in the list to be changed', /Offset/.test(row), row);
  await t.shot('offset-refused');

  const block = await build('add');
  const boss = (await state()).volume - block;
  await add({ type: 'shell', thickness: 2 }, 'Shell');
  s = await state();
  const shelled = s.volume;
  await mutate('feature_delete', { id: 4 });
  const plain = (await state()).volume;
  check('a shell hollows the boss out too', !s.failed && shelled - plain < boss * 0.9 && shelled > plain, `the boss adds ${shelled - plain} to the wall, and is ${boss} solid`);
}

await t.done();
