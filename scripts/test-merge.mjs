// Merging two branches, without the app: src/versions/merge.ts and renumber.ts are only texts in and texts out.
import { registerHooks } from 'node:module';

// The source imports without extensions, as the bundler wants. Node needs them spelled out.
registerHooks({ resolve: (specifier, context, next) => next(/^\.\.?\//.test(specifier) && !/\.\w+$/.test(specifier) ? `${specifier}.ts` : specifier, context) });
const { mergeOf, together, noRenames, packed, reversed, unpacked } = await import('../src/versions/merge.ts');
let failed = 0, n = 0;
const ok = (what, right, more = '') => { n++; if (!right) { failed++; console.log(`FAILED ${what} ${typeof more === 'string' ? more : JSON.stringify(more)}`); } };
const J = JSON.stringify, copy = (x) => JSON.parse(J(x));
const sketch = (id, r, extra = {}) => ({ id, name: `Sketch ${id}`, type: 'constrained_sketch', plane: 'XY', sketch: { format: 'coreshape-sketch', version: 1, next_entity: 3, next_constraint: 4, entities: [{ id: 1, type: 'circle', center: [0, 0], radius: r / 2 }], constraints: [{ id: 1, type: 'coincident', a: '1.center', b: 'origin' }, { id: 2, type: 'diameter', of: '1', value: r }, { id: 3, type: 'radius', of: '1', value: 7 }] }, ...extra });
const extrude = (id, of, length, more = {}) => ({ id, name: `Extrude ${id}`, type: 'extrude', sketch: of, length, mode: 'add', ...more });
const studio = (features, more = {}) => ({ format: 'coreshape-document', version: 1, units: 'mm', next_id: Math.max(...features.map((f) => f.id)) + 1, parameters: [{ name: 'w', value: 10 }], features, app: { parts: { f2: { name: 'Plate' } }, shared: [] }, ...more });
const doc = (tabs, bodies, more = {}) => ({ 'schmishape.tabs': J({ tabs, active: tabs[0].id, next: 1 + Math.max(...tabs.map((t) => Number(t.id.slice(1)))) }), 'schmishape.title': 'A thing', ...Object.fromEntries(Object.entries(bodies).map(([k, v]) => [`schmishape.${k}`, J(v)])), ...more });
const T1 = { id: 't1', name: 'Part Studio 1', kind: 'part-studio', parent: null }, T2 = { id: 't2', name: 'Assembly 1', kind: 'assembly', parent: null }, T3 = { id: 't3', name: 'Drawing 1', kind: 'drawing', parent: null };
const S = [sketch(1, 20), extrude(2, 1, 5), { id: 3, name: 'Fillet 1', type: 'fillet', edges: ['f2:end|f2:side.1'], radius: 1 }];
const one = (features, more) => doc([T1], { 'document.t1': studio(features, more) });
const read = (e, k = 'document.t1') => JSON.parse(e[`schmishape.${k}`]);
const none = new Map(), all = (m, side) => new Map(m.items.map((i) => [i.id, side]));
const feature = (e, name) => read(e).features.find((f) => f.name === name);

{ // Different things on both sides go together by themselves.
  const a = copy(S), b = copy(S); a[1].length = 8; b[2].radius = 2;
  const m = mergeOf(one(S), one(a), one(b)), r = m.result(none);
  ok('one change comes in', m.items.length === 1 && m.items[0].id === 't1/features|3' && !m.items[0].clash, m.items);
  ok('both changes are in', feature(r, 'Extrude 2').length === 8 && feature(r, 'Fillet 1').radius === 2);
  const no = m.result(all(m, 'ours')); ok('left out, it is as here, to the letter', J(no) === J(one(a)));
}
{ // The same field on both sides has to be decided.
  const a = copy(S), b = copy(S); a[1].length = 8; b[1].length = 9; b[1].draft = 3;
  const m = mergeOf(one(S), one(a), one(b)), id = m.items[0].id;
  ok('it clashes', m.items.length === 1 && m.items[0].clash);
  ok('undecided it is as here, with the rest of there', J([m.result(none)].map((r) => [feature(r, 'Extrude 2').length, feature(r, 'Extrude 2').draft])) === '[[8,3]]');
  ok('decided for there', feature(m.result(new Map([[id, 'theirs']])), 'Extrude 2').length === 9);
  const c = copy(S); c[1].length = 8; ok('the same change on both is nothing to say', mergeOf(one(S), one(a), one(c)).items.length === 0);
}
{ // New features with the same numbers.
  const a = [...copy(S), sketch(4, 6), extrude(5, 4, 30, { name: 'Mine' })], b = [...copy(S), sketch(4, 9, { name: 'Their sketch' }), extrude(5, 4, 40, { name: 'Theirs', faces: ['f2:end{f5:side.1}'] }), { id: 6, name: 'Their fillet', type: 'fillet', edges: ['f5:end|f5:side.1'], radius: 1 }];
  const m = mergeOf(one(S), one(a), one(b, { app: { parts: { f2: { name: 'Plate' }, f5: { name: 'Pin' } }, shared: [], sketches_shown: [4], sketch_links: { 4: { x: 1 } } } })), r = read(m.result(none)), by = Object.fromEntries(r.features.map((f) => [f.name, f]));
  ok('all are there, theirs last', r.features.map((f) => f.name).join() === 'Sketch 1,Extrude 2,Fillet 1,Sketch 4,Mine,Their sketch,Theirs,Their fillet', r.features.map((f) => f.name));
  ok('each number once', new Set(r.features.map((f) => f.id)).size === 8 && r.next_id > Math.max(...r.features.map((f) => f.id)));
  ok('they still name each other', by.Theirs.sketch === by['Their sketch'].id && by.Mine.sketch === 4 && by['Their fillet'].edges[0] === `f${by.Theirs.id}:end|f${by.Theirs.id}:side.1` && by.Theirs.faces[0] === `f2:end{f${by.Theirs.id}:side.1}`, by);
  ok('the part keeps its name, and the sketch what goes with it', r.app.parts[`f${by.Theirs.id}`]?.name === 'Pin' && r.app.parts.f2.name === 'Plate' && r.app.sketches_shown[0] === by['Their sketch'].id && !!r.app.sketch_links[by['Their sketch'].id], r.app);
}
{ // Holes in the middle of something round name what that is, in three ways, and one of them by its number.
  const drill = (points, more = {}) => ({ id: 6, name: 'Holes', type: 'hole', plane: 'f5:end', points, diameter: 3, end: 'through_all', ...more });
  const places = [{ axis_of: 'f5:side.1' }, { axis_of: { between: ['f5:end', 'f5:side.1'] } }, { sketch: 4, line: 1 }, [3, 4]];
  const a = [...copy(S), sketch(4, 6), extrude(5, 4, 30, { name: 'Mine' })], b = [...copy(S), sketch(4, 9, { name: 'Their sketch' }), extrude(5, 4, 40, { name: 'Theirs' }), drill(places, { numbers: [0, 1, 2, 3], gone: [{ at: { axis_of: 'f5:side.2' }, number: 7 }] })];
  const r = read(mergeOf(one(S), one(a), one(b)).result(none)), of = (n) => r.features.find((f) => f.name === n), h = of('Holes'), n = of('Theirs').id;
  ok('holes in the middle of something round go with what they name', n !== 5 && J(h.points) === J([{ axis_of: `f${n}:side.1` }, { axis_of: { between: [`f${n}:end`, `f${n}:side.1`] } }, { sketch: of('Their sketch').id, line: 1 }, [3, 4]]) && h.gone[0].at.axis_of === `f${n}:side.2`, h);
  // One side has it follow, the other sets its size.
  const was = [...copy(S), sketch(4, 6), extrude(5, 4, 30), drill([[0, 0]])], x = copy(was), y = copy(was); x[5].points = [{ axis_of: 'f5:side.1' }]; y[5].diameter = 5;
  const m = mergeOf(one(was), one(x), one(y)), both = feature(m.result(none), 'Holes');
  ok('one side’s place and the other’s size go together', !m.items.some((i) => i.clash) && J(both.points) === J([{ axis_of: 'f5:side.1' }]) && both.diameter === 5, both);
}
{ // Deleted on one side.
  const a = copy(S).slice(0, 2), b = copy(S); b[2].radius = 2;
  const m = mergeOf(one(S), one(a), one(b)); ok('deleted here and changed there clashes', m.items.length === 1 && m.items[0].clash && !feature(m.result(none), 'Fillet 1') && feature(m.result(all(m, 'theirs')), 'Fillet 1').radius === 2);
  const g = mergeOf(one(S), one(S), one(a)); ok('deleted there goes here', g.items[0].how === 'gone' && read(g.result(none)).features.length === 2 && read(g.result(all(g, 'ours'))).features.length === 3);
  ok('deleted here and untouched there stays deleted', mergeOf(one(S), one(a), one(S)).items.length === 0);
}
{ // Sketches: dimensions of one side in what the other one drew.
  const a = copy(S), b = copy(S);
  a[0].sketch.entities.push({ id: 3, type: 'line', start: [0, 0], end: [4, 4] }); a[0].sketch.next_entity = 4;
  b[0].sketch.constraints[1].value = 33; b[0].sketch.entities[0].radius = 16.5;
  const both = (x) => { const s = feature(x.result(none), 'Sketch 1').sketch; return s.entities.length === 2 && s.constraints[1].value === 33; };
  const m = mergeOf(one(S), one(a), one(b)); ok('drawn here, sized there', !m.items[0].clash && both(m), m.items);
  const k = mergeOf(one(S), one(b), one(a)); ok('sized here, drawn there', !k.items[0].clash && both(k), k.items);
  const c = copy(S); c[0].sketch.constraints[2].value = 9; const l = mergeOf(one(S), one(b), one(c)), s = feature(l.result(none), 'Sketch 1').sketch;
  ok('another dimension each', !l.items[0].clash && s.constraints[1].value === 33 && s.constraints[2].value === 9);
  const d = copy(S); d[0].sketch.constraints[1].value = 44; const x = mergeOf(one(S), one(b), one(d)); ok('the same dimension clashes', x.items[0].clash && feature(x.result(none), 'Sketch 1').sketch.constraints[1].value === 33 && feature(x.result(all(x, 'theirs')), 'Sketch 1').sketch.constraints[1].value === 44);
  const e = copy(S); e[0].sketch.entities.push({ id: 3, type: 'point', at: [1, 1] }); ok('drawn on both sides clashes', mergeOf(one(S), one(a), one(e)).items[0].clash);
  { // A sketch only opened and measured anew gets its splines' points kept, which is nothing drawn.
    const wave = { id: 3, type: 'spline', degree: 2, points: [[30, 0], [40, 9], [50, 0]], knots: [0, 0, 0, 1, 1, 1] }, T = copy(S); T[0].sketch.entities.push(wave);
    const one1 = copy(T), two = copy(T); one1[0].sketch.entities[1].through_at = [0, 0.5, 1]; one1[0].sketch.constraints[1].value = 33; two[0].sketch.entities.push({ id: 4, type: 'point', at: [1, 1] });
    const w = mergeOf(one(T), one(one1), one(two)), sk = feature(w.result(none), 'Sketch 1').sketch;
    ok('a spline kept through its points on one side is nothing drawn there', !w.items[0].clash && sk.entities.length === 3 && sk.constraints[1].value === 33, w.items);
  }
  { // Closing a spline is drawing, though nothing else of it says so. It comes whole, with the other side's dimension.
    const ring = { id: 3, type: 'spline', degree: 3, points: [[30, 0], [35, 5], [40, 9], [50, 0], [40, -9], [35, -5], [30, 0]], knots: [0, 0, 0, 0, 1, 2, 3, 4, 4, 4, 4] }, T = copy(S); T[0].sketch.entities.push(ring);
    const shut = copy(T), sized = copy(T); Object.assign(shut[0].sketch.entities[1], { closed: true, through_at: [0, 1, 2, 3] }); sized[0].sketch.constraints[1].value = 33;
    const w = mergeOf(one(T), one(sized), one(shut)), sk = feature(w.result(none), 'Sketch 1').sketch;
    ok('a spline closed on one side comes closed, sized as on the other', !w.items[0].clash && sk.entities[1].closed === true && sk.entities[1].through_at.length === 4 && sk.constraints[1].value === 33, sk);
    const more = copy(T); more[0].sketch.entities.push({ id: 4, type: 'point', at: [1, 1] });
    ok('closed here and drawn in there clashes', mergeOf(one(T), one(shut), one(more)).items[0].clash);
  }
  const f = copy(S); f[0].sketch.entities[0].radius = 10.0000004; ok('solved again is no change', mergeOf(one(S), one(S), one(f)).items.length === 0);
}
{ // A number that was given to another feature on this side.
  const a = [...copy(S).slice(0, 2), { id: 3, name: 'Hole 1', type: 'hole', diameter: 3 }], b = [...copy(S), { id: 4, name: 'Chamfer 1', type: 'chamfer', edges: ['f3:face|f2:end'], distance: 1 }];
  const m = mergeOf(one(S), one(a), one(b)), r = read(m.result(none)); ok('the hole stays, the chamfer comes', r.features.map((f) => f.name).join() === 'Sketch 1,Extrude 2,Hole 1,Chamfer 1' && new Set(r.features.map((f) => f.id)).size === 4 && !/f3:/.test(r.features[3].edges[0]), r.features);
}
{ // The order.
  const b = [S[0], { id: 7, name: 'Early', type: 'plane', plane: 'XY', offset: 3 }, ...S.slice(1)], r = read(mergeOf(one(S), one([...S, extrude(8, 1, 3)]), one(b)).result(none));
  ok('something put between goes there', r.features.map((f) => f.id).join() === '1,7,2,3,8', r.features.map((f) => f.id));
  const c = [S[0], S[2], S[1]], m = mergeOf(one(S), one([...S, extrude(8, 1, 3)]), one(c)); ok('another order comes in', m.items.length === 1 && read(m.result(none)).features.map((f) => f.id).join() === '1,3,2,8' && read(m.result(all(m, 'ours'))).features.map((f) => f.id).join() === '1,2,3,8', m.items);
  ok('together', together(['a', 'b'], ['a', 'x', 'b'], ['a', 'y', 'b', 'z']).join('') === 'axybz');
}
{ // Variables.
  const a = one(S), b = one(S, { parameters: [{ name: 'w', value: 12 }, { name: 'h', value: 'w*2' }] }), m = mergeOf(one(S), a, b), r = read(m.result(none));
  ok('variables', J(r.parameters) === J([{ name: 'w', value: 12 }, { name: 'h', value: 'w*2' }]));
  const shared = (list) => ({ 'schmishape.variables': J(list) }), v = (name, value) => ({ name, value, now: value });
  const D = (l) => ({ ...one(S), ...shared(l) }), x = mergeOf(D([v('p', 1)]), D([v('p', 1), v('mine', 2)]), D([v('p', 3), v('theirs', 4)])), y = JSON.parse(x.result(none)['schmishape.variables']);
  ok('shared variables', y.map((q) => `${q.name}${q.value}`).join() === 'p3,mine2,theirs4' && x.items.length === 2, y);
  ok('and undecided ones', mergeOf(D([v('p', 1)]), D([v('p', 2)]), D([v('p', 3)])).items[0].clash);
}
const pose = { p: [0, 0, 0], q: [0, 0, 0, 1] }, inst = (id, body = 'f2', more = {}) => ({ id, tab: 't1', body, number: 1, pose, ...more });
const mate = (id, a, b, more = {}) => ({ id, name: `Mate ${id}`, type: 'fastened', a, b, ca: { ref: 'face', select: 'f5:end', frame: { x: 1 } }, cb: { ref: 'face', select: 'f2:end', frame: { x: 1 } }, ...more });
const asm = (instances, mates = [], next = 9) => ({ format: 'schmishape-assembly', version: 1, instances, mates, next });
{ // Assemblies, with the parts of features that were given other numbers.
  const A = (features, a) => doc([T1, T2], { 'document.t1': studio(features), 'assembly.t2': a });
  const mine = [...S, extrude(5, 1, 30, { name: 'Mine' })], theirs = [...S, extrude(5, 1, 40, { name: 'Theirs', mode: 'new_body' })];
  const m = mergeOf(A(S, asm([inst('i1')], [], 2)), A(mine, asm([inst('i1'), inst('i2')], [], 3)), A(theirs, asm([inst('i1'), inst('i2', 'f5'), inst('i3', 'f2', { pose: { p: [5, 0, 0], q: [0, 0, 0, 1] } })], [mate('m4', 'i2', 'i1')], 5))), r = m.result(none), a = read(r, 'assembly.t2'), n = read(r).features.find((f) => f.name === 'Theirs').id;
  const i = a.instances.find((x) => x.body !== 'f2');
  ok('instances of both', a.instances.length === 4 && new Set(a.instances.map((x) => x.id)).size === 4 && a.next > 4, a);
  ok('a part goes by its feature’s new number', i.body === `f${n}` && a.mates[0].a === i.id && a.mates[0].ca.select === `f${n}:end` && a.mates[0].cb.select === 'f2:end' && a.mates[0].b === 'i1', a.mates);
  const moved = mergeOf(A(S, asm([inst('i1')])), A(S, asm([inst('i1')])), A(S, asm([inst('i1', 'f2', { pose: { p: [9, 0, 0], q: [0, 0, 0, 1] } })]))); ok('a part that was only moved comes along unasked', moved.items.length === 0);
  const grouped = (poses) => ({ ...asm([inst('i1'), inst('i2'), inst('i3')]), groups: [{ id: 'g4', name: 'Group', poses }] }), G = (p) => A(S, grouped(p));
  const g = mergeOf(G({ i1: pose, i2: pose }), G({ i1: pose, i2: pose }), G({ i1: pose, i2: pose, i3: pose })); ok('another part in a group', g.items.length === 1 && Object.keys(read(g.result(none), 'assembly.t2').groups[0].poses).length === 3, g.items);
}
{ // Tabs.
  const more = (name, id = 't2') => ({ id, name, kind: 'part-studio', parent: null }), other = studio([sketch(1, 5)]), third = studio([sketch(1, 6)]);
  const m = mergeOf(one(S), doc([T1, more('Mine')], { 'document.t1': studio(S), 'document.t2': other }), doc([T1, more('Theirs')], { 'document.t1': studio(S), 'document.t2': third })), r = m.result(none), tabs = JSON.parse(r['schmishape.tabs']);
  ok('new tabs of both', tabs.tabs.map((t) => t.name).join() === 'Part Studio 1,Mine,Theirs' && new Set(tabs.tabs.map((t) => t.id)).size === 3 && tabs.next === 4 && m.items.length === 1, tabs);
  ok('with what is in them', read(r, `document.${tabs.tabs[2].id}`).features[0].sketch.constraints[1].value === 6);
  const out = m.result(all(m, 'ours')); ok('left out', Object.keys(out).filter((k) => k.startsWith('schmishape.document')).length === 2 && JSON.parse(out['schmishape.tabs']).tabs.length === 2);
  const two = doc([T1, more('B')], { 'document.t1': studio(S), 'document.t2': other }), changed = doc([T1, more('B')], { 'document.t1': studio(S), 'document.t2': third });
  const g = mergeOf(two, two, one(S)); ok('deleted there', g.items.length === 1 && !g.items[0].clash && !('schmishape.document.t2' in g.result(none)) && JSON.parse(g.result(none)['schmishape.tabs']).tabs.length === 1, g.items);
  const h = mergeOf(two, changed, one(S)); ok('deleted there, changed here', h.items[0].clash && 'schmishape.document.t2' in h.result(none) && !('schmishape.document.t2' in h.result(all(h, 'theirs'))));
  const k = mergeOf(two, one(S), changed); ok('deleted here, changed there', k.items.length === 1 && k.items[0].clash && !('schmishape.document.t2' in k.result(none)) && read(k.result(all(k, 'theirs')), 'document.t2').features.length === 1, k.items);
  const named = mergeOf(two, two, doc([T1, more('C')], { 'document.t1': studio(S), 'document.t2': other })); ok('renamed there', named.items.length === 1 && JSON.parse(named.result(none)['schmishape.tabs']).tabs[1].name === 'C');
}
{ // Drawings.
  const d = (dims, views = [{ id: 1, type: 'front', at: [10, 10] }], more = {}) => ({ format: 'schmishape-drawing', version: 1, source: { tab: 't1', body: 'f5' }, drawing: { sheet: 'A4', views, dimensions: dims, next_id: 10, ...more } });
  const dim = (id, edge) => ({ id, view: 1, type: 'length', a: { edge } }), D = (features, x) => doc([T1, T3], { 'document.t1': studio(features), ...(x ? { 'drawing.t3': x } : {}) }), F = [...S, extrude(5, 1, 4)];
  const m = mergeOf(D(F, d([])), D(F, d([dim(10, 'f2:a|f2:b')])), D(F, d([dim(10, 'f5:a|f5:b')], undefined, { sheet: 'A3' }))), k = read(m.result(none), 'drawing.t3').drawing;
  ok('dimensions of both', k.dimensions.length === 2 && new Set(k.dimensions.map((x) => x.id)).size === 2 && k.sheet === 'A3', k);
  const n = mergeOf(one(S), one([...S, extrude(5, 1, 4)]), D([...S, extrude(5, 1, 6, { name: 'Theirs' })], d([dim(2, 'f5:a|f5:b')]))), r = n.result(none), f = read(r).features.find((x) => x.name === 'Theirs').id, w = read(r, 'drawing.t3');
  ok('a new drawing of a part that has another number now', w.source.body === `f${f}` && w.drawing.dimensions[0].a.edge === `f${f}:a|f${f}:b`, w);
}
{ // An assembly drawing's points name an instance and then its face. Other numbers in a Part Studio aren't a change of it.
  const asm = { format: 'schmishape-assembly', version: 1, instances: [{ id: 'i1', tab: 't1', body: 'f2', name: 'A' }], mates: [] };
  const sheet = { format: 'schmishape-drawing', version: 1, source: { tab: 't2' }, drawing: { sheet: 'A4', views: [{ id: 1, type: 'front', at: [10, 10] }], dimensions: [{ id: 2, view: 1, type: 'distance', a: { instance: 'i1', face: 'f2:end' }, b: { instance: 'i1', face: 'f2:start' }, offset: 8 }], next_id: 3 } };
  const D = (features, turned) => doc([T1, { id: 't2', kind: 'assembly', name: 'Assembly 1' }, T3], { 'document.t1': studio(features), 'assembly.t2': asm, 'drawing.t3': turned ? JSON.parse(J(sheet).replaceAll('{"instance":"i1","face":"f2:end"}', '{"face":"f2:end","instance":"i1"}')) : sheet });
  const m = mergeOf(D(S), D([...S, extrude(4, 1, 5)]), D([...S, extrude(4, 1, 6, { name: 'Theirs' })])), k = mergeOf(D(S), D(S), D(S, true));
  ok('other numbers change nothing in a drawing', m.items.length === 1 && m.items[0].tab === 't1', m.items);
  ok('nor do fields in another order', !k.items.length, k.items);
}
{ // Twice. The branch still has its own numbers, and here its features have others since the first time.
  const a = [...copy(S), extrude(4, 1, 30, { name: 'Mine' })], b = [...copy(S), extrude(4, 1, 40, { name: 'Theirs' })], m = mergeOf(one(S), one(a), one(b)), first = m.result(none);
  const names = unpacked(packed(m.names)), there = (r) => read(r).features.map((f) => `${f.name}:${f.length ?? ''}`).join();
  ok('nothing left to bring', mergeOf(one(b), first, one(b), { base: names, theirs: names }).items.length === 0);
  // It goes on, up to the number its feature has here.
  const later = [...copy(b), ...[5, 6].map((id) => extrude(id, 1, id, { name: `Later ${id}`, faces: ['f4:end'] }))]; later[3].length = 41;
  const s2 = mergeOf(one(b), first, one(later), { base: names, theirs: names }), r = s2.result(none), f = read(r).features;
  ok('its change lands on what came from it', there(r) === 'Sketch 1:,Extrude 2:5,Fillet 1:,Mine:30,Theirs:41,Later 5:5,Later 6:6', there(r));
  ok('each with a number of its own', new Set(f.map((x) => x.id)).size === 7 && f[5].faces[0] === `f${f[4].id}:end` && f[6].faces[0] === `f${f[4].id}:end`, f);
  // And the other way: into the branch.
  const mine = JSON.parse(first['schmishape.document.t1']); mine.features.find((x) => x.name === 'Theirs').length = 50; mine.features.push(extrude(mine.next_id, 1, 7, { name: 'New here' }));
  const w = mergeOf(one(b), one(later), { ...first, 'schmishape.document.t1': J(mine) }, { base: noRenames(), theirs: reversed(names) }), g = w.result(new Map(w.items.filter((x) => x.clash).map((x) => [x.id, 'theirs']))), l = read(g).features;
  ok('the same the other way', there(g) === 'Sketch 1:,Extrude 2:5,Fillet 1:,Theirs:50,Later 5:5,Later 6:6,Mine:30,New here:7' || there(g) === 'Sketch 1:,Extrude 2:5,Fillet 1:,Mine:30,Theirs:50,Later 5:5,Later 6:6,New here:7', there(g));
  ok('what is there keeps its numbers', l.find((x) => x.name === 'Theirs').id === 4 && new Set(l.map((x) => x.id)).size === 8 && w.items.filter((x) => x.clash).length === 1, w.items);
}
{ // Pictures behind a sketch, kept in the app's data.
  const pic = (id, more = {}) => ({ id, name: id, picture_sha256: 'a'.repeat(64), w: 10, h: 5, at: [0, 0], angle: 0, scale: 1, opacity: 0.5, ...more });
  const side = (...pictures) => one(S, { app: { sketch_links: { 1: { helpers: {}, hiddenCons: [], ties: [], splines: {}, pictures } } } }), of = (r) => read(r).app.sketch_links[1].pictures;
  ok('one added on each side, both are in', of(mergeOf(side(pic('p1')), side(pic('p1'), pic('p2')), side(pic('p1'), pic('p3'))).result(none)).map((p) => p.id).join() === 'p1,p2,p3');
  const m = mergeOf(side(pic('p1')), side(pic('p1', { at: [1, 1] })), side(pic('p1', { at: [3, 3] })));
  ok('moved on both, it has to be decided', m.items.length === 1 && m.items[0].clash && J(of(m.result(none))[0].at) === '[1,1]' && J(of(m.result(all(m, 'theirs')))[0].at) === '[3,3]');
}
{ // Notes on the model. Both sides' are kept, and one on a feature that's given another number goes with it.
  const F = [...S, extrude(5, 1, 40, { name: 'Theirs' })], N = (id, more) => ({ id, text: 'Look at f5', on: [{ of: 5 }], about: 'the feature f5', ...more });
  const m = mergeOf(one(S), one([...S, extrude(5, 1, 30, { name: 'Mine' })], { app: { remarks: [N('nmine')] } }), one(F, { app: { remarks: [N('nfive'), N('nface', { on: [{ face: 'f5:end' }, { edge: { between: ['f5:end', 'f2:end'] } }], answer: 'f5' })] } }));
  const d = read(m.result(none)), id = d.features.find((f) => f.name === 'Theirs').id, by = Object.fromEntries(d.app.remarks.map((r) => [r.id, r]));
  ok('notes of both sides', d.app.remarks.length === 3 && by.nmine.on[0].of === 5, d.app.remarks);
  ok('each on what it was on, and its words as they were', id !== 5 && by.nfive.on[0].of === id && by.nface.on[0].face === `f${id}:end` && by.nface.on[1].edge.between[0] === `f${id}:end` && by.nfive.text === 'Look at f5' && by.nface.answer === 'f5' && by.nfive.about === 'the feature f5', d.app.remarks);
  const a = one(F, { app: { remarks: [N('n1')] } }), k = mergeOf(a, one(F, { app: { remarks: [N('n1', { text: 'Mine' })] } }), one(F, { app: { remarks: [N('n1', { done: true })] } }));
  ok('changed on both sides, but not the same of it', read(k.result(none)).app.remarks[0].done === true || k.items[0].clash, k.items);
}
{ // A curve of another sketch goes with its sketch, whatever number that gets.
  const used = (id, of, entity, more = {}) => sketch(id, 8, { sketch: { format: 'coreshape-sketch', version: 1, next_entity: 3, next_constraint: 1, entities: [{ id: 1, type: 'projected', from: { sketch: of, entity }, construction: false, geometry: { type: 'circle', center: [0, 0], radius: 5 } }, { id: 2, type: 'line', start: [0, 0], end: [4, 1] }], constraints: [], ...more } });
  const m = mergeOf(one(S), one([...copy(S), sketch(4, 6)]), one([...copy(S), sketch(4, 9, { name: 'Theirs' }), { ...used(5, 4, 1), name: 'Uses it' }, { ...used(6, 1, '1.center'), name: 'Uses the first' }]));
  const r = m.result(none), id = feature(r, 'Theirs').id;
  ok('it names the sketch by its new number', id !== 4 && feature(r, 'Uses it').sketch.entities[0].from.sketch === id && feature(r, 'Uses it').sketch.entities[0].from.entity === 1, feature(r, 'Uses it').sketch.entities[0]);
  ok('and one of a sketch both have keeps it', J(feature(r, 'Uses the first').sketch.entities[0].from) === '{"sketch":1,"entity":"1.center"}');
  const base = [...copy(S), used(4, 1, 1)], moved = copy(base), other = copy(base), sized = copy(base);
  moved[3].sketch.entities[0].geometry.radius = 6; moved[3].sketch.entities[1].end = [5, 1];
  other[3].sketch.entities[0].from.entity = 2;
  sized[3].sketch.constraints.push({ id: 1, type: 'distance', a: '2', value: 9 }); sized[3].sketch.next_constraint = 2;
  ok('where it was last is no clash with a dimension', !mergeOf(one(base), one(moved), one(sized)).items.some((i) => i.clash));
  ok('another curve in its place is a change', mergeOf(one(base), one(base), one(other)).items.length === 1 && feature(mergeOf(one(base), one(base), one(other)).result(none), 'Sketch 4').sketch.entities[0].from.entity === 2);
}
{ // A spline that was given a control point more for a tangent end on one side is the same spline.
  const spline = (points, knots) => ({ id: 3, type: 'spline', degree: 3, points, knots, through_at: [0, 1, 2, 3] });
  const plain = spline([[0, 0], [1, 1], [2, 1], [3, 0]], [0, 0, 0, 0, 3, 3, 3, 3]), spare = spline([[0, 0], [0.5, 1], [1, 1], [2, 1], [3, 0]], [0, 0, 0, 0, 1, 3, 3, 3, 3]);
  const w = (e, constraints = []) => { const f = copy(S); f[0].sketch.entities.push(e); f[0].sketch.next_entity = 4; f[0].sketch.constraints.push(...constraints); f[0].sketch.next_constraint = 5; return f; };
  const m = mergeOf(one(w(plain)), one(w(spare, [{ id: 4, type: 'tangent', a: '3', b: '1' }])), (() => { const f = w(plain); f[0].sketch.constraints[1].value = 33; return one(f); })()), s = feature(m.result(none), 'Sketch 1').sketch;
  ok('tangent here and a dimension there go together', !m.items[0].clash && s.entities[1].points.length === 5 && s.constraints[1].value === 33 && s.constraints.length === 4, m.items);
}
console.log(`${n - failed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
