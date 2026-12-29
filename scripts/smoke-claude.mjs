// Claude Code's bridge: an MCP client models a part, an assembly and a drawing in the open app, over stdio, as Claude
// Code does. No AI is involved. Usage: node scripts/smoke-claude.mjs [url] [screenshot dir]
import { read3mf } from './read-3mf.mjs';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { box, circle, open, rect, sketch } from './harness.mjs';

const t = await open('claude');
const { page, check, near, settle, shot } = t;
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const folder = mkdtempSync(join(tmpdir(), 'schmishape-claude-'));
const port = await new Promise((done) => { const s = createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => done(p)); }); });

/** A bridge started as Claude Code starts one, and a way to ask it things. */
function start() {
  const child = spawn(process.execPath, [join(root, 'scripts/claude-bridge.mjs')], { cwd: folder, env: { ...process.env, SCHMISHAPE_PORT: String(port) }, stdio: ['pipe', 'pipe', 'inherit'] });
  const asked = new Map();
  let next = 1, rest = '';
  child.stdout.setEncoding('utf8').on('data', (d) => {
    const lines = (rest + d).split('\n');
    rest = lines.pop();
    for (const l of lines) { const m = JSON.parse(l); asked.get(m.id)?.(m); asked.delete(m.id); }
  });
  const rpc = (method, params) => new Promise((done) => { const id = next++; asked.set(id, done); child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`); });
  const call = async (name, args = {}) => {
    const { result, error } = await rpc('tools/call', { name, arguments: args });
    if (error) return { ok: false, text: error.message, content: [] };
    const text = result.content.map((c) => c.text ?? '').join('\n');
    let json = null;
    try { json = JSON.parse(text); } catch { /* Words, not data. */ }
    return { ok: !result.isError, text, json, content: result.content };
  };
  const stop = () => new Promise((done) => { child.once('exit', done); child.stdin.end(); });
  return { rpc, call, stop };
}

const a = start();
const hello = await a.rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } });
check('it answers as an MCP server', hello.result.serverInfo.name === 'schmishape' && hello.result.protocolVersion === '2025-06-18');
const { tools } = (await a.rpc('tools/list')).result;
const names = tools.map((x) => x.name);
check('it lists the app\'s tools and the kernel\'s, before the app is there', names.includes('mate_set') && names.includes('feature_add') && new Set(names).size === names.length, `${names.length} tools`);
check('without the kernel\'s own tabs and assemblies, which the app doesn\'t use', !names.some((n) => ['tab_select', 'document_open', 'mate_add', 'instance_fix'].includes(n)) && !tools.find((x) => x.name === 'render').inputSchema.properties.path);
const flatTool = tools.find((x) => x.name === 'flat_pattern');
check('flat_pattern promises no path it doesn\'t take, and says how to save one', !flatTool.inputSchema.properties.path && !/With path/.test(flatTool.description) && /export_file/.test(flatTool.description), flatTool.description);

// Off until it's turned on, and then it connects by itself.
const closed = await a.call('tabs_list');
check('with the app not connected it says what to do', !closed.ok && /Connect Claude Code/.test(closed.text), closed.text);
await page.evaluate((p) => localStorage.setItem('schmishape.claude-port', String(p)), port);
await page.reload({ waitUntil: 'networkidle0' });
await page.waitForFunction(() => window.schmishape?.engine);
await settle(800);
check('nothing connects until it\'s turned on', !(await page.$('[data-testid=status-claude]')));
await page.click('[data-testid=file-menu]');
await page.$eval('.app-menu [data-command=claude]', (e) => e.click());
await settle();
await page.click('[data-testid=claude-switch]');
await page.waitForSelector('[data-testid=claude-connected]', { timeout: 10_000 });
check('the switch connects it', true);

const tabs = await a.call('tabs_list');
check('it sees the document\'s tabs', tabs.json?.tabs.map((x) => x.kind).join() === 'part-studio,assembly', tabs.text);

// A part
const guide = (await a.call('format_guide')).text;
check('the format guide is short enough to read, and the rest comes by section', /constrained_sketch/.test(guide) && /edges_list|on_face/.test(guide) && guide.length < 37000 && /cbore_depth/.test((await a.call('format_guide', { section: 'holes' })).text), `${guide.length} characters`);
check('what a sketch takes from a part is there by name', /Projected geometry/.test(guide) && /"projected"/.test((await a.call('format_guide', { section: 'Projected geometry' })).text));
check('text in a sketch is left out of it, and named as a section', !/^### Text/m.test(guide) && /section: Text,/.test(guide));
for (const [name, has] of [['Lofts', /^### Lofts/], ['thin walls', /^### Thin walls/], ['Text', /^### Text/]]) {
  const r = await a.call('format_guide', { section: name });
  check(`${name}, which the guide points to inside a section, can be asked for`, has.test(r.text), r.text.slice(0, 200));
}
await a.call('parameter_set', { name: 'thick', value: 8 });
const sketched = await a.call('feature_add', { name: 'Outline', feature: { type: 'constrained_sketch', plane: { origin: [0, 0, 0] }, sketch: { format: 'coreshape-sketch', version: 1, entities: rect(1, 0, 0, 40, 30), constraints: [] } } });
const made = await a.call('feature_add', { name: 'Plate', feature: { type: 'extrude', sketch: 1, length: 'thick' } });
let s = await t.state();
check('features it adds are there, with their names', sketched.ok && made.ok && s.features.map((f) => f.name).join() === 'Outline,Plate' && near(s.volume, 9600), `${s.volume}`);
const wrong = await a.call('feature_add', { feature: { type: 'extrude', sketch: 99, length: 5 } });
check('a feature that can\'t be is refused, with the reason, and leaves nothing', !wrong.ok && wrong.text.length > 10 && (await t.state()).features.length === 2, wrong.text.slice(0, 120));
const faces = await a.call('faces_list');
check('it can list the faces', faces.json?.length === 6);
const looked = await a.call('look', { view: 'iso' });
const png = Buffer.from(looked.content[0]?.data ?? '', 'base64');
check('it can see the part', looked.content[0]?.mimeType === 'image/png' && png.length > 3000 && png.subarray(1, 4).toString() === 'PNG', `${png.length} bytes`);
const drawn = await a.call('render', { view: 'four', labels: true });
check('and the kernel\'s own picture', drawn.content.some((c) => c.type === 'image'));
const body = (await a.call('bodies_list')).json;
check('it can list the bodies', typeof body?.[0]?.body === 'string', JSON.stringify(body).slice(0, 200));
const bodyName = body?.[0]?.body;
const styled = await a.call('part_look', { body: bodyName, name: 'Base plate', color: '#4f7cac', material: 'Steel' });
check('it can name and color a part', styled.ok && (await page.evaluate((b) => window.schmishape.doc.app?.parts?.[b]?.name, bodyName)) === 'Base plate', styled.text);
const unknown = await a.call('part_look', { body: bodyName, material: 'Unobtainium' });
check('a material there isn\'t is answered with those there are', !unknown.ok && /Steel/.test(unknown.text), unknown.text.slice(0, 80));
await a.call('parameter_set', { name: 'thick', value: 12 });
check('a parameter changes the part', near((await t.state()).volume, 14400));
await a.call('undo');
check('and one undo takes it back', near((await t.state()).volume, 9600));
const sharing = await a.call('shared_variables', { set: { bore_d: 22, wall: 'bore_d / 4' } });
check('it can set several shared variables at once', sharing.ok && sharing.json?.find((v) => v.name === 'wall')?.now === 5.5, sharing.text);
await a.call('parameter_set', { name: 'thick', value: 'bore_d / 2' });
const usedIn = (await a.call('shared_variables')).json;
check('use one, and see where it\'s used', near((await t.state()).volume, 13200) && usedIn.find((v) => v.name === 'bore_d').used_in.join() === 'Part Studio 1' && !usedIn.find((v) => v.name === 'wall').used_in.length, JSON.stringify(usedIn));
const inUse = await a.call('shared_variables', { remove: ['bore_d'] });
const notOwn = await a.call('parameter_set', { name: 'bore_d', value: 3 });
check('it\'s told why one can\'t be removed, or set as the Part Studio\'s own', !inUse.ok && /Part Studio 1 uses it/.test(inUse.text) && !notOwn.ok && /shared by the whole document/.test(notOwn.text), `${inUse.text} ${notOwn.text}`);
const several = await a.call('parameter_set', { values: { thick: 5, bore_d: 3 } });
check('nor among several, which changes none of them', !several.ok && /shared by the whole document/.test(several.text) && near((await t.state()).volume, 13200), several.text);
const byShared = await a.call('sketch_solve', { sketch: { entities: [{ id: 1, type: 'line', start: [0, 0], end: [10, 0] }], constraints: [{ id: 1, type: 'distance', a: '1', value: 'wall' }] } });
check('a sketch is solved with a shared variable this Part Studio doesn\'t use yet', near(byShared.json?.sketch?.entities[0].end[0] - byShared.json?.sketch?.entities[0].start[0], 5.5), byShared.text.slice(0, 200));
await a.call('undo', { steps: 2 });
check('and undo takes the variables back too', near((await t.state()).volume, 9600) && !(await a.call('shared_variables')).json.length);
await page.evaluate(() => window.schmishape.setSelection({ faces: [0], edges: [] }));
const picked = await a.call('selection');
check('it knows what the person selected', picked.json?.faces?.length === 1 && !!picked.json.faces[0].key, picked.text.slice(0, 100));

// What an AI writes that the dialogs don't: holes at coordinates, and edges asked for by a rule
await a.call('feature_add', { name: 'Typed holes', feature: { type: 'hole', plane: 'f2:end', points: [[10, 10], [30, 20]], size: 'M4', end: 'through_all' } });
await a.call('feature_add', { name: 'Rim', feature: { type: 'chamfer', edges: { on_face: 'f2:start' }, distance: 0.5 } });
s = await t.state();
const asMade = JSON.stringify(s.features.slice(2).map(({ app, ...f }) => f));
const lit = [];
for (const f of s.features.slice(2)) {
  await t.edit(f.id);
  lit.push(await page.$eval('[data-testid=dialog]', (e) => e.innerText.replace(/\s+/g, ' ')));
  await t.accept();
}
await settle(400);
const opened = await t.state();
check('the person can open them, and saving changes nothing', /\(10, 10\).*\(30, 20\)/.test(lit[0]) && /Edges of a face/.test(lit[1]) && near(opened.volume, s.volume) && !opened.failed && JSON.parse(asMade).every((f, i) => opened.features[i + 2].type === f.type && JSON.stringify(opened.features[i + 2].points) === JSON.stringify(f.points) && JSON.stringify(opened.features[i + 2].edges) === JSON.stringify(f.edges)), `${lit[0]?.slice(0, 90)} | ${lit[1]?.slice(0, 60)} | ${JSON.stringify(opened.features.slice(2)).slice(0, 300)}`);
for (const f of s.features.slice(2).reverse()) await a.call('feature_delete', { id: f.id });
s = await t.state();

// The view keeps all of the model in sight as it grows, unless the person has zoomed in on something
const inSight = () => page.evaluate(() => { const m = window.schmishape.mesh(); return window.schmishape.view.renderer.camera.holds(m.min, m.max); });
await page.evaluate(() => { const m = window.schmishape.mesh(); window.schmishape.view.renderer.camera.fitBox(m.min, m.max); });
await settle(500);
await a.call('feature_add', { name: 'Tower', feature: { type: 'solid', shape: 'box', dx: 10, dy: 10, dz: 300 } });
await settle(600);
check('the view takes in a part that outgrows it', await inSight());
const zoomed = await page.evaluate(() => { const c = window.schmishape.view.renderer.camera; c.zoomAt(0.1, 400, 400); return c.halfH; });
await a.call('feature_add', { name: 'Taller', feature: { type: 'solid', shape: 'box', dx: 10, dy: 10, dz: 900 } });
await settle(600);
check('but leaves someone who has zoomed in where they are', Math.abs((await page.evaluate(() => window.schmishape.view.renderer.camera.halfH)) - zoomed) < 1e-9);
for (const f of (await t.state()).features.slice(-2).reverse()) await a.call('feature_delete', { id: f.id });
await page.evaluate(() => { const m = window.schmishape.mesh(); window.schmishape.view.renderer.camera.fitBox(m.min, m.max); });
s = await t.state();

// While the person is busy
await page.evaluate(() => window.schmishape.setSelection({ faces: [], edges: [] }));
await t.edit(s.features[1].id);
const busy = await a.call('feature_delete', { id: s.features[1].id });
check('it can\'t change the part while a dialog is open', !busy.ok && /dialog open/.test(busy.text), busy.text);
check('but can still look', (await a.call('look')).ok);
await page.keyboard.press('Escape');
await settle(400);

// At the rollback bar, where the person would add a feature too
await page.evaluate(() => window.schmishape.setRollback(0));
await settle(400);
await a.call('feature_add', { name: 'Early', feature: { type: 'solid', shape: 'box', dx: 5, dy: 5, dz: 5, at: { origin: [60, 0, 0] }, mode: 'new_body' } });
check('a feature it adds goes in at the rollback bar', (await t.state()).features.map((f) => f.name).join() === 'Outline,Early,Plate' && (await page.evaluate(() => window.schmishape.doc.rollback)) === 1);
await a.call('undo');
await page.evaluate(() => window.schmishape.setRollback(null));
await settle(400);

// An assembly
const second = await a.call('tab_new', { kind: 'part-studio', name: 'Pin studio' });
check('it can add a tab and open it', second.json?.name === 'Pin studio', second.text);
await a.call('feature_add', { name: 'Pin', feature: { type: 'solid', shape: 'cylinder', radius: 4, height: 20, at: { origin: [0, 0, 0] }, mode: 'new_body' } });
const refused = await a.call('instance_add', { tab: 'Pin studio' });
check('a tool for an assembly says which tab it needs', !refused.ok && /tab_open: t2 Assembly 1/.test(refused.text), refused.text);
await a.call('tab_new', { kind: 'assembly', name: 'Plate and pin' });
const plate = await a.call('instance_add', { tab: tabs.json.tabs[0].id, part: 'Base plate' });
const pin = await a.call('instance_add', { tab: 'pin studio' });
// A change is answered with what changed, and assembly_show has all of it.
const inFull = async () => (await a.call('assembly_show')).json;
const both = (await inFull()).instances;
check('it can put parts in an assembly', plate.ok && pin.ok && both.length === 2 && pin.json.added.join() === both[1].id, pin.text.slice(0, 200));
const [p1, p2] = both.map((i) => i.id);
await a.call('instance_edit', { instance: p1, fixed: true });
const on = (await a.call('connectors_list', { instance: p1 })).json;
const top = on.find((f) => f.normal[2] > 0.9), foot = (await a.call('connectors_list', { instance: p2 })).json.find((f) => f.normal[2] < -0.9);
const spots = await a.call('connectors_list', { instance: p1, face: top.face });
check('it can see where a mate could go', spots.json.length === 9, `${spots.json.length} points on the top face`);
const mated = await a.call('mate_set', { type: 'revolute', first: { instance: p2, face: foot.face }, second: { instance: p1, face: top.face }, flip: true });
const pinAt = (await inFull()).instances.find((i) => i.id === p2);
check('it can mate them, face to face', mated.ok && near(pinAt.position[0], 20) && near(pinAt.position[1], 15) && near(pinAt.position[2], 8) && pinAt.z[2] > 0.99, JSON.stringify(pinAt));
const near1 = await a.call('mate_set', { id: mated.json.mate, second: { instance: p1, face: top.face, near: [40, 30, 8] }, offset: { z: -2 }, limits: { turn: [-45, 45] } });
const moved = (await inFull()).instances.find((i) => i.id === p2);
check('and change the mate, to a corner, with an offset and limits', near1.ok && near(moved.position[0], 40) && near(moved.position[1], 30) && near(moved.position[2], 10), near1.text.slice(0, 260));
const impossible = await a.call('mate_set', { type: 'fastened', first: { instance: p2, face: foot.face }, second: { instance: p1, face: top.face }, flip: true });
check('a mate that can\'t hold is refused and changes nothing', !impossible.ok && (await a.call('assembly_show')).json.mates.length === 1, impossible.text);
await a.call('mate_set', { id: mated.json.mate, offset: { z: 0 } });
const checked = await a.call('assembly_check');
check('it can check the assembly and list its parts', checked.ok && checked.json.parts.length === 2 && checked.json.parts.some((p) => p.name === 'Base plate' && near(p.grams_each, 9600 * 7.85e-3, 0.02)), checked.text.slice(0, 300));
check('with what they weigh together, and what that leaves out', near(checked.json.total_grams, checked.json.parts.reduce((t, p) => t + (p.grams_each ?? 0) * p.quantity, 0), 0.01) && (checked.json.without_a_mass ?? []).map((p) => p.name).join() === checked.json.parts.filter((p) => p.grams_each === null).map((p) => p.name).join(), JSON.stringify([checked.json.total_grams, checked.json.without_a_mass]));
check('it sees the assembly too', (await a.call('look')).content[0]?.type === 'image');

// Its joints, positions and exploded views
const joint = mated.json.mate, turned = async () => (await a.call('assembly_show')).json.mates.find((m) => m.id === joint).now.turn;
const at30 = await a.call('joints_set', { joints: [{ mate: joint, turn: 30 }] });
check('it can turn a joint to an angle', at30.ok && near(await turned(), 30), at30.text.slice(0, 200));
const past = await a.call('joints_set', { joints: [{ mate: joint, turn: 60 }] });
check('but not past its limits', !past.ok && /-45 to 45/.test(past.text) && near(await turned(), 30), past.text);
check('nor move one a way it can\'t', !(await a.call('joints_set', { joints: [{ mate: joint, travel: 5 }] })).ok);
await a.call('position_save', { name: 'Turned' });
await a.call('joints_set', { joints: [{ mate: joint, turn: -20 }] });
const moreThan = (await a.call('position_save', { name: 'Back' })).json;
await a.call('position_go', { name: 'Turned' });
check('it can keep a position by name and go back to it', moreThan.positions.join() === 'Turned,Back' && near(await turned(), 30));
await a.call('joints_set', { joints: [{ mate: joint, turn: 10 }] });
const robot = await a.call('export_file', { path: 'robot.zip' });
check('it can save the assembly as a robot', robot.ok && readFileSync(join(folder, 'robot.zip')).includes('<joint name='), robot.text);
check('a name used again is changed, not doubled', (await a.call('position_save', { name: 'Back' })).json.positions.length === 2);
await a.call('undo', { steps: 2 });
check('each of them is one step to undo', near(await turned(), 30));
const apart = await a.call('explode_set', { name: 'Apart', steps: [{ instances: [p2], shift: [0, 0, 40] }] });
const highest = () => page.evaluate(() => window.schmishape.mesh().max[2]);
const together = await highest();
await a.call('explode_show', { id: 'Apart' });
const exploded = await highest();
await a.call('explode_show', {});
check('it can make an exploded view, show it and put it back', apart.ok && near(exploded - together, 40) && near(await highest(), together), `${together} ${exploded}`);
check('a step that isn\'t one is refused', !(await a.call('explode_set', { steps: [{ instances: [p2] }] })).ok);
await a.call('explode_set', { id: 'Apart', steps: [] });
check('and one without steps is gone', !(await a.call('assembly_show')).json.exploded_views);
await a.call('joints_set', { joints: [{ mate: joint, turn: 0 }] });
await settle(300);
await shot('claude-assembly');

// Files
const step = await a.call('export_file', { path: 'plate.step' });
check('it can save a STEP file in its folder', step.ok && readFileSync(join(folder, 'plate.step'), 'utf8').startsWith('ISO-10303-21'), step.text);
const together3mf = await a.call('export_file', { path: 'both.3mf' }), of3mf = together3mf.ok ? read3mf(readFileSync(join(folder, 'both.3mf'))).read : null;
check('and a 3MF of the assembly, with each part where it is', of3mf?.unit === 'millimeter' && of3mf.items.length === (await a.call('assembly_show')).json.instances.length && of3mf.objects.every((o) => o.closed && o.volume > 0), `${together3mf.text} ${JSON.stringify(of3mf)}`);
check('but not outside it', !(await a.call('export_file', { path: '../plate.step' })).ok && !existsSync(join(folder, '../plate.step')));
symlinkSync(join(folder, 'elsewhere.txt'), join(folder, 'link.step'));
check('nor through a link', !(await a.call('export_file', { path: 'link.step' })).ok && !existsSync(join(folder, 'elsewhere.txt')));
check('nor over a file of another kind', !(await a.call('export_file', { path: 'notes.txt' })).ok);

// A drawing
const sheet = await a.call('tab_new', { kind: 'drawing', of: tabs.json.tabs[0].id, name: 'Plate drawing' });
const shown = await a.call('drawing_show');
check('it can make a drawing', sheet.ok && shown.json?.views.length >= 3, shown.text.slice(0, 200));
const view = shown.json.views[0].id;
const edited = await a.call('drawing_edit', { sheet: 'A3', title: { author: 'Claude' }, dimensions: [{ view, type: 'distance', a: [0, 0, 0], b: [40, 0, 0], along: 'horizontal' }] });
check('and change it', edited.ok && edited.json.sheet === 'A3' && edited.json.dimensions.length === 1 && typeof edited.json.dimensions[0].id === 'number', edited.text.slice(0, 200));
const bad = await a.call('drawing_edit', { sheet: 'A99' });
check('a change that can\'t be drawn is taken back, with the reason', !bad.ok && (await a.call('drawing_show')).json.sheet === 'A3', bad.text);
check('it can see the drawing', (await a.call('look')).content[0]?.type === 'image');
const pdf = await a.call('export_file', { path: 'plate.pdf' });
check('and save it as a PDF', pdf.ok && readFileSync(join(folder, 'plate.pdf')).subarray(0, 4).toString() === '%PDF', pdf.text);

// A flat pattern
await a.call('tab_open', { tab: tabs.json.tabs[0].id });
const print = await a.call('export_file', { path: 'plate.3mf' }), plate3mf = print.ok ? read3mf(readFileSync(join(folder, 'plate.3mf'))).read : null;
check('it can save a Part Studio as a 3MF', plate3mf?.unit === 'millimeter' && plate3mf.objects.length > 0 && plate3mf.objects.every((o) => o.closed && o.volume > 0), `${print.text} ${JSON.stringify(plate3mf)}`);
const noSheet = await a.call('export_file', { path: 'flat.dxf' });
check('a DXF without sheet metal is refused', !noSheet.ok && /sheet metal/i.test(noSheet.text), noSheet.text);
await a.call('tab_new', { kind: 'part-studio', name: 'Bracket' });
const bendLine = (id, a, b) => ({ id, type: 'line', start: a, end: b });
await a.call('feature_add', { feature: { type: 'constrained_sketch', plane: { origin: [0, 0, 0] }, sketch: { format: 'coreshape-sketch', version: 1, entities: [bendLine(1, [0, 0], [40, 0]), bendLine(2, [40, 0], [40, 30])], constraints: [] } } });
const folded = await a.call('feature_add', { feature: { type: 'sheet_metal', sketch: 1, thickness: 2, bend_radius: 2, k_factor: 0.4, depth: 25 } });
const flatFile = await a.call('export_file', { path: 'flat.dxf' }), flatText = existsSync(join(folder, 'flat.dxf')) ? readFileSync(join(folder, 'flat.dxf'), 'utf8') : '';
check('export_file saves the flat pattern as a DXF', folded.ok && flatFile.ok && /SECTION/.test(flatText) && flatText.trimEnd().endsWith('EOF') && /BEND/i.test(flatText), `${folded.text.slice(0, 200)} ${flatFile.text}`);
const noBody = await a.call('export_file', { path: 'flat.dxf', body: 'f99' });
check('and an unknown part is refused', !noBody.ok && /f99/.test(noBody.text), noBody.text);
check('body is only for that', !(await a.call('export_file', { path: 'x.step', body: 'f2' })).ok);
await a.call('tab_open', { tab: 'Plate drawing' });
await a.call('tab_delete', { tab: 'Bracket' });

// Fields no tool takes are refused, not left out
const wrongTop = await a.call('render', { veiw: 'top' });
check('a misspelt field is refused, with those there are', !wrongTop.ok && /"veiw"/.test(wrongTop.text) && /view/.test(wrongTop.text.replace('veiw', '')) && !/omit|path/.test(wrongTop.text), wrongTop.text);
const wrongTab = await a.call('tab_new', { kind: 'drawing', part_studio: 'Pin studio' });
check('and in the app\'s own tools, with nothing done', !wrongTab.ok && /"part_studio".*of/.test(wrongTab.text) && (await a.call('tabs_list')).json.tabs.length === 5, wrongTab.text);
const wrongEnd = await a.call('mate_set', { type: 'revolute', first: { instance: p2, fcae: 'x' }, second: { instance: p1, face: top.face } });
check('and inside what a field holds', !wrongEnd.ok && /first takes no "fcae"/.test(wrongEnd.text), wrongEnd.text);
const wrongJoint = await a.call('joints_set', { joints: [{ mate: 'm1', trun: 3 }] });
check('and in a list', !wrongJoint.ok && /"trun"/.test(wrongJoint.text), wrongJoint.text);
/** Every field a schema has, given at once: none of them may be called unknown. */
const every = (s, all = s.$defs) => {
  if (s.$ref) return every(all[s.$ref.replace('#/$defs/', '')], all);
  if (s.properties) return Object.fromEntries(Object.entries(s.properties).map(([k, v]) => [k, every(v, all)]));
  return s.items ? [every(s.items, all)] : null;
};
const denied = [];
await a.call('tab_open', { tab: 'Plate and pin' });
for (const tool of tools.filter((x) => !['undo', 'tab_restore', 'explode_show'].includes(x.name))) {
  const r = await a.call(tool.name, { ...every(tool.inputSchema), ...(tool.name === 'tab_new' ? { kind: 'x' } : {}), ...(tool.name === 'saved_steps' ? { document_mb: 200, all_mb: 600 } : {}) });
  if (/takes no "/.test(r.text)) denied.push(`${tool.name}: ${r.text}`);
}
check('while every field the tools list is taken', !denied.length, denied.join(' '));

// The room for what slow steps built
{
  const room = () => page.evaluate(() => localStorage.getItem('schmishape.step-room'));
  const inAssembly = JSON.parse((await a.call('saved_steps')).text);
  check('an assembly has no steps of its own to tell of', inAssembly.document_mb === 200 && !inAssembly.open, JSON.stringify(inAssembly).slice(0, 200));
  await a.call('tab_new', { kind: 'part-studio', name: 'Steps' });
  const now = JSON.parse((await a.call('saved_steps')).text);
  check('it hears how much room saved steps have, and what they take', now.document_mb === 200 && now.all_mb === 600 && now.used_mb >= 0 && Array.isArray(now.open.not_kept), JSON.stringify(now).slice(0, 200));
  const more = JSON.parse((await a.call('saved_steps', { document_mb: 900 })).text);
  check('it can give them more, and all together never less than one', more.document_mb === 900 && more.all_mb === 900 && (await room()) === '{"document":900,"all":900}', await room());
  check('and the person is told', (await page.$$eval('.toast', (l) => l.map((e) => e.textContent).join(' '))).includes('900 MB for each document'));
  await a.call('saved_steps', { document_mb: 200, all_mb: 600 });
  await a.call('tab_delete', { tab: 'Steps' });
  check('the usual is what’s there without saying', (await room()) === null, String(await room()));
}

// Several variables, a sketch solved with them, and short answers
await a.call('tab_new', { kind: 'part-studio', name: 'Seat' });
const set = await a.call('parameter_set', { values: { half: 'width / 2', width: 44, up: 34 } });
check('it can set several variables at once, that use each other', set.ok && (await page.evaluate(() => window.schmishape.doc.env.half)) === 22, set.text);
const notAll = await a.call('parameter_set', { values: { up: 5, bad: 'nothing * 2' } });
check('if one can\'t be set, none is', !notAll.ok && /bad/.test(notAll.text) && (await page.evaluate(() => window.schmishape.doc.env.up)) === 34, notAll.text);
await a.call('undo');
check('and one undo takes all of them back', (await page.evaluate(() => window.schmishape.doc.parameters.length)) === 0);
await a.call('parameter_set', { values: { half: 'width / 2', width: 44, up: 34 } });
const line = { entities: [{ id: 1, type: 'line', start: [0, 0], end: [10, 0] }], constraints: [{ id: 1, type: 'distance', a: '1', value: 'half' }] };
const lengthOf = (r) => { const e = r.json?.entities?.find((x) => x.id === 1) ?? r.json?.sketch?.entities?.find((x) => x.id === 1); return e && Math.hypot(e.end[0] - e.start[0], e.end[1] - e.start[1]); };
const solved = await a.call('sketch_solve', { sketch: line });
check('a sketch is solved with the document\'s variables', near(lengthOf(solved), 22), solved.text.slice(0, 200));
const own = await a.call('sketch_solve', { sketch: line, parameters: { half: 7 } });
check('but a value given with it wins', near(lengthOf(own), 7), own.text.slice(0, 200));

const plane = (y) => ({ origin: [0, y, 0], z: [0, -1, 0], x: [1, 0, 0] });
const discs = async (y, ...radii) => Number(/id (\d+)/.exec((await a.call('feature_add', { feature: sketch(radii.map((r, i) => circle(i + 1, 0, 34, r)), plane(y)) })).text)[1]);
const extrude = (id, length, mode) => a.call('feature_add', { feature: { type: 'extrude', sketch: id, length, mode } });
const drum = await extrude(await discs(0, 22), 18, 'new_body');
/** The data a change's answer ends with. */
const left = (r) => { try { return JSON.parse(r.text.split('\n').pop()); } catch { return {}; } };
const about = left(drum);
check('a change is answered with the part it left, not the whole history', /^Added feature f2/.test(drum.text) && !about.features && near(about.volume, Math.PI * 22 ** 2 * 18, 1e-6) && about.size?.join() === '44,18,44' && about.valid === true, drum.text);
await extrude(await discs(-8, 11), 10, 'remove');
await extrude(await discs(0, 9), 18, 'remove');
const ring = await extrude(await discs(-8, 11, 4), 7, 'new_body');
check('however long that gets', ring.text.length < 400, `${ring.text.length} characters`);
const broken = await a.call('feature_edit', { id: 2, feature: { type: 'extrude', sketch: 1, length: 'half - 22' } });
check('but still says what went wrong', /f2/.test(left(broken).failed), broken.text);
await a.call('undo');

// A ring against the shoulder of its seat, by two flat faces: neither may be off by the mesh's rounding
await a.call('tab_new', { kind: 'assembly', name: 'Bearing' });
const bearing = (await a.call('instance_add', { tab: 'Seat' })).json;
const clean = (await a.call('assembly_check')).json;
check('parts that touch are said to be fine', clean.in_the_same_place.length === 0 && !clean.could_not_be_checked && clean.result === 'No parts are in the same place.', JSON.stringify(clean).slice(0, 200));
const [seat, inner] = bearing.added;
await a.call('instance_edit', { instance: seat, fixed: true });
await a.call('instance_edit', { instance: inner, position: [30, 40, 50] });
const flatAt = async (id, y) => (await a.call('connectors_list', { instance: id })).json.find((f) => f.surface === 'plane' && near(f.center[1], y));
const shoulder = await flatAt(seat, -8), side = await flatAt(inner, -8);
const middle = (await a.call('connectors_list', { instance: inner, face: side.face })).json;
check('a ring\'s face has the center of its circles', middle.length === 1 && middle[0].circle_radii?.join() === '11,4' && middle[0].at.join() === '0,-8,34', JSON.stringify(middle));
const seated = await a.call('mate_set', { type: 'revolute', first: { instance: inner, face: side.face }, second: { instance: seat, face: shoulder.face }, flip: true });
const put = await page.evaluate((id) => window.schmishape.assembly.instanceById(id).pose.p, inner);
check('mated by them it\'s exactly in its seat', seated.ok && put.every((v) => Math.abs(v) < 1e-9), JSON.stringify(put));
const inSeat = await a.call('assembly_check');
check('where the check can tell that it only touches', inSeat.json?.in_the_same_place.length === 0 && !inSeat.json.could_not_be_checked, inSeat.text.slice(0, 400));
// Off by rounding is still only touching, and too deep is said to be, with how much.
const mateless = (await a.call('assembly_show')).json.mates[0].id;
await a.call('mate_set', { id: mateless, suppressed: true });
const pushed = async (y) => { await a.call('instance_edit', { instance: inner, position: [0, y, 0] }); return (await a.call('assembly_check')).json; };
const hair = await pushed(1.6e-7);
check('a ten-millionth of a millimetre into the shoulder is touching', hair.in_the_same_place.length === 0 && !hair.could_not_be_checked, JSON.stringify(hair).slice(0, 300));
const deep = await pushed(1);
check('and a millimetre is an overlap, by its volume', deep.in_the_same_place.length === 1 && near(deep.in_the_same_place[0].mm3, Math.PI * (121 - 81), 1e-4), JSON.stringify(deep).slice(0, 300));
await a.call('undo', { steps: 3 });

const ends = (await a.call('assembly_show')).json.mates[0];
check('a mate is shown with the faces it connects', ends.first.instance === inner && ends.first.face === side.face && ends.second.face === shoulder.face, JSON.stringify(ends));
const again = await a.call('mate_set', { id: ends.id, first: ends.first, second: ends.second });
check('and mate_set takes them back as they are', again.ok && (await inFull()).mates.length === 1, again.text.slice(0, 200));

// A pair the kernel can't tell about, and a check that fails, mustn't read as fine
const pretend = (r) => page.evaluate((x) => { window.schmishape.engine.assembly = async (m) => (m.do === 'interference' ? x : { ok: true, parts: m.parts.map(() => ({ volume: 1, area: 1 })) }); }, r);
await pretend({ ok: true, found: [], unknown: [{ a: 0, b: 1, why: 'near-degenerate input' }] });
const unsure = (await a.call('assembly_check')).json;
check('a pair that couldn\'t be checked is said to be that', /couldn't be checked/.test(unsure.result) && !/^No parts/.test(unsure.result) && unsure.could_not_be_checked?.length === 1 && unsure.could_not_be_checked[0].why === 'near-degenerate input', JSON.stringify(unsure).slice(0, 300));
await pretend({ ok: false, error: 'out of order' });
const failed = await a.call('assembly_check');
check('and a check that couldn\'t finish is refused', !failed.ok && /out of order/.test(failed.text), failed.text);
await page.evaluate(() => { delete window.schmishape.engine.assembly; });

// A drawing of the assembly, in German, with a dimension on one instance's face
const rim = (await a.call('connectors_list', { instance: seat })).json.find((f) => f.surface === 'cylinder' && /^f2:/.test(f.face)).face;
const paper = await a.call('tab_new', { kind: 'drawing', name: 'Bearing sheet', of: 'Bearing' });
const outside = (await a.call('drawing_show')).json;
await page.waitForFunction(() => window.schmishape.drawing.rendered());
const front = outside.views[0].id;
const sized = await a.call('drawing_edit', { language: 'de', views: [...outside.views, { type: 'section', point: [0, 0, 34], normal: [1, 0, 0], letter: 'A' }], dimensions: [{ view: front, type: 'diameter', near: { face: rim, instance: seat } }] });
check('a dimension on an instance\'s face measures it', paper.ok && sized.ok && sized.json.dimensions[0].value === 44 && sized.json.dimensions[0].follows === undefined, sized.text.slice(0, 600));
const drawnText = await page.evaluate(() => window.schmishape.drawing.rendered().svg);
check('and a German drawing says SCHNITT', /SCHNITT/.test(drawnText) && !/SECTION/.test(drawnText));
const nowhere = await a.call('drawing_edit', { dimensions: [{ view: front, type: 'diameter', near: { face: rim, instance: 'i99' } }] });
check('an instance that isn\'t there is said by its own name', /instance "?i99/.test(nowhere.text), nowhere.text.slice(0, 300));
await a.call('tab_delete', { tab: 'Bearing sheet' });

// Sheet metal bends
await a.call('tab_new', { kind: 'part-studio', name: 'Angle' });
await a.call('feature_add', { feature: sketch([{ id: 1, type: 'line', start: [0, 0], end: [30, 0] }, { id: 2, type: 'line', start: [30, 0], end: [30, 20] }]) });
await a.call('feature_add', { feature: { type: 'sheet_metal', sketch: 1, thickness: 2, bend_radius: 2, depth: 25 } });
const bends = (await a.call('bends_list')).json;
const bent = await a.call('bend_edit', { bend: bends?.[0]?.bend, bend_radius: 5 });
const radius = async () => (await a.call('bends_list')).json?.[0]?.radius;
check('it can list bends and give one a radius', bends?.length === 1 && bends[0].radius === 2 && bent.ok && (await radius()) === 5, `${JSON.stringify(bends)} ${bent.text}`);
await a.call('undo');
check('which one undo takes back', (await radius()) === 2);

// Deleting tabs, and the whole document in a file
const gone = await a.call('tab_delete', { tab: 'Seat' });
const without = (await a.call('tabs_list')).json.tabs.map((x) => x.name);
const back = await a.call('tab_restore');
check('it can delete a tab, and put it back with all in it', gone.ok && !without.includes('Seat') && back.ok && (await a.call('features_list')).json?.length === 8, `${gone.text} ${without} ${back.text}`);
const whole = await a.call('document_save', { path: 'all.sshape' });
const saved = whole.ok ? JSON.parse(readFileSync(join(folder, 'all.sshape'), 'utf8')) : {};
check('it can save the whole document', saved.format === 'schmishape-document' && JSON.parse(saved.entries['schmishape.tabs']).tabs.length === 8, whole.text);
check('only in its folder, and only as that', !(await a.call('document_save', { path: '../all.sshape' })).ok && !existsSync(join(folder, '../all.sshape')) && !(await a.call('document_save', { path: 'all.step' })).ok);
const part = await a.call('export_file', { path: 'seat.cshape' });
check('and a Part Studio with its history', part.ok && JSON.parse(readFileSync(join(folder, 'seat.cshape'), 'utf8')).features?.length === 8, part.text);
check('and under the ending it had before', (await a.call('export_file', { path: 'seat before.coreshape' })).ok && readFileSync(join(folder, 'seat before.coreshape'), 'utf8') === readFileSync(join(folder, 'seat.cshape'), 'utf8'));
for (const name of ['Angle', 'Bearing', 'Seat']) await a.call('tab_delete', { tab: name });
check('the tabs it deleted are gone', (await a.call('tabs_list')).json.tabs.length === 5);

const deeds = await page.$$eval('[data-testid=claude-deeds] li', (l) => l.map((e) => e.dataset.state));
check('the panel lists what it did and what was refused', deeds.length > 30 && deeds.includes('refused') && deeds.includes('done'), `${deeds.length}`);

// The file opens again whole, as the person would open it. With the bridge connected the network is never idle.
await page.evaluate((text) => {
  window.showOpenFilePicker = async () => [{ kind: 'file', name: 'all.sshape', getFile: async () => new File([text], 'all.sshape') }];
}, readFileSync(join(folder, 'all.sshape'), 'utf8'));
await page.click('[data-testid=file-menu]');
await settle();
await Promise.all([page.waitForNavigation({ waitUntil: 'load' }), page.$eval('.app-menu [data-command="open.document"]', (e) => e.click())]);
await page.waitForFunction(() => window.schmishape?.engine);
await settle(800);
await page.waitForFunction(() => window.schmishape.tabs.tabs().length > 0);
const reopened = (await a.call('tabs_list')).json;
await a.call('tab_open', { tab: 'Bearing' });
const bearingAgain = (await a.call('assembly_show')).json;
await a.call('tab_open', { tab: 'Seat' });
const seatAgain = await t.state();
check('the saved file opens again whole', reopened?.tabs.length === 8 && bearingAgain?.instances.length === 2 && bearingAgain.mates.length === 1 && seatAgain.features.length === 8 && !seatAgain.failed && seatAgain.volume > 15000, `${reopened?.tabs.map((x) => x.name)} ${JSON.stringify(bearingAgain).slice(0, 200)} ${seatAgain.volume}`);
for (const name of ['Angle', 'Bearing', 'Seat']) await a.call('tab_delete', { tab: name });

// The app stopping: a tab that isn't one breaks the tab bar, as a bug would
const fine = t.problems.length;
await page.evaluate(() => { const { setTabs, tabs } = window.schmishape.tabs; try { setTabs([...tabs(), null]); } catch { /* It's the app that has to notice. */ } });
await page.waitForSelector('[data-testid=crashed]', { timeout: 10_000 });
const said = await page.$eval('[data-testid=crashed] p', (e) => e.textContent);
const blank = await a.call('look');
check('once the app has stopped, look says so, and why', !blank.ok && /stopped/.test(blank.text) && said.length > 5 && blank.text.includes(said), blank.text);
check('and the document can still be saved', (await a.call('document_save', { path: 'rescued.schmishape' })).ok);
await page.reload({ waitUntil: 'load' });
t.problems.splice(fine);
await page.waitForFunction(() => window.schmishape?.engine);
await settle(800);
await a.call('tabs_list');
await page.click('[data-testid=file-menu]');
await page.$eval('.app-menu [data-command=claude]', (e) => e.click());
await page.waitForSelector('[data-testid=claude-connected]', { timeout: 10_000 });

// Another Claude Code, whose bridge passes its calls to the first, and takes over when that one ends.
const b = start();
await b.rpc('initialize', {});
check('a second Claude Code works through the first one\'s bridge', (await b.call('tabs_list')).json?.tabs.length === 5);
await a.stop();
const after = await b.call('tabs_list');
check('and takes over when the first one ends', after.json?.tabs.length === 5, after.text.slice(0, 120));

// Who else could connect
const from = (headers, path = '/app') => fetch(`http://127.0.0.1:${port}${path}`, { headers, signal: AbortSignal.timeout(2000) }).then(async (r) => { await r.body?.cancel(); return r.status; }, () => 0);
check('a page from anywhere else can\'t connect', (await from({ origin: 'https://example.com' })) === 403 && (await from({ origin: 'https://localhost.example.com' })) === 403 && (await from({})) === 403);
console.log('A rebuild that takes too long');
await b.call('tab_new', { kind: 'part-studio', name: 'Slow' });
const circles = Array.from({ length: 900 }, (_, i) => ({ id: i + 1, type: 'circle', center: [(i % 30) * 6, Math.floor(i / 30) * 6], radius: 2 }));
await b.call('feature_add', { name: 'Plate', feature: { type: 'solid', shape: 'box', dx: 190, dy: 190, dz: 5, at: { origin: [-6, -6, 0] } } });
await b.call('feature_add', { name: 'Holes', feature: { type: 'constrained_sketch', plane: { origin: [0, 0, 0] }, sketch: { format: 'coreshape-sketch', version: 1, entities: circles, constraints: [] } } });
const cutting = { name: 'Cut', feature: { type: 'extrude', sketch: 2, length: 5, mode: 'remove' } };
const model = () => page.evaluate(() => ({ names: window.schmishape.doc.features.map((f) => `${f.name}${f.suppressed ? ' off' : ''}`).join(), volume: Math.round(window.schmishape.doc.solid?.volume ?? 0) }));
let slow = await b.call('feature_add', { ...cutting, max_seconds: 0.2 });
await settle(400);
check('a change is stopped after max_seconds, and says so', !slow.ok && /^Stopped after 0.2 s, on /.test(slow.text), slow.text.slice(0, 200));
check('and the model is as it was', JSON.stringify(await model()) === JSON.stringify({ names: 'Plate,Holes', volume: 180500 }), JSON.stringify(await model()));
const cutAt = b.call('feature_add', cutting);
await page.waitForFunction(() => window.schmishape.busy(), { polling: 5 });
const stop = await b.call('rebuild_stop');
slow = await cutAt;
await settle(400);
check('rebuild_stop is answered while another call waits, and stops that', stop.ok && /^Stopped, on /.test(stop.text) && !slow.ok, `${stop.text} | ${slow.text.slice(0, 120)}`);
check('with the model as it was too', (await model()).volume === 180500, JSON.stringify(await model()));
check('with nothing to stop it says that', (await b.call('rebuild_stop')).text.startsWith('Nothing is being rebuilt'));
slow = await b.call('feature_add', { ...cutting, max_seconds: 120 });
check('given long enough the change goes in', slow.ok && (await model()).volume < 180500 - 900 * 50, `${slow.text.slice(0, 80)} ${JSON.stringify(await model())}`);

const passed = await fetch(`http://127.0.0.1:${port}/pass`, { method: 'POST', headers: { origin: 'http://localhost:1', 'x-schmishape-bridge': '1' }, body: '{"name":"tabs_list"}' });
check('nor can a page pass calls in', passed.status !== 200, `${passed.status}`);

await shot('claude-panel');
await page.click('[data-testid=claude-switch]');
await settle();
check('the switch disconnects it', !(await page.$('[data-testid=status-claude]')) && !(await b.call('tabs_list')).ok);
await b.stop();
rmSync(folder, { recursive: true, force: true });
// The app looks for a bridge every few seconds while it waits, and the browser reports each try that finds none.
t.problems.splice(0, t.problems.length, ...t.problems.filter((p) => !/ERR_CONNECTION_REFUSED|ERR_INCOMPLETE_CHUNKED|ERR_EMPTY_RESPONSE/.test(p)));
await t.done();
