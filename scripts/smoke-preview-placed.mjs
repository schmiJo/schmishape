// Preview other values: planes and sketches go where the values put them, a sketch's own sizes follow, only the new state
// is drawn, and closing it leaves everything where it was.
// Usage: node scripts/smoke-preview-placed.mjs [url] [screenshot dir]
import { circle, open, sketch } from './harness.mjs';

const t = await open('preview-placed');
const { page, check, near, settle, shot, wait } = t;
const run = async (name, args = {}) => {
  const r = await page.evaluate((n, a) => window.schmishape.runTool(n, a), name, args), text = r.content.map((c) => c.text ?? '').join('\n');
  if (r.isError) check(`${name} goes through`, false, text.slice(0, 400));
  return text;
};
// What the view is given to draw while other values are tried.
await page.evaluate(() => {
  const r = window.schmishape.view.renderer, was = r.setOtherPlaced;
  r.setOtherPlaced = function (planes, segments) { window.__placed = planes && { planes: planes.map((p) => ({ id: p.id, y: p.origin[1] })), lines: [...segments] }; return was.call(this, planes, segments); };
});
/** The circles drawn as sketches, by how far along Y they lie, with their radius. */
const seen = () => page.evaluate(() => {
  const r = window.schmishape.view.renderer, p = window.__placed, rings = {};
  for (let i = 0; p && i < p.lines.length; i += 3) { const y = Math.round(p.lines[i + 1] * 1000) / 1000 + 0; rings[y] = Math.max(rings[y] ?? 0, Math.hypot(p.lines[i], p.lines[i + 2])); }
  return { drawn: r.previewing, planes: (p?.planes ?? []).map((x) => x.y).filter((y) => Math.abs(y) > 1e-6).sort((a, b) => a - b), rings, ys: Object.keys(rings).map(Number).sort((a, b) => a - b), mesh: r.other?.now?.data?.max ?? null, min: r.other?.now?.data?.min ?? null };
});
const own = () => page.evaluate(() => { const s = window.schmishape, r = s.view.renderer; return JSON.stringify([r.planes, r.sketchLines?.count, s.doc.env, s.doc.planes, s.mesh().max, s.mesh().min, r.camera.target, r.camera.rot, r.camera.halfH]); });
const text = () => page.evaluate(() => { const s = window.schmishape; return s.tabs.tabs().filter((x) => x.kind === 'part-studio').map((x) => s.tabs.tabDocumentText(x.id)).join(); });
const type = async (name, value) => {
  await page.$eval(`[aria-label="Value to try for ${name}"]`, (e) => { e.focus(); e.select(); });
  await page.keyboard.type(value);
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => !window.schmishape.preview.unfinished(), { timeout: 120000 });
  await wait(350);
};
const like = (a, b) => a.length === b.length && a.every((x, i) => near(x, b[i], 1e-3));

console.log('planes and sketches alone');
await run('parameter_set', { name: 'y', value: 20 });
await run('parameter_set', { name: 'd', value: 16 });
const sized = sketch([circle(1, 0, 0, 8)], { on_plane: 2 });
sized.sketch.constraints = [{ id: 1, type: 'coincident', a: '1.center', b: 'origin' }, { id: 2, type: 'diameter', of: 1, value: 'd' }];
await run('feature_add', { name: 'Sketch 1', feature: sketch([circle(1, 0, 0, 12)], { origin: [0, 0, 0], z: [0, -1, 0], x: [1, 0, 0] }) });
await run('feature_add', { name: 'Plane 1', feature: { type: 'plane', plane_type: 'offset', plane: 'front', distance: 'y' } });
await run('feature_add', { name: 'Sketch 2', feature: sized });
await run('feature_add', { name: 'Plane 2', feature: { type: 'plane', plane_type: 'offset', plane: 2, distance: 'y' } });
await run('feature_add', { name: 'Sketch 3', feature: sketch([circle(1, 0, 0, 6)], { on_plane: 4 }) });
await settle(400);
let before = await own();
const words = await text();
await page.evaluate(() => { window.schmishape.preview.openPreview('y'); window.schmishape.preview.addRow('d'); });
await wait(300);
check('at the values there are nothing is drawn otherwise', !(await seen()).drawn);
await type('y', '35');
let s = await seen();
const side = Math.sign(s.planes[0]);
check('with no part at all, the planes move', s.drawn && like(s.planes.map(Math.abs).sort((a, b) => a - b), [35, 70]), JSON.stringify(s.planes));
check('and the sketches on them, while the first one stays', like(s.ys.map(Math.abs).sort((a, b) => a - b), [0, 35, 70]), JSON.stringify(s.rings));
await type('d', '30');
s = await seen();
check('a size in a sketch follows as well', near(s.rings[side * 35], 15, 0.05), JSON.stringify(s.rings));
await shot('sketches');
await page.evaluate(() => window.schmishape.preview.closePreview());
await settle(300);
check('closing it puts all of it back', !(await seen()).drawn && (await own()) === before, `${before}\n  ${await own()}`);

console.log('really changing it');
/** The largest circle of the second sketch as the part shows it. */
const ring = () => page.evaluate(() => { const s = window.schmishape, l = s.view.renderer.sketchLines; return { count: l?.count ?? 0, drawn: window.__lines }; });
await page.evaluate(() => {
  const r = window.schmishape.view.renderer, was = r.setSketchLines;
  r.setSketchLines = function (l) { const rings = {}; for (let i = 0; i < l.length; i += 3) { const y = Math.round(Math.abs(l[i + 1])); rings[y] = Math.max(rings[y] ?? 0, Math.hypot(l[i], l[i + 2])); } window.__lines = rings; return was.call(this, l); };
});
await run('parameter_set', { name: 'd', value: 24 });
await settle(400);
check('a sketch’s lines follow a variable once it’s set, as its area does', near((await ring()).drawn?.[20] ?? 0, 12, 0.05), JSON.stringify(await ring()));
await run('parameter_set', { name: 'd', value: 16 });
await settle(400);

console.log('with a part');
await run('feature_add', { name: 'Loft 1', feature: { type: 'loft', sections: [1, 3, 5], mode: 'new_body' } });
await settle(400);
await page.evaluate(() => window.schmishape.setSketchesHidden?.(false));
before = await own();
const parts = await text();
await page.evaluate(() => window.schmishape.preview.openPreview('y'));
await type('y', '30');
s = await seen();
const reach = (x) => Math.max(Math.abs(x.mesh?.[1] ?? 0), Math.abs(x.min?.[1] ?? 0));
check('the part and its planes go together', near(reach(s), 60, 0.05) && like(s.planes.map(Math.abs).sort((a, b) => a - b), [30, 60]), JSON.stringify([s.mesh, s.min, s.planes]));
await shot('longer');
await type('y', '10');
s = await seen();
check('a shorter one is drawn alone, without the old one round it', near(reach(s), 20, 0.05) && await page.evaluate(() => Object.keys(window.schmishape.view.renderer.other).join() === 'now'), JSON.stringify([s.mesh, s.min]));
await shot('shorter');
check('nothing of the document has changed', (await text()) === parts && parts !== words);
await page.evaluate(() => window.schmishape.preview.closePreview());
await settle(300);
check('and closing it puts all of it back', !(await seen()).drawn && (await own()) === before);

console.log('letters');
// A capital's height goes from one point to the other, which is the variable's.
const words2 = { format: 'coreshape-sketch', version: 1, entities: [{ id: 1, type: 'point', at: [0, 0] }, { id: 2, type: 'point', at: [0, 16] }], texts: [{ id: 3, at: 1, up: 2, text: 'H', font: 'sans' }],
  constraints: [{ id: 1, type: 'coincident', a: '1', b: 'origin' }, { id: 2, type: 'vertical', a: '1', b: '2' }, { id: 3, type: 'distance', a: '1', b: '2', value: 'd' }] };
await t.fresh();
await run('parameter_set', { name: 'd', value: 16 });
await run('feature_add', { name: 'Words', feature: { type: 'constrained_sketch', plane: { origin: [0, 0, 0] }, sketch: words2 } });
await settle(400);
const tall = () => page.evaluate(() => { const l = window.__placed?.lines ?? []; let most = 0; for (let i = 0; i < l.length; i += 3) most = Math.max(most, l[i + 1]); return most; });
await page.evaluate(() => window.schmishape.preview.openPreview('d'));
await type('d', '40');
check('a text’s letters are as large as the values make them', near(await tall(), 40, 0.02), String(await tall()));
await shot('letters');
await type('d', '8');
check('and as small', near(await tall(), 8, 0.02), String(await tall()));
await page.evaluate(() => window.schmishape.preview.closePreview());
await settle(300);
check('closed, they’re as they were', !(await seen()).drawn && near(await page.evaluate(() => Math.max(...window.schmishape.sketchRegions().values().next().value.flatMap((r) => r.points.map((p) => p[1])))), 16, 0.02));
await t.done();
