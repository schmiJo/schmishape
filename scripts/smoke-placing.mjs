// Putting parts down in an assembly with the mouse: what's picked in Insert follows the pointer, goes exactly onto the
// connectors of what's there, and is left there by a click. The clicks are rough ones: a few pixels off, with a slip.
// Usage: node scripts/smoke-placing.mjs [url] [screenshot dir]
import { box, circle, open, sketch } from './harness.mjs';

const t = await open('placing');
const { page, check, settle, shot, wait } = t;
const does = async (name, args = {}) => {
  const r = await page.evaluate((n, a) => window.schmishape.runTool(n, a), name, args);
  await settle(100);
  if (r.isError) check(`${name} works`, false, r.content.map((c) => c.text ?? '').join('\n').slice(0, 300));
};
const cylinder = (radius, height, origin, mode = 'new_body') => ({ type: 'solid', shape: 'cylinder', radius, height, at: { origin }, mode, ...(mode === 'new_body' ? {} : { bodies: ['f1'] }) });
const state = () => page.evaluate(() => {
  const s = window.schmishape, d = s.assembly.asm(), now = s.placing.placingNow();
  return {
    instances: d.instances.map((i) => ({ id: i.id, tab: i.tab, ...i.pose })), mates: d.mates, subs: d.subs ?? [], undo: s.assembly.asmCanUndo(), failed: [...s.assembly.mateFailures()],
    now, on: !!s.placing.placing(), ghost: s.view.renderer.carrying, selected: s.assembly.selectedInstances(), said: document.querySelector('.hint, [data-testid=hint]')?.textContent ?? '',
  };
});
const spin = (q, v) => { const [x, y, z, w] = q, c = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], u = [x, y, z], k = c(u, v).map((n, i) => n + w * v[i]), m = c(u, k); return v.map((n, i) => n + 2 * m[i]); };
/** Where a point of a part is, and how a direction of it looks. */
const at = (i, v) => spin(i.q, v).map((n, k) => n + i.p[k]);
const same = (a, b, by = 1e-9) => a.every((v, k) => Math.abs(v - b[k]) <= by);
const say = (v) => JSON.stringify(v, (_, x) => (typeof x === 'number' ? Number(x.toFixed(6)) : x));
const to = async (x, y) => { await page.mouse.move(x, y, { steps: 3 }); await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r))))); };
/** As a hand does it: near what's meant, and slipping while the button's down. */
const rough = async (p, dx = 6, dy = -5, slip = 5) => {
  const [x, y] = await t.toScreen(...p);
  await to(x + dx, y + dy);
  const before = await state();
  await page.mouse.down();
  await page.mouse.move(x + dx + slip, y + dy + 1, { steps: 2 });
  await page.mouse.up();
  await settle(150);
  return before;
};
const over = async (p, dx = 6, dy = -5) => { const [x, y] = await t.toScreen(...p); await to(x + dx, y + dy); return state(); };
const row = async (studio, body) => {
  const h = await page.evaluateHandle((n, b) => { const g = [...document.querySelectorAll('.insert-group')].find((x) => x.querySelector('.studio').textContent.trim() === n); return b ? g?.querySelector('.part') : g?.querySelector('.studio'); }, studio, !!body);
  const r = await h.asElement().boundingBox();
  await page.mouse.click(r.x + 40, r.y + r.height / 2);
  await page.waitForFunction(() => window.schmishape.placing.placing(), { timeout: 8000 });
  await settle(100);
};
const undo = async () => { await page.keyboard.down('Control'); await page.keyboard.press('z'); await page.keyboard.up('Control'); await settle(200); };
const insert = async () => { await page.keyboard.press('i'); await page.waitForSelector('[data-testid=insert-dialog] .insert-row', { timeout: 8000 }); await page.waitForFunction(() => window.schmishape.assembly.insertRows()?.some((r) => r.name === 'Pair')); await settle(100); };

await does('feature_add', { name: 'Slab', feature: box(80, 60, 10) });
await does('feature_add', { name: 'Holes', feature: { type: 'hole', plane: 'f1:end', points: [[20, 15], [60, 45]], diameter: 6.6, end: 'through_all' } });
await does('tab_rename', { tab: 't1', name: 'Plate' });
await does('tab_new', { kind: 'part-studio', name: 'Bolt' });
await does('feature_add', { feature: cylinder(3, 20, [0, 0, 0]) });
await does('feature_add', { feature: cylinder(6, 4, [0, 0, 20], 'add') });
await does('tab_new', { kind: 'part-studio', name: 'Pin' });
await does('feature_add', { feature: cylinder(3, 30, [50, 0, 0]) });
await does('tab_new', { kind: 'part-studio', name: 'Block' });
await does('feature_add', { feature: box(12, 8, 5, [30, 30, 0]) });
await does('tab_new', { kind: 'assembly', name: 'Pair' });
for (const tab of ['Block', 'Pin']) await does('instance_add', { tab });
await does('tab_new', { kind: 'assembly', name: 'Asm' });
await does('instance_add', { tab: 'Plate' });
let s = await state();
const plate = s.instances[0].id;
await does('instance_edit', { instance: plate, fixed: true });
await page.evaluate(() => { const r = window.schmishape.view.renderer; r.camera.fitBox([-60, -60, -20], [140, 120, 40], 0, r.camera.viewRot('iso')); r.invalidate(); });
await settle(200);

console.log('Following the pointer');
await insert();
await row('Bolt', true);
s = await state();
check('picking a part puts nothing in yet', s.instances.length === 1 && s.on && !s.ghost.at, say(s.ghost));
check('the list names each Part Studio', await page.$$eval('.insert-row.studio .feature-name', (r) => r.length > 4 && r.every((x) => x.getBoundingClientRect().width > 0 && x.getBoundingClientRect().bottom <= x.parentElement.getBoundingClientRect().bottom)));
check('and its row shows it’s the one', await page.$$eval('.insert-row.on', (r) => r.length === 1));
s = await over([110, -20, 0], 0, 0);
check('it’s under the pointer, standing on the ground by its head’s underside', s.ghost?.at && same(at(s.now.pose, [0, 0, 20]), [110, -20, 0], 0.4) && same(spin(s.now.pose.q, [0, 0, 1]), [0, 0, 1]), say(s.now));
const first = s.now.pose.p;
s = await over([-30, 90, 0], 0, 0);
check('and follows it', same(at(s.now.pose, [0, 0, 20]), [-30, 90, 0], 0.4) && s.now.pose.p[0] !== first[0], say(s.now));
check('nothing changed meanwhile', s.instances.length === 1 && !s.now.onto);

console.log('In a hole');
s = await over([20, 15, 10], 5, -4);
check('over a hole it shows where it goes before the click', s.now.onto?.instance === plate && s.ghost.at.lit, say(s.now));
await shot('hole');
let was = await rough([20, 15, 10]);
s = await state();
let one = s.instances[1];
check('a rough click puts it exactly in', s.instances.length === 2 && same(at(one, [0, 0, 20]), [20, 15, 10]) && same(spin(one.q, [0, 0, 1]), [0, 0, 1]), say(one));
check('just where it was shown', same(one.p, was.now.pose.p) && same(one.q, was.now.pose.q));
check('with no mate', s.mates.length === 0);
check('it’s selected, and the next one waits', s.selected.join() === one.id && s.on && !s.ghost.at);
await wait(20);
was = await rough([60, 45, 10], -7, 4);
s = await state();
check('the next click puts in another', s.instances.length === 3 && same(at(s.instances[2], [0, 0, 20]), [60, 45, 10]), say(s.instances[2]));
await undo();
check('one undo takes one back', (await state()).instances.length === 2);
await undo();
s = await state();
check('and the next the other', s.instances.length === 1 && s.on);
{
  const [x, y] = await t.toScreen(60, 45, 10);
  await to(x + 4, y + 3);
  await page.mouse.click(x + 4, y + 3, { count: 2, delay: 30 });
  await settle(200);
  check('a double click leaves only one', (await state()).instances.length === 2);
  await undo();
}

console.log('Other ways of holding it');
s = await over([20, 15, 10], 5, -4);
await page.keyboard.press('a');
await settle(80);
s = await state();
check('A flips it', same(at(s.now.pose, [0, 0, 20]), [20, 15, 10]) && same(spin(s.now.pose.q, [0, 0, 1]), [0, 0, -1]), say(s.now));
await page.keyboard.press('a');
const straight = (await state()).now.pose;
await page.keyboard.press('q');
await settle(80);
s = await state();
check('Q turns it by a quarter', Math.abs(spin(s.now.pose.q, [1, 0, 0]).reduce((n, v, k) => n + v * spin(straight.q, [1, 0, 0])[k], 0)) < 1e-9 && same(at(s.now.pose, [0, 0, 20]), [20, 15, 10]), say(s.now));
for (let i = 0; i < 3; i++) await page.keyboard.press('q');
const seen = new Set();
for (let i = 0; i < s.now.holds; i++) { await page.keyboard.press('Tab'); await settle(40); s = await state(); seen.add([0, 20, 24].find((z) => same(at(s.now.pose, [0, 0, z]), [20, 15, 10]))); }
check('Tab holds it by its other faces in turn', seen.has(0) && seen.has(20) && seen.has(24), say([...seen]));
await page.keyboard.press('Escape');
await settle(100);
s = await state();
check('Esc stops it, and the dialog stays', !s.on && !s.ghost && !!(await page.$('[data-testid=insert-dialog]')) && s.instances.length === 1);

console.log('On faces and edges');
await row('Block', true);
const under = [36, 34, 0];
await rough([40, 30, 10]);
s = await state();
check('near the middle of a face it goes exactly there', same(at(s.instances[1], under), [40, 30, 10]), say(s.instances[1]));
await undo();
was = await over([40, 13, 10], 0, 0);
check('elsewhere on it, it lies on it right under the pointer', !was.now.onto && Math.abs(at(was.now.pose, under)[2] - 10) < 1e-9 && same(at(was.now.pose, under), [40, 13, 10], 0.4), say(was.now));
await rough([40, 0, 10], 3, 0, 2);
s = await state();
check('on an edge it goes to a connector of it', [[40, 0, 10], [40, 0, 5]].some((p) => same(at(s.instances[1], under), p)), say(s.instances[1]));
await undo();
await rough([80, 0, 10], -6, -4);
s = await state();
check('and near a corner to the corner', same(at(s.instances[1], under), [80, 0, 10]), say(s.instances[1]));
await undo();
await page.keyboard.press('Enter');
await settle(300);
s = await state();
check('Enter puts it where it is in its own Part Studio', s.instances.length === 2 && same(s.instances[1].p, [0, 0, 0]) && s.on, say(s.instances));
await undo();

console.log('A pin');
await row('Pin', true);
await rough([20, 15, 10]);
s = await state();
check('goes into a hole as far as its end, level with the face and the right way up', same(at(s.instances[1], [50, 0, 30]), [20, 15, 10]) && same(at(s.instances[1], [50, 0, 0]), [20, 15, -20]), say(s.instances[1]));
await undo();

console.log('With a mate, only when asked');
check('which isn’t ticked by itself', !(await page.$eval('[data-testid=placing-fasten]', (e) => e.checked)));
await row('Bolt', true);
await (await page.$('[data-testid=placing-fasten]')).click();
was = await over([20, 15, 10]);
await shot('fasten');
await rough([20, 15, 10]);
s = await state();
one = s.instances[1];
check('ticked, a click where it snaps fastens it', s.mates.length === 1 && s.mates[0].type === 'fastened' && s.mates[0].a === one.id && s.mates[0].b === plate && !s.failed.length, say([s.mates, s.failed]));
check('and it’s where it was shown', same(one.p, was.now.pose.p, 1e-9) && same(one.q, was.now.pose.q, 1e-9), say([one, was.now]));
await undo();
s = await state();
check('one undo takes both back', s.instances.length === 1 && !s.mates.length);
await rough([110, -20, 0], 0, 0);
s = await state();
check('in the open it has none all the same', s.instances.length === 2 && !s.mates.length);
await undo();
await (await page.$('[data-testid=placing-fasten]')).click();

console.log('A subassembly');
await row('Pair');
await rough([40, 30, 10]);
s = await state();
check('goes in whole, by what it stands on', s.subs.length === 1 && s.instances.length === 3 && s.instances.slice(1).every((i) => same(i.p, s.instances[1].p) && same(i.q, s.instances[1].q)) && same(at(s.instances[1], under), [40, 30, 10]), say(s.instances));
await shot('subassembly');
await undo();
s = await state();
check('and out in one step', s.instances.length === 1 && !s.subs.length);

console.log('Leaving off');
await over([40, 30, 10]);
{ const b = await (await page.$('[data-testid=insert-dialog] header')).boundingBox(); await page.mouse.move(b.x + 80, b.y + 8); }
await settle(80);
check('away from the view it isn’t shown', !(await state()).ghost?.at);
await over([40, 30, 10]);
await page.keyboard.press('Escape');
await settle(60);
await page.keyboard.press('Escape');
await settle(100);
s = await state();
check('Esc twice closes the dialog too, with nothing left behind', !s.on && !s.ghost && !(await page.$('[data-testid=insert-dialog]')) && s.instances.length === 1);
await rough([40, 30, 10], 15, 3, 1);
check('then a click selects as before', (await state()).selected.join() === plate && (await state()).instances.length === 1);

console.log('A large part');
await does('tab_new', { kind: 'part-studio', name: 'Grille' });
await does('feature_add', { feature: sketch(Array.from({ length: 225 }, (_, i) => circle(i + 1, (i % 15) * 8, Math.floor(i / 15) * 8, 3))) });
await does('feature_add', { feature: { type: 'extrude', sketch: 1, length: 4, mode: 'new_body' } });
await settle(500);
await does('tab_open', { tab: 'Asm' });
await settle(300);
await page.evaluate(() => { const r = window.schmishape.view.renderer; r.camera.fitBox([-60, -60, -20], [140, 120, 40], 0, r.camera.viewRot('iso')); r.invalidate(); });
await insert();
await row('Grille');
await over([110, -20, 0]);
const cost = await page.evaluate(async () => {
  const s = window.schmishape, r = s.view.renderer, proto = Object.getPrototypeOf(r), { makeMesh, drawPick } = proto;
  let made = 0, picks = 0;
  proto.makeMesh = function (...a) { made++; return makeMesh.apply(this, a); };
  proto.drawPick = function (...a) { picks++; return drawPick.apply(this, a); };
  const mesh = s.mesh(), times = [];
  for (let i = 0; i < 60; i++) {
    const from = performance.now();
    s.placing.placingHover(null, 300 + i * 5, 700, false);
    times.push(performance.now() - from);
    await new Promise(requestAnimationFrame);
    r.pick(300 + i * 5, 700);
  }
  Object.assign(proto, { makeMesh, drawPick });
  times.sort((a, b) => a - b);
  return { triangles: r.carrying.triangles, made, picks, same: mesh === s.mesh(), median: times[30], worst: times[59] };
});
check('moving it makes no mesh anew and leaves what can be picked alone', cost.triangles > 10000 && cost.made === 0 && cost.picks <= 1 && cost.same, say(cost));
check('and takes next to no time', cost.median < 2, say(cost));
await rough([110, -20, 0], 0, 0);
s = await state();
check('it goes down like any other', s.instances.length > 1 && s.instances.slice(1).every((i) => i.tab === s.instances[1].tab));
await undo();
check('and out in one step, however many parts', (await state()).instances.length === 1);
await t.done();
