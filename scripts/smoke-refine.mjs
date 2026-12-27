// Round edges stay round close by: once the view rests, what's in it is drawn from a finer mesh, and nothing else changes
// for it. Usage: node scripts/smoke-refine.mjs <url> <screenshot folder>
import { box, drawn, open } from './harness.mjs';

const t = await open('refine');
const { page, check, settle, wait } = t;

/** Waits until there's nothing finer to get for the view as it is, and tells how long that took. */
const refined = () => page.evaluate(() => new Promise((done, fail) => {
  const at = performance.now(), look = () => {
    const s = window.schmishape;
    if (s.view.refiner.settled && !s.busy()) return requestAnimationFrame(() => done(performance.now() - at));
    if (performance.now() - at > 60000) return fail(new Error('it goes on refining for a minute'));
    setTimeout(look, 10);
  };
  requestAnimationFrame(() => requestAnimationFrame(look));
}));
/** How a part is drawn: from which mesh, how many triangles, and how far its edges are off a circle round the z axis at `cx`, in pixels, where they're in view. */
const drawnAs = (part, radius, cx = 0) => page.evaluate((part, radius, cx) => {
  const s = window.schmishape, r = s.view.renderer, c = r.camera, m = s.mesh(), p = m.parts[part], f = r.fine.get(p.shape);
  const own = new Set(p.edges), seg = f ? f.data.segments : m.segments, ids = f ? f.data.segmentIds : m.segmentIds;
  let off = 0, seen = 0;
  for (let i = 0; i < ids.length; i++) {
    if (!f && !own.has(ids[i])) continue;
    const mid = [0, 1, 2].map((k) => (seg[i * 6 + k] + seg[i * 6 + 3 + k]) / 2);
    // Edges up and down aren't round.
    if (Math.abs(seg[i * 6 + 2] - seg[i * 6 + 5]) > 1e-3) continue;
    const [x, y] = c.project(mid);
    if (x < 0 || y < 0 || x > c.width || y > c.height) continue;
    seen++;
    off = Math.max(off, Math.abs(Math.hypot(mid[0] - cx, mid[1]) - radius) / c.worldPerPixel * r.dpr);
  }
  return { fine: !!f, level: f?.level ?? null, triangles: f ? f.data.indices.length / 3 : null, off, seen, shape: p.shape };
}, part, radius, cx);
const asked = () => page.evaluate(() => window.schmishape.view.refiner.asked);
/** How often one part was asked for. */
await page.evaluate(() => { const v = window.schmishape.view.refiner, ask = v.ask; window.askedFor = []; v.ask = function (shape, level) { window.askedFor.push(shape); return ask.call(this, shape, level); }; });
const askedOf = (part) => page.evaluate((i) => { const { shape } = window.schmishape.mesh().parts[i]; return window.askedFor.filter((s) => s === shape).length; }, part);
const zoom = async (x, y, notches) => {
  await page.mouse.move(x, y);
  for (let i = 0; i < Math.abs(notches); i++) { await page.mouse.wheel({ deltaY: notches > 0 ? -300 : 300 }); await wait(16); }
};
/** What nothing here may change. */
const model = () => page.evaluate(async () => {
  const s = window.schmishape, m = s.mesh(), bits = new Uint32Array(m.positions.buffer);
  let sum = 0;
  for (const b of bits) sum = (Math.imul(sum, 31) + b) | 0;
  return { sum, corners: bits.length, volume: s.doc.solid.volume, bodies: (await s.engine.call('bodies_list')).text };
});

console.log('close to a rim');
// The view from afar first, as the first part is seen from close by until the view is fitted to it.
await page.evaluate(() => { const r = window.schmishape.view.renderer; r.camera.halfH = 400; r.invalidate(); });
await t.mutate('feature_add', { name: 'Pin', feature: { type: 'solid', shape: 'cylinder', radius: 20, height: 30, at: { origin: [0, 0, 0] }, mode: 'new_body' } });
await t.mutate('feature_add', { name: 'Block', feature: box(30, 30, 30, [60, -15, 0]) });
await t.mutate('feature_add', { name: 'Post', feature: { type: 'solid', shape: 'cylinder', radius: 8, height: 40, at: { origin: [0, 60, 0] }, mode: 'new_body' } });
await settle(300);
await t.fit();
await refined();
await page.evaluate(() => { for (const s of [...window.schmishape.view.renderer.fine.keys()]) window.schmishape.view.renderer.setFine(s, null); });
const before = await model(), far = await asked();
const rim = await t.toScreen(20 * Math.cos(-1), 20 * Math.sin(-1), 30), top = await t.toScreen(0, 0, 30);
await t.clickAt(...top);
await page.waitForFunction(() => window.schmishape.selection().faces.length === 1, { timeout: 15000 }).catch(() => {});
const chosen = await page.evaluate(() => JSON.stringify(window.schmishape.selection()));
check('the top is selected', JSON.parse(chosen).faces.length === 1, chosen);
// What it looked like before there were finer meshes: the same view, while a button is held down.
await page.mouse.move(...rim);
await page.mouse.down({ button: 'middle' });
// In one go, as on a busy computer the wheel's turns come so far apart that the view rests in between.
await page.evaluate((x, y) => { const b = document.querySelector('[data-testid=viewport]').getBoundingClientRect(), r = window.schmishape.view.renderer; r.camera.zoomAt(1 / 75, x - b.left, y - b.top); r.invalidate(); }, ...rim);
await wait(500);
const coarse = await drawnAs(0, 20);
await t.shot('before');
check('nothing is asked for while a button is held down', (await asked()) === far && !coarse.fine);
check('and the rim shows its corners', coarse.off > 2, `${coarse.off.toFixed(2)} px off`);
const pickAt = (x, y) => page.evaluate((x, y) => { const b = document.querySelector('[data-testid=viewport]').getBoundingClientRect(); return window.schmishape.view.renderer.pick(x - b.left, y - b.top); }, x, y);
const rimAt = await t.toScreen(20 * Math.cos(-1), 20 * Math.sin(-1), 30), inside = await t.toScreen(19.9 * Math.cos(-1), 19.9 * Math.sin(-1), 30), side = await t.toScreen(20 * Math.cos(-1), 20 * Math.sin(-1), 29.8);
const picked = [await pickAt(...rimAt), await pickAt(...inside), await pickAt(...side)];
await page.mouse.up({ button: 'middle' });
const took = await refined();
const fine = await drawnAs(0, 20);
await t.shot('after');
check('once it’s let go the rim is within half a pixel', fine.fine && fine.seen > 0 && fine.off <= 0.5, `${fine.off.toFixed(3)} px off after ${Math.round(took)} ms, ${fine.triangles} triangles`);
check('only the part in view was asked for', (await asked()) === far + 1 && !(await drawnAs(2, 8)).fine, `${(await asked()) - far}`);
check('the selection is the same', (await page.evaluate(() => JSON.stringify(window.schmishape.selection()))) === chosen);
const again = [await pickAt(...rimAt), await pickAt(...inside), await pickAt(...side)];
check('the rim, the top and the side are still picked as what they are', JSON.stringify(again) === JSON.stringify(picked) && picked[0]?.kind === 'edge' && picked[1]?.kind === 'face' && picked[2]?.kind === 'face' && picked[1].id !== picked[2].id, JSON.stringify(again));
await page.mouse.move(...inside);
await drawn(page);
const lit = await page.evaluate(() => { const m = window.schmishape.view.renderer.mesh, f = window.schmishape.selection().faces[0]; return m.faceStates.data[f]; });
check('and the selected face is still lit', lit === 2, lit);

console.log('what goes by the mesh');
const after = await model();
check('the model’s own mesh, volume and bodies are as they were', JSON.stringify(after) === JSON.stringify(before), after.volume);
check('its own mesh is said to be the same by the engine too', await page.evaluate(async () => (await window.schmishape.engine.mesh(null)) === window.schmishape.mesh()));

console.log('out and in again');
// Others that come into view on the way may well be.
let n = await askedOf(0);
await zoom(...rim, -9);
await refined();
check('zooming out doesn’t ask for it again', (await askedOf(0)) === n, n);
await zoom(...rim, 9);
await drawn(page);
const back = await drawnAs(0, 20);
check('back again it’s fine at once', back.fine && back.off <= 0.5, `${back.off.toFixed(3)} px`);
await refined();
check('and it isn’t asked for again', (await askedOf(0)) === n, (await askedOf(0)) - n);
await zoom(...rim, 6);
await refined();
const closer = await drawnAs(0, 20);
check('closer still it gets finer', closer.level > fine.level && closer.off <= 0.5, `level ${fine.level} and then ${closer.level}, ${closer.off.toFixed(3)} px off, ${closer.triangles} triangles`);

console.log('as far in as it goes');
// How long a level would take is left out here, or a busy computer would stop before the finest.
await page.evaluate(() => { const v = window.schmishape.view.refiner, needs = v.needs; v.needs = function (...a) { return { ...needs.apply(this, a), ms: 0 }; }; });
await page.evaluate(() => { const r = window.schmishape.view.renderer; r.camera.target = [20 * Math.cos(-1), 20 * Math.sin(-1), 30]; r.camera.halfH = 1e-3; r.invalidate(); });
const long = await refined(), end = await drawnAs(0, 20);
await page.evaluate(() => { delete window.schmishape.view.refiner.needs; });
check('it stops at the finest there is', end.level === 8 && end.triangles < 150000, `level ${end.level}, ${end.triangles} triangles after ${Math.round(long)} ms`);
await page.mouse.wheel({ deltaY: -10 });
n = await asked();
await refined();
check('and doesn’t ask over and over', (await asked()) === n);

console.log('an edit');
await t.fit();
await page.evaluate(() => { const r = window.schmishape.view.renderer; r.camera.target = [0, 68, 40]; r.camera.halfH = 1; r.invalidate(); });
await refined();
const post = await drawnAs(2, 8, 0);
const old = await drawnAs(0, 20);
check('two parts have finer meshes', post.fine && old.fine);
n = await asked();
const pin = await page.evaluate(() => window.schmishape.doc.features[0].id);
// The part's own mesh takes its place at once, as it's drawn between the edit and the next finer one.
await page.evaluate((id) => { const s = window.schmishape, r = s.view.renderer; r.camera.target = [25, 0, 30]; r.camera.halfH = 1; r.invalidate(); return s.mutate('feature_edit', { id, feature: { type: 'solid', shape: 'cylinder', radius: 25, height: 30, at: { origin: [0, 0, 0] }, mode: 'new_body' } }); }, pin);
const [now, kept] = [await page.evaluate(() => window.schmishape.mesh().parts.map((p) => p.shape)), await drawnAs(2, 8, 0)];
check('the part that changed goes by another name, and the others keep theirs', now[0] !== old.shape && now[2] === post.shape, now.join(' '));
check('so one that didn’t change stays fine', kept.fine);
await refined();
const edited = await drawnAs(0, 25);
check('the changed one gets its own finer mesh, at its new size', edited.fine && edited.off <= 0.5 && (await page.evaluate(() => window.schmishape.doc.solid.volume)) > before.volume, `${edited.off.toFixed(3)} px`);
const drawnShapes = await page.evaluate(() => { const r = window.schmishape.view.renderer, m = r.mesh; return [...m.finer.pieces.keys()]; });
check('and nothing of the old one is drawn', drawnShapes.join() === '0,2', drawnShapes);

console.log('cut open');
await page.evaluate(() => { const r = window.schmishape.view.renderer; r.camera.target = [25, 0, 20]; r.section = { normal: [0, 0, 1], offset: 20 }; r.invalidate(); });
await refined();
const cut = await page.evaluate(() => { const r = window.schmishape.view.renderer, m = r.mesh; const b = r.gl.getParameter(r.gl.ARRAY_BUFFER_BINDING); return { parts: m.cut.parts.length, lines: m.cut.lines.count, b: !!b }; });
check('the cut goes by the finer mesh too', cut.lines > 400, `${cut.lines} pieces of outline`);
await t.shot('cut');
await page.evaluate(() => { const r = window.schmishape.view.renderer; r.section = null; r.invalidate(); });

console.log('a dialog');
await page.evaluate(() => { const r = window.schmishape.view.renderer; r.camera.target = [0, -25, 30]; r.camera.halfH = 0.02; r.invalidate(); });
n = await asked();
await page.evaluate(() => window.schmishape.startFeature('fillet'));
await settle(600);
check('nothing is asked for while one is open', (await asked()) === n, (await asked()) - n);
await t.shot('dialog');
await page.keyboard.press('Escape');
await settle(300);
await refined();
check('and it goes on once it’s closed', (await asked()) > n);
await t.done();
