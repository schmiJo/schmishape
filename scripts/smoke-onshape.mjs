// A Part Studio brought over from Onshape: its sketches, dimensions, variables and features, and what's said about the rest.
// The answer is written here in the form Onshape's API gives. Usage: node scripts/smoke-onshape.mjs <url> <screenshot folder>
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

console.log('The panel');
await page.click('[data-testid=file-menu]');
await page.$eval('.app-menu [data-command="import.onshape"]', (e) => e.click());
await t.settle(300);
await page.type('[data-testid=onshape-address]', 'https://cad.onshape.com/documents/d1a2/w/b3c4/e/e5f6?renderMode=0');
check('An address gives the ids the API Explorer asks for', (await page.$$eval('[data-testid=onshape-ids] code', (l) => l.map((e) => e.textContent).join(' '))) === 'd1a2 w b3c4 e5f6');
const paste = async (text) => {
  await page.$eval('[data-testid=onshape-text]', (e, v) => { e.value = v; e.dispatchEvent(new InputEvent('input', { bubbles: true })); }, text);
  await page.$eval('[data-testid=onshape-import]', (e) => e.click());
  await page.waitForSelector('[data-testid=onshape-result]');
  await t.settle(700);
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
check('It says how much came over', /6 of 7 features/.test(said), said.slice(-420));
check('It names the feature and the constraint that didn’t', /Horn.*left out/.test(said) && /offset/.test(said));
check('A fillet whose edges can’t be matched is kept, suppressed', s.features.some((f) => f.name === 'Round' && f.suppressed && f.radius === 2) && /Round.*pick them again/.test(said));
await t.mutate('parameter_set', { name: 'width', value: 90 });
await t.settle(500);
s = await t.state();
check('Changing the variable changes the part', near(s.volume, (90 * 45 - hole) * 12.7), s.volume.toFixed(2));

await t.done();
