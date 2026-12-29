// The model as text (src/text, docs/text-format.md), with the engine in Node: documents to text and back, what edits of the
// text come to, comments and queries that outlive changes, and what's said about texts that are wrong.
// Usage: node scripts/test-text.mjs [--seed 1] [--edits 100] [folder with more .schmishape files …]
import { spawn } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { join } from 'node:path';
import { wasmKernel } from './kernel-sides.mjs';

registerHooks({ resolve: (s, c, next) => next(/^\.\.?\//.test(s) && !/\.\w+$/.test(s) ? `${s}.ts` : s, c) });
const { writeText, readText, changes, reordered, told, merged, asKernel, askText, readQuery, faultText, Names, withNumbers } = await import('../src/text/index.ts');
const { standardText } = await import('../src/standard/document.ts');
const { KINDS, sizesOf, lengthsOf } = await import('../src/standard/tables.ts');

const args = process.argv.slice(2), option = (n, d) => { const i = args.indexOf(`--${n}`); return i < 0 ? d : Number(args.splice(i, 2)[1]); };
const SEED = option('seed', 1), EDITS = option('edits', 100), root = join(import.meta.dirname, '..');
// test-all.mjs gives every suite its page and a folder for pictures, and there’s no page here.
if (/^http/.test(args[0] ?? '')) args.splice(0, 2);
let failed = 0, passed = 0;
const check = (what, ok, more = '') => { if (ok) passed++; else failed++; console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}${ok || !more ? '' : `: ${String(more).slice(0, 900)}`}`); };
const began = performance.now();
// The parts have nothing to do with one another, so without --part they run side by side.
const PARTS = 5, part = option('part', 0), doing = (n) => part === n;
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
for (const folder of [join(root, 'examples'), ...args]) for (const f of readdirSync(folder).sort()) if (/\.(sshape|schmishape)$/.test(f)) file(join(folder, f));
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
/** Whether two builds are the same: sizes to a millionth of themselves, or by as much as a skin of a ten-thousandth of a millimetre is, and for areas a seam of that along the faces' edges, to which the text rounds places nothing holds. */
const alike = (a, b, part = 1e-6) => a.error === b.error && JSON.stringify([a.states, a.failed]) === JSON.stringify([b.states, b.failed]) && a.bodies?.length === b.bodies?.length
  && (a.bodies ?? []).every((x, i) => x.every((v, j) => (typeof v === 'number' ? Math.abs(v - b.bodies[i][j]) <= Math.max(part * Math.max(1, Math.abs(v)), part < 1e-6 ? 0 : j === 1 ? 1e-4 * x[2] : j === 2 ? 1e-4 * 4 * Math.sqrt(x[2] * x[3]) : 0) : v === b.bodies[i][j])));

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
  const lid = r.doc, built = await build(lid);
  check('it builds', !built.failed && !built.error && built.bodies.length === 2, JSON.stringify(built));
  const t = writeText(lid);
  check('the queries, comments and names of lines are in the text that comes back', ['parallel(+z) and part(Box) count 4', 'faces(topmost(facing(+z)))', 'on(hole(M3)) and on(Lid:end) count 4', '// Starts at the corner', '// as everywhere else', 'line bottom #1: origin', '// from the corner, to'].every((s) => t.includes(s)), t);
  check('and that text is the same model', JSON.stringify(readText(t, lid).doc) === JSON.stringify(lid));

  const small = readText(t.replace('var height = 20', 'var height = 12').replace('var width = 60', 'var width = 90').replace('var depth = 40', 'var depth = 55'), lid);
  const grown = await build(small.doc);
  check('another size of the box still finds them all', !grown.failed && !grown.error && grown.bodies.length === 2, JSON.stringify(grown));

  // A new hole of another size, and one more of the same: “all M3 holes” is one more.
  const more = readText(t.replace('[screw, depth - screw]]', '[screw, depth - screw], [width / 2, depth / 2]]'), lid);
  const five1 = JSON.parse((await spare.call('document_open', { text: JSON.stringify(more.doc) })).replace(/^[^{]*/, '')).features.find((f) => f.state === 'failed');
  const words = five1?.query_fault && faultText(five1.query_fault, five1.error, new Names(more.doc.features, more.doc.app.text.curves));
  check('one hole more isn’t what count says, and it’s said in words', /^the query on\(hole\(M3\)\) and on\(Lid:end\) finds 5 edges, where count says 4: between\(/.test(words ?? '') && !/f\d+:/.test(words), JSON.stringify([words, five1]));
  const five = readText(t.replace('[screw, depth - screw]]', '[screw, depth - screw], [width / 2, depth / 2]]').replace('on(Lid:end) count 4', 'on(Lid:end)'), lid);
  const wrongs = [['on(hole(M3)) and on(Lid:end) count 4', 'on(hole(M4))'], ['on(hole(M3)) and on(Lid:end) count 4', 'ellipse and on(Lid:end)']];
  const told2 = [];
  for (const [a, b] of wrongs) { const d = readText(t.replace(a, b), lid).doc, f = JSON.parse((await spare.call('document_open', { text: JSON.stringify(d) })).replace(/^[^{]*/, '')).features.find((x) => x.state === 'failed'); told2.push(f?.query_fault ? faultText(f.query_fault, f.error, new Names(d.features, d.app.text.curves)) : f?.error); }
  console.log('      ', told2.join('\n       '));
  check('one that finds nothing says so without the kernel’s own writing', told2.every((s) => /finds no edge/.test(s) && !/[{}]|f\d/.test(s)), JSON.stringify(told2));
  const fifth = await build(five.doc, spare), rims = JSON.parse(await spare.call('find', { edges: five.doc.features.find((f) => f.name === 'Hole edges').edges.query, before: five.doc.features.find((f) => f.name === 'Hole edges').id }));
  check('without a count the fifth is taken too', !fifth.failed && !fifth.error && rims.length === 5, JSON.stringify([fifth.failed, rims.length]));

  // The model drawn over: the outline's lines all go, and come again with other numbers. Names are lost with them, meanings aren't.
  const redrawn = structuredClone(lid), o = redrawn.features[0].sketch, by = { 1: 11, 2: 12, 3: 13, 4: 14 };
  for (const e of o.entities) e.id = by[e.id];
  for (const c of o.constraints) for (const f of ['a', 'b']) if (typeof c[f] === 'string') c[f] = c[f].replace(/^\d+/, (n) => by[n]);
  const whole = await build(redrawn), names = structuredClone(redrawn);
  names.features.find((f) => f.name === 'Corners').edges = { any: [1, 2, 3, 4].map((n) => ({ between: [`f2:side.${n}`, `f2:side.${n % 4 + 1}`] })) };
  const byName = await build(names);
  check('an outline drawn anew: picked by meaning it builds, and by names it doesn’t', !whole.failed && !whole.error && !!(byName.failed || byName.error), JSON.stringify([whole.failed, byName.failed]));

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

// ---- What the app adds: notes on variables, shared ones, holes that keep their numbers, and two edits at once
if (doing(4)) {
  // Curves of a sketch further up, by the names they go by there.
  const TWO = `schmishape text 1

sketch Outline #1 on top {
  line bottom #1: [0, 0] -> [40, 0]
  circle 2: [10, 10], radius ~4
}

sketch "Second one" #2 on front {
  use #1: Outline.bottom
  use #2: Outline.bottom.end
  guide #3: Outline.2.center
  guide #4: Outline.2
  line 5: [0, 5] -> [3, 9]
}
`;
  const r = readText(TWO), of = (d) => d.features[1].sketch.entities.filter((e) => e.type === 'projected').map((e) => [e.from, e.construction === false]);
  check('curves and points of another sketch are read', JSON.stringify(r.doc && of(r.doc)) === JSON.stringify([[{ sketch: 1, entity: 1 }, true], [{ sketch: 1, entity: '1.end' }, true], [{ sketch: 1, entity: '2.center' }, false], [{ sketch: 1, entity: 2 }, false]]), JSON.stringify(r.doc ? of(r.doc) : r.problems));
  if (r.doc) {
    const out = writeText(r.doc), again = readText(out, r.doc);
    check('and written so again', ['use 1: Outline.bottom\n', 'use 2: Outline.bottom.end', 'guide 3: Outline.2.center', 'guide 4: Outline.2\n'].every((x) => out.includes(x)), out);
    check('to the letter', again.doc && JSON.stringify(of(again.doc)) === JSON.stringify(of(r.doc)) && writeText(again.doc) === out, JSON.stringify(again.problems ?? ''));
    const renamed = readText(out.replace('sketch Outline #1', 'sketch "Base outline" #1').replaceAll('Outline.', '"Base outline".'), r.doc);
    check('with a sketch of a name in two words', renamed.doc && JSON.stringify(of(renamed.doc)) === JSON.stringify(of(r.doc)), JSON.stringify(renamed.problems ?? ''));
  }
  const says = (from, to) => JSON.stringify(readText(TWO.replace(from, to)).problems ?? '');
  check('one that isn’t there is named', /top/.test(says('Outline.bottom\n', 'Outline.top\n')), says('Outline.bottom\n', 'Outline.top\n'));
  const late = readText('schmishape text 1\n\nsketch A #1 on top {\n  use 1: B.1\n}\n\nsketch B #2 on top {\n  line 1: [0, 0] -> [9, 0]\n}\n').problems;
  check('one further down is refused in words', /further down/.test(JSON.stringify(late ?? '')), JSON.stringify(late ?? ''));
}

if (doing(5)) {
  { // Notes on the model (src/remarks) aren't in the text, and an edit of it leaves them as they are.
    const text = 'schmishape text 1\n\nsolid Ball { shape: sphere, radius: 5, mode: new_body }\n', made = readText(text, null), d = made.doc && { ...made.doc, app: { ...made.doc.app, remarks: [{ id: 'nabc', text: 'Is Ball #1 needed?\n// really', on: [{ of: made.doc.features[0].id }] }] } };
    const again = d && readText(writeText(d).replace('radius: 5', 'radius: 6'), d);
    check('notes on the model stay through an edit of the text, which doesn’t have them', !!again?.doc && !writeText(d).includes('needed') && again.doc.features[0].radius === 6 && JSON.stringify(again.doc.app?.remarks) === JSON.stringify(d.app.remarks), JSON.stringify(again?.problems ?? made.problems));
  }
  console.log('in the app');
  const defs = JSON.parse(readFileSync(new URL('../src/ai/tools.json', import.meta.url), 'utf8')), example = /```\n([^]*?)```/.exec(defs.kernel.text)[1], app = { fold: true, shared: [{ name: 'clear', value: 0.2, note: 'Between two parts\nthat slide' }, { name: 'long', value: 80 }] };
  const plate = readText(example, null, app), made = plate.doc && (await build(plate.doc));
  check('the example in the guide for agents reads, builds, and is written the way it stands there', !!made && !made.failed && !made.error && writeText(plate.doc) === example, JSON.stringify([plate.problems, made]) + (plate.doc ? writeText(plate.doc) : ''));
  const base = JSON.parse((await k.call('document_open', { text: JSON.stringify(plate.doc) }), await k.call('document_show'))), text = writeText(base, app);
  const edit = (from, to, d = base, a = app) => { const t = writeText(d, a), n = t.replace(from, to); if (n === t) throw new Error(`nothing to replace: ${from}`); return readText(n, d, a); };

  check('what’s behind a variable is its note in the app', base.app.variable_notes?.width === 'outside' && !base.app.text?.notes?.['v:width'] && edit('  // outside', '').doc.app.variable_notes === undefined && edit('var hole = 5', 'var hole = 5  // for M4').doc.app.variable_notes.hole === 'for M4', JSON.stringify(base.app));
  const lines = structuredClone(base);
  lines.app.variable_notes.hole = 'two\nlines';
  check('a note of two lines stays as it is', writeText(lines).includes('var hole = 5  // two lines') && edit('width = 60', 'width = 61', lines).doc.app.variable_notes.hole === 'two\nlines' && JSON.stringify(readText(writeText(lines), lines).doc) === JSON.stringify(lines));

  const uses = edit('var hole = 5', 'var hole = 5 + clear').doc;
  check('a shared variable can be used without being named first', uses?.parameters.length === 2 && uses.parameters[1].value === '5 + clear');
  const copied = { ...uses, parameters: [...uses.parameters, { name: 'clear', value: 0.2 }], app: { ...uses.app, shared: ['clear'] } }, shown = writeText(copied, app);
  check('and is listed with its note, which isn’t changed here', shown.includes('shared clear = 0.2  // Between two parts that slide\n') && JSON.stringify(readText(shown, copied, app).doc) === JSON.stringify(copied) && /shared variables/.test(edit('that slide', 'that turn', copied).problems[0]?.message) && /isn’t changed here/.test(edit('clear = 0.2', 'clear = 0.3', copied).problems[0]?.message));
  check('one there isn’t is said', /no shared variable cleer/.test(edit('var hole', 'shared cleer = 1\nvar hole').problems[0]?.message));
  // Every way to pick, against the kernel: it takes it, and it's written the way it was.
  await spare.call('document_open', { text: JSON.stringify(readText(LID.replace('Hollow:rim, z +z', '{origin: [0, 0, height], z: +z}')).doc) });
  const on = JSON.parse(await spare.call('document_show')), called = new Names(on.features, on.app.text.curves), vars = new Map(on.parameters.map((p) => [p.name, p.value]));
  const edges = ['line', 'circle', 'ellipse', 'traced', 'spline', 'convex', 'concave', 'radius(1.5)', 'radius(wall)', 'length(height)', 'length(20) and not part(Lid)', 'parallel(+z) and part(Box)', 'parallel([1, 1, 0]) or circle', 'on(Lid:end)', 'on(topmost(plane))', 'on(plane or cylinder)',
    'between(Lid:end, cylinder)', 'between(plane, cylinder)', 'between(Box:side.bottom, Box:side.right)', 'topmost(all)', 'bottommost(line)', 'leftmost(line and part(Lid))', 'rightmost(all)', 'frontmost(all)', 'backmost(all)', 'longest(line)', 'shortest(on(Lid:end))',
    'tangent_to(near([0, 0, 0], 5))', 'furthest([1, 1, 0], line)', 'made_by(Hollow)', 'made_by(Lid) and not circle', 'near([30, 0, 0], 2) and line', 'box([0, 0, 0], [10, 10, wall]) and line', '(line or circle) and on(all)', 'not (line or circle)', 'on(hole(M3)) count 1..8', 'any(line)'];
  const faces = ['all', 'plane', 'cylinder', 'cone', 'sphere', 'torus', 'extrusion', 'revolution', 'free_form', 'radius(wall)', 'facing(-z)', 'facing([1, 1, 0]) and part(Box)', 'hole(M3)', 'hole("M2.5")', 'hole(wall + 1)', 'made_by(Hollow)', 'touching(Lid:end)', 'topmost(facing(+z))', 'furthest([1, 1, 0], plane)',
    'largest(plane)', 'smallest(plane and not part(Lid))', 'Lid:end or Lid:start', 'not (plane or cylinder) or Lid:end', 'cylinder count 1..99'];
  const odd = [];
  for (const [list, face] of [[edges, false], [faces, true]]) for (const q of list) {
    const asked = asKernel(readQuery(q, 0, called, vars, face), face), again = askText(asked, called), want = face ? `faces(${q.replace(/ count .*/, '')})${/ count .*/.exec(q)?.[0] ?? ''}` : q;
    let refused = null;
    try { await spare.call('find', face ? { faces: asked.faces } : { edges: asked.query }); } catch (e) { refused = e.message; }
    if (again !== want || refused) odd.push([q, again, refused]);
  }
  check(`${edges.length} ways to pick edges and ${faces.length} for faces: the kernel takes each, and it’s written the way it was`, !odd.length, JSON.stringify(odd));
  const refusals = [['diameter(3)', /^radius\(1\.5\)$/], ['line(3)', /line stands by itself/], ['on()', /on takes one thing in its brackets, not 0/], ['between(Lid:end)', /between takes two faces/], ['furthest(line, line)', /A direction belongs here/], ['part(Lid:end)', /is a face. A part goes by/], ['near(3)', /A place belongs here/], ['topmost', /topmost needs brackets/], ['circle count none', /A count is a number/]];
  const said = refusals.map(([q]) => { try { const a = readQuery(q, 0, called, vars); return askText(asKernel(a, false), called); } catch (e) { return e.message; } });
  check('and what’s wrong in one is said in words', said.every((s, i) => refusals[i][1].test(s)), JSON.stringify(said));
  const asks = [edit('between(Plate:side.bottom, Plate:side.right) or parallel(+z)', 'on(topmost(plane))'), edit('parallel(+z)', 'line'), edit(/edges: .*?, radius/, 'edges: parallel(+z) count 4, radius')];
  check('edges asked for by what they are go to the kernel as they are', asks.every((r) => r.doc?.features.some((f) => f.edges?.query)), JSON.stringify(asks.map((r) => r.problems)));

  const step = `ISO-10303-21;\n${'#1 = POINT("a", 1);\n'.repeat(200)}`, imported = document([{ name: 'Bought', type: 'import_step', text: step, mode: 'new_body' }, { ...box(10), name: 'Block' }]), folded = writeText(imported, app);
  const heavy = document([{ name: 'Bought', type: 'import_step', text: { bytes: 5, sha256: '12ab' }, mode: 'new_body' }]);
  check('an imported file is folded, and stays when its feature is changed', folded.length < 600 && readText(folded.replace('extrude', 'extrude').replace('Bought', 'Motor'), imported, app).doc?.features[0].text === step && JSON.stringify(readText(folded, imported, app).doc) === JSON.stringify(imported) && JSON.stringify(readText(writeText(heavy, app), heavy, app).doc) === JSON.stringify(heavy), folded);
  check('and can’t be made from its sum', /long text that isn’t shown/.test(readText(folded.replace('Bought #1', 'Motor'), document([{ ...box(10), name: 'Block' }]), app).problems[0]?.message));

  // The numbers of a hole's holes, against what the kernel's own edit makes of them.
  let state = SEED * 31 + 7, off = [], tried = 0;
  const random = (n) => { state = (state * 1103515245 + 12345) % 2147483648; return Math.floor((state / 2147483648) * n); };
  const dots = document([{ ...box(60), name: 'Block' }, { name: 'Dots', type: 'constrained_sketch', plane: { origin: [0, 0, 60] }, sketch: { format: 'coreshape-sketch', version: 1, constraints: [], entities: [...[1, 2, 3, 4, 5, 6].map((id) => ({ id, type: 'point', at: [id * 8, 10 + (id % 2) * 20] })), { id: 7, type: 'circle', center: [55, 38], radius: 2 }] } },
    { name: 'On a plane', type: 'hole', plane: 'f1:end', points: [[10, 50], [20, 50]], diameter: 3, end: 'blind', depth: 4 }, { name: 'At points', type: 'hole', sketch: 2, points: ['1', '2', '3'], diameter: 3, end: 'blind', depth: 4 }, { name: 'At all', type: 'hole', sketch: 2, diameter: 1, end: 'blind', depth: 9 }]);
  await spare.call('document_new');
  await spare.call('document_open', { text: JSON.stringify(dots) });
  for (let i = 0; i < 60 && off.length < 3; i++) {
    const was = JSON.parse(await spare.call('document_show')), f = was.features[2 + random(3)], next = structuredClone(f);
    delete next.numbers; delete next.gone;
    if (f.sketch) { const all = ['1', '2', '3', '4', '5', '6'].filter(() => random(3)); if (all.length && (f.id !== 5 || random(4))) next.points = all.sort(() => random(3) - 1); else delete next.points; }
    else { next.points = (f.points ?? []).filter(() => random(4)); while (!next.points.length || !random(3)) next.points.push([5 + random(9) * 6, 45 + random(2) * 5]); if (!random(3)) next.points[0] = [33, 47]; if (!random(3)) next.points.splice(random(3), 0, { sketch: 2, line: 7 }); next.points = [...new Map(next.points.map((p) => [JSON.stringify(p), p])).values()]; }
    const { id, name, ...op } = next, mine = withNumbers(was, { ...was, features: was.features.map((x) => (x.id === f.id ? next : x)) }).features.find((x) => x.id === f.id);
    try { await spare.call('feature_edit', { id, feature: op }); } catch { continue; }
    tried++;
    const its = JSON.parse(await spare.call('document_show')).features.find((x) => x.id === f.id), by = (x) => JSON.stringify([x.points, x.numbers ?? null, x.gone ?? null]);
    if (by(its) !== by(mine)) off.push(`${by(f)} to\n${by(its)}, and here\n${by(mine)}`);
  }
  check(`holes keep their numbers by the kernel's own rules, in ${tried} edits`, !off.length && tried > 30, off.join('\n'));

  // Holes in the middle of something round, named by a face, an edge or a sketch's circle.
  const lug = document([{ ...box(60), name: 'Block' }, { name: 'Boss', type: 'solid', shape: 'cylinder', radius: 8, height: 12, mode: 'add', at: { origin: [30, 20, 60] } },
    { name: 'Ring', type: 'constrained_sketch', plane: { origin: [0, 0, 60] }, sketch: { format: 'coreshape-sketch', version: 1, constraints: [], entities: [{ id: 1, type: 'circle', center: [50, 50], radius: 3 }] } },
    { name: 'By the boss', type: 'hole', plane: 'f2:end', points: [{ axis_of: 'f2:side.0' }], diameter: 3, end: 'blind', depth: 4 },
    { name: 'By an edge', type: 'hole', plane: 'f1:end', points: [{ sketch: 3, line: 1 }, [8, 8]], diameter: 3, end: 'blind', depth: 4 }]);
  await spare.call('document_new');
  await spare.call('document_open', { text: JSON.stringify(lug) });
  const sides = JSON.parse(await spare.call('faces_list')).filter((f) => f.surface === 'cylinder' && f.radius === 8), rims = JSON.parse(await spare.call('edges_list')).filter((x) => x.radius === 8 && x.center?.[2] > 71);
  lug.features[3].points = [{ axis_of: sides[0]?.name ?? 'f2:side.0' }];
  const there = async (d) => { await spare.call('document_new'); await spare.call('document_open', { text: JSON.stringify(d) }); return JSON.parse(await spare.call('faces_list')).filter((f) => f.surface === 'cylinder' && f.radius === 1.5).map((f) => f.axis.point.slice(0, 2).map((v) => Math.round(v * 1e6) / 1e6).join()).sort().filter((x, i, l) => x !== l[i - 1]).join(' '); };
  check('a hole goes in the middle of a boss, of a sketch’s circle, and at a place', (await there(lug)) === '30,20 50,50 8,8', await there(lug).catch((e) => e.message));
  for (const [how, of] of [['a face', lug.features[3].points[0].axis_of], ['an edge', rims[0]?.select]]) {
    const d = structuredClone(lug); d.features[3].points = [{ axis_of: of }];
    const words = writeText(d), back = readText(words, d);
    check(`by ${how} it’s in the text and comes back the same`, !back.problems.length && JSON.stringify(back.doc.features[3].points) === JSON.stringify(d.features[3].points) && JSON.stringify(back.doc.features[4].points) === JSON.stringify(d.features[4].points), `${words.slice(-700)} ${JSON.stringify(back.problems)}`);
const fresh = readText(words, document([]));
    // The rim is two halves here, and the kernel wants one edge, so only the face's is built.
    check('and into an empty document too', !fresh.problems.length && JSON.stringify(fresh.doc.features[3].points) === JSON.stringify(d.features[3].points) && (how !== 'a face' || (await there(fresh.doc)) === '30,20 50,50 8,8'), JSON.stringify(fresh.problems));
  }

  // Two edits from the same text.
  const both = (mine, theirs) => {
    const other = theirs(structuredClone(base)), from = { ...base, next_id: Math.max(base.next_id, other.next_id) }, t = mine(writeText(base, app)), r = readText(t, from, app);
    if (!r.doc) throw new Error(JSON.stringify(r.problems));
    return { ...merged(base, r.doc, other), text: t };
  };
  const by = (id) => (d) => d.features.find((f) => f.id === id), mouse = (id, change) => (d) => { change(by(id)(d), d); return d; };
  let m = both((t) => t.replace('length: 6', 'length: 8').replace('var hole = 5', 'var hole = 5\nvar gap = 1  // new').replace('fillet Corners', '// Said here\nfillet Corners'), mouse(4, (f, d) => { f.diameter = 7; d.parameters[0].value = 70; d.app.variable_notes.width = 'measured'; }));
  let out = m.doc && writeText(m.doc, app);
  check('changes to different statements are both taken', !m.clashes.length && ['length: 8', 'var width = 70  // measured', 'var gap = 1  // new', 'diameter: 7', '// Said here\nfillet Corners'].every((x) => out.includes(x)) && !(await build(m.doc)).failed, JSON.stringify(m.clashes) + out);
  m = both((t) => t.replace('radius: 3', 'radius: 4').replace('length: 6', 'length: 8'), mouse(3, (f) => { f.radius = 2; }));
  check('the same one changed on both sides is a clash, and only that', !m.doc && m.clashes.join() === 'f3', m.clashes.join());
  m = both((t) => t.replace('radius: 3', 'radius: 2'), mouse(3, (f) => { f.radius = 2; }));
  check('the same change on both sides isn’t', m.doc && by(3)(m.doc).radius === 2);
  m = both((t) => t.replace(/\nfillet Corners.*\n/, ''), mouse(3, (f) => { f.radius = 2; }));
  check('one taken out here and changed there is', m.clashes.join() === 'f3');
  m = both((t) => t.replace('part Plate', 'solid Peg { shape: box, dx: 1, dy: 1, dz: 20, mode: new_body }\n\npart Plate'), (d) => { d.features.push({ ...box(3), id: d.next_id++, name: 'By mouse' }); return d; });
  check('features added on both sides both stay, each with a number of its own', m.doc?.features.map((f) => `${f.id} ${f.name}`).join() === '1 Outline,2 Plate,3 Corners,4 Screw,5 By mouse,6 Peg', m.doc?.features.map((f) => `${f.id} ${f.name}`).join());
  m = both((t) => t.replace(/\nfillet Corners.*\n/, '').replace('part Plate', 'fillet Late { edges: parallel(+z), radius: 1 }\n\npart Plate'), (d) => { d.features.reverse(); d.features.reverse(); const [f] = d.features.splice(3, 1); d.features.splice(2, 0, f); return d; });
  check('an order changed there stays, with what’s new here', m.doc?.features.map((f) => f.name).join() === 'Outline,Plate,Screw,Late', m.doc?.features.map((f) => f.name).join());
  m = both((t) => t.replace('radius: 3', 'radius: 4'), mouse(3, (f) => { f.app = { dialog: { radius: '3' } }; }));
  check('what only the app keeps with a feature is no clash', m.doc && by(3)(m.doc).radius === 4 && m.doc.features.length === 4, m.clashes.join());
  m = both((t) => t, (d) => mouse(2, (f) => { f.length = 9; })(d));
  check('nothing changed here is what’s there now', JSON.stringify(m.doc) === JSON.stringify(mouse(2, (f) => { f.length = 9; })(structuredClone(base))), JSON.stringify(m.doc).slice(0, 400));
}

console.log(`  ${failed ? `${failed} FAILED, ` : ''}${passed} ok, ${Math.round((performance.now() - began) / 1000)} s`);
process.exit(failed ? 1 : 0);
