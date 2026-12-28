// Opening STL files: reading them, putting flat areas together, and the solids the kernel makes of it. Without a browser.
// Usage: node scripts/test-stl-solids.mjs
import { registerHooks } from 'node:module';
import { nativeKernel } from './kernel-sides.mjs';
import { messy } from './stl-messy.mjs';
import { ascii, binary, box, drum, grid, join, shifted, sphere, turned, volumeOf } from './stl-shapes.mjs';

registerHooks({ resolve: (s, c, next) => next(/^\.\.?\//.test(s) && !/\.\w+$/.test(s) ? `${s}.ts` : s, c) });
const { choices, look, prepare, put, putSimpler, written } = await import('../src/stl/prepare.ts');
const { readStl, NotUsable } = await import('../src/stl/read.ts');

let passed = 0;
const failures = [];
const check = (name, ok, detail = '') => {
  if (ok) { passed++; console.log(`  ok   ${name}${detail ? `  (${detail})` : ''}`); }
  else { failures.push(name); console.log(`  FAIL ${name}  ${detail}`); }
};
const near = (a, b, tol = 1e-5) => Math.abs(a - b) <= tol * Math.max(1e-9, Math.abs(b));
const why = (bytes) => { try { prepare(look(bytes).at, 1, 'x'); return null; } catch (e) { return e instanceof NotUsable ? e.message : `CRASH ${e.stack}`; } };
const k = nativeKernel({ threads: 2 });
await k.ready;
const facts = (r) => JSON.parse(r.slice(r.indexOf('{')));
/** What the kernel makes of it: its state, volume, and flat faces, and whether a hole can be cut through it. */
async function build(made, cut) {
  await k.call('document_new', {});
  const tell = async (feature) => facts(await k.call('feature_add', { feature, mass: true })).features.at(-1);
  const out = { steps: [] };
  if (made.solids) out.steps.push(await tell({ type: 'import_step', text: made.solids, mode: 'new_body' }));
  if (made.surfaces) out.steps.push(await tell({ type: 'import_step', text: made.surfaces, mode: 'surface' }));
  out.bodies = JSON.parse(await k.call('bodies_list', {}).catch(() => '[]'));
  out.faces = JSON.parse(await k.call('faces_list', {}).catch(() => '[]'));
  out.volume = out.bodies.reduce((n, b) => n + (b.volume ?? 0), 0);
  if (cut) {
    const s = await tell({ type: 'solid', shape: 'cylinder', radius: cut.r, height: cut.h, at: { origin: cut.at }, mode: 'remove' });
    out.cut = s.state === 'failed' ? s.error : JSON.parse(await k.call('bodies_list', {})).reduce((n, b) => n + (b.volume ?? 0), 0);
  }
  return out;
}
const fine = (b) => b.steps.every((s) => s.state !== 'failed' && !(s.notes ?? []).some((n) => /left out/.test(n)));
const said = (b) => JSON.stringify(b.steps.map((s) => [s.state, s.error, s.notes])).slice(0, 300);

console.log('reading');
{
  const m = box(20, 30, 10), a = readStl(binary(m)), b = readStl(ascii(m, 'my part'));
  check('binary and text come to the same', a.at.length === 108 && a.at.every((x, i) => x === b.at[i]) && a.binary && !b.binary && b.name === 'my part');
  check('a binary file that starts with “solid” is read as binary', readStl(binary(m, 'solid exported by something')).at.length === 108);
  check('text with other line ends, indents and capitals', readStl(new TextEncoder().encode(new TextDecoder().decode(ascii(m)).replace(/\n */g, '\r\n\t').toUpperCase())).at.length === 108);
  const lies = binary(m); new DataView(lies.buffer).setUint32(80, 4_000_000_000, true);
  check('one that says it has four billion triangles is refused at once', /cut short/.test(why(lies) ?? ''), why(lies));
  check('one that’s cut short is refused', /cut short/.test(why(binary(m).slice(0, 400)) ?? ''));
  check('an empty one, a picture and a text are refused in words', [new Uint8Array(0), new Uint8Array(5000).fill(0x89), new TextEncoder().encode('Dear all,\nplease find the parts attached.\n'.repeat(20))].every((x) => why(x) && !/CRASH/.test(why(x))), JSON.stringify([new Uint8Array(5000).fill(0x89), new TextEncoder().encode('Dear all,\n'.repeat(20))].map(why)));
  const bad = binary(m); new DataView(bad.buffer).setFloat32(84 + 12, NaN, true);
  const r = look(bad);
  check('a triangle with a number that isn’t one is left out and counted', r.wrong === 1 && r.triangles === 11);
}

console.log('flat sides');
for (const [name, m, scale, faces] of [
  ['a block', box(20, 30, 10), 1, 6],
  ['a block of many triangles', grid(box(20, 30, 10), 3), 1, 6],
  ['one that’s tilted, and rounded in the file', turned(grid(box(20, 30, 10), 3), [0.3, 0.7, 0.2]), 1, 6],
  ['one far from the origin', shifted(turned(grid(box(20, 30, 10), 2), [0.3, 0.7, 0.2]), [900, -700, 400]), 1, 6],
  ['one in inches', box(1, 2, 0.5), 25.4, 6],
]) for (const [way, bytes] of [['binary', binary(m)], ['text', ascii(m)]]) {
  const made = prepare(look(bytes).at, scale, name), b = await build(made), v = volumeOf(m) * scale ** 3;
  check(`${name}, ${way}: ${faces} faces and the right volume`, made.count.solids === 1 && b.faces.length === faces && near(b.volume, v, way === 'text' ? 1e-4 : 2e-5) && fine(b), `${b.faces.length} faces, ${b.volume} for ${v}, moved ${made.moved.toExponential(1)} ${said(b)}`);
}

console.log('what the kernel itself writes');
const shapes = {
  'a plate with holes and rounded edges': [{ type: 'solid', shape: 'box', dx: 60, dy: 40, dz: 8 }, { type: 'solid', shape: 'cylinder', radius: 6, height: 20, at: { origin: [15, 20, -5] }, mode: 'remove' }, { type: 'solid', shape: 'cylinder', radius: 4, height: 20, at: { origin: [45, 20, -5] }, mode: 'remove' }, { type: 'fillet', edges: { on_face: 'f1:end' }, radius: 2 }],
  'a ball with a bite': [{ type: 'solid', shape: 'sphere', radius: 20 }, { type: 'solid', shape: 'box', dx: 30, dy: 30, dz: 30, at: { origin: [2, 3, 4] }, mode: 'remove' }],
  'a tilted cylinder on a block': [{ type: 'solid', shape: 'box', dx: 40, dy: 40, dz: 10 }, { type: 'solid', shape: 'cylinder', radius: 8, height: 30, at: { origin: [20, 20, 2], z: [0.3, 0.2, 1] }, mode: 'add' }],
};
for (const [name, features] of Object.entries(shapes)) {
  await k.call('document_new', {});
  for (const f of features) { const s = facts(await k.call('feature_add', { feature: f, mass: true })).features.at(-1); if (s.state === 'failed') console.log('  test shape:', s.error); }
  const bytes = new Uint8Array(await k.send('stl')), whole = JSON.parse(await k.call('bodies_list', {}))[0].volume, own = JSON.parse(await k.call('faces_list', {})).filter((f) => f.surface === 'plane').length;
  const l = look(bytes), made = prepare(l.at, 1, name), b = await build(made, { r: 3, h: 100, at: name.includes('ball') ? [-5.3, -4.1, -50] : [30.3, 20.1, -40] });
  check(`${name} comes back as a solid`, made.count.solids === 1 && !made.count.surfaces && fine(b) && near(b.volume, whole, 0.01), `${l.triangles} triangles, ${b.faces.length} faces, ${own} flat before, ${b.volume.toFixed(1)} for ${whole.toFixed(1)} ${said(b)}`);
  check('  and a hole can be cut in it', typeof b.cut === 'number' && b.cut < b.volume, String(b.cut));
}

console.log('several, hollow, touching');
{
  const two = await build(prepare(look(binary(join(box(10, 10, 10), shifted(box(5, 5, 5), [30, 0, 0])))).at, 1, 'pair'));
  check('two pieces are two parts', two.bodies.length === 2 && near(two.volume, 1125));
  const inner = shifted(box(4, 4, 4), [3, 3, 3]), hollow = await build(prepare(look(binary(join(box(10, 10, 10), { ...inner, t: inner.t.map(([a, b, c]) => [a, c, b]) }))).at, 1, 'hollow'));
  check('one inside out within another is a hollow', hollow.bodies.length === 1 && near(hollow.volume, 936), `${hollow.volume} ${said(hollow)}`);
  const loose = await build(prepare(look(binary(join(box(10, 10, 10), inner))).at, 1, 'loose'));
  check('one the right way round there is a part of its own', loose.bodies.length === 2, `${loose.bodies.length}`);
  const edge = await build(prepare(look(binary(join(box(10, 10, 10), shifted(box(10, 10, 10), [10, 10, 0])))).at, 1, 'edge'));
  check('two blocks that share an edge are two parts', edge.bodies.length === 2 && near(edge.volume, 2000), `${edge.volume} ${said(edge)}`);
  const out = box(10, 10, 10), over = await build(prepare(look(binary({ ...out, t: out.t.map(([a, b, c]) => [a, c, b]) })).at, 1, 'over'));
  check('one written inside out is turned the right way', near(over.volume, 1000));
  const some = await build(prepare(look(binary({ ...out, t: out.t.map(([a, b, c], i) => (i % 5 === 2 ? [a, c, b] : [a, b, c])) })).at, 1, 'some'));
  check('and so are single triangles', near(some.volume, 1000) && some.faces.length === 6);
}

console.log('broken');
{
  const m = grid(box(20, 30, 10), 2), open = { ...m, t: m.t.filter((_, i) => i > 15) }, made = prepare(look(binary(open)).at, 1, 'open'), b = await build(made);
  check('one with a gap comes in as a surface', !made.solids && made.count.surfaces === 1 && made.count.rims > 0 && fine(b) && b.bodies.length === 1, said(b));
  const both = prepare(look(binary(join(open, shifted(box(5, 5, 5), [60, 0, 0])))).at, 1, 'both'), c = await build(both);
  check('beside a whole one, which is a solid', both.count.solids === 1 && both.count.surfaces === 1 && fine(c) && c.bodies.length === 2, said(c));
  const small = await build(prepare(look(binary({ ...m, t: m.t.filter((_, i) => i !== 3 && i !== 40) })).at, 1, 'small'));
  check('single missing triangles are put in', small.bodies.length === 1 && near(small.volume, 6000) && small.faces.length === 6, `${small.volume} ${said(small)}`);
  const twice = { ...m, t: [...m.t, ...m.t.slice(0, 4), [0, 0, 1], [2, 2, 2]] }, d = prepare(look(binary(twice)).at, 1, 'twice');
  check('triangles that are there twice or have no area are left out', d.count.solids === 1 && d.count.dropped === 6, JSON.stringify(d.count));
  const crack = binary(turned(grid(box(200, 300, 100), 3), [0.3, 0.7, 0.2]), '', 1e-4), e = await build(prepare(look(crack).at, 1, 'crack'));
  check('corners written a little apart are one', near(e.volume, 6e6, 1e-4) && e.bodies.length === 1, `${e.volume} ${said(e)}`);
  check('a single triangle and a flat sheet folded on itself don’t come in as solids', prepare(look(binary({ p: [[0, 0, 0], [5, 0, 0], [0, 5, 0]], t: [[0, 1, 2]] })).at, 1, 'x').count.solids === 0 && /no room/.test(why(binary({ p: [[0, 0, 0], [5, 0, 0], [0, 5, 0]], t: [[0, 1, 2], [0, 2, 1]] })) ?? ''));
}

console.log('messy');
for (const [name, m, want] of messy) {
  const made = prepare(look(binary(m)).at, 1, name), b = await build(made), c = made.count, solid = b.bodies.filter((x) => !x.sheet).reduce((n, x) => n + x.volume, 0);
  check(name, c.solids === want.s && c.surfaces === (want.open ?? 0) && c.overlapping === (want.over ?? 0) && c.crossing === (want.own ?? 0) && near(solid, want.v ?? 0, 1e-4) && b.bodies.length === c.solids + c.surfaces && fine(b), `${solid.toFixed(3)} ${JSON.stringify(c)} ${said(b)}`);
}

console.log('simpler');
{
  /** The farthest corner of one from the other's surface, looked for the long way. */
  const apart = (from, to) => {
    const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], sub = (a, b) => a.map((x, k) => x - b[k]);
    const side = (q, a, b) => { const d = sub(b, a), s = Math.min(1, Math.max(0, dot(sub(q, a), d) / dot(d, d))); return Math.hypot(...sub(q, a.map((x, k) => x + s * d[k]))); };
    const far = (q, [a, b, c]) => { const n = cross(sub(b, a), sub(c, a)), l = Math.hypot(...n); return l && [[a, b], [b, c], [c, a]].every(([x, y]) => dot(cross(sub(y, x), sub(q, x)), n) >= 0) ? Math.abs(dot(sub(q, a), n)) / l : Math.min(side(q, a, b), side(q, b, c), side(q, c, a)); };
    return Math.max(...from.map((q) => to.reduce((n, t) => Math.min(n, far(q, t)), Infinity)));
  };
  const tris = (x) => Array.from({ length: x.m.t.length / 3 }, (_, f) => [0, 1, 2].map((k) => [0, 1, 2].map((j) => x.m.p[x.m.t[f * 3 + k] * 3 + j])));
  const some = (list, n) => list.filter((_, i) => i % Math.ceil(list.length / n) === 0);
  for (const [name, m, least] of [['a ball', sphere(50, 20), 2.5], ['a drum', drum(160, 20, 20, 30), 1.5], ['a tilted drum', turned(drum(160, 20, 20, 30), [0.3, 0.7, 0.2]), 1.5]]) {
    const whole = put(look(binary(m)).at, 1);
    for (const most of choices(whole.m.size)) {
      const less = putSimpler(whole, most), b = await build(written(less, name), name === 'a ball' ? null : undefined), a = tris(whole), c = tris(less), was = a.flat();
      const off = Math.max(apart(some(a.map((t) => t[0]), 100), c), apart(some(c.flatMap((t) => [t[0], [0, 1, 2].map((k) => (t[0][k] + t[1][k] + t[2][k]) / 3)]), 100), a));
      check(`${name} within ${most} mm`, less.off <= most && off <= less.off + 1e-6 && fine(b) && b.bodies.length === 1 && near(b.volume, volumeOf(m), (6 * most) / 20), `${whole.count.faces} faces to ${less.count.faces}, said ${less.off.toFixed(4)}, found ${off.toFixed(4)}, ${b.volume}`);
      if (most === choices(whole.m.size)[2]) check('  with a good deal fewer triangles', less.m.t.length * least < whole.m.t.length, `${whole.m.t.length / 3} to ${less.m.t.length / 3}`);
      if (name === 'a ball') continue;
      const ends = less.flat.faces.filter((f) => f.triangles > 20), all = whole.flat.faces.filter((f) => f.triangles > 100);
      check('  its ends are as flat as they were, with the sharp edge where it was', ends.length === 2 && ends.every((f) => all.some((g) => g.n.every((x, k) => Math.abs(x - f.n[k]) < 1e-6))) && JSON.stringify(ends.map((f) => f.loops.length)) === '[1,1]' && ends.every((f) => f.loops[0].every((i) => { const q = [0, 1, 2].map((k) => less.flat.v[i * 3 + k]); return was.some((p) => Math.abs(p[0] - q[0]) + Math.abs(p[1] - q[1]) + Math.abs(p[2] - q[2]) < 1e-4); })), `${ends.map((f) => f.loops[0].length)} corners`);
    }
  }
  const two = join(sphere(40, 10), shifted(box(5, 5, 5), [30, 0, 0])), hollow = { p: [...sphere(40, 20).p, ...sphere(30, 12).p], t: [...sphere(40, 20).t, ...sphere(30, 12).t.map(([a, b, c]) => [a, c, b].map((i) => i + sphere(40, 20).p.length))] };
  const pair = putSimpler(put(look(binary(two)).at, 1), 0.1), pb = await build(written(pair, 'pair'));
  check('a block beside it stays a block', pb.bodies.length === 2 && pb.bodies.some((x) => near(x.volume, 125)) && pair.count.solids === 2, JSON.stringify(pb.bodies.map((x) => x.volume)));
  const shell = putSimpler(put(look(binary(hollow)).at, 1), 0.1), sb = await build(written(shell, 'shell'));
  check('a hollow stays a hollow', sb.bodies.length === 1 && near(sb.volume, volumeOf(hollow), 0.03), `${sb.volume} for ${volumeOf(hollow)}`);
  const open = sphere(40, 10), cut = { ...open, t: open.t.slice(300) }, left = putSimpler(put(look(binary(cut)).at, 1), 0.1);
  check('the rim of an open one stays as it is', left.count.rims === put(look(binary(cut)).at, 1).count.rims && left.count.surfaces === 1, JSON.stringify(left.count));
}

console.log('large');
{
  const ball = sphere(110, 20), from = performance.now(), made = prepare(look(binary(ball)).at, 1, 'ball'), ms = performance.now() - from, b = await build(made);
  check('48,000 triangles are ready within seconds', ms < 8000 && fine(b) && near(b.volume, volumeOf(ball), 1e-5), `${Math.round(ms)} ms, ${made.count.faces} faces, ${(made.solids.length / 1e6).toFixed(0)} MB, ${b.volume} ${said(b)}`);
  const plate = grid(box(100, 100, 5), 6), p0 = performance.now(), flat = prepare(look(binary(plate)).at, 1, 'plate'), f = await build(flat);
  check('a block of many more has six faces', f.faces.length === 6 && near(f.volume, 50000), `${plate.t.length} triangles, ${Math.round(performance.now() - p0)} ms`);
}
await k.end();
console.log(`\n${passed} passed, ${failures.length} failed`);
for (const f of failures) console.log(`  ${f}`);
process.exit(failures.length ? 1 : 0);
