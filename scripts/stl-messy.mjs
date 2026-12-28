// Meshes as badly made files have them, for test-stl-solids.mjs: each with what's to come of it. `v` is the volume of the
// solids, and `s` how many of them; `open` how many surfaces.
import { box, grid, join, shifted, sphere, turned, volumeOf } from './stl-shapes.mjs';

const flip = ({ p, t }) => ({ p, t: t.map(([a, b, c]) => [a, c, b]) });
/** Splits a side of one triangle only, so that a corner lies in the middle of its neighbour's side. */
function tee({ p, t }, i, side = 0, at = 0.5) {
  const tri = t[i], a = tri[side], b = tri[(side + 1) % 3], c = tri[(side + 2) % 3], n = p.length;
  return { p: [...p, p[a].map((x, k) => x + at * (p[b][k] - x))], t: [...t.slice(0, i), [a, n, c], [n, b, c], ...t.slice(i + 1)] };
}
/** The same, and the gap filled with a triangle that has no width. */
function cap(m, i, side = 0, at = 0.5, off = 0) {
  const tri = m.t[i], a = tri[side], b = tri[(side + 1) % 3], out = tee(m, i, side, at), n = m.p.length;
  if (off) out.p[n] = out.p[n].map((x, k) => x + (k === 2 ? off : 0));
  return { p: out.p, t: [...out.t, [a, b, n]] };
}
/** Two corners as good as in one place, with the two needles between them. */
function needle(m, corner, by) {
  const n = m.p.length, p = [...m.p, m.p[corner].map((x, k) => x + by[k])], t = m.t.map((x) => [...x]);
  // Goes round the corner, and gives half of its triangles the other one.
  const fan = [];
  let f = t.findIndex((x) => x.includes(corner));
  for (const start = f; ;) { fan.push(f); const x = t[f], i = x.indexOf(corner), side = x[(i + 2) % 3]; f = t.findIndex((y, j) => j !== f && y.includes(corner) && y.includes(side)); if (f === start) break; }
  const half = fan.slice(0, fan.length >> 1), firstOf = (x) => { const i = x.indexOf(corner); return x[(i + 1) % 3]; }, lastOf = (x) => { const i = x.indexOf(corner); return x[(i + 2) % 3]; };
  const from = firstOf(t[half[0]]), to = lastOf(t[half.at(-1)]);
  for (const g of half) t[g] = t[g].map((x) => (x === corner ? n : x));
  return { p, t: [...t, [corner, from, n], [corner, n, to]] };
}
const ball = sphere(12, 10), vb = volumeOf(ball), tilt = [0.3, 0.7, 0.2], b10 = box(10, 10, 10);
const many = (m, how, list) => list.reduce((x, i) => how(x, i), m);
export const messy = [
  ['a corner in the middle of a side', tee(turned(b10, tilt), 3), { s: 1, v: 1000 }],
  ['many of those on a ball', many(ball, (m, i) => tee(m, i, i % 3, 0.4), [5, 60, 133, 200, 290, 400]), { s: 1, v: vb }],
  ['two of them on one side', tee(tee(ball, 60, 0, 0.3), 60 + 1, 0, 0.5), { s: 1, v: vb }],
  ['triangles with no width on a ball', many(ball, (m, i) => cap(m, i, i % 3, 0.4), [5, 60, 133, 200, 290]), { s: 1, v: vb }],
  ['and with next to none', many(ball, (m, i) => cap(m, i, i % 3, 0.4, 2e-6), [5, 60, 133, 200, 290]), { s: 1, v: vb }],
  ['and with a little', many(ball, (m, i) => cap(m, i, i % 3, 0.4, 3e-5), [5, 60, 133, 200, 290]), { s: 1, v: vb }],
  ...[1e-6, 5e-6, 2e-5, 1e-4, 1e-3].map((d) => [`needles ${d} mm wide on a ball`, [40, 80, 150].reduce((m, c) => needle(m, c, [d, d / 2, d / 3]), ball), { s: 1, v: vb }]),
  ['every triangle twice', { p: ball.p, t: [...ball.t, ...ball.t] }, { s: 1, v: vb }],
  ['every triangle twice, once from each side', { p: ball.p, t: [...ball.t, ...flip(ball).t] }, { s: 1, v: vb }],
  ['a few of them twice from each side', { p: ball.p, t: [...ball.t, ...flip(ball).t.slice(100, 107)] }, { s: 1, v: vb }],
  ['two blocks side by side', join(b10, shifted(b10, [10, 0, 0])), { s: 2, v: 2000 }],
  ['side by side with other triangles', join(b10, shifted(grid(b10, 1), [10, 0, 0])), { s: 2, v: 2000 }],
  ['a smaller one on a larger', join(b10, shifted(box(4, 4, 4), [3, 3, 10])), { s: 2, v: 1064 }],
  ['tilted and side by side', turned(join(b10, shifted(b10, [10, 0, 0])), tilt), { s: 2, v: 2000 }],
  ['two that meet at a corner', join(b10, shifted(b10, [10, 10, 10])), { s: 2, v: 2000 }],
  ['two balls that run into each other', join(ball, shifted(ball, [7, 1, 2])), { s: 2, v: 2 * vb, over: 2 }],
  ['two blocks that do, with their sides in line', join(b10, shifted(b10, [5, 0, 0])), { s: 2, v: 2000, over: 2 }],
  ['one block twice in one place, cut otherwise', join(grid(b10, 1), { p: b10.p, t: [[0, 3, 1], [1, 3, 2], ...b10.t.slice(2)] }), { s: 2, v: 2000, over: 2 }],
  ['a ball that runs through itself', { p: ball.p.map((q, i) => (i > 100 && i < 107 ? [q[0] * -1.3, q[1] * -1.3, q[2]] : q)), t: ball.t }, { s: 0, open: 1, own: 1 }],
  ['a hollow that breaks through', join(b10, flip(shifted(box(4, 4, 4), [8, 3, 3]))), { s: 0, open: 2, own: 2 }],
  ['a sheet of no thickness on a block', join(b10, { p: [[0, 0, 10], [10, 0, 10], [10, 0, 20], [0, 0, 20]], t: [[0, 1, 2], [0, 2, 3], [0, 2, 1], [0, 3, 2]] }), { s: 1, v: 1000 }],
];
