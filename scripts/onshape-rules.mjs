// The rules by which a Part Studio comes over from Onshape, each on a small made-up one, straight in the native kernel.
// smoke-onshape.mjs runs it and counts what it says: one line of JSON for each check.
// Usage: node --experimental-transform-types scripts/onshape-rules.mjs
import { registerHooks } from 'node:module';
import { nativeKernel } from './kernel-sides.mjs';
registerHooks({ resolve(s, c, n) { try { return n(s, c); } catch (e) { if (s.startsWith('.')) return n(`${s}.ts`, c); throw e; } } });
const { convertStudio } = await import('../src/onshape/convert.ts');
const { countSteps } = await import('../src/onshape/steps.ts');
const { compareShapes, readShapes, shapesHere } = await import('../src/onshape/compare.ts');
const { Finished } = await import('../src/onshape/finished.ts');
const { linkFor } = await import('../src/onshape/links.ts');
const { areaAround } = await import('../src/onshape/areas.ts');
const { nearlyLevel } = await import('../src/onshape/sides.ts');
const { linkedExactly } = await import('../src/onshape/touching.ts');
const { drawnNames } = await import('../src/onshape/drawn.ts');

const check = (name, ok, info = '') => console.log(JSON.stringify({ name, ok: !!ok, info: String(info).slice(0, 900) }));
const near = (a, b, d = 1e-3) => Math.abs(a - b) < d;

const text = (parameterId, value) => ({ btType: 'BTMParameterString-149', parameterId, value });
const amount = (parameterId, expression) => ({ btType: 'BTMParameterQuantity-147', parameterId, expression });
const choice = (parameterId, value) => ({ btType: 'BTMParameterEnum-145', parameterId, value });
const flag = (parameterId, value) => ({ btType: 'BTMParameterBoolean-144', parameterId, value });
const pick = (parameterId, ...queries) => ({ btType: 'BTMParameterQueryList-148', parameterId, queries });
const packed = (v) => (typeof v === 'number' ? `D${v}` : typeof v === 'boolean' ? (v ? 'T' : 'F') : Array.isArray(v) ? `A${v.length.toString(16)}${v.map(packed).join('')}` : typeof v === 'object' ? `M${Object.keys(v).length.toString(16)}${Object.entries(v).map(([k, x]) => packed(k) + packed(x)).join('')}` : `S${v.length.toString(16)}$${v}`);
const named = (q, ...ids) => ({ btType: 'BTMIndividualQuery-138', ...(ids.length ? { deterministicIds: ids } : {}), queryString: `query=qCompressed(1.0,"%${packed(q)}",id);` });
const said = (query) => ({ btType: 'BTMIndividualCreatedByQuery-137', queryString: `query = ${query};` });
const plane = (name) => ({ btType: 'BTMIndividualQuery-138', queryString: `query=qCompressed(1.0,"%B5$QueryM4Sa$entityTypeBa$EntityTypeS4$FACESb$historyTypeS8$CREATIONSb$operationIdB2$IdA1S${name.length}.7$${name}planeOpS9$queryTypeS5$DUMMY",id);` });
const flat = (feature) => named({ queryType: 'DUMMY', operationId: [`${feature}.planeOp`], entityType: 'FACE' });
const curve = (sketch, id) => ({ queryType: 'SKETCH_ENTITY', operationId: [`${sketch}.wireOp`], sketchEntityId: id });
const from = (...originals) => [{ disambiguationType: 'ORIGINAL_DEPENDENCY', originals }];
const region = (sketch) => ({ btType: 'BTMIndividualSketchRegionQuery-140', featureId: sketch, queryString: `query = qSketchRegion(id + "${sketch}", true);` });
/** A picked area: the curves around it, each with the way it's walked. */
const area = (sketch, around, ...ids) => named({ queryType: 'IMPRINT', operationId: [`${sketch}.imprint`], disambiguationData: [{ disambiguationType: 'TOPOLOGY', entities: around.map(([id, way]) => [{ queryType: 'IMPRINT', operationId: [`${sketch}.imprint`], derivedFrom: curve(sketch, id) }, way]) }] }, ...ids);
const feature = (featureType, featureId, name, ...parameters) => ({ btType: 'BTMFeature-134', featureType, featureId, name, parameters });
const line = (id, x, y, dx, dy, length) => ({ btType: 'BTMSketchCurveSegment-155', entityId: id, startPointId: `${id}.start`, endPointId: `${id}.end`, startParam: 0, endParam: length / 1000, geometry: { btType: 'BTCurveGeometryLine-117', pntX: x / 1000, pntY: y / 1000, dirX: dx, dirY: dy } });
const circle = (id, x, y, radius) => ({ btType: 'BTMSketchCurve-4', entityId: id, centerId: `${id}.center`, geometry: { btType: 'BTCurveGeometryCircle-115', radius: radius / 1000, xCenter: x / 1000, yCenter: y / 1000, xDir: 1 } });
const point = (id, x, y) => ({ btType: 'BTMSketchPoint-158', entityId: id, isUserPoint: true, x: x / 1000, y: y / 1000 });
const held = (constraintType, ...parameters) => ({ btType: 'BTMSketchConstraint-2', constraintType, parameters });
const drawn = (featureId, on, entities, constraints = []) => ({ btType: 'BTMSketch-151', featureType: 'newSketch', featureId, name: featureId, parameters: [pick('sketchPlane', on)], entities, constraints });
const box = (id, x, y, w, h) => [line(`${id}.bottom`, x, y, 1, 0, w), line(`${id}.right`, x + w, y, 0, 1, h), line(`${id}.top`, x + w, y + h, -1, 0, w), line(`${id}.left`, x, y + h, 0, -1, h)];
const extrude = (id, entity, mode, ...more) => feature('extrude', id, id, choice('bodyType', 'SOLID'), choice('operationType', mode), pick('entities', entity), ...more);
const deep = (mm) => [choice('endBound', 'BLIND'), amount('depth', `${mm} mm`)];
const end = (id, isStart) => ({ queryType: 'CAP_FACE', isStart, operationId: [`${id}.opExtrude`], entityType: 'FACE' });
const plate = [drawn('Fs', plane('Top'), box('r', 0, 0, 60, 30)), extrude('Fe', region('Fs'), 'NEW', ...deep(10))];

const kernel = nativeKernel();
await kernel.ready;
let refuse = null;
const call = async (name, args) => { if (refuse?.(name, args)) return { ok: false, text: 'refused for this check' }; try { return { ok: true, text: await kernel.call(name, args) }; } catch (e) { return { ok: false, text: e.message }; } };
const list = async (what) => JSON.parse((await call(what, {})).text);
let shapes = null, states;
const bring = async (...features) => {
  await call('document_new', {});
  const made = await convertStudio(JSON.stringify({ btType: 'BTFeatureListResponse-2457', features, featureStates: states }), call, shapes);
  await call('document_open', { text: made.text });
  const bodies = await list('bodies_list').catch(() => []);
  return { ...made, says: made.notes.map((n) => `${n.feature}: ${n.what}`).join('\n'), features: JSON.parse(made.text).features, volumes: bodies.map((b) => b.volume).sort((a, b) => a - b), volume: bodies.reduce((n, b) => n + b.volume, 0) };
};
const told = (r) => `${r.done}/${r.total} ${r.volumes} | ${r.says} | ${JSON.stringify(r.refusals)}`;
const test = async (what, run) => { try { await run(); } catch (e) { check(what, false, e.stack); } };

await test('text', async () => {
  const r = await bring(drawn('Ft', plane('Top'), [{ btType: 'BTMSketchTextEntity-1761', entityId: 't', baselineStartX: 0.005, baselineStartY: 0.002, baselineDirectionX: 1, baselineDirectionY: 0, ascent: 0.004, parameters: [text('text', 'AB'), text('fontName', 'OpenSans-Bold.ttf')] }]));
  const s = r.features[0].sketch, at = s.entities.find((e) => e.id === s.texts?.[0].at)?.at;
  check('Text in a sketch comes over where it was, and says its font is another', s.texts?.[0].text === 'AB' && near(at?.[0], 5) && near(at?.[1], 2) && /own font/.test(r.says), told(r) + JSON.stringify(s));
});

await test('side', async () => {
  // Drawn when the line was 20 up, with the circle 5 below it. It's 10 up now, which is below the circle.
  const sized = (a, b, size, ...more) => held('DISTANCE', a, b, choice('direction', 'MINIMUM'), amount('length', `${size} mm`), ...more);
  const r = await bring(drawn('Fd', plane('Top'), [line('l', 0, 20, 1, 0, 40), circle('c', 20, 15, 2)], [held('HORIZONTAL', text('localFirst', 'l')),
    sized(text('localFirst', 'l'), pick('externalSecond', { btType: 'BTMIndividualQuery-138', deterministicIds: ['IB'] }), 10), sized(text('localFirst', 'l'), text('localSecond', 'c.center'), 5, choice('halfSpace0', 'RIGHT'))]));
  const [l, c] = r.features[0].sketch.entities;
  check('What’s at a distance from a line stays on its side when the line has moved', near(l.start[1], 10) && near(c.center[1], 5), JSON.stringify([l, c]) + told(r));
});

await test('start', async () => {
  const cut = (...more) => bring(...plate, drawn('Fc', plane('Top'), [circle('c', 20, 15, 4)]), extrude('Fx', region('Fc'), 'REMOVE', ...deep(2), flag('defaultScope', true), flag('startOffset', true), amount('startOffsetDistance', '5 mm'), ...more));
  const levels = async () => (await list('faces_list')).filter((f) => f.surface === 'plane' && Math.abs(f.normal[2]) > 0.9 && Math.abs(f.area - 16 * Math.PI) < 0.01).map((f) => +f.center[2].toFixed(3)).sort((a, b) => a - b).join();
  let r = await cut(flag('oppositeDirection', true)), at = await levels();
  check('An extrude that starts further on starts along the sketch’s normal, whichever way it goes', near(r.volume, 18000 - 32 * Math.PI) && at === '3,5', at + told(r));
  r = await cut(flag('oppositeDirection', true), flag('startOffsetOppositeDirection', true));
  check('and against it only when that says so', near(r.volume, 18000), told(r));
});

const above = [drawn('Fg', plane('Top'), box('g', 0, 0, 60, 30)), extrude('Fu', region('Fg'), 'NEW', ...deep(10), flag('startOffset', true), amount('startOffsetDistance', '20 mm'))];
await test('scope', async () => {
  const r = await bring(...plate, ...above, drawn('Fc', plane('Top'), [circle('c', 20, 15, 4)]), extrude('Fx', region('Fc'), 'REMOVE', choice('endBound', 'THROUGH_ALL'), flag('defaultScope', false), pick('booleanScope', said('qCreatedBy(id + "Fu", EntityType.BODY)'))));
  check('A cut in what another feature made leaves the rest alone', near(r.volumes[0], 18000 - 160 * Math.PI) && near(r.volumes[1], 18000), told(r));
});

const drill = (name, places, ...more) => feature('hole', 'Fh', name, choice('styleV2', 'SIMPLE'), choice('startStyle', 'SKETCH'), pick('locations', ...places.map((s) => said(`qUniqueVertices(qConstructionFilter(qBodyType(qCreatedBy(id + "${s}", EntityType.VERTEX), [BodyType.POINT, BodyType.WIRE]), ConstructionObject.NO))`))), amount('holeDiameter', '4 mm'), ...more);
await test('holes', async () => {
  const r = await bring(...plate, drawn('Fp', named(end('Fe', false)), [point('p', 10, 10), point('q', 40, 10)]), drill('Ø #holeDiameter ↧ #holeDepth', ['Fp'], choice('endStyle', 'BLIND'), choice('tipAngleStyle', 'FLAT'), amount('holeDepth', '6 mm'), flag('defaultScope', true)));
  check('A hole goes to every point of a sketch', near(r.volume, 18000 - 2 * 6 * 4 * Math.PI), told(r));
  check('and is called by its sizes', r.features.at(-1).name === 'Ø 4 ↧ 6', r.features.at(-1).name);
});
await test('holes from both sides', async () => {
  const r = await bring(...plate, ...above, drawn('Fa', named(end('Fe', true)), [point('p', 10, -10)]), drawn('Fb', named(end('Fu', false)), [point('q', 10, 10)]),
    drill('Through', ['Fa', 'Fb'], choice('endStyle', 'THROUGH'), pick('scope', said('qCreatedBy(id + "Fe", EntityType.BODY)'), said('qCreatedBy(id + "Fu", EntityType.BODY)'))));
  check('Holes that meet from both sides are drilled from both', r.volumes.length === 2 && r.volumes.every((v) => near(v, 18000 - 40 * Math.PI)) && r.features.filter((f) => f.type === 'hole' && !f.suppressed).length === 2, told(r) + JSON.stringify(r.features.slice(-2)));
});

await test('areas', async () => {
  const cut = drawn('Fs', plane('Top'), [...box('r', 0, 0, 60, 30), line('m', 0, 10, 1, 0, 60)]);
  let r = await bring(cut, extrude('Fe', area('Fs', ['bottom', 'right', 'top', 'left'].map((k) => [`r.${k}`, 1]), 'JAA', 'JAB'), 'NEW', ...deep(10)));
  check('A picked area that a later line cuts in two is both of them', near(r.volume, 18000) && !/whole sketch|check it/.test(r.says), told(r));
  for (const [way, high] of [[1, 20], [-1, 10]]) {
    r = await bring(cut, extrude('Fe', area('Fs', [['m', way], ['gone', 1]], 'JAA'), 'NEW', ...deep(10)));
    check(`One that isn’t told clearly is on the side of its line that Onshape gives (${way > 0 ? 'left' : 'right'}), and it says so`, near(r.volume, 600 * high) && /fits best/.test(r.says), told(r));
  }
});

const upper = feature('cPlane', 'Fq', 'Above', choice('cplaneType', 'OFFSET'), pick('entities', plane('Top')), amount('offset', '20 mm'));
const loft = feature('loft', 'Fl', 'Loft', choice('bodyType', 'SOLID'), choice('operationType', 'NEW'), { btType: 'BTMParameterArray-2025', parameterId: 'sheetProfilesArray', items: ['Fs', 'Fz'].map((s) => ({ btType: 'BTMArrayParameterItem-1843', parameters: [pick('sheetProfileEntities', region(s))] })) });
await test('loft', async () => {
  let r = await bring(plate[0], upper, drawn('Fz', flat('Fq'), box('z', 0, 0, 60, 30)), loft);
  check('A loft with its second section right above the first is an extrude, and it says so', near(r.volume, 36000) && r.features.at(-1).type === 'extrude' && /is an extrude here/.test(r.says), told(r));
  // Its walls and the edges between them are named by the curves of both sections, with those beside them.
  const all = ['bottom', 'right', 'top', 'left'].map((k) => curve('Fz', `z.${k}`));
  for (const [a, b, x, y] of [['bottom', 'right', 1, -1], ['top', 'left', -1, 1]]) {
    const q = { queryType: 'SWEPT_EDGE', operationId: ['Fl.opLoft'], disambiguationData: from(curve('Fs', `r.${a}`), curve('Fs', `r.${b}`), ...all) };
    r = await bring(plate[0], upper, drawn('Fz', flat('Fq'), box('z', 10, 5, 40, 20)), loft, feature('chamfer', 'Fk', 'Bevel', choice('chamferType', 'EQUAL_OFFSETS'), amount('width', '1 mm'), pick('entities', named(q))));
    const mid = (await list('faces_list')).filter((f) => /^f\d+:/.test(f.name) && Number(/^f(\d+)/.exec(f.name)[1]) === r.features.at(-1).id).map((f) => [f.center[0] - 30, f.center[1] - 15]);
    check(`The edge between two walls of a loft is the one between those it’s named by (${a}, ${b})`, !r.features.at(-1).suppressed && mid.length === 1 && mid[0][0] * x > 0 && mid[0][1] * y > 0, JSON.stringify(mid) + told(r));
  }
});

await test('shell', async () => {
  const all = ['bottom', 'right', 'top', 'left'].map((k) => curve('Fs', `r.${k}`)), wall = { queryType: 'SWEPT_FACE', operationId: ['Fe.opExtrude'], disambiguationData: from(curve('Fs', 'r.right')) };
  for (const [first, z] of [[true, 1], [false, 9]]) {
    const inner = { queryType: 'OFFSET_FACE', operationId: ['Fk.opShell'], disambiguationData: [...from(...all), { disambiguationType: 'TRUE_DEPENDENCY', derivedFrom: [{ ...end('Fe', first), disambiguationData: from(...all) }] }] };
    const r = await bring(...plate, feature('shell', 'Fk', 'Hollow', pick('entities', named(wall)), amount('thickness', '1 mm')), drawn('Fc', named(inner), [circle('c', 20, 15, 4)]));
    check(`Inside a shell, the ${first ? 'first' : 'other'} end is told from its twin`, near(Math.abs(r.features.at(-1).plane?.origin?.[2]), z) && !/may not be/.test(r.says), told(r) + JSON.stringify(r.features.at(-1).plane));
  }
});

await test('halfway', async () => {
  const half = { featureType: 'cPoint', featureId: 'FpA', name: 'Edge point', parameters: [amount('parameter', '0.5'), pick('entities', named({ queryType: 'SWEPT_EDGE', operationId: ['Fe.opExtrude'], disambiguationData: from(curve('Fs', 'r.bottom'), curve('Fs', 'r.right')) }))] };
  const r = await bring(...plate, { ...feature('cPlane', 'Fm', 'Middle', choice('cplaneType', 'PLANE_POINT'), pick('entities', plane('Top'), said('qCreatedBy(id + "FpA", EntityType.VERTEX)'))), subFeatures: [half] }, drawn('Fc', flat('Fm'), [circle('c', 20, 15, 4)]), extrude('Fx', region('Fc'), 'REMOVE', choice('endBound', 'THROUGH_ALL'), flag('defaultScope', true)));
  check('A plane through the point halfway along an edge is there, and says it doesn’t follow it', near(r.volume, 18000 - 5 * 16 * Math.PI) && /halfway along an edge/.test(r.says), told(r));
});

await test('missing', async () => {
  const r = await bring(plate[0], extrude('Fe', region('Fs'), 'NEW', choice('endBound', 'BLIND'), amount('depth', '#elsewhere')));
  check('A size from a variable that isn’t here is never made up', r.done === 1 && r.waiting === 1 && !r.features.some((f) => f.type === 'extrude' && !f.suppressed) && /elsewhere/.test(r.says), told(r));
});
await test('zero', async () => {
  const r = await bring(drawn('Fd', plane('Top'), [line('l', 0, 10, 1, 0, 40), circle('c', 20, 13, 2)], [held('HORIZONTAL', text('localFirst', 'l')), held('FIX', text('localFirst', 'l')),
    held('DISTANCE', text('localFirst', 'l'), text('localSecond', 'c.center'), choice('direction', 'MINIMUM'), amount('length', '0 mm'))]));
  const [l, c] = r.features[0].sketch.entities;
  check('No distance at all is lying on it', near(c.center[1], l.start[1]) && !/left out/.test(r.says), JSON.stringify([l, c]) + told(r));
});

await test('next', async () => {
  const r = await bring(...plate, ...above, drawn('Fc', named(end('Fe', false)), [circle('c', 20, 15, 4)]), extrude('Fx', region('Fc'), 'ADD', choice('endBound', 'UP_TO_NEXT'), flag('defaultScope', false), pick('booleanScope', said('qCreatedBy(id + "Fe", EntityType.BODY)'))));
  check('Up to next stops at a part it isn’t joined to', r.volumes.length === 2 && near(r.volumes[1], 18000 + 160 * Math.PI) && near(r.volumes[0], 18000), told(r));
});

await test('counting', async () => {
  // The first step in a Part Studio is 5, a sketch takes two, and an extrude that joins takes two as well.
  const all = [feature('newSketch', 'a', 'A'), feature('extrude', 'b', 'B', choice('operationType', 'NEW')), feature('extrude', 'c', 'C', choice('operationType', 'ADD')), feature('newSketch', 'd', 'D')];
  let c = countSteps(all, new Map([[10, { feature: 'd', operation: 'wireOp' }]]), []);
  check('Steps between two that are named are counted, when it comes out right', [5, 7, 8].map((n) => `${c.get(n)?.feature}${c.get(n)?.sure}`).join() === 'atrue,btrue,ctrue', JSON.stringify([...c]));
  c = countSteps(all, new Map([[12, { feature: 'd', operation: 'wireOp' }]]), []);
  check('and not taken when it doesn’t', ![5, 7, 8].some((n) => c.get(n)?.sure), JSON.stringify([...c]));
  const name = drawnNames([drawn('d', plane('Top'), [line('l', 0, 0, 1, 0, 9), line('m', 9, 0, 0, 1, 9), circle('k', 3, 3, 1)])], new Map([[10, { feature: 'd', operation: 'wireOp' }]]), new Map());
  check('What’s drawn is numbered curves first, then ends, then middles', ['JKB', 'JKF', 'JKJ', 'JKA', 'JKE', 'JKM', 'JKQ', 'JKU'].map((id) => name(id)?.sketchEntityId).join() === 'l,m,k,l.start,l.end,m.end,k.center,', ['JKB', 'JKF', 'JKJ', 'JKA', 'JKE', 'JKM', 'JKQ', 'JKU'].map((id) => name(id)?.sketchEntityId).join());
});
// What Onshape would answer for the parts that are here now. `id` gives a thing its name in Onshape, by what it is and where.
const finishedNow = async (id = () => null) => {
  const [bodies, faces, edges] = [await list('bodies_list'), await list('faces_list'), await list('edges_list')], at = (v) => ({ x: v[0] / 1000, y: v[1] / 1000, z: v[2] / 1000 }), way = (v) => ({ x: v[0], y: v[1], z: v[2] });
  return JSON.stringify({ bodies: bodies.map((b, n) => {
    const own = edges.filter((e) => (e.body ?? bodies[0].body) === b.body).map((e, i) => ({ e, id: id('edge', e) ?? `R${n}${i}E` }));
    const outer = [at(b.box_min), at(b.box_max)];
    return {
      id: `J${n}D`, type: 'SOLID', properties: { name: `Part ${n}` }, vertices: [],
      edges: own.map(({ e, id: name }) => ({ id: name, curve: { type: e.curve.toUpperCase() }, geometry: { startPoint: at(e.start), endPoint: at(e.end), midPoint: at(e.midpoint), quarterPoint: at(e.midpoint), length: e.length / 1000 } })),
      faces: faces.filter((f) => (f.body ?? bodies[0].body) === b.body).map((f, i) => ({
        id: id('face', f) ?? `R${n}${i}G`, area: f.area / 1e6, orientation: true, box: { minCorner: outer[0], maxCorner: outer[1] },
        surface: { type: f.surface.toUpperCase(), origin: at(f.axis?.point ?? f.center), ...(f.normal ? { normal: way(f.normal) } : {}), ...(f.axis ? { axis: way(f.axis.direction) } : {}), ...(f.radius ? { radius: f.radius / 1000 } : {}), ...(f.surface === 'torus' ? { majorRadius: f.major / 1000, minorRadius: f.minor / 1000 } : {}), ...(f.half_angle ? { halfAngle: (f.half_angle * Math.PI) / 180 } : {}) },
        loops: [{ coedges: own.filter(({ e }) => [f.key, f.name].some((k) => e.select.between?.includes(k))).map(({ id: name }) => ({ edgeId: name })) }],
      })),
    };
  }) });
};
const hereNow = async () => shapesHere(await list('bodies_list'), await list('faces_list'), await list('edges_list'));

await test('compare rounds', async () => {
  const boss = [drawn('Fb', plane('Top'), [circle('c', 20, 15, 8)]), extrude('Fx', region('Fb'), 'ADD', ...deep(20), flag('defaultScope', true))];
  const rim = (isStart) => named({ queryType: 'CAP_EDGE', isStart, operationId: ['Fx.opExtrude'], disambiguationData: from(curve('Fb', 'c')) });
  await bring(...plate, ...boss, feature('fillet', 'Fk', 'Round', amount('radius', '3 mm'), pick('entities', rim(false))));
  const rings = (await list('faces_list')).filter((f) => f.surface === 'torus').length, ring = JSON.parse(await finishedNow());
  let c = compareShapes(readShapes(ring), await hereNow());
  check('A rounded ring is told by its two radii', rings > 0 && c.parts[0].same, `${rings} ${JSON.stringify(c)}`);
  for (const f of ring.bodies[0].faces) if (f.surface.type === 'TORUS') f.surface.majorRadius += 0.0001;
  c = compareShapes(readShapes(ring), await hereNow());
  check('and isn’t the same with another', !c.parts[0].same, JSON.stringify(c));
  // A flat side cuts the chamfer in a hyperbola. Half along it is somewhere else for each program: here it's put at z = 19.
  await bring(...plate, ...boss, feature('chamfer', 'Fk', 'Bevel', choice('chamferType', 'EQUAL_OFFSETS'), amount('width', '3 mm'), pick('entities', rim(false))),
    drawn('Fc', plane('Top'), box('b', 24, 0, 36, 30)), extrude('Fy', region('Fc'), 'REMOVE', choice('endBound', 'THROUGH_ALL'), flag('defaultScope', true)));
  const cut = JSON.parse(await finishedNow()), bent = cut.bodies[0].edges.filter((e) => !['LINE', 'CIRCLE'].includes(e.curve.type));
  const move = (x) => { for (const e of bent) e.geometry.midPoint = { x: x / 1000, y: (15 + Math.sign(e.geometry.midPoint.y * 1000 - 15) * Math.sqrt(20)) / 1000, z: 0.019 }; };
  move(24);
  c = compareShapes(readShapes(cut), await hereNow());
  check('A curve with no formula is the same wherever it’s said to be half along', bent.length > 0 && c.parts[0].same, `${bent.map((e) => e.curve.type)} ${JSON.stringify(c)}`);
  move(24.1);
  c = compareShapes(readShapes(cut), await hereNow());
  check('but not if that isn’t on it', !c.parts[0].same, JSON.stringify(c));
});

await test('compare', async () => {
  await bring(...plate);
  const there = readShapes(JSON.parse(await finishedNow()));
  let c = compareShapes(there, await hereNow());
  check('A part is the same when each of its faces is there', c.parts.length === 1 && c.parts[0].same && c.parts[0].faces.found === 6 && !c.extra.length, JSON.stringify(c));
  await bring(plate[0], extrude('Fe', region('Fs'), 'NEW', ...deep(10.01)));
  c = compareShapes(there, await hereNow());
  check('and not when it’s a hundredth of a millimetre thicker', !c.parts[0].same && c.parts[0].faces.missing.length > 0 && near(c.parts[0].box, 0.01, 1e-6), JSON.stringify(c).slice(0, 700));
  await bring(...plate, drawn('Fc', named(end('Fe', false)), [circle('c', 20, 15, 4)]), extrude('Fx', region('Fc'), 'REMOVE', choice('endBound', 'THROUGH_ALL'), flag('oppositeDirection', true)));
  c = compareShapes(there, await hereNow());
  check('or has a hole it hasn’t there', !c.parts[0].same && c.parts[0].faces.extra.some((f) => /round/.test(f.what)), JSON.stringify(c).slice(0, 700));
  check('Without the finished shapes there’s nothing to compare', readShapes({ message: 'no' }) === null);
});

await test('where it’s tight', async () => {
  // A plate 10 high, and 12 off its edge: the face below gives way, where the far edge would be kept without a word otherwise.
  const under = (u) => (u * Math.sqrt(144 - u * u) + 144 * Math.asin(u / 12)) / 2;
  const front = named({ queryType: 'CAP_EDGE', isStart: false, operationId: ['Fe.opExtrude'], disambiguationData: from(curve('Fs', 'r.bottom')) });
  const round = feature('fillet', 'Fk', 'Round', amount('radius', '12 mm'), pick('entities', front));
  const wide = feature('chamfer', 'Fk', 'Bevel', choice('chamferType', 'EQUAL_OFFSETS'), amount('width', '12 mm'), pick('entities', front));
  const twice = feature('chamfer', 'Fk', 'Bevel', choice('chamferType', 'TWO_OFFSETS'), amount('width1', '12 mm'), amount('width2', '12 mm'), pick('entities', front));
  shapes = null;
  let r = await bring(...plate, round);
  check('A fillet higher than its wall keeps its round', near(r.volume, 18000 - 60 * (120 - (under(12) - under(2)))) && r.features.at(-1).overflow === 'move', told(r));
  r = await bring(...plate, wide);
  check('A chamfer higher than its wall keeps its angle', near(r.volume, 18000 - 60 * 70) && r.features.at(-1).overflow === 'move', told(r));
  r = await bring(...plate, twice);
  check('Two distances that are the same are one', near(r.volume, 18000 - 60 * 70) && r.features.at(-1).distance2 === undefined && !/which side/.test(r.says), told(r));
  refuse = (name, args) => name === 'feature_add' && args.feature.type === 'chamfer' && args.feature.overflow !== 'keep';
  try { r = await bring(...plate, wide); } finally { refuse = null; }
  check('Where that can’t be made it’s made with the edge left alone, and says so', near(r.volume, 18000 - 60 * 60) && r.features.at(-1).overflow === 'keep' && r.features.length === 3 && /Bevel: couldn’t be made with the edges beside it giving way/.test(r.says) && !r.refusals.length, told(r));
});

const corner = (a, b) => ({ queryType: 'SWEPT_EDGE', operationId: ['Fe.opExtrude'], disambiguationData: from(curve('Fs', `r.${a}`), curve('Fs', `r.${b}`)) });
for (const [kind, size, ...how] of [['fillet', 'radius'], ['chamfer', 'width', choice('chamferType', 'EQUAL_OFFSETS')]]) await test(kind, async () => {
  const on = (q) => feature(kind, 'Fk', 'Corner', ...how, amount(size, '3 mm'), pick('entities', q));
  shapes = null;
  const meant = await bring(...plate, on(named(corner('bottom', 'right'))));
  const there = await finishedNow(), lost = named({ queryType: 'GONE', operationId: ['Fnone.op'] }, 'JAE');
  const without = await bring(...plate, on(lost));
  check(`A ${kind} whose edge isn’t told is left out without the finished shapes, and says so`, near(without.volume, 18000) && /couldn’t be matched/.test(without.says), told(without));
  shapes = there;
  const r = await bring(...plate, on(lost));
  const c = compareShapes(readShapes(JSON.parse(there)), await hereNow());
  check(`With them it’s on the edge where they have what it left, and says so`, near(r.volume, meant.volume) && r.volume < 17999 && c.parts[0].same && /found by the finished shapes/.test(r.says), told(r) + JSON.stringify(c).slice(0, 300));
  const two = await bring(...plate, feature(kind, 'Fk', 'Corner', ...how, amount(size, '3 mm'), pick('entities', lost, named({ queryType: 'GONE', operationId: ['Fnone.op'] }, 'JAI'))));
  check('but not if they show fewer than are missing', near(two.volume, 18000) && /couldn’t be matched/.test(two.says), told(two));
  shapes = null;
});

await test('still there', async () => {
  const [a, b] = [corner('bottom', 'right'), corner('top', 'left')], round = (...q) => feature('fillet', 'Fk', 'Round', amount('radius', '3 mm'), pick('entities', ...q));
  const one = await bring(...plate, round(named(a)));
  shapes = await finishedNow((sort, e) => (sort === 'edge' && near(e.midpoint[0], 0) && near(e.midpoint[1], 30) ? 'JAE' : null));
  const r = await bring(...plate, round(named(a, 'JAA'), named(b, 'JAE')));
  shapes = null;
  check('An edge picked for a fillet that’s still there at the end wasn’t rounded', near(r.volume, one.volume) && /still there/.test(r.says), told(r));
});

await test('level', async () => {
  const bent = (end) => nearlyLevel([{ id: 1, type: 'line', start: [0, 0], end: [40, 0] }], [{ id: 1, type: 'line', start: [0, 0], end }]);
  check('A line drawn level that comes out hardly tilted is meant level', bent([40, 0.05])[0]?.type === 'horizontal' && !bent([40, 0]).length && !bent([40, 5]).length, JSON.stringify(bent([40, 0.05])));
  // Through a line that slants in all three directions, at no angle: level with the x axis.
  const slant = feature('cPlane', 'Fm', 'Slant', choice('cplaneType', 'THREE_POINT'), pick('entities', ...[['left', 'bottom', true], ['right', 'bottom', true], ['top', 'left', false]].map(([a, b, start]) => named({ queryType: 'CAP_VERTEX', isStart: start, operationId: ['Fe.opExtrude'], entityType: 'VERTEX', disambiguationData: from(curve('Fs', `r.${a}`), curve('Fs', `r.${b}`)) }))));
  const r = await bring(...plate, slant, drawn('Fd', flat('Fm'), [line('l', 5, 5, 0.6, 0.8, 20)]), feature('cPlane', 'Fn', 'Along', choice('cplaneType', 'LINE_ANGLE'), pick('entities', named(curve('Fd', 'l'))), amount('angle', '0 deg')));
  const p = r.features.find((f) => f.plane_type === 'line_angle'), n = p?.reference?.normal;
  check('A plane along a line, at no angle, is level with the x axis, and says to check it', n && near(n[0], 0) && Math.abs(n[1]) > 0.01 && /Check which way/.test(r.says), JSON.stringify(p) + told(r));
});

await test('older', async () => {
  // Drawn when the plate was 50 wide: the line lies where its side was. Now that's at 60, and another part has one at 52.
  const side = (x, by) => ({ by, from: { edge: x }, shape: { type: 'line', start: [x, 0], end: [x, 30] } }), uses = [{ type: 'COINCIDENT', own: [{ type: 'line', start: [50, 5], end: [50, 25] }] }];
  const one = linkFor([side(0, 2), side(60, 2), side(52, 4)], uses, 1, 2);
  check('What’s linked to a side that has moved since goes to the nearest one of the same feature, as a guess', one?.from.edge === 60 && one.near, JSON.stringify(one));
  const none = linkFor([side(0, 2), side(60, 2)], uses, 1, null);
  check('and nowhere when it isn’t known which feature made it', !none, JSON.stringify(none));
});

await test('hole on a face', async () => {
  // A wider hole drilled where a narrower one is already: it starts on the face, not where the narrow one ends.
  const face = named(end('Fe', false)), hole = (id, d, h) => feature('hole', id, id, choice('styleV2', 'SIMPLE'), choice('startStyle', 'PART'), pick('locations', said('qUniqueVertices(qConstructionFilter(qSketchFilter(qCreatedBy(id + "Fp", EntityType.VERTEX), SketchObject.YES), ConstructionObject.NO))')), pick('scope', said('qCreatedBy(id + "Fe", EntityType.BODY)')), amount('holeDiameterV3', `${d} mm`), amount('holeDepthV3', `${h} mm`), choice('endStyleV2', 'BLIND'), amount('tipAngle', '180 deg'));
  const r = await bring(...plate, drawn('Fp', face, [point('p', 20, 15)]), hole('Fh', 4, 6), hole('Fi', 6, 8));
  const h = r.features.filter((f) => f.type === 'hole');
  check('A hole on a face of a part starts on that face, also round a narrower one', h.length === 2 && h.every((x) => x.from_sketch && !x.suppressed) && near(r.volume, 18000 - 9 * 8 * Math.PI, 40), JSON.stringify(h) + told(r));
});

await test('fellows', async () => {
  const at = (x) => ({ x: x / 1000, y: 0, z: 0 }), answer = { bodies: [{ id: 'JKD', type: 'SOLID', faces: [], edges: [], vertices: [['JHA', 1], ['JHE', 2], ['JHI', 9]].map(([id, x]) => ({ id, point: at(x) })) }] };
  const here = [[1, 'f7:start'], [2, 'f7:end'], [9, 'f5:end']].map(([x, k]) => ({ at: [x, 0, 0], vertex: { faces: ['f5:side.1', k] } }));
  const f = new Finished(answer);
  check('What was made in one step is by the feature that most of it is by here', f.makerOf('H', [5, 7], here, []) === 7 && f.makerOf('Z', [5, 7], here, []) === undefined, `${f.makerOf('H', [5, 7], here, [])}`);
});

await test('area told by what ends on it', async () => {
  // A circle cut in two by a part's edge. A line ends on its left piece from outside, and only that tells the two apart.
  const arc = (a0, a1) => ({ type: 'arc', entity: 1, center: [0, 0], radius: 5, a0, a1 }), edge = { type: 'line', edge: { between: ['p', 'q'] }, a: [3, 4], b: [3, -4] }, t = Math.atan2(4, 3), stub = { type: 'line', entity: 3, a: [-5, 0], b: [-9, 0] };
  const left = { id: 'left', depth: 0, outer: [arc(t, Math.PI), arc(Math.PI, 2 * Math.PI - t), edge], holes: [] }, right = { id: 'right', depth: 0, outer: [arc(-t, t), edge], holes: [] };
  const beside = { id: 'beside', depth: 0, outer: [arc(Math.PI, 2 * Math.PI - t), stub, { type: 'line', entity: 4, a: [-9, 0], b: [-9, -9] }], holes: [] };
  const own = { id: 1, sketch: { turned: new Set() }, solved: { entities: [] } }, around = [{ curve: 1, way: 1, ends: [{ with: [{ curve: 1 }, { curve: 3 }], order: null }] }, { edge: ['p|q'], way: -1, ends: [] }];
  const r = areaAround([right, left, beside], own, around);
  check('An area is told from its twin by a curve that ends on its outline from outside', r?.area.id === 'left', JSON.stringify(r));
});

await test('area at an edge of the part', async () => {
  const cut = (edge) => named({ queryType: 'IMPRINT', operationId: ['Fc.imprint'], disambiguationData: [{ disambiguationType: 'TOPOLOGY', entities: [[{ queryType: 'IMPRINT', operationId: ['Fc.imprint'], derivedFrom: curve('Fc', 'm') }, 1], [{ queryType: 'IMPRINT', operationId: ['Fc.imprint'], derivedFrom: edge }, 1]] }] });
  const half = (edge, ...more) => bring(...plate, ...more, drawn('Fc', named(end('Fe', false)), [line('m', 20, 0, 0, 1, 30)]), extrude('Fx', cut(edge), 'REMOVE', ...deep(4), flag('oppositeDirection', true), flag('defaultScope', true)));
  let r = await half({ queryType: 'INTERSECT', operationId: ['Fe.opExtrude'], derivedFrom: [end('Fe', false), { queryType: 'SWEPT_FACE', operationId: ['Fe.opExtrude'], disambiguationData: from(curve('Fs', 'r.left')) }] });
  check('A picked area may have an edge of the part round it', near(r.volume, 18000 - 20 * 30 * 4) && !/whole sketch/.test(r.says), told(r));
  const rim = { queryType: 'INTERSECT', operationId: ['Fe.opExtrude'], derivedFrom: [end('Fe', false), { queryType: 'SWEPT_FACE', operationId: ['Fe.opExtrude'], disambiguationData: from(curve('Fs', 'r.left')) }] };
  const round = feature('fillet', 'Fk', 'Round', amount('radius', '3 mm'), pick('entities', named(rim)));
  r = await half({ queryType: 'BLEND_EDGE', operationId: ['Fk.opFillet'] }, round);
  check('also one that a fillet left, which has no more of a name', r.features.at(-1).regions?.length === 1 && !r.features.at(-1).suppressed && r.volume < 18000 - 17 * 30 * 4 + 1 && r.volume > 18000 - 20 * 30 * 4 - 100 && !/whole sketch/.test(r.says), told(r) + JSON.stringify(r.features.at(-1)));
});

const side = (k) => ({ queryType: 'SWEPT_FACE', operationId: ['Fe.opExtrude'], disambiguationData: from(curve('Fs', `r.${k}`)) });
const bevel = feature('chamfer', 'Fk', 'Bevel', choice('chamferType', 'EQUAL_OFFSETS'), amount('width', '5 mm'), pick('entities', named({ queryType: 'INTERSECT', operationId: ['Fe.opExtrude'], derivedFrom: [end('Fe', false), side('left')] })));
await test('chamfer’s own', async () => {
  const slot = [drawn('Fc', plane('Top'), box('c', -5, 10, 12, 10)), extrude('Fx', region('Fc'), 'REMOVE', choice('endBound', 'THROUGH_ALL'), flag('defaultScope', true))];
  const q = { queryType: 'INTERSECT', operationId: ['Fx.opExtrude'], derivedFrom: [{ queryType: 'BLEND_FACE', operationId: ['Fk.opChamfer'], disambiguationData: from(...['bottom', 'right', 'top', 'left'].map((k) => curve('Fs', `r.${k}`))) }, { queryType: 'SWEPT_FACE', operationId: ['Fx.opExtrude'], disambiguationData: from(curve('Fc', 'c.bottom')) }] };
  const r = await bring(...plate, bevel, ...slot, feature('chamfer', 'Fm', 'Edge', choice('chamferType', 'EQUAL_OFFSETS'), amount('width', '0.5 mm'), pick('entities', named(q))));
  const one = r.features.at(-1);
  check('The edge between a chamfer and what cuts it later is found', /side/.test(JSON.stringify(one.edges)) && !/couldn’t be matched/.test(r.says), told(r) + JSON.stringify(one));
});
await test('end', async () => {
  const r = await bring(...plate, bevel, drawn('Fc', named(end('Fe', false)), [circle('c', 30, 15, 4)]), extrude('Fx', region('Fc'), 'REMOVE', choice('endBound', 'UP_TO_VERTEX'), pick('endBoundEntityVertex', named({ queryType: 'BLEND_VERTEX', operationId: ['Fk.opChamfer'] })), flag('oppositeDirection', true), flag('defaultScope', true)));
  check('An extrude never ends in the plane it starts in, where only the feature that made the corner is told', near(r.volume, 18000 - 12.5 * 30 - 5 * 16 * Math.PI), told(r));
});

await test('two circles', async () => {
  const r = await bring(drawn('Fd', plane('Top'), [circle('a', 0, 0, 5), circle('b', 3, 0, 5)], [held('FIX', text('localFirst', 'a.center')), held('EQUAL', text('localFirst', 'a'), text('localSecond', 'b')), held('DISTANCE', text('localFirst', 'a'), text('localSecond', 'b'), choice('direction', 'MINIMUM'), amount('length', '2 mm'))]));
  const [a, b] = r.features[0].sketch.entities;
  check('Two circles of one size that lie over each other are as far apart as their middles', near(Math.hypot(a.center[0] - b.center[0], a.center[1] - b.center[1]), 2), JSON.stringify([a, b]) + told(r));
});

await test('links that come to the same', async () => {
  const arc = (r) => ({ by: 2, from: { edge: r }, shape: { type: 'circle', center: [5, 5], radius: r } }), line = (x) => ({ by: 2, from: { edge: x }, shape: { type: 'line', start: [x, 0], end: [x, 30] } }), dot = { type: 'point', at: [5, 5] };
  check('Of two circles round one middle, either is concentric', linkFor([arc(3), arc(5)], [{ type: 'CONCENTRIC', own: [dot] }], 1, 2)?.from && !linkFor([arc(3), arc(5)], [{ type: 'COINCIDENT', own: [{ type: 'point', at: [20, 5] }] }], 1, null));
  check('Of two lines level with each other, either is square to a third', linkFor([line(0), line(9)], [{ type: 'PERPENDICULAR', own: [{ type: 'line', start: [2, 2], end: [7, 2] }] }], 1, 2)?.from);
  const seam = { by: 7, from: { edge: 'tip' }, seam: { type: 'arc', center: [0, 0], radius: 5, start: [0, 5], end: [0, -5] }, shape: { type: 'point', at: [5, 0] } };
  const r = linkFor([line(40), seam], [{ type: 'MIDPOINT', own: [{ type: 'point', at: [5, 0] }] }], 1, 2);
  check('Halfway along an end that two rounds have used up is where they meet', r?.seam && r.from.edge === 'tip' && !r.near, JSON.stringify(r));
  const corner = (x, y) => ({ by: 2, from: { vertex: `${x},${y}` }, shape: { type: 'point', at: [x, y] } });
  const h = linkFor([corner(50, 0), corner(10, 0), corner(10, 9)], [{ type: 'DISTANCE', value: 8, direction: 'VERTICAL', own: [{ type: 'point', at: [12, 8] }] }], 0, null);
  check('A height above a corner is from the nearest at that height, as a guess', h?.from.vertex === '10,0' && h.near, JSON.stringify(h));
});

await test('grown together', async () => {
  // A taller block is joined on, so one wall of it is now part of the plate's. A corner is still told by what it was.
  const at = (k, l) => ({ queryType: 'MERGE', operationId: ['Fj.boolean'], entityType: 'VERTEX', derivedFrom: [{ queryType: 'CAP_VERTEX', isStart: false, operationId: ['Fj.opExtrude'], entityType: 'VERTEX', disambiguationData: from(curve('Ft', `t.${k}`), curve('Ft', `t.${l}`)) }] });
  const r = await bring(...plate, drawn('Ft', plane('Top'), box('t', 60, 0, 20, 30)), extrude('Fj', region('Ft'), 'ADD', ...deep(20), flag('defaultScope', true)),
    feature('cPlane', 'Fm', 'Through', choice('cplaneType', 'PLANE_POINT'), pick('entities', plane('Right'), named(at('bottom', 'right')))));
  const p = (await list('planes_list')).find((x) => (x.id ?? x.plane) === r.features.at(-1).id);
  check('A corner whose wall has become part of another is still found', near(r.volume, 30000) && near(p?.origin?.[0], 80) && !/may not be/.test(r.says), JSON.stringify(p) + told(r));
});

await test('just as high', async () => {
  // The block is as high as what it's joined to, so both its ends and two of its walls are part of the plate's at once.
  const at = (isStart, k, l) => ({ queryType: 'MERGE', operationId: ['Fj.boolean'], entityType: 'VERTEX', derivedFrom: [{ queryType: 'CAP_VERTEX', isStart, operationId: ['Fj.opExtrude'], entityType: 'VERTEX', disambiguationData: from(curve('Ft', `t.${k}`), curve('Ft', `t.${l}`)) }] });
  const seen = [];
  for (const isStart of [false, true]) for (const k of ['bottom', 'top']) {
    const r = await bring(...plate, drawn('Ft', plane('Top'), box('t', 60, 0, 20, 30)), extrude('Fj', region('Ft'), 'ADD', ...deep(10), flag('defaultScope', true)),
      feature('cPlane', 'Fm', 'Through', choice('cplaneType', 'PLANE_POINT'), pick('entities', plane('Top'), named(at(isStart, k, 'right')))));
    seen.push(/may not/.test(r.says) ? told(r) : JSON.stringify(r.features.at(-1).point ?? r.says));
  }
  check('A corner of a block just as high as what it’s joined to is found, at its start and at its end', new Set(seen).size === 4 && seen.every((x) => /f4:side/.test(x)) && seen.slice(0, 2).every((x) => /f2:end/.test(x)) && seen.slice(2).every((x) => /f2:start/.test(x)), seen.join(' '));
  const edge = named({ queryType: 'CAP_EDGE', isStart: false, operationId: ['Fj.opExtrude'], entityType: 'EDGE', disambiguationData: from(curve('Ft', 't.right')) });
  const r = await bring(...plate, drawn('Ft', plane('Top'), box('t', 60, 0, 20, 30)), extrude('Fj', region('Ft'), 'ADD', ...deep(10), flag('defaultScope', true)), feature('chamfer', 'Fk', 'Bevel', choice('chamferType', 'EQUAL_OFFSETS'), amount('width', '2 mm'), pick('entities', edge)));
  const low = (await list('faces_list')).filter((f) => f.key === 'f2:start')[0]?.area;
  check('and so is the edge along its end', near(r.volume, 24000 - 60) && near(low, 2400), low + told(r));
});

await test('one edge of three faces', async () => {
  const q = { queryType: 'INTERSECT', operationId: ['Fe.opExtrude'], derivedFrom: [end('Fe', false), { queryType: 'SWEPT_FACE', operationId: ['Fgone.opExtrude'], disambiguationData: from(curve('Fgone', 'x')) }, side('left')] };
  const r = await bring(...plate, feature('chamfer', 'Fk', 'Bevel', choice('chamferType', 'EQUAL_OFFSETS'), amount('width', '5 mm'), pick('entities', named(q))));
  check('An edge between a face and one made of several is found by whichever of those is there', near(r.volume, 18000 - 12.5 * 30), told(r));
});

await test('said by part', async () => {
  const two = (deepness) => [...plate, drawn('Fg', plane('Top'), box('g', 100, 0, 20, 20)), extrude('Fu', region('Fg'), 'NEW', ...deep(deepness))];
  await bring(...two(10));
  shapes = await finishedNow();
  let r = await bring(...two(10));
  check('With the finished shapes, the import says that all parts are the same', /^Compared with the finished shapes: all 2 parts are the same as in Onshape/.test(r.says), r.says);
  r = await bring(...two(12));
  const l = r.says.split('\n');
  check('or which differ, and those come first', /one part of 2 is the same as in Onshape, and one part differs/.test(l[0]) && /^Part \d: differs: \d of its 6 faces.*2\.0 mm off/.test(l[1]) && /is the same as in Onshape$/.test(l[2]), r.says);
  shapes = null;
  r = await bring(...two(12));
  check('and nothing of it without them', !/as in Onshape/.test(r.says), r.says);
});

await test('trimmed', async () => {
  const cut = { ...circle('k.trimOffspring', 3, 3, 1), isConstruction: true }, at = new Map([[10, { feature: 'd', operation: 'wireOp' }]]);
  const plain = drawnNames([drawn('d', plane('Top'), [line('l', 0, 0, 1, 0, 9), point('p', 4, 4)])], at, new Map()), more = drawnNames([drawn('d', plane('Top'), [line('l', 0, 0, 1, 0, 9), cut, point('p', 4, 4)])], at, new Map());
  const ids = ['JKA', 'JKE', 'JKI', 'JKM'].map((id) => [plain(id)?.sketchEntityId, more(id)?.sketchEntityId]);
  check('What trimming leaves as construction isn’t counted when points are numbered', ids.some(([a]) => a === 'p') && ids.every(([a, b]) => a !== 'p' || b === 'p'), JSON.stringify(ids));
});

await test('patterns', async () => {
  // Drawn when the bar was 5 long and the hole at the end of it 2 wide. It's 8 long now, and the hole 3.
  const sized = (what, a, size) => held(what, text('localFirst', a), amount('length', `${size} mm`));
  const bar = (id, x, y, dx, dy) => [line(id, x, y, dx, dy, 5), circle(`${id}.hole`, x + 5 * dx, y + 5 * dy, 1)];
  const copy = (type, n, more) => held(type, ...Array.from({ length: n }, (_, k) => ['b.start', 'b.end', 'b.hole', 'b.hole.center'].map((p, i) => text(`localInstance${i},${k}`, k ? p.replace('b', `b${k}`) : p))).flat(), ...more);
  const first = [held('FIX', text('localFirst', 'b.start')), held('HORIZONTAL', text('localFirst', 'b')), sized('LENGTH', 'b', 8), sized('RADIUS', 'b.hole', 1.5), held('COINCIDENT', text('localFirst', 'b.hole.center'), text('localSecond', 'b.end'))];
  const ends = (r) => { const l = r.features[0].sketch.entities; return [l.filter((e) => e.type === 'line').map((e) => e.end.map((x) => +x.toFixed(4) + 0).join()).join(' '), l.filter((e) => e.type === 'circle').map((e) => [...e.center, e.radius].map((x) => +x.toFixed(4) + 0).join()).join(' ')].join(' | '); };
  let r = await bring(drawn('Fr', plane('Top'), [point('m', 0, 0), ...bar('b', 10, 0, 1, 0), ...bar('b1', 0, 10, 0, 1), ...bar('b2', -10, 0, -1, 0)], [held('FIX', text('localFirst', 'm')), ...first, copy('CIRCULAR_PATTERN', 3, [text('localPivot', 'm')])]));
  check('Copies round a point go along with the first when its sizes have changed since it was drawn', ends(r) === '18,0 0,18 -18,0 | 18,0,1.5 0,18,1.5 -18,0,1.5', ends(r) + told(r));
  r = await bring(drawn('Fr', plane('Top'), [...bar('b', 10, 0, 1, 0), ...bar('b1', 10, 7, 1, 0), ...bar('b2', 10, 14, 1, 0)], [...first, copy('LINEAR_PATTERN', 3, [])]));
  check('and so do copies in a row', ends(r) === '18,0 18,7 18,14 | 18,0,1.5 18,7,1.5 18,14,1.5', ends(r) + told(r));
});

await test('fails there too', async () => {
  const more = [...plate, drawn('Fg', plane('Top'), box('g', 100, 0, 20, 20)), extrude('Fu', region('Fg'), 'NEW', ...deep(10))];
  let r = await bring(...more);
  const both = r.volume;
  states = { Fs: { featureStatus: 'ERROR' }, Fg: { featureStatus: 'WARNING' }, Fu: { featureStatus: 'ERROR' } };
  r = await bring(...more);
  states = undefined;
  const f = r.features.find((x) => x.name === 'Fu');
  check('What has an error in Onshape makes nothing here either, and that’s said', near(both, 22000) && near(r.volume, 18000) && f?.suppressed && r.done === r.total && /Fu: has an error in Onshape and makes nothing there/.test(r.says), told(r) + JSON.stringify(f));
  check('but a sketch that has one is still drawn', r.features[0].sketch?.entities.length === 4 && !r.features[0].suppressed, told(r));
});

await test('touching', async () => {
  // An arm: two circles, and the two lines that touch both. Each end is where its line touches, to the last digit.
  const at = (id, x, y, X, Y) => line(id, x, y, (X - x) / Math.hypot(X - x, Y - y), (Y - y) / Math.hypot(X - x, Y - y), Math.hypot(X - x, Y - y));
  const on = (what, a, b) => held(what, text('localFirst', a), text('localSecond', b)), sized = (a, size) => held('RADIUS', text('localFirst', a), amount('length', `${size} mm`));
  const r = await bring(drawn('Fa', plane('Top'), [circle('p', 0, 0, 5), circle('q', 33.7, 11.3, 3), at('u', -1.2, 4.9, 33, 14.2), at('v', 2, -4.6, 35, 8.6)],
    [held('FIX', text('localFirst', 'p.center')), held('FIX', text('localFirst', 'q.center')), sized('p', 4.75), sized('q', 3.5), ...['u', 'v'].flatMap((l) => [on('COINCIDENT', `${l}.start`, 'p'), on('COINCIDENT', `${l}.end`, 'q'), on('TANGENT', l, 'p'), on('TANGENT', l, 'q')])]));
  const [p, q, ...lines] = r.features[0].sketch.entities;
  const off = (c, l) => { const d = [l.end[0] - l.start[0], l.end[1] - l.start[1]]; return Math.abs(Math.abs((c.center[0] - l.start[0]) * d[1] - (c.center[1] - l.start[1]) * d[0]) / Math.hypot(...d) - c.radius); };
  const worst = Math.max(...lines.flatMap((l) => [off(p, l), off(q, l)]));
  check('A line that touches a circle at each end does so exactly', lines.length === 2 && near(p.radius, 4.75) && near(q.radius, 3.5) && worst < 2e-14, worst + told(r));
});

await test('linked', async () => {
  const at = [7.463524590163934, 11.844652831234567], s = (x) => ({ entities: [{ id: 1, type: 'circle', center: [x, 11.8446528312], radius: 4 }, { id: 2, type: 'projected', geometry: { type: 'circle', center: at, radius: 4 } }], constraints: [{ id: 1, type: 'coincident', a: '1.center', b: '2.center' }] });
  check('A point held to a linked one is exactly there, and one that’s really elsewhere is left', linkedExactly(s(7.46352459016)).entities[0].center.join() === at.join() && linkedExactly(s(7.4636)).entities[0].center[0] === 7.4636);
});

await test('hole past the end', async () => {
  const r = await bring(...plate, drawn('Fp', named(end('Fe', false)), [point('p', 10, 10), point('q', 80, 10), point('o', 40, 10)]), drill('Ø #holeDiameter', ['Fp'], choice('endStyle', 'THROUGH'), flag('defaultScope', true)));
  check('Of a hole’s places, one past the end of the part is left out and the others are drilled', near(r.volume, 18000 - 2 * 40 * Math.PI) && /past the end of the part/.test(r.says), told(r));
});

await test('merged by most', async () => {
  // A step on the plate: two of the names a joined face has are of its top, and one is of the step's by mistake.
  const step = [drawn('Ft', plane('Top'), box('t', 60, 0, 20, 30)), extrude('Fj', region('Ft'), 'ADD', ...deep(20), flag('defaultScope', true))];
  const face = named({ queryType: 'MERGE', operationId: ['Fj.boolean'], entityType: 'FACE', derivedFrom: [end('Fj', false), end('Fe', false), { ...end('Fe', false), entityType: 'FACE' }] });
  const r = await bring(...plate, ...step, drawn('Fp', face, [circle('c', 20, 15, 3)]));
  check('A face made of several is the one most of its names come to', r.features.at(-1).plane?.on_face === 'f2:end', JSON.stringify(r.features.at(-1).plane) + told(r));
});

await test('level', async () => {
  const r = await bring(plate[0], drawn('Fg', plane('Top'), [line('g', 0, 0, 0.6, 0.8, 50)]), feature('cPlane', 'Fm', 'Along', choice('cplaneType', 'LINE_ANGLE'), pick('entities', named(curve('Fg', 'g'))), amount('angle', '0 deg')), drawn('Fd', flat('Fm'), [circle('c', 0, 0, 3)]), extrude('Fe', region('Fd'), 'NEW', ...deep(4)));
  const caps = (await list('faces_list')).filter((f) => f.surface === 'plane');
  check('A plane along a line, at no angle, is level with the x axis', caps.length === 2 && caps.every((f) => near(Math.abs(f.normal[2]), 1)), JSON.stringify(caps.map((f) => f.normal)) + told(r));
});

await test('which side of a chamfer', async () => {
  const two = [...plate, feature('chamfer', 'Fk', 'Bevel', choice('chamferType', 'TWO_OFFSETS'), amount('width1', '2 mm'), amount('width2', '4 mm'), pick('entities', named({ queryType: 'CAP_EDGE', isStart: false, operationId: ['Fe.opExtrude'], entityType: 'EDGE', disambiguationData: from(curve('Fs', 'r.right')) })))];
  let r = await bring(...two);
  const asked = /which side has the first/.test(r.says), built = near(r.volume, 18000 - 4 * 30);
  shapes = await finishedNow();
  r = await bring(...two);
  shapes = null;
  check('Which side of a chamfer has the first distance is asked about, but not once the part is the same as Onshape’s', built && asked && !/which side has the first/.test(r.says) && /same as in Onshape/.test(r.says), asked + told(r));
  // The same with its sides swapped, as the finished shape: then it's turned round to be like that.
  const turned = [...plate, feature('chamfer', 'Fk', 'Bevel', ...two.at(-1).parameters, flag('oppositeDirection', true))];
  await bring(...turned);
  shapes = await finishedNow();
  r = await bring(...two);
  shapes = null;
  check('It’s turned round where the finished shape has the sides the other way', r.features.at(-1).flip === true && r.features.length === 3 && !/which side has the first/.test(r.says) && /same as in Onshape/.test(r.says), told(r) + JSON.stringify(r.features.at(-1)));
  // 12 along one side of a plate 10 high, which it can only be by running on past the plate's lower edge.
  const wide = [...plate, feature('chamfer', 'Fk', 'Bevel', choice('chamferType', 'TWO_OFFSETS'), amount('width1', '12 mm'), amount('width2', '12.5 mm'), ...two.at(-1).parameters.filter((x) => x.parameterId === 'entities'))];
  r = await bring(...wide);
  check('One wider than the face beside it runs on past that', r.features.at(-1).overflow === 'move' && !r.features.at(-1).suppressed && !r.refusals.length, told(r) + JSON.stringify(r.features.at(-1)));
});

await test('edge of a chamfer', async () => {
  // The edge between what a chamfer left and the face it ran out into, once for each of the two faces.
  const picked = named({ queryType: 'INTERSECT', operationId: ['Fe.opExtrude'], derivedFrom: [end('Fe', false), side('left')] }), from = { queryType: 'INTERSECT', operationId: ['Fe.opExtrude'], entityType: 'EDGE', derivedFrom: [end('Fe', false), side('left')] };
  for (const [what, into] of [['top', end('Fe', false)], ['wall', side('left')]]) {
    const r = await bring(...plate, feature('chamfer', 'Fk', 'Bevel', choice('chamferType', 'EQUAL_OFFSETS'), amount('width', '5 mm'), pick('entities', picked)),
      feature('fillet', 'Fr', 'Round', amount('radius', '2 mm'), pick('entities', named({ queryType: 'BLEND_EDGE', operationId: ['Fk.opChamfer'], entityType: 'EDGE', blendedFrom: [from], blendedInto: [{ ...into, entityType: 'FACE' }] }))));
    const off = 4 * (Math.tan(Math.PI / 8) - Math.PI / 8) * 30;
    check(`The edge a chamfer left in the ${what} is found for a fillet`, near(r.volume, 17625 - off) && r.features.at(-1).type === 'fillet' && !r.features.at(-1).suppressed, told(r));
  }
});

await test('mirrored part', async () => {
  const whole = named({ queryType: 'SWEPT_BODY', operationId: ['Fe.opExtrude'], entityType: 'BODY' }), about = (p, mode = 'NEW') => feature('mirror', 'Fm', 'Mirror', choice('patternType', 'PART'), choice('operationType', mode), pick('entities', whole), pick('mirrorPlane', p), ...(mode === 'ADD' ? [pick('booleanScope', said('qCreatedBy(id + "Fu", EntityType.BODY)'))] : []));
  const aside = feature('cPlane', 'Fq', 'Aside', choice('cplaneType', 'OFFSET'), pick('entities', plane('Right')), amount('offset', '-10 mm'));
  let r = await bring(...plate, aside, about(flat('Fq')), drawn('Fp', named({ queryType: 'COPY', operationId: ['Fm.opPattern'], instanceName: '1', entityType: 'FACE', derivedFrom: end('Fe', false) }), [circle('c', -50, 15, 3)]), extrude('Fx', region('Fp'), 'REMOVE', ...deep(4), flag('oppositeDirection', true), flag('defaultScope', true)));
  const own = (await list('bodies_list')).map((b) => [b.box_min[0], b.volume]).sort((a, b) => a[0] - b[0]);
  check('A face of a mirrored part is found on the copy, not on the first', own.length === 2 && near(own[0][0], -80) && near(own[0][1], 18000 - 36 * Math.PI) && near(own[1][1], 18000) && !/grew together/.test(r.says), JSON.stringify(own) + told(r));
  r = await bring(...plate, about(plane('Right')));
  check('A copy that touches what it’s of stays a part of its own', r.volumes.length === 2 && r.volumes.every((v) => near(v, 18000)) && r.features.at(-1).mode === 'new_body', told(r));
  // A second plate under both, which they're joined to: three parts become one, and that's what was asked for.
  r = await bring(...plate, drawn('Fg', plane('Top'), box('g', -60, 0, 120, 30)), extrude('Fu', region('Fg'), 'NEW', ...deep(5), flag('oppositeDirection', true)), about(plane('Right'), 'ADD'));
  check('One that’s to be joined isn’t', near(r.volume, 54000) && r.volumes.length === 1 && !/grew together/.test(r.says), told(r));
});

await test('split corner', async () => {
  // A plane cuts the plate at x = 25, and a corner that's only there since is where three faces meet.
  const cutAt = feature('cPlane', 'Fq', 'Cut', choice('cplaneType', 'OFFSET'), pick('entities', plane('Right')), amount('offset', '25 mm'));
  const r = await bring(...plate, cutAt, feature('splitPart', 'Fz', 'Split', choice('splitType', 'PART'), pick('targets', named({ queryType: 'SWEPT_BODY', operationId: ['Fe.opExtrude'], entityType: 'BODY' })), pick('tool', flat('Fq'))),
    feature('chamfer', 'Fk', 'Bevel', choice('chamferType', 'EQUAL_OFFSETS'), amount('width', '2 mm'), pick('entities', named({ queryType: 'SPLIT', operationId: ['Fz.opSplitPart'], entityType: 'EDGE', isFromBackBody: true, derivedFrom: { queryType: 'CAP_EDGE', isStart: false, operationId: ['Fe.opExtrude'], entityType: 'EDGE', disambiguationData: from(curve('Fs', 'r.bottom')) } }))));
  const own = r.volumes, gone = 18000 - r.volume;
  check('An edge that a split cut in two is only the piece on the side that’s meant', own.length === 2 && (near(gone, 2 * 25) || near(gone, 2 * 35)), told(r));
});

await test('older drawing', async () => {
  // The line it's mirrored about was drawn 2 further left when the second line was. What's across from what still shows.
  const at = (id, x, y, X, Y) => line(id, x, y, (X - x) / Math.hypot(X - x, Y - y), (Y - y) / Math.hypot(X - x, Y - y), Math.hypot(X - x, Y - y)), fixed = (x) => held('FIX', text('localFirst', x));
  let r = await bring(drawn('Fr', plane('Top'), [line('m', 12, 0, 0, 1, 20), at('a', 0, 0, 5, 3), at('b', 15, 3, 20, 0)], [fixed('m.start'), held('VERTICAL', text('localFirst', 'm')), fixed('a.start'), fixed('a.end'), held('MIRROR', text('localFirst', 'a'), text('localSecond', 'b'), text('localMirror', 'm'))]));
  let l = r.features[0].sketch.entities[2];
  check('A line mirrored about one that has moved since is across from the first, end for end', near(l.start[0], 19) && near(l.start[1], 3) && near(l.end[0], 24) && near(l.end[1], 0), JSON.stringify(l) + told(r));
  // Drawn when the plate was 58 wide.
  const wall = { queryType: 'SWEPT_FACE', operationId: ['Fe.opExtrude'], entityType: 'FACE', disambiguationData: from(curve('Fs', 'r.right')) };
  r = await bring(...plate, drawn('Fg', plane('Top'), [line('g', 58, 5, 0, 1, 10)], [held('COINCIDENT', text('localFirst', 'g'), pick('externalSecond', named(wall, 'JGC')))]));
  l = r.features.at(-1).sketch.entities.find((e) => e.type === 'line');
  check('A sketch’s line on a flat face of a part is where the face cuts its plane', near(l.start[0], 60) && near(l.end[0], 60), JSON.stringify(r.features.at(-1).sketch) + told(r));
});

await test('along a loft', async () => {
  // Its walls lean, and each is told by one curve of either section.
  for (const [k, x, y] of [['right', 1, 0], ['bottom', 0, -1]]) for (const [of, id] of [['Fs', 'r'], ['Fz', 'z']]) {
    const all = ['bottom', 'right', 'top', 'left'], i = all.indexOf(k), beside = [all[(i + 3) % 4], k, all[(i + 1) % 4]];
    const q = { queryType: 'SWEPT_FACE', operationId: ['Fl.opLoft'], entityType: 'FACE', disambiguationData: from(...(of === 'Fs' ? [curve('Fs', `r.${k}`), ...beside.map((b) => curve('Fz', `z.${b}`))] : [...beside.map((b) => curve('Fs', `r.${b}`)), curve('Fz', `z.${k}`)])) };
    const r = await bring(plate[0], upper, drawn('Fz', flat('Fq'), box('z', 10, 5, 40, 20)), loft, drawn('Fp', named(q), [circle('c', 0, 0, 1)]));
    const n = (await list('faces_list')).find((f) => [f.key, f.name].includes(r.features.at(-1).plane?.on_face))?.normal;
    check(`A loft’s wall is the one along the curve that’s given (${k}, ${id})`, n && n[0] * x + n[1] * y > 0.8, JSON.stringify(n) + told(r));
  }
});

await test('cut short', async () => {
  // A slot takes the plate's right end off its front edge, which Onshape then numbers by the slot. It's still between the same two faces.
  const slot = [drawn('Ft', named(end('Fe', false)), box('t', 45, 0, 15, 8)), extrude('Fx', region('Ft'), 'REMOVE', choice('endBound', 'THROUGH_ALL'), flag('oppositeDirection', true), flag('defaultScope', true))];
  const front = { queryType: 'CAP_EDGE', isStart: false, operationId: ['Fe.opExtrude'], entityType: 'EDGE', disambiguationData: from(curve('Fs', 'r.bottom')) };
  let r = await bring(...plate, ...slot, drawn('Fg', named(end('Fe', false)), [point('p', 22.5, 0)], [held('MIDPOINT', text('localFirst', 'p'), pick('externalSecond', named(front, 'JGB')))]));
  const of = r.features.at(-1).sketch.entities.find((e) => e.type === 'projected')?.geometry;
  check('An edge that a later cut made shorter is linked to as it is now', of?.type === 'line' && near(Math.max(of.start[0], of.end[0]), 45) && near(Math.min(of.start[0], of.end[0]), 0), JSON.stringify(r.features.at(-1).sketch) + told(r));
  // A hole of 3 in the plate is made one of 5 later, round the same middle.
  const hole = (id, x, rad) => [drawn(`${id}s`, named(end('Fe', false)), [circle('c', x, 15, rad)]), extrude(id, region(`${id}s`), 'REMOVE', choice('endBound', 'THROUGH_ALL'), flag('oppositeDirection', true), flag('defaultScope', true))];
  const rim = named({ queryType: 'INTERSECT', operationId: ['Fh.opExtrude'], entityType: 'EDGE', derivedFrom: [end('Fe', false), { queryType: 'SWEPT_FACE', operationId: ['Fh.opExtrude'], entityType: 'FACE', disambiguationData: from(curve('Fhs', 'c')) }] }, 'JGB');
  r = await bring(...plate, ...hole('Fh', 20, 3), ...hole('Fk', 20, 5), ...hole('Fm', 45, 3), drawn('Fg', named(end('Fe', false)), [circle('q', 20, 15, 7)], [held('CONCENTRIC', text('localFirst', 'q'), pick('externalSecond', rim))]));
  const g = r.features.at(-1).sketch, ring = g.entities.find((e) => e.type !== 'projected');
  check('A round edge that a wider hole took away still gives its middle, not another hole’s', near(ring.center[0], 20) && near(ring.center[1], 15), JSON.stringify(g) + told(r));
});

await test('edges by their ids', async () => {
  const upright = (...curves) => ({ queryType: 'SWEPT_EDGE', operationId: ['Fe.opExtrude'], entityType: 'EDGE', disambiguationData: from(...curves.map((k) => curve('Fs', k))) });
  const round = (...picks) => feature('fillet', 'Fr', 'Round', amount('radius', '2 mm'), pick('entities', ...picks)), less = (4 - Math.PI) * 10;
  // A line of the sketch that has been deleted since is still in the names: they only give the one curve that's left.
  let r = await bring(...plate, round(named(upright('r.bottom', 'gone'), 'JaB', 'JaF')));
  check('One name that’s of two things is both of them', near(r.volume, 18000 - 2 * less) && !/edge/.test(r.says) && r.done === r.total, told(r));
  r = await bring(...plate, round(named(upright('r.bottom', 'r.right'), 'JaB'), named(upright('r.bottom', 'gone'), 'JaF')));
  check('Of two edges that fit a name, it isn’t the one that another pick is', near(r.volume, 18000 - 2 * less) && r.done === r.total, told(r));
  r = await bring(...plate, round(named(upright('r.bottom', 'gone'), 'JaF'), named(upright('r.bottom', 'r.right'), 'JaF')));
  check('Two names with one id are one edge, by the name that says more', near(r.volume, 18000 - less) && r.done === r.total, told(r));
  r = await bring(...plate, round(named(upright('r.bottom', 'r.right'), 'JaB'), named(upright('r.top', 'gone'), 'JaF')));
  check('An edge that may be either of two isn’t guessed', near(r.volume, 18000 - less) && /1 of its 2 edges/.test(r.says) && r.done === r.total - 1, told(r));
  // A plate with one round end, where the picked edge between the straight and the round side is none to take off.
  const end = [line('a', 0, 0, 1, 0, 40), { btType: 'BTMSketchCurveSegment-155', entityId: 'c', startPointId: 'c.start', endPointId: 'c.end', centerId: 'c.center', startParam: -Math.PI / 2, endParam: Math.PI / 2, geometry: { btType: 'BTCurveGeometryCircle-115', radius: 0.01, xCenter: 0.04, yCenter: 0.01, xDir: 1, yDir: 0 } }, line('b', 40, 20, -1, 0, 40), line('d', 0, 20, 0, -1, 20)];
  const before = (800 + 50 * Math.PI) * 10, slab = [drawn('Fs', plane('Top'), end), extrude('Fe', region('Fs'), 'NEW', ...deep(10))];
  r = await bring(...slab, round(named(upright('c', 'gone'), 'JaB'), named(upright('a', 'd'), 'JaF')));
  check('Edges without a corner are passed over, and aren’t missed', near(r.volume, before - less) && r.done === r.total && !/edge/.test(r.says), told(r));
});

await test('one of two bevels', async () => {
  // Two opposite edges on top are taken off by one chamfer. What's picked then is where one of the two ran out into the top.
  const wall = (k) => ({ queryType: 'SWEPT_FACE', operationId: ['Fe.opExtrude'], entityType: 'FACE', disambiguationData: from(curve('Fs', `r.${k}`)) });
  const rim = (k) => ({ queryType: 'INTERSECT', operationId: ['Fe.opExtrude'], entityType: 'EDGE', derivedFrom: [end('Fe', false), wall(k)] });
  const bevels = feature('chamfer', 'Fk', 'Bevel', choice('chamferType', 'EQUAL_OFFSETS'), amount('width', '5 mm'), pick('entities', named(rim('left'), 'JaB'), named(rim('right'), 'JaF')));
  for (const [k, x] of [['left', 5], ['right', 55]]) {
    const r = await bring(...plate, bevels, feature('fillet', 'Fr', 'Round', amount('radius', '2 mm'), pick('entities', named({ queryType: 'BLEND_EDGE', operationId: ['Fk.opChamfer'], entityType: 'EDGE', blendedFrom: [rim(k)], blendedInto: [end('Fe', false)] }, 'JcB'))));
    const at = (await list('faces_list')).filter((f) => f.name.startsWith('f4:')).map((f) => f.center[0]);
    check(`Of what two bevels left on top, it’s the edge of the ${k} one`, r.done === r.total && at.length > 0 && at.every((v) => near(v, x, 2)), told(r) + at);
  }
});

await test('an end in pieces', async () => {
  // A rod is let into a plate and stays a part of its own. Its end and the end of its pocket lie on each other, and are one face by their names.
  const whole = (id) => named({ queryType: 'SWEPT_BODY', operationId: [`${id}.opExtrude`], entityType: 'BODY' });
  const rod = [drawn('Fc', plane('Top'), [circle('c', 30, 15, 5)]), extrude('Fr', region('Fc'), 'NEW', ...deep(6))];
  const into = feature('booleanBodies', 'Fb', 'Pocket', choice('operationType', 'SUBTRACTION'), pick('tools', whole('Fr')), pick('targets', whole('Fe')), flag('keepTools', true));
  const post = [drawn('Fp', plane('Top'), [circle('p', 80, 15, 2)]), extrude('Fx', region('Fp'), 'NEW', choice('endBound', 'UP_TO_SURFACE'), pick('endBoundEntityFace', named(end('Fr', false))))];
  // A slot across the pocket leaves that in two, and the rod whole.
  const slot = [drawn('Ft', plane('Top'), box('t', 29, 0, 2, 30)), extrude('Fq', region('Ft'), 'REMOVE', choice('endBound', 'THROUGH_ALL'), flag('defaultScope', false), pick('booleanScope', whole('Fe')))];
  for (const [what, ...all] of [['the plate first', ...plate, ...rod, into], ['the rod first', ...rod, ...plate, into], ['with a slot', ...rod, ...plate, into, ...slot]]) {
    const r = await bring(...all, ...post);
    check(`What ends on a face in pieces ends level with it (${what})`, r.done === r.total && near(r.volumes[0], 24 * Math.PI), told(r) + JSON.stringify(r.features.at(-1)) + JSON.stringify((await list('faces_list')).filter((f) => /^f\d+:end/.test(f.key)).map((f) => [f.key, f.body])));
  }
});

await test('lengthened', async () => {
  // A slot 20 wide is made 24 wide later, which its floor is numbered by then. The sketch is kept from when that was a little to one side.
  const slot = (id, ...at) => [drawn(`${id}s`, named(end('Fe', false)), at.flatMap(([x, w], i) => box(`${id}${i}`, x, 10, w, 20))), extrude(id, region(`${id}s`), 'REMOVE', choice('endBound', 'THROUGH_ALL'), flag('oppositeDirection', true), flag('defaultScope', true))];
  const floor = { btType: 'BTMIndividualQuery-138', deterministicIds: ['JKB'] };
  // Which step that number is of is known by another thing of it.
  const side = drawn('Fa', named({ queryType: 'SWEPT_FACE', operationId: ['Fw.opExtrude'], entityType: 'FACE', disambiguationData: from(curve('Fws', 'Fw0.left')) }, 'JKC'), [circle('a', 0, 0, 1)]);
  const r = await bring(...plate, ...slot('Fc', [20, 20]), ...slot('Fw', [18, 2], [40, 2]), side, drawn('Fg', named(end('Fe', false)), [line('l', 29.8, 10, 0, 1, 12)], [held('MIDPOINT', text('localFirst', 'l.start'), pick('externalSecond', floor)), held('PERPENDICULAR', text('localFirst', 'l'), pick('externalSecond', floor))]));
  const l = r.features.at(-1).sketch?.entities[0];
  check('An edge that a later cut made longer is linked to as it is now', l && near(l.start[0], 30) && near(l.end[0], 30) && near(l.start[1], 10) && !/held where/.test(r.says), JSON.stringify(r.features.at(-1).sketch) + told(r));
});

await test('measured', async () => {
  const measure = (a, b, minmax = 'MINIMUM') => feature('assignVariable', 'Fv', 'gap', choice('mode', 'MEASURED'), choice('measurementMode', 'DISTANCE'), choice('minmax', minmax), choice('componentSelector', 'DISTANCE'), flag('measureFromAxis', false), text('name', 'gap'), pick('entityCouple', a, b));
  const rim = (k) => named({ queryType: 'INTERSECT', operationId: ['Fe.opExtrude'], entityType: 'EDGE', derivedFrom: [end('Fe', false), { queryType: 'SWEPT_FACE', operationId: ['Fe.opExtrude'], entityType: 'FACE', disambiguationData: from(curve('Fs', `r.${k}`)) }] }, `J${k === 'left' ? 'a' : 'b'}B`);
  const extra = drawn('Fo', plane('Top'), [circle('o', 0, 0, 4), circle('i', 0, 0, 7), line('m', -3, -4, 1, 0, 1)]);
  const gap = (r) => JSON.parse(r.text).parameters.find((p) => p.name === 'gap')?.value;
  let r = await bring(...plate, measure(rim('left'), rim('right')));
  check('What’s measured between two edges is the number it is now, and that’s said', near(gap(r), 60) && r.done === r.total && /doesn’t follow the model/.test(r.says), gap(r) + told(r));
  r = await bring(...plate, extra, measure(named(curve('Fo', 'o')), named(curve('Fo', 'i'))));
  check('Two circles round one middle are apart by their rims', near(gap(r), 3) && r.done === r.total, gap(r) + told(r));
  r = await bring(...plate, extra, measure(named(curve('Fo', 'm')), rim('right')));
  check('Short edges are measured to their ends', near(gap(r), Math.hypot(62, 4, 10)) && r.done === r.total, gap(r) + told(r));
  r = await bring(...plate, measure(rim('left'), rim('right'), 'MAXIMUM'));
  check('Any other measure is left out, and that’s said', gap(r) === undefined && r.done === r.total - 1 && /measured from the model/.test(r.says), gap(r) + told(r));
});

await test('nothing there', async () => {
  // What it was drawn on is gone in Onshape, and with it all that's made from it.
  const lost = { btType: 'BTMIndividualQuery-138', deterministicIds: [], queryString: '' }, more = [drawn('Fg', lost, box('g', 0, 0, 5, 5)), extrude('Fu', region('Fg'), 'NEW', ...deep(10))];
  states = { Fg: { featureStatus: 'ERROR' }, Fu: { featureStatus: 'ERROR' } };
  let r = await bring(...plate, ...more);
  check('A sketch without a plane that fails in Onshape too is nothing that’s missing', r.done === r.total && near(r.volume, 18000) && /Fg: has an error in Onshape/.test(r.says) && /Fu: has an error in Onshape/.test(r.says), told(r));
  states = undefined;
  r = await bring(...plate, ...more);
  check('but one that’s fine in Onshape is', r.done === r.total - 2, told(r));
});
kernel.end();
