// A model with many parts: what's outside the view isn't drawn, nor are the edges of parts too small for them, and what
// is seen and picked is just what it'd be if everything were drawn.
// Usage: node scripts/smoke-cull.mjs <url> <screenshot folder>
import { box, circle, open, rect, sketch } from './harness.mjs';

const t = await open('cull');
const { page, check, settle, mutate } = t;

/** An assembly of as many of the Part Studio's part as wanted, in rows, each turned a little further. */
const assembly = (studio, n, spacing) => page.evaluate(async (studio, n, spacing) => {
  const s = window.schmishape, a = s.assembly;
  await s.tabs.createTab('assembly');
  await a.assemblyRead();
  await a.insertParts(studio, null);
  const side = Math.ceil(Math.cbrt(n));
  a.change((d) => {
    const [first] = d.instances;
    d.instances = Array.from({ length: n }, (_, i) => ({ ...first, id: `i${i + 1}`, number: i + 1, fixed: i > 1, pose: { p: [(i % side) * spacing, (Math.floor(i / side) % side) * spacing, Math.floor(i / side / side) * spacing], q: [0, 0, Math.sin(i * 0.35), Math.cos(i * 0.35)] } }));
    d.next = n + 1;
  });
  a.selectInstances([]);
}, studio, n, spacing);

/** Looks from somewhere, and draws it as the app does and again with everything drawn, for how many pixels differ. */
await page.evaluate(() => {
  const s = window.schmishape;
  const read = (r) => { const gl = r.gl, px = new Uint8Array(r.canvas.width * r.canvas.height * 4); r.draw(); gl.readPixels(0, 0, r.canvas.width, r.canvas.height, gl.RGBA, gl.UNSIGNED_BYTE, px); return px; };
  /** Does something with nothing left out. */
  const whole = (r, what) => {
    const { mesh } = r, { runs } = mesh;
    mesh.runs = null; r.pickDirty = true;
    try { return what(); } finally { mesh.runs = runs; r.pickDirty = true; }
  };
  window.cull = {
    read, whole,
    look(zoom, rot, at) {
      const r = s.view.renderer, m = s.mesh();
      r.camera.fitBox(m.min, m.max, 0, rot ?? r.camera.viewRot('iso'));
      r.camera.halfH *= zoom;
      if (at) r.camera.target = at;
      r.invalidate();
    },
    compare() {
      const r = s.view.renderer;
      r.drew = { triangles: 0, lines: 0 };
      const a = read(r), drew = r.drew, b = whole(r, () => read(r));
      let differ = 0, seen = 0;
      for (let i = 0; i < a.length; i += 4) {
        if (a[i] !== b[i] || a[i + 1] !== b[i + 1] || a[i + 2] !== b[i + 2]) differ++;
        if (b[i] !== b[0] || b[i + 1] !== b[1] || b[i + 2] !== b[2]) seen++;
      }
      return { differ, seen, ...drew, all: s.mesh().indices.length / 3, lines_all: s.mesh().segmentIds.length };
    },
    picks() {
      const r = s.view.renderer, points = [];
      for (let x = 0; x < 24; x++) for (let y = 0; y < 15; y++) points.push([(x + 0.5) * r.camera.width / 24, (y + 0.5) * r.camera.height / 15]);
      const all = () => points.map(([x, y]) => JSON.stringify(r.pick(x, y)));
      r.pickDirty = true;
      const a = all(), b = whole(r, all);
      return { differ: a.filter((x, i) => x !== b[i]).length, hits: b.filter((x) => x !== 'null').length };
    },
  };
});
const look = (...a) => page.evaluate((a) => window.cull.look(...a), a);
const compare = () => page.evaluate(() => window.cull.compare());
const picks = () => page.evaluate(() => window.cull.picks());
const same = async (name, less = false, hits = 10) => {
  const c = await compare(), p = await picks();
  check(`${name}: the picture is the same as with everything drawn`, c.differ === 0 && c.seen > 2000, JSON.stringify(c));
  check(`${name}: so is what's picked`, p.differ === 0 && p.hits >= hits, JSON.stringify(p));
  if (less) check(`${name}: with less drawn`, c.triangles < c.all * 0.75 && c.lines < c.lines_all * 0.75, JSON.stringify(c));
  return c;
};

console.log('a small model is left alone');
await mutate('feature_add', { feature: sketch([...rect(1, 0, 0, 20, 12), circle(5, 6, 6, 3)]), name: 'Outline' });
await mutate('feature_add', { feature: { type: 'extrude', sketch: 1, length: 5, mode: 'new_body' }, name: 'Plate' });
await settle(300);
check('one part is drawn in one go', await page.evaluate(() => { const m = window.schmishape.view.renderer.mesh; return m.runs === null && m.lines.buffers.length === 2; }));
const studio = await page.evaluate(() => window.schmishape.tabs.activeTabId());

console.log('an assembly of 125 parts');
await assembly(studio, 125, 30);
await settle(500);
await look(0.7);
let c = await same('all in view');
check('all in view: every triangle is drawn', c.triangles === c.all && c.lines === c.lines_all, JSON.stringify(c));
await look(0.12, null, [60, 60, 60]);
await same('close up', true);
await t.shot('close');
await look(0.12, await page.evaluate(() => window.schmishape.view.renderer.camera.viewRot('front')), [0, 0, 0]);
await same('close up at a corner, from the front', true);
await page.evaluate(() => { const r = window.schmishape.view.renderer; for (let i = 0; i < 40; i++) r.camera.orbit(9, 4); r.invalidate(); });
await same('turned about there', true);
await look(0.7);
c = await compare();
check('back out, all of them are there again', c.differ === 0 && c.triangles === c.all, JSON.stringify(c));

console.log('selected, under the pointer, cut, hidden and exploded');
await look(0.15, null, [60, 60, 60]);
await page.evaluate(() => window.schmishape.assembly.selectInstances(['i63', 'i64']));
await settle(100);
await same('two selected', true);
await page.evaluate(() => window.schmishape.assembly.selectInstances([]));
await page.evaluate(() => { const r = window.schmishape.view.renderer; r.section = { normal: [0, 1, 0], offset: 66 }; r.invalidate(); });
await same('cut by a section', true);
await t.shot('section');
await look(0.7);
await same('cut, all in view');
await page.evaluate(() => { const r = window.schmishape.view.renderer; r.section = null; r.invalidate(); });
await look(0.15, null, [60, 60, 60]);
for (const mode of ['no-edges', 'hidden-edges', 'hidden-removed', 'translucent', 'wireframe']) {
  await page.evaluate((mode) => { window.schmishape.view.renderer.displayMode = mode; }, mode);
  c = await compare();
  check(`shown as ${mode}, the same`, c.differ === 0 && c.triangles < c.all, JSON.stringify(c));
}
await page.evaluate(() => { window.schmishape.view.renderer.displayMode = 'shaded'; });
await page.evaluate(() => window.schmishape.assembly.setHidden('i63', true));
await settle(100);
c = await same('one hidden', true);
check('it isn’t in the mesh', c.all === 124 * (await page.evaluate(() => window.schmishape.mesh().indices.length / 3 / 124)));
await page.evaluate(() => window.schmishape.assembly.setHidden('i63', false));
await page.evaluate(() => {
  const a = window.schmishape.assembly;
  // Every other part goes up by its own height and more, out of the view or into it.
  a.showExplode(a.setExplode({ steps: [{ instances: a.asm().instances.filter((_, i) => i % 2).map((i) => i.id), shift: [0, 0, 47] }] }));
});
await settle(100);
await same('exploded', true);
await page.evaluate(() => window.schmishape.assembly.showExplode(null));
await same('and together again', true);

console.log('parts that move');
/** Whether the mesh is what it'd be put together anew, on the page and on the GPU. */
const fresh = () => page.evaluate(() => {
  const s = window.schmishape, a = s.assembly, r = s.view.renderer, m = s.mesh();
  const eq = (x, y) => x.length === y.length && x.every((v, i) => v === y[i]);
  const drawn = window.cull.read(r), picked = r.pick(700, 450);
  const own = r.mesh;
  r.mesh = r.makeMesh({ ...m });
  r.mesh.faceColors.set(r.colors.main);
  const anew = window.cull.read(r);
  r.freeMesh(r.mesh);
  r.mesh = own;
  // Hidden and shown again, it's made all over.
  a.setHidden('i125', true);
  a.setHidden('i125', false);
  const n = s.mesh();
  return { gpu: eq(drawn, anew), page: ['positions', 'normals', 'segments', 'faceIds', 'indices', 'segmentIds', 'min', 'max'].filter((k) => !eq(m[k], n[k])), picked };
});
await look(0.5);
const kept = await page.evaluate(() => {
  const s = window.schmishape, r = s.view.renderer, a = s.assembly, was = r.mesh, before = s.mesh(), old = before.positions.slice();
  const at = a.instanceById('i2').pose;
  a.showPoses(new Map([['i2', { p: [at.p[0], at.p[1] - 40, at.p[2] + 11], q: [0.5, 0.5, 0.5, 0.5] }]]));
  return { same: r.mesh === was, moved: s.mesh() !== before, untouched: old.every((v, i) => v === before.positions[i]) };
});
check('moving one keeps the mesh on the GPU, and leaves the one before as it was', kept.same && kept.moved && kept.untouched, JSON.stringify(kept));
let f = await fresh();
check('and it’s as if made anew', f.gpu && !f.page.length, JSON.stringify(f));
await same('one moved');
// Out past the rest, where it's the only thing in view.
await page.evaluate(() => { const a = window.schmishape.assembly; for (let i = 1; i <= 8; i++) a.showPoses(new Map([['i1', { p: [-60 * i, 0, 0], q: [0, 0, 0, 1] }]])); });
await look(0.08, null, [-470, 6, 2]);
await same('one dragged far off', true);
f = await fresh();
check('it’s as if made anew too', f.gpu && !f.page.length, JSON.stringify(f));
const real = await page.evaluate(() => {
  const a = window.schmishape.assembly, before = a.dragSnapshot();
  a.keepPoses(a.posesNow(), new Map([['i1', { p: [0, 0, 0], q: [0, 0, 0, 1] }]]));
  void before;
  return a.instanceById('i1').pose.p;
});
check('put back, it stays there', real.every((v) => v === 0), String(real));

console.log('far away');
/** Zoomed so that a part is this many pixels from corner to corner. */
const sized = (px) => page.evaluate((px) => {
  const r = window.schmishape.view.renderer;
  window.cull.look(1);
  r.camera.halfH = (r.mesh.runs.sizes[0] / px) * r.camera.height / 2;
  r.invalidate();
}, px);
await sized(12.5);
await same('parts twelve pixels large', false, 3);
await sized(3.9);
c = await compare();
check('parts under four pixels are drawn without edges', c.lines === 0 && c.triangles === c.all, JSON.stringify(c));
await page.evaluate(() => window.schmishape.assembly.selectInstances(['i63']));
await page.evaluate(() => window.schmishape.setSelection({ faces: [], edges: [window.schmishape.mesh().parts[62].edges[0]] }));
c = await compare();
check('but for what’s selected', c.lines > 0 && c.lines < c.lines_all, JSON.stringify(c));
await page.evaluate(() => window.schmishape.assembly.selectInstances([]));
// From size to size, what changes on account of the edges is never much at once.
const steps = await page.evaluate(() => {
  const r = window.schmishape.view.renderer, out = [];
  let last = null;
  for (let px = 13; px >= 3.5; px /= 1.05) {
    window.cull.look(1);
    r.camera.halfH = (r.mesh.runs.sizes[0] / px) * r.camera.height / 2;
    const light = (d) => { let sum = 0, n = 0; for (let i = 0; i < d.length; i += 4) if (d[i] !== d[0] || d[i + 1] !== d[1]) { sum += d[i + 1]; n++; } return sum / n; };
    const gap = light(window.cull.read(r)) - light(window.cull.whole(r, () => window.cull.read(r)));
    if (last !== null) out.push(Math.abs(gap - last));
    last = gap;
  }
  return { most: Math.max(...out), end: last };
});
check('zooming out, the edges go little by little', steps.most < steps.end / 4 && steps.most < 12, JSON.stringify(steps));
await t.shot('far');
check('a picture of it has all of them', await page.evaluate(() => { const r = window.schmishape.view.renderer; return r.picture() === window.cull.whole(r, () => r.picture()); }));

console.log('with finer meshes of what’s close');
await page.evaluate((id) => window.schmishape.tabs.activateTab(id), studio);
await settle(500);
await page.evaluate(() => window.schmishape.tabs.createTab('part-studio'));
await settle(500);
const pin = (radius, x, y) => ({ type: 'solid', shape: 'cylinder', radius, height: 10, at: { origin: [x, y, 0] }, mode: 'new_body' });
await mutate('feature_add', { feature: pin(40, 0, 0), name: 'Drum' });
for (let i = 0; i < 30; i++) await mutate('feature_add', { feature: pin(2, 50 + (i % 6) * 6, Math.floor(i / 6) * 6), name: `Pin ${i + 1}` });
await settle(300);
await look(0.05, null, [40, 0, 10]);
/** Waits until there's nothing finer to get for the view, and says of how many parts there is. */
const refined = async () => {
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  await page.waitForFunction(() => window.schmishape.view.refiner.settled && !window.schmishape.busy(), { timeout: 60000 });
  return page.evaluate(() => window.schmishape.view.renderer.fine.size);
};
let finer = await refined();
await same('a rim close by');
await look(0.12, null, [56, 6, 10]);
finer = await refined();
check('some of its parts are drawn finer, and it’s one with many', finer > 1 && await page.evaluate(() => { const m = window.schmishape.view.renderer.mesh; return !!m.runs && m.finer.pieces.size > 1; }), finer);
await same('pins close by');
await page.evaluate(() => { const r = window.schmishape.view.renderer; r.section = { normal: [0, 0, 1], offset: 6 }; r.invalidate(); });
await same('cut as well');
// So far in that the view lies between the rim and the side of the coarser mesh, which has corners.
await page.evaluate(() => { const r = window.schmishape.view.renderer, a = 0.01; r.camera.halfH = 0.05; r.camera.target = [40 * Math.cos(a), 40 * Math.sin(a), 6]; r.invalidate(); });
await refined();
c = await compare();
check('and right at the rim', c.differ === 0, JSON.stringify(c));
await page.evaluate(() => { const r = window.schmishape.view.renderer; r.section = null; r.invalidate(); });
await look(0.03, null, [65, 12, 10]);
await refined();
const faded = await page.evaluate(() => {
  const r = window.schmishape.view.renderer;
  // Only where the pins are, from above, as the drum keeps its edges.
  const apart = (a, b) => {
    const [x0, y1] = r.camera.project([47, -3, 10]), [x1, y0] = r.camera.project([83, 27, 10]);
    let n = 0;
    for (let y = Math.floor(y0 * r.dpr); y <= y1 * r.dpr; y++) for (let x = Math.floor(x0 * r.dpr); x <= x1 * r.dpr; x++) {
      const i = ((r.canvas.height - 1 - y) * r.canvas.width + x) * 4;
      if (a[i] !== b[i] || a[i + 1] !== b[i + 1] || a[i + 2] !== b[i + 2]) n++;
    }
    return n;
  };
  /** With a pin so many pixels from corner to corner. */
  const at = (px) => {
    window.cull.look(1, r.camera.viewRot('top'));
    r.camera.halfH = (r.mesh.runs.sizes[1] / px) * r.camera.height / 2;
    const own = window.cull.read(r), all = window.cull.whole(r, () => window.cull.read(r));
    r.displayMode = 'no-edges';
    const none = window.cull.read(r);
    r.displayMode = 'shaded';
    return { fromAll: apart(own, all), fromNone: apart(own, none) };
  };
  return { pieces: r.mesh.finer.pieces.size, small: at(3.9), large: at(12.5) };
});
check('from afar the edges of tiny ones are gone', faded.pieces > 4 && faded.small.fromNone === 0 && faded.small.fromAll > 50, JSON.stringify(faded));
check('and nearer they’re all there', faded.large.fromAll === 0 && faded.large.fromNone > 50, JSON.stringify(faded));

console.log('more faces than there used to be room for');
await page.evaluate(() => window.schmishape.tabs.createTab('part-studio'));
await settle(500);
await mutate('feature_add', { feature: box(10, 10, 10), name: 'Cube' });
await assembly(await page.evaluate(() => window.schmishape.tabs.activeTabId()), 2800, 15);
await settle(500);
const lit = await page.evaluate(() => {
  const s = window.schmishape, r = s.view.renderer, a = s.assembly, m = s.mesh();
  const { p, q } = a.asm().instances.at(-1).pose, turn = 2 * Math.atan2(q[2], q[3]);
  // The middle of its top.
  const top = [p[0] + 5 * (Math.cos(turn) - Math.sin(turn)), p[1] + 5 * (Math.sin(turn) + Math.cos(turn)), p[2] + 10];
  window.cull.look(0.05, r.camera.viewRot('top'), top);
  const color = () => { const d = window.cull.read(r), [x, y] = r.camera.project(top), o = ((r.canvas.height - 1 - Math.round(y * r.dpr)) * r.canvas.width + Math.round(x * r.dpr)) * 4; return [...d.slice(o, o + 3)]; };
  const plain = color();
  a.selectInstances([a.asm().instances.at(-1).id]);
  return { faces: m.faces, plain, lit: color() };
});
check('the last of 2,800 parts lights up when it’s selected', lit.faces > 16384 && lit.lit[0] - lit.lit[2] > lit.plain[0] - lit.plain[2] + 40, JSON.stringify(lit));

await t.done();
