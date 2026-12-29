// What a person trying to break the app ran into: a tool started while another is open, corners rounded in a sketch without
// sizes, letters typed before a text's box is there, and messages in the kernel's own words. With the mouse and the keys.
// Usage: node scripts/smoke-everyday.mjs <url> <screenshot folder>
import { box, circle, open, rect, sketch } from './harness.mjs';

const t = await open('everyday');
const { page, check, settle, shot, near, state, clickAt } = t;
const press = async (key, ...held) => { for (const h of held) await page.keyboard.down(h); await page.keyboard.press(key); for (const h of held.reverse()) await page.keyboard.up(h); await settle(300); };
const names = async () => (await state()).features.map((f) => f.name).join();
const toast = () => page.$$eval('.toast', (e) => e.map((x) => x.textContent).join(' | '));
const dialog = () => page.$eval('[data-testid=dialog]', (e) => e.getAttribute('aria-label') ?? '').catch(() => null);

console.log('one tool after another');
await t.mutate('feature_add', { name: 'Sketch 1', feature: sketch(rect(1, 0, 0, 40, 30)) });
await settle(300);
const extrude = async (depth) => { await page.click('[data-feature="1"]'); await press('E', 'Shift'); if (depth) await t.type('length', depth); };
await extrude('70');
await t.command('fillet');
let s = await state();
check('an extrude with a depth typed is kept when another tool is started', s.features.length === 2 && near(s.volume, 40 * 30 * 70) && !!(await dialog()), `${await names()} ${s.volume}`);
await press('Escape');
await press('z', 'Control');
check('and it’s one step to undo', (await state()).features.length === 1, await names());
await extrude();
await t.command('revolve');
await press('Escape');
check('one that was only opened leaves nothing behind', (await state()).features.length === 1, await names());
await extrude('12');
await page.evaluate(() => window.schmishape.tabs.activateTab(window.schmishape.tabs.tabs().find((x) => x.kind === 'assembly').id));
await settle(500);
await page.evaluate(() => window.schmishape.tabs.activateTab('t1'));
await settle(700);
s = await state();
check('going to another tab keeps it too', s.features.length === 2 && near(s.volume, 40 * 30 * 12), `${await names()} ${s.volume}`);
await page.evaluate(() => document.activeElement?.blur());
await press('Escape');
await press('S', 'Shift');
await press('F', 'Shift');
check('a feature’s tool ends the picking of a plane for a sketch', !(await page.$('.banner')) && !!(await dialog()), String(await dialog()));
await press('Escape');

console.log('in a sketch');
const ents = () => page.evaluate(() => JSON.parse(JSON.stringify(window.schmishape.session().data.entities)));
const openSketch = async (entities) => {
  await page.evaluate(() => (window.schmishape.session() ? window.schmishape.finishSketch() : null));
  await t.fresh();
  await t.mutate('feature_add', { name: 'Sketch 1', feature: sketch(entities) });
  await settle(300);
  await t.edit(1);
  await page.waitForFunction(() => window.schmishape.session?.());
  await settle(500);
};
const at = (x, y) => t.toScreen(x, y, 0);
await openSketch(rect(1, 0, 0, 47, 46));
await press('F', 'Shift');
await clickAt(...(await at(0, 46)));
await settle(500);
const size = async () => { const pts = (await ents()).filter((e) => e.type === 'line').flatMap((e) => [e.start, e.end]); return [0, 1].map((k) => Math.max(...pts.map((p) => p[k])) - Math.min(...pts.map((p) => p[k]))); };
check('a corner can be rounded', (await ents()).some((e) => e.type === 'arc'), JSON.stringify(await size()));
for (const r of ['5', '2', '15']) {
  if (!(await page.$('[data-testid=dim-input]'))) {
    const label = await page.evaluate(() => { const s = window.schmishape.session(); const c = s.data.constraints.find((x) => x.type === 'radius'); s.openEditor(c.id); return c.id; });
    if (!label) break;
    await settle(200);
  }
  await page.$eval('[data-testid=dim-input]', (e) => { e.focus(); e.select(); });
  await page.keyboard.type(r);
  await page.keyboard.press('Enter');
  await settle(500);
  const [w, h] = await size(), arc = (await ents()).find((e) => e.type === 'arc');
  check(`a radius of ${r} leaves the sides where they are`, near(w, 47, 1e-6) && near(h, 46, 1e-6) && near(arc.radius, Number(r), 1e-6), JSON.stringify([w, h, arc.radius]));
}
await shot('rounded');
const label = () => page.evaluate(() => { const s = window.schmishape.session(); return s.data.constraints.find((x) => x.type === 'radius').value; });
await page.evaluate(() => { const s = window.schmishape.session(); s.openEditor(s.data.constraints.find((x) => x.type === 'radius').id); });
await settle(200);
await page.$eval('[data-testid=dim-input]', (e) => { e.focus(); e.value = ''; });
await page.keyboard.press('Enter');
await settle(200);
check('emptied, a size stays as it was', Number(await label()) === 15 && !(await page.$('[data-testid=dim-input]')), String(await label()));

const level = [circle(1, 0, 0, 12), circle(2, 20, 0, 9)];
await openSketch(level);
await page.evaluate(async () => { const s = window.schmishape.session(); await s.change((d) => d.constraints.push({ id: s.nextConstraint++, type: 'horizontal', a: '1.center', b: '2.center' })); s.selection[1](['1', '2']); s.useConstraint('concentric'); });
await settle(900);
let [a, b] = await ents();
check('circles whose centers are level already can be made concentric', Math.hypot(a.center[0] - b.center[0], a.center[1] - b.center[1]) < 1e-6 && near(a.radius, 12) && near(b.radius, 9), JSON.stringify([a.center, b.center, await toast()]));
await page.evaluate(() => { const s = window.schmishape.session(); s.selection[1](['1', '2']); s.useConstraint('concentric'); });
await settle(600);
check('and are told so when they are', /already held/.test(await toast()) || !!(await page.$('[data-testid=size-clash]')), await toast());

await openSketch(rect(1, 0, 0, 40, 30));
await page.evaluate(() => window.schmishape.session().setTool('text'));
{
  const [x, y] = await at(5, 10);
  await page.mouse.move(x, y);
  await page.mouse.down(); await page.mouse.up();
  await page.keyboard.type('ABC');
}
await page.waitForSelector('[data-testid=text-input]', { timeout: 10000 });
await settle(200);
await page.keyboard.type('D');
check('letters typed at once go into a new text', (await page.$eval('[data-testid=text-input]', (e) => e.value)) === 'ABCD' && (await page.evaluate(() => window.schmishape.session().tool[0]())) === 'text', await page.$eval('[data-testid=text-input]', (e) => e.value));
await page.keyboard.press('Enter');
await settle(400);
check('and into the sketch', (await page.evaluate(() => window.schmishape.session().data.texts[0].text)) === 'ABCD');

await page.evaluate(() => window.schmishape.finishSketch());
await openSketch([{ id: 1, type: 'line', start: [0, 0], end: [40, 0] }, { id: 2, type: 'line', start: [0, 20], end: [40, 26] }, { id: 3, type: 'line', start: [60, 5], end: [66, 30] }]);
const keyed = async (key, picks, ...held) => { await page.evaluate((k) => window.schmishape.session().selection[1](k), picks); await press(key, ...held); await settle(400); return page.evaluate(() => window.schmishape.session().data.constraints.map((c) => c.type).join()); };
const said3 = [await keyed('b', ['1', '2']), await keyed('i', ['1.end', '2.end']), await keyed('v', ['3'])].map((x) => x.split(',').at(-1));
check('B, I and V are Onshape’s Parallel, Coincident and Vertical', said3.slice(0, 3).join() === 'parallel,coincident,vertical', said3.join());
// Each in a sketch of its own, so that none is refused for what another holds already.
const each = [['h', [2]], ['t', [2, 4]], ['e', [1, 2]], ['O', [4, 5], 1], ['L', [1, 3], 1], ['M', ['6', '1'], 1], ['J', [2], 1]], kinds = [];
for (const [k, picks, shift] of each) {
  await page.evaluate(() => window.schmishape.finishSketch());
  await openSketch([{ id: 1, type: 'line', start: [0, 0], end: [40, 0] }, { id: 2, type: 'line', start: [0, 20], end: [40, 26] }, { id: 3, type: 'line', start: [60, 5], end: [66, 30] }, circle(4, 20, 40, 6), circle(5, 50, 45, 4), { id: 6, type: 'point', at: [18, 8] }]);
  kinds.push((await keyed(k, picks.map(String), ...(shift ? ['Shift'] : []))) || `none for ${k}: ${await toast()}`);
}
check('and so are the other constraints’ keys', kinds.join() === 'horizontal,tangent,equal,concentric,perpendicular,midpoint,fix', kinds.join());

console.log('in words');
await page.evaluate(() => window.schmishape.finishSketch());
const odd = /\bf\d+\b|entity \d|[{}]|\d\.\d{5}/;
await t.fresh();
const gap = [[[0, 0], [40, 0]], [[40, 0], [40, 30]], [[40, 30], [0, 30]], [[0, 30], [0, 2]]].map(([p, q], i) => ({ id: i + 1, type: 'line', start: p, end: q }));
await t.mutate('feature_add', { name: 'Sketch 1', feature: sketch(gap) });
await settle(300);
await page.click('[data-feature="1"]');
await press('E', 'Shift');
await settle(500);
await shot('open');
const said = async () => ({ dialog: await page.$eval('[data-testid=dialog-error], [data-testid=dialog-blocked]', (e) => e.textContent).catch(() => ''), corner: await page.$eval('.status-failed', (e) => e.textContent.trim()).catch(() => '') });
let w = await said();
check('an open outline says where it’s open, and nothing of the kernel’s', /open end at \(0, [02]\)/.test(w.dialog) && !odd.test(w.dialog) && !odd.test(w.corner), JSON.stringify(w));
await press('Escape');
await t.fresh();
await t.mutate('feature_add', { name: 'Block', feature: box(30, 20, 10) });
await t.mutate('feature_add', { name: 'Hollow', feature: { type: 'shell', thickness: 2 } });
await t.mutate('feature_edit', { id: 1, feature: box(3, 20, 10) }).catch(() => {});
await t.mutate('feature_add', { name: 'After', feature: box(5, 5, 5, [50, 0, 0], 'new_body') });
await settle(300);
w = await said();
check('a wall that’s too thick is told without the kernel’s names', w.corner.startsWith('Hollow: ') && !odd.test(w.corner), w.corner);
check('and what comes after it is marked as not built', !!(await page.$('[data-testid=feature-blocked]')), JSON.stringify((await state()).steps));
await t.fresh();
await t.mutate('feature_add', { name: 'Block', feature: box(30, 20, 10) });
await settle(300);
const face = (await page.evaluate(async () => { const b = window.schmishape; return b.view.renderer.camera.project([15, 10, 10]); }));
const v = await page.$eval('[data-testid=viewport]', (e) => { const q = e.getBoundingClientRect(); return [q.left, q.top]; });
await page.mouse.move(face[0] + v[0], face[1] + v[1], { steps: 3 });
await settle(400);
const hover = await page.$eval('.status-left', (e) => e.textContent);
check('a face under the pointer is told by its kind and size alone', /^Flat face\s+600 mm²$/.test(hover.trim()), hover);

console.log('variables');
await page.click('[aria-label="Add a variable"]');
await settle(200);
const adds = async (name, value) => { await page.$eval('[aria-label="New variable name"]', (e) => { e.value = ''; e.focus(); }); await page.keyboard.type(name); await page.keyboard.press('Enter'); await page.$eval('[aria-label="New variable value"]', (e) => { e.value = ''; e.focus(); }); await page.keyboard.type(value); await page.keyboard.press('Enter'); await settle(400); };
await adds('w', '25');
await adds('w', '9');
const params = () => page.evaluate(() => JSON.parse(JSON.stringify(window.schmishape.doc.parameters)).map((p) => `${p.name}=${p.value}`).join());
check('a name that’s taken isn’t overwritten', (await params()) === 'w=25' && /already/.test(await toast()), `${await params()} ${await toast()}`);
await adds('2x', '4');
check('and a name that starts with a digit is refused for that', /can’t start with a digit/.test(await toast()), await toast());

console.log('a mate');
const does = async (name, args = {}) => { const r = await page.evaluate((n, a) => window.schmishape.runTool(n, a), name, args); if (r.isError) throw new Error(`${name}: ${r.content[0].text}`); try { return JSON.parse(r.content[0].text); } catch { return {}; } };
const studio = await page.evaluate(() => { const x = window.schmishape.tabs; return x.tabs().find((y) => y.id === x.activeTabId()).name; });
await does('tab_new', { kind: 'assembly', name: 'Pair' });
const one = (await does('instance_add', { tab: studio })).added[0], two = (await does('instance_add', { tab: studio })).added[0];
const top = async (id) => (await does('connectors_list', { instance: id })).find((f) => f.normal[2] > 0.99).face;
await does('mate_set', { type: 'fastened', name: 'On top', flip: false, first: { instance: two, face: await top(two) }, second: { instance: one, face: await top(one) } });
await settle(300);
await page.evaluate(() => { const a = window.schmishape.assembly; a.editMate(a.asm().mates[0].id); });
await page.waitForSelector('[data-testid=mate-offset-z]');
const axes = () => page.evaluate(() => { const d = window.schmishape.assembly.mateDraft(); return `${d.flip} ${d.quarter}`; });
await page.evaluate(() => document.activeElement?.blur());
const was = await axes(); await press('a'); const flipped = await axes(); await press('a'); await press('q'); const turned = await axes();
for (let i = 0; i < 3; i++) await press('q');
check('A flips its primary axis and Q turns its secondary one', was === 'false 0' && flipped === 'true 0' && turned === 'false 1' && (await axes()) === was, [was, flipped, turned, await axes()].join());
await page.$eval('[data-testid=mate-offset-z]', (e) => { e.focus(); e.select(); });
await page.keyboard.type('7');
await page.keyboard.press('Enter');
await settle(600);
const mate = await page.evaluate(() => JSON.parse(JSON.stringify(window.schmishape.assembly.asm().mates[0])));
check('Enter in one of its boxes takes the number and accepts it', !(await page.$('[data-testid=mate-dialog]')) && /7/.test(JSON.stringify(mate.offset)), JSON.stringify(mate.offset));
console.log('\na circle held by its rim');
await page.evaluate(() => window.schmishape.tabs.activateTab(window.schmishape.tabs.tabs().find((x) => x.kind !== 'assembly').id));
await settle(500);
const r2 = 10 * Math.SQRT1_2, across = { id: 1, type: 'diameter', of: '1', value: 20 };
for (const [name, constraints, from, to, center, radius] of [
  ['with its size free, the rim sets the size', [], [r2, r2], [2 * r2, 2 * r2], [0, 0], 20],
  ['at a quarter of the rim as well', [], [10, 0], [15, 0], [0, 0], 15],
  ['with its diameter set, the whole circle comes along', [across], [r2, r2], [r2 + 10, r2 + 5], [10, 5], 10],
  ['pulled along the rim first, too', [across], [10, 0], [10, 12], [0, 12], 10],
  ['with its size and its center set, it stays', [across, { id: 2, type: 'coincident', a: '1.center', b: 'origin' }], [r2, r2], [r2 + 10, r2 + 5], [0, 0], 10],
]) {
  await t.fresh();
  await t.mutate('feature_add', { feature: { type: 'constrained_sketch', plane: { origin: [0, 0, 0] }, sketch: { format: 'coreshape-sketch', version: 1, entities: [circle(1, 0, 0, 10)], constraints } }, name: 'Rim' });
  await t.edit((await state()).features[0].id);
  await settle(700);
  const at = (p) => page.evaluate((p) => { const v = document.querySelector('[data-testid=viewport]').getBoundingClientRect(), q = window.schmishape.session().screen(p); return [q[0] + v.left, q[1] + v.top]; }, p);
  const a = await at(from), b = await at(to);
  await page.mouse.move(...a);
  await page.mouse.down();
  for (let i = 1; i <= 8; i++) await page.mouse.move(a[0] + ((b[0] - a[0]) * i) / 8, a[1] + ((b[1] - a[1]) * i) / 8);
  await page.mouse.up();
  const e = await page.evaluate(async () => { const [e] = (await window.schmishape.session().settled()).entities; return { center: e.center, radius: e.radius }; });
  check(name, Math.hypot(e.center[0] - center[0], e.center[1] - center[1]) < 1e-3 && Math.abs(e.radius - radius) < 1e-3, JSON.stringify(e));
  await page.keyboard.press('Escape');
  await settle(200);
}

await t.done();
