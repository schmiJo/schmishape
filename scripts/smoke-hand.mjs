// The app in the hand: real clicks and keys, as someone at the mouse and keyboard has them.
// Usage: node scripts/smoke-hand.mjs <url> <screenshot folder>
import { box, circle, last, open, rect, sketch } from './harness.mjs';

const t = await open('hand');
const { page, check, settle, wait, mutate, state } = t;
const only = process.env.ONLY?.split(',');
const start = await page.evaluate(() => { const c = window.schmishape.view.renderer.camera; return JSON.parse(JSON.stringify({ rot: c.rot, target: c.target, halfH: c.halfH })); });
/** Runs one part of the suite, from the first tab and the view the app opens with. */
const section = async (name, run) => {
  if (only && !only.includes(name)) return;
  console.log(name);
  await page.evaluate(async (start) => {
    const s = window.schmishape;
    await s.tabs.activateTab(s.tabs.tabs().find((x) => x.kind !== 'assembly').id);
    Object.assign(s.view.renderer.camera, start);
    s.view.renderer.invalidate();
  }, start);
  await settle(500);
  await run();
};
/** Presses something with the mouse, where it is on the screen. */
const press = async (selector) => { await page.locator(selector).click(); await settle(300); };
const key = async (k, ms = 300) => { await page.keyboard.press(k); await settle(ms); };
const focused = () => page.evaluate(() => { const e = document.activeElement; return e === document.body ? 'body' : `${e.tagName} ${e.getAttribute('aria-label') ?? ''}`; });
const undo = async () => { await page.keyboard.down('Control'); await page.keyboard.press('z'); await page.keyboard.up('Control'); await settle(300); };
const dialog = () => page.evaluate(() => document.querySelector('[data-testid=dialog] h3')?.textContent ?? null);
const add = (feature, name) => mutate('feature_add', name ? { feature, name } : { feature });

await section('enter', async () => {
  await t.fresh();
  await add(box(40, 30, 10));
  await add(sketch([...rect(1, 5, 5, 10, 8)], { origin: [0, 0, 10] }), 'Sketch 1');
  await settle();
  await t.fit();
  const tools = await page.$$eval('.toolbar [data-tools] [data-command]:not(:disabled)', (all) => all.filter((e) => e.offsetParent).map((e) => e.dataset.command).filter((c) => !['sketch', 'view.section', 'mass', 'flat-pattern'].includes(c)));
  const wrong = [], accepted = [];
  for (const id of tools) {
    await press('[data-feature="2"]');
    const had = (await state()).features.length;
    await press(`.toolbar [data-command="${id}"]`);
    const name = await dialog(), on = await focused();
    const ready = await page.$eval('[data-testid=dialog-ok]', (e) => !e.disabled).catch(() => null);
    if (name === null || on !== 'body') wrong.push(`${id}: ${name}, focus on ${on}`);
    await key('Enter');
    const after = await dialog();
    if (ready ? after !== null : after !== name) wrong.push(`${id}: Enter ${ready ? 'didn’t accept' : 'closed what isn’t ready'}`);
    if (ready) accepted.push(id);
    else await key('Escape');
    if ((await dialog()) !== null) { wrong.push(`${id}: Escape didn’t close`); await key('Escape'); }
    if (ready && (await state()).features.length > had) await undo();
    if ((await state()).features.length !== had) wrong.push(`${id}: left something behind`);
  }
  check('a tool clicked, then Enter accepts it and Esc closes it', !wrong.length, wrong.join('; ') || `${tools.length} tools, ${accepted.join(', ')} accepted`);

  await press('[data-feature="2"]');
  await press('.toolbar [data-command="extrude"]');
  await page.$$eval('[aria-label=Result] button', (b) => b.find((x) => x.textContent === 'New').setAttribute('data-here', ''));
  await press('[data-here]');
  await key('Enter');
  check('nor does a button in the dialog keep Enter for itself', (await dialog()) === null);

  await undo();
  await press('[data-feature="2"]');
  await page.focus('.toolbar [data-command="extrude"]');
  await key('Enter');
  check('with the keyboard a tool still opens its dialog', (await dialog())?.startsWith('Extrude') ?? false, `${await dialog()}`);
  const before = (await state()).features.length;
  await key('Enter');
  check('and Enter then accepts that', (await dialog()) === null && (await state()).features.length === before, `${await dialog()}`);
  await press('.toolbar [data-command="fillet"]');
  await page.keyboard.press('Tab');
  check('Tab goes on from the tool that was clicked', (await focused()).startsWith('BUTTON') || (await focused()).startsWith('INPUT'), await focused());
  await page.focus('[data-testid=dialog] [aria-label=Cancel]');
  await key('Enter');
  check('and Enter on Cancel cancels', (await dialog()) === null);

  await press('.toolbar [data-command="mirror"]');
  await page.select('[data-field=copyType]', 'feature');
  await press('[data-feature="1"]');
  await press('[data-plane="3"]');
  const count = (await state()).features.length;
  await key('Enter');
  check('a feature picked in the list for a mirror doesn’t open at Enter: the mirror is accepted', (await dialog()) === null && (await state()).features.length === count && last(await state()).type === 'mirror', `${await dialog()} ${last(await state()).type}`);
});

await section('ring', async () => {
  await t.fresh();
  await add(box(56, 46, 20));
  await add(sketch([circle(1, 14, 30, 5), circle(2, 14, 30, 2)], { origin: [0, 0, 20] }), 'Sketch 2');
  await settle();
  await key('1');
  await t.fit();
  const rows = () => page.$$eval('.pick-row', (r) => r.map((x) => x.textContent.replace(/\s+/g, " ").trim()));
  await press('[data-feature="2"]');
  await press('.toolbar [data-command="extrude"]');
  await page.$$eval('.pick-head .link', (l) => l[0].setAttribute('data-clear', ''));
  await press('[data-clear]');
  await t.clickWorld(17.5, 30, 20);
  check('after Clear, a click between two circles on a face takes the ring', /Sketch 2\s*65\.97/.test((await rows()).join()) && (await rows()).length === 1, (await rows()).join());
  await t.clickWorld(40, 10, 20);
  check('and one beside them the face', (await rows()).some((r) => r.startsWith('Flat face')) && (await rows()).length === 2, (await rows()).join());
  await page.$$eval('.pick-head .link', (l) => l[0].setAttribute('data-clear', ''));
  await press('[data-clear]');
  await page.$eval('[data-feature="2"] .row-eye', (e) => e.click());
  await settle(500);
  await t.clickWorld(17.5, 30, 20);
  check('with the sketch hidden by its eye, the face under it', (await rows()).length === 1 && (await rows())[0].startsWith('Flat face'), (await rows()).join());
  await t.shot('ring');
  await key('Escape');
});

/** Opens an empty sketch to draw in, and what there is to draw with. */
const draw = async () => {
  await add(sketch([]), 'Drawn');
  await settle();
  await page.evaluate(() => { const b = [...document.querySelectorAll('[data-feature]')].pop(); b.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })); });
  await page.waitForFunction(() => !!window.schmishape.session());
  await settle(500);
};
const at = (x, y) => page.evaluate((x, y) => { const s = window.schmishape.session(), b = document.querySelector('[data-testid=viewport]').getBoundingClientRect(), p = s.screen([x, y]); return [p[0] + b.left, p[1] + b.top]; }, x, y);
const move = async (x, y) => { const [a, b] = await at(x, y); await page.mouse.move(a, b, { steps: 2 }); await wait(60); };
const click = async (x, y) => { await move(x, y); await page.mouse.down(); await page.mouse.up(); await wait(120); };
const drawnNow = () => page.evaluate(async () => { const s = window.schmishape.session(), d = await s.settled(); return { ents: d.entities, cons: d.constraints, tool: s.tool[0](), sizes: s.sizing[0]()?.items.map((x) => x.label) ?? null, draft: s.draft?.kind ?? null, start: s.draft?.start ?? null }; });
const type = async (text) => { for (const k of text) { await (/[ -~]/.test(k) ? page.keyboard.press(k) : page.keyboard.sendCharacter(k)); await wait(30); } };
const dims = (d) => d.cons.filter((c) => ['distance', 'diameter', 'radius'].includes(c.type)).map((c) => `${c.type} ${c.value}`).join(', ');
const len = (l) => Math.hypot(l.end[0] - l.start[0], l.end[1] - l.start[1]);

await section('sizes', async () => {
  await t.fresh();
  await mutate('parameter_set', { name: 'mark', value: 12 });
  await draw();
  await key('g');
  await click(6, 4);
  await click(31, 19);
  await t.shot('sizes-open');
  check('a rectangle just drawn has its width and height open', (await drawnNow()).sizes?.join() === 'Width,Height', String((await drawnNow()).sizes));
  await type('40');
  await key('Tab', 50);
  await type('mark*2');
  await t.shot('sizes-typed');
  await key('Enter');
  let d = await drawnNow();
  check('a number goes to the first, Tab and an expression to the second, letters and all', dims(d) === 'distance 40, distance mark*2' && d.tool === 'rect', `${dims(d)}, ${d.tool}`);
  check('its first corner stays where it was clicked', t.near(d.ents[0].start[0], 6) && t.near(d.ents[0].start[1], 4) && t.near(len(d.ents[0]), 40) && t.near(len(d.ents[1]), 24), JSON.stringify(d.ents[0]));

  await key('l');
  await click(-40, 10);
  await click(-20, 22);
  await click(-10, 40);
  d = await drawnNow();
  const a = d.ents.at(-2), b = d.ents.at(-1);
  await type('3 cm');
  await key('Enter');
  d = await drawnNow();
  const c = d.ents.find((e) => e.id === b.id);
  const way = (l) => Math.atan2(l.end[1] - l.start[1], l.end[0] - l.start[0]);
  check('after a line of a chain a number is that line’s, and units are taken', t.near(len(c), 30) && t.near(way(c), way(b), 0.05) && len(a) > 0, `${len(c)}, turned ${way(c) - way(b)}`);
  check('and the chain goes on from its new end', d.draft === 'line' && t.near(d.start[0], c.end[0]) && t.near(d.start[1], c.end[1]), JSON.stringify([d.start, c.end]));
  await move(-40, 45);
  await type('20');
  await key('Enter');
  d = await drawnNow();
  check('a number typed while the next is drawn ends it at the pointer, that long', d.ents.length === c.id - d.ents[0].id + 2 && t.near(len(d.ents.at(-1)), 20), `${d.ents.length} ${len(d.ents.at(-1))}`);
  await key('Escape');
  check('Esc then ends the chain', (await drawnNow()).draft === null);

  await key('c');
  await click(-30, -25);
  await click(-20, -25);
  await type('1');
  await key('Escape');
  d = await drawnNow();
  check('Esc leaves a circle without a dimension, and the tool on', !dims(d).includes('diameter') && d.sizes === null && d.tool === 'circle', `${dims(d)} ${d.tool}`);
  await click(0, -30);
  await click(8, -30);
  await click(20, -30);
  await click(25, -30);
  await type('9.5');
  await key('Enter');
  d = await drawnNow();
  check('drawing on leaves the one before without', dims(d).match(/diameter/g)?.length === 1 && d.ents.at(-1).radius === 4.75 && t.near(d.ents.at(-2).radius, 8, 0.02), dims(d));

  await key('a');
  await click(40, -10);
  await click(60, -10);
  await click(50, -2);
  await type('15');
  await key('Enter');
  d = await drawnNow();
  check('an arc takes its radius', dims(d).includes('radius 15') && t.near(d.ents.at(-1).radius, 15), dims(d));

  await page.evaluate(() => window.schmishape.session().setTool('slot'));
  await click(-60, -40);
  await click(-35, -40);
  await click(-45, -36);
  d = await drawnNow();
  const centre = d.ents.at(-5);
  check('a slot drawn level is told to stay level', d.cons.some((x) => x.type === 'horizontal' && x.a === `${centre.id}`));
  await type('32');
  await key('Tab', 50);
  await type('5 mm');
  await key('Enter');
  d = await drawnNow();
  const now = d.ents.find((e) => e.id === centre.id);
  check('a slot takes its length and width, and stays level', t.near(len(now), 32) && t.near(now.end[1], now.start[1]) && t.near(d.ents.at(-1).radius, 2.5), `${dims(d)} ${JSON.stringify(now)}`);
  await t.shot('sizes');
  await key('r');
  await click(50, 20);
  await click(70, 30);
  await type('nothing'.slice(0, 0) + '2*nowhere');
  await key('Enter', 600);
  d = await drawnNow();
  check('one that can’t be worked out stays open', d.sizes?.length === 2, `${d.sizes}`);
  await key('Escape');
  await key('Escape');
  await key('Escape');
});

const said = () => page.evaluate(() => { const all = [...document.querySelectorAll('.toast')].map((e) => e.textContent); document.querySelectorAll('.toast button').forEach((b) => b.click()); return all.join(' '); });
const fill = async (selector, text) => { await page.click(selector, { count: 3 }); await page.keyboard.press('Backspace'); await page.type(selector, text, { delay: 25 }); };

await section('units', async () => {
  await t.fresh();
  await press('[aria-label="Add a variable"]');
  const wrong = [];
  const cases = [['100 mm', 100], ['2.5cm', 25], ['1 m', 1000], ['1/2 in', 12.7], ['3"', 76.2], ['45°', 45], ['30 deg', 30], ['(v1 + 1) cm', 1010]];
  for (const [i, [typed]] of cases.entries()) {
    await type(`v${i + 1}`);
    await key('Enter', 60);
    await type(typed);
    await key('Enter', 400);
  }
  const env = await page.evaluate(() => ({ ...window.schmishape.doc.env }));
  for (const [i, [typed, want]] of cases.entries()) if (!t.near(env[`v${i + 1}`], want, 1e-9)) wrong.push(`${typed} came to ${env[`v${i + 1}`]}`);
  check('variables take units, one after another by Enter', !wrong.length, wrong.join('; ') || `${cases.length}`);
  await type('bad');
  await key('Enter', 60);
  await type('5 foo');
  await key('Enter', 500);
  const why = await said();
  check('an unknown unit is called one', why.includes('“foo” isn’t a unit') && !why.includes('unexpected'), why);
  await key('Escape');
  check('Esc closes the row for a new one', !(await page.$('.variable-row.adding')));

  await add(sketch([...rect(1, 0, 0, 40, 30)]), 'Sketch 1');
  await settle();
  await press(`[data-feature="${last(await state()).id}"]`);
  await press('.toolbar [data-command="extrude"]');
  await fill('[data-field=length]', '3 cm');
  await key('Enter', 600);
  const f = last(await state());
  check('a dialog’s length too, kept in mm', f.type === 'extrude' && f.length === 30, JSON.stringify(f).slice(0, 200));
  await page.evaluate(() => { const b = [...document.querySelectorAll('[data-feature]')].pop(); b.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })); });
  await settle(500);
  await fill('[data-field=length]', '10 m');
  await wait(100);
  const during = (await state()).size ?? null;
  await type('m');
  await settle(500);
  await fill('[data-field=length]', '20°');
  await settle(300);
  const hint = await page.$eval('[data-testid=field-problem]', (e) => e.textContent).catch(() => null);
  check('an angle for a length is refused, beside the field', hint?.includes('can’t be an angle') ?? false, `${hint}, ${during}`);
  await fill('[data-field=length]', '10 mm');
  await key('Enter', 600);
  check('and 10 mm is ten', last(await state()).length === 10 && (await dialog()) === null, `${last(await state()).length}`);
  const r = await page.evaluate(() => window.schmishape.runTool('feature_add', { feature: { type: 'solid', shape: 'box', dx: '2 cm', dy: '1 in', dz: 'v1 / 2 mm', mode: 'new_body' } }));
  const b = last(await state());
  check('Claude’s tools take them as well', b.dx === 20 && b.dy === 25.4, JSON.stringify(b).slice(0, 200) + JSON.stringify(r).slice(0, 200));
});


await section('holes', async () => {
  await t.fresh();
  await add(box(60, 40, 10));
  const P = (id, x, y, construction) => ({ id, type: 'point', at: [x, y], ...(construction ? { construction } : {}) });
  await add(sketch([P(1, 10, 10), P(2, 50, 10), P(3, 30, 20, true), P(4, 90, 10)], { origin: [0, 0, 10] }), 'Spots');
  await settle();
  await t.fit();
  const rows = () => page.$$eval('[data-pick=at] .pick-row', (r) => r.map((x) => x.textContent.replace(/\s+/g, ' ').trim()));
  await press('.toolbar [data-command="hole"]').catch(() => t.command('hole'));
  if ((await dialog()) === null) await t.command('hole');
  check('a hole takes no points by itself', (await rows()).length === 0, (await rows()).join());
  await press('[data-feature="2"]');
  check('a sketch picked in the list gives the points drawn in it, not a rectangle’s middle', (await rows()).length === 3, (await rows()).join());
  await settle(500);
  const error = () => page.$eval('[data-testid=dialog] .dialog-error', (e) => e.textContent).catch(() => null);
  check('a hole that misses says which point, and what to press', /point 3, \(90, 10, 10\)/.test((await error()) ?? '') && /Flip direction, beside Termination/.test(await error()) && !/opposite/.test(await error()), `${await error()}`);
  await t.shot('hole-misses');
  await page.$$eval('[data-pick=at] .pick-row button', (b) => b.at(-1).click());
  await settle(500);
  check('without that one it drills the two', (await error()) === null && t.near((await state()).volume, 24000 - 2 * Math.PI * 3.3 ** 2 * 10, 5e-3), `${await error()} ${(await state()).volume}`);
  await key('Escape');
});

await section('clash', async () => {
  await t.fresh();
  await draw();
  await key('g');
  await click(6, 4);
  await click(31, 19);
  await type('40');
  await key('Enter');
  // The top is as long as the bottom, so a second width says the same again.
  await key('d');
  await click(20, 4);
  await click(20, -4);
  await settle(400);
  const rows = () => page.$$eval('.clash-row .clash-size', (r) => r.map((x) => x.textContent)).catch(() => []);
  check('a size that’s said already names both', (await rows()).join() === 'Length 40, just typed,Length 40', (await rows()).join());
  await page.click('.clash-row:first-of-type .btn');
  await settle(400);
  let d = await drawnNow();
  check('and can follow, driven', d.cons.filter((c) => c.type === 'distance').length === 2 && d.cons.filter((c) => c.reference).length === 1, JSON.stringify(d.cons.filter((c) => c.type === 'distance')));
  const [firm, driven] = [d.cons.find((c) => c.type === 'distance' && !c.reference).id, d.cons.find((c) => c.reference).id];
  await page.evaluate((id) => window.schmishape.session().setDimension(id, '50'), driven);
  await settle(500);
  check('a size that doesn’t fit names the two as they read', (await rows()).join() === 'Length 50, just typed,Length 40' && !/c\d|starting/.test(await page.$eval('[data-testid=size-clash]', (e) => e.textContent)), (await rows()).join());
  await t.shot('clash');
  await page.click(`[data-clash="${firm}"] .btn:last-of-type`);
  await settle(500);
  d = await drawnNow();
  check('deleting the old one from there lets the new one in', dims(d) === 'distance 50' && (await rows()).length === 0 && t.near(len(d.ents[0]), 50), dims(d));
  await key('Escape');
  await key('Escape');
});

/** The colour of the view at a place in the model, 0 to 255. */
const colour = async (x, y, z) => {
  const [a, b] = await t.toScreen(x, y, z), png = await page.screenshot({ encoding: 'base64' });
  return page.evaluate(async (src, a, b) => {
    const img = new Image();
    img.src = `data:image/png;base64,${src}`;
    await img.decode();
    const c = document.createElement('canvas');
    c.width = img.width; c.height = img.height;
    const g = c.getContext('2d');
    g.drawImage(img, 0, 0);
    return [...g.getImageData(Math.round(a), Math.round(b), 1, 1).data.slice(0, 3)];
  }, png, a, b);
};
const alike = (a, b) => a.every((v, i) => Math.abs(v - b[i]) < 6);

await section('section', async () => {
  await t.fresh();
  await add(box(60, 40, 20));
  await add(box(52, 32, 18, [4, 4, 2], 'remove'), 'Hollow');
  await settle();
  await key('0');
  await t.fit();
  await press('.toolbar [data-command="view.section"]').catch(() => t.command('view.section'));
  if (!(await page.$('.section-bar'))) await t.command('view.section');
  for (const [plane, middle] of [['Right', '30'], ['Front', '-20'], ['Top', '10']]) {
    await page.$$eval('.section-bar button', (b, p) => b.find((x) => x.textContent === p).click(), plane);
    const at = await page.$eval('[data-testid=section-offset]', (e) => e.value);
    check(`${plane} cuts through the middle, so some of the model stays`, at === middle, at);
  }
  await settle(300);
  await fill('[data-testid=section-offset]', '10');
  await page.keyboard.press('Enter');
  await settle(500);
  await t.shot('section');
  const cut = [159, 168, 176];
  const wall = await colour(30, 2, 10), floor = await colour(30, 20, 2), other = await colour(58, 20, 10), inner = await colour(30, 36, 6);
  check('a cut through a hollow part fills its walls', alike(wall, cut) && alike(other, cut), `${wall} ${other}`);
  check('and shows the hollow, its floor and its far wall', !alike(floor, cut) && !alike(inner, cut), `${floor} ${inner}`);
  await page.$eval('[aria-label="Close the section view"]', (e) => e.click());
});

await section('hide', async () => {
  await t.fresh();
  await add(box(20, 20, 10));
  await add(box(20, 20, 10, [40, 0, 0]));
  await add(box(20, 20, 10, [80, 0, 0]));
  await add(sketch([circle(1, 10, 50, 4)]), 'Pin');
  await settle();
  await t.fit();
  const off = () => page.$$eval('.geo-row[data-body].off', (r) => r.map((x) => x.dataset.body).join());
  const eye = async (body) => { await page.$eval(`.geo-row[data-body="${body}"] .row-eye`, (e) => e.click()); await settle(200); };
  await eye('f2');
  await press('[data-feature="4"]');
  await press('.toolbar [data-command="extrude"]');
  await settle(500);
  check('a part hidden stays hidden as a dialog’s preview adds one', (await off()) === 'f2', await off());
  await eye('f3');
  await eye('f2');
  await fill('[data-field=length]', '7');
  await settle(300);
  await key('Enter', 600);
  check('what’s hidden or shown in a dialog stays so after it', (await off()) === 'f3', await off());

  await page.evaluate(async () => {
    const s = window.schmishape, studio = s.tabs.activeTabId(), a = s.tabs.tabs().find((x) => x.kind === 'assembly');
    await s.tabs.activateTab(a.id);
    await s.assembly.assemblyRead();
    await s.assembly.insertParts(studio, 'f1');
    await s.assembly.insertParts(studio, 'f2');
  });
  await settle(500);
  const hidden = () => page.evaluate(() => window.schmishape.assembly.asm().instances.map((i) => i.hidden).join());
  await page.evaluate(() => { const a = window.schmishape.assembly; a.setHidden(a.asm().instances[1].id, true); a.startMate('fastened'); });
  await settle(300);
  await page.$$eval('.asm-row .row-eye', (e) => { e[1].click(); });
  await settle(200);
  await page.$$eval('.asm-row .row-eye', (e) => { e[0].click(); });
  await settle(200);
  await page.evaluate(() => window.schmishape.assembly.updateDraft({ flip: true }));
  await settle(300);
  check('what’s hidden or shown with a mate’s dialog open isn’t undone by the next change', (await hidden()) === 'true,false', await hidden());
  const offset = await page.evaluate(async () => { const a = window.schmishape.assembly; await a.typeInMate('offset.z', '1.5 cm'); return a.mateDraft().offset.z; });
  check('a mate’s offset takes units', offset === 15, `${offset}`);
  await key('Escape');
  check('nor by Cancel', (await hidden()) === 'true,false' && !(await page.evaluate(() => !!window.schmishape.assembly.mateDraft())), await hidden());
});

await section('small', async () => {
  await t.fresh();
  await add(box(20, 20, 10));
  await settle();
  await page.evaluate(() => document.activeElement?.blur());
  const all = async () => { await page.keyboard.down('Control'); await page.keyboard.press('a'); await page.keyboard.up('Control'); await settle(200); };
  await all();
  check('Ctrl A doesn’t mark the page', (await page.evaluate(() => String(getSelection()))) === '');
  await page.evaluate(() => { delete window.showSaveFilePicker; window.showSaveFilePicker = undefined; });
  const quiet = [];
  for (const id of await page.evaluate(() => ['save', 'save.document', 'export.stl', 'export.step'])) {
    await said();
    await page.keyboard.down('Control'); await page.keyboard.press('k'); await page.keyboard.up('Control');
    await settle(200);
    await page.keyboard.type({ save: 'Save this Part', 'save.document': 'Save the whole document', 'export.stl': 'Export STL', 'export.step': 'Export STEP' }[id]);
    await settle(200);
    const title = await page.$eval('.palette [aria-selected=true], .palette .selected', (e) => e.textContent).catch(() => '?');
    await page.keyboard.press('Enter');
    await settle(900);
    const toast = await said();
    if (!/Saved .+/.test(toast)) quiet.push(`${id} (${title}): ${toast}`);
  }
  check('every save and export says so', !quiet.length, quiet.join('; '));
  await t.fit();
  await draw();
  await key('g');
  await click(2, 22);
  await click(14, 28);
  await key('Escape');
  await all();
  const picked = await page.evaluate(() => { const s = window.schmishape.session(); return [s.selection[0]().join(), s.tool[0](), s.data.entities.length]; });
  check('in a sketch it takes everything drawn', picked[0].split(',').length === 4, picked.join(' '));
  await key('Escape');
  await key('d');
  await click(8, 22);
  // Clear of the part's edges, which would be measured to.
  await click(5, 25);
  await page.waitForSelector('[data-testid=dim-input]');
  await page.type('[data-testid=dim-input]', '(100 + 20 / 2 - 3 * 4) / 3 + 0.25 * 8');
  const room = await page.$eval('[data-testid=dim-input]', (e) => [e.scrollWidth, e.clientWidth]);
  check('a long expression fits its box', room[0] <= room[1], room.join());
  await t.shot('long');
  await key('Escape');
  await key('Escape');
});

await section('enter-elsewhere', async () => {
  await t.fresh();
  await add(box(20, 20, 10));
  await add(box(20, 20, 10, [40, 0, 0]));
  await settle();
  await page.evaluate(async () => {
    const s = window.schmishape, studio = s.tabs.activeTabId();
    await s.tabs.activateTab(s.tabs.tabs().find((x) => x.kind === 'assembly').id);
    await s.assembly.assemblyRead();
    if (!s.assembly.asm().instances.length) await s.assembly.insertParts(studio, null);
  });
  await settle(600);
  const open = () => page.evaluate(() => { const a = window.schmishape.assembly; return a.mateDraft() ? a.mateDraft().type : a.extraDraft()?.kind ?? null; });
  const wrong = [];
  const tools = await page.$$eval('.toolbar [data-command^="asm."]:not(:disabled)', (all) => all.filter((e) => e.offsetParent).map((e) => e.dataset.command).filter((c) => /mate|pattern|replicate|relation|explode/.test(c)));
  let opened = 0;
  for (const id of tools) {
    await page.evaluate(() => window.schmishape.assembly.selectInstances([window.schmishape.assembly.asm().instances[0].id]));
    await press(`.toolbar [data-command="${id}"]`);
    const kind = await open();
    if (!kind) { await key('Escape'); continue; }
    opened++;
    if ((await focused()) !== 'body' && !(await focused()).startsWith('INPUT')) wrong.push(`${id}: focus on ${await focused()}`);
    const before = await page.evaluate(() => window.schmishape.assembly.asm().next);
    await key('Enter');
    const after = await open();
    if (after !== null && (after !== kind || before !== (await page.evaluate(() => window.schmishape.assembly.asm().next)))) wrong.push(`${id}: Enter made it ${after}`);
    if (after !== null) await key('Escape');
    if ((await open()) !== null) { wrong.push(`${id}: Escape didn’t close`); await key('Escape'); }
  }
  check('in an assembly Enter and Esc go to the dialog a tool opened too', !wrong.length && opened > 5, wrong.join('; ') || `${opened} of ${tools.length}`);
});

await t.done();
