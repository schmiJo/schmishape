// Joints, motion and URDF on their own, against answers worked out by hand. The equations were also checked against
// MuJoCo and Pinocchio on the example robot arm: they agree to 3e-7. Usage: node scripts/test-mechanism.mjs
import { registerHooks } from 'node:module';

registerHooks({
  resolve(specifier, context, next) {
    if (/^\.\.?\//.test(specifier) && !/\.\w+$/.test(specifier)) return next(`${specifier}.ts`, context);
    return next(specifier, context);
  },
});
const { quatMul, quatNormalize, quatRotate } = await import('../src/viewport/math.ts');
const { followed, mechanismOf, partsAt, linksAt } = await import('../src/assembly/mechanism.ts');
const { energy, equations, step } = await import('../src/assembly/dynamics.ts');
const { rollPitchYaw, stl, urdfFiles, zip } = await import('../src/assembly/urdf.ts');

let passed = 0;
const failures = [];
const check = (name, ok, detail = '') => {
  if (ok) { passed++; console.log(`  ok   ${name}${detail ? `  (${detail})` : ''}`); }
  else { failures.push(name); console.log(`  FAIL ${name}  ${detail}`); }
};
const near = (a, b, tol = 1e-6) => Math.abs(a - b) <= tol;

/** A box of water, 1 g/cm³, w × d × h mm about a point. */
function box(label, [w, d, h], c = [0, 0, 0], more = {}) {
  const positions = [], normals = [], faceIds = [], indices = [], faces = [];
  for (let axis = 0; axis < 3; axis++) for (const side of [-1, 1]) {
    const at = positions.length / 3, u = (axis + 1) % 3, v = (axis + 2) % 3, half = [w / 2, d / 2, h / 2];
    for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      const p = [0, 0, 0], n = [0, 0, 0];
      p[axis] = side * half[axis]; p[u] = a * half[u]; p[v] = b * half[v]; n[axis] = side;
      positions.push(...p.map((x, k) => x + c[k])); normals.push(...n); faceIds.push(faces.length);
    }
    indices.push(at, at + 1, at + 2, at, at + 2, at + 3);
    faces.push({});
  }
  return { label, sheet: false, positions: new Float32Array(positions), normals: new Float32Array(normals), faceIds: new Uint32Array(faceIds), indices: new Uint32Array(indices), faces, ...more };
}
const at = (p = [0, 0, 0], q = [0, 0, 0, 1]) => ({ p, q });
const frame = (o, z = [0, 0, 1], x = [1, 0, 0]) => ({ o, x, z });
const part = (id, mesh, pose = at(), fixed = false) => ({ id, name: id, part: mesh, pose, fixed });
const free = (n) => ({ gravity: true, motors: false, goal: new Float64Array(n), goalSpeed: new Float64Array(n), most: new Float64Array(n).fill(Infinity) });
const Y = [0, 1, 0];
/** A turn of the part about Y through the origin. */
const aboutY = (deg) => [0, Math.sin((deg * Math.PI) / 360), 0, Math.cos((deg * Math.PI) / 360)];

console.log('a tree of joints');
{
  const base = box('Base', [100, 100, 10]), arm = box('Arm', [200, 20, 20], [100, 0, 0]);
  // It hangs from the base, turned 30° down from level already.
  const parts = [part('base', base, at(), true), part('arm', arm, at([0, 0, 50], aboutY(30)))];
  const mate = { id: 'm', name: 'Hinge', type: 'revolute', a: 'arm', b: 'base', fa: frame([0, 0, 0], Y, [1, 0, 0]), fb: frame([0, 0, 50], Y, [1, 0, 0]), limits: { turn: [-90, 90] } };
  const m = mechanismOf(parts, [mate]);
  check('a fixed part is the root, and a hinge moves the other', m.links.map((l) => l.name).join() === 'base,arm' && m.joints.length === 1 && m.exact);
  check('the hinge is where the mate is, in metres', near(m.joints[0].origin[2], 0.05) && near(m.joints[0].axis[1], 1), JSON.stringify(m.joints[0]));
  check('its value is the mate’s, in radians', near(m.joints[0].value, Math.PI / 6) && near(m.joints[0].limits[1], Math.PI / 2), `${m.joints[0].value}`);
  check('a box’s mass is its volume', near(m.links[1].mass, 0.08, 1e-9) && near(m.links[1].com[0], 0.1, 1e-9));
  check('and its inertia what the formula says', near(m.links[1].inertia[1][1], (0.08 * (0.2 ** 2 + 0.02 ** 2)) / 12, 1e-10));
  const back = partsAt(m, [m.joints[0].value]).get('arm'), zero = partsAt(m, [0]).get('arm');
  check('at its value the part is where it was', back.p.every((x, k) => near(x, [0, 0, 50][k])) && back.q.every((x, k) => near(x, aboutY(30)[k])));
  check('and at zero the mate’s connectors line up', zero.q.every((x, k) => near(x, [0, 0, 0, 1][k])));

  const { M, bias } = equations(m, [0], [0], 9.81);
  check('a level arm’s load is its weight at its middle', near(Math.abs(bias[0]), 0.08 * 9.81 * 0.1, 1e-9), `${bias[0]}`);
  check('and what turns about the hinge is the parallel axis sum', near(M[0][0], m.links[1].inertia[1][1] + 0.08 * 0.01, 1e-10));

  // A small swing about hanging straight down, which is 90° by this mate.
  const s = { q: Float64Array.from([Math.PI / 2 - 0.02]), v: new Float64Array(1) };
  let t = 0, crossings = [];
  const wide = { ...m, joints: [{ ...m.joints[0], limits: [null, null] }] };
  for (let last = s.q[0]; crossings.length < 3; last = s.q[0]) { step(wide, s, free(1), 0.0002, 0); t += 0.0002; if ((last - Math.PI / 2) * (s.q[0] - Math.PI / 2) < 0) crossings.push(t); }
  const period = 2 * Math.PI * Math.sqrt(M[0][0] / (0.08 * 9.81 * 0.1));
  check('it swings with a pendulum’s period', near(crossings[2] - crossings[0], period, 0.002), `${(crossings[2] - crossings[0]).toFixed(4)} s, ${period.toFixed(4)} s by the formula`);

  const l = { q: Float64Array.from([0.2]), v: new Float64Array(1) };
  for (let i = 0; i < 3000; i++) step(m, l, free(1), 0.002);
  check('let go, it comes to rest at its limit', near(l.q[0], Math.PI / 2, 0.003) && near(l.v[0], 0, 1e-3), `${l.q[0]}`);

  const hold = { ...free(1), motors: true }, h = { q: new Float64Array(1), v: new Float64Array(1) };
  let gave = 0;
  for (let i = 0; i < 1500; i++) gave = step(m, h, hold, 0.002)[0];
  check('a motor holds it, giving what the load is', near(Math.abs(gave), 0.08 * 9.81 * 0.1, 1e-3) && Math.abs(h.q[0]) < 1e-6, `${gave.toFixed(4)} N m, ${h.q[0].toFixed(5)} rad off`);
  const w = { q: new Float64Array(1), v: new Float64Array(1) };
  for (let i = 0; i < 3000; i++) gave = step(m, w, { ...hold, most: Float64Array.from([0.05]) }, 0.002)[0];
  check('and one that’s too weak gives its most and lets it down', near(Math.abs(gave), 0.05, 1e-9) && w.q[0] > 0.5, `${w.q[0].toFixed(3)} rad`);
}

console.log('two hinges on one axis');
{
  // A drive's own hinge without limits comes first, and becomes the joint. The one with limits is between other parts on the same axis.
  const deg = 180 / Math.PI, arm = box('Arm', [200, 20, 20], [100, 0, 0]);
  const parts = [part('base', box('Base', [100, 100, 10]), at(), true), part('case', box('Case', [30, 30, 30])), part('hub', box('Hub', [20, 40, 20]), at([0, 0, 0], aboutY(30))), part('arm', arm, at([0, 0, 0], aboutY(30)))];
  const turns = (id, a, b, more = {}) => ({ id, name: id, type: 'revolute', a, b, fa: frame([0, 0, 0], Y), fb: frame([0, 0, 0], Y), ...more });
  const stuck = (id, a, b) => ({ ...turns(id, a, b), type: 'fastened', ...(id === 'on' ? { fa: frame([0, 0, 0], Y), fb: frame([0, 0, 0], Y) } : {}) });
  const with2 = (more) => mechanismOf(parts, [stuck('seat', 'case', 'base'), turns('drive', 'hub', 'case'), stuck('on', 'arm', 'hub'), more]);
  const m = with2(turns('elbow', 'arm', 'base', { limits: { turn: [-135, 135] } }));
  check('are one joint, with the limits of the one that has them', m.joints.length === 1 && m.exact && near(m.joints[0].limits[0] * deg, -135) && near(m.joints[0].limits[1] * deg, 135), JSON.stringify(m.joints[0]?.limits));
  const back = with2(turns('elbow', 'base', 'arm', { limits: { turn: [-20, 120] } }));
  check('the other way round if it counts that way', near(back.joints[0].limits[0] * deg, -120) && near(back.joints[0].limits[1] * deg, 20), JSON.stringify(back.joints[0].limits));
  const shifted = with2({ ...turns('elbow', 'arm', 'base', { limits: { turn: [-100, 100] } }), fb: frame([0, 0, 0], Y, [Math.cos(Math.PI / 6), 0, -Math.sin(Math.PI / 6)]) });
  check('and moved by where it counts from', near(shifted.joints[0].limits[0] * deg, -70) && near(shifted.joints[0].limits[1] * deg, 130), JSON.stringify(shifted.joints[0].limits.map((v) => v * deg)));
  const urdf = (x) => urdfFiles(x, { name: 'x', paths: 'relative', effort: 1, speed: 1 }), text = (x) => new TextDecoder().decode(urdf(x).files[0].data);
  check('the URDF has them', /type="revolute"/.test(text(m)) && /lower="-2.35619\d*" upper="2.35619\d*"/.test(text(m)) && !urdf(m).notes.some((n) => /no limits/.test(n)), text(m).match(/<limit[^>]*>/)?.[0]);
  const free = with2(turns('elbow', 'arm', 'base'));
  check('and says which joint has none', /type="continuous"/.test(text(free)) && urdf(free).notes.some((n) => /^drive has no limits/.test(n)), urdf(free).notes.join());
}

console.log('several joints');
{
  // Two arms and a slide, swinging hard: with no friction the energy stays what it was.
  const arm = box('Arm', [100, 10, 10], [50, 0, 0]);
  const parts = [part('base', box('Base', [10, 10, 10]), at(), true), part('a', arm), part('b', arm, at([100, 0, 0])), part('c', box('Bob', [20, 20, 20]), at([200, 0, 0]))];
  const mates = [
    { id: '1', name: 'One', type: 'revolute', a: 'a', b: 'base', fa: frame([0, 0, 0], Y), fb: frame([0, 0, 0], Y) },
    // The other way round, with the moving part second.
    { id: '2', name: 'Two', type: 'revolute', a: 'a', b: 'b', fa: frame([100, 0, 0], Y), fb: frame([0, 0, 0], Y) },
    { id: '3', name: 'Slide', type: 'slider', a: 'c', b: 'b', fa: frame([0, 0, 0], [1, 0, 0], [0, 1, 0]), fb: frame([100, 0, 0], [1, 0, 0], [0, 1, 0]) },
  ];
  const m = mechanismOf(parts, mates);
  check('a mate’s other part can be the one that moves', m.joints[1].axis[1] === -1 && m.joints[2].type === 'prismatic');
  const s = { q: Float64Array.from([0.3, 0.8, 0.01]), v: Float64Array.from([1, -2, 0.1]) };
  const before = energy(m, s);
  for (let i = 0; i < 5000; i++) step(m, s, free(3), 0.0001, 0);
  check('energy is kept', near(energy(m, s), before, 2e-3 * (1 + Math.abs(before))), `${before.toFixed(5)} J, then ${energy(m, s).toFixed(5)} J`);
  const { M } = equations(m, s.q, s.v, 9.81);
  check('the mass matrix is symmetric', M.every((r, i) => r.every((x, j) => near(x, M[j][i], 1e-12))));
  const ends = linksAt(m, [0, 0, 0.05]);
  check('a slide goes along its axis', near(ends[3].p[0], 0.25));

  const both = mechanismOf([part('base', box('Base', [10, 10, 10]), at(), true), part('rod', arm)], [{ id: '1', name: 'Rod', type: 'cylindrical', a: 'rod', b: 'base', fa: frame([0, 0, 0]), fb: frame([0, 0, 0]) }]);
  check('a cylindrical mate is a slide and a turn', both.joints.map((j) => j.type).join() === 'prismatic,revolute' && both.links.length === 3);
  const loop = mechanismOf(parts, [...mates, { id: '4', name: 'Closing', type: 'revolute', a: 'c', b: 'base', fa: frame([0, 0, 0], Y), fb: frame([200, 0, 0], Y) }]);
  check('a loop is said and left out', !loop.exact && loop.notes.some((n) => /Closing closes a loop/.test(n)) && loop.joints.length === 3);
  const ball = mechanismOf(parts.slice(0, 2), [{ id: '1', name: 'Ball', type: 'ball', a: 'a', b: 'base', fa: frame([0, 0, 0]), fb: frame([0, 0, 0]) }]);
  check('a mate with no single axis holds its part, and says so', ball.joints[0].type === 'fixed' && ball.notes.some((n) => /ball mate/.test(n)));
  const stuck = { q: new Float64Array(1), v: new Float64Array(1) };
  step(ball, stuck, free(1), 0.01);
  check('and doesn’t move', stuck.q[0] === 0);
  check('parts with no mates and none fixed are said', mechanismOf([part('x', arm), part('y', arm)], []).notes.length === 3);
}

console.log('URDF');
{
  const arm = box('Arm & "co"', [100, 10, 10], [50, 0, 0], { color: '#ff0000', material: 'Steel' });
  const m = mechanismOf([part('Base <1>', box('Base', [10, 10, 10]), at(), true), part('Übergröße', arm), part('b', arm, at([100, 0, 0]))], [
    { id: '1', name: 'Hinge', type: 'revolute', a: 'Übergröße', b: 'Base <1>', fa: frame([0, 0, 0], Y), fb: frame([0, 0, 0], Y), limits: { turn: [-90, 45] } },
    { id: '2', name: 'Slide', type: 'slider', a: 'b', b: 'Übergröße', fa: frame([0, 0, 0], [1, 0, 0], [0, 1, 0]), fb: frame([100, 0, 0], [1, 0, 0], [0, 1, 0]) },
  ]);
  const made = urdfFiles(m, { name: 'My robot', paths: 'relative', effort: 5, speed: 2 });
  const xml = new TextDecoder().decode(made.files[0].data);
  check('names are ones every reader takes', /<link name="base_1">/.test(xml) && /<link name="ubergrosse">/.test(xml) && made.files[0].name === 'my_robot/my_robot.urdf', made.files.map((f) => f.name).join());
  check('a mesh used twice is there once', made.files.filter((f) => f.name.endsWith('.stl')).length === 2);
  check('limits are in radians', /lower="-1.5707963" upper="0.7853982" effort="5" velocity="2"/.test(xml));
  check('a slide with no limits is given some, and it’s said', /lower="-1" upper="1"/.test(xml) && made.notes.some((n) => /Slide has no limits/.test(n)));
  check('mass is by the material', xml.includes('<mass value="0.0785"/>'));
  const ros = urdfFiles(m, { name: 'My robot', paths: 'package', effort: 5, speed: 2 });
  check('for ROS it’s a package', ros.files.some((f) => f.name === 'my_robot/package.xml') && new TextDecoder().decode(ros.files[0].data).includes('package://my_robot/meshes/arm_co.stl'));
  const s = stl(arm);
  check('an STL has every triangle, facing out', s.length === 84 + 12 * 50 && new DataView(s.buffer).getUint32(80, true) === 12);
  for (const rpy of [[0.3, -0.7, 2], [1, Math.PI / 2, 0], [-2, 0.1, -3]]) {
    const [r, p, y] = rpy.map((x) => x / 2), c = Math.cos, k = Math.sin;
    const q = [k(r) * c(p) * c(y) - c(r) * k(p) * k(y), c(r) * k(p) * c(y) + k(r) * c(p) * k(y), c(r) * c(p) * k(y) - k(r) * k(p) * c(y), c(r) * c(p) * c(y) + k(r) * k(p) * k(y)];
    check(`roll, pitch and yaw come back, ${rpy.map((x) => x.toFixed(2))}`, rollPitchYaw(q).every((x, i) => near(x, rpy[i], 1e-5)), rollPitchYaw(q).join());
  }
  const z = zip([{ name: 'a.txt', data: new TextEncoder().encode('123456789') }]), v = new DataView(z.buffer);
  check('a zip has the checksum the standard gives', v.getUint32(14, true) === 0xcbf43926 && v.getUint32(z.length - 22, true) === 0x06054b50);
}

console.log('relations');
{
  const relation = (id, first, second, ratio, phase = 0) => ({ id, name: id, first: { mate: first[0], key: first[1] }, second: { mate: second[0], key: second[1] }, ratio, phase });
  const X = [1, 0, 0];
  // A pinion of radius 12 about X, with a rack that hangs beside it and slides up and down, geared to a second one.
  const parts = [part('base', box('Base', [10, 10, 10]), at(), true), part('g1', box('G1', [5, 20, 20])), part('g2', box('G2', [5, 20, 20]), at([0, 24, 0])), part('rack', box('Rack', [5, 5, 80]), at([0, -14, 0]))];
  const mates = [
    { id: '1', name: 'G1', type: 'revolute', a: 'g1', b: 'base', fa: frame([0, 0, 0], X, Y), fb: frame([0, 0, 0], X, Y) },
    { id: '2', name: 'G2', type: 'revolute', a: 'g2', b: 'base', fa: frame([0, 0, 0], X, Y), fb: frame([0, 24, 0], X, Y) },
    { id: '3', name: 'Rack', type: 'slider', a: 'rack', b: 'base', fa: frame([0, 0, 0]), fb: frame([0, -14, 0]), limits: { travel: [-60, 60] } }];
  const mm = (2 * Math.PI * 12) / 360;
  const m = mechanismOf(parts, mates, [relation('Gear', ['1', 'turn'], ['2', 'turn'], -1), relation('Rack', ['1', 'turn'], ['3', 'travel'], mm)]);
  check('the gear and the rack follow the first', m.follows.length === 2 && m.follows.every((f) => f.of.length === 1 && f.of[0].joint === 0) && near(m.follows[0].of[0].ratio, -1) && near(m.follows[1].of[0].ratio, 0.012), JSON.stringify(m.follows));
  const urdf = new TextDecoder().decode(urdfFiles(m, { name: 'Pinion', paths: 'relative', effort: 1, speed: 1 }).files[0].data);
  check('the URDF says so with mimic, in radians and metres', urdf.includes('<mimic joint="g1" multiplier="-1" offset="0"/>') && urdf.includes('<mimic joint="g1" multiplier="0.012" offset="0"/>'), (urdf.match(/<mimic.*>/g) ?? []).join());

  // Let go, the rack falls as its weight drives both gears: a = m g / (m + 2 I / r²).
  const I = m.links[1].inertia[0][0], mass = m.links[3].mass, a = (mass * 9.81) / (mass + (2 * I) / 0.012 ** 2);
  const s = { q: new Float64Array(3), v: new Float64Array(3) }, e0 = energy(m, s);
  for (let i = 0; i < 100; i++) step(m, s, free(3), 0.0005, 0);
  check('let go, the rack falls as slowly as the gears make it', near(-s.v[2], a * 0.05, a * 1e-3) && near(s.v[0] * 0.012, s.v[2], 1e-9) && near(s.v[1], -s.v[0], 1e-9), `${-s.v[2]} for ${a * 0.05}`);
  check('and keeps its energy', near(energy(m, s), e0, 1.01e-2 * mass * 9.81 * Math.abs(s.q[2])), `${energy(m, s) - e0}`);
  const held = { q: new Float64Array(3), v: new Float64Array(3) }, on = { ...free(3), motors: true };
  let gives;
  for (let i = 0; i < 500; i++) gives = step(m, held, on, 0.002);
  check('one motor holds it, by the weight at the pinion’s radius', near(Math.abs(gives[0]), mass * 9.81 * 0.012, 1e-6) && gives[1] === 0 && gives[2] === 0 && near(held.q[2], 0, 1e-9), `${[...gives]}`);
  const stop = { q: new Float64Array(3), v: new Float64Array(3) };
  for (let i = 0; i < 1500; i++) step(m, stop, free(3), 0.002);
  check('and the rack’s limit stops them all', near(stop.q[2], -0.06, 1e-3) && near(stop.q[0], -5, 0.1) && Math.abs(stop.v[0]) < 1e-2, `${[...stop.q]}`);

  // Sun 12, planets 18, ring 48, with the sun mated to the carrier as well, which is what the planets are geared to.
  const places = [0, 120, 240].map((d) => [15 * Math.cos((d * Math.PI) / 180), 15 * Math.sin((d * Math.PI) / 180), 0]);
  const Z = frame([0, 0, 0]), wheel = box('Wheel', [10, 10, 5]);
  const turns = (id, name, a, b, fb = Z) => ({ id, name, type: 'revolute', a, b, fa: Z, fb });
  const gears = [part('housing', box('Housing', [60, 60, 5]), at(), true), part('sun', wheel), part('carrier', wheel), ...places.map((p, i) => part(`p${i}`, wheel, at(p)))];
  const planetary = mechanismOf(gears, [turns('s', 'Sun', 'sun', 'housing'), turns('c', 'Carrier', 'carrier', 'housing'), turns('sc', 'Sun on carrier', 'sun', 'carrier'), ...places.map((p, i) => turns(`p${i}`, `P${i}`, `p${i}`, 'carrier', frame(p)))],
    places.flatMap((_, i) => [relation(`a${i}`, ['sc', 'turn'], [`p${i}`, 'turn'], -12 / 18), relation(`b${i}`, ['c', 'turn'], [`p${i}`, 'turn'], -48 / 18)]));
  const by = Object.fromEntries(planetary.follows.map((f) => [planetary.joints[f.joint].name, f.of.map((x) => [planetary.joints[x.joint].name, x.ratio])]));
  check('in a planetary gearbox the sun turns five times the carrier', planetary.exact && planetary.follows.length === 4 && by.Sun[0][0] === 'Carrier' && near(by.Sun[0][1], 5) && near(by.P1[0][1], -48 / 18), JSON.stringify([by, planetary.notes, planetary.exact]));
  const two = mechanismOf(gears.slice(0, 4), [turns('s', 'Sun', 'sun', 'housing'), turns('c', 'Carrier', 'carrier', 'housing'), turns('sc', 'Sun on carrier', 'sun', 'carrier'), turns('p0', 'P0', 'p0', 'carrier', frame(places[0]))], [relation('a', ['sc', 'turn'], ['p0', 'turn'], -12 / 18)]);
  const out = urdfFiles(two, { name: 'x', paths: 'relative', effort: 1, speed: 1 });
  check('one that goes by two joints is said, as mimic can’t', two.follows.length === 1 && two.follows[0].of.length === 2 && out.notes.some((n) => /more than one other joint/.test(n)) && !new TextDecoder().decode(out.files[0].data).includes('<mimic'), JSON.stringify([two.follows, out.notes]));
}

console.log('copies');
{
  // What a copy has to do: be where its place has what it's of, moved as it was moved from the start, wherever the joints are.
  const compose = (a, b) => ({ p: a.p.map((x, k) => x + quatRotate(a.q, b.p)[k]), q: quatNormalize(quatMul(a.q, b.q)) });
  const inverse = (a) => { const q = [-a.q[0], -a.q[1], -a.q[2], a.q[3]]; return { p: quatRotate(q, a.p).map((x) => -x), q }; };
  const aboutZ = (d) => { const h = (d * Math.PI) / 360; return { p: [0, 0, 0], q: [0, 0, Math.sin(h), Math.cos(h)] }; };
  const same = (a, b) => a && a.p.every((x, k) => near(x, b.p[k], 1e-6)) && Math.abs(a.q.reduce((t, x, k) => t + x * b.q[k], 0)) > 1 - 1e-12;
  /** The poses a URDF's joints give, read back from its text alone, with the joints that lead at these values. */
  const readBack = (text, lead) => {
    const tag = (s, name, at) => new RegExp(`<${name}[^>]*\\b${at}="([^"]*)"`).exec(s)?.[1];
    const three = (s) => s.split(' ').map(Number);
    const turn = ([r, p, y]) => { const ax = (d, v) => [...v.map((x) => x * Math.sin(d / 2)), Math.cos(d / 2)]; return quatMul(quatMul(ax(y, [0, 0, 1]), ax(p, [0, 1, 0])), ax(r, [1, 0, 0])); };
    const joints = [...text.matchAll(/<joint name="([^"]*)" type="([^"]*)">([^]*?)<\/joint>/g)].map(([, name, type, s]) => ({ name, type, parent: tag(s, 'parent', 'link'), child: tag(s, 'child', 'link'), o: three(tag(s, 'origin', 'xyz')), axis: three(tag(s, 'axis', 'xyz') ?? '0 0 1'), mimic: tag(s, 'mimic', 'joint'), by: Number(tag(s, 'mimic', 'multiplier')), offset: Number(tag(s, 'mimic', 'offset')) }));
    const value = (name) => { const j = joints.find((x) => x.name === name); return j.mimic ? value(j.mimic) * j.by + j.offset : lead[name] ?? 0; };
    const links = new Map();
    const link = (name) => {
      if (!links.has(name)) {
        const j = joints.find((x) => x.child === name);
        const v = j && value(j.name), up = j && link(j.parent);
        links.set(name, !j ? { p: [0, 0, 0], q: [0, 0, 0, 1] } : compose(up, j.type === 'prismatic' ? { p: j.o.map((x, k) => (x + j.axis[k] * v) * 1e3), q: [0, 0, 0, 1] } : { p: j.o.map((x) => x * 1e3), q: [...j.axis.map((x) => x * Math.sin(v / 2)), Math.cos(v / 2)] }));
      }
      return links.get(name);
    };
    return [...text.matchAll(/<link name="([^"]*)">([^]*?)<\/link>/g)].flatMap(([, name, s]) => [...s.matchAll(/<visual>([^]*?)<\/visual>/g)].map(([, v]) => compose(link(name), { p: three(tag(v, 'origin', 'xyz')).map((x) => x * 1e3), q: turn(three(tag(v, 'origin', 'rpy'))) })));
  };
  const goes = (name, parts, mates, places, relations = []) => {
    const now = new Map(parts.map((p) => [p.id, p.pose]));
    const world = { p: [0, 0, 0], q: [0, 0, 0, 1] };
    const places2 = places.map((c) => ({ ...c, id: `${c.place}.${c.of}`, pose: compose(compose(compose(c.by ? now.get(c.by) : world, c.move), inverse(c.by ? now.get(c.by) : world)), now.get(c.of)) }));
    const m = mechanismOf(parts, mates, relations, places2);
    const text = new TextDecoder().decode(urdfFiles(m, { name: 'x', paths: 'relative', effort: 1, speed: 1 }).files[0].data);
    const urdfNames = [...text.matchAll(/<joint name="([^"]*)"/g)].map((x) => x[1]);
    let good = true, read = true;
    for (let n = 0; n < 6; n++) {
      const q = followed(m, m.joints.map((j, i) => (n ? Math.sin(n * 7.3 + i * 2.1) * (j.type === 'prismatic' ? 0.02 : 1.4) : j.value)));
      const at = partsAt(m, q);
      for (const c of places2) { const b = c.by ? at.get(c.by) : world; if (!same(at.get(c.id), compose(compose(compose(b, c.move), inverse(b)), at.get(c.of)))) good = false; }
      const back = readBack(text, Object.fromEntries(urdfNames.map((x, i) => [x, q[i]])));
      const all = m.links.flatMap((l) => l.parts.map((p) => at.get(p.id)));
      if (back.length !== all.length || !back.every((p, i) => p.p.every((x, k) => near(x, all[i].p[k], 1e-3)))) read = false;
    }
    check(`${name}: each copy goes where the app has it`, good, m.joints.map((j) => `${j.name} on ${m.links[j.parent].name}`).join(', '));
    check(`${name}: and so it does as the URDF is read`, read);
    return m;
  };
  const wheel = box('Wheel', [10, 10, 5]), Z = frame([0, 0, 0]), turnZ = (d) => aboutZ(d);
  const hinge = (id, a, b, fb = Z, fa = Z) => ({ id, name: id, type: 'revolute', a, b, fa, fb });
  const ring = [1, 2].flatMap((k) => ['planet', 'pin', 'bearing'].map((of) => ({ of, by: null, place: `p.${k}`, move: turnZ(120 * k) })));
  const spun = compose(turnZ(25), at([15, 0, 0]));
  const gearbox = [part('housing', box('Housing', [60, 60, 5]), at(), true), part('sun', wheel), part('carrier', box('Carrier', [40, 40, 5]), turnZ(25)), part('planet', wheel, compose(spun, turnZ(-40))), part('pin', box('Pin', [2, 2, 9]), spun), part('bearing', box('Bearing', [3, 3, 5]), compose(spun, turnZ(-40)))];
  const mates = [hinge('Sun', 'sun', 'housing'), hinge('Carrier', 'carrier', 'housing'), hinge('Planet', 'planet', 'carrier', frame([15, 0, 0])), { ...hinge('Pin', 'pin', 'carrier'), type: 'fastened' }, { ...hinge('Bearing', 'bearing', 'planet'), type: 'fastened' }];
  const relation = (id, a, b, ratio) => ({ id, name: id, first: { mate: a, key: 'turn' }, second: { mate: b, key: 'turn' }, ratio, phase: 0 });
  const plain = goes('planets', gearbox, mates, ring);
  const carrier = plain.links.findIndex((l) => l.name === 'carrier');
  check('planets: three links, each on a joint of its own on the carrier', plain.links.length === 6 && plain.joints.filter((j) => j.parent === carrier).length === 3, plain.links.map((l) => l.name).join());
  check('planets: a pin’s copies are part of the carrier', plain.links[carrier].parts.map((p) => p.id).join() === 'carrier,pin,p.1.pin,p.2.pin', plain.links[carrier].parts.map((p) => p.id).join());
  check('planets: a bearing’s copy goes with its planet’s, and both weigh', plain.links[4].parts.map((p) => p.id).join() === 'p.1.planet,p.1.bearing' && near(plain.links[4].mass, 0.0005 + 0.000045, 1e-9), `${plain.links[4].mass}`);
  const geared = goes('geared planets', gearbox, mates, ring, [relation('Ring', 'Carrier', 'Planet', -3)]);
  check('geared planets: all three go by the carrier', geared.follows.length === 3 && geared.follows.every((f) => f.of.length === 1 && geared.joints[f.of[0].joint].name === 'Carrier' && near(f.of[0].ratio, -3)), JSON.stringify(geared.follows));
  // An arm of two parts on a hinge away from the axis: nothing of it can be shared.
  const arms = [part('base', box('Base', [90, 90, 5]), at(), true), part('upper', box('Upper', [20, 5, 5]), at([30, 0, 0])), part('lower', box('Lower', [20, 5, 5]), at([50, 0, 0]))];
  const legs = goes('legs', arms, [hinge('Hip', 'upper', 'base', frame([30, 0, 0], Y, [1, 0, 0]), frame([0, 0, 0], Y, [1, 0, 0])), hinge('Knee', 'lower', 'upper', frame([20, 0, 0], Y, [1, 0, 0]), frame([0, 0, 0], Y, [1, 0, 0]))], [1, 2, 3].flatMap((k) => ['upper', 'lower'].map((of) => ({ of, by: null, place: `p.${k}`, move: turnZ(90 * k) }))));
  check('legs: four whole legs', legs.links.length === 9 && legs.joints.length === 8);
  goes('only the lower part of a leg', arms, [hinge('Hip', 'upper', 'base', frame([30, 0, 0], Y, [1, 0, 0]), frame([0, 0, 0], Y, [1, 0, 0])), hinge('Knee', 'lower', 'upper', frame([20, 0, 0], Y, [1, 0, 0]), frame([0, 0, 0], Y, [1, 0, 0]))], [{ of: 'lower', by: null, place: 'p.1', move: turnZ(90) }]);
  const slide = { id: 'Slide', name: 'Slide', type: 'slider', a: 'cart', b: 'base', fa: Z, fb: Z };
  const row = goes('a row of carts', [part('base', box('Base', [90, 90, 5]), at(), true), part('cart', wheel, at([0, 0, 7]))], [slide], [1, 2].map((k) => ({ of: 'cart', by: null, place: `p.${k}`, move: at([20 * k, 0, 0]) })));
  check('a row of carts: they slide as one', row.links.length === 2 && row.links[1].parts.length === 3);
  // On a part that turns itself, and a place that follows a part on another branch.
  const knob = [part('base', box('Base', [90, 90, 5]), at(), true), part('disc', wheel, turnZ(30)), part('knob', wheel, compose(turnZ(30), at([12, 0, 0]))), part('other', wheel, at([50, 0, 0]))];
  const on = [hinge('Disc', 'disc', 'base'), hinge('Knob', 'knob', 'disc', frame([12, 0, 0])), hinge('Other', 'other', 'base', frame([50, 0, 0]))];
  const knobs = goes('knobs on a disc', knob, on, [{ of: 'knob', by: 'disc', place: 'r.1', move: at([0, 9, 0]) }]);
  check('knobs on a disc: the copy hangs on the disc', knobs.joints[3].parent === 1, JSON.stringify(knobs.joints[3]));
  goes('a place that follows another branch', knob, on, [{ of: 'knob', by: 'other', place: 'p.1', move: compose(at([0, 0, 5]), aboutZ(70)) }]);
}

console.log('a mass typed for a part');
{
  const { gramsIn, outgrown, ownMassProblem } = await import('../src/features/mass.ts');
  const base = box('Base', [100, 100, 10]), hinge = { id: 'm', name: 'Hinge', type: 'revolute', a: 'motor', b: 'base', fa: frame([0, 0, 0], Y, [1, 0, 0]), fb: frame([0, 0, 50], Y, [1, 0, 0]) };
  const link = (mass, material) => mechanismOf([part('base', { ...base, material: 'Steel' }, at(), true), part('motor', box('Motor', [40, 30, 20], [100, 0, 0], { mass, material }), at([0, 0, 50]))], [hinge]);
  const typed = link({ grams: 390, center: [120, 0, 0], volume: 24000 }), l = typed.links[1];
  check('it weighs what was typed, not its volume, and nothing is said of a material', near(l.mass, 0.39, 1e-12) && !typed.notes.some((n) => /material/.test(n)), typed.notes.join());
  check('its center is where it was put', near(l.com[0], 0.12, 1e-9) && near(l.com[2], 0, 1e-9), l.com.join());
  // About its center: m (d² + h²) / 12 and so on, 0.39 × (0.03² + 0.02²) / 12 = 4.225e-5.
  check('and its inertia is the block’s with that mass', near(l.inertia[0][0], 4.225e-5, 1e-10) && near(l.inertia[1][1], (0.39 * (0.04 ** 2 + 0.02 ** 2)) / 12, 1e-10) && near(l.inertia[0][1], 0, 1e-12), JSON.stringify(l.inertia));
  check('level, the hinge holds 0.39 × 9.81 × 0.12 = 0.4591 N m', near(Math.abs(equations(typed, [0], [0], 9.81).bias[0]), 0.459108, 1e-6), `${equations(typed, [0], [0], 9.81).bias[0]}`);
  const urdf = new TextDecoder().decode(urdfFiles(typed, { name: 'x', paths: 'relative', effort: 1, speed: 1 }).files[0].data);
  check('the URDF has all of it', /<origin xyz="0\.12 0 0" rpy="0 0 0"\/>\s*<mass value="0\.39"\/>\s*<inertia ixx="4\.225000e-5"/.test(urdf), /<inertial>[^]*?<\/inertial>/.exec(urdf.slice(urdf.indexOf('name="motor"')))?.[0]);
  const dense = link({ density: 2 }).links[1];
  check('a density of its own goes by the volume', near(dense.mass, 0.048, 1e-9) && near(dense.com[0], 0.1, 1e-9), `${dense.mass}`);
  check('without either it’s water, and said', link().notes.some((n) => /Motor has no material/.test(n)) && near(link().links[1].mass, 0.024, 1e-9));
  check('g and kg are read, and nothing else is', [['390', 390], ['390 g', 390], ['0,39 kg', 390], ['.5KG', 500], ['-3', null], ['0', null], ['3 lb', null], ['', null]].every(([t, v]) => (v === null ? gramsIn(t) === null : near(gramsIn(t), v, 1e-9))));
  check('another volume than when it was typed is told', outgrown({ mass: { grams: 390, volume: 24000 } }, 30000) && !outgrown({ mass: { grams: 390, volume: 24000 } }, 24000.5) && !outgrown({ mass: { density: 2 } }, 30000));
  check('what a file has wrong isn’t gone by', !!ownMassProblem({ grams: 3, density: 2 }) && !!ownMassProblem({ grams: '3' }) && !!ownMassProblem({ grams: 3, center: [1, 2] }) && !ownMassProblem({ grams: 3, center: [1, 2, 3] }));
}

console.log(`\n${passed} passed, ${failures.length} failed`);
process.exit(failures.length ? 1 : 0);
