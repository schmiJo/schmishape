// Claude's tools that span a document: shared variables changed from an assembly or a drawing, what uses them, several
// calls in one, and what other values would do. Usage: node scripts/smoke-batch.mjs [url] [screenshot dir]
import { box, circle, open, rect, sketch } from './harness.mjs';

const t = await open('batch');
const { page, check, near, settle, shot, wait } = t;

const run = async (name, args = {}) => {
  const r = await page.evaluate((n, a) => window.schmishape.runTool(n, a), name, args);
  const text = r.content.map((c) => c.text ?? '').join('\n');
  let json = null;
  try { json = JSON.parse(text); } catch { /* Words, not data. */ }
  return { ok: !r.isError, text, json, content: r.content };
};
const tab = (name) => run('tab_open', { tab: name });
const list = async () => Object.fromEntries((await run('shared_variables')).json.map((v) => [v.name, v.now ?? v.value]));
const volume = () => page.evaluate(() => window.schmishape.doc.solid?.volume ?? 0);
const features = () => page.evaluate(() => window.schmishape.doc.features.map((f) => f.name).join());
/** Everything that's kept, to see that nothing changed. */
const kept = () => page.evaluate(() => { const s = window.schmishape; return JSON.stringify([s.tabs.tabs().filter((x) => x.kind === 'part-studio').map((x) => s.tabs.tabDocumentText(x.id)), s.variables.shared(), JSON.stringify(s.assembly.asm())]); });
const instance = (n) => page.evaluate((n) => { const a = window.schmishape.assembly, i = a.asm().instances[n], p = a.partOf(i); return { size: p.max.map((x, k) => x - p.min[k]), at: i.pose.p }; }, n);

console.log('a batch');
const plate = { type: 'extrude', sketch: '$1', length: 'thick' };
const made = await run('batch', { steps: [
  { tool: 'shared_variables', args: { set: { stroke: 12, travel: 'stroke / 2', wide: '20 + 2 * travel', thick: 6, spare: 1 } } },
  { tool: 'tab_rename', args: { tab: 't1', name: 'Plate' } },
  { tool: 'feature_add', args: { name: 'Outline', feature: sketch(rect(1, 0, 0, 20, 20)) } },
  { tool: 'feature_edit', args: { id: '$3', feature: { ...sketch(rect(1, 0, 0, 20, 20)), sketch: { ...sketch(rect(1, 0, 0, 20, 20)).sketch, constraints: [
    { id: 1, type: 'coincident', a: '1.end', b: '2.start' }, { id: 2, type: 'coincident', a: '2.end', b: '3.start' }, { id: 3, type: 'coincident', a: '3.end', b: '4.start' }, { id: 4, type: 'coincident', a: '4.end', b: '1.start' },
    { id: 5, type: 'horizontal', a: '1' }, { id: 6, type: 'vertical', a: '2' }, { id: 7, type: 'horizontal', a: '3' }, { id: 8, type: 'vertical', a: '4' }, { id: 9, type: 'coincident', a: '1.start', b: 'origin' },
    { id: 10, type: 'distance', a: '1', value: 'wide' }, { id: 11, type: 'distance', a: '2', value: 20 }] } } } },
  { tool: 'feature_add', args: { name: 'Plate', feature: { ...plate, sketch: '$3' } } },
  { tool: 'feature_add', args: { name: 'Screw hole', feature: { type: 'hole', plane: 'f$5:end', points: [['wide - 5', 10]], size: 'M4', end: 'through_all' } } },
  { tool: 'bodies_list' },
] });
check('it runs its steps in order, later ones by what earlier ones made', made.ok && near(await volume(), 32 * 20 * 6 - Math.PI * 2.25 ** 2 * 6, 1e-4) && made.json.steps.map((s) => s.made ?? '').join() === ',,1,,2,3,', made.text.slice(0, 900));
check('its answer is short, but whole for what only reads', JSON.stringify(made.json.steps.slice(0, 6)).length < 600 && JSON.parse(made.json.steps[6].answer)[0].body === 'f2' && made.json.now[0].tab === 'Plate', JSON.stringify(made.json.now));
await run('undo');
check('one undo takes it all back in the tab, shared variables too', (await features()) === '' && Object.keys(await list()).length === 0, `${await features()} ${JSON.stringify(await list())}`);
await page.evaluate(() => window.schmishape.variables.redo());
await settle();
check('and one redo does it again', (await features()) === 'Outline,Plate,Screw hole' && (await list()).wide === 32, `${await features()} ${JSON.stringify(await list())}`);

let r = await run('batch', { steps: [{ tool: 'feature_add', args: { feature: box(1, 1, 1) } }, { tool: 'feature_edit', args: { id: '$2', feature: {} } }] });
check('a reference to a later step is refused before anything is done', !r.ok && /Step 2 says \$2/.test(r.text) && (await features()) === 'Outline,Plate,Screw hole', r.text);
r = await run('batch', { steps: [{ tool: 'undo' }] });
check('so is a step that can’t be in one', !r.ok && /undo can’t be in a batch/.test(r.text), r.text);
r = await run('batch', { steps: [{ tool: 'feature_ad', args: {} }] });
check('and a tool there isn’t', !r.ok && /Step 1 has no tool there is/.test(r.text), r.text);
r = await run('batch', { steps: [{ tool: 'parameter_set', args: { name: 'own', value: 3 } }, { tool: 'feature_add', args: { feature: { type: 'extrude', sketch: 99, length: 5 } } }, { tool: 'parameter_set', args: { name: 'own', value: 4 } }] });
check('it stops at a step that’s refused, and keeps those before it', !r.ok && r.json.stopped_at.step === 2 && r.json.not_run === 1 && r.json.steps.length === 1 && (await page.evaluate(() => window.schmishape.doc.env.own)) === 3, r.text.slice(0, 400));
await run('undo');
r = await run('batch', { steps: [{ tool: 'feature_add', args: { name: 'Bad', feature: { type: 'hole', plane: 'f2:end', points: [[5, 5]], size: 'M{thick}', end: 'through_all' } } }, { tool: 'feature_add', args: { feature: box(1, 1, 1) } }] });
check('and at a feature that can’t be built, which stays', !r.ok && r.json.stopped_at.it_stays && /M\{thick\}/.test(r.json.stopped_at.why) && (await features()).endsWith('Bad'), r.text.slice(0, 500));
await run('undo');

const whole = await kept();
r = await run('batch', { all_or_nothing: true, steps: [
  { tool: 'shared_variables', args: { set: { stroke: 14, extra: 5 } } },
  { tool: 'tab_new', args: { kind: 'part-studio', name: 'Pin' } },
  { tool: 'feature_add', args: { feature: box('extra', 1, 1) } },
  { tool: 'shared_variables', args: { set: { extra2: 'extra + 1' } } },
  { tool: 'feature_add', args: { feature: box('extra2', 1, 1, [0, 9, 0]) } },
  { tool: 'tab_open', args: { tab: 'Plate' } },
  { tool: 'tab_rename', args: { tab: 'Plate', name: 'Other' } },
  { tool: 'feature_add', args: { feature: box('extra2', 1, 1, [0, 50, 0]) } },
  { tool: 'feature_delete', args: { id: 77 } },
] });
await settle();
const names = () => page.evaluate(() => window.schmishape.tabs.tabs().map((x) => x.name).join());
const without = (s) => s.replace(/\\"next_id\\": \d+/g, '');
check('all_or_nothing takes everything back, over several tabs', !r.ok && r.json.stopped_at.step === 9 && /^All of it/.test(r.json.taken_back) && (await names()) === 'Plate,Assembly 1', `${r.text.slice(0, 300)} … ${await names()}`);
check('with every text and variable as it was', without(await kept()) === without(whole), JSON.stringify(await list()));

r = await run('batch', { steps: [
  { tool: 'tab_new', args: { kind: 'part-studio', name: 'Pin' } },
  { tool: 'feature_add', args: { name: 'Pin', feature: { type: 'solid', shape: 'cylinder', radius: 2, height: 'thick' } } },
  { tool: 'tab_open', args: { tab: 'Assembly 1' } },
  { tool: 'instance_add', args: { tab: 'Plate' } },
  { tool: 'instance_add', args: { tab: '$1' } },
  { tool: 'instance_edit', args: { instance: '$4', fixed: true } },
  { tool: 'mate_set', args: { type: 'fastened', first: { instance: '$5', face: 'f1:end' }, second: { instance: '$4', face: 'f3:bore.0' } } },
  { tool: 'mate_set', args: { id: '$7', name: 'Pin in hole' } },
  { tool: 'position_save', args: { name: 'home' } },
] });
await settle();
check('it goes across tabs, and says what’s wrong at the end in each', r.ok && r.json.now.length === 2 && !r.json.now.some((x) => x.wrong) && /each of Pin and Assembly 1/.test(r.json.undo) && r.json.steps[6].made === 'm3' && r.text.length < 1600, r.text);
await run('undo');
check('the assembly’s part of it is one step there', (await run('assembly_show')).json.instances.length === 0);
await page.evaluate(() => window.schmishape.assembly.asmRedo());
await settle();
check('that comes back whole', (await run('assembly_show')).json.mates[0]?.name === 'Pin in hole');

console.log('shared variables with an assembly open');
const before = await instance(0), pinAt = (await instance(1)).at;
r = await run('shared_variables', { set: { stroke: 20 } });
await settle();
let now = await instance(0);
check('they can be set', r.ok && (await list()).wide === 40, r.text.slice(0, 200));
check('and the assembly follows, its mates too', near(before.size[0], 32) && near(now.size[0], 40) && near((await instance(1)).at[0] - pinAt[0], 8), `${now.size} ${(await instance(1)).at}`);
await run('undo');
await settle();
check('undo there takes it back, model and all', (await list()).stroke === 12 && near((await instance(0)).size[0], 32) && near((await instance(1)).at[0], pinAt[0]), JSON.stringify(await list()));
await page.evaluate(() => window.schmishape.assembly.asmRedo());
await settle();
check('redo does it again', (await list()).stroke === 20 && near((await instance(0)).size[0], 40));
await run('undo');
await settle();
r = await run('shared_variables', { share: ['x'] });
check('sharing a Part Studio’s own from there says where to', !r.ok && /Assembly 1 has no variables of its own to share/.test(r.text), r.text);
r = await run('shared_variables', { remove: ['thick'] });
check('one in use still can’t go', !r.ok && /used|use it/.test(r.text) && (await list()).thick === 6, r.text);
await run('shared_variables', { set: { stroke: 14 } });
await page.evaluate(() => window.schmishape.variables.changeShared({ rename: { from: 'stroke', to: 'hub' } }));
await settle();
await run('undo');
await run('undo');
await settle();
check('undo past a rename finds the variable', (await list()).stroke === 12 && !('hub' in (await list())), JSON.stringify(await list()));
await page.evaluate(() => window.schmishape.assembly.startMate('fastened'));
const why = await page.evaluate(() => window.schmishape.variables.changeShared({ set: { stroke: 3 } }).then(() => null, (e) => e.message));
check('not with a mate’s dialog open', why === 'Close the open dialog first.' && (await list()).stroke === 12, why);
await page.evaluate(() => window.schmishape.assembly.cancelMate());
await settle();

console.log('a person, beside an assembly and a drawing');
check('the panel has them folded away', !(await page.$('[data-shared]')) && /Shared \(5\)/.test(await page.$eval('.variables', (e) => e.innerText)));
await page.click('[data-testid=shared-toggle]');
await settle();
check('and opened, all of them, without the Part Studio’s own', (await page.$$('[data-shared]')).length === 5 && !(await page.$('[aria-label="Add a variable"]')));
const typeIn = async (name, value) => {
  await page.$eval(`[aria-label="Value of the shared ${name}"]`, (e) => { e.scrollIntoView({ block: 'nearest' }); e.focus(); e.select(); });
  await page.keyboard.type(value);
  await page.keyboard.press('Enter');
  await settle(500);
};
await typeIn('stroke', '16');
check('a value typed there changes the assembly', (await list()).stroke === 16 && near((await instance(0)).size[0], 36));
await shot('assembly');
await page.keyboard.press('Escape');
await page.evaluate(() => document.activeElement?.blur());
await page.keyboard.down('Control');
await page.keyboard.press('z');
await page.keyboard.up('Control');
await settle(500);
check('and Ctrl Z takes it back', (await list()).stroke === 12 && near((await instance(0)).size[0], 32), JSON.stringify(await list()));
await page.hover('[data-shared=stroke] .variable-name');
await wait(500);
check('pointing at one says which others use it', (await page.$eval('.tooltip', (e) => e.textContent)) === 'Used by travel', await page.$eval('.tooltip', (e) => e.textContent).catch(() => 'no tip'));

const drawn = () => page.waitForFunction(() => window.schmishape.drawing.rendered() && !window.schmishape.drawing.drawingBusy(), { timeout: 60000 });
await run('tab_new', { kind: 'drawing', of: 'Plate', name: 'Sheet' });
await drawn();
r = await run('drawing_edit', { auto_dimensions: false, views: [{ id: 1, type: 'top' }, { id: 2, type: 'section', point: [16, 10, 3], normal: [0, 1, 0], letter: 'A' }, { id: 3, type: 'section', point: [16, 7.3, 3], normal: [0, 1, 0], letter: 'B' }], dimensions: [{ view: 1, type: 'distance', a: { face: 'f2:side.4' }, b: { face: 'f2:side.2' }, along: 'horizontal' }, { view: 1, type: 'distance', a: { face: 'f2:side.1' }, b: { face: 'f2:side.3' }, along: 'vertical', text: 'twenty' }, { view: 1, type: 'distance', a: { face: 'f2:side.4' }, b: { face: 'f2:side.2' }, along: 'horizontal', offset: 20, text: '32' }] });
const measured = async () => (await run('drawing_show')).json.dimensions[0].value;
check('a drawing to go with it', r.ok && (await measured()) === 32, r.text.slice(0, 400));
await typeIn('stroke', '18');
await drawn();
check('with a drawing open a value changes the sheet', (await measured()) === 38, String(await measured()));
await shot('drawing');
await run('undo');
await drawn();
check('and undo takes it back there', (await measured()) === 32 && (await list()).stroke === 12, String(await measured()));

console.log('what uses a variable');
const uses = Object.fromEntries((await run('shared_variables')).json.map((v) => [v.name, v]));
check('one only others use says so, and what follows from it', !uses.stroke.used_in.length && uses.stroke.used_by.join() === 'travel' && uses.stroke.further.variables.join() === 'wide' && uses.stroke.further.tabs.join() === 'Plate,Assembly 1,Sheet', JSON.stringify(uses.stroke));
check('one Part Studios use names them', uses.thick.used_in.join() === 'Plate,Pin' && !uses.thick.used_by && uses.thick.further.tabs.join() === 'Assembly 1,Sheet', JSON.stringify(uses.thick));
check('and one nothing uses has nothing', !uses.spare.used_in.length && !uses.spare.used_by && !uses.spare.further, JSON.stringify(uses.spare));

console.log('what if');
await tab('Assembly 1');
const untouched = await kept();
r = await run('what_if', { values: { stroke: 20 } });
const w = r.json;
const body = w?.part_studios?.[0]?.parts?.[0];
check('it says how parts would change', r.ok && /^1 thing would break/.test(w.result) && w.values.wide.join() === '32,40' && w.part_studios.length === 1 && body.size[0][0] === 32 && body.size[1][0] === 40 && near(body.volume[1] - body.volume[0], 960), r.text);
check('what would move in the assembly', w.assemblies[0].moved.length === 1 && near(w.assemblies[0].moved[0].position[1][0] - w.assemblies[0].moved[0].position[0][0], 8), JSON.stringify(w.assemblies));
check('and which dimensions change', JSON.stringify(w.drawings[0].dimensions.map((x) => x.value)) === '[[32,40],[32,40]]' && w.drawings[0].dimensions_unchanged.length === 1, JSON.stringify(w.drawings));
check('a section goes along with the hole it is through', w.drawings[0].views_moved?.length === 1 && w.drawings[0].views_moved[0].id === 2 && w.drawings[0].views_moved[0].cuts_at.map((p) => p[0]).join() === '27,35', JSON.stringify(w.drawings));
check('and a typed number that would be wrong is said', w.drawings[0].breaks?.length === 1 && /its text says 32, and it measures 40/.test(w.drawings[0].breaks[0]), JSON.stringify(w.drawings));
const stays = w.stays_as_it_is.join('\n');
check('what stays as it is: a hole’s size, a section tied to nothing, a typed text, a saved position', /Screw hole: size M4/.test(stays) && /section B: cuts at \[16,7\.3,3\]/.test(stays) && !/section A/.test(stays) && /“twenty”/.test(stays) && /home/.test(stays), stays);
check('and what wasn’t looked at', /same place/.test(w.not_looked_at.join()), JSON.stringify(w.not_looked_at));
await settle();
check('nothing has changed by asking', (await kept()) === untouched && (await list()).stroke === 12);
await run('shared_variables', { set: { stroke: 20 } });
await settle();
const real = await instance(1);
check('and it comes true', near(real.at[0], w.assemblies[0].moved[0].position[1][0]) && near((await instance(0)).size[0], 40), String(real.at));
await run('undo');
await settle();
r = await run('what_if', { values: { thick: 0 } });
check('a value that breaks features says which and why', /would break/.test(r.json.result) && r.json.part_studios.some((p) => p.breaks?.[0].feature === 'f2 Plate' && p.breaks[0].why), r.text.slice(0, 700));
r = await run('what_if', { values: { stroke: '1 / 0' } });
check('one that can’t be worked out is refused', !r.ok, r.text);
r = await run('what_if', { values: { strok: 1 } });
check('and a name there isn’t', !r.ok && /no shared variable strok/.test(r.text), r.text);
r = await run('what_if', { values: { spare: 4 } });
check('one nothing uses changes nothing', r.json.result === 'No Part Studio uses what would change.', r.text);
r = await run('what_if', { values: { stroke: 12 } });
check('nor does the value it has', r.json.result === 'They have those values already.', r.text);
await tab('Plate');
await run('parameter_set', { name: 'gap', value: 2 });
await run('feature_add', { name: 'Tab', feature: box('gap', 1, 1, [0, 60, 0]) });
r = await run('what_if', { values: { gap: 5 } });
check('a Part Studio’s own variable works too', r.json.part_studios?.[0].parts.length === 1 && near(r.json.part_studios[0].parts[0].volume[1], 5), r.text.slice(0, 500));
await run('feature_add', { name: 'Peg', feature: { type: 'extrude', sketch: 1, length: 1 } });
await tab('Pin');
r = await run('what_if', { values: { gap: 7 }, tab: 'Plate' });
check('of one that isn’t open, if it’s named', r.ok && r.json.part_studios[0].tab === 'Plate', r.text.slice(0, 300));

console.log('sketches on a face');
await run('tab_new', { kind: 'part-studio', name: 'Faces' });
const on = async (plane) => {
  const x = await run('batch', { all_or_nothing: true, steps: [
    { tool: 'feature_add', args: { feature: sketch(rect(1, 0, 0, 20, 20), { origin: [0, 0, 5] }) } },
    { tool: 'feature_add', args: { feature: { type: 'extrude', sketch: '$1', length: 10 } } },
    { tool: 'feature_add', args: { feature: sketch([circle(1, 10, 10, 2)], JSON.parse(JSON.stringify(plane).replace('F', 'f$2'))) } },
    { tool: 'planes_list' },
    { tool: 'feature_delete', args: { id: 999 } },
  ] });
  return JSON.parse(x.json.steps[3].answer).find((p) => p.name === 'Sketch 2' || p.position === 2).normal.map((v) => Math.round(v) + 0).join();
};
const down = [await on({ on_plane: 'F:start' }), await on({ on_face: 'F:start' }), await on({ on_face: 'F:start', z: [0, 0, -1] })];
check('on_plane points out of the part, on_face to the side of its z, as the guide says', down.join(' ') === '0,0,-1 0,0,1 0,0,-1', down.join(' '));
const guide = (await run('format_guide')).text;
check('the guide a newcomer reads has that, and that a hole’s size is a name', /on_plane": "f4:start"\}` takes the face's own outward normal/.test(guide) && /with no expression inside it/.test(guide) && guide.length < 36000, `${guide.length} characters`);

console.log('a hole’s size by an expression');
// This kernel may not take one yet. Here it's made to seem so: the size goes in as a name and comes back as the expression.
await run('tab_new', { kind: 'part-studio', name: 'Drilled' });
await run('parameter_set', { name: 'screw', value: 5 });
await run('feature_add', { name: 'Block', feature: box(20, 20, 10) });
await run('feature_add', { name: 'Points', feature: sketch([{ id: 1, type: 'point', at: [10, 10] }], { origin: [0, 0, 10] }) });
await t.command('hole');
await settle();
const takes = await page.evaluate(() => window.schmishape.engine.call('format_guide').then((r) => /"size": *\{ *"metric"/.test(r.text)));
check('it’s offered only if the kernel takes it', !!(await page.$('[data-field=sizeBy]')) === takes, `kernel takes it: ${takes}`);
await page.keyboard.press('Escape');
await settle();
if (!takes) {
  await page.evaluate(() => {
    const proto = Object.getPrototypeOf(window.schmishape.engine), call = proto.call;
    window.__sizes = [];
    proto.call = async function (name, args = {}) {
      const size = args.feature?.size;
      if (size?.metric !== undefined) { window.__sizes.push(size); args = { ...args, feature: { ...args.feature, size: 'M5' } }; }
      const r = await call.call(this, name, args);
      return name === 'document_show' ? { ...r, text: r.text.replace(/"size": *"M5"/, '"size": {"metric": "screw"}') } : r;
    };
  });
  await run('feature_add', { name: 'By screw', feature: { type: 'hole', sketch: 2, size: { metric: 'screw' }, end: 'through_all' } });
  const hole = await page.evaluate(() => window.schmishape.doc.features.at(-1).id);
  await t.edit(hole);
  const shown = await page.evaluate(() => { const v = window.schmishape.dialogValues; return [v.standard, v.sizeBy, v.sizeExpr].join(); });
  check('one that has it opens with its expression, not a size from the list', shown === 'metric,expression,screw' && !!(await page.$('[data-field=sizeExpr]')) && !(await page.$('[data-field=size]')), shown);
  await shot('hole-size');
  await page.evaluate(() => { window.__sizes = []; });
  await t.type('sizeExpr', 'screw + 1');
  await page.waitForFunction(() => window.__sizes.length, { timeout: 20000 });
  check('and typing another sends that', JSON.stringify(await page.evaluate(() => window.__sizes.at(-1))) === '{"metric":"screw + 1"}', JSON.stringify(await page.evaluate(() => window.__sizes)));
  await page.keyboard.press('Escape');
  await settle();
}

await t.done();
