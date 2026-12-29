// A box drawn in a Part Studio takes what can be seen, and leaves what lies behind the model, both ways it can be drawn.
// Usage: node scripts/smoke-boxes.mjs <url> <screenshot folder>
import { box, circle, open, rect, sketch } from './harness.mjs';

const t = await open('boxes');
const { check, page } = t;
const S = (f, ...a) => page.evaluate(f, ...a);
const add = (name, feature) => t.mutate('feature_add', { name, feature });
const view = async (name) => { await S((n) => { const c = window.schmishape.view.renderer.camera; c.animateTo({ rot: c.viewRot(n) }, 0); }, name); await t.settle(200); await t.fit(); };
const show = async (mode) => { await S((m) => { window.schmishape.view.renderer.displayMode = m; window.schmishape.view.renderer.invalidate(); }, mode); await t.settle(200); };
const drag = async (a, b) => { await page.mouse.move(...a); await page.mouse.down(); await page.mouse.move((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, { steps: 3 }); await page.mouse.move(...b, { steps: 3 }); await page.mouse.up(); await t.settle(200); };
/** A corner on either side of the model, well clear of it. */
const around = () => S(() => {
  const s = window.schmishape, m = s.mesh(), b = document.querySelector('[data-testid=viewport]').getBoundingClientRect(), xs = [], ys = [];
  for (let i = 0; i < m.positions.length; i += 3) { const p = s.view.renderer.camera.project([m.positions[i], m.positions[i + 1], m.positions[i + 2]]); xs.push(p[0] + b.left); ys.push(p[1] + b.top); }
  return [[Math.min(...xs) - 12, Math.min(...ys) - 12], [Math.max(...xs) + 12, Math.max(...ys) + 12]];
});
const got = () => S(() => { const s = window.schmishape.selection(); return [s.faces.length, s.edges.length]; });
const clear = async () => { await page.keyboard.press('Escape'); await t.settle(150); };
const whole = async (back = false) => { await clear(); const [a, b] = await around(); await drag(...(back ? [b, a] : [a, b])); return (await got()).join(); };
const say = async (name, want, back) => { const is = await whole(back); check(name, is === want, `${is} for ${want}`); };

console.log('A block');
await t.fresh();
await add('Block', box(60, 40, 30));
await t.settle(300);
await view('iso');
await say('at a slant a box takes the three faces and nine edges in sight', '3,9');
await t.shot('slant');
await say('and from right to left the same', '3,9', true);
await view('top');
await say('from the top it takes the top and its edges, not those right under them', '1,4');
await view('front');
await say('and from the front the front', '1,4');
await view('iso');
await S(() => { const c = window.schmishape.view.renderer.camera; c.orbit(37, -21, c.target); window.schmishape.view.renderer.invalidate(); });
await t.settle(200);
await say('turned by hand it’s still three and nine', '3,9');
{
  await view('iso');
  // The corner no one sees from here is behind the middle of the block.
  const corner = await S(() => { const c = window.schmishape.view.renderer.camera, b = c.back(), v = document.querySelector('[data-testid=viewport]').getBoundingClientRect(), p = c.project([b[0] > 0 ? 0 : 60, b[1] > 0 ? 0 : 40, b[2] > 0 ? 0 : 30]); return [p[0] + v.left, p[1] + v.top]; });
  await clear();
  await drag([corner[0] + 9, corner[1] + 9], [corner[0] - 9, corner[1] - 9]);
  const [, edges] = await got(), near = await S((q) => { const s = window.schmishape, m = s.mesh(), v = document.querySelector('[data-testid=viewport]').getBoundingClientRect(), at = (i) => { const p = s.view.renderer.camera.project([m.segments[i], m.segments[i + 1], m.segments[i + 2]]); return Math.hypot(p[0] + v.left - q[0], p[1] + v.top - q[1]) < 0.5; }; const hid = new Set(); for (let i = 0; i < m.segmentIds.length; i++) if (at(i * 6) || at(i * 6 + 3)) hid.add(m.segmentIds[i]); return s.selection().edges.filter((e) => hid.has(e)).length; }, corner);
  check('a small one over the corner behind takes none of the three edges that meet there', near === 0, `${near} of ${edges}`);
}
await show('translucent');
await say('seen through, all of it is taken', '6,12');
await show('wireframe');
await say('and as wires', '6,12');
await show('hidden-edges');
await say('with hidden edges shown, the edges all and the faces in sight', '3,12');
await show('shaded');
await clear();
await t.command('fillet');
{
  const [a, b] = await around();
  await drag(a, b);
  await t.settle(500);
  const n = await S(() => window.schmishape.dialogValues.edges?.length ?? 0);
  check('Fillet takes the nine in sight', n === 9, `${n}`);
  await t.shot('fillet');
  for (let i = 0; i < 3 && (await page.$('[data-testid=dialog]')); i++) { await page.keyboard.press('Escape'); await t.settle(250); }
}

console.log('One behind another');
await add('Behind', box(10, 10, 10, [25, 100, 10]));
await t.settle(300);
await view('front');
await say('a part behind another is left', '1,4');
{
  await clear();
  const [x, y] = await t.toScreen(30, 0, 5);
  await t.clickAt(x, y);
  await page.keyboard.press('y');
  await t.settle(300);
  const [a, b] = await S(() => { const c = window.schmishape.view.renderer.camera, v = document.querySelector('[data-testid=viewport]').getBoundingClientRect(); return [[20, 110, 25], [40, 100, 5]].map((p) => { const q = c.project(p); return [q[0] + v.left, q[1] + v.top]; }); });
  await clear(); await drag(a, b);
  const is = (await got()).join();
  check('until that one is hidden', is === '1,4', is);
  await t.shot('behind');
  await clear();
  await page.keyboard.down('Shift'); await page.keyboard.press('y'); await page.keyboard.up('Shift');
  await t.settle(200);
}

console.log('Round ones');
await t.fresh();
await add('Sketch 1', sketch([circle(1, 0, 0, 20)]));
await add('Extrude 1', { type: 'extrude', sketch: 1, start: 0, length: 40, mode: 'new_body' });
await t.settle(300);
await view('iso');
{
  const all = await S(() => { const s = window.schmishape.doc.solid; return [s.faces, s.edges]; });
  const is = (await whole()).split(',').map(Number);
  check('a cylinder’s side, its top and both rims', is[0] === all[0] - 1 && is[1] >= 2, `${is} of ${all}`);
}
await view('top');
{ const is = await whole(); check('from the top only the top and its rim, which is in two halves', is === '1,2', is); }

console.log('Sketches');
await t.fresh();
await add('Block', box(60, 40, 30));
await add('Near', sketch([...rect(1, 5, 5, 10, 10)], { origin: [0, 0, 40] }));
await add('Under', sketch([...rect(1, 30, 5, 10, 10)], { origin: [0, 0, -10] }));
await t.settle(400);
await view('top');
{
  await whole();
  const taken = await S(() => window.schmishape.selectedRegions?.()?.sketch ?? null), ids = await S(() => window.schmishape.doc.features.map((f) => [f.id, f.name]));
  await t.shot('sketches');
  check('a sketch over the block is taken', taken === ids.find((x) => x[1] === 'Near')?.[0], `${taken} ${JSON.stringify(ids)}`);
  await view('bottom');
  await whole();
  const other = await S(() => window.schmishape.selectedRegions?.()?.sketch ?? null);
  check('and from below the one under it', other === ids.find((x) => x[1] === 'Under')?.[0], `${other}`);
}

await t.done();
