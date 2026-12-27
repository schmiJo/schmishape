// The model as text (src/text, docs/text-format.md), with the engine in Node: documents to text and back, what edits of the
// text come to, comments and queries that outlive changes, and what's said about texts that are wrong.
// Usage: node scripts/test-text.mjs [--seed 1] [--edits 100] [folder with more .schmishape files …]
import { spawn } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { join } from 'node:path';
import { wasmKernel } from './kernel-sides.mjs';

registerHooks({ resolve: (s, c, next) => next(/^\.\.?\//.test(s) && !/\.\w+$/.test(s) ? `${s}.ts` : s, c) });
const { writeText, readText, changes, reordered, told, lookUp } = await import('../src/text/index.ts');
const { standardText } = await import('../src/standard/document.ts');
const { KINDS, sizesOf, lengthsOf } = await import('../src/standard/tables.ts');

const args = process.argv.slice(2), option = (n, d) => { const i = args.indexOf(`--${n}`); return i < 0 ? d : Number(args.splice(i, 2)[1]); };
const SEED = option('seed', 1), EDITS = option('edits', 100), root = join(import.meta.dirname, '..');
let failed = 0, passed = 0;
const check = (what, ok, more = '') => { if (ok) passed++; else failed++; console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}${ok || !more ? '' : `: ${String(more).slice(0, 900)}`}`); };
const began = performance.now();
// The parts have nothing to do with one another, so without --part they run side by side.
const PARTS = 4, part = option('part', 0), doing = (n) => part === n;
if (!part) {
  const runs = await Promise.all(Array.from({ length: PARTS }, (_, i) => new Promise((done) => {
    const c = spawn(process.execPath, [import.meta.filename, '--part', `${i + 1}`, '--seed', `${SEED}`, '--edits', `${EDITS}`, ...args]);
    let said = '';
    for (const o of [c.stdout, c.stderr]) o.on('data', (d) => { said += d; });
    c.on('close', (code) => done({ said, code }));
  })));
  for (const r of runs) console.log(r.said.trimEnd());
  const bad = runs.filter((r) => r.code).length;
  console.log(`\n${bad ? `${bad} of ${PARTS} parts FAILED` : 'all ok'}, ${Math.round((performance.now() - began) / 1000)} s`);
  process.exit(bad ? 1 : 0);
}
const k = await wasmKernel(), spare = await wasmKernel();

// ---- The documents
const document = (features, parameters = []) => ({ format: 'coreshape-document', version: 1, units: 'mm', next_id: features.length + 1, parameters, features: features.map((f, i) => ({ id: i + 1, name: `F${i + 1}`, ...f })) });
const FRONT = { origin: [0, 0, 0], z: [0, -1, 0], x: [1, 0, 0] }, TOP = { origin: [0, 0, 0], z: [0, 0, 1], x: [1, 0, 0] };
const outline = (points, constraints = []) => ({ format: 'coreshape-sketch', version: 1, entities: points.map((p, i) => ({ id: i + 1, type: 'line', start: p, end: points[(i + 1) % points.length] })), constraints: [...points.map((_, i) => ({ type: 'coincident', a: `${i + 1}.end`, b: `${((i + 1) % points.length) + 1}.start` })), ...constraints].map((c, i) => ({ id: i + 1, ...c })) });
const box = (s) => ({ type: 'solid', shape: 'box', dx: s, dy: s, dz: s, at: { origin: [0, 0, 0] }, mode: 'new_body' });

const docs = [];
const file = (path) => { for (const [key, v] of Object.entries(JSON.parse(readFileSync(path, 'utf8')).entries)) if (key.includes('.document.')) docs.push([`${path.split('/').pop().replace('.schmishape', '')} ${key.split('.').pop()}`, JSON.parse(v)]); };
for (const folder of [join(root, 'examples'), ...args]) for (const f of readdirSync(folder).sort()) if (f.endsWith('.schmishape')) file(join(folder, f));
// One of nearly every feature, from the kernel's own tests.
const kinds = [join(root, '../core_shape'), join(root, '../../core_shape')].map((p) => join(p, 'crates/document/tests/every_kind.json')).find(existsSync);
if (kinds) JSON.parse(readFileSync(kinds, 'utf8')).forEach((d, i) => docs.push([`every kind ${i}`, d]));
else console.log('  (core_shape isn’t beside this folder, so its documents with every kind of feature are left out)');
for (const { kind } of KINDS) { const size = sizesOf(kind)[2]; docs.push([`standard ${kind}`, JSON.parse(standardText({ kind, size, ...(['iso4762', 'iso4017', 'iso10642'].includes(kind) ? { length: lengthsOf(kind, size)[2] } : {}) }))]); }
// Those the other suites open, and the app's example.
docs.push(
  ['cube on a variable', document([{ type: 'solid', shape: 'box', dx: 'side', dy: 'side', dz: 'side', mode: 'new_body' }], [{ name: 'side', value: 3 }])],
  ['box', document([box(10)])],
  ['plate of holes', document([{ type: 'sketch', regions: [{ outer: { type: 'rect', w: 120, h: 80 } }] }, { type: 'extrude', sketch: 1, length: 10 },
    { type: 'sketch', regions: Array.from({ length: 24 }, (_, i) => ({ outer: { type: 'circle', cx: 10 + (i % 6) * 20, cy: 10 + Math.floor(i / 6) * 20, r: 4 } })) }, { type: 'extrude', sketch: 3, length: 12, start: -1, mode: 'remove' }])],
  ['revolve with the app’s axis', document([{ name: 'Sketch 1', type: 'constrained_sketch', plane: FRONT, sketch: (() => { const s = outline([[10, 0], [20, 0], [20, 30], [10, 30]]); s.entities.push({ id: 9, type: 'line', start: [-5, 0], end: [-5, 30], construction: true }); return s; })() },
    { name: 'Revolve 1', type: 'revolve', sketch: 1, degrees: 360, mode: 'new_body', axis: { point: [-5, 0], direction: [0, 30] }, app: { axis: 'line:9' } }])],
  ['the example', document([
    { name: 'Section', type: 'constrained_sketch', plane: FRONT, sketch: outline([[0, 0], [40, 0], [40, 8], [8, 8], [8, 45], [0, 45]], [{ type: 'coincident', a: '1.start', b: 'origin' }, ...[1, 3, 5].map((a) => ({ type: 'horizontal', a: `${a}` })), ...[2, 4, 6].map((a) => ({ type: 'vertical', a: `${a}` })), { type: 'distance', a: '1', value: 'depth' }, { type: 'distance', a: '2', value: 'wall' }, { type: 'distance', a: '5', value: 'wall' }, { type: 'distance', a: '6', value: 'height' }]) },
    { name: 'Body', type: 'extrude', sketch: 1, start: '-width', length: 'width', mode: 'add' },
    { name: 'Inner round', type: 'fillet', edges: { between: ['f2:side.3', 'f2:side.4'] }, radius: 6, propagate: true },
    { name: 'Hole positions', type: 'sketch', plane: TOP, regions: [{ outer: { type: 'circle', cx: 26, cy: 'width * 0.25', r: 'hole / 2' } }, { outer: { type: 'circle', cx: 26, cy: 'width * 0.75', r: 'hole / 2' } }] },
    { name: 'Holes', type: 'extrude', sketch: 4, start: -1, length: 'wall + 2', mode: 'remove' },
  ], [['width', 60], ['depth', 40], ['height', 45], ['wall', 8], ['hole', 9]].map(([name, value]) => ({ name, value })))],
);

/** Opens a document in an engine that's empty, and says how it built: each step's state and all that's measured. */
async function build(d, e = k) {
  await e.call('document_new');
  let said;
  try { said = JSON.parse((await e.call('document_open', { text: JSON.stringify(d) })).replace(/^[^{]*/, '')); } catch (x) { return { error: x.message }; }
  return { states: said.features.map((f) => (f.state === 'reused' ? 'rebuilt' : f.state)), failed: said.failed, bodies: JSON.parse(await e.call('bodies_list').catch(() => '[]')).map((b) => [b.body, b.volume ?? 0, b.area ?? 0, b.faces]) };
}
/** Whether two builds are the same: sizes to a millionth of themselves, or by as much as a skin of a ten-thousandth of a millimetre is, to which the text rounds places nothing holds. */
const alike = (a, b, part = 1e-6) => a.error === b.error && JSON.stringify([a.states, a.failed]) === JSON.stringify([b.states, b.failed]) && a.bodies?.length === b.bodies?.length
  && (a.bodies ?? []).every((x, i) => x.every((v, j) => (typeof v === 'number' ? Math.abs(v - b.bodies[i][j]) <= Math.max(part * Math.max(1, Math.abs(v)), part < 1e-6 ? 0 : j === 1 ? 1e-4 * x[2] : 0) : v === b.bodies[i][j])));

if (doing(1)) {
  console.log(`${docs.length} documents, to text and back`);
  const lost = [], other = [], apart = [], off = [], broken = [];
  let json = 0, text = 0, features = 0;
  for (const [name, d] of docs) {
    const t = writeText(d), same = readText(t, d), alone = readText(t);
    json += JSON.stringify(d).length; text += t.length; features += d.features.length;
    if (!same.doc || JSON.stringify(same.doc) !== JSON.stringify(d) || changes(d, same.doc).length) lost.push(`${name} ${JSON.stringify(same.problems[0] ?? changes(d, same.doc)).slice(0, 200)}`);
    if (!alone.doc || writeText(alone.doc) !== t) { other.push(`${name} ${JSON.stringify(alone.problems[0] ?? '')}`); continue; }
    const [a, b] = [await build(d), await build(alone.doc)];
    if (a.error) broken.push(name);
    if (!alike(a, b, 1e-9)) { off.push(name); if (!alike(a, b)) apart.push(`${name} ${JSON.stringify(a).slice(0, 250)} / ${JSON.stringify(b).slice(0, 250)}`); }
  }
  check('each reads back as the very same document, to the last digit and with no change', !lost.length, lost.join('\n'));
  check('each text by itself, with no document beside it, gives the same text again', !other.length, other.join('\n'));
  check('and builds the same: features, parts, faces, and volumes to a millionth', !apart.length, apart.join('\n'));
  check('the engine opens all of them', !broken.length, broken.join());
  console.log(`       ${features} features; ${json} characters of JSON are ${text} of text (${Math.round((100 * text) / json)} %)${off.length ? `; by the text alone a hair apart, as places are rounded: ${off.join(', ')}` : ''}`);
}

// ---- Edits
if (doing(2) || doing(3)) {
  const half = Math.ceil(EDITS / 2), HALF = part === 2 ? half : EDITS - half;
  console.log(`${HALF} edits at random (--seed ${SEED}, half ${part - 1} of 2)`);
  let state = SEED * 7919 + 13 * part;
  const random = () => { state = (state * 1103515245 + 12345) % 2147483648; return state / 2147483648; }, pick = (l) => l[Math.floor(random() * l.length)];
  const headOf = /^(suppressed )?([a-z_]+) (".*?"|\S+) #(\d+)/, starts = (ls) => ls.flatMap((l, i) => (headOf.test(l) ? [i] : []));
  const blockEnd = (ls, i) => { if (/\}\s*(\/\/.*)?$/.test(ls[i])) return i; let e = i; while (ls[e] !== '}') e++; return e; };
  /** Each gives the new lines, and how many features and variables should change. Null where the text has nothing for it. */
  const EDIT = {
    variable: (ls) => { const i = pick(ls.flatMap((l, i) => (/^var \w+ = [\d.]+$/.test(l) ? [i] : []))); if (i === undefined) return null; ls[i] = ls[i].replace(/[\d.]+$/, (n) => +(n * 1.02).toFixed(3)); return { ls, parameters: 1 }; },
    size: (ls) => { const i = pick(ls.flatMap((l, i) => (/\b(length|radius|distance|thickness|degrees|depth): [\d.]+/.test(l) && !/^ {2}(line|arc|circle|point)/.test(l) ? [i] : []))); if (i === undefined) return null; ls[i] = ls[i].replace(/\b(length|radius|distance|thickness|degrees|depth): ([\d.]+)/, (_, w, n) => `${w}: ${+(n * 0.97).toFixed(3)}`); return { ls, features: 1 }; },
    dimension: (ls) => { const i = pick(ls.flatMap((l, i) => (/^ {2}.*(length|diameter|radius|\)) = [\d.]+$/.test(l) ? [i] : []))); if (i === undefined) return null; ls[i] = ls[i].replace(/[\d.]+$/, (n) => +(n * 1.01).toFixed(3)); return { ls, features: 1 }; },
    rename: (ls) => { const i = pick(starts(ls)), old = headOf.exec(ls[i])[3]; if (ls.filter((l) => headOf.exec(l)?.[3] === old).length > 1) return null; const at = new RegExp(`(^|[^\\w."])${old.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w"])`, 'gu'); return { ls: ls.map((l) => (/\/\//.test(l) ? l : l.replace(at, (m, a) => `${a}"New name, 2"`))), renames: 1 }; },
    off: (ls) => { const i = pick(starts(ls)); ls[i] = ls[i].startsWith('suppressed ') ? ls[i].slice(11) : `suppressed ${ls[i]}`; return { ls, features: 1 }; },
    last: (ls) => { const i = starts(ls).pop(), id = headOf.exec(ls[i])[4], name = headOf.exec(ls[i])[3], e = blockEnd(ls, i), out = [...ls.slice(0, i), ...ls.slice(e + 1)].filter((l) => !l.startsWith(`part ${name}`) && !l.startsWith(`part #${id}`)); return { ls: out, features: 1 }; },
    add: (ls) => { const i = starts(ls).pop(), e = blockEnd(ls, i); ls.splice(e + 1, 0, '', '// A peg, by hand', 'sketch "Peg outline" on top {', '  circle 1: [500, 0], diameter = 8', '  at(1.center) = [500, 0]', '}', 'extrude Peg { sketch: "Peg outline", length: 10, mode: new_body }'); return { ls, features: 2 }; },
    remark: (ls) => { const i = pick(starts(ls)); ls.splice(i, 0, '// Said about this one', '// in two lines'); ls[i + 2] += '  // and this'; return { ls, features: 0 }; },
    many: (ls) => { let n = 0; const done = ls.map((l) => (/^[a-z_]+ .* \{ .*\b(length|radius|distance): [\d.]+/.test(l) ? (n++, l.replace(/\b(length|radius|distance): ([\d.]+)/, (_, w, v) => `${w}: ${+(v * 0.98).toFixed(3)}`)) : l)); return n > 1 ? { ls: done, features: n } : null; },
  };
  const wrong = [], tally = {}, refused = [], slower = [];
  let steps = 0, made = 0;
  const some = docs.filter(([, d]) => d.features.length > 1);
  for (let tries = 0; made < HALF && tries < HALF * 20; tries++) {
    const [name, d] = pick(some), kind = Object.keys(EDIT)[made % Object.keys(EDIT).length], edit = EDIT[kind](writeText(d).trimEnd().split('\n'));
    if (!edit) continue;
    made++;
    tally[kind] = (tally[kind] ?? 0) + 1;
    const fault = (s) => wrong.push(`${kind} in ${name}: ${s}`), text = `${edit.ls.join('\n')}\n`, r = readText(text, d);
    if (!r.doc) { fault(JSON.stringify(r.problems[0])); continue; }
    if (writeText(r.doc).replace(/[\s,]+|#\d+/g, '') !== text.replace(/[\s,]+|#\d+/g, '')) fault(`is written differently: ${writeText(r.doc).split('\n').map((l, i) => [l, text.split('\n')[i]]).filter(([a, b]) => a?.replace(/#\d+/, '') !== b?.replace(/#\d+/, '')).slice(0, 3).map((x) => x.join(' <> ')).join(' | ')}`);
    const list = changes(d, r.doc), count = (...tools) => list.filter((c) => tools.includes(c.tool)).length;
    steps += list.length;
    const touched = new Set(list.filter((c) => /^feature_/.test(c.tool) && c.tool !== 'feature_rename').map((c) => c.args.id)).size;
    if (touched !== (edit.features ?? 0) || count('feature_rename') !== (edit.renames ?? 0) || count('parameter_set') !== (edit.parameters ?? 0)) fault(`expected ${JSON.stringify({ ...edit, ls: undefined })}, got ${told(list, d, r.doc).join('; ')}`);
    // The steps one by one, and the result opened whole, have to end at the same document.
    const whole = await build(r.doc, spare);
    await k.call('document_open', { text: JSON.stringify(d) });
    try { for (const c of list) await k.call(c.tool, c.args); } catch (e) { refused.push(`${kind} in ${name}: ${e.message.split('\n')[0].slice(0, 120)}`); if (!whole.failed && !whole.error) fault(`steps refused, though it builds whole: ${e.message}`); continue; }
    const [a, b] = [JSON.parse(await k.call('document_show')), JSON.parse(await spare.call('document_show'))];
    delete a.next_id; delete b.next_id;
    const plain = (x) => JSON.stringify(x, (_, v) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([p], [q]) => (p < q ? -1 : 1))) : v));
    if (plain(a) !== plain(b)) { const i = a.features.findIndex((f, j) => plain(f) !== plain(b.features[j])); fault(`the steps end elsewhere: ${i < 0 ? plain([a.parameters, a.app]).slice(0, 300) : `${plain(a.features[i]).slice(0, 300)} / ${plain(b.features[i]).slice(0, 300)}`}`); }
  }
  check(`each changes what was edited and nothing else (${Object.entries(tally).map(([a, b]) => `${b} ${a}`).join(', ')})`, made === HALF && !wrong.length, `${wrong.length} wrong of ${made}\n${wrong.slice(0, 8).join('\n')}`);
  console.log(`       ${steps} steps in all${refused.length ? `; ${refused.length} gave a model that can’t be built, which the engine refuses as it does from the app:\n         ${refused.slice(0, 4).join('\n         ')}` : ''}`);
}

// ---- By hand: a box with a lid, picked by meaning
const LID = `schmishape text 1

// What the box is made for
var width = 60
var depth = 40
var height = 20
var wall = 2
var screw = 5  // from the corner, to the middle of the screw

sketch Outline on top {
  // Starts at the corner
  line bottom: origin -> [60, 0], horizontal, length = width
  line right: bottom.end -> [60, 40], vertical, length = depth
  line back: right.end -> [0, 40], horizontal
  line left: back.end -> origin, vertical
}

extrude Box { sketch: Outline, length: height, mode: new_body }
fillet Corners { edges: parallel(z) and part(Box) count 4, radius: 3 }
shell Hollow { thickness: wall, open: faces(topmost(facing(+z))) }

sketch "Lid outline" on Hollow:rim, z +z {
  line 1: [0, 0] -> [60, 0], horizontal
  line 2: 1.end -> [60, 40], vertical
  line 3: 2.end -> [0, 40], horizontal
  line 4: 3.end -> 1.start, vertical
  at(1.start) = [0, 0]
  at(3.start) = [width, depth]
}

// The lid lies on the box
extrude Lid { sketch: "Lid outline", length: 3, mode: new_body }

hole Screws {
  points: [[screw, screw], [width - screw, screw], [width - screw, depth - screw], [screw, depth - screw]]
  plane: Lid:end
  size: M3  // as everywhere else
  end: through_all
  bodies: [Lid]
}

chamfer "Hole edges" { edges: on(hole(M3)) and on(Lid:end) count 4, distance: 0.4 }
fillet "Lid top" { edges: on(topmost(plane and part(Lid))) and line, radius: 0.5 }

part Lid { name: Deckel, color: "#ffffff" }
`;
if (doing(4)) {
  console.log('a box with a lid, written by hand');
  const place = LID.replace('Hollow:rim, z +z', '{origin: [0, 0, height], z: +z}');
  let r = readText(place);
  check('it reads', !!r.doc, JSON.stringify(r.problems));
  check('four steps have to be looked up', r.asks.length === 4, r.asks.join());
  let l = await lookUp(r.doc, spare.call);
  check('and all are found', !l.missed.length, JSON.stringify(l.missed));
  const lid = l.doc, built = await build(lid);
  check('it builds', !built.failed && !built.error && built.bodies.length === 2, JSON.stringify(built));
  const t = writeText(lid);
  check('the queries, comments and names of lines are in the text that comes back', ['parallel(+z) and part(Box) count 4', 'faces(topmost(facing(+z)))', 'on(hole(M3)) and on(Lid:end) count 4', '// Starts at the corner', '// as everywhere else', 'line bottom #1: origin', '// from the corner, to'].every((s) => t.includes(s)), t);
  check('and that text is the same model', JSON.stringify(readText(t, lid).doc) === JSON.stringify(lid) && !readText(t, lid).asks.length);

  const small = readText(t.replace('var height = 20', 'var height = 12').replace('var width = 60', 'var width = 90').replace('var depth = 40', 'var depth = 55'), lid);
  l = await lookUp(small.doc, spare.call);
  const grown = await build(l.doc);
  check('another size of the box still finds them all', !l.missed.length && !grown.failed && grown.bodies.length === 2, JSON.stringify([l.missed, grown.failed]));

  // A new hole of another size, and one more of the same: “all M3 holes” is one more.
  const more = readText(t.replace('[screw, depth - screw]]', '[screw, depth - screw], [width / 2, depth / 2]]'), lid);
  l = await lookUp({ ...more.doc }, spare.call);
  check('one hole more isn’t what count says, and it’s said in words', l.missed[0]?.message === 'on(hole(M3)) and on(Lid:end) finds 5 edges, where count says 4: ' + l.missed[0]?.message.split(': ').slice(1).join(': '), JSON.stringify(l.missed));
  const five = readText(t.replace('[screw, depth - screw]]', '[screw, depth - screw], [width / 2, depth / 2]]').replace('on(Lid:end) count 4', 'on(Lid:end)'), lid);
  l = await lookUp(five.doc, spare.call);
  const picked = l.doc.features.find((f) => f.name === 'Hole edges').edges;
  check('without a count the fifth is taken too', !l.missed.length && picked.any?.length === 5 && !(await build(l.doc)).failed, JSON.stringify([l.missed, picked]));

  // The model drawn over: the outline's lines all go, and come again with other numbers. Names are lost with them, meanings aren't.
  const redrawn = structuredClone(lid), o = redrawn.features[0].sketch, by = { 1: 11, 2: 12, 3: 13, 4: 14 };
  for (const e of o.entities) e.id = by[e.id];
  for (const c of o.constraints) for (const f of ['a', 'b']) if (typeof c[f] === 'string') c[f] = c[f].replace(/^\d+/, (n) => by[n]);
  const again = await lookUp(redrawn, spare.call), whole = await build(again.doc), names = structuredClone(redrawn);
  delete names.app.text.queries;
  const byName = await build(names);
  check('an outline drawn anew: picked by meaning it builds, and by names it doesn’t', !again.missed.length && !whole.failed && !whole.error && !!(byName.failed || byName.error), JSON.stringify([again.missed, whole.failed, byName.failed]));

  // What the text leaves out of a placement stays when only a name in it changes.
  const lying = document([{ ...box(10), name: 'Block' }, { name: 'On it', type: 'constrained_sketch', plane: { origin: [0, 0, 10], z: [0, 0, 1], x: [1, 0, 0], on_face: 'f1:end' }, sketch: outline([[1, 1], [5, 1], [5, 5]]) }]);
  const called = changes(lying, readText(writeText(lying).replace(/Block/g, 'Brick'), lying).doc);
  check('a new name for a feature is one change, also where a sketch lies on it', called.length === 1 && called[0].tool === 'feature_rename', JSON.stringify(called));

  // Edits with the mouse, which know nothing of the text.
  const mouse = structuredClone(lid);
  mouse.features.find((f) => f.name === 'Lid').length = 4;
  mouse.features[0].sketch.constraints.pop();
  mouse.features.splice(mouse.features.findIndex((f) => f.name === 'Lid top'), 1);
  const after = writeText(mouse);
  check('comments outlive changes made with the mouse', ['// The lid lies on the box', '// Starts at the corner', '// What the box is made for', '// as everywhere else'].every((s) => after.includes(s)) && /length: 4/.test(after), after);
  const repicked = structuredClone(lid);
  repicked.features.find((f) => f.name === 'Corners').edges = { between: ['f2:side.1', 'f2:side.2'] };
  const shown = writeText(repicked);
  check('edges picked anew with the mouse take the place of the query', shown.includes('fillet Corners #3 { edges: between(Box:side.bottom, Box:side.right), radius: 3 }'), shown.split('\n').find((x) => x.includes('Corners')));
  check('and nothing of it is left once it’s read again', !readText(shown, repicked).doc.app.text.queries[3]);
}

if (doing(4)) {
  console.log('wrong texts, and what’s said about them');
  const base = readText(LID.replace('Hollow:rim, z +z', '{origin: [0, 0, height], z: +z}')).doc, good = writeText(base);
  const say = (what, from, to, want) => {
    const t = good.replace(from, to);
    if (t === good) return check(what, false, 'the text has nothing to put it in');
    const r = readText(t, base), said = r.problems.map((p) => `${p.line}:${p.column} ${p.message}`), line = t.split('\n').findIndex((l, i) => l !== good.split('\n')[i]) + 1;
    check(`${what}: ${said[0] ?? 'nothing said'}`, !r.doc && want.test(r.problems[0]?.message ?? '') && r.problems[0].line === line, `line ${line} expected; ${said.join(' | ')}`);
  };
  say('a word mistyped', 'extrude Box', 'extrud Box', /“extrud” isn’t a feature. Did you mean extrude/);
  say('a field mistyped', 'distance: 0.4', 'distnce: 0.4', /chamfer has no “distnce”. Did you mean distance/);
  say('a name mistyped', 'sketch: Outline', 'sketch: Outlin', /Outlin.*Did you mean Outline/);
  say('a variable mistyped', 'thickness: wall', 'thickness: wal', /wal.*Did you mean wall/);
  say('a way to pick mistyped', 'on(topmost(', 'on(topmst(', /topmst.*Did you mean topmost/);
  say('a face where edges belong', 'on(hole(M3)) and on(Lid:end)', 'Lid:end', /This is a face, and edges belong here/);
  say('one of some words', 'mode: new_body', 'mode: new', /mode is add, remove, .*not “new”/);
  say('= for a colon', 'radius: 3', 'radius = 3', /takes a colon, not =/);
  say('a value left out', 'length: height', 'length: ', /./);
  say('a bracket never closed', 'depth - screw]]', 'depth - screw]', /never closed|closed by/);
  say('a sum that stops', 'width - screw, screw]', 'width - , screw]', /./);
  say('a radius that’s missing', ', radius: 3 }', ' }', /Corners needs a radius/);
  say('a curve that isn’t there', 'right.end ->', 'rigt.end ->', /no curve called “rigt”. Did you mean right/);
  say('a height between lines', 'at(1.start)', 'at(1)', /line/);
  say('a constraint mistyped', 'at(1.start)', 'att(1.start)', /“att” isn’t a curve or a constraint/);
  say('a place that hangs on a variable', '[0, 40], horizontal', '[0, depth], horizontal', /in numbers/);
  say('two of one number', '#2 {', '#1 {', /#1 is “Outline” already/);
  say('another kind under the same number', 'extrude Lid ', 'revolve Lid ', /can’t become a revolve/);
  say('a variable that depends on itself', 'var wall = 2', 'var wall = wall + 1', /depends on itself/);
  const inches = readText('var a = 1 in\nvar b = 2 cm + a\nsolid Block { shape: box, dx: b, dy: 0.5 in, dz: 5 mm, mode: new_body }').doc;
  check('units come to millimetres', JSON.stringify([...inches.parameters.map((p) => p.value), inches.features[0].dy, inches.features[0].dz]) === '[25.4,"20 + a",12.7,5]', JSON.stringify(inches));
  say('a comment and nothing in the braces', '{ sketch: Outline, length: height, mode: new_body }', '{ }', /needs a sketch/);
  const early = good.replace(/extrude Lid [^\n]*\n/, '').replace('part Lid', 'extrude Lid { sketch: "Lid outline", length: 3, mode: new_body }\n\npart Lid'), r = readText(early, base);
  check(`a feature used before it’s made: ${r.problems[0]?.message}`, /comes further down/.test(r.problems[0]?.message ?? ''));
  const both = readText(good.replace('radius: 3', 'radius: 3 mmm').replace('distance: 0.4', 'distnce: 0.4').replace('var wall = 2', 'var wall = '), base);
  check('all that’s wrong is said at once', both.problems.length >= 3, JSON.stringify(both.problems));
  // Nothing may throw, whatever it's given.
  let thrown = null, state = SEED;
  for (let i = 0; i < 1500 && !thrown; i++) {
    state = (state * 1103515245 + 12345) % 2147483648;
    const a = state % good.length, n = (state >> 8) % 7, junk = ['', '{', '}', '"', '(', ']', '#', '\n', ' and ', '//'][(state >> 12) % 10], t = good.slice(0, a) + junk + good.slice(a + n);
    try { const x = readText(t, base); if (!x.doc && !x.problems.length) throw new Error('no document, and nothing said'); if (x.problems.some((p) => !(p.line > 0 && p.column > 0) || /undefined|NaN/.test(p.message))) throw new Error(JSON.stringify(x.problems)); } catch (e) { thrown = `${JSON.stringify(t.slice(Math.max(0, a - 40), a + 40))}: ${e.stack}`; }
  }
  check('1500 texts with something torn out or put in: each is read or explained', !thrown, thrown);
}

console.log(`  ${failed ? `${failed} FAILED, ` : ''}${passed} ok, ${Math.round((performance.now() - began) / 1000)} s`);
process.exit(failed ? 1 : 0);
