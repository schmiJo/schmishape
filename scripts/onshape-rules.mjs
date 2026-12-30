// The rules by which a Part Studio comes over from Onshape, each on a small made-up one, straight in the native kernel.
// smoke-onshape.mjs runs it and counts what it says: one line of JSON for each check.
// Usage: node --experimental-transform-types scripts/onshape-rules.mjs
import { registerHooks } from 'node:module';
import { nativeKernel } from './kernel-sides.mjs';
registerHooks({ resolve(s, c, n) { try { return n(s, c); } catch (e) { if (s.startsWith('.')) return n(`${s}.ts`, c); throw e; } } });
const { convertStudio } = await import('../src/onshape/convert.ts');
const { countSteps } = await import('../src/onshape/steps.ts');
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
const call = async (name, args) => { try { return { ok: true, text: await kernel.call(name, args) }; } catch (e) { return { ok: false, text: e.message }; } };
const list = async (what) => JSON.parse((await call(what, {})).text);
const bring = async (...features) => {
  await call('document_new', {});
  const made = await convertStudio(JSON.stringify({ btType: 'BTFeatureListResponse-2457', features }), call);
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
kernel.end();
