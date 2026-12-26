// How Claude sees the model and what changed in it: pictures with a section, of some of the parts and in more detail, the
// list of differences between versions, and the notes on sketches. Usage: node scripts/smoke-look.mjs [url] [screenshot dir]
import { writeFileSync } from 'node:fs';
import { box, circle, open, rect, sketch } from './harness.mjs';

const t = await open('look');
const { page, check, near, settle, shot } = t;

const run = async (name, args = {}) => {
  const r = await page.evaluate((n, a) => window.schmishape.runTool(n, a), name, args);
  const text = r.content.map((c) => c.text ?? '').join('\n');
  let json = null;
  try { json = JSON.parse(text); } catch { /* Words, not data. */ }
  return { ok: !r.isError, text, json, image: r.content.find((c) => c.type === 'image')?.data };
};
/** A picture's size, and its colors at places given as parts of its width and height. */
const colors = (data, places) => page.evaluate(async (data, places) => {
  const image = new Image();
  image.src = `data:image/png;base64,${data}`;
  await image.decode();
  const c = Object.assign(document.createElement('canvas'), { width: image.width, height: image.height }), g = c.getContext('2d');
  g.drawImage(image, 0, 0);
  return { size: [c.width, c.height], at: places.map(([x, y]) => [...g.getImageData(Math.round(x * c.width), Math.round(y * c.height), 1, 1).data.slice(0, 3)]) };
}, data, places);
const alike = (a, b, by = 6) => a.every((v, i) => Math.abs(v - b[i]) <= by);
const keep = (name, data) => writeFileSync(`${t.out}/${name}.png`, Buffer.from(data, 'base64'));
const white = (c) => c.every((v) => v > 225);
/** What the person sees and has picked. */
const theirs = () => page.evaluate(() => { const s = window.schmishape, c = s.view.renderer.camera; return JSON.stringify([c.target, c.rot, c.halfH, c.width, c.height, s.selection()]); });
const shown = async () => {
  const b = await page.$eval('[data-testid=viewport]', (e) => { const r = e.getBoundingClientRect(); return { x: r.x + r.width * 0.3, y: r.y + r.height * 0.2, width: r.width * 0.4, height: r.height * 0.6 }; });
  return page.screenshot({ clip: b, encoding: 'base64' });
};
/** The model on the screen, once it's drawn: two pictures in a row are the same. */
const screen = async () => {
  let last = await shown();
  for (let i = 0; i < 20; i++) {
    await settle(150);
    const now = await shown();
    if (now === last) break;
    last = now;
  }
  return last;
};

console.log('a section of a hollow part');
await run('tab_rename', { tab: 't1', name: 'Case' });
await run('shared_variables', { set: { wide: 40 } });
await run('feature_add', { name: 'Shell', feature: box('wide', 40, 40) });
await run('feature_add', { name: 'Cavity', feature: box(20, 20, 20, [10, 10, 10], 'remove') });
await run('part_look', { body: 'f1', name: 'Case', color: '#c04040' });
await t.fit();
await t.clickWorld(20, 0, 20);
const seen = await theirs(), before = await screen();
let r = await run('look', { section: { plane: 'top', offset: 20 }, size: [800, 800] });
// Seen square on, the case fills the picture but for a margin: its wall, the cavity in the middle and nothing round it.
keep('cut', r.image);
let c = await colors(r.image, [[0.5, 0.2], [0.2, 0.5], [0.8, 0.5], [0.5, 0.5], [0.01, 0.01]]);
check('it has the size asked for', c.size.join() === '800,800', c.size.join());
check('the wall is filled in one color all round', alike(c.at[0], c.at[1], 2) && alike(c.at[0], c.at[2], 2) && c.at[0][0] > c.at[0][1] * 1.8, JSON.stringify(c.at));
check('the cavity stays open, and nothing is drawn outside', !alike(c.at[3], c.at[0], 10) && white(c.at[4]), JSON.stringify(c.at));
check('it says where it cuts', /Cut through \[0, 0, 20\]/.test(r.text) && !/from behind/.test(r.text), r.text);
const whole = await run('look', { view: 'top', size: [800, 800] });
c = await colors(whole.image, [[0.5, 0.5], [0.5, 0.2]]);
check('without a section it’s closed', alike(c.at[0], c.at[1]), JSON.stringify(c.at));
r = await run('look', { section: { face: 'f1:end', offset: -20 }, view: 'top', size: [800, 800] });
const faces = (await run('faces_list')).json.map((f) => f.name ?? f.face ?? f.key);
if (!r.ok) console.log(r.text, faces);
check('one along a face', r.ok && !alike(...(await colors(r.image, [[0.5, 0.5], [0.5, 0.2]])).at, 10), r.text);
r = await run('look', { section: { plane: 'front', offset: -20 }, view: 'back' });
check('a view from behind the cut is said to be one', r.ok && /from behind the cut/.test(r.text), r.text);
r = await run('look', { section: { plane: 'front', offset: 5 } });
check('a cut that misses is refused, with where it wouldn’t', !r.ok && /between -40 and 0/.test(r.text), r.text);
r = await run('look', { size: [2000, 100] });
check('so is a size that’s too large', !r.ok && /1600/.test(r.text), r.text);
check('the person’s view and selection stay as they are', (await theirs()) === seen && JSON.parse(seen)[5].faces.length === 1 && (await screen()) === before, seen);

// The person's own section view, cut from above through the cavity.
await page.evaluate(() => window.schmishape.setSelection({ faces: [], edges: [] }));
await t.command('view.section');
await page.evaluate(() => document.activeElement?.blur());
await settle(300);
const own = await theirs(), cut = await screen();
await run('look', { section: { plane: 'right', offset: 12 } });
await run('look', { view: 'as-is' });
await settle(300);
const after = [await theirs(), await screen()];
check('and so does a section of their own', after[0] === own && after[1] === cut && cut !== before, `view ${after[0] === own}, picture ${after[1] === cut}, cut ${cut !== before}`);
await shot('own-section');
await t.command('view.section');

console.log('in an assembly');
await run('tab_new', { kind: 'part-studio', name: 'Pin' });
await run('feature_add', { name: 'Pin', feature: { type: 'solid', shape: 'cylinder', radius: 4, height: 20, mode: 'new_body' } });
await run('part_look', { body: 'f1', name: 'Pin', color: '#4060c0' });
await run('tab_open', { tab: 'Assembly 1' });
const added = await run('batch', { steps: [
  { tool: 'instance_add', args: { tab: 'Case' } }, { tool: 'instance_add', args: { tab: 'Pin' } }, { tool: 'instance_add', args: { tab: 'Pin' } },
  { tool: 'instance_edit', args: { instance: '$2', position: [20, 20, 10] } }, { tool: 'instance_edit', args: { instance: '$3', position: [20, 70, 10] } }] });
await settle(500);
const pins = (await run('assembly_show')).json?.instances.map((i) => i.id);
check('a case with a pin in it and one behind', added.ok && pins?.length === 3, added.text.slice(0, 500));
r = await run('look', { section: { plane: 'front', offset: -20 }, focus: [pins[0]], size: [800, 800] });
c = await colors(r.image, [[0.5, 0.2], [0.5, 0.5], [0.36, 0.5]]);
check('each part is cut in its own color', c.at[0][0] > c.at[0][2] * 1.5 && c.at[1][2] > c.at[1][0] * 1.5, JSON.stringify(c.at));
await run('look', { focus: ['nothing'] }).then((x) => check('an instance there isn’t is refused', !x.ok && /nothing/.test(x.text), x.text));
await shot('assembly');
await page.evaluate(() => window.schmishape.assembly.selectInstances([]));
await settle();
const near1 = await run('look', { focus: [pins[2]], view: 'top', size: [600, 600] });
keep('focus', near1.image);
c = await colors(near1.image, [[0.5, 0.5], [0.3, 0.5], [0.03, 0.97]]);
check('focus fits in one part', c.at[0][2] > c.at[0][0] && c.at[1][2] > c.at[1][0] && white(c.at[2]), JSON.stringify(c.at));
r = await run('render');
check('render says what to use there instead', !r.ok && /look/.test(r.text), r.text);

console.log('what changed since a version');
const listed0 = await run('diff');
check('without versions it says how to keep one', listed0.ok && !listed0.json.versions.length && /version_save/.test(listed0.text), listed0.text);
await run('tab_new', { kind: 'drawing', of: 'Case', name: 'Sheet' });
const drawn = () => page.waitForFunction(() => window.schmishape.drawing.rendered() && !window.schmishape.drawing.drawingBusy(), { timeout: 60000 });
await drawn();
await run('drawing_edit', { auto_dimensions: false, views: [{ id: 1, type: 'top' }], dimensions: [{ view: 1, type: 'distance', a: { face: 'f1:side.3' }, b: { face: 'f1:side.1' }, along: 'horizontal' }] });
await drawn();
const sheet = (await run('drawing_show')).json;
check('a drawing with a dimension', sheet.dimensions?.[0]?.value === 40, JSON.stringify(sheet.dimensions));
await run('version_save', { name: 'First', description: 'Before' });
check('a name that’s taken is refused', !(await run('version_save', { name: 'First' })).ok);
r = await run('diff', { from: 'First' });
check('nothing is different right after it', r.json?.result === 'Nothing is different.', r.text);
await run('shared_variables', { set: { wide: 50 } });
await drawn();
await run('tab_open', { tab: 'Pin' });
await run('feature_edit', { id: 1, feature: { type: 'solid', shape: 'cylinder', radius: 5, height: 20, mode: 'new_body' } });
await run('feature_add', { name: 'Knob', feature: { type: 'solid', shape: 'cylinder', radius: 7, height: 3, mode: 'add' } });
await run('check_set', { name: 'Light', kind: 'volume', most: 5000 });
await run('tab_open', { tab: 'Assembly 1' });
await run('instance_edit', { instance: pins[2], position: [20, 90, 10] });
await run('position_save', { name: 'far' });
const kept = () => page.evaluate(() => { const s = window.schmishape; return JSON.stringify([s.tabs.tabs().map((x) => x.kind === 'part-studio' && s.tabs.tabDocumentText(x.id)), s.variables.shared(), s.assembly.asm()]); });
const untouched = await kept();
r = await run('diff', { from: 'first' });
const d = r.json, studio = (name) => d?.part_studios?.find((s) => s.tab === name);
check('it has the variable', d?.shared_variables?.wide?.join() === '40,50', r.text);
check('the part it makes larger', near(studio('Case')?.parts?.[0].volume[1] - studio('Case')?.parts?.[0].volume[0], 16000) && studio('Case').parts[0].size.map((x) => x[0]).join() === '40,50', JSON.stringify(studio('Case')));
check('the feature changed and the one added', studio('Pin')?.features?.changed?.[0].radius.join() === '4,5' && studio('Pin').features.new.join() === 'f2 Knob', JSON.stringify(studio('Pin')));
check('the check added', studio('Pin')?.checks?.new?.[0].endsWith('Light'), JSON.stringify(studio('Pin')?.checks));
check('the instance moved, and only that one', d?.assemblies?.[0].moved?.length === 1 && d.assemblies[0].moved[0].instance.startsWith(pins[2]) && near(d.assemblies[0].moved[0].position[1][1], 90), JSON.stringify(d?.assemblies));
check('the position added', d?.assemblies?.[0].positions?.new?.[0].endsWith('far'), JSON.stringify(d?.assemblies));
check('and the dimension that measures more', d?.drawings?.[0].values?.[0].value.join() === '40,50', JSON.stringify(d?.drawings));
check('asking changes nothing', (await kept()) === untouched);
await run('version_save', { name: 'Second' });
r = await run('diff', { from: 'Second', to: 'First' });
check('it goes from one version to another too', r.json?.shared_variables?.wide?.join() === '50,40' && r.json.part_studios.find((s) => s.tab === 'Pin').features.deleted.join() === 'f2 Knob', r.text.slice(0, 500));
r = await run('diff', { from: 'Third' });
check('a version there isn’t is refused, with those there are', !r.ok && /Second, First/.test(r.text), r.text);
await run('tab_open', { tab: 'Case' });
await run('feature_add', { name: 'Too much', feature: { type: 'fillet', edges: { between: ['f1:end', 'f1:side.0'] }, radius: 'wide' } });
r = await run('diff', { from: 'Second' });
check('what can’t be built now is said', r.json?.part_studios?.[0].breaks?.length === 1, r.text);

console.log('notes on sketches');
await run('tab_new', { kind: 'part-studio', name: 'Notes' });
await run('feature_add', { name: 'Block', feature: box(1, 1, 1, [0, 60, 0]) });
r = await run('feature_add', { name: 'Line', feature: sketch([{ id: 1, type: 'line', start: [0, 0], end: [20, 0] }]) });
check('an open line isn’t told as something wrong', r.ok && /entity 1 has an open end/.test(r.text) && /rib/.test(r.text) && !/left out/.test(r.text), r.text);
r = await run('feature_add', { name: 'Plain', feature: { type: 'sketch', plane: { origin: [0, 0, 0] }, regions: [{ outer: { type: 'circle', cx: 0, cy: 0, r: 'sqrt(9)' } }] } });
check('a sketch the person can’t open is said to be one', r.ok && /not open it/.test(r.text) && /format_guide/.test(r.text), r.text);
r = await run('feature_add', { name: 'Closed', feature: sketch([circle(1, 0, 0, 5)]) });
check('one they can open isn’t', r.ok && !/open/.test(r.text), r.text);

// The guide's section on a curve by a formula, here an involute, whose control points follow a variable.
check('the guide says how a sketch holds a curve by a formula', (await run('format_guide')).text.length < 36000 && /1\.p0/.test((await run('format_guide', { section: 'Curves by a formula' })).text));
await run('parameter_set', { values: { rb: 10, u0: 0.3, u1: 1 } });
const deg = (u) => `(${u} * 180 / pi)`, h = '((u1 - u0) / 3)';
const P = (u) => [`rb * (cos${deg(u)} + ${u} * sin${deg(u)})`, `rb * (sin${deg(u)} - ${u} * cos${deg(u)})`], D = (u) => [`rb * ${u} * cos${deg(u)}`, `rb * ${u} * sin${deg(u)}`];
const points = [P('u0'), P('u0').map((p, i) => `${p} + ${h} * ${D('u0')[i]}`), P('u1').map((p, i) => `${p} - ${h} * ${D('u1')[i]}`), P('u1')];
const flank = sketch([{ id: 1, type: 'spline', points: [[10.4, 0.1], [11, 0.4], [12, 1.5], [13.8, 3]] }, { id: 2, type: 'line', start: [13.8, 3], end: [0, 0] }, { id: 3, type: 'line', start: [0, 0], end: [10.4, 0.1] }]);
flank.sketch.constraints = [...points.flatMap(([x, y], i) => [{ id: 2 * i + 1, type: 'horizontal_distance', a: 'origin', b: `1.p${i}`, value: x }, { id: 2 * i + 2, type: 'vertical_distance', a: 'origin', b: `1.p${i}`, value: y }]),
  { id: 9, type: 'coincident', a: '2.start', b: '1.end' }, { id: 10, type: 'coincident', a: '2.end', b: 'origin' }, { id: 11, type: 'coincident', a: '3.start', b: 'origin' }, { id: 12, type: 'coincident', a: '3.end', b: '1.start' }];
r = await run('feature_add', { name: 'Flank', feature: flank });
const id = Number(/id (\d+)/.exec(r.text)?.[1]);
await run('feature_add', { name: 'Tooth', feature: { type: 'extrude', sketch: id, length: 1, mode: 'new_body' } });
// The area an involute sweeps from its base circle's middle is rb² (u1³ - u0³) / 6.
const area = async () => (await run('bodies_list')).json.at(-1).volume;
check('it does', r.ok && near(await area(), 100 * (1 - 0.027) / 6, 1e-3), `${r.text.slice(0, 200)} ${await area()}`);
await run('parameter_set', { name: 'rb', value: 20 });
check('and follows', near(await area(), 400 * (1 - 0.027) / 6, 1e-3), String(await area()));
await t.edit(id);
check('and the person can open it', await page.evaluate(() => !!window.schmishape.session()));
await page.keyboard.press('Escape');
await page.keyboard.press('Escape');
await shot('flank');
await t.done();
