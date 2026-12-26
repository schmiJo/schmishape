// What a mechanism's joints have to hold against gravity, against sums done by hand. Usage: node scripts/test-torques.mjs
import { registerHooks } from 'node:module';

registerHooks({
  resolve(specifier, context, next) {
    if (/^\.\.?\//.test(specifier) && !/\.\w+$/.test(specifier)) return next(`${specifier}.ts`, context);
    return next(specifier, context);
  },
});
const { quatMul, quatNormalize } = await import('../src/viewport/math.ts');
const { followed, mechanismOf } = await import('../src/assembly/mechanism.ts');
const { equations, step } = await import('../src/assembly/dynamics.ts');
const { G, heldJoints, needed, weights, worstLoads } = await import('../src/assembly/loads.ts');

let passed = 0;
const failures = [];
const check = (name, ok, detail = '') => {
  if (ok) { passed++; console.log(`  ok   ${name}${detail ? `  (${detail})` : ''}`); }
  else { failures.push(name); console.log(`  FAIL ${name}  ${detail}`); }
};
const near = (a, b, tol = 1e-6) => Math.abs(a - b) <= tol;
const f = (x) => Number(x.toPrecision(6));

/** A small block that weighs what's given, in grams, with its center where it's put. */
function lump(label, grams, center) {
  const positions = [], normals = [], faceIds = [], indices = [], faces = [];
  for (let axis = 0; axis < 3; axis++) for (const side of [-1, 1]) {
    const at = positions.length / 3, u = (axis + 1) % 3, v = (axis + 2) % 3;
    for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      const p = [0, 0, 0], n = [0, 0, 0];
      p[axis] = side * 5; p[u] = a * 5; p[v] = b * 5; n[axis] = side;
      positions.push(...p); normals.push(...n); faceIds.push(faces.length);
    }
    indices.push(at, at + 1, at + 2, at, at + 2, at + 3);
    faces.push({});
  }
  return { label, sheet: false, positions: new Float32Array(positions), normals: new Float32Array(normals), faceIds: new Uint32Array(faceIds), indices: new Uint32Array(indices), faces, mass: { grams, center } };
}
const at = (p = [0, 0, 0], q = [0, 0, 0, 1]) => ({ p, q });
const frame = (o, z = [0, 0, 1], x = [1, 0, 0]) => ({ o, x, z });
const part = (id, mesh, pose = at(), fixed = false) => ({ id, name: id, part: mesh, pose, fixed });
/** Turning about -Y lifts what points along X. */
const UP = [0, -1, 0];
const hinge = (id, a, b, fb, turn, fa = [0, 0, 0], z = UP) => ({ id, name: id, type: 'revolute', a, b, fa: frame(fa, z), fb: frame(fb, z), ...(turn ? { limits: { turn } } : {}) });
const DOWN = [0, 0, -G], rad = Math.PI / 180;
const worstOf = (m, held, c = { gravity: DOWN }, from = m.joints.map((j) => j.value), ...rest) => { const g = worstLoads(m, held, c, from, ...rest); for (;;) { const r = g.next(); if (r.done) return r.value; } };
const base = () => part('base', lump('Base', 1000, [0, 0, 0]), at(), true);
const holds = (m, q, c = { gravity: DOWN }) => { const w = weights(m, followed(m, q), c); return new Map(heldJoints(m).held.flatMap((h) => h.joints.map((x) => [m.joints[x.joint].name, needed(h, w) / x.ratio]))); };

console.log('one arm: 500 g, its center 100 mm out');
{
  const arm = (turn) => mechanismOf([base(), part('arm', lump('Arm', 500, [100, 0, 0]))], [hinge('Hinge', 'arm', 'base', [0, 0, 0], turn)]);
  const m = arm([-90, 90]), h = heldJoints(m).held;
  check('level: 0.5 × 9.81 × 0.1 = 0.4905 N m, upwards', near(holds(m, [0]).get('Hinge'), 0.4905), `${f(holds(m, [0]).get('Hinge'))}`);
  check('at 60°: half of that', near(holds(m, [60 * rad]).get('Hinge'), 0.24525), `${f(holds(m, [60 * rad]).get('Hinge'))}`);
  check('straight up: nothing', near(holds(m, [90 * rad]).get('Hinge'), 0));
  let w = worstOf(m, h, { gravity: DOWN }, [1.2]).worst.get(0);
  check('the worst from -90 to 90° is level, and that’s for certain', near(w.load, 0.4905) && near(w.q[0], 0, 1e-9) && w.sure, JSON.stringify(w));
  const high = arm([30, 90]);
  w = worstOf(high, heldJoints(high).held, { gravity: DOWN }, [1.2]).worst.get(0);
  check('from 30 to 90° it’s at 30°: 0.4905 × cos 30° = 0.42479', near(w.load, 0.424785, 1e-6) && near(w.q[0], 30 * rad, 1e-9) && w.sure, JSON.stringify(w));
  const endless = arm(null);
  w = worstOf(endless, heldJoints(endless).held, { gravity: DOWN }, [Math.PI / 2]).worst.get(0);
  check('with no limits it’s level too, either way', near(Math.abs(w.load), 0.4905) && near(Math.abs(Math.cos(w.q[0])), 1) && w.sure, JSON.stringify(w));
}

console.log('two links: 400 g at 150 of 300 mm, then 250 g at 100 of 200 mm');
{
  const m = mechanismOf([base(), part('upper', lump('Upper', 400, [150, 0, 0])), part('lower', lump('Lower', 250, [100, 0, 0]), at([300, 0, 0]))], [hinge('Shoulder', 'upper', 'base', [0, 0, 0], [0, 180]), hinge('Elbow', 'lower', 'upper', [300, 0, 0], [0, 150])]);
  const { held } = heldJoints(m), c = { gravity: DOWN };
  let w = holds(m, [0, 0]);
  check('stretched out: the shoulder (0.4 × 0.15 + 0.25 × 0.4) × 9.81 = 1.5696', near(w.get('Shoulder'), 1.5696), `${f(w.get('Shoulder'))}`);
  check('and the elbow 0.25 × 0.1 × 9.81 = 0.24525', near(w.get('Elbow'), 0.24525), `${f(w.get('Elbow'))}`);
  w = holds(m, [0, 90 * rad]);
  check('with the elbow up: (0.06 + 0.25 × 0.3) × 9.81 = 1.32435, and 0', near(w.get('Shoulder'), 1.32435) && near(w.get('Elbow'), 0), [...w.values()].map(f).join());
  let worst = worstOf(m, held, c, [80 * rad, 140 * rad]).worst;
  check('the worst is stretched out, from a folded start, and it’s said that it was searched for', near(Math.abs(worst.get(0).load), 1.5696) && near(worst.get(0).q[1], 0, 1e-6) && !worst.get(0).sure, JSON.stringify(worst.get(0)));
  check('the elbow’s is with its link level, wherever the shoulder is', near(Math.abs(worst.get(1).load), 0.24525) && near(Math.abs(Math.cos(worst.get(1).q[0] + worst.get(1).q[1])), 1, 1e-9), JSON.stringify(worst.get(1)));
  const payload = { link: 2, at: [0.2, 0, 0], mass: 1 };
  w = holds(m, [0, 0], { gravity: DOWN, payload });
  check('1 kg at its tip adds 0.5 × 9.81 = 4.905 and 0.2 × 9.81 = 1.962', near(w.get('Shoulder'), 6.4746) && near(w.get('Elbow'), 2.20725), [...w.values()].map(f).join());
  worst = worstOf(m, held, { gravity: DOWN, payload }).worst;
  check('and is in the worst as well', near(worst.get(0).load, 6.4746) && near(Math.abs(worst.get(1).load), 2.20725), `${worst.get(0).load} ${worst.get(1).load}`);
  check('loads agree with the equations of motion anywhere', [[0.3, 1.1], [2, 0.2], [-1, 2.5]].every((q) => { const a = weights(m, q, c), b = equations(m, q, [0, 0], G).bias; return a.every((x, i) => near(x, b[i], 1e-12)); }));
}

console.log('slides: 2 kg');
{
  const slide = (z, x) => mechanismOf([base(), part('cart', lump('Cart', 2000, [30, 5, 0]))], [{ id: 's', name: 'Slide', type: 'slider', a: 'cart', b: 'base', fa: frame([0, 0, 0], z, x), fb: frame([0, 0, 0], z, x), limits: { travel: [0, 100] } }]);
  const up = slide([0, 0, 1], [1, 0, 0]), slope = slide([Math.cos(30 * rad), 0, 0.5], [0, 1, 0]), level = slide([1, 0, 0], [0, 1, 0]);
  check('straight up: 2 × 9.81 = 19.62 N', near(holds(up, [0.05]).get('Slide'), 19.62), `${f(holds(up, [0.05]).get('Slide'))}`);
  check('up a slope of 30°: 9.81 N', near(holds(slope, [0]).get('Slide'), 9.81), `${f(holds(slope, [0]).get('Slide'))}`);
  check('level: nothing', near(holds(level, [0]).get('Slide'), 0));
  const w = worstOf(up, heldJoints(up).held).worst.get(0);
  check('it’s the same all along, so that’s for certain and at no place of its own', near(w.load, 19.62) && w.sure && w.by.length === 0, JSON.stringify(w));
  const both = mechanismOf([base(), part('rod', lump('Rod', 2000, [0, 0, 0]))], [{ id: 'c', name: 'Rod', type: 'cylindrical', a: 'rod', b: 'base', fa: frame([0, 0, 0]), fb: frame([0, 0, 0]) }]);
  check('a cylindrical mate’s travel holds the weight and no more, its turn nothing', near(holds(both, [0, 0]).get('Rod travel'), 19.62, 1e-12) && near(holds(both, [0, 0]).get('Rod turn'), 0), JSON.stringify([...holds(both, [0, 0])]));
  // An arm on a slide: how far out it is counts for a hinge below.
  const crane = mechanismOf([base(), part('boom', lump('Boom', 1000, [100, 0, 0])), part('trolley', lump('Trolley', 500, [0, 0, 0]), at([50, 0, 0]))], [hinge('Boom', 'boom', 'base', [0, 0, 0], [-45, 45]), { id: 't', name: 'Trolley', type: 'slider', a: 'trolley', b: 'boom', fa: frame([0, 0, 0], [1, 0, 0], [0, 1, 0]), fb: frame([0, 0, 0], [1, 0, 0], [0, 1, 0]), limits: { travel: [0, 200] } }]);
  const far = worstOf(crane, heldJoints(crane).held).worst;
  check('a trolley on a boom: worst level and all the way out, (1 × 0.1 + 0.5 × 0.2) × 9.81 = 1.962', near(far.get(0).load, 1.962) && near(far.get(0).q[1], 0.2) && near(far.get(0).q[0], 0, 1e-9), JSON.stringify(far.get(0)));
  check('and the trolley’s own with the boom tipped: 0.5 × 9.81 × sin 45° = 3.46836 N', near(Math.abs(far.get(1).load), 3.468359, 1e-6) && near(Math.abs(far.get(1).q[0]), 45 * rad), JSON.stringify(far.get(1)));
}

console.log('gears: 20 teeth to 60, the arm on the large one');
{
  const parts = [base(), part('small', lump('Small', 100, [0, 0, 0])), part('large', lump('Large', 500, [100, 0, 0]), at([80, 0, 0]))];
  const mates = [hinge('Small', 'small', 'base', [0, 0, 0]), hinge('Large', 'large', 'base', [80, 0, 0], [-90, 90])];
  const gear = { id: 'g', name: 'Gear', first: { mate: 'Small', key: 'turn' }, second: { mate: 'Large', key: 'turn' }, ratio: -1 / 3, phase: 0 };
  const m = mechanismOf(parts, mates, [gear]), { held } = heldJoints(m);
  const w = holds(m, [0, 0]);
  check('both joints are held by one, at either', held.length === 1 && held[0].joints.length === 2, JSON.stringify(held));
  check('at the large gear 0.4905 N m, at the small one a third of it, the other way', near(w.get('Large'), 0.4905) && near(w.get('Small'), -0.1635), JSON.stringify([...w].map(([k, v]) => [k, f(v)])));
  const worst = worstOf(m, held, { gravity: DOWN }, [4, -4 / 3]).worst.get(0), large = m.joints.findIndex((j) => j.name === 'Large');
  check('the worst is with the arm level, three times as far round for the small one', near(Math.abs(worst.load), 0.1635, 1e-9) && near(worst.q[large], 0, 1e-5), JSON.stringify(worst));
  const d = { gravity: true, motors: true, goal: Float64Array.from(followed(m, [0.6, 0])), goalSpeed: new Float64Array(2), most: new Float64Array(2).fill(Infinity) }, s = { q: Float64Array.from(followed(m, [0.6, 0])), v: new Float64Array(2) };
  let gives;
  for (let i = 0; i < 500; i++) gives = step(m, s, d, 0.002);
  check('the simulator’s motor gives the same', near(gives[0], holds(m, [0.6, 0]).get('Small'), 1e-6), `${gives[0]}`);
  // A pinion of radius 10 mm under 2 kg.
  const rack = mechanismOf([base(), part('pinion', lump('Pinion', 50, [0, 0, 0])), part('rack', lump('Rack', 2000, [10, 0, 0]))], [hinge('Pinion', 'pinion', 'base', [0, 0, 0]), { id: 'Rack', name: 'Rack', type: 'slider', a: 'rack', b: 'base', fa: frame([10, 0, 0]), fb: frame([10, 0, 0]), limits: { travel: [0, 50] } }], [{ id: 'r', name: 'Rack and pinion', first: { mate: 'Pinion', key: 'turn' }, second: { mate: 'Rack', key: 'travel' }, ratio: (2 * Math.PI * 10) / 360, phase: 0 }]);
  const r = holds(rack, [0, 0]);
  check('a rack’s 19.62 N are 19.62 × 0.01 = 0.1962 N m at its pinion', near(r.get('Rack'), 19.62) && near(r.get('Pinion'), 0.1962), JSON.stringify([...r].map(([k, v]) => [k, f(v)])));
  // Both arms on gears that turn alike the other way: their weights work against each other.
  const twins = mechanismOf([base(), part('small', lump('Left', 500, [-100, 0, 0])), part('large', lump('Right', 500, [100, 0, 0]), at([80, 0, 0]))], mates, [{ ...gear, ratio: -1 }]);
  check('two arms that spread like wings add up at the one motor: 0.981', near(Math.abs(holds(twins, [0, 0]).get('Small')), 0.981), `${holds(twins, [0, 0]).get('Small')}`);
}

console.log('gravity another way');
{
  const m = mechanismOf([base(), part('arm', lump('Arm', 500, [100, 0, 0]))], [hinge('Door', 'arm', 'base', [0, 0, 0], [-90, 90], [0, 0, 0], [0, 0, 1])]);
  check('a door turns about the upright, so it holds nothing', near(holds(m, [0.3]).get('Door'), 0));
  check('with gravity along -Y it’s an arm: 0.4905', near(holds(m, [0], { gravity: [0, -G, 0] }).get('Door'), 0.4905), `${holds(m, [0], { gravity: [0, -G, 0] }).get('Door')}`);
  check('along +Y the other way', near(holds(m, [0], { gravity: [0, G, 0] }).get('Door'), -0.4905));
  check('and along X it hangs in line, and at 90° it’s level', near(holds(m, [0], { gravity: [G, 0, 0] }).get('Door'), 0) && near(holds(m, [90 * rad], { gravity: [G, 0, 0] }).get('Door'), 0.4905));
  const w = worstOf(m, heldJoints(m).held).worst.get(0);
  check('nothing makes a difference to a door', w.load === 0 && w.by.length === 0 && w.sure, JSON.stringify(w));
}

console.log('what the weights can’t tell');
{
  // Four bars: a crank, a link and a rocker, the last hinge closing the loop.
  const bars = [base(), part('crank', lump('Crank', 100, [0, 0, 25])), part('link', lump('Link', 100, [50, 0, 0]), at([0, 0, 50])), part('rocker', lump('Rocker', 100, [0, 0, 25]), at([100, 0, 0])), part('flag', lump('Flag', 200, [30, 0, 0]), at([50, 0, 50]))];
  const mates = [hinge('Crank', 'crank', 'base', [0, 0, 0]), hinge('Link', 'link', 'crank', [0, 0, 50]), hinge('Rocker', 'rocker', 'base', [100, 0, 0]), hinge('Closing', 'rocker', 'link', [100, 0, 0], null, [0, 0, 50]), hinge('Flag', 'flag', 'link', [50, 0, 0])];
  const m = mechanismOf(bars, mates), link = (id) => m.links.findIndex((l) => l.parts.some((p) => p.id === id));
  const { held, untold } = heldJoints(m, m.open.map((id) => { const x = mates.find((y) => y.id === id); return { a: link(x.a), b: link(x.b) }; }), new Set(m.open));
  check('a loop’s joints aren’t told, and one that hangs on it is', untold.length === 3 && untold.every((u) => u.why === 'loop') && held.length === 1 && m.joints[held[0].lead].name === 'Flag', JSON.stringify({ untold, held, joints: m.joints.map((j) => j.name), open: m.open }));
  // Three hinges side by side, the third by both others.
  const three = [base(), ...['a', 'b', 'c'].map((id, i) => part(id, lump(id, 500, [100, 0, 0]), at([0, 50 * i, 0])))];
  const mix = mechanismOf(three, ['a', 'b', 'c'].map((id, i) => hinge(id.toUpperCase(), id, 'base', [0, 50 * i, 0])));
  mix.follows = [{ joint: 2, of: [{ joint: 0, ratio: 0.5 }, { joint: 1, ratio: 0.5 }], offset: 0 }];
  const two = heldJoints(mix), w = weights(mix, [0, 0, 0], { gravity: DOWN });
  check('one that goes by two others is held by both, each with its share', two.untold.length === 1 && two.untold[0].why === 'several' && two.held.length === 2 && near(needed(two.held[0], w), 0.4905 * 1.5), JSON.stringify(two));
}

console.log('copies');
{
  const legs = [base(), part('leg', lump('Leg', 500, [100, 0, 0]))], turned = (d) => at([0, 0, 0], [0, 0, Math.sin((d * rad) / 2), Math.cos((d * rad) / 2)]);
  const copies = [1, 2, 3].map((k) => ({ id: `p.${k}`, of: 'leg', by: null, place: `p.${k}`, pose: turned(90 * k) }));
  const m = mechanismOf(legs, [hinge('Hip', 'leg', 'base', [0, 0, 0], [-90, 90])], [], copies), { held } = heldJoints(m);
  check('legs that are copies have a motor each, so it’s one leg’s and not four', m.joints.length === 4 && held.length === 1 && held[0].sums.length === 4 && near(holds(m, [0, 0, 0, 0]).get('Hip'), 0.4905), JSON.stringify(held));
}

console.log('the search, against every place on a grid');
{
  const deg = (a, b) => [a, b];
  const m = mechanismOf([base(), part('turret', lump('Turret', 300, [20, 0, 40])), part('upper', lump('Upper', 400, [150, 10, 0]), at([0, 0, 80])), part('lower', lump('Lower', 250, [90, 0, 20]), at([300, 0, 80])), part('hand', lump('Hand', 120, [40, 30, 0]), at([480, 0, 80]))],
    [hinge('Base', 'turret', 'base', [0, 0, 0], deg(-170, 170), [0, 0, 0], [0, 0, 1]), hinge('Shoulder', 'upper', 'turret', [0, 0, 80], deg(20, 160)), hinge('Elbow', 'lower', 'upper', [300, 0, 0], deg(-150, -20)), hinge('Wrist', 'hand', 'lower', [180, 0, 0], deg(-90, 90), [0, 0, 0], [1, 0, 0])]);
  const { held } = heldJoints(m), c = { gravity: DOWN }, began = performance.now(), { worst } = worstOf(m, held, c), took = performance.now() - began;
  const most = [0, 0, 0, 0];
  for (let a = 0; a <= 70; a++) for (let b = 0; b <= 65; b++) for (let w = 0; w <= 18; w++) { const x = weights(m, [0, (20 + 2 * a) * rad, (-150 + 2 * b) * rad, (-90 + 10 * w) * rad], c); for (let i = 0; i < 4; i++) most[i] = Math.max(most[i], Math.abs(x[i])); }
  check('it finds at least as much as 95,000 places do, and hardly more', held.every((h) => Math.abs(worst.get(h.lead).load) >= most[h.lead] - 1e-9 && Math.abs(worst.get(h.lead).load) <= most[h.lead] * 1.01 + 1e-9), held.map((h) => `${m.joints[h.lead].name} ${f(worst.get(h.lead).load)} / ${f(most[h.lead])}`).join(', '));
  check('the base’s own turn is left where it is', worst.get(1).q[0] === m.joints[0].value && !worst.get(1).by.includes(0));
  check('quickly', took < 3000, `${Math.round(took)} ms`);
  const kept = worstOf(m, held, c, m.joints.map((j) => j.value), [], new Set([2])).worst.get(1);
  check('with a joint kept where it is, it stays there, and nothing is for certain', kept.q[2] === m.joints[2].value && !kept.sure);
}

console.log(`\n${passed} passed, ${failures.length} failed`);
process.exit(failures.length ? 1 : 0);
