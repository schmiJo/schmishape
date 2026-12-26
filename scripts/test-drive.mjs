// Joints going to values while the others stay, without a browser or kernel. Usage: node scripts/test-drive.mjs
import { registerHooks } from 'node:module';

registerHooks({ resolve: (s, c, next) => next(/^\.\.?\//.test(s) && !/\.\w+$/.test(s) ? `${s}.ts` : s, c) });
const { apply, canStay, freedom, jointValue, loopedWith, mateFrames, solve } = await import('../src/assembly/solver.ts');
const { driveJoints } = await import('../src/assembly/drive.ts');

let passed = 0;
const failures = [];
const check = (name, ok, detail = '') => {
  if (ok) { passed++; console.log(`  ok   ${name}${detail ? `  (${detail})` : ''}`); }
  else { failures.push(name); console.log(`  FAIL ${name}  ${detail}`); }
};
const at = (p) => ({ p, q: [0, 0, 0, 1] });
const body = (id, p, fixed = false) => ({ id, fixed, pose: at(p), size: 30 });
const frame = (o, z = [0, 0, 1], x = [1, 0, 0]) => ({ o, x, z });
const mate = (id, type, a, b, fa, fb, more = {}) => ({ id, name: id, type, a, b, fa, fb, ...more });
const hinge = (id, a, b, fa, fb, more) => mate(id, 'revolute', a, b, frame(fa), frame(fb), more);
const names = (list) => [...new Set(list.map((j) => j.mate))].sort().join();
const wrap = (d) => d - 360 * Math.round(d / 360);

/** Has joints go to values the way joints_set does, and tells how far every joint is from where it was. */
function set(bodies, mates, to, relations = [], follow = to) {
  const from = new Map(mates.filter((m) => m.type !== 'fastened').map((m) => [m.id, jointValue(m, new Map(bodies.map((b) => [b.id, b.pose])))]));
  const goal = new Map(Object.entries(to).map(([id, turn]) => [id, { turn }])), all = new Map(Object.entries(follow).map(([id, turn]) => [id, { turn }]));
  const only = new Map([...from].map(([id, v]) => [id, { turn: v.turn }]));
  const r = driveJoints(bodies, mates, relations, relations, only, goal, all);
  if ('why' in r) return r;
  const now = new Map([...from.keys()].map((id) => [id, jointValue(mates.find((m) => m.id === id), r.poses).turn]));
  return { ...r, now, off: (id) => Math.abs(wrap(now.get(id) - from.get(id).turn)) };
}

// An arm of three links. Each link sits on the hub of a drive, which has a hinge of its own on the same axis.
const L = 100;
function arm(moreMates = [], moreBodies = []) {
  const bodies = [body('base', [0, 0, 0], true)], mates = [];
  for (let n = 1; n <= 3; n++) {
    const under = n === 1 ? 'base' : `link${n - 1}`, from = n === 1 ? [0, 0, 0] : [L, 0, 0], x = (n - 1) * L;
    bodies.push(body(`case${n}`, [x, 0, 0]), body(`hub${n}`, [x, 0, 0]), body(`link${n}`, [x, 0, 0]));
    mates.push(
      mate(`seat${n}`, 'fastened', `case${n}`, under, frame([0, 0, 0]), frame(from)),
      hinge(`drive${n}`, `hub${n}`, `case${n}`, [0, 0, 0], [0, 0, 0]),
      mate(`on${n}`, 'fastened', `link${n}`, `hub${n}`, frame([0, 0, 0]), frame([0, 0, 0])),
      hinge(`joint${n}`, `link${n}`, under, [0, 0, 0], from, { limits: { turn: [-135, 135] } }),
    );
  }
  return { bodies: [...bodies, ...moreBodies], mates: [...mates, ...moreMates] };
}

console.log('two hinges on one axis');
{
  const { bodies, mates } = arm();
  check('they leave three ways to move', freedom(bodies, mates) === 3, `${freedom(bodies, mates)}`);
  const a = set(bodies, mates, { joint2: -100 });
  check('one goes where it’s told', Math.abs(a.now?.get('joint2') + 100) < 1e-6, a.why ?? `${a.now.get('joint2')}`);
  check('no joint elsewhere moves at all', ['joint1', 'joint3', 'drive1', 'drive3'].every((id) => a.off(id) < 1e-6), ['joint1', 'joint3'].map((id) => a.off(id)).join());
  check('the other on its axis goes along, and that’s said', names(a.along) === 'drive2' && Math.abs(a.now.get('drive2') + 100) < 1e-6, names(a.along));
  const b = set(bodies.map((x) => ({ ...x, pose: a.poses.get(x.id) })), mates, { joint1: 90, joint2: 135, joint3: -90 });
  check('several go at once', ['joint1', 'joint2', 'joint3'].every((id, k) => Math.abs(b.now.get(id) - [90, 135, -90][k]) < 1e-6) && names(b.along) === 'drive1,drive2,drive3');
  const tip = apply(b.poses.get('link3'), [0, 0, 0]);
  check('and the way there leaves the parts where they belong', Math.abs(tip[0] - L * Math.cos((225 * Math.PI) / 180)) < 1e-6 && Math.abs(tip[1] - (L + L * Math.sin((225 * Math.PI) / 180))) < 1e-6, tip.join());
  check('the drive’s hinge, set, takes the arm’s along', names(set(bodies, mates, { drive3: 40 }).along) === 'joint3');
  const no = set(bodies, mates, { joint1: 20, drive1: 50 });
  check('both can’t be at different turns', !!no.why, JSON.stringify(no.why));
}

console.log('limits of the one that goes along');
{
  const { bodies, mates } = arm(), tight = mates.map((m) => (m.id === 'drive2' ? { ...m, limits: { turn: [-30, 60] } } : m));
  check('within them it goes', !set(bodies, tight, { joint2: 55 }).why);
  const no = set(bodies, tight, { joint2: 100 });
  check('past them it’s refused, and says whose they are', /^drive2 would have to go along to 100°, and its limits let it be from -30 to 60°\.$/.test(no.why ?? ''), no.why);
}

console.log('a loop of parts on an arm');
{
  // A parallelogram on the second link: crank, coupler and rocker, 40 and 60 apart.
  const more = [body('crank', [L, 0, 0]), body('rocker', [L + 60, 0, 0]), body('coupler', [L, 40, 0])];
  const loop = [hinge('p1', 'crank', 'link2', [0, 0, 0], [0, 0, 0]), hinge('p2', 'rocker', 'link2', [0, 0, 0], [60, 0, 0]), hinge('p3', 'coupler', 'crank', [0, 0, 0], [0, 40, 0]), hinge('p4', 'coupler', 'rocker', [60, 0, 0], [0, 40, 0])];
  const { bodies, mates } = arm(loop, more);
  const a = set(bodies, mates, { p1: 30 });
  check('the loop’s other joints go along', names(a.along) === 'p2,p3,p4' && Math.abs(a.now.get('p2') - 30) < 1e-6, a.why ?? names(a.along));
  check('the arm’s don’t', ['joint1', 'joint2', 'joint3'].every((id) => a.off(id) < 1e-6));
  check('and the arm’s joint leaves the loop as it is', names(set(bodies, mates, { joint1: 45 }).along) === 'drive1');
  check('what’s in a loop with a joint is told', [...loopedWith(bodies, mates, [], ['p1'])].sort().join() === 'p1,p2,p3,p4', [...loopedWith(bodies, mates, [], ['p1'])].join());
  const stay = canStay(bodies, mates, [], [{ mate: 'p1', key: 'turn' }], ['joint1', 'joint2', 'p2', 'p3', 'p4'].map((mate) => ({ mate, key: 'turn' })));
  check('and what can stay', names(stay) === 'joint1,joint2', names(stay));
}

console.log('joints that a relation couples');
{
  const { bodies, mates } = arm();
  const gear = { id: 'g', name: 'Gear', first: { mate: 'joint1', key: 'turn' }, second: { mate: 'joint3', key: 'turn' }, ratio: -2, phase: 0 };
  const a = set(bodies, mates, { joint1: 30 }, [gear], { joint1: 30, joint3: -60 });
  check('the coupled one follows, and one between them stays', !a.why && Math.abs(wrap(a.now.get('joint3') + 60)) < 1e-6 && a.off('joint2') < 1e-6, a.why ?? `${a.now.get('joint3')}`);
  check('only what wasn’t asked for or coupled counts as gone along', names(a.along) === 'drive1,drive3', names(a.along));
}

console.log('many fastened parts');
{
  // What's fastened already goes as one, which has to give the same as solving each part.
  const { bodies, mates } = arm();
  for (let n = 0; n < 60; n++) {
    bodies.push(body(`screw${n}`, [L + n, 5, 0]));
    mates.push(mate(`s${n}`, 'fastened', `screw${n}`, 'link2', frame([0, 0, 0]), frame([n, 5, 0])));
  }
  const start = performance.now(), a = set(bodies, mates, { joint2: 120 }), took = performance.now() - start;
  check('70 parts go to a joint’s value soon', !a.why && took < 1500, `${took.toFixed(0)} ms`);
  const apart = Math.max(...mates.filter((m) => m.type === 'fastened').map((m) => { const { a: x, b: y } = mateFrames(m, a.poses); return Math.hypot(...x.o.map((v, k) => v - y.o[k])); }));
  check('and none has come off', apart < 1e-6, `${apart}`);
  // One that isn't where it belongs is still brought there.
  const off = bodies.map((b) => (b.id === 'screw7' ? { ...b, pose: at([L + 7, 9, 3]) } : b)), r = solve(off, mates);
  check('one off its place is brought back', !r.failed.length && Math.hypot(...apply(r.poses.get('screw7'), [0, 0, 0]).map((v, k) => v - apply(r.poses.get('link2'), [7, 5, 0])[k])) < 1e-6);
}

console.log(`\n${passed} passed, ${failures.length} failed`);
process.exit(failures.length ? 1 : 0);
