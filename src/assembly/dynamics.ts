import { add, cross, dot, quatRotate, scale, sub, type V3 } from '../viewport/math';
import { followed, linksAt, turned, type Mechanism } from './mechanism';

/**
 * A mechanism's motion under gravity and its motors, in joint coordinates, so its parts can't come apart. Parts don't
 * touch: they pass through each other and the floor. Units are metres, kilograms, seconds, newtons and radians.
 */
export interface Motion { q: Float64Array; v: Float64Array }
export interface Drive {
  gravity: boolean;
  motors: boolean;
  /** Where each joint's motor is heading, and how fast that place moves. */
  goal: Float64Array;
  goalSpeed: Float64Array;
  /** The most a motor can give, N m or N by joint, Infinity for as much as it takes. */
  most: Float64Array;
}
/** How stiffly a motor holds, as the frequency in rad/s it would swing at, whatever the load. */
const STIFF = 60;
/** How fast a joint coasts to a stop on its own: friction takes this much of its speed each second. */
const FRICTION = 0.5;
const LIMIT = 200;

const times = (m: number[][], v: V3): V3 => [dot(m[0] as V3, v), dot(m[1] as V3, v), dot(m[2] as V3, v)];

/** Solves A x = b for a symmetric, positive A, which it overwrites. */
function solveSpd(a: number[][], b: number[]) {
  const n = b.length;
  for (let j = 0; j < n; j++) {
    for (let k = 0; k < j; k++) a[j][j] -= a[j][k] * a[j][k];
    a[j][j] = Math.sqrt(Math.max(a[j][j], 1e-300));
    for (let i = j + 1; i < n; i++) { for (let k = 0; k < j; k++) a[i][j] -= a[i][k] * a[j][k]; a[i][j] /= a[j][j]; }
  }
  const x = [...b];
  for (let i = 0; i < n; i++) { for (let k = 0; k < i; k++) x[i] -= a[i][k] * x[k]; x[i] /= a[i][i]; }
  for (let i = n - 1; i >= 0; i--) { for (let k = i + 1; k < n; k++) x[i] -= a[k][i] * x[k]; x[i] /= a[i][i]; }
  return x;
}

/**
 * The mass matrix, and what the joints must give to have no acceleration: gravity's load and the turning parts' own
 * forces. A fixed joint has a 1 in the matrix and nothing else, so it stays still.
 */
export function equations(m: Mechanism, q: ArrayLike<number>, v: ArrayLike<number>, g: number): { M: number[][]; bias: number[] } {
  const n = m.joints.length;
  const at = linksAt(m, q);
  const axis: V3[] = [], w: V3[] = [[0, 0, 0]], alpha: V3[] = [[0, 0, 0]], acc: V3[] = [[0, 0, g]], vel: V3[] = [[0, 0, 0]];
  // Outward: how each link's frame moves with the joints' speeds and no acceleration of theirs. Gravity is the ground accelerating up.
  m.joints.forEach((j, i) => {
    const p = j.parent, z = quatRotate(at[p].q, j.axis), r = sub(at[i + 1].p, at[p].p);
    axis.push(z);
    const base = add(acc[p], add(cross(alpha[p], r), cross(w[p], cross(w[p], r))));
    vel.push(add(vel[p], cross(w[p], r)));
    if (j.type === 'revolute') {
      const spin = scale(z, v[i]);
      w.push(add(w[p], spin));
      alpha.push(add(alpha[p], cross(w[p], spin)));
      acc.push(base);
    } else {
      w.push(w[p]);
      alpha.push(alpha[p]);
      acc.push(j.type === 'prismatic' ? add(base, scale(cross(w[p], scale(z, v[i])), 2)) : base);
    }
  });
  const M = Array.from({ length: n }, () => new Array(n).fill(0));
  const bias = new Array(n).fill(0);
  for (let l = 1; l <= n; l++) {
    const link = m.links[l];
    const r = quatRotate(at[l].q, link.com), c = add(at[l].p, r), I = turned(link.inertia, at[l].q);
    const force = scale(add(acc[l], add(cross(alpha[l], r), cross(w[l], cross(w[l], r)))), link.mass);
    const torque = add(times(I, alpha[l]), cross(w[l], times(I, w[l])));
    // The joints between it and the ground, and how each would move it.
    const chain: { i: number; lin: V3; ang: V3 }[] = [];
    for (let i = l - 1; i >= 0; i = m.joints[i].parent - 1) {
      const j = m.joints[i];
      if (j.type === 'revolute') chain.push({ i, lin: cross(axis[i], sub(c, at[i + 1].p)), ang: axis[i] });
      if (j.type === 'prismatic') chain.push({ i, lin: axis[i], ang: [0, 0, 0] });
    }
    for (const a of chain) {
      bias[a.i] += dot(a.lin, force) + dot(a.ang, torque);
      const Ia = times(I, a.ang);
      for (const b of chain) M[a.i][b.i] += link.mass * dot(a.lin, b.lin) + dot(Ia, b.ang);
    }
  }
  m.joints.forEach((j, i) => { if (j.type === 'fixed') M[i][i] = 1; });
  return { M, bias };
}

/** The energy of its motion and height, to check the rest by. */
export function energy(m: Mechanism, s: Motion, g = 9.81) {
  const { M } = equations(m, s.q, s.v, 0), at = linksAt(m, s.q);
  let e = 0;
  for (let i = 0; i < s.v.length; i++) for (let j = 0; j < s.v.length; j++) e += 0.5 * s.v[i] * M[i][j] * s.v[j];
  m.links.forEach((l, i) => { e += l.mass * g * add(at[i].p, quatRotate(at[i].q, l.com))[2]; });
  return e;
}

/** How each joint's speed comes from those of the joints that lead: one column for each of them. */
function leading(m: Mechanism): { leads: number[]; G: number[][] } {
  const follow = new Map(m.follows.map((f) => [f.joint, f]));
  const leads = m.joints.flatMap((_, i) => (follow.has(i) ? [] : [i]));
  return { leads, G: m.joints.map((_, i) => leads.map((l) => (follow.has(i) ? follow.get(i)!.of.find((x) => x.joint === l)?.ratio ?? 0 : Number(i === l)))) };
}

/**
 * One step of h seconds, in place, giving what each motor gave. Joints that relations couple share one motor, on the one
 * that leads, which feels the others' weight and inertia through their ratios. Motors, friction and limits are taken at the step's end,
 * so however stiff they are it can't blow up.
 */
export function step(m: Mechanism, s: Motion, d: Drive, h: number, friction = FRICTION): Float64Array {
  const n = m.joints.length;
  const { M, bias } = equations(m, s.q, s.v, d.gravity ? 9.81 : 0);
  const { leads, G } = leading(m), leads1 = new Map(leads.map((l, k) => [l, k]));
  /** The mass and the load as the leading joints feel them. */
  const felt = leads.map((_, k) => { let mass = 0, load = 0; for (let i = 0; i < n; i++) { load += G[i][k] * bias[i]; if (G[i][k]) for (let j = 0; j < n; j++) mass += G[i][k] * M[i][j] * G[j][k]; } return { mass, load }; });
  const massAt = (i: number) => { const k = leads1.get(i); return k !== undefined ? felt[k].mass : Math.max(M[i][i], ...leads.map((_, c) => (G[i][c] ? felt[c].mass / G[i][c] ** 2 : 0))); };
  const gives = new Float64Array(n);
  /** Motors at their most, and which way. */
  const full = new Map<number, number>();
  let v: number[] = [];
  for (let round = 0; round <= n; round++) {
    const A = M.map((r) => [...r]);
    const b = new Array(n).fill(0);
    const pull: { k: number; c: number; to: number; fast: number }[] = [];
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) b[i] += M[i][j] * s.v[j];
      b[i] -= h * bias[i];
      const mass = massAt(i), j = m.joints[i], load = leads1.has(i) ? felt[leads1.get(i)!].load : 0;
      A[i][i] += h * friction * M[i][i];
      const spring = (stiff: number, to: number, fast: number) => { const k = mass * stiff * stiff, c = 2 * mass * stiff; A[i][i] += h * c + h * h * k; b[i] += h * (k * (to - s.q[i]) + c * fast); return { k, c, to, fast }; };
      pull.push({ k: 0, c: 0, to: 0, fast: 0 });
      if (j.type === 'fixed') continue;
      if (d.motors && leads1.has(i)) {
        if (full.has(i)) b[i] += h * full.get(i)!;
        // It knows the load it carries, as a robot's controller does, so it doesn't sag under it.
        else { pull[i] = spring(STIFF, d.goal[i], d.goalSpeed[i]); b[i] += h * load; }
      }
      const [least, most] = j.limits;
      if (least !== null && s.q[i] < least) spring(LIMIT, least, 0);
      else if (most !== null && s.q[i] > most) spring(LIMIT, most, 0);
    }
    if (m.follows.length) {
      const u = solveSpd(leads.map((_, r) => leads.map((_, c) => { let t = 0; for (let i = 0; i < n; i++) if (G[i][r]) for (let j = 0; j < n; j++) t += G[i][r] * A[i][j] * G[j][c]; return t; })), leads.map((_, r) => b.reduce((t, x, i) => t + G[i][r] * x, 0)));
      v = G.map((row) => row.reduce((t, x, k) => t + x * u[k], 0));
    } else v = solveSpd(A, b);
    let again = false;
    for (let i = 0; i < n; i++) {
      const p = pull[i];
      gives[i] = full.get(i) ?? (p.k ? p.k * (p.to - s.q[i] - h * v[i]) + p.c * (p.fast - v[i]) + felt[leads1.get(i)!].load : 0);
      if (!full.has(i) && Math.abs(gives[i]) > d.most[i]) { full.set(i, Math.sign(gives[i]) * d.most[i]); again = true; }
    }
    if (!again) break;
  }
  for (let i = 0; i < n; i++) { s.v[i] = m.joints[i].type === 'fixed' ? 0 : v[i]; s.q[i] += h * s.v[i]; }
  if (m.follows.length) s.q.set(followed(m, s.q));
  return gives;
}
