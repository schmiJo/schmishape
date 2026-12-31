// What got in the way of someone building the desk lamp a second time, in parts, dialogs and checks: work done beside a
// dialog that Cancel took along, errors that outlive their cause, exports of the wrong parts, restoring a version, and
// picks a dialog didn't take. Clicked as roughly as by hand.
// Usage: node scripts/smoke-lamp2-parts.mjs <url> <screenshot folder>
import { box, circle, open, rect, sketch } from './harness.mjs';

const t = await open('lamp2-parts');
const { check, near, page } = t;
const S = (f, ...a) => page.evaluate(f, ...a);
const add = (name, feature) => t.mutate('feature_add', { name, feature });
const text = (id) => page.$eval(`[data-testid=${id}]`, (e) => e.textContent.trim()).catch(() => '');
const toasts = async () => (await page.$$eval('.toast', (l) => l.map((e) => e.textContent))).join(' | ');
const cancel = async () => { await page.keyboard.press('Escape'); await t.settle(250); if (await page.$('[data-testid=dialog]')) { await page.keyboard.press('Escape'); await t.settle(250); } };
const values = () => S(() => JSON.parse(JSON.stringify(window.schmishape.dialogValues)));
const variables = () => S(() => window.schmishape.doc.parameters.map((p) => `${p.name}=${p.value}`).join(' '));
/** Clicks the middle of something as a hand does, a little beside it. */
const press = async (sel, options) => { const b = await (await page.waitForSelector(sel, { timeout: 5000 })).boundingBox(); await t.clickAt(b.x + b.width / 2 + 2, b.y + b.height / 2 - 2, options); await t.settle(250); };
const item = async (label) => { const el = await page.evaluateHandle((l) => [...document.querySelectorAll('.menu button, .context-menu button, [role=menuitem]')].find((b) => b.textContent.trim().startsWith(l)) ?? null, label); const b = await el.asElement()?.boundingBox(); if (!b) return false; await t.clickAt(b.x + 20, b.y + b.height / 2); await t.settle(400); return true; };
/** Adds variables with the plus above the list, by hand. */
const addVariables = async (list) => {
  await press('[aria-label="Add a variable"]');
  await page.waitForSelector('[aria-label="New variable name"]');
  for (const [name, value] of list) {
    await page.keyboard.type(name); await page.keyboard.press('Enter');
    await page.keyboard.type(String(value)); await page.keyboard.press('Enter');
    await page.waitForFunction((n) => window.schmishape.doc.parameters.some((p) => p.name === n), { timeout: 8000 }, name).catch(() => {});
    await t.settle(250);
  }
};
const block = async () => { await t.fresh(); await add('Box', box(40, 30, 20)); await t.settle(300); await t.fit(); };

const rowOf = (i) => `.parts .geo-row[data-part="${i}"]`;
const names = ['Part 1', 'Part 2'];
/** How many orange pixels are seen around a place, as on the screen. */
const amber = async (x, y, r = 5) => S(async (shot) => {
  const b = await createImageBitmap(await (await fetch(`data:image/png;base64,${shot}`)).blob()), g = new OffscreenCanvas(b.width, b.height).getContext('2d');
  g.drawImage(b, 0, 0);
  const d = g.getImageData(0, 0, b.width, b.height).data; let n = 0;
  for (let i = 0; i < d.length; i += 4) if (d[i] - d[i + 2] > 50) n++;
  return n;
}, await page.screenshot({ encoding: 'base64', clip: { x: x - r, y: y - r, width: 2 * r, height: 2 * r } }));
/** One stretch of it. What stops it is a failure of its own, and the rest is still tried. */
const only = process.env.ONLY && new RegExp(process.env.ONLY, 'i');
const part = async (name, run) => {
  if (only && !only.test(name)) return;
  console.log(name);
  if (await page.$('[data-testid=dialog]')) await cancel();
  // Nothing stays selected from the stretch before.
  await page.keyboard.press('Escape');
  try { await run(); } catch (e) { check(`${name}: it got to the end`, false, String(e?.message ?? e).split('\n')[0]); }
};

await part('Beside an open dialog', async () => {
  for (const [id, x, y, z] of [['shell', 20, 15, 20], ['fillet', 20, 0, 20]]) {
    await block();
    await t.command(id);
    await t.clickWorld(x, y, z);
    check(`${id}: something is picked`, (await S(() => window.schmishape.doc.features.length)) === 2, await text('dialog-error'));
    await addVariables([['wall', 2], ['arm_length', 140], ['gap', 0.2]]);
    check(`${id}: the variables are added beside it`, (await variables()) === 'wall=2 arm_length=140 gap=0.2', await variables());
    await cancel();
    check(`${id}: Cancel leaves them, and takes only its feature`, (await variables()) === 'wall=2 arm_length=140 gap=0.2' && (await S(() => window.schmishape.doc.features.length)) === 1, `${await variables()} ${await S(() => window.schmishape.doc.features.length)}`);
    await page.mouse.move(720, 450);
    await page.keyboard.down('Control'); await page.keyboard.press('z'); await page.keyboard.up('Control');
    await t.settle(400);
    check(`${id}: undo takes them back one at a time`, (await variables()) === 'wall=2 arm_length=140', await variables());
    await press('[aria-label=Redo]');
    check(`${id}: and redo brings it back`, (await variables()) === 'wall=2 arm_length=140 gap=0.2', await variables());
  }
  await block();
  await add('Sketch 1', sketch([circle(1, 10, 10, 3)], { origin: [0, 0, 20] }));
  await t.command('shell');
  await t.clickWorld(30, 20, 20);
  await press('[data-part="0"] .name, [data-part="0"]', { button: 'right' });
  await page.keyboard.press('Escape');
  await S(() => window.schmishape.mutate('app_set', { app: { ...(window.schmishape.doc.app ?? {}), parts: { 'Part 1': { color: '#aa3322' } } } }).catch(() => {}));
  await addVariables([['a', 1]]);
  await t.type('thickness', 'a*2');
  await t.accept();
  check('accepted, both are there', /a=1/.test(await variables()) && (await t.state()).features.at(-1).thickness === 'a*2', `${await variables()} ${JSON.stringify((await t.state()).features.at(-1))}`);
  await press('[aria-label=Undo]');
  check('one undo takes the feature', (await t.state()).features.length === 2 && /a=1/.test(await variables()), `${(await t.state()).features.length} ${await variables()}`);
  await press('[aria-label=Undo]');
  check('the next the variable', !/a=1/.test(await variables()) && (await t.state()).features.length === 2, await variables());
});

await part('An error and its cause', async () => {
  await block();
  await t.command('shell');
  await t.clickWorld(20, 15, 20);
  await t.type('thickness', 'wall');
  await page.keyboard.press('Enter').catch(() => {});
  await t.settle(300);
  check('a variable there isn’t is told by name', /no variable named wall/.test(await text('dialog-error')), await text('dialog-error'));
  await t.shot('no-variable');
  check('and offered right there', !!(await page.$('[data-testid=make-variable]')));
  await addVariables([['wall', 2]]);
  check('added in the list, the message goes', !(await text('dialog-error')) && !(await page.$('[data-testid=make-variable]')) && !(await page.$eval('[data-testid=dialog-ok]', (e) => e.disabled)), await text('dialog-error'));
  await cancel();
  await t.fresh(); await add('Box', box(40, 30, 20)); await t.settle(300); await t.fit();
  await t.command('shell');
  await t.clickWorld(20, 15, 20);
  await t.type('thickness', 'wall_2');
  await t.settle(300);
  if (await page.$('[data-testid=make-variable] input')) {
    await press('[data-testid=make-variable] input');
    await page.keyboard.type('3'); await page.keyboard.press('Enter');
    await t.settle(500);
  }
  check('made from the field, it’s used at once', (await variables()) === 'wall_2=3' && !(await text('dialog-error')) && !!(await page.$('[data-testid=dialog]')), `${await variables()} ${await text('dialog-error')}`);
  await t.shot('variable-made');
});

await part('A click in a number', async () => {
  await cancel();
  await t.command('fillet');
  const radius = await page.$('[data-field=radius]');
  const rb = await radius.boundingBox();
  await t.clickAt(rb.x + rb.width / 2, rb.y + rb.height / 2);
  await page.keyboard.type('4');
  check('the first click selects what’s there', (await radius.evaluate((e) => e.value)) === '4', await radius.evaluate((e) => e.value));
  await page.keyboard.type('25');
  await t.clickAt(rb.x + 9, rb.y + rb.height / 2);
  const caret = await radius.evaluate((e) => [e.selectionStart, e.selectionEnd]);
  check('the second places the cursor', caret[0] === caret[1] && caret[0] < 3, JSON.stringify(caret));
  await cancel();
});

await part('Exports', async () => {
  await t.fresh();
  await add('Arm', box(40, 10, 10));
  await add('Clamp', box(12, 12, 12, [60, 0, 0]));
  await t.settle(300);
  await t.fit();
  // The browser asks where to save, which nobody is there to answer.
  await S(() => { window.showSaveFilePicker = async (o) => ({ name: o.suggestedName, createWritable: async () => ({ write: async (b) => { window.__file = { name: o.suggestedName, bytes: [...new Uint8Array(await new Blob([b]).arrayBuffer())] }; }, close: async () => {} }) }); });
  const saved = async (what) => {
    await S(() => { window.__file = null; });
    await what();
    const f = await page.waitForFunction(() => window.__file, { timeout: 15_000 }).then((h) => h.jsonValue(), () => null);
    await t.settle(200);
    return { name: f?.name ?? '', bytes: f ? Buffer.from(f.bytes) : Buffer.alloc(84) };
  };
  const triangles = (f) => f.bytes.readUInt32LE(80);
  const clearAll = async () => { await S(() => window.schmishape.view.renderer && document.activeElement?.blur()); await page.keyboard.press('Escape'); await t.settle(150); };
  const palette = async (words) => { await page.keyboard.down('Control'); await page.keyboard.press('k'); await page.keyboard.up('Control'); await t.wait(250); await page.keyboard.type(words); await t.wait(300); await page.keyboard.press('Enter'); };
  await clearAll();
  let f = await saved(() => palette('Export STL'));
  check('with nothing selected both are in it', triangles(f) === 24, `${f.name} ${triangles(f)}`);
  await press(rowOf(1));
  f = await saved(() => palette('Export STL'));
  check('with one selected only that is', triangles(f) === 12 && f.name.includes(names[1]), `${f.name} ${triangles(f)}`);
  check('and it says so', new RegExp(`Only ${names[1]}`).test(await toasts()), await toasts());
  await clearAll();
  await press(rowOf(0), { button: 'right' });
  const menu = await page.$$eval('.menu button, [role=menuitem]', (l) => l.map((e) => e.textContent.trim()));
  check('a part’s menu has STL, 3MF and STEP', ['Export STL', 'Export 3MF', 'Export STEP'].every((x) => menu.some((m) => m.startsWith(x))), menu.join(', '));
  f = await saved(() => item('Export STEP'));
  check('STEP of one part from its menu', f.bytes.toString().includes('MANIFOLD_SOLID_BREP') && f.bytes.toString().match(/MANIFOLD_SOLID_BREP\(/g).length === 1, f.name);
  await press(rowOf(0), { button: 'right' });
  f = await saved(() => item('Export 3MF'));
  check('3MF of one', f.name.endsWith('.3mf') && f.name.includes(names[0]), f.name);
  await clearAll();
  await press(rowOf(0), { button: 'right' });
  await item('Hide part');
  await clearAll();
  f = await saved(() => palette('Export STL'));
  check('a hidden part is left out, and that’s said', triangles(f) === 12 && new RegExp(`${names[0]} is hidden`).test(await toasts()), `${triangles(f)} ${await toasts()}`);
  await t.shot('export-hidden');
});

await part('A hidden part in a dialog', async () => {
  await t.fresh();
  await add('Arm', box(40, 10, 10));
  await add('Clamp', box(12, 12, 12, [60, 0, 0]));
  await t.settle(300);
  await t.fit();
  await press(rowOf(0), { button: 'right' });
  await item('Hide part');
  await S(() => document.querySelectorAll('.toast button').forEach((b) => b.click()));
  await t.command('fillet');
  await t.clickWorld(66, 0, 12);
  await t.type('radius', '1');
  const ghost = await amber(...(await t.toScreen(20, 0, 10)));
  check('none of a hidden part’s edges is drawn', ghost === 0, `${ghost}`);
  await t.shot('hidden-dialog');
  await cancel();
  await press(rowOf(0), { button: 'right' });
  await item('Show part');
  await t.settle(200);
});

await part('The dot of a snap', async () => {
  await t.fresh();
  await add('Sketch 1', sketch(rect(1, -20, -10, 40, 20)));
  await t.settle(300); await t.fit();
  { const b = await (await page.$('[data-feature="1"]')).boundingBox(); await page.mouse.click(b.x + 50, b.y + b.height / 2, { count: 2 }); }
  await page.waitForFunction(() => !!window.schmishape.session(), { timeout: 5000 });
  await t.settle(900);
  await page.keyboard.press('c');
  const spot = () => S(() => { const s = window.schmishape.session(); return s.screen([7, -10]); });
  const box0 = await (await page.$('[data-testid=viewport]')).boundingBox();
  const [px, py] = await spot(), [x, y] = [px + box0.x, py + box0.y];
  await page.mouse.move(x - 30, y + 40, { steps: 4 }); await page.mouse.move(x + 1, y + 1, { steps: 5 });
  // Drawn a while later on a busy computer.
  const dot = async (x, y) => { let n = 0; for (let i = 0; i < 20 && n <= 3; i++) { await t.wait(150); n = await amber(x, y, 9); } return n; };
  const on = await dot(x, y);
  // Over the tools at the bottom, where the pointer is off the view.
  await page.mouse.move(720, 868, { steps: 4 });
  await t.wait(300);
  const off = await amber(x, y, 9);
  check('it’s there under the pointer, and goes when that leaves the view', on > 3 && off === 0, `${on} ${off}`);
  await t.shot('snap-left');
  // Fitted with F, the view goes and the pointer stays.
  await page.mouse.move(x - 60, y + 60, { steps: 2 });
  const at = async () => { const [a, b] = await spot(); return [a + box0.x, b + box0.y]; }, away = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]);
  const first = await at();
  await page.mouse.wheel({ deltaY: -500 });
  // Until the view is where the wheel takes it, which on a busy computer is later, and starts later too.
  let near = first;
  for (let i = 0, still = 0; i < 80 && still < 3; i++) { await t.wait(100); const now = await at(); still = away(now, first) > 1 && away(now, near) < 0.01 ? still + 1 : 0; near = now; }
  // Aimed at again if the view had gone on after all.
  let shown = 0;
  for (let i = 0; i < 4 && shown <= 3; i++) {
    near = await at();
    await page.mouse.move(near[0] - 20, near[1] + 20, { steps: 3 }); await page.mouse.move(near[0] + 1, near[1] + 1, { steps: 4 });
    shown = await dot(...near);
  }
  await page.keyboard.press('f');
  await t.wait(700);
  const far = await at(), left = await amber(...far, 9);
  check('nor does it stay in the drawing when the view goes elsewhere', shown > 3 && left === 0 && Math.hypot(far[0] - near[0], far[1] - near[1]) > 20, `${shown} ${left} ${near} ${far}`);
  await page.keyboard.press('Escape'); await page.keyboard.press('Escape');
  await S(() => window.schmishape.session() && window.schmishape.finishSketch());
  await t.settle(500);
});

await part('Renaming a part', async () => {
  await t.fresh();
  await add('Arm', box(40, 10, 10));
  await add('Clamp', box(12, 12, 12, [60, 0, 0]));
  await t.settle(300);
  await press(rowOf(1));
  await page.keyboard.press('F2');
  await t.settle(200);
  check('F2 opens its name', await page.evaluate(() => document.activeElement?.tagName === 'INPUT' && !!document.activeElement.closest('.parts')));
  await page.keyboard.down('Control'); await page.keyboard.press('a'); await page.keyboard.up('Control');
  await page.keyboard.type('Jaw'); await page.keyboard.press('Enter');
  await t.settle(400);
  check('and it takes the name', /Jaw/.test(await page.$eval(rowOf(1), (e) => e.textContent)), await page.$eval(rowOf(1), (e) => e.textContent));
});

await part('What’s selected goes into the dialog', async () => {
  await t.fresh();
  await add('Plate', { type: 'solid', shape: 'cylinder', radius: 30, height: 6, mode: 'new_body', at: { origin: [0, 0, 0] } });
  await add('Sketch 1', sketch([circle(1, 20, 0, 3)], { origin: [0, 0, 6] }));
  await add('Drill', { type: 'extrude', sketch: 2, start: -6, length: 6, mode: 'remove' });
  await t.settle(300); await t.fit();
  for (const id of ['pattern-circular', 'pattern-linear', 'mirror']) {
    await press('[data-feature="3"]');
    await t.command(id);
    const v = await values();
    check(`${id} takes the feature selected`, v.copyType === 'feature' && JSON.stringify(v.of) === '[3]', JSON.stringify([v.copyType, v.of]));
    if (id === 'pattern-circular') {
      await t.shot('pattern-feature');
      await t.clickWorld(29.9, 0, 3).catch(() => {});
    }
    await cancel();
  }
});

await part('What’s selected suits other dialogs', async () => {
  await t.fresh();
  await add('A', box(40, 30, 20));
  await add('B', box(10, 10, 10, [60, 0, 0]));
  await add('Low', sketch([circle(1, 100, 0, 5)]));
  await add('High', sketch([circle(1, 100, 0, 3)], { origin: [0, 0, 20] }));
  await t.settle(300); await t.fit();
  const begin = async (id) => { await S((x) => window.schmishape.startFeature(x), id); await t.settle(400); return values(); };
  const holding = async (first, then) => { await press(first); await page.keyboard.down('Control'); await press(then); await page.keyboard.up('Control'); };
  await holding('[data-feature="3"]', '[data-feature="4"]');
  let v = await begin('loft');
  check('two sketches are a loft’s profiles', JSON.stringify((v.sections ?? []).map((x) => x.sketch)) === '[3,4]' && !(await text('dialog-error')), `${JSON.stringify(v.sections)} ${await text('dialog-error')}`);
  await cancel();
  for (const id of ['shell', 'delete-face']) {
    await press(rowOf(1));
    v = await begin(id);
    check(`${id}: a part selected isn’t all of its faces`, !(v.open ?? v.faces ?? []).length && !(await text('dialog-error')), `${JSON.stringify(v.open ?? v.faces)} ${await text('dialog-error')}`);
    await cancel();
  }
  await holding(rowOf(0), rowOf(1));
  v = await begin('boolean');
  check('two parts are what’s joined', JSON.stringify(v.tools) === '["f1","f2"]', JSON.stringify(v.tools));
  await cancel();
  await S(() => document.querySelectorAll('.toast button').forEach((b) => b.click()));
  await t.clickWorld(20, 12, 20);
  const face = await S(() => JSON.stringify([window.schmishape.selection?.(), window.schmishape.mode?.()]));
  v = await begin('shell');
  check('a face is what a shell opens', JSON.stringify(v.open) === '["f1:end"]', `${JSON.stringify(v.open)} ${face}`);
  await t.shot('shell-face');
  await cancel();
});

await part('Through all both ways', async () => {
  await t.fresh();
  await add('Box', box(40, 30, 20));
  await add('Sketch 1', { ...sketch([circle(1, 20, 0, 4)], { origin: [0, 15, 0], z: [0, -1, 0], x: [1, 0, 0] }) });
  await t.settle(300); await t.fit();
  await press('[data-feature="2"]');
  await t.command('extrude');
  await S(() => { window.schmishape.dialogSetValue('mode', 'remove'); window.schmishape.dialogSetValue('end', 'through_all'); });
  await t.settle(500);
  const one = (await t.state()).volume;
  if (await page.$('[data-field=both]')) await press('[data-field=both]');
  const both = (await t.state()).volume;
  check('it cuts to both sides', near(24000 - both, 2 * (24000 - one), 1e-3) && 24000 - one > 100, `${one} ${both}`);
  await t.shot('both');
  await t.accept();
  await t.edit(3);
  check('opened again it’s still on', await page.$eval('[data-field=both]', (e) => e.checked ?? e.getAttribute('aria-pressed') === 'true').catch(() => false));
  await cancel();
});

/** Where the bore through the ear is, along x and z. */
const bore = async (r = 5) => { const f = (await S(async () => JSON.parse((await window.schmishape.engine.call('faces_list')).text))).find((x) => x.surface === 'cylinder' && x.radius < r); return f?.axis ? [f.axis.point[0], f.axis.point[2], f.axis.point[1]] : null; };

await part('Hole in a round end of two fillets', async () => {
  await t.fresh();
  await add('Ear', box(44, 8, 16));
  await add('Fillet 1', { type: 'fillet', edges: { any: [{ between: ['f1:side.1', 'f1:start'] }, { between: ['f1:side.1', 'f1:end'] }] }, radius: 8 });
  await t.settle(300);
  const state = await t.state();
  check('the ear has its round end', state.steps.every((s) => s.state !== 'failed'), JSON.stringify(state.steps));
  await t.fit();
  for (const [how, dy] of [['on the seam', 0], ['on the round beside it', 9]]) {
    await t.command('hole');
    const [a, b] = await t.toScreen(44, 4, 8);
    await t.clickAt(a - 1, b + dy);
    await t.settle(600);
    const h = (await t.state()).features.at(-1);
    check(`a click ${how} drills by the round itself`, h.type === 'hole' && !!h.points?.[0]?.axis_of && !(await text('dialog-error')), JSON.stringify([h.type, h.plane, h.points, await text('dialog-error')]));
    const c = await bore();
    check('that’s the middle of the round', near(c?.[0], 36, 1e-6) && near(c?.[1], 8, 1e-6) && state.volume - (await t.state()).volume > 100, JSON.stringify(c));
    await t.shot(`ear-${dy}`);
    await cancel();
  }
});

/** The lines the Hole dialog lists its places in. */
const places = async () => (await text('dialog')).match(/\d+\. (Centre|Fixed place)[^\n]*?(?=\s*\d+\. |\s*A place on a flat face:|$)/g) ?? [];

await part('A hole that goes along with the ear', async () => {
  await t.fresh();
  await S(() => window.schmishape.mutate('parameter_set', { name: 'ear', value: 44 }));
  await add('Ear', { type: 'solid', shape: 'box', dx: 'ear', dy: 8, dz: 16, mode: 'new_body' });
  await add('Fillet 1', { type: 'fillet', edges: { any: [{ between: ['f1:side.1', 'f1:start'] }, { between: ['f1:side.1', 'f1:end'] }] }, radius: 8 });
  await t.settle(300); await t.fit();
  await t.command('hole');
  const [a, b] = await t.toScreen(44, 4, 8);
  await t.clickAt(a - 1, b + 2);
  await t.settle(500);
  check('it’s listed as the centre, with its size', (await places()).length === 1 && /Centre.*⌀16/.test((await places())[0]), (await places()).join());
  await t.accept();
  const id = (await t.state()).features.at(-1).id;
  await S(() => window.schmishape.mutate('parameter_set', { name: 'ear', value: 60 }));
  await t.settle(500);
  let c = await bore();
  check('a longer ear takes its hole along', near(c?.[0], 52, 1e-6) && near(c?.[1], 8, 1e-6), JSON.stringify(c));
  // Set down by its coordinates it's told apart, and stays.
  const h = (await t.state()).features.at(-1), side = h.plane;
  await S((id, h) => window.schmishape.mutate('feature_edit', { id, feature: h }), id, (({ id: _i, name: _n, numbers: _u, gone: _g, ...rest }) => ({ ...rest, points: [[4, 4], ...rest.points] }))(h));
  await t.edit(id);
  await t.settle(400);
  check('one at a fixed place says so beside it', /Fixed place/.test((await places())[0]) && /Centre/.test((await places())[1]), (await places()).join());
  const [ox, oy] = await t.toScreen(36, 0, 8);
  check('nothing is left to see at the place it had', (await amber(ox, oy, 12)) === 0, `${await amber(ox, oy, 12)}`);
  await t.shot('ear-places');
  await cancel();
  // The document's text says it, and takes it back.
  const written = await S(() => window.schmishape.documentText());
  check('and it’s in the text of the model', /axis_of|axis\(|middle/.test(typeof written === 'string' ? written : JSON.stringify(written)), JSON.stringify(written).slice(0, 700));
  // An ear without its rounds has no middle, which is said in words.
  await S(() => window.schmishape.mutate('feature_suppress', { id: 2, suppressed: true }).catch(() => {}));
  await t.settle(500);
  const step = (await t.state()).steps.at(-1);
  check('without its rounds the hole says what’s missing', step.state === 'failed' || !!step.error, JSON.stringify([side, step]));
  await t.shot('ear-gone');
});

await part('Something round selected first', async () => {
  await t.fresh();
  await add('Plate', box(60, 40, 5));
  await add('Boss', { type: 'solid', shape: 'cylinder', radius: 8, height: 12, mode: 'add', at: { origin: [37, 21, 0] } });
  await t.settle(300); await t.fit();
  await t.clickWorld(35, 20, 12);
  await t.command('hole');
  const h = (await t.state()).features.at(-1);
  check('is where the hole goes', h.type === 'hole' && h.points?.length === 1 && !!h.points[0].axis_of, JSON.stringify(h.points));
  await cancel();
  await press(rowOf(0));
  await t.command('hole');
  check('a part selected as a whole gives no places', (await values()).at.length === 0, JSON.stringify((await values()).at));
  await cancel();
  // Claude's tool takes it too.
  const tool = await S(async () => { const r = await window.schmishape.runTool('feature_add', { name: 'By Claude', feature: { type: 'hole', plane: 'f2:end', points: [{ axis_of: 'f2:side.0' }], diameter: 9, end: 'through_all' } }); return { bad: !!r.isError, text: r.content.map((c) => c.text ?? '').join(' ') }; });
  await t.settle(400);
  check('Claude’s feature_add takes one', !tool.bad && !/"(error|failed)":\s*"/.test(tool.text), `${tool.text.slice(0, 300)}`);
});

await part('A fixed place on something round', async () => {
  await t.fresh();
  await add('Plate', box(60, 40, 5));
  await add('Boss', { type: 'solid', shape: 'cylinder', radius: 8, height: 12, mode: 'add', at: { origin: [37, 21, 0] } });
  await add('Hole 1', { type: 'hole', plane: 'f2:end', points: [[37, 21]], diameter: 4, end: 'through_all' });
  await t.settle(300); await t.fit();
  const was = (await t.state()).features.at(-1);
  await t.edit(3);
  await t.settle(300);
  const [x, y] = await t.toScreen(37 + 8 * Math.SQRT1_2, 21 - 8 * Math.SQRT1_2, 12);
  await t.clickAt(x + 1, y + 1);
  await t.settle(500);
  const now = (await t.state()).features.at(-1);
  check('a click on the round makes the hole there follow, and adds none', now.points.length === 1 && !!now.points[0].axis_of, JSON.stringify([was.points, now.points, await text('dialog-error')]));
  await cancel();
});

await part('Print check on a rounded rim', async () => {
  await t.fresh();
  // The lamp's head: its rim is a flat ring, two fillets of 0.8 with 0.4 between them.
  const line = (id, a, b) => ({ id, type: 'line', start: a, end: b });
  await add('Sketch 1', sketch([line(1, [55, 0], [0, 0]), line(2, [0, 0], [0, 82.5]), line(3, [0, 82.5], [14, 82.5]), line(4, [14, 82.5], [14, 72.5]),
    {"id": 5, "type": "spline", "degree": 3, "points": [[14, 72.5], [14.000000000000002, 62.42922406080036], [31.534357417156983, 47.85381084788289], [44.866598746851466, 26.785064213412454], [54.347719876022566, 10.695385728064734], [55, -1.2539275637384995e-47]], "knots": [0, 0, 0, 0, 33.86071812045912, 51.18201585601798, 83.92817037374792, 83.92817037374792, 83.92817037374792, 83.92817037374792], "through_at": [0, 15.342165487530707, 33.73333222439388, 52.506656649452765, 67.30605869420732, 83.92817037374792]}], { origin: [0, 0, 0], z: [0, -1, 0], x: [1, 0, 0] }));
  await add('Bell', { type: 'revolve', sketch: 1, degrees: 360, mode: 'new_body', axis: { sketch: 1, line: 2 } });
  await add('Fillet 1', { type: 'fillet', edges: { between: ['f2:side.3', 'f2:side.4'] }, radius: 4, propagate: true });
  await add('Shell 1', { type: 'shell', open: ['f2:side.1'], thickness: 2 });
  await add('Fillet 2', { type: 'fillet', edges: { any: [{ between: ['f2:side.1', 'f2:side.5'] }, { between: ['f2:side.1', 'f4:side.5[f2:side.5]~0'] }] }, radius: 0.8, propagate: true });
  await t.settle(800);
  check('the head is built', (await t.state()).steps.every((s) => s.state !== 'failed'), JSON.stringify((await t.state()).steps));
  await t.fit();
  await t.command('print');
  await page.waitForSelector('[data-testid=print-panel][aria-busy=false]', { timeout: 90_000 });
  await t.settle(300);
  const says = await page.$eval('[data-testid=print-panel]', (e) => e.innerText.replace(/\n+/g, ' | '));
  check('it stands on its rim', !/No flat face|tip over/.test(says) && /13\d(\.\d+)? mm²/.test(says), says.slice(0, 700));
  check('and is as high as in the app', /82\.5\b/.test(says) && !/82\.5[1-9]/.test(says), says.slice(0, 300));
  await t.shot('print-rim');
  await page.click('[data-testid=print-panel] [aria-label^=Close]').catch(() => {});
});

await part('A full round on a plain ear', async () => {
  const lines = (l) => l.map((p, i) => ({ id: i + 1, type: 'line', start: p, end: l[(i + 1) % l.length] }));
  const FRONT = { origin: [0, 0, 0], z: [0, -1, 0], x: [1, 0, 0] };
  // Its round just touches the end, which a rounding error in the last digit took for a miss: the lamp's ear, 8 thick and
  // 16 high with its end at x 44, as drawn and with such an error, and a bar with its own.
  for (const [name, outline, plane, length, picks, most] of [
    ['the ear', [[0, 54], [44, 54], [44, 70], [0, 70]], FRONT, 8, ['side.1', 'side.2', 'side.3'], 44 * 16 * 8],
    ['the ear, a hair off', [[0, 54 - 7e-15], [44, 54 - 7e-15], [44, 70], [0, 70]], FRONT, 8, ['side.1', 'side.2', 'side.3'], 44 * 16 * 8],
    ['a bar', [[0, 2.3], [8, 2.3], [8, 9.9], [0, 9.9]], undefined, 44, ['side.1', 'end', 'side.3'], 44 * 8 * 7.6],
  ]) {
    await t.fresh();
    await add('Sketch 1', sketch(lines(outline), plane));
    await add('Ear', { type: 'extrude', sketch: 1, length, mode: 'new_body' });
    await t.settle(300);
    await t.fit();
    await t.command('full-round');
    for (const [k, face] of [['side1', picks[0]], ['middle', picks[1]], ['side2', picks[2]]]) await S((k, f) => window.schmishape.dialogSetValue(k, [f]), k, `f2:${face}`);
    await t.settle(600);
    const s = await t.state(), high = name === 'a bar' ? 7.6 : 16, wide = 8;
    const round = most - (high * high / 2 - Math.PI * high * high / 8) * wide;
    check(`${name} is round, though that only just touches the end`, s.features.length === 3 && !s.failed && near(s.volume, round, 1e-4), `${s.volume} for ${round} ${await text('dialog-error')}`);
    await cancel();
  }
});

await part('A sketch of points', async () => {
  await t.fresh();
  await t.command('sketch');
  await S(() => 0);
  await t.clickWorld(0, 0, 0).catch(() => {});
  await t.settle(500);
  if (await S(() => !!window.schmishape.session())) {
    await S(() => { const s = window.schmishape.session(); s.setTool ? s.setTool('point') : 0; });
    const c = await t.toScreen(10, 10, 0);
    await t.clickAt(c[0], c[1]);
    await S(() => window.schmishape.finishSketch());
    await t.settle(500);
  }
  check('one of points alone isn’t told it has no area', !/no closed area/.test(await toasts()) && (await t.state()).features.at(-1)?.sketch?.entities?.some((e) => e.type === 'point'), `${await toasts()} ${JSON.stringify((await t.state()).features.at(-1)?.sketch?.entities)}`);
});

await part('Units of variables', async () => {
  await t.fresh();
  await S(async () => { for (const [name, value] of [['wall', 2], ['gap', 0.2], ['turn', 30]]) await window.schmishape.mutate('parameter_set', { name, value }); });
  await add('Sketch 1', sketch(rect(1, 0, 0, 40, 30)));
  await add('Part', { type: 'extrude', sketch: 1, start: '-(14-2*wall)', length: '14-2*wall', mode: 'new_body', app: { dialog: { length: '14-2*wall', flip: true, symmetric: false, offsetOn: false, offset: '5', secondOn: false, second: '10' } } });
  await add('Shell', { type: 'shell', open: ['f2:end'], thickness: 1 });
  await add('Sketch 2', sketch(rect(1, 0, 0, 5, 5), { origin: [60, 0, 0] }));
  await add('Peg', { type: 'extrude', sketch: 4, start: '-(gap+6)', length: '(8+gap+6) + (gap+6)', mode: 'new_body', app: { dialog: { length: '8+gap+6', flip: false, symmetric: false, offsetOn: false, offset: '5', secondOn: true, second: 'gap+6' } } });
  await t.settle(500);
  await press('[data-testid=studio-own]');
  await t.settle(600);
  const table = await page.$$eval('.studio-row[data-studio]', (l) => l.map((e) => `${e.dataset.studio}:${/\d mm/.test(e.textContent)}`).join(' '));
  check('those of lengths all have mm', /wall:true/.test(table) && /gap:true/.test(table), table);
  await t.shot('units');
});

await part('Planes in a new Part Studio', async () => {
  await page.keyboard.press('Escape');
  await S(() => window.schmishape.tabs.createTab('part-studio'));
  await t.settle(400);
  await add('Box', box(40, 30, 20));
  await t.settle(300);
  await page.mouse.move(720, 450);
  await page.keyboard.press('p');
  await t.settle(300);
  const planes = () => S(() => window.schmishape.view.renderer.planes?.length ?? window.schmishape.view.renderer.quads?.length ?? -1);
  const eyes = () => page.$$eval('.geo-row', (l) => l.filter((e) => /Top|Front|Right/.test(e.textContent)).map((e) => e.classList.contains('off')));
  check('hidden beside a model', (await eyes()).every(Boolean), `${await eyes()} ${await planes()}`);
  await S(() => window.schmishape.tabs.createTab('part-studio'));
  await t.settle(500);
  check('an empty one shows them', (await eyes()).length === 3 && (await eyes()).every((x) => !x), `${await eyes()} ${await planes()}`);
  await t.shot('new-studio');
  await page.mouse.move(720, 450);
  await page.keyboard.press('p');
  await t.settle(300);
  check('and P hides them there too', (await eyes()).every(Boolean), `${await eyes()}`);
  await page.keyboard.press('p');
  await t.settle(300);
  check('and shows them', (await eyes()).every((x) => !x), `${await eyes()}`);
  await page.keyboard.press('p');
  await t.settle(300);
  check('and hides them again, shown as they were before', (await eyes()).every(Boolean), `${await eyes()}`);
  await page.keyboard.press('p');
  await t.settle(300);
});

await part('What a version says', async () => {
  await t.fresh();
  await S(() => window.schmishape.mutate('parameter_set', { name: 'arm', value: 44 }));
  await add('Sketch 1', { ...sketch(rect(1, 0, 0, 44, 16)), sketch: { format: 'coreshape-sketch', version: 1, entities: rect(1, 0, 0, 44, 16), constraints: [{ id: 1, type: 'distance', a: '1.start', b: '1.end', value: 'arm' }, { id: 2, type: 'fixed', a: '1.start' }, { id: 3, type: 'horizontal', a: '1' }].slice(0, 1) } });
  await add('Arm', { type: 'extrude', sketch: 1, length: 8, mode: 'new_body' });
  const made = (await t.state()).steps.map((x) => x.error ?? x.state).join();
  // Another drawn over the first's outline, as edges used in a sketch are.
  await add('Sketch 2', { type: 'constrained_sketch', plane: { origin: [0, 0, 8] }, sketch: { format: 'coreshape-sketch', version: 1, entities: rect(1, 0, 0, 10, 10), constraints: [] } });
  await t.settle(400);
  const text = () => S(() => window.schmishape.documentText());
  const was = JSON.parse(await text());
  was.features[2].on_face = 'f2:end';
  const now = structuredClone(was);
  now.parameters[0].value = 60;
  // What the kernel solves the sketches to then.
  for (const f of now.features.filter((x) => x.sketch?.entities)) for (const e of f.sketch.entities) for (const k of ['start', 'end']) if (e[k]?.[0] > 5) e[k][0] += 16;
  const said = (a, b) => S(async (a, b) => { const of = (d) => ({ 'schmishape.tabs': JSON.stringify({ tabs: [{ id: 't1', name: 'Part Studio 1', kind: 'part-studio', parent: null }], active: 't1', next: 2 }), 'schmishape.document.t1': JSON.stringify(d) }); return (await window.schmishape.changesBetween(of(a), of(b))).flatMap((g) => g.changes.map((c) => c.text)).join(' | '); }, a, b);
  const one = await said(was, now);
  check('a variable changed is one line, not one for each sketch that went along', /arm/.test(one) && !/curves moved/.test(one) && !one.includes(' | '), `${one} (${made})`);
  const drill = (points) => ({ ...was, next_id: 5, features: [...was.features.slice(0, 2), { id: 4, name: 'Hole 1', type: 'hole', plane: 'f2:end', points, diameter: 3, end: 'through_all' }] });
  const goes = await said(drill([[4, 4]]), drill([{ axis_of: 'f2:side.1' }]));
  check('a hole that goes along from now on is told', /Hole 1: .*go along with what’s round/.test(goes), goes);
});

await part('Restoring a version', async () => {
  await t.fresh();
  await add('Box', box(40, 30, 20));
  await S(() => window.schmishape.createVersion('First', ''));
  await S(() => window.schmishape.tabs.createTab('part-studio'));
  await t.settle(400);
  await add('Other', box(5, 5, 5));
  await S(() => window.schmishape.tabs.activateTab(window.schmishape.tabs.tabs()[0].id));
  await t.settle(400);
  await S(() => window.schmishape.createVersion('Second', ''));
  await S(() => window.schmishape.tabs.activateTab(window.schmishape.tabs.tabs().findLast((x) => x.kind === 'part-studio').id));
  await t.settle(400);
  await add('More', box(3, 3, 3, [20, 0, 0]));
  const here = await S(() => window.schmishape.tabs.activeTabId());
  await page.click('[data-command=versions], [aria-label=Versions]').catch(() => {});
  await page.waitForSelector('[data-testid=versions-panel]');
  await press('[data-version="Second"] .version-row');
  await page.waitForSelector('[data-version="Second"] [data-action=restore]');
  await Promise.all([page.waitForNavigation({ waitUntil: 'load' }), (async () => { await press('[data-version="Second"] [data-action=restore]'); await press('[data-action=confirm]'); })()]);
  await page.waitForFunction(() => window.schmishape?.engine && !window.schmishape.opens());
  await t.settle(1200);
  check('the version is back', (await t.state()).features.length === 1);
  check('in the tab it was asked for in', (await S(() => window.schmishape.tabs.activeTabId())) === here);
  check('with the panel still open', !!(await page.$('[data-testid=versions-panel]')));
  check('and it says so, and where what was there is', /as it was in “Second”.*“Before restoring Second”/.test(await toasts()), await toasts());
  await t.shot('restored');
  const back = await page.evaluateHandle(() => [...document.querySelectorAll('.toast button')].find((b) => /Go back/.test(b.textContent)) ?? null);
  if (back.asElement()) {
    await Promise.all([page.waitForNavigation({ waitUntil: 'load' }), back.asElement().click()]);
    await page.waitForFunction(() => window.schmishape?.engine && !window.schmishape.opens());
    await t.settle(1200);
  }
  check('Go back undoes it', (await t.state()).features.length === 2, `${(await t.state()).features.length}`);
});

await t.done();
