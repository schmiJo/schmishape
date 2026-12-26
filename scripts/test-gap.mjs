// The gap between two parts from their display meshes, against answers worked out by hand and by trying every pair of
// triangles. Usage: node scripts/test-gap.mjs
import { registerHooks } from 'node:module';

// The source imports without extensions, as the bundler wants. Node needs them spelled out.
registerHooks({
  resolve(specifier, context, next) {
    if (/^\.\.?\//.test(specifier) && !/\.\w+$/.test(specifier)) return next(`${specifier}.ts`, context);
    return next(specifier, context);
  },
});
const { boxGap, fineTreeOf, gapBetween, mayBeInside, reachOf, roundWithin, treeOf } = await import('../src/assembly/gap.ts');

let passed = 0;
const failures = [];
const check = (name, ok, detail = '') => {
  if (ok) { passed++; console.log(`  ok   ${name}${detail ? `  (${detail})` : ''}`); }
  else { failures.push(name); console.log(`  FAIL ${name}  ${detail}`); }
};
const said = (g) => `${g.least.toFixed(5)} to ${g.most.toFixed(5)}`;
/** Whether a gap is known to hold the true one, and to within `tol` of it. */
const holds = (g, truth, tol) => g.least <= truth + 1e-9 && g.most >= truth - 1e-9 && g.most - g.least <= tol;

const minMax = (positions) => {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  positions.forEach((v, i) => { min[i % 3] = Math.min(min[i % 3], v); max[i % 3] = Math.max(max[i % 3], v); });
  return { min, max };
};
const mesh = (corners) => {
  const positions = Float32Array.from(corners.flatMap((c) => c.p)), normals = Float32Array.from(corners.flatMap((c) => c.n));
  return { positions, normals, indices: Uint32Array.from(corners, (_, i) => i), ...minMax(positions) };
};
const quad = (a, b, c, d) => [a, b, c, a, c, d];
function box([x0, y0, z0], [x1, y1, z1], out = 1) {
  const f = (n, ...ps) => quad(...ps.map((p) => ({ p, n: n.map((v) => v * out) })));
  return [
    ...f([0, 0, -1], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], [x1, y0, z0]), ...f([0, 0, 1], [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]),
    ...f([0, -1, 0], [x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]), ...f([0, 1, 0], [x0, y1, z0], [x0, y1, z1], [x1, y1, z1], [x1, y1, z0]),
    ...f([-1, 0, 0], [x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]), ...f([1, 0, 0], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [x1, y0, z1]),
  ];
}
/** A cylinder along Z, or with `inner` a tube. */
function round(r, h, sides, inner = 0) {
  const out = [];
  const at = (k, q, z) => { const t = (2 * Math.PI * k) / sides; return [q * Math.cos(t), q * Math.sin(t), z]; };
  for (let k = 0; k < sides; k++) {
    const wall = (q, s) => quad(...[[k, 0], [k + 1, 0], [k + 1, h], [k, h]].map(([i, z]) => ({ p: at(i, q, z), n: at(i, s, 0) })));
    out.push(...wall(r, 1));
    if (inner) out.push(...wall(inner, -1));
    for (const [z, s] of [[0, -1], [h, 1]]) {
      const n = [0, 0, s];
      out.push(...(inner ? quad(...[at(k, r, z), at(k + 1, r, z), at(k + 1, inner, z), at(k, inner, z)].map((p) => ({ p, n }))) : [[0, 0, z], at(k, r, z), at(k + 1, r, z)].map((p) => ({ p, n }))));
    }
  }
  return out;
}
const still = [0, 0, 0, 1];
const turn = (axis, deg) => { const a = (deg * Math.PI) / 360, l = Math.hypot(...axis); return [...axis.map((v) => (v / l) * Math.sin(a)), Math.cos(a)]; };
const gap = (a, b, p, q = still, below) => gapBetween(treeOf(a), treeOf(b), { p, q }, below);

console.log('flat faces');
const block = mesh(box([0, 0, 0], [10, 10, 10]));
let g = gap(block, block, [10.05, 3, 2]);
check('two blocks 0.05 apart are that, to rounding', holds(g, 0.05, 1e-4), said(g));
g = gap(block, block, [13, 14, 0]);
check('two edges are apart across the corner', holds(g, 5, 1e-4), said(g));
g = gap(block, block, [5, 5, 5]);
check('two that cross have no gap', g.least === 0, said(g));
g = gap(block, block, [10, 0, 0]);
check('nor two that touch', g.least === 0 && g.most < 1e-4, said(g));
g = gap(block, block, [30, 0, 0], still, 8);
check('past what is asked for, only that it is more', g.least === 8 && g.most === 8, said(g));
g = gap(block, block, [5, 10.2, 3], turn([0, 0, 1], 45));
check('an edge pointing at a face', holds(g, 0.2, 1e-4), said(g));
g = gap(block, block, [5, 5, 10.2], turn([1, -1, 0], 54));
check('a corner pointing at a face', holds(g, 0.2, 1e-4), said(g));

console.log('round ones');
for (const sides of [24, 60]) {
  const shaft = mesh(round(5, 20, sides)), tube = mesh(round(8, 20, sides, 5.1));
  for (const deg of [0, 3, 7.5]) {
    g = gap(tube, shaft, [0, 0, 0], turn([0, 0, 1], deg));
    check(`a shaft of ${sides} sides in its bore, turned ${deg}°, has 0.1 round it`, holds(g, 0.1, sides === 60 ? 0.04 : 0.25), said(g));
  }
  g = gap(shaft, shaft, [10.3, 0, 0], turn([0, 0, 1], 2));
  check('two shafts side by side', holds(g, 0.3, sides === 60 ? 0.04 : 0.25), said(g));
  g = gap(shaft, shaft, [0, 10.3, 10], turn([0, 1, 0], 90));
  check('and crossed', holds(g, 0.3, sides === 60 ? 0.04 : 0.25), said(g));
}

console.log('finer meshes, for parts that are close');
const fine = (a, b, p, q = still) => gapBetween(fineTreeOf(a), fineTreeOf(b), { p, q });
for (const sides of [24, 60]) {
  const shaft = mesh(round(5, 20, sides)), tube = mesh(round(8, 20, sides, 5.02));
  for (const deg of [0, 3, 7.5]) {
    g = fine(tube, shaft, [0, 0, 0], turn([0, 0, 1], deg));
    check(`a shaft of ${sides} sides in its bore, turned ${deg}°, has 0.02 round it`, holds(g, 0.02, 0.008), said(g));
  }
  g = fine(shaft, shaft, [10.01, 0, 0], turn([0, 0, 1], 2));
  check('two shafts nearly touching', holds(g, 0.01, 0.008), said(g));
  g = fine(shaft, shaft, [9.3, 0, 20.01]);
  check('one end over the other’s, where only their round rims would meet', holds(g, 0.01, 0.008), said(g));
  g = fine(shaft, shaft, [9.98, 0, 0], turn([0, 0, 1], 2));
  check('two that run into each other by 0.02 aren’t said to be apart', g.least === 0, said(g));
}
{
  // A ball, and an involute and an ellipse drawn out, whose curves bend more in one place than another.
  const ball = (r, n) => { const at = (i, j) => { const a = (Math.PI * i) / n, b = (Math.PI * j) / n, v = [Math.sin(a) * Math.cos(b), Math.sin(a) * Math.sin(b), Math.cos(a)]; return { p: v.map((x) => x * r), n: v }; }; const out = []; for (let i = 0; i < n; i++) for (let j = 0; j < 2 * n; j++) out.push(...quad(at(i, j), at(i + 1, j), at(i + 1, j + 1), at(i, j + 1))); return out.filter(() => true); };
  const whole = (c) => { const out = []; for (let i = 0; i < c.length; i += 3) if (Math.hypot(...[0, 1, 2].map((k) => c[i].p[k] - c[i + 1].p[k])) > 1e-9 && Math.hypot(...[0, 1, 2].map((k) => c[i].p[k] - c[i + 2].p[k])) > 1e-9 && Math.hypot(...[0, 1, 2].map((k) => c[i + 1].p[k] - c[i + 2].p[k])) > 1e-9) out.push(...c.slice(i, i + 3)); return out; };
  const b = mesh(whole(ball(5, 16)));
  g = fine(b, b, [6.01, 8.0133333, 0]);
  check('two balls', holds(g, Math.hypot(6.01, 8.0133333) - 10, 0.012), said(g));
  const curves = {
    involute: { at: (t) => [10 * (Math.cos(t) + t * Math.sin(t)), 10 * (Math.sin(t) - t * Math.cos(t))], n: (t) => [Math.sin(t), -Math.cos(t)], from: 0.02, to: 0.8 },
    ellipse: { at: (t) => [12 * Math.cos(t), 4 * Math.sin(t)], n: (t) => { const v = [4 * Math.cos(t), 12 * Math.sin(t)], l = Math.hypot(...v); return [v[0] / l, v[1] / l]; }, from: -1.5, to: 1.5 },
  };
  const probe = mesh(box([-0.001, -0.001, -1], [0.001, 0.001, 11]));
  for (const [name, c] of Object.entries(curves)) {
    const steps = 14, tri = [];
    for (let k = 0; k < steps; k++) { const [u, v] = [k, k + 1].map((i) => c.from + ((c.to - c.from) * i) / steps); tri.push(...quad(...[[u, 0], [v, 0], [v, 10], [u, 10]].map(([t, z]) => ({ p: [...c.at(t), z], n: [...c.n(t), 0] })))); }
    const wall = mesh(tri), tree = fineTreeOf(wall);
    let ok = true, widest = 0, told = '';
    for (let k = 0; k <= 400; k++) {
      // A thin rod 0.02 off the curve, wherever on it.
      const t = c.from + 0.03 + ((c.to - c.from - 0.06) * k) / 400, [x, y] = c.at(t), [u, v] = c.n(t), at = [x + u * 0.02, y + v * 0.02, 0];
      let truth = Infinity;
      for (const [i, j] of [[-1, -1], [-1, 1], [1, -1], [1, 1]]) truth = Math.min(truth, 0.02 + (u * i + v * j) * 0.001);
      const got = gapBetween(tree, treeOf(probe), { p: at, q: still });
      widest = Math.max(widest, got.most - got.least);
      if (got.least > truth + 2e-5 || got.most < truth - 2e-5) { ok = false; told ||= `${t}: ${said(got)}, ${truth}`; }
    }
    check(`along an ${name} the gap is within what it says`, ok && widest < 0.03, told || `${widest.toFixed(4)} wide at most`);
  }
}

console.log('round about an axis');
{
  const z = { o: [0, 0, 0], z: [0, 0, 1] }, shaft = mesh(round(5, 20, 24)), tube = mesh(round(8, 20, 24, 5.1));
  check('a shaft and its bearing are', roundWithin(shaft, z, reachOf(tube, z)) && roundWithin(tube, z, reachOf(shaft, z)));
  check('not about another axis', !roundWithin(shaft, { o: [1, 0, 0], z: [0, 0, 1] }, reachOf(tube, z)));
  const arm = mesh([...round(5, 20, 24), ...box([20, -3, 0], [40, 3, 20])]);
  check('one with an arm is where the other can’t reach the arm', roundWithin(arm, z, reachOf(tube, z)) && !roundWithin(arm, z, reachOf(mesh(round(25, 20, 24, 5.1)), z)));
  check('a square one isn’t', !roundWithin(mesh(box([-5, -5, 0], [5, 5, 20])), z, reachOf(tube, z)));
}

console.log('one inside the other');
const small = mesh(box([4, 4, 4], [5, 5, 5])), hollow = mesh([...box([0, 0, 0], [10, 10, 10]), ...box([2, 2, 2], [8, 8, 8], -1)]);
check('a part in the middle of another is told from one in a hollow', mayBeInside(treeOf(block), treeOf(small), { p: [0, 0, 0], q: still }) && !mayBeInside(treeOf(hollow), treeOf(small), { p: [0, 0, 0], q: still }));
check('whichever is asked first', mayBeInside(treeOf(small), treeOf(block), { p: [0, 0, 0], q: still }) && !mayBeInside(treeOf(small), treeOf(hollow), { p: [0, 0, 0], q: still }));
const two = mesh([...box([20, 0, 0], [21, 1, 1]), ...box([4, 4, 4], [5, 5, 5])]);
check('as is one piece of a part in two', mayBeInside(treeOf(block), treeOf(two), { p: [0, 0, 0], q: still }));

console.log('against every pair of triangles, turned any way');
{
  // The tree against no tree: one triangle a mesh, so that every pair is asked about by itself.
  let seed = 7;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const a = round(4, 9, 14, 2), b = box([-2, -3, -1], [3, 1, 6]);
  const each = (m) => Array.from({ length: m.length / 3 }, (_, i) => mesh(m.slice(i * 3, i * 3 + 3)));
  const as = each(a), bs = each(b), A = mesh(a), B = mesh(b);
  let worst = 0, boxed = true, apart = 0;
  for (let n = 0; n < 40; n++) {
    const p = [0, 0, 0].map(() => (random() - 0.5) * 24), q = turn([random() - 0.5, random() - 0.5, random() - 0.5], random() * 360);
    let least = Infinity;
    for (const x of as) for (const y of bs) least = Math.min(least, gap(x, y, p, q).least);
    const whole = gap(A, B, p, q);
    if (least > 0) apart++;
    worst = Math.max(worst, Math.abs(whole.least - least));
    if (boxGap(A, B, { p, q }) > whole.most + 1e-9) boxed = false;
  }
  check('the least gap is the same', worst < 1e-5 && apart > 10, `${worst}, ${apart} of 40 apart`);
  check('and the boxes are never further apart than the parts', boxed);
}

console.log(`\n${passed} passed, ${failures.length} failed`);
process.exit(failures.length ? 1 : 0);
