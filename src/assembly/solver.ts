/**
 * Where an assembly's parts go. Plain math, with no DOM or engine, so it can be tested on its own.
 *
 * Each free part has six unknowns: a move of its center and a small rotation about it. Each mate gives equations
 * between two connector frames. A solve takes the smallest move that meets them, with rotation costing about what it
 * costs to move the part's surface as far. A drag asks for more in order: first the mates, then the grabbed point
 * reaching the pointer, then as little turning of the grabbed part as possible. So a free part just translates, and a
 * part on a revolute swings.
 */
import { add, cross, dot, normalize, quatAxis, quatFromBasis, quatMul, quatNormalize, quatRotate, scale, sub, type Quat, type V3 } from '../viewport/math';

export interface Pose { p: V3; q: Quat }
/** A connector in its part's own coordinates. */
export interface Frame { o: V3; x: V3; z: V3 }
export type MateType = 'fastened' | 'revolute' | 'slider' | 'planar' | 'cylindrical' | 'pin-slot' | 'ball' | 'parallel' | 'tangent' | 'width';
/** The face a tangent mate's connector is on: its kind of surface, and its radius if it's round. */
export interface Shape { surface: 'plane' | 'cylinder' | 'sphere'; radius: number }

/** Where the first connector goes from the second, along the second's axes in mm and turned about its Z in degrees. */
export interface Offset { x?: number; y?: number; z?: number; turn?: number }
export type Range = [number | null, number | null];
/** How far a joint can go: along its axis in mm and about it in degrees. Null is no limit. */
export interface Limits { travel?: Range; turn?: Range }
/** Which of those each type of mate takes: an offset where it holds still, and a limit where it moves. */
export const MATE_OFFSETS: Partial<Record<MateType, (keyof Offset)[]>> = { fastened: ['x', 'y', 'z', 'turn'], revolute: ['z'], slider: ['x', 'y', 'turn'], planar: ['z'], 'pin-slot': ['z'] };
export const MATE_LIMITS: Partial<Record<MateType, (keyof Limits)[]>> = { revolute: ['turn'], slider: ['travel'], cylindrical: ['travel', 'turn'], 'pin-slot': ['travel', 'turn'] };

export interface SolverBody {
  id: string;
  pose: Pose;
  fixed: boolean;
  /** Where the part turns about when it's moved, in its own coordinates, and roughly how big it is. */
  center?: V3;
  size?: number;
}
export interface SolverMate {
  id: string;
  name: string;
  type: MateType;
  /** The instances and their connectors. */
  a: string;
  b: string;
  fa: Frame;
  fb: Frame;
  /** Flips the second connector's Z, and turns it by quarter turns. */
  flip?: boolean;
  quarter?: number;
  offset?: Offset;
  limits?: Limits;
  /** A joint being kept at one of its limits, which only the solver sets. */
  hold?: { travel?: number; turn?: number };
  /** For a tangent mate: the faces the connectors are on. */
  sa?: Shape;
  sb?: Shape;
  /** How far it had turned when last solved, in degrees and counting whole turns, where relations need it told apart. */
  turned?: number;
}
/** One way a joint moves: about its axis in degrees, or along it in mm. */
export interface JointRef { mate: string; key: keyof Limits }
/** Two joints that move together: the second is at `phase` plus `ratio` times where the first is, in the joints' own units. */
export interface SolverRelation { id: string; name: string; first: JointRef; second: JointRef; ratio: number; phase: number }
export interface MateFailure { mate: string; reason: string }
export interface SolveResult { poses: Map<string, Pose>; failed: MateFailure[]; dof: number; residual: number; /** How far each joint that relations reach has turned, counting whole turns. */ turned: Map<string, number> }

export const IDENTITY: Pose = { p: [0, 0, 0], q: [0, 0, 0, 1] };
export const MATE_DOF: Record<MateType, number> = { fastened: 0, revolute: 1, slider: 1, planar: 3, cylindrical: 2, 'pin-slot': 2, ball: 3, parallel: 4, tangent: 4, width: 5 };
const TOL = 1e-7;
/** Mates that hold are brought this close if they can be, so that parts that touch are told from parts that nearly do. */
const FINE = 1e-11;
const NAMES: Record<MateType, string> = { fastened: 'Fastened', revolute: 'Revolute', slider: 'Slider', planar: 'Planar', cylindrical: 'Cylindrical', 'pin-slot': 'Pin slot', ball: 'Ball', parallel: 'Parallel', tangent: 'Tangent', width: 'Width' };
export const mateTypeName = (t: MateType) => NAMES[t];

interface WorldFrame { o: V3; x: V3; y: V3; z: V3 }

export const apply = (pose: Pose, v: V3): V3 => add(pose.p, quatRotate(pose.q, v));

const inverse = (q: Quat): Quat => [-q[0], -q[1], -q[2], q[3]];
/** Where one pose is as seen from another, and a pose given that way put back. */
export const poseFrom = (base: Pose, pose: Pose): Pose => ({ p: quatRotate(inverse(base.q), sub(pose.p, base.p)), q: quatMul(inverse(base.q), pose.q) });
export const poseOnto = (base: Pose, local: Pose): Pose => ({ p: apply(base, local.p), q: quatNormalize(quatMul(base.q, local.q)) });

/** A connector as the mate reads it, with its flip and quarter turns. */
export function adjustedFrame(f: Frame, flip = false, quarter = 0): Frame {
  let x = f.x, z = f.z, y = cross(z, x);
  if (flip) {
    z = scale(z, -1);
    y = scale(y, -1);
  }
  const k = ((quarter % 4) + 4) % 4;
  for (let i = 0; i < k; i++) [x, y] = [y, scale(x, -1)];
  return { o: f.o, x, z };
}

/** The second connector, with its flip and quarter turns, and the mate's offset from it. */
export function secondFrame(m: SolverMate): Frame {
  const f = adjustedFrame(m.fb, m.flip, m.quarter);
  const o = m.offset;
  if (!o) return f;
  const y = cross(f.z, f.x);
  const t = ((o.turn ?? 0) * Math.PI) / 180;
  return {
    o: add(f.o, add(add(scale(f.x, o.x ?? 0), scale(y, o.y ?? 0)), scale(f.z, o.z ?? 0))),
    x: add(scale(f.x, Math.cos(t)), scale(y, Math.sin(t))),
    z: f.z,
  };
}

function worldFrame(pose: Pose, f: Frame): WorldFrame {
  const z = quatRotate(pose.q, f.z), x = quatRotate(pose.q, f.x);
  return { o: apply(pose, f.o), x, y: cross(z, x), z };
}

/** Where a part's pose has to be for its connector to sit exactly on a frame given in world coordinates. */
export function snapPose(moving: Frame, onto: { o: V3; x: V3; z: V3 }): Pose {
  const toWorld = quatFromBasis(onto.x, cross(onto.z, onto.x), onto.z);
  const toLocal = quatFromBasis(moving.x, cross(moving.z, moving.x), moving.z);
  const q = quatNormalize(quatMul(toWorld, [-toLocal[0], -toLocal[1], -toLocal[2], toLocal[3]]));
  return { p: sub(onto.o, quatRotate(q, moving.o)), q };
}

/** Where the first connector of a mate should go so the two coincide: the pose for part `a`. */
export function snapFirst(m: SolverMate, poseB: Pose): Pose {
  const b = secondFrame(m);
  return snapPose(m.fa, { o: apply(poseB, b.o), x: quatRotate(poseB.q, b.x), z: quatRotate(poseB.q, b.z) });
}

/** The same, for moving the second part onto the first. */
export function snapSecond(m: SolverMate, poseA: Pose): Pose {
  const b = secondFrame(m);
  return snapPose(b, { o: apply(poseA, m.fa.o), x: quatRotate(poseA.q, m.fa.x), z: quatRotate(poseA.q, m.fa.z) });
}

// Cyclic Jacobi, which is short, accurate and fine at the sizes one group of mated parts reaches.
export function symEig(input: Float64Array, n: number): { values: Float64Array; vectors: Float64Array } {
  if (n > 24) return symEigLarge(input, n);
  const a = input.slice();
  const v = new Float64Array(n * n);
  for (let i = 0; i < n; i++) v[i * n + i] = 1;
  for (let sweep = 0; sweep < 30; sweep++) {
    let off = 0, diag = 0;
    for (let i = 0; i < n; i++) {
      diag += a[i * n + i] * a[i * n + i];
      for (let j = i + 1; j < n; j++) off += a[i * n + j] * a[i * n + j];
    }
    if (off <= 1e-26 * (diag + 1e-300)) break;
    for (let p = 0; p < n; p++) {
      for (let q = p + 1; q < n; q++) {
        const apq = a[p * n + q];
        if (Math.abs(apq) < 1e-300) continue;
        const theta = (a[q * n + q] - a[p * n + p]) / (2 * apq);
        const t = Math.sign(theta || 1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1));
        const c = 1 / Math.sqrt(t * t + 1), s = t * c;
        for (let k = 0; k < n; k++) {
          const akp = a[k * n + p], akq = a[k * n + q];
          a[k * n + p] = c * akp - s * akq;
          a[k * n + q] = s * akp + c * akq;
        }
        for (let k = 0; k < n; k++) {
          const apk = a[p * n + k], aqk = a[q * n + k];
          a[p * n + k] = c * apk - s * aqk;
          a[q * n + k] = s * apk + c * aqk;
        }
        for (let k = 0; k < n; k++) {
          const vkp = v[k * n + p], vkq = v[k * n + q];
          v[k * n + p] = c * vkp - s * vkq;
          v[k * n + q] = s * vkp + c * vkq;
        }
      }
    }
  }
  const values = new Float64Array(n);
  for (let i = 0; i < n; i++) values[i] = a[i * n + i];
  return { values, vectors: v };
}

/**
 * The same for many unknowns, as a gearbox has: made tridiagonal by reflections and solved from there, which takes a
 * fraction of the time that turning pairs of them does. After Householder, and Bowdler, Martin, Reinsch and Wilkinson.
 */
function symEigLarge(input: Float64Array, n: number): { values: Float64Array; vectors: Float64Array } {
  const V = Float64Array.from(input), d = new Float64Array(n), e = new Float64Array(n);
  for (let j = 0; j < n; j++) d[j] = V[(n - 1) * n + j];
  for (let i = n - 1; i > 0; i--) {
    let size = 0, h = 0;
    for (let k = 0; k < i; k++) size += Math.abs(d[k]);
    if (size === 0) {
      e[i] = d[i - 1];
      for (let j = 0; j < i; j++) { d[j] = V[(i - 1) * n + j]; V[i * n + j] = 0; V[j * n + i] = 0; }
    } else {
      for (let k = 0; k < i; k++) { d[k] /= size; h += d[k] * d[k]; }
      let f = d[i - 1], g = f > 0 ? -Math.sqrt(h) : Math.sqrt(h);
      e[i] = size * g;
      h -= f * g;
      d[i - 1] = f - g;
      e.fill(0, 0, i);
      for (let j = 0; j < i; j++) {
        f = d[j];
        V[j * n + i] = f;
        g = e[j] + V[j * n + j] * f;
        for (let k = j + 1; k < i; k++) { const v = V[k * n + j]; g += v * d[k]; e[k] += v * f; }
        e[j] = g;
      }
      f = 0;
      for (let j = 0; j < i; j++) { e[j] /= h; f += e[j] * d[j]; }
      const hh = f / (h + h);
      for (let j = 0; j < i; j++) e[j] -= hh * d[j];
      for (let j = 0; j < i; j++) {
        f = d[j];
        g = e[j];
        for (let k = j; k < i; k++) V[k * n + j] -= f * e[k] + g * d[k];
        d[j] = V[(i - 1) * n + j];
        V[i * n + j] = 0;
      }
    }
    d[i] = h;
  }
  // The reflections put together, row by row, as the rows lie side by side in memory.
  const g = new Float64Array(n);
  for (let i = 0; i < n - 1; i++) {
    V[(n - 1) * n + i] = V[i * n + i];
    V[i * n + i] = 1;
    const h = d[i + 1];
    if (h !== 0) {
      for (let k = 0; k <= i; k++) d[k] = V[k * n + i + 1] / h;
      g.fill(0, 0, i + 1);
      for (let k = 0; k <= i; k++) { const v = V[k * n + i + 1]; if (v) for (let j = 0; j <= i; j++) g[j] += v * V[k * n + j]; }
      for (let k = 0; k <= i; k++) { const v = d[k]; if (v) for (let j = 0; j <= i; j++) V[k * n + j] -= g[j] * v; }
    }
    for (let k = 0; k <= i; k++) V[k * n + i + 1] = 0;
  }
  for (let j = 0; j < n; j++) { d[j] = V[(n - 1) * n + j]; V[(n - 1) * n + j] = 0; }
  V[n * n - 1] = 1;
  // From here on the vectors are kept as rows, which are turned two at a time.
  const W = new Float64Array(n * n);
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) W[j * n + i] = V[i * n + j];
  e.copyWithin(0, 1);
  e[n - 1] = 0;
  let f = 0, most = 0;
  for (let l = 0; l < n; l++) {
    most = Math.max(most, Math.abs(d[l]) + Math.abs(e[l]));
    let m = l;
    while (m < n - 1 && Math.abs(e[m]) > 2.220446049250313e-16 * most) m++;
    if (m > l) for (let tries = 0; tries < 60; tries++) {
      let q = d[l], p = (d[l + 1] - q) / (2 * e[l]), r = p < 0 ? -Math.hypot(p, 1) : Math.hypot(p, 1);
      d[l] = e[l] / (p + r);
      d[l + 1] = e[l] * (p + r);
      const next = d[l + 1], shift = q - d[l];
      for (let i = l + 2; i < n; i++) d[i] -= shift;
      f += shift;
      p = d[m];
      let c = 1, c2 = 1, c3 = 1, s = 0, s2 = 0;
      const after = e[l + 1];
      for (let i = m - 1; i >= l; i--) {
        c3 = c2;
        c2 = c;
        s2 = s;
        q = c * e[i];
        const h = c * p;
        r = Math.hypot(p, e[i]);
        e[i + 1] = s * r;
        s = e[i] / r;
        c = p / r;
        p = c * d[i] - s * q;
        d[i + 1] = h + s * (c * q + s * d[i]);
        const a = i * n, b = a + n;
        for (let k = 0; k < n; k++) { const v = W[b + k], u = W[a + k]; W[b + k] = s * u + c * v; W[a + k] = c * u - s * v; }
      }
      p = (-s * s2 * c3 * after * e[l]) / next;
      e[l] = s * p;
      d[l] = c * p;
      if (Math.abs(e[l]) <= 2.220446049250313e-16 * most) break;
    }
    d[l] += f;
    e[l] = 0;
  }
  const vectors = new Float64Array(n * n);
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) vectors[i * n + j] = W[j * n + i];
  return { values: d, vectors };
}

/** One equation: its error, and how it changes with each variable. */
interface Row { value: number; coef: Map<number, number> }

interface System {
  vars: string[];
  index: Map<string, number>;
  bodies: Map<string, SolverBody>;
  poses: Map<string, Pose>;
  /** The parts each unknown moves, as those that are fastened together already move as one. */
  members: string[][];
  /** What those turn about, in each one's own coordinates. */
  middle: Map<string, V3>;
  /** The mates that fasten them, which nothing here can change any more. */
  within: Set<string>;
  /** Unknowns are scaled: a move as it is, a turn by the part's size, each by its weight. */
  moveScale: number[];
  turnScale: number[];
  /** For several parts in one, how it turns for each of its three unknowns, in the first part's coordinates. */
  turnAxes: (V3[] | null)[];
  angular: number;
  relations: SolverRelation[];
  /** The turns relations go by, which count on past a full one. They follow the poses step by step. */
  turned: Map<string, number>;
}

/** Fastened mates met this well are taken as one body. Any other is still brought closer, as `polish` does. */
const MET = 1e-10;

/**
 * Parts fastened together go in as one unknown, so an arm of 90 parts is as quick to solve as one of 7. It gives what
 * solving them one by one would, as moving the lot costs what moving each of its parts does.
 */
function makeSystem(bodies: Map<string, SolverBody>, poses: Map<string, Pose>, ids: string[], light?: Set<string>, relations: SolverRelation[] = [], turned = new Map<string, number>(), mates: SolverMate[] = []): System {
  let angular = 1;
  for (const id of ids) angular = Math.max(angular, bodies.get(id)!.size ?? 1);
  const up = new Map<string, string>(), within = new Set<string>();
  const find = (id: string): string => { let x = id; while (up.has(x)) x = up.get(x)!; return x; };
  for (const m of mates) {
    if (m.type !== 'fastened') continue;
    const A = worldFrame(poses.get(m.a)!, m.fa), B = worldFrame(poses.get(m.b)!, secondFrame(m));
    if (Math.max(...sub(A.o, B.o).map(Math.abs), ...[...sub(A.z, B.z), ...sub(A.x, B.x)].map((v) => Math.abs(v) * angular)) > MET) continue;
    within.add(m.id);
    const a = find(m.a), b = find(m.b);
    if (a !== b) up.set(a, b);
  }
  const lots = new Map<string, string[]>(), still = new Set<string>();
  if (within.size) for (const m of mates) for (const id of [m.a, m.b]) if (bodies.get(id)!.fixed) still.add(find(id));
  for (const id of ids) { const key = find(id); if (!still.has(key)) lots.set(key, [...(lots.get(key) ?? []), id]); }

  const members = [...lots.values()], middle = new Map<string, V3>(), index = new Map<string, number>();
  const moveScale: number[] = [], turnScale: number[] = [], turnAxes: (V3[] | null)[] = [];
  // Something light takes the movement, and everything else stays as still as it can.
  const weightOf = (id: string) => (light && light.size ? (light.has(id) ? 1 : 0.02) : 1);
  const sizeOf = (id: string) => Math.max(bodies.get(id)!.size ?? 1, 1e-3);
  members.forEach((lot, i) => {
    for (const id of lot) index.set(id, i);
    if (lot.length === 1) {
      middle.set(lot[0], bodies.get(lot[0])!.center ?? [0, 0, 0]);
      moveScale.push(weightOf(lot[0]));
      turnScale.push(weightOf(lot[0]) / sizeOf(lot[0]));
      turnAxes.push(null);
      return;
    }
    // Each part's move costs by its own center and its turn by its size, which adds up as mass and inertia do.
    const each = lot.map((id) => ({ c: apply(poses.get(id)!, bodies.get(id)!.center ?? [0, 0, 0]), k: 1 / weightOf(id) ** 2, size: sizeOf(id) }));
    const total = each.reduce((t, x) => t + x.k, 0), c = scale(each.reduce((t: V3, x) => add(t, scale(x.c, x.k)), [0, 0, 0]), 1 / total);
    const cost = new Float64Array(9);
    for (const x of each) {
      const r = sub(x.c, c), rr = dot(r, r) + x.size ** 2;
      for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) cost[a * 3 + b] += x.k * ((a === b ? rr : 0) - r[a] * r[b]);
    }
    const { values, vectors } = symEig(cost, 3), back = inverse(poses.get(lot[0])!.q);
    for (const id of lot) { const p = poses.get(id)!; middle.set(id, quatRotate(inverse(p.q), sub(c, p.p))); }
    moveScale.push(1 / Math.sqrt(total));
    turnScale.push(1);
    turnAxes.push([0, 1, 2].map((k) => quatRotate(back, scale([vectors[k], vectors[3 + k], vectors[6 + k]], 1 / Math.sqrt(values[k])))));
  });
  return { vars: members.map((lot) => lot[0]), index, bodies, poses, members, middle, within, moveScale, turnScale, turnAxes, angular, relations, turned: new Map(turned) };
}

/** What a part turns about as it's solved: its own center, or that of all it's fastened to. */
const centerOf = (sys: System, id: string): V3 => apply(sys.poses.get(id)!, sys.middle.get(id) ?? sys.bodies.get(id)!.center ?? [0, 0, 0]);

/** The turn that an unknown's three numbers come to, in the world. */
function turnFrom(sys: System, i: number, x: V3): V3 {
  const axes = sys.turnAxes[i];
  if (!axes) return scale(x, sys.turnScale[i]);
  return quatRotate(sys.poses.get(sys.vars[i])!.q, add(add(scale(axes[0], x[0]), scale(axes[1], x[1])), scale(axes[2], x[2])));
}

function addCoef(row: Row, sys: System, id: string, move: V3 | null, turn: V3 | null) {
  const i = sys.index.get(id);
  if (i === undefined) return;
  const base = i * 6;
  if (move) for (let k = 0; k < 3; k++) if (move[k]) row.coef.set(base + k, (row.coef.get(base + k) ?? 0) + move[k] * sys.moveScale[i]);
  if (!turn) return;
  const axes = sys.turnAxes[i];
  if (axes) {
    const own = quatRotate(inverse(sys.poses.get(sys.vars[i])!.q), turn);
    for (let k = 0; k < 3; k++) row.coef.set(base + 3 + k, (row.coef.get(base + 3 + k) ?? 0) + dot(axes[k], own));
  } else for (let k = 0; k < 3; k++) if (turn[k]) row.coef.set(base + 3 + k, (row.coef.get(base + 3 + k) ?? 0) + turn[k] * sys.turnScale[i]);
}

const AXES: V3[] = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];

function mateRows(sys: System, m: SolverMate): Row[] {
  const fa = sys.poses.get(m.a)!, fb = sys.poses.get(m.b)!;
  const A = worldFrame(fa, m.fa);
  const B = worldFrame(fb, secondFrame(m));
  const ca = centerOf(sys, m.a), cb = centerOf(sys, m.b);
  const ra = sub(A.o, ca), rb = sub(B.o, cb);
  const d = sub(B.o, A.o);
  const rows: Row[] = [];
  /** How far apart the connectors are along a direction fixed in the world. */
  const along = (u: V3) => {
    const row: Row = { value: dot(d, u), coef: new Map() };
    addCoef(row, sys, m.b, u, cross(rb, u));
    addCoef(row, sys, m.a, scale(u, -1), scale(cross(ra, u), -1));
    rows.push(row);
  };
  /** The same along a direction that turns with the first connector. */
  const alongA = (u: V3) => {
    const row: Row = { value: dot(d, u), coef: new Map() };
    addCoef(row, sys, m.b, u, cross(rb, u));
    addCoef(row, sys, m.a, scale(u, -1), add(scale(cross(ra, u), -1), cross(u, d)));
    rows.push(row);
  };
  /** Two axes pointing the same way. Scaled, so that being a turn out counts like being a distance out. */
  const aligned = (ua: V3, ub: V3) => {
    const S = sys.angular;
    for (const e of AXES) {
      const row: Row = { value: S * dot(sub(ub, ua), e), coef: new Map() };
      addCoef(row, sys, m.b, null, scale(cross(ub, e), S));
      addCoef(row, sys, m.a, null, scale(cross(ua, e), -S));
      rows.push(row);
    }
  };
  if (m.type === 'tangent') return tangentRows(sys, m);
  switch (m.type) {
    case 'width':
      // Only the second connector's origin, on the first's xy plane: between two faces each, a tab centred in a slot.
      alongA(A.z);
      break;
    case 'fastened':
      AXES.forEach(along);
      aligned(A.z, B.z);
      aligned(A.x, B.x);
      break;
    case 'revolute':
      AXES.forEach(along);
      aligned(A.z, B.z);
      break;
    case 'slider':
      alongA(A.x);
      alongA(A.y);
      aligned(A.z, B.z);
      aligned(A.x, B.x);
      break;
    case 'cylindrical':
      alongA(A.x);
      alongA(A.y);
      aligned(A.z, B.z);
      break;
    case 'planar':
      alongA(A.z);
      aligned(A.z, B.z);
      break;
    case 'pin-slot':
      alongA(A.y);
      alongA(A.z);
      aligned(A.z, B.z);
      break;
    case 'ball':
      AXES.forEach(along);
      break;
    case 'parallel':
      aligned(A.z, B.z);
      break;
  }
  if (m.hold?.travel !== undefined) {
    alongA(m.type === 'pin-slot' ? A.x : A.z);
    rows[rows.length - 1].value += m.hold.travel;
  }
  if (m.hold?.turn !== undefined) {
    const row: Row = { value: (sys.angular * (sys.turned.has(m.id) ? turnNow(sys, m, A, B) - m.hold.turn : wrapped(turnOf(A, B) - m.hold.turn, 0)) * Math.PI) / 180, coef: new Map() };
    addCoef(row, sys, m.a, null, scale(B.z, sys.angular));
    addCoef(row, sys, m.b, null, scale(B.z, -sys.angular));
    rows.push(row);
  }
  return rows;
}

/** An angle in degrees, as the one within half a turn of `middle`. */
const wrapped = (degrees: number, middle: number) => degrees - 360 * Math.round((degrees - middle) / 360);
/** How far the first connector is turned from the second, about the second's Z, in degrees. */
const turnOf = (A: WorldFrame, B: WorldFrame) => (Math.atan2(dot(A.x, B.y), dot(A.x, B.x)) * 180) / Math.PI;

/** Where a mate's joint is now: the first connector from the second, along the axis and about it. */
export function jointValue(m: SolverMate, poses: Map<string, Pose>) {
  const { a: A, b: B } = mateFrames(m, poses);
  return { travel: dot(sub(A.o, B.o), m.type === 'pin-slot' ? A.x : B.z), turn: turnOf(A, B) };
}

/** How far a joint has turned, counting whole turns if it's one that relations reach. */
const turnNow = (sys: System, m: SolverMate, A: WorldFrame, B: WorldFrame) => { const last = sys.turned.get(m.id); return last === undefined ? turnOf(A, B) : wrapped(turnOf(A, B), last); };
/** Has the turns catch up with the poses, after a step that's less than half a turn. */
function track(sys: System, mates: SolverMate[]) {
  if (sys.turned.size) for (const m of mates) if (sys.turned.has(m.id)) sys.turned.set(m.id, wrapped(jointValue(m, sys.poses).turn, sys.turned.get(m.id)!));
}

/** Adds how a joint's value changes as its parts move, times `k`. */
function addJoint(row: Row, sys: System, m: SolverMate, key: keyof Limits, A: WorldFrame, B: WorldFrame, k: number) {
  if (key === 'turn') {
    addCoef(row, sys, m.a, null, scale(B.z, (k * 180) / Math.PI));
    addCoef(row, sys, m.b, null, scale(B.z, (-k * 180) / Math.PI));
    return;
  }
  const d = sub(A.o, B.o);
  if (m.type === 'pin-slot') {
    const u = scale(A.x, k);
    addCoef(row, sys, m.a, u, add(cross(sub(A.o, centerOf(sys, m.a)), u), cross(u, d)));
    addCoef(row, sys, m.b, scale(u, -1), scale(cross(sub(B.o, centerOf(sys, m.b)), u), -1));
    return;
  }
  const u = scale(B.z, k);
  addCoef(row, sys, m.a, u, cross(sub(A.o, centerOf(sys, m.a)), u));
  addCoef(row, sys, m.b, scale(u, -1), sub(cross(u, d), cross(sub(B.o, centerOf(sys, m.b)), u)));
}

function relationRows(sys: System, mates: SolverMate[]): Row[] {
  return sys.relations.flatMap((r) => {
    const ends = [r.first, r.second].map((j) => {
      const m = mates.find((x) => x.id === j.mate);
      if (!m) return null;
      const { a: A, b: B } = mateFrames(m, sys.poses);
      return { m, A, B, key: j.key, value: j.key === 'turn' ? turnNow(sys, m, A, B) : dot(sub(A.o, B.o), B.z), size: j.key === 'turn' ? (sys.angular * Math.PI) / 180 : 1 };
    });
    const [a, b] = ends;
    if (!a || !b) return [];
    // Scaled so that neither side counts for more than a distance of its own would.
    const k = 1 / Math.max(1 / b.size, Math.abs(r.ratio) / a.size);
    const row: Row = { value: k * (b.value - r.phase - r.ratio * a.value), coef: new Map() };
    addJoint(row, sys, b.m, b.key, b.A, b.B, k);
    addJoint(row, sys, a.m, a.key, a.A, a.B, -k * r.ratio);
    return [row];
  });
}

/** The mates, with those past a limit held at it, or only the one furthest past. The same list when none are. */
function heldAtLimits(sys: System, mates: SolverMate[], one = false): SolverMate[] {
  let any = false;
  if (one) {
    const past = mates.map((m) => { const h = heldAtLimits(sys, [m])[0]; if (h === m) return 0; const now = jointValue(m, sys.poses), t = sys.turned.get(m.id) ?? now.turn; return 1 + Math.max(Math.abs((h.hold!.turn ?? t) - t), Math.abs((h.hold!.travel ?? now.travel) - now.travel)); });
    const worst = past.indexOf(Math.max(...past));
    return past[worst] ? mates.map((m, i) => (i === worst ? heldAtLimits(sys, [m])[0] : m)) : mates;
  }
  const out = mates.map((m) => {
    if (!m.limits) return m;
    const now = jointValue(m, sys.poses), turned = sys.turned.get(m.id);
    const hold = { ...m.hold };
    for (const key of MATE_LIMITS[m.type] ?? []) {
      const [least, most] = m.limits[key] ?? [null, null];
      if (hold[key] !== undefined || (least === null && most === null)) continue;
      const v = key === 'turn' ? turned ?? wrapped(now.turn, least !== null && most !== null ? (least + most) / 2 : 0) : now[key];
      if (least !== null && v < least - 1e-6) hold[key] = least;
      else if (most !== null && v > most + 1e-6) hold[key] = most;
    }
    if (Object.keys(hold).length === Object.keys(m.hold ?? {}).length) return m;
    any = true;
    return { ...m, hold };
  });
  return any ? out : mates;
}

/**
 * How many ways a tangent mate leaves its parts to move, by the faces it's between: two planes slide and turn on each
 * other, a cylinder can also roll, and a ball can turn every way.
 */
export function tangentFreedom(sa?: Shape, sb?: Shape) {
  if (!sa || !sb) return MATE_DOF.tangent;
  const kinds = [sa.surface, sb.surface].sort().join();
  return ({ 'plane,plane': 3, 'cylinder,plane': 4, 'cylinder,cylinder': 4, 'plane,sphere': 5, 'cylinder,sphere': 5, 'sphere,sphere': 5 } as Record<string, number>)[kinds] ?? 4;
}

/**
 * A tangent mate: whatever keeps two faces touching, from the shapes of the faces its connectors are on, as the
 * kernel's is. A flat face's connector has Z along its outward normal, a cylinder's along its axis with its origin on
 * it, and a ball's origin at its center. The other part goes outside a flat face, and round faces go outside each other;
 * flip takes the other side, or one inside the other.
 */
function tangentRows(sys: System, m: SolverMate): Row[] {
  // The equations are written with the flat face first, then a cylinder, then a ball.
  const order = { plane: 0, cylinder: 1, sphere: 2 };
  const sa = m.sa ?? { surface: 'plane', radius: 0 }, sb = m.sb ?? { surface: 'plane', radius: 0 };
  const swap = order[sb.surface] < order[sa.surface];
  const [ida, idb, fa, fb, shA, shB] = swap ? [m.b, m.a, m.fb, m.fa, sb, sa] : [m.a, m.b, m.fa, m.fb, sa, sb];
  const A = worldFrame(sys.poses.get(ida)!, fa), B = worldFrame(sys.poses.get(idb)!, fb);
  const ca = centerOf(sys, ida), cb = centerOf(sys, idb);
  const rows: Row[] = [];
  const S = sys.angular;
  /** A row of the value and its gradient: points move and turn with their part, directions only turn. */
  const row = (value: number, terms: { id: string; at?: V3; c?: V3; dir?: V3; g: V3 }[]) => {
    const r: Row = { value, coef: new Map() };
    for (const t of terms) {
      if (t.at) addCoef(r, sys, t.id, t.g, cross(sub(t.at, t.c!), t.g));
      else addCoef(r, sys, t.id, null, cross(t.dir!, t.g));
    }
    rows.push(r);
  };
  const side = m.flip ? -1 : 1;
  /** The distance of a point of B's from A's plane, which should be `r` on the side the normal points. */
  const offPlane = (r: number) => {
    const d = sub(B.o, A.o);
    row(dot(d, A.z) - side * r, [{ id: idb, at: B.o, c: cb, g: A.z }, { id: ida, at: A.o, c: ca, g: scale(A.z, -1) }, { id: ida, dir: A.z, g: d }]);
  };
  /** How far a point of B's is from A's axis, less `r`. */
  const offAxis = (r: number) => {
    const d = sub(B.o, A.o);
    const w = sub(d, scale(A.z, dot(d, A.z)));
    const len = Math.hypot(w[0], w[1], w[2]);
    const n = len > 1e-9 ? scale(w, 1 / len) : sideways(A.z);
    row(len - r, [{ id: idb, at: B.o, c: cb, g: n }, { id: ida, at: A.o, c: ca, g: scale(n, -1) }, { id: ida, dir: A.z, g: scale(n, -dot(d, A.z)) }]);
  };
  const kinds = `${shA.surface},${shB.surface}`;
  if (kinds === 'plane,plane') {
    // Face to face: on the plane, normals opposite, or the same way when flipped.
    offPlane(0);
    const want = scale(B.z, -side);
    for (const e of AXES) row(S * dot(sub(want, A.z), e), [{ id: idb, dir: want, g: scale(e, S) }, { id: ida, dir: A.z, g: scale(e, -S) }]);
  } else if (kinds === 'plane,cylinder') {
    // A cylinder lies level on a plane: its axis square to the normal, the radius off it.
    offPlane(shB.radius);
    const c = cross(B.z, A.z);
    if (Math.hypot(c[0], c[1], c[2]) > 1e-3) row(S * dot(A.z, B.z), [{ id: idb, dir: B.z, g: scale(A.z, S) }, { id: ida, dir: A.z, g: scale(B.z, S) }]);
    else {
      // Standing straight up, a dot product has no slope to follow, so it's told to tip over about the cylinder's own Y.
      const y = cross(B.z, B.x);
      const r: Row = { value: S * dot(A.z, B.z), coef: new Map() };
      addCoef(r, sys, idb, null, scale(y, S));
      addCoef(r, sys, ida, null, scale(y, -S));
      rows.push(r);
    }
  } else if (kinds === 'plane,sphere') {
    offPlane(shB.radius);
  } else if (kinds === 'cylinder,cylinder') {
    // Axes parallel, either way round, and the radii apart: added outside, or the difference one inside the other.
    const along = dot(A.z, B.z) < 0 ? scale(B.z, -1) : B.z;
    for (const e of AXES) row(S * dot(sub(along, A.z), e), [{ id: idb, dir: along, g: scale(e, S) }, { id: ida, dir: A.z, g: scale(e, -S) }]);
    offAxis(m.flip ? Math.abs(shA.radius - shB.radius) : shA.radius + shB.radius);
  } else if (kinds === 'cylinder,sphere') {
    offAxis(m.flip ? Math.abs(shA.radius - shB.radius) : shA.radius + shB.radius);
  } else {
    const d = sub(B.o, A.o);
    const len = Math.hypot(d[0], d[1], d[2]);
    const n = len > 1e-9 ? scale(d, 1 / len) : sideways(A.z);
    row(len - (m.flip ? Math.abs(shA.radius - shB.radius) : shA.radius + shB.radius), [{ id: idb, at: B.o, c: cb, g: n }, { id: ida, at: A.o, c: ca, g: scale(n, -1) }]);
  }
  return rows;
}

/** A direction square to `z`, any one. */
function sideways(z: V3): V3 {
  const pick: V3 = Math.abs(z[0]) > 0.9 ? [0, 1, 0] : [1, 0, 0];
  const s = sub(pick, scale(z, dot(pick, z)));
  return scale(s, 1 / Math.hypot(s[0], s[1], s[2]));
}

const allRows = (sys: System, mates: SolverMate[]) => [...mates.flatMap((m) => (sys.within.has(m.id) ? [] : mateRows(sys, m))), ...relationRows(sys, mates)];
const worst = (rows: Row[]) => rows.reduce((w, r) => Math.max(w, Math.abs(r.value)), 0);

/** The solution of `rows · x = rhs` with the smallest norm, the rank, and what's left free. */
function leastNorm(rows: { coef: Map<number, number> }[], rhs: number[], basis: Float64Array[] | null, n: number) {
  const k = basis ? basis.length : n;
  const product = (r: { coef: Map<number, number> }, column: number) => {
    if (!basis) return r.coef.get(column) ?? 0;
    let total = 0;
    for (const [i, v] of r.coef) total += v * basis[column][i];
    return total;
  };
  const m = rows.length;
  const A = new Float64Array(m * k);
  for (let i = 0; i < m; i++) for (let j = 0; j < k; j++) A[i * k + j] = product(rows[i], j);
  const AtA = new Float64Array(k * k);
  for (let i = 0; i < m; i++) {
    for (let a = 0; a < k; a++) {
      const v = A[i * k + a];
      if (!v) continue;
      for (let b = 0; b < k; b++) AtA[a * k + b] += v * A[i * k + b];
    }
  }
  const { values, vectors } = symEig(AtA, k);
  const largest = values.reduce((w, v) => Math.max(w, v), 0);
  const cut = Math.max(largest * 1e-10, 1e-13);
  const Atb = new Float64Array(k);
  for (let i = 0; i < m; i++) for (let a = 0; a < k; a++) Atb[a] += A[i * k + a] * rhs[i];
  const y = new Float64Array(k);
  let rank = 0;
  const free: Float64Array[] = [];
  for (let e = 0; e < k; e++) {
    if (values[e] > cut) {
      rank++;
      let c = 0;
      for (let a = 0; a < k; a++) c += vectors[a * k + e] * Atb[a];
      c /= values[e];
      for (let a = 0; a < k; a++) y[a] += c * vectors[a * k + e];
    } else {
      const u = new Float64Array(n);
      if (basis) for (let j = 0; j < k; j++) { const w = vectors[j * k + e]; if (w) for (let i = 0; i < n; i++) u[i] += w * basis[j][i]; }
      else for (let i = 0; i < n; i++) u[i] = vectors[i * k + e];
      free.push(u);
    }
  }
  const x = new Float64Array(n);
  if (basis) for (let j = 0; j < k; j++) { if (y[j]) for (let i = 0; i < n; i++) x[i] += y[j] * basis[j][i]; }
  else x.set(y);
  return { x, rank, free };
}

/** Moves the parts by a step, keeping turns small enough for the equations to stay close to true. */
function applyStep(sys: System, step: Float64Array, factor = 1): Map<string, Pose> {
  const out = new Map(sys.poses);
  sys.vars.forEach((first, i) => {
    const b = i * 6;
    const move = scale([step[b], step[b + 1], step[b + 2]], sys.moveScale[i] * factor);
    const turn = scale(turnFrom(sys, i, [step[b + 3], step[b + 4], step[b + 5]]), factor);
    const from = centerOf(sys, first), to = add(from, move);
    const angle = Math.hypot(turn[0], turn[1], turn[2]);
    const by = angle > 1e-14 ? quatAxis(scale(turn, 1 / angle), angle) : null;
    const lot = sys.members[i];
    for (const id of lot) {
      const pose = sys.poses.get(id)!, q = by ? quatNormalize(quatMul(by, pose.q)) : pose.q;
      out.set(id, { p: lot.length === 1 ? sub(to, quatRotate(q, sys.middle.get(id)!)) : add(to, by ? quatRotate(by, sub(pose.p, from)) : sub(pose.p, from)), q });
    }
  });
  return out;
}

function largestTurn(sys: System, step: Float64Array) {
  let most = 0;
  sys.vars.forEach((_, i) => {
    const b = i * 6;
    most = Math.max(most, Math.hypot(...turnFrom(sys, i, [step[b + 3], step[b + 4], step[b + 5]])));
  });
  return most;
}

/** Gauss-Newton with the smallest step each time. It's true when the mates end up met. */
function settle(sys: System, mates: SolverMate[], iterations = 80): boolean {
  // Exactly opposite axes are a dead spot for the equations, so a part sitting there gets a nudge out of it.
  for (const m of mates) {
    if (m.type === 'ball' || m.type === 'tangent' || m.type === 'width') continue;
    const A = worldFrame(sys.poses.get(m.a)!, m.fa);
    const B = worldFrame(sys.poses.get(m.b)!, secondFrame(m));
    if (dot(A.z, B.z) < -0.9999) {
      const id = sys.index.has(m.b) ? m.b : m.a;
      if (!sys.index.has(id)) continue;
      const { p: o } = sys.poses.get(id)!, by = quatAxis(B.x, 0.05);
      for (const x of sys.members[sys.index.get(id)!]) { const pose = sys.poses.get(x)!; sys.poses.set(x, { p: add(o, quatRotate(by, sub(pose.p, o))), q: quatNormalize(quatMul(by, pose.q)) }); }
    }
  }
  const n = sys.vars.length * 6;
  for (let it = 0; it < iterations; it++) {
    const rows = allRows(sys, mates);
    const error = worst(rows);
    if (error < TOL) {
      polish(sys, mates, error);
      return true;
    }
    if (!n) return false;
    const { x } = leastNorm(rows, rows.map((r) => -r.value), null, n);
    const most = largestTurn(sys, x);
    let factor = most > 0.5 ? 0.5 / most : 1;
    const before = sys.poses;
    let improved = false;
    for (let halve = 0; halve < 10; halve++) {
      sys.poses = applyStep({ ...sys, poses: before }, x, factor);
      const after = worst(allRows(sys, mates));
      if (after < error * (1 - 1e-4 * factor) || after < TOL) {
        improved = true;
        track(sys, mates);
        break;
      }
      factor /= 2;
    }
    if (!improved) {
      sys.poses = before;
      return worst(allRows(sys, mates)) < TOL;
    }
  }
  return worst(allRows(sys, mates)) < TOL * 10;
}

/** Takes out what's left of the error in mates that already hold: only rounding, but a kernel sees it as a gap. */
function polish(sys: System, mates: SolverMate[], error: number) {
  for (let n = 0; n < 2 && error > FINE && sys.vars.length; n++) {
    const rows = allRows(sys, mates);
    const poses = applyStep(sys, leastNorm(rows, rows.map((r) => -r.value), null, sys.vars.length * 6).x);
    const after = worst(allRows({ ...sys, poses }, mates));
    if (after >= error) return;
    sys.poses = poses;
    error = after;
  }
}

/** The same, with no joint past its limits. One that would be is brought back to the nearest and held there. */
function settleWithin(sys: System, mates: SolverMate[], iterations?: number): boolean {
  const coupled = sys.relations.length > 0;
  /** What was held last, and which have been held without the rest. */
  let last: SolverMate | null = null;
  const alone = new Set<string>();
  for (let held = mates; ;) {
    const { poses, turned } = sys, was = new Map(turned);
    if (!settle(sys, held, iterations)) {
      // Of joints that move together only one gets to its limit first. So the last one found is tried without the others.
      if (!last || alone.has(last.id)) return false;
      sys.poses = poses;
      sys.turned = was;
      alone.add(last.id);
      held = mates.map((m) => (m.id === last!.id ? last! : m));
      continue;
    }
    const next = heldAtLimits(sys, held, coupled);
    if (next === held) return true;
    if (coupled) last = next.find((m, i) => m !== held[i])!;
    held = next;
  }
}

/** Groups of free parts tied together by mates. A fixed part doesn't tie anything to anything. */
function groupsOf(bodies: Map<string, SolverBody>, mates: SolverMate[], relations: SolverRelation[] = []) {
  const parent = new Map<string, string>();
  const find = (x: string): string => {
    const p = parent.get(x) ?? x;
    if (p === x) return x;
    const r = find(p);
    parent.set(x, r);
    return r;
  };
  for (const m of mates) {
    if (bodies.get(m.a)?.fixed || bodies.get(m.b)?.fixed) continue;
    parent.set(find(m.a), find(m.b));
  }
  // A relation ties what its two mates move, even through a fixed part.
  const free = (id: string) => { const m = mates.find((x) => x.id === id); return m && [m.a, m.b].find((x) => !bodies.get(x)?.fixed); };
  for (const r of relations) {
    const a = free(r.first.mate), b = free(r.second.mate);
    if (a && b) parent.set(find(a), find(b));
  }
  const groups = new Map<string, { vars: Set<string>; mates: SolverMate[]; relations: SolverRelation[] }>();
  const group = (key: string) => {
    if (!groups.has(key)) groups.set(key, { vars: new Set(), mates: [], relations: [] });
    return groups.get(key)!;
  };
  for (const m of mates) {
    const free = [m.a, m.b].filter((id) => !bodies.get(id)?.fixed);
    const key = free.length ? find(free[0]) : `fixed:${m.id}`;
    const g = group(key);
    g.mates.push(m);
    free.forEach((id) => g.vars.add(id));
  }
  for (const r of relations) {
    const a = free(r.first.mate) ?? free(r.second.mate);
    if (a) group(find(a)).relations.push(r);
  }
  return [...groups.values()];
}

const turnsWithin = (m: SolverMate, v: number) => { const [least, most] = m.limits?.turn ?? [null, null]; return (least === null || v >= least - 1e-6) && (most === null || v <= most + 1e-6); };
/** How far one joint has turned: the turn nearest where it was, or a whole turn from it if only that is within its limits. */
export function turnedBy(m: SolverMate, poses: Map<string, Pose>) {
  const [least, most] = m.limits?.turn ?? [null, null], middle = least !== null && most !== null ? (least + most) / 2 : 0;
  const near = wrapped(jointValue(m, poses).turn, m.turned ?? middle), inside = wrapped(near, middle);
  return !turnsWithin(m, near) && turnsWithin(m, inside) ? inside : near;
}

/**
 * How far each joint has turned, counting whole turns, for every joint in a group of parts that a relation is in. A pose
 * only says where in its turn a joint is, and a relation needs to know which turn. That's the one nearest where it was,
 * or, when the poses came from elsewhere such as a named position, the nearest at which the relations hold.
 */
export function unwound(bodyList: SolverBody[], mates: SolverMate[], relations: SolverRelation[], poses: Map<string, Pose>): Map<string, number> {
  const out = new Map<string, number>();
  if (!relations.length) return out;
  const bodies = new Map(bodyList.map((b) => [b.id, b]));
  const by = new Map(mates.map((m) => [m.id, m]));
  for (const g of groupsOf(bodies, mates, relations)) {
    if (!g.relations.length) continue;
    const values = new Map(g.mates.map((m) => [m.id, jointValue(m, poses)]));
    for (const m of g.mates) if (MATE_LIMITS[m.type]?.includes('turn')) out.set(m.id, turnedBy(m, poses));
    // Each set of joints that relations join is one way to move, so one joint's whole turns decide the others'.
    const left = new Set(g.relations);
    while (left.size) {
      const [first] = left, joints = [first.first, first.second], mine: SolverRelation[] = [];
      const has = (j: JointRef) => joints.some((x) => x.mate === j.mate && x.key === j.key);
      for (let more = true; more;) {
        more = false;
        for (const r of left) if (has(r.first) || has(r.second)) { for (const j of [r.first, r.second]) if (!has(j)) joints.push(j); mine.push(r); left.delete(r); more = true; }
      }
      const valueOf = (j: JointRef, turns: Map<string, number>) => (j.key === 'turn' ? turns.get(j.mate)! : values.get(j.mate)!.travel);
      const off = (turns: Map<string, number>) => mine.reduce((t, r) => t + Math.abs(valueOf(r.second, turns) - r.phase - r.ratio * valueOf(r.first, turns)) / (r.second.key === 'turn' || r.first.key === 'travel' ? 1 : Math.abs(r.ratio)), 0)
        + joints.reduce((t, j) => t + (j.key === 'turn' && !turnsWithin(by.get(j.mate)!, turns.get(j.mate)!) ? 1000 : 0), 0);
      if (off(out) < 1e-3) continue;
      // A slide has no whole turns, so where there is one it says which turn the others are in.
      const root = joints.find((j) => j.key === 'travel') ?? joints[0];
      let best = Infinity, found: Map<string, number> | null = null;
      for (let n = 0; n <= (root.key === 'travel' ? 0 : 800); n++) {
        const turns = new Map(out), k = n % 2 ? (n + 1) / 2 : -n / 2;
        if (root.key === 'turn') turns.set(root.mate, out.get(root.mate)! + 360 * k);
        const known = new Set([root.mate + root.key]);
        for (let more = true; more;) {
          more = false;
          for (const r of mine) for (const [from, to, target] of [[r.first, r.second, (v: number) => r.phase + r.ratio * v], [r.second, r.first, (v: number) => (v - r.phase) / r.ratio]] as const) {
            if (!known.has(from.mate + from.key) || known.has(to.mate + to.key)) continue;
            if (to.key === 'turn') turns.set(to.mate, wrapped(values.get(to.mate)!.turn, target(valueOf(from, turns))));
            known.add(to.mate + to.key);
            more = true;
          }
        }
        // Where none is exact, a turn further away has to be worth it.
        const e = off(turns), score = e < 1e-3 ? 0 : e + 0.01 * Math.abs(k);
        if (score < best) { best = score; found = turns; }
        if (!score) break;
      }
      for (const [id, v] of found!) out.set(id, v);
    }
  }
  return out;
}

/**
 * Which of `others` can stay where they are while the joints in `moving` go somewhere, taken in the order they're given.
 * One that can't is tied to them by the parts, as a second hinge on the same axis is, or the next one in a loop. It's
 * told from how the parts can move where they are now.
 */
export function canStay(bodyList: SolverBody[], mates: SolverMate[], relations: SolverRelation[], moving: JointRef[], others: JointRef[]): JointRef[] {
  const bodies = new Map(bodyList.map((b) => [b.id, b])), poses = new Map(bodyList.map((b) => [b.id, b.pose]));
  const by = new Map(mates.map((m) => [m.id, m])), out = new Set(others);
  for (const g of groupsOf(bodies, mates, relations)) {
    const mine = (j: JointRef) => g.mates.includes(by.get(j.mate)!), goes = moving.filter(mine);
    if (!goes.length) continue;
    const turns = new Map(g.mates.map((m) => [m.id, m.turned ?? 0]));
    const sys = makeSystem(bodies, poses, [...g.vars], undefined, g.relations, turns, g.mates);
    const rows = allRows(sys, g.mates), { free } = leastNorm(rows, rows.map(() => 0), null, sys.vars.length * 6);
    /** How fast a joint goes for each way the parts can move, for a turn counted as what it moves its parts by. */
    const speeds = (j: JointRef): number[] => {
      const m = by.get(j.mate)!, { a: A, b: B } = mateFrames(m, poses), row: Row = { value: 0, coef: new Map() };
      addJoint(row, sys, m, j.key, A, B, j.key === 'turn' ? (sys.angular * Math.PI) / 180 : 1);
      return free.map((f) => { let t = 0; for (const [i, v] of row.coef) t += v * f[i]; return t; });
    };
    /** What's left of one after taking out the ways to move that are spoken for, as a direction, or null for nothing. */
    const beyond = (v: number[], taken: number[][]) => {
      let x = v;
      for (let twice = 0; twice < 2; twice++) for (const t of taken) { const k = x.reduce((s, c, i) => s + c * t[i], 0); x = x.map((c, i) => c - k * t[i]); }
      const n = Math.hypot(...x);
      return n > 1e-6 ? x.map((c) => c / n) : null;
    };
    const spanOf = (list: number[][], taken: number[][]) => { const span: number[][] = []; for (const v of list) { const x = beyond(v, [...taken, ...span]); if (x) span.push(x); } return span; };
    const asked = spanOf(goes.map(speeds), []);
    let kept: number[][] = [];
    for (const j of others.filter(mine)) {
      const x = beyond(speeds(j), kept);
      // What doesn't move any more anyway stays.
      if (!x) continue;
      if (spanOf(asked, [...kept, x]).length < asked.length) out.delete(j);
      else kept = [...kept, x];
    }
  }
  return others.filter((j) => out.has(j));
}

/**
 * The mates that may have to move when those in `moving` do: the ones in a loop of parts with them, and what relations
 * couple to those. The joints of a chain are in no loop, so they never have to.
 */
export function loopedWith(bodyList: SolverBody[], mates: SolverMate[], relations: SolverRelation[], moving: Iterable<string>): Set<string> {
  const up = new Map<string, string>(), find = (id: string): string => { let x = id; while (up.has(x)) x = up.get(x)!; return x; };
  const join = (a: string, b: string) => { const x = find(a), y = find(b); if (x !== y) up.set(x, y); };
  const fixed = bodyList.filter((b) => b.fixed);
  for (const b of fixed) join(b.id, fixed[0].id);
  for (const m of mates) if (m.type === 'fastened') join(m.a, m.b);
  const edges = mates.filter((m) => m.type !== 'fastened' && find(m.a) !== find(m.b)).map((m) => ({ id: m.id, a: find(m.a), b: find(m.b) }));
  const at = new Map<string, typeof edges>();
  for (const e of edges) for (const x of [e.a, e.b]) at.set(x, [...(at.get(x) ?? []), e]);
  // Tarjan's blocks: mates are in the same one if some loop goes through both.
  const seen = new Map<string, number>(), low = new Map<string, number>(), stack: typeof edges = [], blocks: string[][] = [];
  const walk = (x: string, by: string | null) => {
    seen.set(x, seen.size);
    low.set(x, seen.get(x)!);
    for (const e of at.get(x) ?? []) {
      if (e.id === by) continue;
      const y = e.a === x ? e.b : e.a;
      if (seen.has(y)) {
        if (seen.get(y)! < seen.get(x)!) stack.push(e);
        low.set(x, Math.min(low.get(x)!, seen.get(y)!));
        continue;
      }
      stack.push(e);
      walk(y, e.id);
      low.set(x, Math.min(low.get(x)!, low.get(y)!));
      if (low.get(y)! >= seen.get(x)!) blocks.push(stack.splice(stack.indexOf(e)).map((k) => k.id));
    }
  };
  for (const x of at.keys()) if (!seen.has(x)) walk(x, null);
  const out = new Set(moving);
  for (let size = -1; size !== out.size;) {
    size = out.size;
    for (const b of blocks) if (b.some((id) => out.has(id))) b.forEach((id) => out.add(id));
    for (const r of relations) if (out.has(r.first.mate) || out.has(r.second.mate)) { out.add(r.first.mate); out.add(r.second.mate); }
  }
  return out;
}

function reasonFor(m: SolverMate, bodies: Map<string, SolverBody>, others: SolverMate[]) {
  if (m.a === m.b) return 'Both of its connectors are on the same part.';
  if (bodies.get(m.a)?.fixed && bodies.get(m.b)?.fixed) return 'Both of its parts are fixed, so neither can move to meet it. Unfix one of them.';
  const names = others.filter((o) => o.a === m.a || o.b === m.a || o.a === m.b || o.b === m.b).map((o) => o.name);
  return names.length
    ? `This can’t hold at the same time as ${names.join(', ')}. Suppress or change one of them.`
    : 'Its connectors can’t be brought together where they are. Try flipping it, or pick other connectors.';
}

function reasonForRelation(r: SolverRelation, mates: SolverMate[], good: SolverRelation[]) {
  const own = [r.first.mate, r.second.mate];
  const gone = own.find((id) => !mates.some((m) => m.id === id));
  if (gone) return 'One of its mates can’t hold, so this can’t either.';
  const names = [...good.map((o) => o.name), ...mates.filter((m) => m.limits || m.hold).map((m) => m.name)];
  return names.length ? `This can’t hold at the same time as ${names.join(', ')}. Suppress or change one of them.` : 'Its two mates can’t move together like this.';
}

/** How much the parts can still move, given the mates and relations. */
export function freedom(bodyList: SolverBody[], mates: SolverMate[], relations: SolverRelation[] = []) {
  const bodies = new Map(bodyList.map((b) => [b.id, b]));
  const poses = new Map(bodyList.map((b) => [b.id, b.pose]));
  let dof = bodyList.filter((b) => !b.fixed).length * 6;
  for (const g of groupsOf(bodies, mates, relations)) {
    if (!g.vars.size) continue;
    const sys = makeSystem(bodies, poses, [...g.vars], undefined, g.relations, undefined, g.mates);
    const rows = allRows(sys, g.mates);
    dof -= (g.vars.size - sys.vars.length) * 6 + leastNorm(rows, rows.map(() => 0), null, sys.vars.length * 6).rank;
  }
  return dof;
}

/**
 * Meets every mate it can with as little movement as it can. Mates that can't be met all go by turns from the first, so
 * the earlier ones hold and each one that can't is named with why. Relations go after the mates they're between. `light`
 * parts are the ones to move first.
 */
export function solve(bodyList: SolverBody[], mateList: SolverMate[], options: { light?: string[]; relations?: SolverRelation[]; /** Leaves out how much can still move, which takes as long as the rest. */ quick?: boolean; /** Gives up as soon as not everything holds at once, without finding out which it is. */ whole?: boolean } = {}): SolveResult {
  const bodies = new Map(bodyList.map((b) => [b.id, b]));
  const poses = new Map(bodyList.map((b) => [b.id, b.pose]));
  const failed: MateFailure[] = [];
  const usable: SolverMate[] = [];
  for (const m of mateList) {
    if (m.a === m.b || !bodies.has(m.a) || !bodies.has(m.b)) failed.push({ mate: m.id, reason: reasonFor(m, bodies, []) });
    else usable.push(m);
  }
  const light = new Set(options.light ?? []);
  const kept: SolverMate[] = [];
  const relations = (options.relations ?? []).filter((r) => {
    const both = [r.first, r.second].every((j) => usable.some((m) => m.id === j.mate));
    if (!both) failed.push({ mate: r.id, reason: reasonForRelation(r, usable, []) });
    return both;
  });
  const keptRelations: SolverRelation[] = [];
  const turned = unwound(bodyList, usable, relations, poses);
  const keepTurns = (from: System) => { for (const [id, v] of from.turned) turned.set(id, v); };
  let residual = 0;
  for (const g of groupsOf(bodies, usable, relations)) {
    const start = new Map(poses);
    const turns = new Map(g.mates.flatMap((m) => (turned.has(m.id) ? [[m.id, turned.get(m.id)!] as const] : [])));
    const sys = makeSystem(bodies, start, [...g.vars], light, g.relations, turns, g.mates);
    if (settleWithin(sys, g.mates)) {
      for (const id of g.vars) poses.set(id, sys.poses.get(id)!);
      kept.push(...g.mates);
      keptRelations.push(...g.relations);
      keepTurns(sys);
      continue;
    }
    if (options.whole) {
      failed.push({ mate: g.mates[0].id, reason: '' });
      break;
    }
    // Not all together, so one by one.
    const good: SolverMate[] = [], together: SolverRelation[] = [];
    let current = new Map(poses), at = turns;
    const holds = (trial: SolverMate[], relations: SolverRelation[]) => {
      const vars = [...new Set(trial.flatMap((x) => [x.a, x.b]))].filter((id) => !bodies.get(id)?.fixed);
      const t = makeSystem(bodies, new Map(current), vars, light, relations, at, trial);
      if (!settleWithin(t, trial)) return false;
      current = t.poses;
      at = t.turned;
      keepTurns(t);
      return true;
    };
    for (const m of g.mates) {
      if (holds([...good, m], [])) good.push(m);
      else failed.push({ mate: m.id, reason: reasonFor(m, bodies, good) });
    }
    for (const r of g.relations) {
      if ([r.first, r.second].every((j) => good.some((m) => m.id === j.mate)) && holds(good, [...together, r])) together.push(r);
      else failed.push({ mate: r.id, reason: reasonForRelation(r, good, together) });
    }
    keptRelations.push(...together);
    for (const id of g.vars) poses.set(id, current.get(id) ?? poses.get(id)!);
    kept.push(...good);
  }
  const finalSys = makeSystem(bodies, poses, [], undefined, keptRelations, turned);
  residual = worst(allRows(finalSys, kept));
  const settled = bodyList.map((b) => ({ ...b, pose: poses.get(b.id)! }));
  return { poses, failed, dof: options.quick ? 0 : freedom(settled, kept, keptRelations), residual, turned };
}

/** Something a drag is trying to do to one part. */
export type DragGoal =
  /** With `along`, the point is seen from there: it has to come onto the line through the target, and stays about as deep. */
  | { kind: 'point'; body: string; local: V3; target: V3; along?: V3; near?: Near }
  /** With `turn`, only its angle is asked for, and it stays where it is as far as that allows. */
  | { kind: 'pose'; body: string; pose: Pose; turn?: boolean; near?: Near };
/**
 * Has the joint a part hangs on go first, and the rest of the chain only for what that can't reach: `slack` is how far off
 * the target it may be until then. `loose` is set once the rest has come along, and stays for the drag.
 */
export interface Near { slack: number; loose: boolean }

/**
 * What a point's place along the line of sight counts against its place in view. Little, so that a joint seen at an angle
 * brings the point under the pointer though it comes nearer or goes further off, to about a hundredth of the way it went.
 * But something, as a joint seen from its end barely shows its way, and would shoot off for a pixel.
 */
const DEPTH = 0.03;
/** The directions a point's distance to its target is told in, and what each counts. */
function goalAxes(goal: { along?: V3 }, depth = DEPTH): [V3, number][] {
  if (!goal.along) return AXES.map((e) => [e, 1]);
  const n = normalize(goal.along), u = normalize(cross(Math.abs(n[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0], n));
  return [[u, 1], [cross(n, u), 1], [n, depth]];
}

function goalRows(sys: System, goal: DragGoal): { rows: Row[]; turns: Row[] } {
  const rows: Row[] = [];
  const turns: Row[] = [];
  const pose = sys.poses.get(goal.body)!;
  const c = centerOf(sys, goal.body), own = sys.bodies.get(goal.body)!.center ?? [0, 0, 0], mine = apply(pose, own);
  for (let k = 0; k < 3; k++) {
    const t: Row = { value: 0, coef: new Map() };
    addCoef(t, sys, goal.body, null, AXES[k]);
    turns.push(t);
  }
  if (goal.kind === 'point') {
    const at = apply(pose, goal.local);
    const r = sub(at, c);
    for (const [axis, counts] of goalAxes(goal)) {
      const e = scale(axis, counts), row: Row = { value: dot(sub(goal.target, at), e), coef: new Map() };
      addCoef(row, sys, goal.body, e, cross(r, e));
      rows.push(row);
    }
  } else {
    const want = apply(goal.pose, own), r = sub(mine, c);
    if (goal.turn) turns.length = 0;
    AXES.forEach((e, k) => {
      const row: Row = { value: want[k] - mine[k], coef: new Map() };
      addCoef(row, sys, goal.body, e, cross(r, e));
      (goal.turn ? turns : rows).push(row);
    });
    const q = quatMul(goal.pose.q, [-pose.q[0], -pose.q[1], -pose.q[2], pose.q[3]]);
    const v: V3 = q[3] < 0 ? [-q[0], -q[1], -q[2]] : [q[0], q[1], q[2]];
    const s = Math.hypot(v[0], v[1], v[2]);
    const angle = 2 * Math.atan2(s, Math.abs(q[3]));
    const size = Math.max(sys.bodies.get(goal.body)!.size ?? 1, 1e-3);
    AXES.forEach((e, k) => {
      const row: Row = { value: (s > 1e-12 ? (v[k] / s) * angle : 0) * size, coef: new Map() };
      addCoef(row, sys, goal.body, null, scale(e, size));
      rows.push(row);
    });
  }
  return { rows, turns };
}

function goalError(sys: System, goal: DragGoal, depth = DEPTH) {
  const pose = sys.poses.get(goal.body)!;
  if (goal.kind === 'point') {
    const off = sub(goal.target, apply(pose, goal.local));
    return Math.hypot(...goalAxes(goal, depth).map(([e, counts]) => dot(off, e) * counts));
  }
  const body = sys.bodies.get(goal.body)!;
  const c = apply(pose, body.center ?? [0, 0, 0]), want = apply(goal.pose, body.center ?? [0, 0, 0]);
  const d = Math.abs(pose.q[0] * goal.pose.q[0] + pose.q[1] * goal.pose.q[1] + pose.q[2] * goal.pose.q[2] + pose.q[3] * goal.pose.q[3]);
  return (goal.turn ? 0 : Math.hypot(c[0] - want[0], c[1] - want[1], c[2] - want[2])) + 2 * Math.acos(Math.min(1, d)) * (body.size ?? 1);
}

/**
 * Moves a part toward a goal only as its mates allow. Parts it's mated to come along if they're free. It gives back the
 * new poses, or null if it can't move at all, such as when it's fixed. `turned` is given the joints' turns that relations
 * go by.
 */
export function dragTo(bodyList: SolverBody[], mates: SolverMate[], goal: DragGoal, iterations = 12, relations: SolverRelation[] = [], turned?: Map<string, number>): Map<string, Pose> | null {
  const bodies = new Map(bodyList.map((b) => [b.id, b]));
  if (!bodies.has(goal.body) || bodies.get(goal.body)!.fixed) return null;
  const group = groupsOf(bodies, mates, relations).find((g) => g.vars.has(goal.body));
  const vars = group ? [...group.vars] : [goal.body], active = group?.mates ?? [], start = new Map(bodyList.map((b) => [b.id, b.pose]));
  const chain = goal.near && group && !group.relations.length ? chainFrom(bodies, active, goal.body) : null;
  if (!chain) return reach(bodies, vars, active, start, goal, iterations, group?.relations, turned)?.poses ?? null;
  // What hangs on it goes along as it is.
  const along = (poses: Map<string, Pose>) => {
    const from = start.get(goal.body)!, to = poses.get(goal.body)!, out = new Map(poses);
    for (const id of chain.beyond) out.set(id, poseOnto(to, poseFrom(from, start.get(id)!)));
    return out;
  };
  const near = goal.near!, away = Math.max(...chain.steps.values());
  let poses = start;
  for (const far of [...new Set([Math.min(0, away), Math.min(1, away), away])]) {
    const on = vars.filter((id) => (chain.steps.get(id) ?? Infinity) <= far), held = new Map([...bodies].map(([id, b]) => [id, on.includes(id) ? b : { ...b, fixed: true }]));
    const r = reach(held, on, active.filter((m) => on.includes(m.a) !== on.includes(m.b) ? !chain.beyond.has(m.a) && !chain.beyond.has(m.b) : on.includes(m.a)), poses, goal, iterations);
    // Held as a link in a loop is, it only moves with the others.
    if (r) ({ poses } = r);
    else if (far === away) return null;
    if (far === 0 && away > 0 && r?.mobile && !near.loose && r.off <= near.slack) return along(poses);
    if (far === 0 && away > 0 && r?.mobile) near.loose = true;
    if (r && r.off < 1e-6) break;
  }
  return along(poses);
}

/**
 * How many joints away each part is from one that's dragged, up to what's fixed, and what hangs on it alone. Null where
 * nothing is fixed, so that there's no chain to speak of.
 */
function chainFrom(bodies: Map<string, SolverBody>, mates: SolverMate[], from: string): { steps: Map<string, number>; beyond: Set<string> } | null {
  const fixed = (id: string) => !!bodies.get(id)?.fixed, other = (m: SolverMate, id: string) => (m.a === id ? m.b : m.a), on = (id: string) => mates.filter((m) => m.a === id || m.b === id);
  if (!mates.some((m) => fixed(m.a) || fixed(m.b))) return null;
  const steps = new Map([[from, 0]]);
  for (const list = [from]; list.length;) {
    const id = list.shift()!, at = steps.get(id)!;
    for (const m of on(id)) {
      const o = other(m, id), to = at + (m.type === 'fastened' ? 0 : 1);
      if (fixed(o) || (steps.get(o) ?? Infinity) <= to) continue;
      steps.set(o, to);
      if (to === at) list.unshift(o); else list.push(o);
    }
  }
  const beyond = new Set<string>(), seen = new Set<string>();
  for (const [id, n] of steps) {
    if (!n || seen.has(id)) continue;
    const piece = new Set([id]);
    let held = false;
    for (const x of piece) for (const m of on(x)) {
      const o = other(m, x);
      if (fixed(o)) held = true;
      else if (steps.get(o)) piece.add(o);
    }
    for (const x of piece) { seen.add(x); if (!held) beyond.add(x); }
  }
  for (const x of beyond) steps.delete(x);
  return { steps, beyond };
}

/** Moves a part toward its goal with these parts and mates. `off` is how far from it that ends, and `mobile` whether the mates leave them anywhere to go. */
function reach(bodies: Map<string, SolverBody>, vars: string[], active: SolverMate[], start: Map<string, Pose>, goal: DragGoal, iterations: number, relations?: SolverRelation[], turned?: Map<string, number>): { poses: Map<string, Pose>; off: number; mobile: boolean } | null {
  // What's geared up turns far for a small pull, and a step is only so big.
  if (relations?.length) iterations *= 5;
  const bodyList = [...bodies.values()].map((b) => ({ ...b, pose: start.get(b.id)! }));
  const sys = makeSystem(bodies, new Map(start), vars, undefined, relations, relations?.length ? unwound(bodyList, active, relations, start) : undefined, active);
  const n = sys.vars.length * 6;
  let mobile = false;
  for (let it = 0; it < iterations; it++) {
    const rows = allRows(sys, active);
    const first = leastNorm(rows, rows.map((r) => -r.value), null, n);
    const step = first.x;
    const g = goalRows(sys, goal);
    const dot2 = (r: { coef: Map<number, number> }, x: Float64Array) => { let t = 0; for (const [i, v] of r.coef) t += v * x[i]; return t; };
    if (!it) mobile = first.free.length > 0;
    const second = leastNorm(g.rows, g.rows.map((r) => r.value - dot2(r, step)), first.free, n);
    for (let i = 0; i < n; i++) step[i] += second.x[i];
    if (second.free.length) {
      const third = leastNorm(g.turns, g.turns.map((r) => r.value - dot2(r, step)), second.free, n);
      for (let i = 0; i < n; i++) step[i] += third.x[i];
    }
    const most = largestTurn(sys, step);
    if (Math.sqrt(step.reduce((t, v) => t + v * v, 0)) < 1e-9) break;
    // Far from where it can reach, the straight-line step overshoots, and the part would shake. So it has to get closer.
    const away = goalError(sys, goal);
    let factor = most > 0.3 ? 0.3 / most : 1;
    let moved = false;
    for (let halve = 0; halve < 12 && !moved; halve++) {
      const trial = applyStep(sys, step, factor);
      if (goalError({ ...sys, poses: trial }, goal) < away - 1e-12) {
        sys.poses = trial;
        track(sys, active);
        moved = true;
      }
      factor /= 2;
    }
    if (!moved) break;
  }
  if (active.length) {
    // What's geared up may have further to come back from past its limit.
    settleWithin(sys, active, sys.relations.length ? 40 : 12);
    if (worst(allRows(sys, active)) > TOL * 100) return null;
  }
  if (turned) for (const [id, v] of sys.turned) turned.set(id, v);
  return { poses: sys.poses, off: goalError(sys, goal, 0), mobile };
}

/** The world position and axes of each of a mate's connectors, to draw it or measure it. */
export function mateFrames(m: SolverMate, poses: Map<string, Pose>) {
  return { a: worldFrame(poses.get(m.a)!, m.fa), b: worldFrame(poses.get(m.b)!, secondFrame(m)) };
}

