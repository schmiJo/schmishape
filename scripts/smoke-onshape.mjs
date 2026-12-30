// A Part Studio brought over from Onshape: its sketches, dimensions, variables and features, and what's said about the rest.
// The answer is written here in the form Onshape's API gives. Usage: node scripts/smoke-onshape.mjs <url> <screenshot folder>
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { open } from './harness.mjs';

const t = await open('onshape');
const { check, near, page } = t;

const string = (parameterId, value) => ({ btType: 'BTMParameterString-149', parameterId, value });
const amount = (parameterId, expression) => ({ btType: 'BTMParameterQuantity-147', parameterId, expression });
const choice = (parameterId, value) => ({ btType: 'BTMParameterEnum-145', parameterId, value });
const flag = (parameterId, value) => ({ btType: 'BTMParameterBoolean-144', parameterId, value });
const pick = (parameterId, ...queries) => ({ btType: 'BTMParameterQueryList-148', parameterId, queries });
const region = (featureId) => ({ btType: 'BTMIndividualSketchRegionQuery-140', featureId, queryString: `query = qSketchRegion(id + "${featureId}", true);` });
const plane = (name) => ({ btType: 'BTMIndividualQuery-138', queryString: `query=qCompressed(1.0,"%B5$QueryM4Sa$entityTypeBa$EntityTypeS4$FACESb$historyTypeS8$CREATIONSb$operationIdB2$IdA1S${name.length}.7$${name}planeOpS9$queryTypeS5$DUMMY",id);` });
const short = (id) => ({ btType: 'BTMIndividualQuery-138', deterministicIds: [id] });
const feature = (featureType, featureId, name, ...parameters) => ({ btType: 'BTMFeature-134', featureType, featureId, name, parameters });
const held = (constraintType, ...parameters) => ({ btType: 'BTMSketchConstraint-2', constraintType, parameters });
const line = (id, x, y, dx, dy, length, more = {}) => ({ btType: 'BTMSketchCurveSegment-155', entityId: id, startPointId: `${id}.start`, endPointId: `${id}.end`, startParam: 0, endParam: length, geometry: { btType: 'BTCurveGeometryLine-117', pntX: x, pntY: y, dirX: dx, dirY: dy }, ...more });
const circle = (id, x, y, radius) => ({ btType: 'BTMSketchCurve-4', entityId: id, centerId: `${id}.center`, geometry: { btType: 'BTCurveGeometryCircle-115', radius, xCenter: x, yCenter: y, xDir: 1 } });
const drawn = (featureId, name, on, entities, constraints) => ({ btType: 'BTMSketch-151', featureType: 'newSketch', featureId, name, parameters: [pick('sketchPlane', plane(on))], entities, constraints });
const join = (a, b) => held('COINCIDENT', string('localFirst', a), string('localSecond', b));

// Drawn 50 by 30, as it was before the width became 60: the dimensions are what count.
const answer = {
  btType: 'BTFeatureListResponse-2457',
  features: [
    feature('assignVariable', 'Fv', '#width = 60 mm', choice('mode', 'ASSIGNED'), choice('variableType', 'LENGTH'), string('name', 'width'), amount('lengthValue', '60 mm')),
    drawn('Fs', 'Outline', 'Top',
      [line('r.bottom', 0, 0, 1, 0, 0.05), line('r.right', 0.05, 0, 0, 1, 0.03), line('r.top', 0.05, 0.03, -1, 0, 0.05), line('r.left', 0, 0.03, 0, -1, 0.03)],
      [join('r.bottom.end', 'r.right.start'), join('r.right.end', 'r.top.start'), join('r.top.end', 'r.left.start'), join('r.left.end', 'r.bottom.start'),
        held('HORIZONTAL', string('localFirst', 'r.bottom')), held('PARALLEL', string('localFirst', 'r.bottom'), string('localSecond', 'r.top')),
        held('VERTICAL', string('localFirst', 'r.left')), held('PARALLEL', string('localFirst', 'r.left'), string('localSecond', 'r.right')),
        held('COINCIDENT', string('localFirst', 'r.bottom.start'), pick('externalSecond', short('IB'))),
        held('LENGTH', string('localFirst', 'r.bottom'), amount('length', '#width')),
        held('DISTANCE', string('localFirst', 'r.bottom'), string('localSecond', 'r.top'), choice('direction', 'MINIMUM'), amount('length', '#width / 2')),
        held('OFFSET', string('localFirst', 'r.bottom'), string('localSecond', 'r.top'))]),
    feature('extrude', 'Fe', 'Plate', choice('bodyType', 'SOLID'), choice('operationType', 'NEW'), pick('entities', region('Fs')), choice('endBound', 'BLIND'), amount('depth', '0.5 in')),
    drawn('Fh', 'Bore', 'Top', [circle('c', 0.02, 0.015, 0.004)],
      [held('DIAMETER', string('localFirst', 'c'), amount('length', '8 mm')),
        held('DISTANCE', string('localFirst', 'c.center'), pick('externalSecond', short('JEC')), choice('direction', 'MINIMUM'), amount('length', '#width/3')),
        held('DISTANCE', string('localFirst', 'c.center'), pick('externalSecond', short('JCC')), choice('direction', 'MINIMUM'), amount('length', '15 mm'))]),
    feature('extrude', 'Fc', 'Drill', choice('bodyType', 'SOLID'), choice('operationType', 'REMOVE'), pick('entities', region('Fh')), choice('endBound', 'THROUGH_ALL'), flag('defaultScope', true)),
    feature('fillet', 'Ff', 'Round', pick('entities', short('JXX')), amount('radius', '2 mm')),
    feature('loft', 'Fl', 'Horn'),
  ],
};

// Nothing may go to Onshape from here, whatever the panel does.
const went = [];
page.on('request', (r) => { if (/onshape\.com/i.test(new URL(r.url()).host)) went.push(r.url()); });

console.log('The panel');
await page.click('[data-testid=file-menu]');
await page.$eval('.app-menu [data-command="import.onshape"]', (e) => e.click());
await t.settle(300);
await page.type('[data-testid=onshape-address]', 'https://cad.onshape.com/documents/d1a2/w/b3c4/e/e5f6?renderMode=0');
check('An address gives the ids the API Explorer asks for', (await page.$$eval('[data-testid=onshape-ids] code', (l) => l.map((e) => e.textContent).join(' '))) === 'd1a2 w b3c4 e5f6');
check('In a browser there are no fields for keys', (await page.$('[data-testid=onshape-keys-form], [data-testid=onshape-calls]')) === null);
const address = (v) => page.$eval('[data-testid=onshape-address]', (e, v) => { e.value = v; e.dispatchEvent(new InputEvent('input', { bubbles: true })); }, v).then(() => page.$eval('[data-testid=onshape-panel]', (e) => ({ says: e.textContent, ids: !!e.querySelector('[data-testid=onshape-ids]') })));
let at = await address('https://cad.onshape.com/documents/d1a2/w/b3c4');
check('A document’s address isn’t enough for the API Explorer, and it says so', !at.ids && /Open the Part Studio’s tab first/.test(at.says));
at = await address('https://cad.onshape.com.example.org/documents/d1a2/w/b3c4/e/e5f6');
check('One that only looks like Onshape’s is refused', !at.ids && /isn’t the address/.test(at.says));
at = await address('https://my-company.onshape.com/documents/d1a2/v/b3c4/e/e5f6');
check('A company’s own address is as good', at.ids);
/** How often an import showed something else by itself, or left the panel open. */
let moved = 0;
const paste = async (text) => {
  await page.$eval('[data-testid=onshape-text]', (e, v) => { e.value = v; e.dispatchEvent(new InputEvent('input', { bubbles: true })); }, text);
  const at = await page.evaluate(() => window.schmishape.tabs.activeTabId());
  await page.$eval('[data-testid=onshape-import]', (e) => e.click());
  await page.waitForFunction(() => ['done', 'failed'].includes(document.querySelector('[data-testid=onshape-job]')?.dataset.state), { timeout: 60000 });
  if (at !== (await page.evaluate(() => window.schmishape.tabs.activeTabId())) || (await page.$('[data-testid=onshape-panel]'))) moved++;
  // It's opened when that's asked for, and what's to check is in the panel.
  if (await page.$('[data-testid=onshape-job-open]')) await page.$eval('[data-testid=onshape-job-open]', (e) => e.click());
  else await page.$eval('[data-testid=onshape-job-details]', (e) => e.click());
  await t.settle(700);
  if (!(await page.$('[data-testid=onshape-panel]'))) {
    await page.click('[data-testid=file-menu]');
    await page.$eval('.app-menu [data-command="import.onshape"]', (e) => e.click());
  }
  await page.waitForSelector('[data-testid=onshape-result]');
  return page.$eval('[data-testid=onshape-result]', (e) => e.textContent);
};
check('Something else is refused, saying what it has to be', /no feature list/.test(await paste('{"name": "x"}')));

console.log('A Part Studio');
const said = await paste(JSON.stringify(answer));
await t.fit();
await t.shot('imported');
let s = await t.state();
const hole = Math.PI * 16;
check('Every feature is built', s.steps.filter((x) => x.state === 'failed' || x.error).length === 0, s.steps.map((x) => `${x.name} ${x.state}${x.error ? ` ${x.error}` : ''}`).join(', '));
check('The part is the size its dimensions say, not the size it was drawn', near(s.volume, (60 * 30 - hole) * 12.7), s.volume.toFixed(2));
check('It says how much came over, not counting what’s suppressed', /5 of 7 features/.test(said), said.slice(-420));
check('It names the feature and the constraint that didn’t', /Horn.*left out/.test(said) && /offset/.test(said));
check('A fillet whose edges can’t be matched is kept, suppressed', s.features.some((f) => f.name === 'Round' && f.suppressed && f.radius === 2) && /Round.*pick them again/.test(said));
await t.mutate('parameter_set', { name: 'width', value: 90 });
await t.settle(500);
s = await t.state();
check('Changing the variable changes the part', near(s.volume, (90 * 45 - hole) * 12.7), s.volume.toFixed(2));

console.log('Chamfers with two distances');
// An edge as Onshape names it: the one an extrude's end makes with the side swept from a line.
const packed = (v) => (typeof v === 'number' ? `D${v}` : Array.isArray(v) ? `A${v.length.toString(16)}${v.map(packed).join('')}` : typeof v === 'object' ? `M${Object.keys(v).length.toString(16)}${Object.entries(v).map(([k, x]) => packed(k) + packed(x)).join('')}` : `S${v.length.toString(16)}$${v}`);
const edge = (curve) => ({ btType: 'BTMIndividualQuery-138', queryString: `query=qCompressed(1.0,"%${packed({ queryType: 'CAP_EDGE', capType: 'END', operationId: ['Fe'], disambiguationData: [{ originals: [{ operationId: ['Fs'], sketchEntityId: curve }] }] })}",id);` });
const chamfered = (...parameters) => JSON.stringify({ ...answer, features: [...answer.features.slice(0, 3), feature('chamfer', 'Fk', 'Bevel', flag('tangentPropagation', true), ...parameters)] });
// What the chamfer takes off the top and off the two long sides, as areas.
const taken = () => page.evaluate(async () => {
  const faces = JSON.parse((await window.schmishape.engine.call('faces_list')).text), all = (k, way) => faces.filter((f) => (f.normal?.[k] ?? 0) * way > 0.999).reduce((n, f) => n + f.area, 0);
  return { top: 60 * 30 - all(2, 1), front: 60 * 12.7 - all(1, -1), back: 60 * 12.7 - all(1, 1) };
});
const bring = async (...parameters) => {
  await t.fresh();
  // It's still open with what came before.
  await page.click('[data-testid=onshape-panel] [aria-label^=Close]');
  await page.click('[data-testid=file-menu]');
  await page.$eval('.app-menu [data-command="import.onshape"]', (e) => e.click());
  await t.settle(300);
  const says = await paste(chamfered(...parameters)), now = await t.state();
  return { says, made: now.features.find((f) => f.name === 'Bevel'), bad: now.steps.filter((x) => x.state === 'failed' || x.error).map((x) => x.error), took: await taken() };
};
const two = [choice('chamferType', 'TWO_OFFSETS'), amount('width1', '2 mm'), amount('width2', '5 mm')];
let c = await bring(pick('entities', edge('r.bottom')), ...two);
check('Both distances come over, on the edge it was on', !c.bad.length && c.made?.distance === 2 && c.made.distance2 === 5 && !c.made.flip && !c.made.suppressed, JSON.stringify(c));
check('and take that much off its two sides', near(c.took.top, 2 * 60) && near(c.took.front, 5 * 60) && Math.abs(c.took.back) < 1e-6, JSON.stringify(c.took));
check('It says that which side is first has to be checked', /Bevel.*which side/.test(c.says) && !/equal chamfer/.test(c.says), c.says.slice(-300));
c = await bring(pick('entities', edge('r.bottom')), ...two, flag('oppositeDirection', true));
check('The other direction in Onshape swaps the sides', !c.bad.length && near(c.took.top, 5 * 60) && near(c.took.front, 2 * 60), JSON.stringify(c));
c = await bring(pick('entities', edge('r.bottom'), edge('r.top')), ...two, pick('directionOverrides', edge('r.top')));
check('and an edge that overrides it is swapped alone', !c.bad.length && near(c.took.top, 7 * 60) && near(c.took.front, 5 * 60) && near(c.took.back, 2 * 60), JSON.stringify(c));
c = await bring(pick('entities', edge('r.bottom')), choice('chamferType', 'OFFSET_ANGLE'), amount('width', '2 mm'), amount('angle', '60 deg'));
check('A distance and an angle come to two distances', !c.bad.length && near(c.took.top, 2 * 60) && near(c.took.front, 2 * Math.sqrt(3) * 60) && /right angle/.test(c.says), JSON.stringify(c));
c = await bring(pick('entities', short('JXX')), ...two, flag('oppositeDirection', true), pick('directionOverrides', short('JXY')));
check('One whose edges can’t be matched keeps its distances, suppressed', c.made?.suppressed && c.made.distance === 2 && c.made.distance2 === 5 && c.made.flip === true && !('flipped' in c.made), JSON.stringify(c.made));
c = await bring(pick('entities', edge('r.bottom')), choice('chamferType', 'EQUAL_OFFSETS'), amount('width', '3 mm'));
check('An equal one is as it was', !c.bad.length && c.made?.distance === 3 && !('distance2' in c.made) && !/Bevel/.test(c.says), JSON.stringify(c));

console.log('A spline through points');
await t.fresh();
await page.click('[data-testid=onshape-panel] [aria-label^=Close]');
await page.click('[data-testid=file-menu]');
await page.$eval('.app-menu [data-command="import.onshape"]', (e) => e.click());
await t.settle(300);
const Q = [[0, 0], [10, 8], [22, -3], [35, 5]];
await paste(JSON.stringify({ ...answer, features: [drawn('Fp', 'Wave', 'Top', [{ btType: 'BTMSketchCurveSegment-155', entityId: 'w', startPointId: 'w.start', endPointId: 'w.end', startParam: 0, endParam: 1, geometry: { btType: 'BTCurveGeometryInterpolatedSpline-116', interpolationPoints: Q.flat().map((v) => v / 1000) } }], [])] }));
const wave = await page.evaluate(() => JSON.parse(window.schmishape.documentText()).features.find((f) => f.name === 'Wave')?.sketch.entities[0]);
check('It stays on them here too', wave?.through_at?.length === 4 && near(wave.points[3][0], 35), JSON.stringify(wave));

console.log('A closed spline through points');
await page.click('[data-testid=onshape-panel] [aria-label^=Close]');
await page.click('[data-testid=file-menu]');
await page.$eval('.app-menu [data-command="import.onshape"]', (e) => e.click());
await t.settle(300);
const O = [[0, 0], [10, 8], [22, -3], [12, -14]], shut = (pts, id) => ({ btType: 'BTMSketchCurveSegment-155', entityId: id, startPointId: `${id}.start`, endPointId: `${id}.end`, startParam: 0, endParam: 1, geometry: { btType: 'BTCurveGeometryInterpolatedSpline-116', isPeriodic: true, interpolationPoints: pts.flat().map((v) => v / 1000) } });
await paste(JSON.stringify({ ...answer, features: [drawn('Fo', 'Ring', 'Top', [shut(O, 'a'), shut([...O, O[0]].map(([x, y]) => [x + 40, y]), 'b')], [])] }));
const rings = await page.evaluate(() => JSON.parse(window.schmishape.documentText()).features.find((f) => f.name === 'Ring')?.sketch.entities);
check('It’s closed on them here, whether or not the first comes again at the end', rings?.length === 2 && rings.every((e) => e.type === 'spline' && e.closed === true && e.through_at.length === 4 && e.points.length === 7), JSON.stringify(rings));

// As Onshape's API gave it: two rectangles in one sketch, of which the extrude took one, and a fillet on one of its edges.
console.log('One of two rectangles');
const again = async (text) => {
  await t.fresh();
  await page.click('[data-testid=onshape-panel] [aria-label^=Close]');
  await page.click('[data-testid=file-menu]');
  await page.$eval('.app-menu [data-command="import.onshape"]', (e) => e.click());
  await t.settle(300);
  return { says: await paste(text), now: await t.state() };
};
const real = readFileSync(new URL('./onshape-answers/one-of-two-rectangles.json', import.meta.url), 'utf8');
const wide = 64.31183777749538, deep = 37.83923014998436, rounded = wide * (deep * 25 - (1 - Math.PI / 4) * 9);
let box = await again(real);
await t.fit();
await t.shot('one-of-two');
check('Everything is built, with nothing to say about it', /3 of 3 features/.test(box.says) && !/couldn’t|left out|not carried|check it/.test(box.says) && !box.now.steps.some((x) => x.state === 'failed' || x.error), box.says.slice(-400) + JSON.stringify(box.now.steps));
check('The extrude takes only the rectangle picked in Onshape, and the fillet its edge', near(box.now.volume, rounded), `${box.now.volume} for ${rounded}`);
const where = await page.evaluate(async () => JSON.parse((await window.schmishape.engine.call('edges_list')).text));
check('It’s the edge at the top of the side that was rounded', where.filter((e) => e.midpoint && Math.abs(e.midpoint[2] - 25) < 1e-6 && Math.abs(e.midpoint[1] + 45.0532925576) < 1e-6).length === 1, JSON.stringify(where.map((e) => e.midpoint)));
// The other one: Onshape names an area by the lines around it and the way each is walked.
const other = JSON.parse(real);
other.features[1].parameters.find((p) => p.parameterId === 'entities').queries[0].queryString = `query=qCompressed(1.0,"%${packed({ queryType: 'IMPRINT', operationId: [`${other.features[0].featureId}.imprint`], disambiguationData: [{ disambiguationType: 'TOPOLOGY', entities: ['bottom', 'right', 'top', 'left'].map((k) => [{ derivedFrom: { sketchEntityId: `H6kDCoLHWh2E.${k}` } }, k === 'bottom' || k === 'right' ? 1 : -1]) }] })}",id);`;
other.features.pop();
box = await again(JSON.stringify(other));
const higher = 59.34877321124075 * (46.33495211601257 - 13.728880323469642) * 25;
check('The other rectangle is found with a line on top of its side too', near(box.now.volume, higher) && !/whole sketch/.test(box.says), `${box.now.volume} for ${higher} ${box.says.slice(-300)}`);
const stray = 'hlLnFyffLTro';
other.features[0].entities = other.features[0].entities.filter((e) => e.entityId !== stray);
other.features[0].constraints = other.features[0].constraints.filter((c) => !JSON.stringify(c).includes(stray));
box = await again(JSON.stringify(other));
check('And the other rectangle where that’s the one', near(box.now.volume, higher) && !/whole sketch/.test(box.says), `${box.now.volume} ${box.says.slice(-300)}`);

// Parts told apart by the order of their ids: a sketch has the name of what's made of it, and one feature isn't built.
const { countOf, countedParts, cutPieces } = await import('../src/onshape/ids.ts');
const NEW = choice('operationType', 'NEW');
const there = JSON.stringify({ features: [feature('newSketch', 'a', 'Case'), feature('extrude', 'b', 'Case', NEW), feature('extrude', 'c', 'Rib', choice('operationType', 'ADD')), feature('circularPattern', 'd', 'Teeth', NEW, choice('patternType', 'FEATURE')), feature('extrude', 'e', 'Lid', NEW), feature('extrude', 'f', 'Wires', NEW)] });
const brought = JSON.stringify({ features: [{ id: 1, type: 'constrained_sketch', name: 'Case' }, { id: 2, type: 'extrude', name: 'Case' }, { id: 3, type: 'extrude', name: 'Lid', suppressed: true }, { id: 4, type: 'extrude', name: 'Wires' }] });
const tellings = (ids, known = {}, by = {}) => ids.map((id) => { const m = countedParts(there, brought, ids, known, by).get(id); return m ? `${m.name} ${m.here} ${m.all.length}` : '-'; }).join();
check('A part’s id is a count and a number', ['JHD', 'RwBH', 'SwBDB', 'x', 'J'].map((id) => { const c = countOf(id); return c ? `${c.made}.${c.nth}` : '-'; }).join() === '7.0,112.1,112.16,-,-', JSON.stringify(countOf('SwBDB')));
check('Which feature made each is told by their order', tellings(['RwBH', 'JHD', 'RCBD', 'RwBD']) === 'Wires f4 2,Case f2 1,Lid null 1,Wires f4 2', tellings(['RwBH', 'JHD', 'RCBD', 'RwBD']));
check('And not where there are fewer', tellings(['JHD', 'RwBD']) === '-,-', tellings(['JHD', 'RwBD']));
check('But next to one that’s known it is', tellings(['JHD', 'RwBD'], { RCBD: 'f9' }, { RCBD: 'e' }) === 'Case f2 1,Wires f4 1', tellings(['JHD', 'RwBD'], {}, { RCBD: 'e' }));
const cutToo = (after) => { const doc = JSON.parse(there); doc.features.splice(after, 0, feature('extrude', 'g', 'Letters', choice('operationType', 'REMOVE'))); return JSON.stringify(doc); };
check('With a cut between them it’s a guess', !countedParts(cutToo(6), brought, ['JHD', 'RCBD', 'RwBD'], {}, {}).get('RwBD')?.sure && countedParts(there, brought, ['JHD', 'RCBD', 'RwBD'], {}, {}).get('RwBD')?.sure === true);
check('What a cut makes pieces of counts from the cut', countedParts(cutToo(6), brought, ['RxBD', 'RxBH'], {}, { RwBD: 'f' }).get('RxBD')?.name === 'Letters');
check('Ids that go against the order tell nothing', tellings(['JHD', 'RwBD'], {}, { JHD: 'f', RwBD: 'b' }) === '-,-');
const label = (bodies = ['f2']) => JSON.stringify({ features: [{ id: 2, type: 'extrude', mode: 'new_body' }, { id: 4, type: 'extrude', mode: 'remove', bodies }] });
const inPieces = (m, there, text = label()) => cutPieces(text, { name: '', sure: false, all: ['a', 'b', 'c'], ...m }, there)?.join() ?? '-';
check('What a cut leaves of a part is the part and the pieces named after the cut', inPieces({ here: 'f4', split: true }, ['f1', 'f2', 'f4', 'f4.2']) === 'f2,f4,f4.2');
check('And so if the ids were taken for the part’s own', inPieces({ here: 'f2', split: false }, ['f1', 'f2', 'f4', 'f4.2']) === 'f2,f4,f4.2');
check('Not with another number of pieces, a cut through several parts, or where it’s certain that they’re its own', [inPieces({ here: 'f4', split: true }, ['f2', 'f4']), inPieces({ here: 'f4', split: true }, ['f1', 'f2', 'f4', 'f4.2'], label(['f1', 'f2'])), inPieces({ here: 'f2', split: false, sure: true }, ['f2', 'f4', 'f4.2'])].join() === '-,-,-');

// Each rule on a small Part Studio of its own, straight in the kernel.
console.log('The rules, one by one');
const rules = spawnSync(process.execPath, ['--no-warnings', '--experimental-transform-types', fileURLToPath(new URL('./onshape-rules.mjs', import.meta.url))], { encoding: 'utf8', timeout: 120_000 });
const outcomes = rules.stdout.split('\n').filter((l) => l.startsWith('{')).map((l) => JSON.parse(l));
for (const r of outcomes) check(r.name, r.ok, r.info);
check('All the rules were tried', rules.status === 0 && outcomes.length >= 20, `${outcomes.length} ${rules.status} ${rules.stderr.slice(-600)}`);

check('No import went to another tab by itself, and the panel was out of the way', moved === 0, `${moved}`);

check('Nothing was sent to Onshape', went.length === 0, went.join());
await t.done();
