// What got in the way of someone building the desk lamp a third time, in parts, dialogs and variables: the wrong one of two
// close edges, a view and numbers that count hidden parts, errors that blame what isn't there, names typed halfway, holes on
// a flat face, and a preview that says nothing breaks. Clicked as roughly as by hand.
// Usage: node scripts/smoke-lamp3-parts.mjs <url> <screenshot folder>
import { box, circle, open, rect, sketch } from './harness.mjs';

const t = await open('lamp3-parts');
const { check, near, page } = t;
const S = (f, ...a) => page.evaluate(f, ...a);
const add = (name, feature) => t.mutate('feature_add', { name, feature });
const text = (id) => page.$eval(`[data-testid=${id}]`, (e) => e.textContent.trim()).catch(() => '');
const toasts = async () => (await page.$$eval('.toast', (l) => l.map((e) => e.textContent))).join(' | ');
const cancel = async () => { for (let i = 0; i < 3 && (await page.$('[data-testid=dialog]')); i++) { await page.keyboard.press('Escape'); await t.settle(250); } };
const values = () => S(() => JSON.parse(JSON.stringify(window.schmishape.dialogValues)));
/** Clicks the middle of something as a hand does, a little beside it. */
const press = async (sel, options) => { const b = await (await page.waitForSelector(sel, { timeout: 5000 })).boundingBox(); await t.clickAt(b.x + b.width / 2 + 2, b.y + b.height / 2 - 2, options); await t.settle(250); };
const variable = (name, value) => t.mutate('parameter_set', { name, value });
const camera = () => S(() => { const c = window.schmishape.view.renderer.camera; return { target: [...c.target], halfH: c.halfH }; });
const only = process.env.ONLY && new RegExp(process.env.ONLY, 'i');
/** One stretch of it. What stops it is a failure of its own, and the rest is still tried. */
const part = async (name, run) => {
  if (only && !only.test(name)) return;
  console.log(name);
  await cancel();
  await page.keyboard.press('Escape');
  try { await run(); } catch (e) { check(`${name}: it got to the end`, false, String(e?.message ?? e).split('\n')[0]); }
};

await part('Two close edges', async () => {
  await t.fresh();
  await add('Sketch 1', sketch([circle(1, 0, 0, 55)]));
  await add('Extrude 1', { type: 'extrude', sketch: 1, start: 0, length: 80, mode: 'new_body' });
  await add('Shell 1', { type: 'shell', open: ['f2:start'], thickness: 2 });
  await t.settle(400);
  await S(() => { const c = window.schmishape.view.renderer.camera; c.animateTo({ rot: c.viewRot('bottom') }, 0); });
  await t.settle(300);
  await S(() => { const r = window.schmishape.view.renderer; r.camera.orbit(40, -120, r.camera.target); r.invalidate(); });
  await t.fit();
  /** Places a pixel or two beside one rim and nearer to it than to the other, and which edge that rim is. */
  const spots = await S(() => {
    const s = window.schmishape, m = s.mesh(), c = s.view.renderer.camera, segs = [];
    for (let i = 0; i < m.segmentIds.length; i++) {
      const a = [...m.segments.slice(i * 6, i * 6 + 3)], b = [...m.segments.slice(i * 6 + 3, i * 6 + 6)];
      segs.push({ a: c.project(a), b: c.project(b), id: m.segmentIds[i], r: Math.hypot(a[0], a[1]), rim: a[2] < 0.01 && b[2] < 0.01 });
    }
    const far = (x, y) => { const d = new Map(); for (const { a, b, id } of segs) { const u = b[0] - a[0], v = b[1] - a[1], k = Math.max(0, Math.min(1, ((x - a[0]) * u + (y - a[1]) * v) / (u * u + v * v || 1))); d.set(id, Math.min(d.get(id) ?? 1e9, Math.hypot(x - a[0] - u * k, y - a[1] - v * k))); } return [...d].sort((p, q) => p[1] - q[1]); };
    const out = [], rim = new Set(segs.filter((g) => g.rim).map((g) => g.id));
    for (let y = 80; y < 860; y += 3) for (let x = 330; x < 1400; x += 2) { const d = far(x, y); if (d.length > 1 && rim.has(d[0][0]) && rim.has(d[1][0]) && d[0][1] < 3 && d[1][1] < 9 && d[1][1] - d[0][1] > 1.5) out.push([x, y, d[0][0], segs.find((g) => g.id === d[0][0]).r < 54]); }
    return out;
  });
  const wrong = await S((l) => l.flatMap(([x, y, id]) => { const h = window.schmishape.view.renderer.pick(x, y); return h?.kind !== 'edge' || h.id !== id ? [[x, y, id, h?.kind, h?.id]] : []; }), spots);
  check('the nearer of two rims is under the pointer', spots.length > 100 && wrong.length === 0, `${wrong.length} of ${spots.length} wrong ${JSON.stringify(wrong.slice(0, 3))}`);
  const inner = spots.filter((s) => s[3]);
  await t.command('fillet');
  await t.type('radius', '0.4');
  let taken = 0;
  for (const k of [0.1, 0.5, 0.9]) {
    const [x, y] = inner[Math.floor(inner.length * k)];
    await t.clickAt(x, y); await t.settle(400);
    const now = (await values()).edges ?? [];
    if (now.length === 1) taken++;
    if (k === 0.5) await t.shot('rims');
    await t.clickAt(x, y); await t.settle(400);
    if (((await values()).edges ?? []).length) { taken -= 10; break; }
  }
  check('Fillet takes the inner rim with a click beside it, and lets go of it with the next', taken === 3, `${taken}`);
  await cancel();
});

/** A small block, and a long one far beside it that's hidden. */
const twoParts = async () => {
  await t.fresh();
  await add('Small', box(40, 30, 20));
  await add('Long', box(300, 10, 10, [200, 0, 0]));
  await t.settle(400);
};
const hide = async (i) => { await press(`.parts .geo-row[data-part="${i}"]`); await page.mouse.move(720, 60); await page.keyboard.press('y'); await t.settle(300); };

const showAll = async () => { await page.mouse.move(720, 60); await page.keyboard.down('Shift'); await page.keyboard.press('y'); await page.keyboard.up('Shift'); await t.settle(300); };

await part('Hidden parts', async () => {
  await t.fresh(); await add('Small', box(40, 30, 20)); await t.settle(400); await t.fit();
  const alone = await camera();
  await twoParts();
  await t.fit();
  const wide = await camera(), whole = await text('volume');
  const same = (a, b) => near(a.halfH, b.halfH, 0.02) && a.target.every((v, i) => Math.abs(v - b.target[i]) < 0.5);
  await hide(1);
  await page.keyboard.press('Escape');
  await t.fit(); await t.settle(400);
  const c = await camera();
  check('Fit goes by the part that shows', same(c, alone), `${c.target.map((x) => x.toFixed(1))}, ${c.halfH.toFixed(1)} of ${wide.halfH.toFixed(1)}`);
  await t.shot('fit-hidden');
  check('the corner has its volume and size alone', /24,?000/.test(await text('volume')) && /40.*30.*20/.test(await text('size')), `${whole} -> ${await text('volume')}, ${await text('size')}`);
  // Turned from empty space it stays where it is.
  const was = await t.toScreen(20, 15, 10);
  await page.mouse.move(420, 780); await page.mouse.down({ button: 'right' }); await page.mouse.move(560, 700, { steps: 6 }); await page.mouse.up({ button: 'right' });
  await t.settle(400);
  const at = await t.toScreen(20, 15, 10);
  check('a turn from empty space goes round it', Math.hypot(at[0] - was[0], at[1] - was[1]) < 3, `${Math.hypot(at[0] - was[0], at[1] - was[1]).toFixed(0)} px off`);
  await hide(0);
  check('with everything hidden the corner says so', (await text('all-hidden')) === 'Every part is hidden' && (await text('volume')) === '', await text('all-hidden'));
  await t.fit(); await t.settle(400);
  const all = await camera();
  await showAll(); await t.fit(); await t.settle(400);
  check('and Fit goes to where the parts are', same(all, await camera()), `${all.target.map((x) => x.toFixed(1))}`);
});

const offered = () => page.$$eval('[data-testid=name-help] [role=option] span', (l) => l.map((e) => e.textContent)).catch(() => []);
const isRed = async () => !!(await page.$('[data-testid=dialog-error]')) || !!(await page.$('[data-testid=field-problem]')) || !!(await page.$('[data-testid=make-variable]'));

await part('Names while typing', async () => {
  await t.fresh();
  await variable('wall', 2); await variable('wall_thick', 3); await variable('arm', 12);
  await add('Sketch 1', sketch(rect(1, 0, 0, 40, 30)));
  await add('Extrude 1', { type: 'extrude', sketch: 1, start: 0, length: 10, mode: 'new_body' });
  await t.edit(2);
  const type = async (s) => { await page.$eval('[data-field=length]', (e) => { e.focus(); e.select(); }); await page.keyboard.type(s, { delay: 60 }); await t.settle(900); };
  await type('wal');
  check('half a name isn’t an error', !(await isRed()), await text('dialog-error'));
  check('the names that go on from it are offered', String(await offered()) === 'wall,wall_thick', String(await offered()));
  await t.shot('names');
  await page.keyboard.press('ArrowDown'); await page.keyboard.press('ArrowDown'); await page.keyboard.press('Enter'); await t.settle(500);
  check('arrows and Enter take one, and the dialog stays', (await values()).length === 'wall_thick' && !!(await page.$('[data-testid=dialog]')) && !(await offered()).length, String((await values()).length));
  await type('ar'); await page.keyboard.press('Tab'); await t.settle(500);
  check('Tab finishes it, and stays in the field', (await values()).length === 'arm' && (await S(() => document.activeElement?.dataset.field)) === 'length', String((await values()).length));
  await type('2*wal'); await press('[data-testid=name-help] [role=option]'); await t.settle(500);
  check('a click takes one, in the middle of an expression', (await values()).length === '2*wall' && !(await isRed()), String((await values()).length));
  await type('wal'); await page.keyboard.press('Escape'); await t.settle(200);
  check('Escape closes only the list', !(await offered()).length && !!(await page.$('[data-testid=dialog]')));
  await press('[data-testid=dialog] .dialog-head, [data-testid=dialog]'); await S(() => document.activeElement?.blur()); await t.settle(700);
  check('left at half a name, it says there’s none', /no variable named wal\b/.test(await text('dialog-error')), await text('dialog-error'));
  await type('12 m'); check('a unit isn’t taken for a name', !(await offered()).length, String(await offered()));
  await type('wall');
  await page.keyboard.press('Enter'); await t.settle(700);
  check('Enter on a whole name closes the dialog as before', !(await page.$('[data-testid=dialog]')) && (await t.state()).features[1].length === 'wall', String((await t.state()).features[1].length));
  // A variable's own value, and a new one's.
  const box = '[aria-label="Value of arm"]';
  await press(box); await page.keyboard.down('Control'); await page.keyboard.press('a'); await page.keyboard.up('Control');
  await page.keyboard.type('wal', { delay: 60 }); await t.settle(200);
  check('a variable’s value offers the others', String(await offered()) === 'wall,wall_thick', String(await offered()));
  await page.keyboard.press('Enter'); await page.keyboard.type('*4'); await page.keyboard.press('Enter'); await t.settle(500);
  check('and takes one', (await S(() => window.schmishape.doc.env.arm)) === 8, String(await S(() => window.schmishape.doc.env.arm)));
  // A dimension in a sketch.
  await t.fresh();
  await variable('wall', 2); await variable('width', 33);
  await t.mutate('feature_add', { name: 'Sketch 1', feature: { ...sketch(rect(1, 0, 0, 40, 30)), sketch: { format: 'coreshape-sketch', version: 1, entities: rect(1, 0, 0, 40, 30), constraints: [{ id: 1, type: 'distance', a: '1.start', b: '1.end', value: 40 }] } } });
  await t.edit(1); await t.settle(500);
  const label = await S(() => { const s = window.schmishape.session(); const c = s.data.constraints.find((x) => x.type === 'distance'); if (!c) return null; s.openEditor(c.id); return c.id; });
  await t.settle(300);
  if (await page.$('[data-testid=dim-input]')) {
    await page.$eval('[data-testid=dim-input]', (e) => { e.focus(); e.select(); });
    await page.keyboard.type('wid', { delay: 60 }); await t.settle(200);
    check('a sketch’s dimension offers them too', String(await offered()) === 'width', String(await offered()));
    await page.keyboard.press('Enter'); await t.settle(200);
    check('and Enter finishes the name first', (await page.$eval('[data-testid=dim-input]', (e) => e.value).catch(() => 'closed')) === 'width');
    await page.keyboard.press('Enter'); await t.settle(600);
    check('then sets it', (await S(() => window.schmishape.session().data.constraints.find((x) => x.type === 'distance')?.value)) === 'width');
  } else check('a sketch’s dimension opens', false, `constraint ${label}`);
  await S(() => window.schmishape.finishSketch());
  await t.settle(500);
});

await part('Hide by an edge', async () => {
  await twoParts(); await showAll();
  // Drawn near enough for its edges to be told apart.
  await hide(1); await t.fit();
  const [x, y] = await t.toScreen(20, 0, 20);
  await t.clickAt(x + 1, y + 1); await t.settle(200);
  await t.shot('edge');
  check('an edge is selected', (await S(() => window.schmishape.selection?.()?.edges?.length)) === 1, String(await S(() => window.schmishape.selection?.()?.edges?.length)));
  await page.keyboard.press('y'); await t.settle(300);
  check('Y hides the part it’s of', (await text('all-hidden')) !== '' && !/Select a part/.test(await toasts()), `${await text('size')} ${await toasts()}`);
  await showAll();
});

const polygon = (pts) => pts.map((p, i) => ({ id: i + 1, type: 'line', start: p, end: pts[(i + 1) % pts.length] }));
const stepOf = (name) => S((n) => { const s = window.schmishape.doc.steps.find((x) => x.name === n); return [s?.state, s?.error ?? '']; }, name);

await part('What a fillet runs into', async () => {
  // Square to each other, it rolls on from the wall over the rim's round: the corner's section goes round the rim's axis up to the top.
  await t.fresh();
  await add('Sketch 1', sketch(polygon([[0, 0], [40, 0], [40, 10], [10, 10], [10, 40], [0, 40]])));
  await add('Extrude 1', { type: 'extrude', sketch: 1, start: 0, length: 20, mode: 'new_body' });
  await add('Rim', { type: 'fillet', edges: { between: ['f2:end', 'f2:side.3'] }, radius: 1.5, propagate: true });
  const bare = (await t.state()).volume;
  await add('Inside', { type: 'fillet', edges: { between: ['f2:side.3', 'f2:side.4'] }, radius: 3, propagate: true });
  const n = 200000, over = Array.from({ length: n }, (_, i) => 1.5 + (3 * (i + 0.5)) / n).reduce((s, r) => s + (3 - Math.sqrt(9 - (r - 4.5) ** 2)) * r * Math.asin(Math.min(1, 1.5 / r)), 0) * (3 / n);
  const more = (await t.state()).volume - bare, meant = (9 - (Math.PI * 9) / 4) * 18.5 + over;
  check('a fillet up to a rounded rim runs on over it', (await stepOf('Inside'))[0] !== 'failed' && Math.abs(more - meant) < 1e-3, `${await stepOf('Inside')} ${more} for ${meant}`);
  await t.fresh();
  await add('Sketch 1', sketch(polygon([[0, 0], [40, 0], [40, 16], [10, 10], [10, 40], [0, 40]])));
  await add('Extrude 1', { type: 'extrude', sketch: 1, start: 0, length: 20, mode: 'new_body' });
  await add('Rim', { type: 'fillet', edges: { between: ['f2:end', 'f2:side.3'] }, radius: 1.5, propagate: true });
  await t.settle(300);
  // The inside corner, clicked by hand.
  await S(() => { const c = window.schmishape.view.renderer.camera; c.animateTo({ rot: c.viewRot('iso') }, 0); });
  await t.fit(); await t.command('fillet'); await t.type('radius', '3');
  const spot = await S(() => {
    const s = window.schmishape, r = s.view.renderer, m = s.mesh();
    for (let i = 0; i < m.segmentIds.length; i++) { const g = m.segments.slice(i * 6, i * 6 + 6); if (Math.hypot(g[0] - 10, g[1] - 10, g[3] - 10, g[4] - 10) < 0.01) for (const k of [0.5, 0.3, 0.7]) { const p = r.camera.project([10, 10, g[2] + (g[5] - g[2]) * k]), h = r.pick(p[0], p[1]); if (h?.kind === 'edge' && h.id === m.segmentIds[i]) return p; } }
    return null;
  });
  if (!spot) await S(() => window.schmishape.dialogSetValue('edges', [{ between: ['f2:side.3', 'f2:side.4'] }])); else await t.clickAt(spot[0] + 1, spot[1]);
  await t.settle(700);
  const said = await text('dialog-error');
  check('where the walls aren’t square it’s still refused, and the error says what helps', /earlier fillet/.test(said) && !/circle|kink|tangent|\(\d/i.test(said), said);
  await t.shot('fillet-error');
  await cancel();
  await t.fresh();
  await add('Sketch 1', sketch(polygon([[0, 0], [40, 0], [40, 16], [10, 10], [10, 40], [0, 40]])));
  await add('Extrude 1', { type: 'extrude', sketch: 1, start: 0, length: 20, mode: 'new_body' });
  await add('Inside', { type: 'fillet', edges: { between: ['f2:side.3', 'f2:side.4'] }, radius: 3, propagate: true });
  await add('Rim', { type: 'fillet', edges: { between: ['f2:end', 'f2:side.3'] }, radius: 1.5, propagate: true });
  check('and what it says does help', (await stepOf('Rim'))[0] !== 'failed' && (await stepOf('Inside'))[0] !== 'failed', String(await stepOf('Rim')));
});

await part('A hole on a flat face', async () => {
  await t.fresh();
  await variable('side', 9);
  await add('Box', box(40, 30, 20));
  await t.settle(300); await t.fit();
  await t.command('hole');
  const whole = 24000;
  await t.clickWorld(11.3, 8.2, 20); await t.settle(600);
  let v = await values();
  check('a click on the face puts one there', v.at?.length === 1 && Math.abs(v.at[0].at[0] - 11.3) < 0.4 && Math.abs(v.at[0].at[1] - 8.2) < 0.4 && !(await text('dialog-error')), JSON.stringify(v.at));
  const rough = (await t.state()).volume;
  check('and it’s cut', rough < whole - 200, `${rough}`);
  await t.shot('hole-on-face');
  const set = async (sel, s) => { await press(sel); await page.keyboard.down('Control'); await page.keyboard.press('a'); await page.keyboard.up('Control'); await page.keyboard.type(s, { delay: 40 }); await t.settle(600); };
  await set('[data-step="0.x"]', '12'); await set('[data-step="0.y"]', 'sid');
  await page.keyboard.press('Enter'); await t.settle(600);
  v = await values();
  check('its place is typed, with a variable too', String(v.at?.[0]?.at) === '12,side', JSON.stringify(v.at));
  await t.clickWorld(30, 21, 20); await t.settle(600);
  check('another click makes another', (await values()).at.length === 2);
  await t.clickWorld(30, 21, 20); await t.settle(600);
  check('and a click on that one drops it', (await values()).at.length === 1, JSON.stringify((await values()).at));
  await t.accept();
  const f = (await t.state()).features.at(-1);
  check('it’s kept in the feature', f.type === 'hole' && JSON.stringify(f.points) === '[[12,"side"]]', JSON.stringify([f.plane, f.points]));
  await variable('side', 15); await t.settle(400);
  const at = async () => S(async () => { const fs = await window.schmishape.faceList(); const c = fs.find((x) => x.surface === 'cylinder'); return c?.axis.point; });
  check('and goes along with the variable', near((await at())?.[0], 12) && near((await at())?.[1], 15), JSON.stringify(await at()));
  await t.edit(f.id);
  check('editing it shows the numbers', (await page.$eval('[data-step="0.x"]', (e) => e.value)) === '12' && (await page.$eval('[data-step="0.y"]', (e) => e.value)) === 'side');
  await cancel();
  // With points of a sketch picked, a face can't be mixed in, and that's said.
  await add('Points', sketch([{ id: 1, type: 'point', at: [8, 8] }], { origin: [0, 0, 20] }));
  await t.settle(300);
  await t.command('hole'); await t.clickWorld(8, 8, 20); await t.settle(400);
  await t.clickWorld(30, 10, 20); await t.settle(400);
  check('beside a sketch’s points it says why not', (await values()).at.length === 1 && /points are in a sketch/.test(await toasts()), `${JSON.stringify((await values()).at)} ${await toasts()}`);
  await cancel();
});

await part('What a value takes away', async () => {
  await t.fresh();
  await variable('deep', 5);
  await add('Box', box(40, 30, 10));
  await add('Sketch 1', sketch(rect(1, 10, 10, 20, 10), { origin: [0, 0, 10] }));
  await add('Pocket', { type: 'extrude', sketch: 2, start: '-deep', length: 'deep', mode: 'remove' });
  await t.settle(400);
  await S(() => { window.schmishape.preview.openPreview('deep'); });
  await page.waitForFunction(() => { const p = window.schmishape.preview, r = p.rows()[0]; return r && p.rangeOf(r).points.length > 1 && !p.rangeOf(r).left; }, { timeout: 60000, polling: 100 });
  const said = (id) => text(id).then((x) => x.replaceAll('\u00a0', ' '));
  const boxOf = '[data-preview=deep] .preview-value';
  await press(boxOf); await page.keyboard.down('Control'); await page.keyboard.press('a'); await page.keyboard.up('Control'); await page.keyboard.type('12'); await page.keyboard.press('Enter');
  await page.waitForFunction(() => { const p = window.schmishape.preview; return p.shown()?.values?.deep === 12 && !p.shown().pending; }, { timeout: 20000, polling: 100 }).catch(() => {});
  await t.settle(500);
  const says = await said('preview-says'), ends = await said('preview-ends'), verdict = await said('preview-verdict');
  check('a pocket that goes through is said to lose its floor', /a face of Pocket disappears/.test(says) && !/Nothing breaks/.test(says), says);
  check('under the slider too, with the value tried', /Above \d.*a face of Pocket disappears \(tried 1\d/.test(ends) && !/Nothing breaks/.test(ends), ends);
  check('and it isn’t said to work there', /^Builds/.test(verdict), verdict);
  await t.shot('gone');
  await press(boxOf); await page.keyboard.down('Control'); await page.keyboard.press('a'); await page.keyboard.up('Control'); await page.keyboard.type('7'); await page.keyboard.press('Enter');
  await page.waitForFunction(() => { const p = window.schmishape.preview; return p.shown()?.values?.deep === 7 && !p.shown().pending; }, { timeout: 20000, polling: 100 }).catch(() => {});
  await t.settle(500);
  check('one that only gets deeper loses nothing', /^Everything builds in the 1 Part Studio looked at\./.test(await said('preview-says')), await said('preview-says'));
  await S(() => { window.schmishape.preview.closePreview(); });
});

await part('What a hole says of itself', async () => {
  await t.fresh();
  await add('Plate', box(60, 40, 2));
  await add('Hole 1', { type: 'hole', plane: 'f1:end', points: [[10, 10], [30, 20]], diameter: 4, end: 'blind', depth: 10 });
  await t.settle(300);
  await page.mouse.move(720, 60);
  await page.hover('.feature-row[data-feature="2"] .feature-name');
  await page.waitForSelector('.tooltip', { timeout: 5000 }).catch(() => {});
  const tip = await page.$eval('.tooltip', (e) => e.textContent).catch(() => '');
  check('points are counted from 1, and depths are in mm', /The hole at point 1, \(10, 10, 2\) is 10 mm deep, and the part ends after 2 mm along its axis, so it goes right through/.test(tip) && /point 2, \(30/.test(tip) && !/Hole 0|\d in /.test(tip), tip);
});

await part('A new feature in a long list', async () => {
  await t.fresh();
  for (let i = 0; i < 40; i++) await add(`Level ${i + 1}`, { type: 'plane', plane_type: 'offset', plane: 'top', distance: i + 1 });
  await t.settle(400);
  const seen = (id) => S((id) => { const r = document.querySelector(`.feature-row[data-feature="${id}"]`)?.getBoundingClientRect(), l = document.querySelector('.feature-list').getBoundingClientRect(); return !!r && r.top >= l.top - 1 && r.bottom <= l.bottom + 1; }, id);
  const top = () => S(() => { document.querySelector('.feature-list').scrollTop = 0; });
  await top();
  await t.settle(200);
  check('the list is longer than its place', !(await seen(40)));
  await press('[data-command=plane]');
  await page.waitForSelector('[data-testid=dialog]');
  await press('[data-plane="1"]');
  await t.settle(300);
  await t.accept();
  await t.settle(600);
  const made = await S(() => window.schmishape.doc.features.at(-1).id);
  check('what a dialog made is in sight', made === 41 && await seen(41), JSON.stringify([made, await seen(41)]));
  await top();
  await S(() => window.schmishape.mutate('feature_rename', { id: 41, name: 'Datum' }));
  await t.settle(300);
  check('and a change of one that was there leaves the list alone', !(await seen(41)));
});

await part('Shared variables after restoring', async () => {
  await t.fresh();
  await add('Box', box(40, 30, 20));
  await S(() => window.schmishape.runTool('shared_variables', { set: { arm: 140, gap: 0.2 } }));
  await S(() => window.schmishape.tabs.createTab('assembly'));
  await t.settle(500);
  const rows = () => page.$$eval('.variable-line[data-scope=shared]', (l) => l.filter((e) => e.getBoundingClientRect().height > 5).map((e) => e.dataset.name));
  check('beside an assembly they’re folded away at first', (await rows()).length === 0 && !!(await page.$('[data-testid=shared-toggle].shut')), JSON.stringify(await rows()));
  await press('[data-testid=shared-toggle]');
  await t.settle(200);
  check('a click shows them', (await rows()).join() === 'arm,gap' && !(await page.$('[data-testid=shared-toggle].shut')), JSON.stringify(await rows()));
  await S(() => window.schmishape.createVersion('Both', ''));
  await press('[data-command=versions], [aria-label=Versions]');
  await page.waitForSelector('[data-testid=versions-panel]');
  await press('[data-version="Both"] .version-row');
  await page.waitForSelector('[data-version="Both"] [data-action=restore]');
  await Promise.all([page.waitForNavigation({ waitUntil: 'load' }), (async () => { await press('[data-version="Both"] [data-action=restore]'); await press('[data-action=confirm]'); })()]);
  await page.waitForFunction(() => window.schmishape?.engine && !window.schmishape.opens());
  await t.settle(1000);
  check('and they still show once a version was restored', (await rows()).join() === 'arm,gap', JSON.stringify(await rows()));
  await t.shot('shared-restored');
});

await t.done();
