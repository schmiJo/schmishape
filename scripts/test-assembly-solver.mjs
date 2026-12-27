// The assembly solver on its own, against answers worked out by hand. Usage: node scripts/test-assembly-solver.mjs
import { registerHooks } from 'node:module';

// The source imports without extensions, as the bundler wants. Node needs them spelled out.
registerHooks({
  resolve(specifier, context, next) {
    if (/^\.\.?\//.test(specifier) && !/\.\w+$/.test(specifier)) return next(`${specifier}.ts`, context);
    return next(specifier, context);
  },
});

const { adjustedFrame, apply, dragTo, freedom, IDENTITY, jointValue, mateFrames, MATE_DOF, snapFirst, snapSecond, solve, symEig, tangentFreedom, unwound } = await import('../src/assembly/solver.ts');

let passed = 0;
const failures = [];
const check = (name, ok, detail = '') => {
  if (ok) { passed++; console.log(`  ok   ${name}${detail ? `  (${detail})` : ''}`); }
  else { failures.push(name); console.log(`  FAIL ${name}  ${detail}`); }
};
const near = (a, b, tol = 1e-6) => Math.abs(a - b) <= tol;
const nearV = (a, b, tol = 1e-6) => a.every((v, i) => near(v, b[i], tol));
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const rotate = (q, v) => apply({ p: [0, 0, 0], q }, v);
const sameTurn = (a, b, tol = 1e-6) => Math.abs(Math.abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3]) - 1) < tol;

const Z = { o: [0, 0, 0], x: [1, 0, 0], z: [0, 0, 1] };
const frame = (o, z = [0, 0, 1], x = [1, 0, 0]) => ({ o, x, z });
const body = (id, fixed = false, p = [0, 0, 0], q = [0, 0, 0, 1], extra = {}) => ({ id, fixed, pose: { p, q }, size: 10, ...extra });
const mate = (id, type, a, b, fa, fb, extra = {}) => ({ id, name: id, type, a, b, fa, fb, ...extra });
const withPoses = (bodies, poses) => bodies.map((b) => ({ ...b, pose: poses.get(b.id) ?? b.pose }));
const axisAngle = (axis, deg) => { const a = (deg * Math.PI) / 180 / 2; return [axis[0] * Math.sin(a), axis[1] * Math.sin(a), axis[2] * Math.sin(a), Math.cos(a)]; };

console.log('rounding');
{
  // Off by less than the solver needs to call it met, and more than the kernel takes for touching.
  const on = frame([0, -8, 34], [0, 1, 0]);
  const r = solve([body('a', false, [0, 0, 9e-8]), body('b', true)], [mate('m', 'revolute', 'a', 'b', on, on)]);
  check('a part a rounding error off its mate is put right on it', dist(r.poses.get('a').p, [0, 0, 0]) < 1e-11, String(r.poses.get('a').p));
}

console.log('eigenvalues');
for (const [n, rank] of [[30, 30], [108, 90], [108, 3], [60, 0]]) {
  // Of a sum of rank squares, as the solver's are, with many that are nothing.
  let seed = 11;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5;
  const A = new Float64Array(n * n), rows = Array.from({ length: rank }, () => Array.from({ length: n }, () => (random() > 0.3 ? 0 : random() * 10)));
  for (const r of rows) for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) A[i * n + j] += r[i] * r[j];
  const { values, vectors } = symEig(A, n);
  let off = 0, square = 0;
  for (let e = 0; e < n; e++) {
    for (let i = 0; i < n; i++) { let t = 0; for (let j = 0; j < n; j++) t += A[i * n + j] * vectors[j * n + e]; off = Math.max(off, Math.abs(t - values[e] * vectors[i * n + e])); }
    for (let f = 0; f < n; f++) { let t = 0; for (let i = 0; i < n; i++) t += vectors[i * n + e] * vectors[i * n + f]; square = Math.max(square, Math.abs(t - (e === f ? 1 : 0))); }
  }
  const most = Math.max(...values.map(Math.abs));
  check(`those of ${n} unknowns with ${rank} ties`, off <= 1e-12 * (most + 1) && square < 1e-12 && values.filter((v) => v > most * 1e-10).length === rank, `${off.toExponential(1)}, ${square.toExponential(1)}`);
}
{
  const { values, vectors } = symEig(new Float64Array([2, 1, 1, 2]), 2);
  check('a 2 by 2 by hand', near(Math.min(...values), 1) && near(Math.max(...values), 3));
  check('with unit vectors', near(Math.hypot(vectors[0], vectors[2]), 1));
}

console.log('freedom by mate type: a free part mated to a fixed one');
for (const [type, want] of Object.entries({ fastened: 0, revolute: 1, slider: 1, planar: 3, cylindrical: 2, 'pin-slot': 2, ball: 3, parallel: 4 })) {
  const bodies = [body('A', true), body('B')];
  const r = solve(bodies, [mate('m', type, 'A', 'B', Z, Z)]);
  check(`${type} leaves ${want}`, r.dof === want && r.failed.length === 0 && MATE_DOF[type] === want, `${r.dof}`);
}
check('a free part alone has 6', freedom([body('A')], []) === 6);
check('a fixed part alone has 0', freedom([body('A', true)], []) === 0);
{
  const r = solve([body('A'), body('B')], [mate('m', 'fastened', 'A', 'B', Z, Z)]);
  check('two free parts fastened have 6 between them', r.dof === 6, `${r.dof}`);
}

console.log('solving moves parts as little as it can');
{
  const bodies = [body('A', true), body('B', false, [3, 4, 5]), body('C', false, [50, 50, 50])];
  const r = solve(bodies, [mate('m', 'ball', 'A', 'B', frame([10, 0, 0]), Z)]);
  check('the connectors meet', nearV(r.poses.get('B').p, [10, 0, 0]) || dist(apply(r.poses.get('B'), [0, 0, 0]), [10, 0, 0]) < 1e-6, JSON.stringify(r.poses.get('B').p));
  check('an unmated part stays put', nearV(r.poses.get('C').p, [50, 50, 50]) && r.dof === 3 + 6, `${r.dof}`);
  check('a fixed part stays put', nearV(r.poses.get('A').p, [0, 0, 0]));
}
{
  const bodies = [body('A', false, [0, 0, 0]), body('B', false, [10, 0, 0])];
  const r = solve(bodies, [mate('m', 'ball', 'A', 'B', Z, Z)]);
  const a = r.poses.get('A').p, b = r.poses.get('B').p;
  check('two free parts meet halfway', near(a[0], 5, 1e-5) && near(b[0], 5, 1e-5), `${a[0]} ${b[0]}`);
  const l = solve(bodies, [mate('m', 'ball', 'A', 'B', Z, Z)], { light: ['B'] });
  check('a light part does nearly all of the moving', l.poses.get('A').p[0] < 0.01 && near(l.poses.get('B').p[0], l.poses.get('A').p[0], 1e-6), `${l.poses.get('A').p[0]}`);
}
{
  const r = solve([body('A', true), body('B', false, [0, 0, 0], axisAngle([1, 0, 0], 180))], [mate('m', 'revolute', 'A', 'B', Z, Z)]);
  check('axes that start opposite still come round', r.failed.length === 0 && r.residual < 1e-6 && dot(rotate(r.poses.get('B').q, [0, 0, 1]), [0, 0, 1]) > 0.999999, `${r.residual}`);
}
{
  const m = mate('m', 'revolute', 'A', 'B', frame([1, 2, 3], [0, 1, 0]), frame([4, 5, 6], [1, 0, 0], [0, 0, 1]));
  const bodies = [body('A', true, [7, 0, 0], axisAngle([0, 0, 1], 30)), body('B', false, [-3, 9, 1], axisAngle([1, 1, 0].map((v) => v / Math.SQRT2), 70))];
  const r = solve(bodies, [m]);
  const f = mateFrames(m, r.poses);
  check('frames in any direction meet from anywhere', r.failed.length === 0 && dist(f.a.o, f.b.o) < 1e-6 && dot(f.a.z, f.b.z) > 0.9999999, `${dist(f.a.o, f.b.o)}`);
}

console.log('flip and quarter turns');
{
  const f = adjustedFrame(frame([0, 0, 0]), true);
  check('flip turns Z over and keeps X', nearV(f.z, [0, 0, -1]) && nearV(f.x, [1, 0, 0]));
  const q = adjustedFrame(frame([0, 0, 0]), false, 1);
  check('a quarter turn takes X to Y', nearV(q.x, [0, 1, 0]) && nearV(q.z, [0, 0, 1]));
  const m = mate('m', 'fastened', 'A', 'B', Z, Z, { flip: true });
  const r = solve([body('A', true), body('B')], [m]);
  check('a flipped mate turns the part over', dot(rotate(r.poses.get('B').q, [0, 0, 1]), [0, 0, 1]) < -0.999999, JSON.stringify(r.poses.get('B').q));
}

console.log('snapping a connector straight there');
{
  const m = mate('m', 'fastened', 'A', 'B', frame([1, 1, 1], [0, 1, 0]), frame([5, 0, 0], [1, 0, 0], [0, 1, 0]));
  const poseB = { p: [10, 0, 0], q: axisAngle([0, 0, 1], 40) };
  const placed = new Map([['A', snapFirst(m, poseB)], ['B', poseB]]);
  const f = mateFrames(m, placed);
  check('the first part lands exactly on the second', dist(f.a.o, f.b.o) < 1e-9 && dot(f.a.z, f.b.z) > 1 - 1e-12 && dot(f.a.x, f.b.x) > 1 - 1e-12);
  const poseA = { p: [-2, 7, 1], q: axisAngle([0, 1, 0], 25) };
  const other = new Map([['A', poseA], ['B', snapSecond(m, poseA)]]);
  const g = mateFrames(m, other);
  check('and the second on the first', dist(g.a.o, g.b.o) < 1e-9 && dot(g.a.z, g.b.z) > 1 - 1e-12 && dot(g.a.x, g.b.x) > 1 - 1e-12);
}

console.log('a free drag');
{
  const bodies = [body('B', false, [1, 2, 3], axisAngle([0, 0, 1], 25))];
  const poses = dragTo(bodies, [], { kind: 'point', body: 'B', local: [4, 0, 0], target: [20, 20, 20] });
  const b = poses.get('B');
  check('the grabbed point reaches the pointer', dist(apply(b, [4, 0, 0]), [20, 20, 20]) < 1e-6, JSON.stringify(b.p));
  check('and the part doesn’t turn', sameTurn(b.q, bodies[0].pose.q));
  check('a fixed part doesn’t move', dragTo([body('B', true)], [], { kind: 'point', body: 'B', local: [0, 0, 0], target: [1, 1, 1] }) === null);
}

console.log('a revolute only swings');
{
  const m = mate('r', 'revolute', 'A', 'B', frame([10, 0, 0]), Z);
  const placed = solve([body('A', true), body('B', false, [10, 0, 0])], [m]);
  check('it starts met', placed.failed.length === 0 && placed.dof === 1);
  const bodies = withPoses([body('A', true), body('B')], placed.poses);
  // Grab it 5 along X, and pull straight up in Y.
  const poses = dragTo(bodies, [m], { kind: 'point', body: 'B', local: [5, 0, 0], target: [10, 5, 0] });
  const b = poses.get('B');
  const f = mateFrames(m, poses);
  check('the pivot stays where it was', dist(f.b.o, [10, 0, 0]) < 1e-6, JSON.stringify(f.b.o));
  check('the axis stays along Z', dot(f.b.z, [0, 0, 1]) > 1 - 1e-9);
  check('it turned a quarter', near(dot(rotate(b.q, [1, 0, 0]), [0, 1, 0]), 1, 1e-6), JSON.stringify(rotate(b.q, [1, 0, 0])));
  check('the grabbed point got there', dist(apply(b, [5, 0, 0]), [10, 5, 0]) < 1e-5);
  const far = dragTo(bodies, [m], { kind: 'point', body: 'B', local: [5, 0, 0], target: [10, 50, 0] });
  check('a pull too far goes as far as it can, still on its circle', near(dist(apply(far.get('B'), [5, 0, 0]), [10, 0, 0]), 5, 1e-6), `${dist(apply(far.get('B'), [5, 0, 0]), [10, 0, 0])}`);
  check('and points the way it was pulled', near(dot(rotate(far.get('B').q, [1, 0, 0]), [0, 1, 0]), 1, 1e-4));
  const lift = dragTo(bodies, [m], { kind: 'point', body: 'B', local: [5, 0, 0], target: [15, 0, 30] });
  check('pulling along the axis does nothing', lift === null || dist(apply(lift.get('B'), [5, 0, 0]), [15, 0, 0]) < 1e-6);
  // A wheel spun by its rim, with its center right on the axis.
  const wheel = withPoses([body('A', true), body('W', false, [0, 0, 0], [0, 0, 0, 1], { center: [0, 0, 0] })], new Map());
  const w = mate('w', 'revolute', 'A', 'W', Z, Z);
  const spun = dragTo(wheel, [w], { kind: 'point', body: 'W', local: [5, 0, 0], target: [0, 5, 0] });
  check('a wheel spins from its rim', near(dot(rotate(spun.get('W').q, [1, 0, 0]), [0, 1, 0]), 1, 1e-6), JSON.stringify(spun.get('W').q));
}

console.log('a slider only slides');
{
  const m = mate('s', 'slider', 'A', 'B', Z, Z);
  const bodies = [body('A', true), body('B')];
  const poses = dragTo(bodies, [m], { kind: 'point', body: 'B', local: [3, 0, 0], target: [13, 9, 7] });
  const b = poses.get('B');
  check('it moves only along Z', nearV(b.p, [0, 0, 7], 1e-6), JSON.stringify(b.p));
  check('without turning', sameTurn(b.q, [0, 0, 0, 1]));
  const turned = dragTo(bodies, [m], { kind: 'pose', body: 'B', pose: { p: [0, 0, 0], q: axisAngle([0, 0, 1], 30) } });
  check('and a request to turn is refused', sameTurn(turned.get('B').q, [0, 0, 0, 1]), JSON.stringify(turned.get('B').q));
}

console.log('the other types move as they should');
{
  const drag = (type, target) => dragTo([body('A', true), body('B')], [mate('m', type, 'A', 'B', Z, Z)], { kind: 'point', body: 'B', local: [0, 0, 0], target }).get('B');
  check('cylindrical slides along Z', nearV(drag('cylindrical', [4, 5, 6]).p, [0, 0, 6], 1e-6));
  check('planar slides in X and Y, not Z', nearV(drag('planar', [4, 5, 6]).p, [4, 5, 0], 1e-6));
  check('pin slot slides in X only', nearV(drag('pin-slot', [4, 5, 6]).p, [4, 0, 0], 1e-6));
  check('parallel slides anywhere', nearV(drag('parallel', [4, 5, 6]).p, [4, 5, 6], 1e-6));
  check('ball can’t slide', nearV(drag('ball', [4, 5, 6]).p, [0, 0, 0], 1e-6));
  const ball = dragTo([body('A', true), body('B')], [mate('m', 'ball', 'A', 'B', Z, Z)], { kind: 'point', body: 'B', local: [5, 0, 0], target: [0, 0, 5] }).get('B');
  check('ball swings any way', dist(apply(ball, [5, 0, 0]), [0, 0, 5]) < 1e-5, JSON.stringify(apply(ball, [5, 0, 0])));
  const par = mate('m', 'parallel', 'A', 'B', Z, Z);
  const tilted = dragTo([body('A', true), body('B')], [par], { kind: 'pose', body: 'B', pose: { p: [0, 0, 0], q: axisAngle([1, 0, 0], 45) } }).get('B');
  check('parallel won’t tilt', dot(rotate(tilted.q, [0, 0, 1]), [0, 0, 1]) > 1 - 1e-9);
  const spun = dragTo([body('A', true), body('B')], [par], { kind: 'pose', body: 'B', pose: { p: [0, 0, 0], q: axisAngle([0, 0, 1], 45) } }).get('B');
  check('but it will spin about Z', sameTurn(spun.q, axisAngle([0, 0, 1], 45), 1e-6), JSON.stringify(spun.q));
  const noSpin = dragTo([body('A', true), body('B')], [mate('m', 'planar', 'A', 'B', Z, Z)], { kind: 'point', body: 'B', local: [5, 0, 0], target: [15, 3, 0] }).get('B');
  check('a planar drag translates rather than turns', sameTurn(noSpin.q, [0, 0, 0, 1], 1e-6) && nearV(noSpin.p, [10, 3, 0], 1e-6), JSON.stringify(noSpin));
}

console.log('a fastened pair moves as one');
{
  const m = mate('f', 'fastened', 'A', 'B', frame([10, 0, 0]), Z);
  const placed = solve([body('A'), body('B', false, [10, 0, 0])], [m]);
  const bodies = withPoses([body('A'), body('B')], placed.poses);
  const relative = (ps) => { const a = ps.get('A'), b = ps.get('B'); return [b.p[0] - a.p[0], b.p[1] - a.p[1], b.p[2] - a.p[2]]; };
  const before = relative(placed.poses);
  const poses = dragTo(bodies, [m], { kind: 'point', body: 'A', local: [0, 0, 0], target: [5, 5, 5] });
  check('dragging one brings the other', dist(apply(poses.get('A'), [0, 0, 0]), [5, 5, 5]) < 1e-6);
  check('exactly as far', nearV(relative(poses), before, 1e-6), JSON.stringify(relative(poses)));
  check('and fastened to something fixed it can’t move', (() => {
    const p = dragTo([body('A', true), body('B', false, [10, 0, 0])], [m], { kind: 'point', body: 'B', local: [0, 0, 0], target: [99, 0, 0] });
    return !p || nearV(p.get('B').p, [10, 0, 0], 1e-6);
  })());
}

console.log('a chain of two revolutes');
{
  const r1 = mate('r1', 'revolute', 'A', 'B', Z, Z);
  const r2 = mate('r2', 'revolute', 'B', 'C', frame([10, 0, 0]), Z);
  const placed = solve([body('A', true), body('B'), body('C', false, [10, 0, 0])], [r1, r2]);
  check('it has two freedoms', placed.failed.length === 0 && placed.dof === 2, `${placed.dof}`);
  const bodies = withPoses([body('A', true), body('B'), body('C')], placed.poses);
  // The tip of the second arm, 10 past the elbow, pulled somewhere both arms can reach: 10 and 10 reach (10, 10).
  let current = bodies;
  let poses;
  for (const t of [[17, 5, 0], [15, 8, 0], [12, 10, 0], [10, 10, 0]]) {
    poses = dragTo(current, [r1, r2], { kind: 'point', body: 'C', local: [10, 0, 0], target: t });
    current = withPoses(current, poses);
  }
  const tip = apply(poses.get('C'), [10, 0, 0]);
  const f1 = mateFrames(r1, poses), f2 = mateFrames(r2, poses);
  check('the tip gets there', dist(tip, [10, 10, 0]) < 1e-4, JSON.stringify(tip));
  check('the first joint stays put', dist(f1.b.o, [0, 0, 0]) < 1e-6);
  check('the elbow stays 10 from it', near(dist(f2.a.o, [0, 0, 0]), 10, 1e-6), `${dist(f2.a.o, [0, 0, 0])}`);
  check('the joints stay together', dist(f2.a.o, f2.b.o) < 1e-6);
  check('everything stays flat', Math.abs(tip[2]) < 1e-6 && Math.abs(f2.a.o[2]) < 1e-6);
  const fast = dragTo(bodies, [r1, r2], { kind: 'point', body: 'C', local: [10, 0, 0], target: [50, 0, 0] });
  check('pulled past its reach, it straightens toward the pointer', near(apply(fast.get('C'), [10, 0, 0])[0], 20, 1e-3), JSON.stringify(apply(fast.get('C'), [10, 0, 0])));
}

console.log('asking for too much');
{
  const a = mate('first', 'fastened', 'A', 'B', frame([10, 0, 0]), Z);
  const b = mate('second', 'fastened', 'C', 'B', frame([0, 40, 0]), Z);
  const r = solve([body('A', true), body('C', true, [100, 0, 0]), body('B', false, [10, 0, 0])], [a, b]);
  check('the mate that can’t hold is the one named', r.failed.length === 1 && r.failed[0].mate === 'second', JSON.stringify(r.failed));
  check('and it says which one it fights', /first/.test(r.failed[0].reason), r.failed[0].reason);
  check('the first still holds', nearV(apply(r.poses.get('B'), [0, 0, 0]), [10, 0, 0], 1e-6));
  check('and nothing’s left free', r.dof === 0, `${r.dof}`);
}
{
  const r = solve([body('A', true), body('B', true, [30, 0, 0])], [mate('both', 'fastened', 'A', 'B', Z, Z)]);
  check('two fixed parts apart say so', r.failed.length === 1 && /fixed/.test(r.failed[0].reason), JSON.stringify(r.failed));
  const ok = solve([body('A', true), body('B', true)], [mate('both', 'fastened', 'A', 'B', Z, Z)]);
  check('two fixed parts already together are fine', ok.failed.length === 0);
}
{
  const r = solve([body('A')], [mate('self', 'revolute', 'A', 'A', Z, Z)]);
  check('a mate on one part says so', r.failed.length === 1 && /same part/.test(r.failed[0].reason), JSON.stringify(r.failed));
}
{
  const r1 = mate('r', 'revolute', 'A', 'B', Z, Z);
  const s1 = mate('s', 'revolute', 'A', 'B', frame([0, 0, 0], [1, 0, 0], [0, 1, 0]), frame([0, 0, 0], [1, 0, 0], [0, 1, 0]));
  const r = solve([body('A', true), body('B')], [r1, s1]);
  check('two revolutes on crossing axes lock it rather than fail', r.failed.length === 0 && r.dof === 0, `${r.dof} ${JSON.stringify(r.failed)}`);
}
{
  const same = mate('again', 'revolute', 'A', 'B', frame([0, 0, 5]), frame([0, 0, 5]));
  const r = solve([body('A', true), body('B')], [mate('r', 'revolute', 'A', 'B', Z, Z), same]);
  check('a second revolute on the same axis changes nothing', r.failed.length === 0 && r.dof === 1, `${r.dof} ${JSON.stringify(r.failed)}`);
}
{
  const r = solve([body('A', true), body('B', false, [0, 0, 0])], [mate('p', 'parallel', 'A', 'B', Z, frame([0, 0, 0], [1, 0, 0], [0, 0, 1]))]);
  check('a parallel mate turns the part to suit', r.failed.length === 0 && r.residual < 1e-6, `${r.residual}`);
}

console.log('a part that stays where it is when the mates are already met');
{
  const m = mate('r', 'revolute', 'A', 'B', Z, Z);
  const q = axisAngle([0, 0, 1], 37);
  const r = solve([body('A', true), body('B', false, [0, 0, 0], q)], [m]);
  check('a swung part stays swung', sameTurn(r.poses.get('B').q, q), JSON.stringify(r.poses.get('B').q));
}

console.log('tangent mates, by the faces they are between');
{
  const plane = { surface: 'plane', radius: 0 };
  const cyl = (r) => ({ surface: 'cylinder', radius: r });
  const ball = (r) => ({ surface: 'sphere', radius: r });
  const up = frame([0, 0, 0], [0, 0, 1]);
  // A floor's top face, and a cylinder of radius 5 standing straight up, its axis through its connector.
  let r = solve([body('F', true), body('C', false, [3, 4, 20])], [mate('t', 'tangent', 'F', 'C', up, frame([0, 0, 0], [0, 0, 1]), { sa: plane, sb: cyl(5) })]);
  let pc = r.poses.get('C');
  const axis = rotate(pc.q, [0, 0, 1]);
  check('a cylinder standing up lies down level on a plane', r.failed.length === 0 && Math.abs(axis[2]) < 1e-6, JSON.stringify(axis));
  check('with its axis its radius above it', near(apply(pc, [0, 0, 0])[2], 5, 1e-6), JSON.stringify(apply(pc, [0, 0, 0])));
  check('it can still roll, slide and turn: 4 freedoms', r.dof === 4 && tangentFreedom(plane, cyl(5)) === 4, `${r.dof}`);
  r = solve([body('F', true), body('C', false, [3, 4, 20])], [mate('t', 'tangent', 'F', 'C', up, frame([0, 0, 0], [1, 0, 0]), { sa: plane, sb: cyl(5), flip: true })]);
  check('flipped, it goes under the plane', near(apply(r.poses.get('C'), [0, 0, 0])[2], -5, 1e-6), JSON.stringify(apply(r.poses.get('C'), [0, 0, 0])));
  // The same written the other way round: the cylinder first.
  r = solve([body('C', false, [3, 4, 20]), body('F', true)], [mate('t', 'tangent', 'C', 'F', frame([0, 0, 0], [1, 0, 0]), up, { sa: cyl(5), sb: plane })]);
  check('either connector can be the cylinder', r.failed.length === 0 && near(apply(r.poses.get('C'), [0, 0, 0])[2], 5, 1e-6));
  // Two cylinders: radii 5 and 3, axes along x and tilted, 20 apart.
  r = solve([body('A', true), body('B', false, [0, 20, 1], axisAngle([0, 0, 1], 30))], [mate('t', 'tangent', 'A', 'B', frame([0, 0, 0], [1, 0, 0]), frame([0, 0, 0], [1, 0, 0]), { sa: cyl(5), sb: cyl(3) })]);
  const pb = r.poses.get('B');
  const ab = rotate(pb.q, [1, 0, 0]);
  const o = apply(pb, [0, 0, 0]);
  check('two cylinders keep their axes parallel', r.failed.length === 0 && near(Math.abs(ab[0]), 1, 1e-6), JSON.stringify(ab));
  check('and their radii apart', near(Math.hypot(o[1], o[2]), 8, 1e-6), `${Math.hypot(o[1], o[2])}`);
  r = solve([body('A', true), body('B', false, [0, 20, 1], axisAngle([0, 0, 1], 30))], [mate('t', 'tangent', 'A', 'B', frame([0, 0, 0], [1, 0, 0]), frame([0, 0, 0], [1, 0, 0]), { sa: cyl(5), sb: cyl(3), flip: true })]);
  const oi = apply(r.poses.get('B'), [0, 0, 0]);
  check('flipped, one rolls inside the other', near(Math.hypot(oi[1], oi[2]), 2, 1e-6), `${Math.hypot(oi[1], oi[2])}`);
  r = solve([body('F', true), body('S', false, [1, 2, 30])], [mate('t', 'tangent', 'F', 'S', up, frame([0, 0, 0]), { sa: plane, sb: ball(4) })]);
  check('a ball rests on a plane', near(apply(r.poses.get('S'), [0, 0, 0])[2], 4, 1e-6) && r.dof === 5, `${apply(r.poses.get('S'), [0, 0, 0])} ${r.dof}`);
  r = solve([body('A', true), body('S', false, [10, 10, 10])], [mate('t', 'tangent', 'A', 'S', frame([0, 0, 0]), frame([0, 0, 0]), { sa: ball(4), sb: ball(6) })]);
  check('two balls touch', near(dist(apply(r.poses.get('S'), [0, 0, 0]), [0, 0, 0]), 10, 1e-6));
  r = solve([body('F', true), body('P', false, [1, 2, 30], axisAngle([1, 0, 0], 40))], [mate('t', 'tangent', 'F', 'P', up, frame([0, 0, 0], [0, 0, 1]), { sa: plane, sb: plane })]);
  const pp = r.poses.get('P');
  check('two flat faces go face to face', near(apply(pp, [0, 0, 0])[2], 0, 1e-6) && near(rotate(pp.q, [0, 0, 1])[2], -1, 1e-6) && r.dof === 3, `${rotate(pp.q, [0, 0, 1])} ${r.dof}`);
}

console.log('width mates');
{
  // A slot's middle plane, x = 10, facing x, and a tab's middle somewhere else.
  const r = solve([body('S', true), body('T', false, [3, 4, 5])], [mate('w', 'width', 'S', 'T', frame([10, 0, 0], [1, 0, 0]), frame([0, 0, 0], [0, 0, 1]))]);
  const o = apply(r.poses.get('T'), [0, 0, 0]);
  check('the tab’s middle goes onto the slot’s', near(o[0], 10, 1e-6) && r.dof === 5, `${o} ${r.dof}`);
  check('and nothing else moves', near(o[1], 4, 1e-6) && near(o[2], 5, 1e-6), `${o}`);
}

console.log('patterns and exploded views');
{
  const { derivedCopies, explodeShifts, compose, inverse } = await import('../src/assembly/extras.ts');
  const inst = (id, p, q = [0, 0, 0, 1]) => ({ id, tab: 't1', body: 'f1', number: 1, name: null, pose: { p, q }, fixed: false, hidden: false });
  const data = { format: 'schmishape-assembly', version: 1, instances: [inst('A', [10, 0, 0]), inst('B', [0, 0, 5])], mates: [], next: 9,
    patterns: [
      { id: 'p1', name: 'Row', of: ['A'], type: 'linear', axis: 'y', spacing: 15, degrees: 0, count: 3, suppressed: false },
      { id: 'p2', name: 'Ring', of: ['A'], type: 'circular', axis: 'z', spacing: 0, degrees: 90, count: 4, suppressed: false },
      { id: 'p3', name: 'Off', of: ['B'], type: 'linear', axis: 'x', spacing: 5, degrees: 0, count: 5, suppressed: true },
    ] };
  const c = derivedCopies(data, () => undefined);
  const row = c.filter((x) => x.from === 'p1');
  check('a linear pattern of 3 makes 2 copies, spaced along its direction', row.length === 2 && nearV(row[0].pose.p, [10, 15, 0]) && nearV(row[1].pose.p, [10, 30, 0]), JSON.stringify(row.map((x) => x.pose.p)));
  const ring = c.filter((x) => x.from === 'p2');
  check('a circular one turns them about its axis', ring.length === 3 && nearV(ring[0].pose.p, [0, 10, 0]) && nearV(ring[1].pose.p, [-10, 0, 0]) && nearV(ring[2].pose.p, [0, -10, 0]), JSON.stringify(ring.map((x) => x.pose.p)));
  check('turned as well as moved', nearV(rotate(ring[0].pose.q, [1, 0, 0]), [0, 1, 0]));
  check('a suppressed one makes none', !c.some((x) => x.from === 'p3'));
  // An axis along a connector follows its part.
  const along = { ...data, patterns: [{ id: 'p4', name: 'Along', of: ['A'], type: 'linear', axis: { instance: 'B', connector: { kind: 'face', ref: 'x', how: 'centroid', frame: frame([0, 0, 0], [0, 0, 1]) } }, spacing: 10, degrees: 0, count: 2, suppressed: false }] };
  along.instances[1].pose = { p: [0, 0, 5], q: axisAngle([0, 1, 0], 90) };
  const a = derivedCopies(along, () => undefined);
  check('along a connector, it goes the way the connector’s part points it', a.length === 1 && nearV(a[0].pose.p, [20, 0, 0]), JSON.stringify(a.map((x) => x.pose.p)));
  const pose = { p: [1, 2, 3], q: axisAngle([Math.SQRT1_2, Math.SQRT1_2, 0], 33) };
  const back = compose(pose, inverse(pose));
  check('a pose and its inverse cancel', nearV(back.p, [0, 0, 0]) && sameTurn(back.q, [0, 0, 0, 1]));
  const ex = { ...data, explodes: [{ id: 'x1', name: 'E', steps: [{ instances: ['A'], shift: [0, 0, 10] }, { instances: ['A', 'B'], shift: [5, 0, 0] }] }] };
  check('an exploded view half way has done its first step', nearV(explodeShifts(ex, 'x1', 0.5).get('A'), [0, 0, 10]) && !explodeShifts(ex, 'x1', 0.5).has('B'));
  check('and all the way, both', nearV(explodeShifts(ex, 'x1', 1).get('A'), [5, 0, 10]) && nearV(explodeShifts(ex, 'x1', 1).get('B'), [5, 0, 0]));
  check('three quarters of the way, half the second', nearV(explodeShifts(ex, 'x1', 0.75).get('B'), [2.5, 0, 0]));
}

console.log('offsets and limits');
{
  const fixedA = [body('A'), body('B', true)];
  const r = solve(fixedA, [mate('m', 'fastened', 'A', 'B', Z, frame([10, 0, 0]), { offset: { x: 1, y: 2, z: 3, turn: 90 } })]);
  check('a fastened part sits at its offset from the other connector', nearV(r.poses.get('A').p, [11, 2, 3]), JSON.stringify(r.poses.get('A').p));
  check('and turned by it', nearV(rotate(r.poses.get('A').q, [1, 0, 0]), [0, 1, 0]), JSON.stringify(rotate(r.poses.get('A').q, [1, 0, 0])));
  const m = mate('m', 'revolute', 'A', 'B', Z, Z, { offset: { z: 5 } });
  check('snapping goes straight there', nearV(snapFirst(m, { p: [0, 0, 0], q: [0, 0, 0, 1] }).p, [0, 0, 5]));
  const held = solve([body('A', false, [0, 0, 40]), body('B', true)], [mate('m', 'slider', 'A', 'B', Z, Z, { limits: { travel: [0, 25] } })]);
  check('a slider past its limit comes back to it', nearV(held.poses.get('A').p, [0, 0, 25]), JSON.stringify(held.poses.get('A').p));
  check('and still has its freedom', held.dof === 1 && !held.failed.length, `${held.dof}`);
  const slider = [mate('m', 'slider', 'A', 'B', Z, Z, { limits: { travel: [0, 25] } })];
  const down = dragTo([body('A', false, [0, 0, 10]), body('B', true)], slider, { kind: 'point', body: 'A', local: [0, 0, 0], target: [0, 0, -30] });
  check('dragging it stops at the other end', nearV(down.get('A').p, [0, 0, 0], 1e-5), JSON.stringify(down.get('A').p));
  const inside = dragTo([body('A', false, [0, 0, 10]), body('B', true)], slider, { kind: 'point', body: 'A', local: [0, 0, 0], target: [0, 0, 18] });
  check('and is free between them', nearV(inside.get('A').p, [0, 0, 18], 1e-5), JSON.stringify(inside.get('A').p));
  const turned = (deg, limits) => {
    const s = solve([body('A', false, [0, 0, 0], axisAngle([0, 0, 1], deg)), body('B', true)], [mate('m', 'revolute', 'A', 'B', Z, Z, { limits: { turn: limits } })]);
    const x = rotate(s.poses.get('A').q, [1, 0, 0]);
    return (Math.atan2(x[1], x[0]) * 180) / Math.PI;
  };
  check('a hinge opened too far stops at its limit', near(turned(120, [0, 90]), 90, 1e-4), `${turned(120, [0, 90])}`);
  check('one turned the wrong way stops at the other', near(turned(-20, [0, 90]), 0, 1e-4), `${turned(-20, [0, 90])}`);
  check('limits past half a turn work', near(((turned(200, [0, 270]) % 360) + 360) % 360, 200, 1e-4), `${turned(200, [0, 270])}`);
  check('a limit on one side only leaves the other free', near(turned(-60, [null, 45]), -60, 1e-4) && near(turned(80, [null, 45]), 45, 1e-4));
  const pin = solve([body('A', false, [50, 0, 0]), body('B', true)], [mate('m', 'pin-slot', 'A', 'B', Z, Z, { limits: { travel: [-8, 8] } })]);
  check('a pin stops at the end of its slot', nearV(pin.poses.get('A').p, [8, 0, 0], 1e-5), JSON.stringify(pin.poses.get('A').p));
}

console.log('speed');
{
  // Ten parts in a chain, about what one drag has to solve in a real assembly.
  const bodies = [body('P0', true)];
  const mates = [];
  for (let i = 1; i < 10; i++) {
    bodies.push(body(`P${i}`, false, [i * 10, 0, 0]));
    mates.push(mate(`r${i}`, 'revolute', `P${i - 1}`, `P${i}`, frame([10, 0, 0]), Z));
  }
  const placed = solve(bodies, mates);
  check('nine revolutes in a chain have nine freedoms', placed.dof === 9 && placed.failed.length === 0, `${placed.dof}`);
  const current = withPoses(bodies, placed.poses);
  // The processor's own time, which other programs running don't add to.
  const t0 = process.cpuUsage();
  let n = 0;
  let last = current;
  for (let a = 0; a < 30; a++) {
    const p = dragTo(last, mates, { kind: 'point', body: 'P9', local: [0, 0, 0], target: [90 - a, a, 0] });
    last = withPoses(last, p);
    n++;
  }
  const spent = process.cpuUsage(t0), ms = (spent.user + spent.system) / 1000 / n;
  check('dragging it is quick enough for a pointer', ms < 40, `${ms.toFixed(1)} ms per move`);
  const res = solve(last, mates);
  check('and it’s still together', res.residual < 1e-5, `${res.residual}`);
}
void IDENTITY;

console.log('relations');
{
  const relation = (id, first, second, ratio, phase = 0) => ({ id, name: id, first: { mate: first[0], key: first[1] }, second: { mate: second[0], key: second[1] }, ratio, phase });
  /** Turns a joint by holding it, in steps, as joints_set does. The joints' turns are carried along. */
  const turnTo = (bodies, mates, relations, id, key, to, steps = 1) => {
    let turned = unwound(bodies, mates, relations, new Map(bodies.map((b) => [b.id, b.pose]))), r;
    const m = mates.find((x) => x.id === id), from = key === 'turn' ? turned.get(id) : jointValue(m, new Map(bodies.map((b) => [b.id, b.pose]))).travel;
    for (let n = 1; n <= steps; n++) {
      const now = mates.map((x) => ({ ...x, turned: turned.get(x.id), ...(x.id === id ? { hold: { [key]: from + ((to - from) * n) / steps } } : {}) }));
      r = solve(bodies, now, { relations });
      bodies = withPoses(bodies, r.poses);
      turned = r.turned;
    }
    return { ...r, bodies, mates: mates.map((x) => ({ ...x, turned: turned.get(x.id) })) };
  };
  const travelOf = (r, id) => jointValue(r.mates.find((m) => m.id === id), r.poses).travel;
  // Two gears 24 apart, each with a rack: the gripper. The racks run along X, above and below.
  const alongX = (o) => frame(o, [1, 0, 0], [0, 1, 0]);
  const bodies = [body('plate', true), body('g1'), body('g2', false, [24, 0, 0]), body('f1', false, [0, 12, 0]), body('f2', false, [24, 12, 0])];
  const mates = [mate('G1', 'revolute', 'g1', 'plate', Z, Z), mate('G2', 'revolute', 'g2', 'plate', Z, frame([24, 0, 0])), mate('S1', 'slider', 'f1', 'plate', alongX([0, 0, 0]), alongX([0, 12, 0])), mate('S2', 'slider', 'f2', 'plate', alongX([0, 0, 0]), alongX([24, 12, 0]))];
  const perDegree = (2 * Math.PI * 12) / 360;
  const relations = [relation('gear', ['G1', 'turn'], ['G2', 'turn'], -1), relation('rack1', ['G1', 'turn'], ['S1', 'travel'], -perDegree), relation('rack2', ['G2', 'turn'], ['S2', 'travel'], -perDegree)];
  check('four joints have 4 freedoms, and one each less by relation', [0, 1, 2, 3].every((n) => solve(bodies, mates, { relations: relations.slice(0, n) }).dof === 4 - n));
  let r = turnTo(bodies, mates, relations, 'G1', 'turn', 30);
  check('turn one gear and the other and both fingers move', !r.failed.length && near(r.turned.get('G2'), -30, 1e-7) && near(travelOf(r, 'S1'), -30 * perDegree, 1e-7) && near(travelOf(r, 'S2'), 30 * perDegree, 1e-7), `${r.turned.get('G2')} ${travelOf(r, 'S1')}`);
  r = turnTo(bodies, mates, relations, 'S2', 'travel', 12 * Math.PI);
  check('or push a finger half a turn’s worth, in one go', near(r.turned.get('G1'), 180, 1e-6) && near(travelOf(r, 'S1'), -12 * Math.PI, 1e-6), `${r.turned.get('G1')}`);
  r = turnTo(bodies, mates, relations, 'G1', 'turn', 1000, 67);
  check('and on past a full turn', near(r.turned.get('G1'), 1000) && near(r.turned.get('G2'), -1000) && near(travelOf(r, 'S1'), -1000 * perDegree), `${r.turned.get('G2')} ${travelOf(r, 'S1')}`);
  const lost = unwound(r.bodies, mates, relations, r.poses);
  check('the slides say which turn it’s in, without the turns kept', near(lost.get('G1'), 1000) && near(lost.get('G2'), -1000), `${[...lost]}`);

  const limited = mates.map((m) => (m.id === 'S2' ? { ...m, limits: { travel: [-5, 5] } } : m.id === 'S1' ? { ...m, limits: { travel: [-8, 8] } } : m));
  r = turnTo(bodies, limited, relations, 'G1', 'turn', 90);
  check('a joint held where the other can’t follow is refused', r.failed.length > 0, JSON.stringify(r.failed));
  const swing = (ms, target, rel = relations) => { const turned = new Map(), p = dragTo(bodies, ms, { kind: 'point', body: 'g1', local: [10, 0, 0], target }, 12, rel, turned); return p && { poses: p, turned, mates: ms }; };
  r = swing(mates, [0, 10, 0]);
  check('a drag takes the others along', near(r.turned.get('G1'), 90, 1e-4) && near(r.turned.get('G2'), -90, 1e-4) && near(travelOf(r, 'S1'), -90 * perDegree, 1e-4), `${r.turned.get('G1')}`);
  r = swing(limited, [0, 10, 0]);
  check('a limit on one stops the others, at the first one reached', near(travelOf(r, 'S2'), 5) && near(travelOf(r, 'S1'), -5) && near(r.turned.get('G1'), 5 / perDegree), `${travelOf(r, 'S1')} ${travelOf(r, 'S2')} ${r.turned.get('G1')}`);
  r = swing(limited, [0, -10, 0]);
  check('the other way too', near(travelOf(r, 'S2'), -5) && near(r.turned.get('G1'), -5 / perDegree), `${travelOf(r, 'S2')}`);
  r = solve(bodies, mates, { relations: [...relations, relation('wrong', ['S1', 'travel'], ['S2', 'travel'], -1, 3)] });
  check('a relation that can’t hold is named, and the rest does', r.failed.length === 1 && r.failed[0].mate === 'wrong' && r.dof === 1, JSON.stringify(r.failed));

  const screw = [mate('C', 'cylindrical', 'g1', 'plate', Z, Z)];
  r = turnTo(bodies.slice(0, 2), screw, [relation('thread', ['C', 'turn'], ['C', 'travel'], 1.5 / 360)], 'C', 'turn', 720, 48);
  check('a screw goes its lead each turn', near(travelOf(r, 'C'), 3) && near(r.turned.get('C'), 720), `${travelOf(r, 'C')}`);
  check('and has one freedom of two', freedom(bodies.slice(0, 2), screw) === 2 && freedom(bodies.slice(0, 2), screw, [relation('thread', ['C', 'turn'], ['C', 'travel'], 1.5 / 360)]) === 1);
  check('and pulled along it turns', near(turnTo(bodies.slice(0, 2), screw, [relation('thread', ['C', 'turn'], ['C', 'travel'], 1.5 / 360)], 'C', 'travel', 0.75).turned.get('C'), 180));
}

console.log('a planetary gearbox: sun 12, planets 18, ring 48');
{
  const relation = (id, first, second, ratio) => ({ id, name: id, first: { mate: first, key: 'turn' }, second: { mate: second, key: 'turn' }, ratio, phase: 0 });
  const at = [0, 120, 240].map((d) => [15 * Math.cos((d * Math.PI) / 180), 15 * Math.sin((d * Math.PI) / 180), 0]);
  const bodies = [body('housing', true), body('sun'), body('carrier'), ...at.map((p, i) => body(`p${i}`, false, p))];
  const mates = [mate('Sun', 'revolute', 'sun', 'housing', Z, Z), mate('Carrier', 'revolute', 'carrier', 'housing', Z, Z), mate('Sun on carrier', 'revolute', 'sun', 'carrier', Z, Z), ...at.map((p, i) => mate(`P${i}`, 'revolute', `p${i}`, 'carrier', Z, frame(p)))];
  const relations = at.flatMap((_, i) => [relation(`sun-${i}`, 'Sun on carrier', `P${i}`, -12 / 18), relation(`ring-${i}`, 'Carrier', `P${i}`, -48 / 18)]);
  check('it has one freedom', freedom(bodies, mates, relations) === 1, `${freedom(bodies, mates, relations)}`);
  let now = bodies, turned = unwound(bodies, mates, relations, new Map(bodies.map((b) => [b.id, b.pose]))), r;
  for (let n = 1; n <= 60; n++) {
    r = solve(now, mates.map((m) => ({ ...m, turned: turned.get(m.id), ...(m.id === 'Sun' ? { hold: { turn: 15 * n } } : {}) })), { relations });
    now = withPoses(now, r.poses); turned = r.turned;
  }
  check('the carrier turns at 12/60 of the sun, 180° for 900°', !r.failed.length && near(turned.get('Carrier'), 180, 1e-5) && near(turned.get('Sun'), 900, 1e-5), `${turned.get('Carrier')}`);
  check('the planets at -48/18 of the carrier, on it', [0, 1, 2].every((i) => near(turned.get(`P${i}`), -480, 1e-5)), `${turned.get('P0')}`);
  check('and are on the other side of the sun', dist(r.poses.get('p0').p, [-15, 0, 0]) < 1e-6);
  const p = dragTo(bodies, mates, { kind: 'point', body: 'carrier', local: [15, 0, 0], target: [0, 15, 0] }, 12, relations, turned = new Map());
  check('dragged by the carrier, the sun goes five times as far', !!p && near(turned.get('Carrier'), 90, 1e-3) && near(turned.get('Sun'), 450, 1e-2), `${[...turned]}`);
}

console.log('exploded views worked out');
{
  const { workOutSteps } = await import('../src/assembly/explode.ts');
  const at = (x, y, z, dx, dy, dz) => [[x - dx / 2, y - dy / 2, z], [x + dx / 2, y + dy / 2, z + dz]];
  const corners = ([a, b]) => [0, 1, 2, 3, 4, 5, 6, 7].flatMap((i) => [i & 1 ? b[0] : a[0], i & 2 ? b[1] : a[1], i & 4 ? b[2] : a[2]]);
  const part = (id, box, extra = {}) => ({ id, kind: id, fixed: false, boxes: [box], points: new Float32Array(corners(box)), ...extra });
  const screw = (id, x, y) => part(id, at(x, y, 33, 8, 8, 16), { kind: 'screw', points: new Float32Array([...corners(at(x, y, 33, 4, 4, 12)), ...corners(at(x, y, 45, 8, 8, 4))]) });
  const screws = [[-40, -25], [0, -25], [40, -25], [-40, 25], [0, 25], [40, 25]].map(([x, y], i) => screw(`s${i}`, x, y));
  const housing = part('housing', at(0, 0, 0, 100, 60, 40), { fixed: true }), lid = part('lid', at(0, 0, 40, 100, 60, 5)), shaft = part('shaft', [[-70, -5, 15], [60, 5, 25]]);
  const X = [1, 0, 0], up = [0, 0, 1], parts = [housing, lid, ...screws, shaft];
  const links = [...screws.map((s) => ({ a: s.id, b: 'lid', axis: up })), { a: 'lid', b: 'housing', axis: up }, { a: 'shaft', b: 'housing', axis: X }];
  /** Whether boxes that were apart ever go through each other, step by step as they're shown. */
  const collides = (list, steps) => {
    const by = new Map(list.map((p) => [p.id, [0, 0, 0]])), found = [];
    const meet = (a, b) => [0, 1, 2].every((k) => a.boxes[0][0][k] + by.get(a.id)[k] < b.boxes[0][1][k] + by.get(b.id)[k] - 1e-6 && b.boxes[0][0][k] + by.get(b.id)[k] < a.boxes[0][1][k] + by.get(a.id)[k] - 1e-6);
    let was = new Set(list.flatMap((a, i) => list.slice(i + 1).filter((b) => meet(a, b)).map((b) => `${a.id} ${b.id}`)));
    for (const s of steps) for (let n = 0; n < 40; n++) {
      for (const id of s.instances) by.set(id, by.get(id).map((v, k) => v + s.shift[k] / 40));
      const now = new Set(list.flatMap((a, i) => list.slice(i + 1).filter((b) => meet(a, b)).map((b) => `${a.id} ${b.id}`)));
      for (const pair of now) if (!was.has(pair)) found.push(pair);
      was = now;
    }
    return { found, left: [...was] };
  };
  for (const [name, by] of [['with mates', links], ['without mates', []]]) {
    const steps = workOutSteps(parts, by, []), of = (id) => steps.findIndex((s) => s.instances.includes(id));
    check(`${name}: six screws in one step, before the lid, both up`, of('s0') >= 0 && steps[of('s0')].instances.length === 6 && of('s0') < of('lid') && steps[of('s0')].shift[2] > steps[of('lid')].shift[2] && steps[of('lid')].shift[2] > 0, JSON.stringify(steps));
    check(`${name}: the shaft goes out along itself, and what's fixed stays`, steps[of('shaft')].shift[0] !== 0 && steps[of('shaft')].shift[1] === 0 && steps[of('shaft')].shift[2] === 0 && of('housing') < 0);
    const { found, left } = collides(parts, steps);
    check(`${name}: nothing runs into anything on the way, and all are apart after`, !found.length && !left.length, [...found, ...left].join());
    check(`${name}: the same again, whatever order the mates are in`, JSON.stringify(workOutSteps(parts, [...by].reverse(), [])) === JSON.stringify(steps));
  }
  const held = workOutSteps(parts, links, [['lid', ...screws.map((s) => s.id)]]);
  check('grouped with its screws, the lid takes them along', held.find((s) => s.instances.includes('lid')).instances.length === 7, JSON.stringify(held));
  const one = workOutSteps(parts, links, [], new Set(['lid']));
  check('asked for one part, only that one moves', one.length === 1 && one[0].instances.join() === 'lid', JSON.stringify(one));
  const stack = [1, 2, 3, 4].map((i) => part(`p${i}`, at(0, 0, i * 10, 50, 50, 10))), piled = workOutSteps(stack, [], []);
  check('a stack without anything fixed comes apart in a line', piled.length === 3 && piled.every((s) => !s.shift[0] && !s.shift[1]) && !collides(stack, piled).left.length, JSON.stringify(piled));

  // A gripper's drive by its real shapes: a plate with a pocket open at the top, two gears in it on their shafts, and a lid.
  const { across, boxSolid, WaysOut } = await import('../src/assembly/wayout.ts');
  /** A block over a grid, as high in each of its cells as `top` says, or not there at all. */
  const block = (xs, ys, z0, top) => {
    const out = [], quad = (a, b, c, d) => out.push(...a, ...b, ...c, ...a, ...c, ...d), high = (i, j) => (i < 0 || j < 0 || i > xs.length - 2 || j > ys.length - 2 ? z0 : top(i, j));
    for (let i = 0; i < xs.length - 1; i++) for (let j = 0; j < ys.length - 1; j++) {
      const [x0, x1, y0, y1, h] = [xs[i], xs[i + 1], ys[j], ys[j + 1], high(i, j)];
      if (h <= z0) continue;
      quad([x0, y0, h], [x1, y0, h], [x1, y1, h], [x0, y1, h]);
      quad([x0, y0, z0], [x0, y1, z0], [x1, y1, z0], [x1, y0, z0]);
      for (const [n, a, b] of [[high(i, j - 1), [x0, y0], [x1, y0]], [high(i + 1, j), [x1, y0], [x1, y1]], [high(i, j + 1), [x1, y1], [x0, y1]], [high(i - 1, j), [x0, y1], [x0, y0]]]) if (n < h) quad([...a, n], [...b, n], [...b, h], [...a, h]);
    }
    const cell = (list, v) => list.findIndex((x, i) => v > x && v < list[i + 1]);
    return { mesh: out, within: ([x, y, z]) => { const i = cell(xs, x), j = cell(ys, y); return i >= 0 && j >= 0 && z > z0 && z < high(i, j); } };
  };
  /** Turned about Z at a place, from rings [inner, outer, from, to] one on the other. With teeth, the outside goes in and out. */
  const turnedPart = (x, y, rings, teeth = 0) => {
    const out = [], n = teeth ? teeth * 4 : 32, r = (v, k) => (teeth && k % 4 > 1 ? v - 2 : v), at = (v, k, z) => [x + v * Math.cos((k * 2 * Math.PI) / n), y + v * Math.sin((k * 2 * Math.PI) / n), z];
    const quad = (a, b, c, d) => out.push(...a, ...b, ...c, ...a, ...c, ...d);
    for (const [inner, outer, z0, z1] of rings) for (let k = 0; k < n; k++) {
      const [o0, o1] = [r(outer, k), r(outer, k + 1)];
      quad(at(o0, k, z0), at(o1, k + 1, z0), at(o1, k + 1, z1), at(o0, k, z1));
      quad(at(inner, k, z1), at(o0, k, z1), at(o1, k + 1, z1), at(inner, k + 1, z1));
      quad(at(inner, k, z0), at(inner, k + 1, z0), at(o1, k + 1, z0), at(o0, k, z0));
      if (inner) quad(at(inner, k, z0), at(inner, k, z1), at(inner, k + 1, z1), at(inner, k + 1, z0));
    }
    // Its outside only as far as it's round all the way, so that what's found in it really is.
    const least = Math.cos(Math.PI / n);
    return { mesh: out, within: ([px, py, z]) => rings.some(([inner, outer, z0, z1]) => { const d = Math.hypot(px - x, py - y); return d > inner && d < (outer - (teeth ? 2 : 0)) * least && z > z0 && z < z1; }) };
  };
  const shaped = (id, { mesh, within }, extra = {}) => { const by = (f, start, k) => mesh.reduce((m, v, i) => (i % 3 === k ? f(m, v) : m), start); return part(id, [[0, 1, 2].map((k) => by(Math.min, Infinity, k)), [0, 1, 2].map((k) => by(Math.max, -Infinity, k))], { points: new Float32Array(mesh), solids: [new Float32Array(mesh)], within, ...extra }); };
  /** What gets into what as the steps are played, by points on the one and the other's exact shape. */
  const runsInto = (list, steps) => {
    const by = new Map(list.map((p) => [p.id, [0, 0, 0]])), found = new Set();
    for (const s of steps) for (let n = 0; n < 25; n++) {
      for (const id of s.instances) by.set(id, by.get(id).map((v, k) => v + s.shift[k] / 25));
      for (const a of list) for (const b of list) {
        if (a === b || s.instances.includes(a.id) === s.instances.includes(b.id)) continue;
        const off = by.get(a.id).map((v, k) => v - by.get(b.id)[k]), t = a.solids[0];
        for (let i = 0; i < t.length; i += 9) if (b.within([0, 1, 2].map((k) => (t[i + k] + t[i + 3 + k] + t[i + 6 + k]) / 3 + off[k]))) { found.add(`${a.id} in ${b.id}`); break; }
      }
    }
    return [...found].join();
  };
  const volume = (t) => { let v = 0; for (let i = 0; i < t.length; i += 9) v += (t[i] * (t[i + 4] * t[i + 8] - t[i + 5] * t[i + 7]) - t[i + 1] * (t[i + 3] * t[i + 8] - t[i + 5] * t[i + 6]) + t[i + 2] * (t[i + 3] * t[i + 7] - t[i + 4] * t[i + 6])) / 6; return v; };
  check('a box as triangles has its outside outside', near(volume(boxSolid([[1, 2, 3], [4, 6, 8]])), 60, 1e-4));
  check('looking along a direction is right-handed, whichever it is', [[0, 0, 1], [0, -1, 0], [1, 0, 0], [0.6, 0, -0.8]].every((d) => { const [u, v] = across(d); return near(u[1] * v[2] - u[2] * v[1], d[0], 1e-9) && near(u[2] * v[0] - u[0] * v[2], d[1], 1e-9) && near(u[0] * v[1] - u[1] * v[0], d[2], 1e-9); }));

  const xs = [-40, -36, -34, -30, -14, -8, 8, 14, 30, 34, 36, 40], ys = [-25, -23, -19, -17, -3, 3, 17, 19, 23, 25];
  const hole = (i, j) => (i === 4 || i === 6) && j === 4, corner = (i, j) => (i === 1 || i === 9) && (j === 1 || j === 7);
  // The floor is 4 thick with a blind hole for each shaft, and the walls round the pocket are 14 high.
  const plate = shaped('plate', block(xs, ys, 0, (i, j) => (hole(i, j) ? 2 : i > 2 && i < 8 && j > 2 && j < 6 ? 4 : corner(i, j) ? 3 : 14)), { fixed: true });
  const cover = shaped('cover', block(xs, ys, 14, (i, j) => (corner(i, j) ? 14 : 18)));
  const pins = [-11, 11].map((x, i) => shaped(`pin${i}`, turnedPart(x, 0, [[0, 2.9, 2, 13.5]]), { kind: 'pin' })), gears = [-11, 11].map((x, i) => shaped(`gear${i}`, turnedPart(x, 0, [[3, 11, 4.2, 12]], 12), { kind: 'gear' }));
  const bolts = [[-35, -21], [35, -21], [-35, 21], [35, 21]].map(([x, y], i) => shaped(`bolt${i}`, turnedPart(x, y, [[0, 0.95, 5, 18], [0, 1.9, 18, 20]]), { kind: 'bolt' }));
  const drive = [plate, cover, ...pins, ...gears, ...bolts], driven = [...bolts.map((b) => ({ a: b.id, b: 'cover', axis: up })), { a: 'cover', b: 'plate', axis: up }, ...[0, 1].flatMap((i) => [{ a: `pin${i}`, b: 'plate', axis: up }, { a: `gear${i}`, b: `pin${i}`, axis: up }])];
  check('the shapes are as they should be', drive.every((p) => volume(p.solids[0]) > 0));
  const probe = new WaysOut([[pins[0].solids[0]], [plate.solids[0]], [cover.solids[0]]], 0.05);
  check('a shaft in a blind hole can’t go down, and goes up to the lid; past the rim of its hole it’s out', probe.room(0, 1, [0, 0, -1]) < 0.1 && near(probe.room(0, 2, up), 0.5, 0.01) && probe.room(0, 1, up) === Infinity && near(probe.span(0, 1, up)[1], 2, 0.01), [probe.room(0, 1, [0, 0, -1]), probe.room(0, 2, up), probe.room(0, 1, up), probe.span(0, 1, up)].join(' '));
  const thread = new Float32Array(turnedPart(-11, 0, [[0, 3.4, 2, 13.5]]).mesh), bored = new Float32Array(turnedPart(-11, 0, [[3, 20, 0, 14]]).mesh), tight = new WaysOut([[thread], [bored]], 0.05);
  check('a thread that’s a little in its hole’s wall can’t go sideways through it, but along it', [X, [-1, 0, 0], [0, 1, 0]].every((d) => tight.room(0, 1, d) < 0.1) && tight.room(0, 1, up) === Infinity, [X, [-1, 0, 0], [0, 1, 0], up].map((d) => tight.room(0, 1, d)).join(' '));
  for (const [name, by] of [['with mates', driven], ['without mates', []]]) {
    const steps = workOutSteps(drive, by, []), of = (id) => steps.findIndex((s) => s.instances.includes(id)), end = (id) => steps.reduce((v, s) => v + (s.instances.includes(id) ? s.shift[2] : 0), 0);
    check(`${name}: gears in a pocket go up out of it, and end below the lid`, gears.every((g) => end(g.id) > 0 && g.boxes[0][0][2] + end(g.id) > 14 && g.boxes[0][1][2] + end(g.id) < cover.boxes[0][0][2] + end('cover')) && of('cover') < of('gear0'), JSON.stringify(steps));
    check(`${name}: both gears in one step, and all of it only up`, of('gear0') === of('gear1') && steps.every((s) => !s.shift[0] && !s.shift[1] && s.shift[2] > 0));
    check(`${name}: none runs into another by its real shape`, runsInto(drive, steps) === '', runsInto(drive, steps));
  }
  check('that would be seen: straight down, the gears run into the floor', /gear0 in plate/.test(runsInto(drive, [{ instances: ['gear0'], shift: [0, 0, -30] }])));

  // An arm that turns on its base, joint on joint, with a plate held under it by bolts that only have room to come out upwards a little.
  const link = (id, x, z, dx, dz) => part(id, [[x, -8, z], [x + dx, 8, z + dz]]);
  const arm = [part('base', at(0, 0, 0, 80, 80, 20), { fixed: true }), part('turret', at(0, 0, 20, 50, 50, 20)), link('upper', -10, 40, 20, 80), link('fore', -10, 120, 120, 20), link('hand', 110, 115, 30, 30), ...[[-34, -34], [34, -34], [-34, 34], [34, 34]].map(([x, y], i) => part(`b${i}`, at(x, y, 10, 8, 8, 18), { kind: 'b' }))];
  const jointed = [['turret', 'base', up], ['upper', 'turret', [0, 1, 0]], ['fore', 'upper', [0, 1, 0]], ['hand', 'fore', X], ...[0, 1, 2, 3].map((i) => [`b${i}`, 'base', up])].map(([a, b, axis]) => ({ a, b, axis }));
  const chain = workOutSteps(arm, jointed, []), stepOf = (id) => chain.find((s) => s.instances.includes(id)), last = chain.at(-1);
  check('a turret rises off its base with the whole arm on it, last of all', last.instances[0] === 'turret' && last.instances.slice().sort().join() === 'fore,hand,turret,upper' && !last.shift[0] && !last.shift[1] && last.shift[2] > 0, JSON.stringify(chain));
  check('each joint takes along what comes after it', chain.find((s) => s.instances[0] === 'upper').instances.slice().sort().join() === 'fore,hand,upper' && chain.find((s) => s.instances[0] === 'fore').instances.slice().sort().join() === 'fore,hand');
  check('its bolts come out together, up and not over the arm', stepOf('b0').instances.length === 4 && stepOf('b0').shift[2] > 0 && stepOf('b0').shift[2] < 60, JSON.stringify(stepOf('b0')));
  check('and all are apart', !collides(arm, chain).left.length && !collides(arm, chain).found.length, JSON.stringify(collides(arm, chain)));

  const twelve = Array.from({ length: 12 }, (_, n) => [(n % 4) * 100, Math.floor(n / 4) * 70, 0]), moved = (list, o) => list.map((v, i) => v + o[i % 3]);
  const fleet = twelve.flatMap((o, n) => drive.map((p) => ({ ...p, id: `${p.id}/${n}`, boxes: p.boxes.map((b) => b.map((v) => moved(v, o))), points: moved(p.points, o), solids: p.solids.map((t) => moved(t, o)) }))), fleetLinks = twelve.flatMap((_, n) => driven.map((l) => ({ ...l, a: `${l.a}/${n}`, b: `${l.b}/${n}` })));
  const t1 = performance.now(), flown = workOutSteps(fleet, fleetLinks, []), real = performance.now() - t1;
  check('120 parts by their real shapes take about a second at most', flown.length > 0 && real < 1200, `${Math.round(real)} ms`);
  const many = Array.from({ length: 100 }, (_, i) => part(`m${i}`, at((i % 10) * 20, (Math.floor(i / 10) % 5) * 20, Math.floor(i / 50) * 20, 20, 20, 20), { kind: `k${i % 7}` }));
  const t0 = performance.now(), lots = workOutSteps(many, [], []), took = performance.now() - t0;
  check('a hundred parts take well under a second', lots.length > 0 && took < 800, `${Math.round(took)} ms`);
}

console.log(`\n${passed} passed, ${failures.length} failed`);
process.exit(failures.length ? 1 : 0);
