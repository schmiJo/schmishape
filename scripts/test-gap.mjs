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
const { boxGap, gapBetween, mayBeInside, treeOf } = await import('../src/assembly/gap.ts');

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
