// The print check's plain parts, against answers worked out by hand: wall thickness, overhangs, what lies on the bed, which
// way to lay a part, and 3MF files, read back. Usage: node scripts/test-print.mjs
import { registerHooks } from 'node:module';
import { read3mf } from './read-3mf.mjs';

// The source imports without extensions, as the bundler wants. Node needs them spelled out.
registerHooks({
  resolve(specifier, context, next) {
    if (/^\.\.?\//.test(specifier) && !/\.\w+$/.test(specifier)) return next(`${specifier}.ts`, context);
    return next(specifier, context);
  },
});
const { solidOf } = await import('../src/print/solid.ts');
const { findWalls, isClosed, isUnder, thinnestWall } = await import('../src/print/walls.ts');
const { probe, thicknessOf } = await import('../src/print/thickness.ts');
const { layPart, waysToLay } = await import('../src/print/lay.ts');
const { threeMf, turnedUp } = await import('../src/print/threemf.ts');

let passed = 0;
const failures = [];
const check = (name, ok, detail = '') => {
  if (ok) { passed++; console.log(`  ok   ${name}${detail ? `  (${detail})` : ''}`); }
  else { failures.push(name); console.log(`  FAIL ${name}  ${detail}`); }
};
const near = (a, b, tol = 1e-3) => Math.abs(a - b) <= tol * Math.max(1, Math.abs(b));
const said = (w) => (w ? `${w.thickness.toFixed(4)} ± ${w.offBy.toFixed(4)}${w.runsOut ? ', runs out' : ''}` : 'none');
/** Whether a wall is what it should be to within what it says itself, and that's little. */
const is = (w, truth, within = 0.012) => !!w && Math.abs(w.thickness - truth) <= w.offBy + 1e-3 && w.offBy <= within;

const sub = (a, b) => a.map((v, i) => v - b[i]);
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a) => { const l = Math.hypot(...a); return a.map((v) => v / l); };
/** A mesh from faces, each a list of triangles whose corners have a place and may have a normal. */
const mesh = (faces) => {
  const c = faces.flatMap((tris, face) => tris.flatMap((t) => { const n = norm(cross(sub(t[1].p, t[0].p), sub(t[2].p, t[0].p))); return t.map((x) => ({ p: x.p, n: x.n ?? n, face })); }));
  return { positions: Float32Array.from(c.flatMap((x) => x.p)), normals: Float32Array.from(c.flatMap((x) => x.n)), faceIds: Uint32Array.from(c, (x) => x.face), indices: Uint32Array.from(c, (_, i) => i) };
};
/** A flat face from its corners in turn, seen from outside. */
const flat = (...ps) => ps.slice(2).map((p, i) => [{ p: ps[0] }, { p: ps[i + 1] }, { p }]);
/** An outline drawn upward: a face to each straight side and each arc, and the ends. Points say which side starts there, and a normal on arcs. */
function sides(loop, z0, z1, hole = false) {
  const faces = [];
  loop.forEach((a, i) => {
    const b = loop[(i + 1) % loop.length], s = hole ? -1 : 1;
    const na = a.arc ? [...a.n.map((v) => v * s), 0] : undefined, nb = a.arc ? [...(b.from ?? b.n).map((v) => v * s), 0] : undefined;
    const at = (q, z, n) => ({ p: [q.p[0], q.p[1], z], n });
    const quad = [[at(a, z0, na), at(b, z0, nb), at(b, z1, nb)], [at(a, z0, na), at(b, z1, nb), at(a, z1, na)]].map((t) => (hole ? [t[0], t[2], t[1]] : t));
    if (a.arc && loop[(i - 1 + loop.length) % loop.length].arc === a.arc && faces.length) faces.at(-1).push(...quad);
    else faces.push(quad);
  });
  return faces;
}
/** Between two outlines with as many points each. */
const ring = (o, i, z, up) => o.flatMap((a, k) => { const b = o[(k + 1) % o.length], c = i[(k + 1) % i.length], d = i[k], q = [a, b, c, d].map((x) => ({ p: [...x.p, z] })); const t = [[q[0], q[1], q[2]], [q[0], q[2], q[3]]]; return up ? t : t.map((x) => [x[0], x[2], x[1]]); });
const lid = (loop, z, up) => loop.slice(2).map((p, i) => { const t = [loop[0], loop[i + 1], p].map((x) => ({ p: [...x.p, z] })); return up ? t : [t[0], t[2], t[1]]; });
const circle = (r, n = 33, cx = 0, cy = 0, id = 1) => Array.from({ length: n }, (_, k) => { const a = (2 * Math.PI * k) / n, d = [Math.cos(a), Math.sin(a)]; return { p: [cx + r * d[0], cy + r * d[1]], n: d, arc: id }; });
/** A rectangle about the origin with round corners, `n` steps to each. */
const rounded = (w, h, r, n = 8) => [[1, 1], [-1, 1], [-1, -1], [1, -1]].flatMap(([sx, sy], q) => Array.from({ length: n + 1 }, (_, k) => {
  const a = ((q + k / n) * Math.PI) / 2, d = [Math.cos(a), Math.sin(a)];
  return { p: [sx * (w / 2 - r) + r * d[0], sy * (h / 2 - r) + r * d[1]], n: d, ...(k < n ? { arc: q + 1 } : {}) };
}));
const straight = (...ps) => ps.map((p) => ({ p }));
const prism = (loop, z0, z1) => mesh([...sides(loop, z0, z1), lid(loop, z0, false), lid(loop, z1, true)]);
const box = (x, y, z) => prism(straight([0, 0], [x, 0], [x, y], [0, y]), 0, z);
/** Turned and moved, as a part lies anywhere. */
const turned = (m, a = [0.36, 0.48, 0.8], deg = 37, by = [40, -20, 90]) => {
  const c = Math.cos((deg * Math.PI) / 180), s = Math.sin((deg * Math.PI) / 180);
  const spin = (v) => { const k = a[0] * v[0] + a[1] * v[1] + a[2] * v[2], x = cross(a, v); return v.map((q, i) => q * c + x[i] * s + a[i] * k * (1 - c)); };
  const all = (list, move) => Float32Array.from(Array.from({ length: list.length / 3 }, (_, i) => spin([...list.slice(i * 3, i * 3 + 3)]).map((v, k) => v + move[k])).flat());
  return { ...m, positions: all(m.positions, by), normals: all(m.normals, [0, 0, 0]) };
};
const volume = (s) => { let v = 0; for (let t = 0; t < s.count; t++) { const q = s.at.subarray(t * 9, t * 9 + 9); v += (q[0] * (q[4] * q[8] - q[5] * q[7]) - q[1] * (q[3] * q[8] - q[5] * q[6]) + q[2] * (q[3] * q[7] - q[4] * q[6])) / 6; } return v; };
/** Edges without exactly one triangle on each side. */
const open = (s) => { const n = new Map(); for (let i = 0; i < s.corners.length; i++) { const k = `${s.corners[i]} ${s.corners[i % 3 === 2 ? i - 2 : i + 1]}`; n.set(k, (n.get(k) ?? 0) + 1); } return [...n].filter(([k, v]) => v !== 1 || n.get(k.split(' ').reverse().join(' ')) !== 1).length; };

console.log('A finer mesh');
{
  const m = prism(circle(20), 0, 5), s = solidOf(m), before = solidOf(m, undefined, Infinity);
  const truth = Math.PI * 400 * 5;
  check('a round face comes out round', Math.abs(volume(s) - truth) / truth < 5e-4 && Math.abs(volume(before) - truth) / truth > 5e-3, `${volume(before).toFixed(2)} then ${volume(s).toFixed(2)}, should be ${truth.toFixed(2)}`);
  check('and is still closed', open(s) === 0 && open(before) === 0);
  check('its new corners are on the surface', Math.max(...Array.from({ length: s.places.length / 3 }, (_, i) => Math.abs(Math.hypot(s.places[i * 3], s.places[i * 3 + 1]) - 20))) < 1e-3);
  check('a flat part stays as it is', solidOf(box(10, 20, 30)).count === 12);
}

console.log('Walls');
{
  let w = thinnestWall(box(30, 20, 8));
  check('a plain box is as thick as its shortest side, with nothing thin at its edges', is(w, 8), said(w));
  check('also when it lies askew', is(thinnestWall(turned(box(30, 20, 8))), 8), said(thinnestWall(turned(box(30, 20, 8)))));
  check('and nothing of it is under 7.9', findWalls(solidOf(box(30, 20, 8)), 7.9).thin.length === 0);
  check('nor under 8, which it is exactly', !findWalls(solidOf(turned(box(30, 20, 8))), 8).places.some((x) => isUnder(x, 8)));
  const all = findWalls(solidOf(box(30, 20, 8)), 8.1);
  check('under 8.1 it’s all of both big faces', Math.abs(all.places[0].area - 600) < 1 && all.thin.length > 0, `${all.places[0].area.toFixed(1)} mm²`);
}
{
  // 2 mm at its thin end, 10 at the other, over 40.
  const w = thinnestWall(prism(straight([0, 0], [40, 0], [40, 10], [0, 2]), 0, 15));
  check('a wedge is thinnest at its thin end', is(w, 2) && Math.abs(w.from[0]) < 0.05, `${said(w)} at x ${w?.from[0].toFixed(2)}`);
  const both = thinnestWall(prism(straight([-5, 0], [5, 0], [1, 30], [-1, 30]), 0, 15));
  check('one that tapers on both sides too', is(both, 2), said(both));
  const knife = prism(straight([0, 0], [40, 0], [40, 10]), 0, 15), k = thinnestWall(knife);
  check('one that runs out to an edge says so', k.runsOut && k.thickness === 0 && Math.abs(k.from[0]) < 1e-6, said(k));
  const part = findWalls(solidOf(knife), 1.2);
  // It's 1.2 mm thick, straight in from its long side, at 4.8 from the edge.
  const wide = part.thin.reduce((m, v, i) => (i % 3 === 0 ? Math.max(m, v) : m), 0);
  check('and what’s under 1.2 mm of it is the first 4.8 mm', Math.abs(wide - 4.8) < part.span + 0.15, `${wide.toFixed(2)} ± ${part.span.toFixed(2)}`);
  const e = thinnestWall(prism(straight([0, 0], [40, 0], [40, 40]), 0, 15));
  check('an edge of 45° is only an edge', !e.runsOut && e.thickness > 10, said(e));
}
for (const steps of [33, 60]) {
  const tube = (o, i) => { const a = circle(o, steps), b = circle(i, steps, 0, 0, 2); return mesh([...sides(a, 0, 30), ...sides(b, 0, 30, true), ring(a, b, 0, false), ring(a, b, 30, true)]); };
  let w = thinnestWall(tube(10, 8.5));
  check(`a tube of ${steps} sides has its wall, not its mesh’s`, is(w, 1.5), said(w));
  w = thinnestWall(tube(50, 49.7));
  check('and a thin wide one', is(w, 0.3), said(w));
  w = thinnestWall(turned(prism(circle(2.5, steps), 0, 30)));
  check('a pin is as thick as its diameter', is(w, 5), said(w));
}
{
  // Off centre by 0.7: 2 less 0.7 at one place.
  const o = circle(12, 48), i = circle(10, 48, 0.7, 0, 2), w = thinnestWall(mesh([...sides(o, 0, 30), ...sides(i, 0, 30, true), ring(o, i, 0, false), ring(o, i, 30, true)]));
  check('a bore off its center leaves the wall it leaves', is(w, 1.3) && w.from[0] > 9, `${said(w)} at x ${w.from[0].toFixed(2)}`);
}
/** Open at the top, `t` thick, with a floor `f` thick. */
const shell = (w, h, z, r, ri, t, f) => { const o = rounded(w, h, r), i = rounded(w - 2 * t, h - 2 * t, ri); return mesh([...sides(o, 0, z), ...sides(i, f, z, true), lid(o, 0, false), lid(i, f, true), ring(o, i, z, true)]); };
{
  const even = shell(60, 40, 25, 5, 3, 2, 2.5), w = thinnestWall(turned(even));
  check('a shelled box with round corners is as thick as its walls', is(w, 2), said(w));
  const some = findWalls(solidOf(even), 1.95);
  check('with nothing thin at its corners or fillets', some.places.every((x) => !isUnder(x, 1.95)) && !some.thin.length, said(some.places[0]));
  const floor = findWalls(solidOf(even), 2.6).places.find((x) => Math.abs(x.from[2] - x.to[2]) > 1);
  check('and its floor is found too', is(floor, 2.5), said(floor));
  // Corners 6 round outside and 0.5 inside: 2√2 + 0.5 − √2·... worked out below, thinner than the walls beside them.
  const truth = 6 - Math.SQRT2 * (6 - 2 - 0.5) - 0.5, c = thinnestWall(shell(60, 40, 25, 6, 0.5, 2, 2.5));
  check('a corner that’s rounder outside than inside is thinner than its walls', is(c, truth, 0.02), `${said(c)}, should be ${truth.toFixed(4)}`);
}
{
  // A plate 4 thick with a rib 0.8 wide on it, with fillets at its foot.
  const r = 2, foot = (sx) => Array.from({ length: 9 }, (_, k) => { const a = (k / 8) * (Math.PI / 2), c = [sx * (0.4 + r), 4 + r]; return { p: [c[0] - sx * r * Math.sin(a), c[1] - r * Math.cos(a)], n: [sx * Math.sin(a), Math.cos(a)], ...(k < 8 ? { arc: sx > 0 ? 1 : 2 } : {}) }; });
  const right = foot(1), left = foot(-1).reverse().map((x, k, l) => { const { arc: _, ...rest } = x; return k < l.length - 1 ? { ...rest, arc: 2 } : rest; });
  const outline = [...straight([-20, 0], [20, 0], [20, 4]), ...right, ...straight([0.4, 20], [-0.4, 20]), ...left, ...straight([-20, 4])];
  const m = mesh([...sides(outline, 0, 30), [], []]);
  // The ends by hand, as the outline isn't convex: in strips.
  const strip = (z, up) => { const t = []; const q = (...ps) => t.push(...flat(...(up ? ps : ps.reverse()).map((p) => [...p, z]))); const R = right.map((x) => x.p), L = [...left].reverse().map((x) => x.p); q([-20, 0], [20, 0], [20, 4], R[0], L[0], [-20, 4]); for (let k = 0; k < 8; k++) q(L[k], R[k], R[k + 1], L[k + 1]); q(L[8], R[8], [0.4, 20], [-0.4, 20]); return t; };
  const rib = mesh([...sides(outline, 0, 30), strip(0, false), strip(30, true)]);
  check('the rib is closed, so it’s a fair test', open(solidOf(rib)) === 0 && m.indices.length > 0, String(open(solidOf(rib))));
  const w = thinnestWall(turned(rib)), some = findWalls(solidOf(rib), 1.2);
  check('and each thickness has how far off it can be', some.places.every((x) => Number.isFinite(x.offBy)), some.places.map(said).join(' | '));
  check('and what the thinnest lies between has it, on a closed mesh', some.least <= 0.8 + 1e-6 && some.most >= 0.8 - 1e-6 && isClosed(solidOf(rib)) && !isClosed(solidOf(rib, new Set([rib.faceIds[0]]))), `${some.least} to ${some.most}`);
  check('a rib on a plate is as thick as it is, whatever its fillets', is(w, 0.8), said(w));
  const lowest = some.thin.reduce((l, v, i) => (i % 3 === 1 ? Math.min(l, v) : l), Infinity);
  check('and only the rib is under 1.2, down to its fillets', some.places.length === 1 || some.places.filter((x) => isUnder(x, 1.2)).every((x) => x.from[1] > 4.8), `${some.places.map(said).join(' | ')}, lowest ${lowest.toFixed(2)}`);
}
{
  // What a grid of rays misses: a V groove whose bottom is 0.9 over the underside, and a drilled tip 0.6 over it.
  const v = thinnestWall(prism(straight([-15, 0], [15, 0], [15, 8], [7.1, 8], [0, 0.9], [-7.1, 8], [-15, 8]), 0, 20));
  check('a groove’s bottom edge over the underside is found', is(v, 0.9), said(v));
  const n = 24, o = circle(10, n), bore = circle(3, n, 0, 0, 2), z = 0.6 + 3 / Math.tan((59 * Math.PI) / 180), k = Math.sin((59 * Math.PI) / 180), u = Math.cos((59 * Math.PI) / 180);
  const cone = bore.map((a, i) => { const b = bore[(i + 1) % n], mid = norm([a.n[0] + b.n[0], a.n[1] + b.n[1], 0]), out = (d) => [-d[0] * u, -d[1] * u, k]; return [{ p: [0, 0, 0.6], n: out(mid) }, { p: [...a.p, z], n: out(a.n) }, { p: [...b.p, z], n: out(b.n) }]; });
  const w = thinnestWall(turned(mesh([...sides(o, 0, 12), ...sides(bore, z, 12, true), lid(o, 0, false), cone, ring(o, bore, 12, true)])));
  check('and what a drill’s tip leaves of a floor', is(w, 0.6), said(w));
}

/** A shape drawn from the front, X across and Z up, `deep` along Y, with its outline given counterclockwise as seen from the front. */
const front = (deep, tris, ...loops) => {
  const map = (p) => [p[0], -p[2], p[1]], turn = (m) => ({ ...m, positions: Float32Array.from(Array.from({ length: m.positions.length / 3 }, (_, i) => map([...m.positions.slice(i * 3, i * 3 + 3)])).flat()), normals: Float32Array.from(Array.from({ length: m.normals.length / 3 }, (_, i) => map([...m.normals.slice(i * 3, i * 3 + 3)])).flat()) });
  return turn(mesh([...loops.flatMap((l, i) => sides(l, 0, deep, i > 0)), tris(0, false), tris(deep, true)]));
};
/** Its ends as convex pieces, each a list of corners counterclockwise. */
const made = (...cells) => (z, up) => cells.flatMap((c) => flat(...(up ? c : [...c].reverse()).map((p) => [...p, z])));
const Z = [0, 0, 1], set = { overhang: 45, bridge: 10, bed: [220, 220, 250] };
const lay = (m, up = Z, s = set) => layPart(solidOf(m), up, s);
const told = (l) => `${l.area.toFixed(2)} mm² over, ${l.bridged.toFixed(2)} bridged, ${l.foot.toFixed(2)} on the bed`;
const about = (a, b, tol = 0.01) => Math.abs(a - b) <= tol * Math.max(1, b);

console.log('Tips');
{
  const under = 1.2, T = (d) => Math.tan((d * Math.PI) / 180), tipsOf = (m, u = under) => findWalls(solidOf(turned(m)), u);
  const tell = (w) => w.tips.map((x) => `${x.width.toFixed(4)} ± ${x.offBy.toFixed(4)}`).join(' | ') || 'none';
  const narrow = (w, u = under) => w.tips.filter((x) => x.width < u - x.offBy);
  const areaOf = (a) => { let n = 0; for (let i = 0; i < a.length; i += 9) n += Math.hypot(...cross(sub(a.slice(i + 3, i + 6), a.slice(i, i + 3)), sub(a.slice(i + 6, i + 9), a.slice(i, i + 3)))) / 2; return n; };
  /** Something standing on a base from [-w, 0] to [w, 6], or a rack: the ends are drawn piece by piece, as they aren't convex. */
  const pieces = (loop, ...ps) => mesh([...sides(loop, 0, 12), ps.flatMap((q) => lid(q.map((x) => ({ p: x.p ?? x })), 0, false)), ps.flatMap((q) => lid(q.map((x) => ({ p: x.p ?? x })), 12, true))]);
  const onBase = (up) => { const loop = [...straight([-10, 0], [10, 0], [10, 6]), ...up, ...straight([-10, 6])]; return pieces(loop, [[-10, 0], [10, 0], [10, 6], up[0], up.at(-1), [-10, 6]], up); };
  /** A base with something `tall` on it that tapers by an angle to a width. */
  const taper = (deg, top, tall = 5) => { const b = top / 2 + tall * T(deg / 2); return onBase(straight([b, 6], [top / 2, 6 + tall], [-top / 2, 6 + tall], [-b, 6])); };
  // The gripper finger's rack: module 1, 20° flanks, so its teeth are 2 (π/4 - 0.025 - tan 20°) wide at their ends. In its sketch
  // the top land goes from x -17.1088 to -16.3160.
  const pitch = Math.PI, half = pitch / 4 - 0.025, a = half - T(20), b = half + 1.25 * T(20), n = 6;
  const teeth = Array.from({ length: n }, (_, i) => (n - 1 - i) * pitch + 1.3).map((x) => [[x + b, 0], [x + a, 2.25], [x - a, 2.25], [x - b, 0]]);
  const back = [[-3, -4], [n * pitch, -4], [n * pitch, 0], ...teeth.flatMap((q) => [q[0], q[3]]), [-3, 0]];
  const rack = pieces(straight(...back.slice(0, 3), ...teeth.flat(), [-3, 0]), back, ...teeth);
  let w = tipsOf(rack);
  check('the shapes are closed, so it’s a fair test', [rack, taper(40, 0.5)].every((m) => isClosed(solidOf(m))) && Math.abs(2 * a - (17.108816909515934 - 16.315961051253442)) < 1e-9, `the finger's top land is ${(17.108816909515934 - 16.315961051253442).toFixed(4)}`);
  check('a rack’s six teeth are six tips, as wide as their top lands', narrow(w).length === n && narrow(w).every((x) => Math.abs(x.width - 2 * a) <= x.offBy + 5e-4), `${tell(w)}, should be ${(2 * a).toFixed(4)}`);
  check('and no walls', !w.places.some((x) => isUnder(x, under)), said(w.places[0]));
  check('their lands are drawn', areaOf(w.thin) >= n * 2 * a * 12 * 0.95, `${areaOf(w.thin).toFixed(1)} mm²`);
  w = tipsOf(taper(40, 0.5));
  check('a wedge of 40° cut off at 0.5 is a tip of 0.5', narrow(w).length === 1 && Math.abs(w.tips[0].width - 0.5) < 5e-4, tell(w));
  w = tipsOf(taper(70, 0.5));
  check('one of 70° isn’t', !w.tips.length && !w.thin.length, tell(w));
  w = tipsOf(taper(58, 0.5));
  check('one of 58° is', narrow(w).length === 1 && Math.abs(w.tips[0].width - 0.5) < 5e-4, tell(w));
  w = tipsOf(taper(40, 1.3));
  check('one 1.3 wide isn’t under 1.2', !narrow(w).length && !w.thin.length, tell(w));
  const c = 0.5;
  w = tipsOf(prism(straight([c, 0], [20 - c, 0], [20, c], [20, 12 - c], [20 - c, 12], [c, 12], [0, 12 - c], [0, c]), 0, 10));
  check('a box with chamfers of 0.5 has none', !w.tips.length && !w.thin.length, tell(w));
  w = tipsOf(prism(straight([0, 0], [20, 0], [20, 1.5 - 0.3], [20 - 0.3, 1.5], [0, 1.5]), 0, 10));
  check('nor has a plate 1.5 thick with one', !w.tips.length && !w.thin.length, tell(w));
  for (const [r, thick] of [[0.5, 20], [0.6, 1.3], [0.65, 1.3], [2, 12]]) {
    w = tipsOf(prism(rounded(20, thick, r, 12), 0, 10));
    check(`nor one ${thick} thick with edges rounded by ${r}`, !narrow(w).length && !w.thin.length, tell(w));
  }
  w = tipsOf(onBase(straight([5 * T(20), 6], [0, 11], [-5 * T(20), 6])));
  check('a pointed ridge of 40° is one of 0', narrow(w).length === 1 && w.tips[0].width === 0 && w.thin.length > 0, tell(w));
  // Rounded by 0.3, so it's 2 · 0.3 · cos 20° wide where the rounding begins.
  const r = 0.3, on = 20 * Math.PI / 180, cy = 10, foot = r * Math.cos(on) + (cy + r * Math.sin(on) - 6) * T(20);
  const nose = Array.from({ length: 15 }, (_, k) => { const g = on + ((Math.PI - 2 * on) * k) / 14, d = [Math.cos(g), Math.sin(g)]; return { p: [r * d[0], cy + r * d[1]], n: d, ...(k < 14 ? { arc: 1 } : {}) }; });
  w = tipsOf(onBase([...straight([foot, 6]), ...nose, ...straight([-foot, 6])]));
  check('a rounded one is as wide as where its rounding begins, or a little less', narrow(w).length === 1 && w.tips[0].width <= 2 * r * Math.cos(on) + 0.01 && w.tips[0].width > 2 * r * Math.cos(on) * 0.85, `${tell(w)}, begins at ${(2 * r * Math.cos(on)).toFixed(4)}`);
  // A bore close to a side: its walls come together and part again, so that's a wall and no tip.
  w = tipsOf(mesh([...sides(straight([-10, -3], [10, -3], [10, 10], [-10, 10]), 0, 8), ...sides(circle(2, 40), 0, 8, true), ...[[0, false], [8, true]].map(([z, up]) => {
    const h = circle(2, 40), o = h.map((x) => { const k = Math.min(10 / Math.abs(x.n[0] || 1e-9), (x.n[1] < 0 ? 3 : 10) / Math.abs(x.n[1] || 1e-9)); return { p: [x.n[0] * k, x.n[1] * k] }; });
    return ring(o, h, z, up);
  })]), 1.3);
  check('a bore 1 from a side leaves a wall, not a tip', !w.tips.length && Math.abs(w.places[0].thickness - 1) < 0.01, `${tell(w)}, ${said(w.places[0])}`);
}

console.log('Overhangs');
{
  let l = lay(box(30, 20, 8));
  check('a box has none, and stands on all of its underside', l.area === 0 && l.bridged === 0 && about(l.foot, 600) && !l.tips && l.on.length === 1, told(l));
  check('its size is as it lies', l.size.map((v) => v.toFixed(2)).join() === '30.00,20.00,8.00', l.size.join());
  l = lay(box(30, 20, 8), [1, 0, 0]);
  check('on its side it stands on that', about(l.foot, 160) && about(l.size[2], 30), told(l));
  // A post 10 wide with a roof 30 wide: 10 sticks out on each side, 20 deep.
  const T = front(20, made([[0, 0], [10, 0], [10, 20], [0, 20]], [[-10, 20], [0, 20], [10, 20], [20, 20], [20, 25], [-10, 25]]), straight([0, 0], [10, 0], [10, 20], [20, 20], [20, 25], [-10, 25], [-10, 20], [0, 20]));
  check('the table is closed, so it’s a fair test', open(solidOf(T)) === 0);
  l = lay(T);
  check('what sticks out on both sides of a post overhangs', about(l.area, 400) && l.bridged === 0 && l.overhangs.length === 2 && l.overhangs.every((o) => about(o.steepest, 90)), told(l));
  l = lay(T, [0, 0, -1]);
  check('upside down nothing does', l.area === 0 && about(l.foot, 600), told(l));
}
/** A block 40 wide with a slot through it from below, `w` wide with its ceiling 12 up. */
const gate = (w) => front(20, made([[0, 0], [10, 0], [10, 12], [0, 12]], [[10 + w, 0], [20 + w, 0], [20 + w, 12], [10 + w, 12]], [[0, 12], [10, 12], [10 + w, 12], [20 + w, 12], [20 + w, 18], [0, 18]]), straight([0, 0], [10, 0], [10, 12], [10 + w, 12], [10 + w, 0], [20 + w, 0], [20 + w, 12], [20 + w, 18], [0, 18], [0, 12]));
{
  let l = lay(gate(8));
  check('a ceiling 8 wide between two walls is a bridge', l.area === 0 && about(l.bridged, 160), told(l));
  l = lay(gate(8), Z, { ...set, bridge: 6 });
  check('but not if only 6 may be bridged', about(l.area, 160) && l.bridged === 0, told(l));
  l = lay(gate(14));
  check('nor is one 14 wide', about(l.area, 280), told(l));
  // A shelf 3 out from the left wall, and the right wall 5 beyond its end: a wall on both sides, but nothing to go across to.
  const shelf = front(20, made([[0, 0], [30, 0], [30, 4], [18, 4], [10, 4], [0, 4]], [[0, 4], [10, 4], [10, 12], [0, 12]], [[0, 12], [10, 12], [13, 12], [13, 16], [0, 16]], [[18, 4], [30, 4], [30, 16], [18, 16]]), straight([0, 0], [30, 0], [30, 4], [30, 16], [18, 16], [18, 4], [10, 4], [10, 12], [13, 12], [13, 16], [0, 16], [0, 12], [0, 4]));
  l = lay(shelf);
  check('a shelf that ends before the other wall isn’t held there', open(solidOf(shelf)) === 0 && about(l.area, 60) && l.bridged === 0, told(l));
}
{
  const leaning = (dx) => front(20, made([[0, 0], [20, 0], [20 + dx, 10], [0, 10]]), straight([0, 0], [20, 0], [20 + dx, 10], [0, 10]));
  check('a chamfer at 45° is fine', lay(leaning(10)).area === 0);
  const l = lay(leaning(12));
  check('at 50° it isn’t, and the first 0.3 mm don’t count', about(l.area, 20 * Math.hypot(10, 12) * 0.97, 0.005) && about(l.overhangs[0].steepest, 50.19), `${told(l)}, ${l.overhangs[0]?.steepest.toFixed(2)}°`);
  check('with 55° allowed it is', lay(leaning(12), Z, { ...set, overhang: 55 }).area === 0);
}
for (const r of [3, 12]) {
  // A block with a hole across it.
  const n = 48, hole = circle(r, n, 0, 20).map((x, i, all) => ({ ...x })), edge = hole.map(({ n: [x, y] }) => { const k = 20 / Math.max(Math.abs(x), Math.abs(y)); return [x * k, 20 + y * k]; });
  const ends = (z, up) => hole.flatMap((a, i) => { const j = (i + 1) % n; return flat(...(up ? [edge[i], edge[j], hole[j].p, a.p] : [a.p, hole[j].p, edge[j], edge[i]]).map((p) => [...p, z])); });
  const outside = [[[20, 0], [20, 40]], [[20, 40], [-20, 40]], [[-20, 40], [-20, 0]], [[-20, 0], [20, 0]]].map(([a, b]) => { const d = sub(b, a), on = edge.filter((p) => Math.abs((p[0] - a[0]) * d[1] - (p[1] - a[1]) * d[0]) < 1e-6).sort((p, q) => (p[0] - q[0]) * d[0] + (p[1] - q[1]) * d[1]); return on.slice(1).flatMap((q, k) => flat([...on[k], 0], [...q, 0], [...q, 20], [...on[k], 20])); });
  const up = (m) => ({ ...m, ...Object.fromEntries(['positions', 'normals'].map((k) => [k, Float32Array.from(Array.from({ length: m[k].length / 3 }, (_, i) => { const [x, y, z] = m[k].slice(i * 3, i * 3 + 3); return [x, -z, y]; }).flat())])) });
  const m = up(mesh([...outside, ...sides(hole, 0, 20, true), ends(0, false), ends(20, true)])), l = lay(m), truth = ((44.5 * 2 * Math.PI) / 180) * r * 20;
  if (r === 3) check('a small hole lying down doesn’t overhang', open(solidOf(m)) === 0 && l.area === 0 && about(l.bridged, truth, 0.01), `${told(l)}, should be ${truth.toFixed(2)}`);
  // Near the top of a wide one the sides come within 10 of each other, asin(5 / 12) to either side.
  else check('the top of one 24 across does, up to where its sides are 10 apart', about(l.bridged, 2 * Math.asin(5 / 12) * r * 20, 0.04) && about(l.area + l.bridged, truth, 0.01), `${told(l)}, together ${truth.toFixed(2)}`);
}

console.log('On the bed');
{
  const long = box(280, 20, 8);
  check('a part longer than the bed fits across it', (() => { const l = lay(long); return l.fits && l.turned > 0 && l.turned < 90; })(), `turned ${lay(long).turned}°`);
  check('and one too long doesn’t', !lay(box(320, 20, 8)).fits && !lay(box(20, 20, 260)).fits);
  const lean = front(20, made([[0, 0], [5, 0], [45, 30], [40, 30]]), straight([0, 0], [5, 0], [45, 30], [40, 30]));
  check('one whose weight isn’t over its foot tips', lay(lean).tips && !lay(gate(8)).tips);
  const L = front(20, made([[0, 0], [5, 0], [50, 0], [50, 5], [5, 5], [0, 5]], [[0, 5], [5, 5], [5, 40], [0, 40]]), straight([0, 0], [5, 0], [50, 0], [50, 5], [5, 5], [5, 40], [0, 40], [0, 5]));
  const ways = waysToLay(L, solidOf(L), set), said2 = ways.map((w) => `face ${w.face}: ${w.area.toFixed(0)} over, ${w.foot.toFixed(0)} foot`).join(' | ');
  check('an angle bracket lies best on its longer leg', open(solidOf(L)) === 0 && ways[0].area === 0 && about(ways[0].foot, 1000) && ways[0].up[2] > 0.99, said2);
  check('and no way with a leg in the air comes before those without', ways.every((w, i) => !i || w.area >= ways[i - 1].area - 1), said2);
  check('a round one can only stand on its ends', waysToLay(prism(circle(10), 0, 5), solidOf(prism(circle(10), 0, 5)), set).length === 2);
}

console.log('3MF');
{
  const pin = solidOf(prism(circle(4), 0, 12)), plate = solidOf(box(30, 20, 5));
  const at = { x: [0, 1, 0], y: [-1, 0, 0], z: [0, 0, 1], origin: [100, 50, 5] };
  const bytes = await threeMf([{ name: 'Gehäuse <A> & "B"', color: '#3f6fb0', solid: plate, at: [turnedUp(plate, [1, 0, 0])] }, { name: 'Pin', solid: pin, at: [at, { ...at, origin: [0, 0, 0] }] }]);
  const { read: f, why } = read3mf(bytes);
  check('another program reads it', !!f, why);
  if (f) {
    check('with the unit, names and color', f.unit === 'millimeter' && f.objects.map((o) => o.name).join('|') === 'Gehäuse <A> & "B"|Pin' && f.objects.map((o) => o.color).join() === '#3F6FB0,', JSON.stringify(f.objects));
    check('closed meshes facing out, with the right volume', f.objects.every((o) => o.closed) && about(f.objects[0].volume, 3000, 1e-6) && about(f.objects[1].volume, Math.PI * 16 * 12, 2e-3), f.objects.map((o) => o.volume.toFixed(3)).join());
    const r = (a) => a.map((v) => Math.round(v * 100) / 100).join();
    check('a part turned with its X up stands on the bed, 30 high', f.items[0].lo[2] === 0 && Math.abs(f.items[0].hi[2] - 30) < 1e-4, JSON.stringify(f.items[0]));
    check('and each use of a part is where it was put', f.items.length === 3 && r(f.items[1].lo) === '96,46,5' && r(f.items[1].hi) === '104,54,17' && f.items[2].lo[2] === 0, JSON.stringify(f.items.slice(1)));
  }
}

{
  // More walls than are looked into closely whatever they are, on a part so large that the rays are far apart.
  const many = Array.from({ length: 100 }, (_, i) => {
    const x = (i % 10) * 50, y = Math.floor(i / 10) * 50, loop = straight([x, y], [x + 20, y], [x + 20, y + 20], [x, y + 20]), h = 1 + (i % 7) * 0.05;
    return [lid(loop, 0, false), lid(loop, h, true), ...sides(loop, 0, h)];
  }).flat();
  const w = findWalls(solidOf(mesh(many)), 0.8);
  check('with a hundred walls the least any can be is told, not 0', w.least > 0.99 && w.least <= 1 && Math.abs(w.most - 1) < 0.01, `${w.least} to ${w.most}`);
}

console.log('Thickness all over');
{
  /** The thickness nearest to a point, from the triangles facing that way. */
  const at = (f, p, n) => { let best = NaN, least = Infinity; for (let i = 0; i < f.faces.length; i++) { const c = [0, 1, 2].map((k) => (f.positions[i * 9 + k] + f.positions[i * 9 + 3 + k] + f.positions[i * 9 + 6 + k]) / 3), d = Math.hypot(...sub(c, p)); if (d < least && [0, 1, 2].reduce((s, k) => s + f.normals[i * 9 + k] * n[k], 0) > 100) { least = d; best = (f.mm[i * 3] + f.mm[i * 3 + 1] + f.mm[i * 3 + 2]) / 3; } } return best; };
  const areaOfAll = (f) => { let a = 0; for (let i = 0; i < f.faces.length; i++) { const q = [0, 1, 2].map((k) => [...f.positions.slice(i * 9 + k * 3, i * 9 + k * 3 + 3)]); a += Math.hypot(...cross(sub(q[1], q[0]), sub(q[2], q[0]))) / 2; } return a; };
  let f = thicknessOf(solidOf(turned(box(30, 20, 8), undefined, 0, [0, 0, 0])));
  check('a box is as thick as each side is far from the other', near(at(f, [15, 10, 8], [0, 0, 1]), 8) && near(at(f, [0, 10, 4], [-1, 0, 0]), 30) && near(at(f, [15, 0, 4], [0, -1, 0]), 20) && near(f.least, 8) && near(f.most, 30), `${f.least} to ${f.most}`);
  check('and all its surface is there', near(areaOfAll(f), 2 * (600 + 240 + 160), 0.01), String(areaOfAll(f)));
  // A step: 3 mm thick up to x 20, and 10 from there on.
  f = thicknessOf(solidOf(prism(straight([0, 0], [50, 0], [50, 10], [20, 10], [20, 3], [0, 3]), 0, 15)));
  let off = 0, blurred = 0;
  for (let i = 0; i < f.faces.length; i++) if (f.normals[i * 9 + 1] === -127) for (let k = 0; k < 3; k++) { const x = f.positions[i * 9 + k * 3], mm = f.mm[i * 3 + k]; if (Math.abs(x - 20) > f.span / 4 && !near(mm, x < 20 ? 3 : 10)) off = Math.max(off, Math.abs(x - 20)); if (mm > 3.01 && mm < 9.99) blurred++; }
  check('a step in thickness is sharp, to a quarter of the span', off === 0 && blurred === 0, `off by ${off} mm, ${blurred} between, span ${f.span}`);
  // 2 mm at one end and 10 at the other, over 40.
  f = thicknessOf(solidOf(prism(straight([0, 0], [40, 0], [40, 10], [0, 2]), 0, 15)));
  const wedge = [5, 20, 35].map((x) => at(f, [x, 0, 7], [0, -1, 0]));
  check('a wedge gets thicker steadily', wedge.every((v, i) => Math.abs(v - (2 + [5, 20, 35][i] * 0.2)) < 0.12), wedge.map((v) => v.toFixed(2)).join(', '));
  const steep = thicknessOf(solidOf(prism(straight([0, 0], [40, 0], [0, 40]), 0, 15)));
  check('an edge of 45° has no wall across it, which isn’t said to be thin', at(steep, [30, 0, 7], [0, -1, 0]) === -1 && near(at(steep, [10, 10, 15], [0, 0, 1]), 15));
  const o = circle(20, 60), i = circle(18.5, 60, 0, 0, 2), tube = mesh([...sides(o, 0, 30), ...sides(i, 0, 30, true), ring(o, i, 0, false), ring(o, i, 30, true)]), s = solidOf(tube);
  f = thicknessOf(s);
  const shell = []; for (let k = 0; k < f.faces.length; k++) if (f.faces[k] < 2) shell.push(...f.mm.slice(k * 3, k * 3 + 3));
  check('a tube is as thick as its wall all round', shell.length > 1000 && shell.every((v) => Math.abs(v - 1.5) < 0.012), `${shell.length / 3} triangles, ${shell.reduce((a, b) => Math.min(a, b)).toFixed(4)} to ${shell.reduce((a, b) => Math.max(a, b)).toFixed(4)}`);
  const look = probe(s, [100, 0.3, 14], [-1, 0, 0]);
  check('under the pointer it’s exact, with how far off it can be', Math.abs(look.mm - 1.5) <= look.offBy + 1e-3 && look.offBy < 0.012 && Math.abs(look.at[0] - 20) < 0.01, JSON.stringify(look));
  check('and nothing beside the part', probe(s, [100, 25, 14], [-1, 0, 0]) === null);
  check('nine tenths of a tube’s walls are thin, whatever its ends are', near(f.mostly, 1.5, 0.01) && f.most > 25, `${f.mostly} of ${f.most}`);
}
{
  // A ball of 200,000 triangles, as large as a part gets.
  const n = 317, p = (a, b) => { const u = (2 * Math.PI * (a % n)) / n, v = (Math.PI * b) / n, d = [Math.sin(v) * Math.cos(u), Math.sin(v) * Math.sin(u), Math.cos(v)]; return { p: d.map((x) => x * 40), n: d }; };
  const tris = []; for (let a = 0; a < n; a++) for (let b = 0; b < n; b++) { const q = [p(a, b), p(a, b + 1), p(a + 1, b + 1), p(a + 1, b)]; if (b < n - 1) tris.push([q[0], q[1], q[2]]); if (b > 0) tris.push([q[0], q[2], q[3]]); }
  const from = performance.now(), s = solidOf(mesh([tris])), made = performance.now(), f = thicknessOf(s), done = performance.now();
  let lo = Infinity, hi = 0; for (const v of f.mm) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
  check('a ball of 200,000 triangles is measured in seconds', Math.abs(lo - 80) < 0.05 && Math.abs(hi - 80) < 0.05 && done - from < 60_000, `${s.count} triangles, ${lo.toFixed(3)} to ${hi.toFixed(3)} mm, made ready in ${Math.round(made - from)} ms, measured in ${Math.round(done - made)} ms`);
}

console.log('Its colors');
{
  const { placeOf, ticksOf, TONES, toneOf, topOf } = await import('../src/print/scale.ts');
  // As those with no red, green or blue cones see them (Machado and others, 2009), and how far apart two colors look, in CIELAB.
  const EYES = { all: [1, 0, 0, 0, 1, 0, 0, 0, 1], 'no red': [0.152286, 1.052583, -0.204868, 0.114503, 0.786281, 0.099216, -0.003882, -0.048116, 1.051998], 'no green': [0.367322, 0.860646, -0.227968, 0.280085, 0.672501, 0.047413, -0.01182, 0.04294, 0.968881], 'no blue': [1.255528, -0.076749, -0.178779, -0.078411, 0.930809, 0.147602, 0.004733, 0.691367, 0.3039] };
  const lab = (c, m) => {
    const l = c.map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)), e = [0, 1, 2].map((i) => Math.min(1, Math.max(0, m[i * 3] * l[0] + m[i * 3 + 1] * l[1] + m[i * 3 + 2] * l[2])));
    const f = [(0.4124 * e[0] + 0.3576 * e[1] + 0.1805 * e[2]) / 0.9505, 0.2126 * e[0] + 0.7152 * e[1] + 0.0722 * e[2], (0.0193 * e[0] + 0.1192 * e[1] + 0.9505 * e[2]) / 1.089].map((t) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116));
    return [116 * f[1] - 16, 500 * (f[0] - f[1]), 200 * (f[1] - f[2])];
  };
  const GREY = { light: [0.77, 0.8, 0.82], dark: [0.42, 0.447, 0.467] };
  for (const [theme, t] of Object.entries(TONES)) for (const [eye, m] of Object.entries(EYES)) {
    const thin = [0, 0.3, 0.6, 0.9, 1.19].map((v) => toneOf(t, v, 1.2, 10)), fine = [1.2, 2, 4, 7, 10].map((v) => toneOf(t, v, 1.2, 10));
    let least = Infinity, grey = Infinity;
    for (const a of thin) for (const b of fine) least = Math.min(least, Math.hypot(...sub(lab(a, m), lab(b, m))));
    for (const a of [...thin, ...fine]) grey = Math.min(grey, Math.hypot(...sub(lab(a, m), lab(GREY[theme], m))));
    check(`${theme}, ${eye}: too thin and fine look unlike each other, and unlike no wall`, least > 25 && grey > 12, `at least ${least.toFixed(0)} and ${grey.toFixed(0)} apart`);
  }
  check('the scale goes on to a round number most walls are under', topOf(1.2, 8.3) === 10 && topOf(1.2, 0) === 4 && topOf(0.4, 21) === 4, [topOf(1.2, 8.3), topOf(1.2, 0), topOf(0.4, 21)].join());
  const ticks = ticksOf(1.2, 10);
  check('its numbers have room, and it has a hard step at the limit', ticks[0] === 0 && ticks.includes(1.2) && ticks.at(-1) === 10 && ticks.length >= 4 && ticks.every((v, i) => !i || placeOf(v, 1.2, 10) - placeOf(ticks[i - 1], 1.2, 10) > 0.1) && Math.abs(placeOf(1.1999, 1.2, 10) - placeOf(1.2, 1.2, 10)) < 1e-3, ticks.join(', '));
}

console.log(`\n${passed} passed, ${failures.length} failed`);
process.exit(failures.length ? 1 : 0);
