import { densityOf, hasMass, meshMass } from '../features/mass';
import type { MeshData } from '../engine/client';
import { add, cross, dot, quatAxis, quatMul, quatNormalize, quatRotate, scale, sub, type Quat, type V3 } from '../viewport/math';
import type { PartMesh } from './parts';
import { jointValue, secondFrame, type Pose, type Range, type SolverMate, type SolverRelation } from './solver';

/**
 * An assembly as a robot is described: links, each the parts that move as one, in a tree of joints that turn or slide.
 * Animations, the URDF export and the simulator all work from it. Pure, so a test can check it without the app.
 *
 * Lengths are in metres and masses in kilograms, except for the parts' own poses, which stay in the app's millimetres.
 * A link's frame has its origin at the joint that moves it, and lies as the assembly's axes do when every joint is at zero.
 */
export interface LinkPart { id: string; name: string; part: PartMesh; /** In the link's frame, in millimetres. */ at: Pose }
export interface Link { name: string; parts: LinkPart[]; mass: number; /** In the link's frame. */ com: V3; /** About the center of mass, along the link's axes. */ inertia: number[][] }
export interface Joint {
  name: string;
  /** The mate it comes from, or null where parts are only held where they are. */
  mate: string | null;
  type: 'revolute' | 'prismatic' | 'fixed';
  parent: number;
  child: number;
  /** Where the child's frame is in the parent's, with every joint at zero. */
  origin: V3;
  axis: V3;
  /** Radians or metres, null for no limit. */
  limits: [number | null, number | null];
  /** Where the assembly has it now. */
  value: number;
}
/** A joint that relations have follow others: it's at `offset` plus each of theirs times its ratio, in radians and metres. */
export interface Follow { joint: number; of: { joint: number; ratio: number }[]; offset: number; /** It moves a pattern's copy, and this is the joint it's like, which moves what's copied. */ like?: number }
/** Joint i moves link i + 1, and comes after the joint that moves its parent. */
export interface Mechanism { links: Link[]; joints: Joint[]; follows: Follow[]; /** Each mate's turn and travel, as `m4:turn`, by the joints' values, with those that close a loop of parallel turns. */ ways: Map<string, Sum>; /** The root's place in the assembly, in metres. */ root: V3; notes: string[]; /** False if the mates tie parts in ways the tree leaves out. */ exact: boolean; /** The mates it leaves out, or has as holding where they only guide. */ open: string[] }
export interface MechanismPart { id: string; name: string; part: PartMesh; pose: Pose; fixed: boolean }
/** A part a pattern or replicate places: what it's a copy of, the part whose turns its place follows, if any, and which place. */
export interface MechanismCopy { id: string; of: string; pose: Pose; by: string | null; place: string }

const MOVES: Partial<Record<SolverMate['type'], ('turn' | 'travel')[]>> = { revolute: ['turn'], slider: ['travel'], cylindrical: ['travel', 'turn'] };
const RAD = Math.PI / 180;
const zeros = () => [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
const conj = (q: Quat): Quat => [-q[0], -q[1], -q[2], q[3]];
const after = (a: Pose, b: Pose): Pose => ({ p: add(a.p, quatRotate(a.q, b.p)), q: quatNormalize(quatMul(a.q, b.q)) });
const undo = (a: Pose): Pose => ({ p: scale(quatRotate(conj(a.q), a.p), -1), q: conj(a.q) });
const AT: Pose = { p: [0, 0, 0], q: [0, 0, 0, 1] };

/** A turn about a line, or a slide along it, as a pose that moves things. */
function move(type: Joint['type'], o: V3, axis: V3, value: number): Pose {
  if (type === 'prismatic') return { p: scale(axis, value), q: [0, 0, 0, 1] };
  if (type === 'fixed') return AT;
  const q = quatAxis(axis, value);
  return { p: sub(o, quatRotate(q, o)), q };
}

/** Rotates an inertia matrix: R I Rᵀ. */
export function turned(inertia: number[][], q: Quat): number[][] {
  const c = [quatRotate(q, [1, 0, 0]), quatRotate(q, [0, 1, 0]), quatRotate(q, [0, 0, 1])];
  return [0, 1, 2].map((i) => [0, 1, 2].map((j) => { let s = 0; for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) s += c[a][i] * inertia[a][b] * c[b][j]; return s; }));
}
/** What a mass away from the center adds to the inertia about it. */
const steiner = (m: number, d: V3) => [0, 1, 2].map((i) => [0, 1, 2].map((j) => m * ((i === j ? dot(d, d) : 0) - d[i] * d[j])));
const plus = (a: number[][], b: number[][]) => a.map((r, i) => r.map((x, j) => x + b[i][j]));

const known = new WeakMap<PartMesh, ReturnType<typeof meshMass>>();
/** Mass in kg, center in mm and inertia in kg m², in the part's own coordinates. */
export function partMass(p: PartMesh) {
  if (p.sheet) return null;
  if (!known.has(p)) known.set(p, meshMass(p as unknown as MeshData, new Set(p.faces.map((_, i) => i))));
  const m = known.get(p);
  if (!m) return null;
  // Grams per cm³ is 1e-6 kg per mm³, and mm² is 1e-6 m². What has no material counts as 1 g/cm³, and is said.
  // A mass of its own is spread as the shape is, and about a center of its own as it would be about the shape's.
  const density = p.mass?.grams !== undefined ? (p.mass.grams * 1e-3) / m.volume : (densityOf(p) ?? 1) * 1e-6;
  return { mass: m.volume * density, center: p.mass?.center ?? m.center, inertia: m.inertia.map((r) => r.map((x) => x * density * 1e-6)) };
}

/** Builds the tree from the parts where they are now and the mates that hold, groups among them as fastened ones. */
export function mechanismOf(parts: MechanismPart[], mates: SolverMate[], relations: SolverRelation[] = [], copies: MechanismCopy[] = []): Mechanism {
  const notes: string[] = [], open: string[] = [];
  let exact = true;
  const by = new Map(parts.map((p) => [p.id, p]));
  const poses = new Map(parts.map((p) => [p.id, p.pose]));

  // Parts that never move from each other are one link.
  const up = new Map(parts.map((p) => [p.id, p.id]));
  const find = (id: string): string => { let x = id; while (up.get(x) !== x) x = up.get(x)!; return x; };
  const join = (a: string, b: string) => { up.set(find(a), find(b)); };
  const still = parts.filter((p) => p.fixed);
  for (const p of still) join(p.id, still[0].id);
  const live = mates.filter((m) => by.has(m.a) && by.has(m.b));
  for (const m of live) if (m.type === 'fastened') join(m.a, m.b);
  const groups = new Map<string, MechanismPart[]>();
  for (const p of parts) groups.set(find(p.id), [...(groups.get(find(p.id)) ?? []), p]);
  const weight = (ps: MechanismPart[]) => ps.reduce((t, p) => t + (partMass(p.part)?.mass ?? 0), 0);
  if (!parts.length) return { links: [], joints: [], follows: [], ways: new Map(), root: [0, 0, 0], notes, exact, open };

  let rootKey = still.length ? find(still[0].id) : '';
  if (!rootKey) {
    rootKey = [...groups].sort((a, b) => weight(b[1]) - weight(a[1]))[0][0];
    notes.push(`No part is fixed, so ${groups.get(rootKey)![0].name} stands still, as the heaviest.`);
  }

  // Each link's anchor is where its first part is, now and with every joint at zero.
  const now = new Map([...groups].map(([k, ps]) => [k, ps[0].pose]));
  const rest = new Map<string, Pose>([[rootKey, now.get(rootKey)!]]);
  const index = new Map([[rootKey, 0]]);
  const origins: V3[] = [[0, 0, 0]];
  const order = [rootKey];
  const joints: Joint[] = [];
  const names = new Set<string>();
  const unique = (base: string) => { let n = base; for (let k = 2; names.has(n); k++) n = `${base} ${k}`; names.add(n); return n; };
  /** Links with no part of their own, between the two ways a cylindrical mate moves. */
  const between = new Set<string>();
  /** The joint a mate's turn or travel became. */
  const jointOf = new Map<string, number>();

  const place = (key: string, origin: V3) => { index.set(key, order.push(key) - 1); origins.push(origin); };
  const connect = (m: SolverMate | null, from: string, to: string) => {
    // Where the parent went on the way to zero, the child goes too.
    const back = after(rest.get(from)!, undo(now.get(from)!));
    const zeroed = (p: V3): V3 => add(back.p, quatRotate(back.q, p));
    if (!m) {
      const at = after(back, now.get(to)!);
      rest.set(to, at);
      joints.push({ name: unique(`${groups.get(to)![0].name} held`), mate: null, type: 'fixed', parent: index.get(from)!, child: order.length, origin: sub(scale(at.p, 1e-3), origins[index.get(from)!]), axis: [0, 0, 1], limits: [null, null], value: 0 });
      place(to, scale(at.p, 1e-3));
      return;
    }
    // The mate measures its first connector from the second, about and along the second's Z.
    const second = secondFrame(m), pose = poses.get(m.b)!;
    const o = zeroed(add(pose.p, quatRotate(pose.q, second.o)));
    const z = quatRotate(back.q, quatRotate(pose.q, second.z));
    const axis = find(m.b) === from ? z : scale(z, -1);
    const value = { ...jointValue(m, poses), ...(m.turned !== undefined ? { turn: m.turned } : {}) };
    const ways = MOVES[m.type]!;
    let at = after(back, now.get(to)!), parent = from;
    ways.forEach((way, i) => {
      const type = way === 'turn' ? 'revolute' as const : 'prismatic' as const;
      const v = way === 'turn' ? value.turn * RAD : value.travel * 1e-3;
      at = after(move(type, o, axis, type === 'revolute' ? -v : -v * 1e3), at);
      const last = i === ways.length - 1;
      const key = last ? to : `${m.id} between`;
      const unit = type === 'revolute' ? RAD : 1e-3;
      const lim = m.limits?.[way] ?? [null, null];
      joints.push({ name: unique(ways.length > 1 ? `${m.name} ${way}` : m.name), mate: m.id, type, parent: index.get(parent)!, child: order.length, origin: sub(scale(o, 1e-3), origins[index.get(parent)!]), axis, limits: [lim[0] === null ? null : lim[0] * unit, lim[1] === null ? null : lim[1] * unit], value: v });
      jointOf.set(`${m.id}:${way}`, joints.length - 1);
      place(key, scale(o, 1e-3));
      if (!last) between.add(key);
      parent = key;
    });
    rest.set(to, at);
  };

  const used = new Set<string>();
  for (;;) {
    const reach = (m: SolverMate) => { const a = index.has(find(m.a)), b = index.has(find(m.b)); return a !== b; };
    const next = live.find((m) => MOVES[m.type] && reach(m)) ?? live.find((m) => m.type !== 'fastened' && reach(m));
    if (next) {
      used.add(next.id);
      const inA = index.has(find(next.a)), from = find(inA ? next.a : next.b), to = find(inA ? next.b : next.a);
      if (!MOVES[next.type]) {
        exact = false;
        open.push(next.id);
        notes.push(`${next.name} is a ${next.type} mate, which has no single axis, so ${groups.get(to)![0].name} is held where it is.`);
      }
      connect(MOVES[next.type] ? next : null, from, to);
      continue;
    }
    const loose = [...groups.keys()].find((k) => !index.has(k));
    if (loose === undefined) break;
    // Whatever is mated to it follows by its own mates.
    notes.push(`Nothing mates ${groups.get(loose)![0].name} to the rest, so it stays where it is.`);
    connect(null, rootKey, loose);
  }
  const loops = new Map<string, Sum>();
  for (const m of live) {
    if (m.type === 'fastened' || used.has(m.id) || find(m.a) === find(m.b)) continue;
    const around = m.type === 'revolute' || m.type === 'cylindrical' ? turnAround(joints, origins[0], index.get(find(m.a))!, index.get(find(m.b))!, m, poses) : null;
    if (around) loops.set(m.id, around.sum);
    // One about the very axis the parts turn on already ties nothing more, such as a sun gear's on its carrier.
    if (around?.same) {
      if (m.limits?.turn && !limitBy(joints, around.sum, m.limits.turn)) notes.push(`${m.name}'s limits are on the turn of several joints together, which a joint's own can't say, so they're left out.`);
      continue;
    }
    exact = false;
    open.push(m.id);
    notes.push(`${m.name} closes a loop, which a tree of joints can't have, so it's left out.`);
  }

  const follows = followsOf(joints, relations.flatMap((r) => {
    const [a, b] = [r.first, r.second].map((j): Sum | undefined => { const i = jointOf.get(`${j.mate}:${j.key}`); return i === undefined ? (j.key === 'turn' ? loops.get(j.mate) : undefined) : { of: new Map([[i, 1]]), offset: 0 }; });
    if (a && b) return [{ r, a, b }];
    exact = false;
    open.push(r.first.mate, r.second.mate);
    notes.push(`${r.name} is on a mate that closes a loop, so it's left out too.`);
    return [];
  }));

  const ways = new Map<string, Sum>([...[...jointOf].map(([k, i]) => [k, { of: new Map([[i, 1]]), offset: 0 }] as const), ...[...loops].map(([id, x]) => [`${id}:turn`, x] as const)]);

  // Each link's parts, in its frame.
  const inLink = order.map((key, i): LinkPart[] => {
    if (between.has(key)) return [];
    const o = scale(origins[i], 1e3), back = after(rest.get(key)!, undo(now.get(key)!));
    return groups.get(key)!.map((p) => { const at = after(back, p.pose); return { id: p.id, name: p.name, part: p.part, at: { p: sub(at.p, o), q: at.q } }; });
  });
  const linkOf = new Map(parts.map((p) => [p.id, index.get(find(p.id))!]));

  // A copy is where its place has what it's of, moved. So it goes by copies of the joints between what its place follows
  // and what it's of, moved as well, each at the same value. Those a move leaves as they are it shares: a planet's copy
  // hangs on the same carrier and turns on a pin of its own.
  const chains = new Map<string, number>();
  for (const c of copies) {
    const of = linkOf.get(c.of), base = c.by === null ? 0 : linkOf.get(c.by), seed = by.get(c.of);
    if (of === undefined || base === undefined || !seed) continue;
    const there = (i: number): Pose => { const key = order[i]; return after(rest.get(key)!, undo(now.get(key)!)); };
    // The move in the assembly as it is, and with every joint at zero.
    const moved = after(c.pose, undo(seed.pose)), zero = c.by === null ? moved : after(after(there(base), moved), undo(there(base)));
    const up: number[] = [], down: number[] = [];
    for (let a = base, b = of; a !== b;) { if (a > b) { up.push(a - 1); a = joints[a - 1].parent; } else { down.unshift(b - 1); b = joints[b - 1].parent; } }
    let at = base, shared = true, chain = c.place;
    for (const [i, way] of [...up.map((i) => [i, -1] as const), ...down.map((i) => [i, 1] as const)]) {
      const j = joints[i], next = way > 0 ? i + 1 : j.parent;
      const o = scale(origins[i + 1], 1e3), to = add(zero.p, quatRotate(zero.q, o)), axis = quatRotate(zero.q, j.axis);
      const across = cross(sub(to, o), j.axis);
      if (shared && (j.type === 'fixed' || (dot(axis, j.axis) > 1 - 1e-9 && (j.type === 'prismatic' || Math.hypot(...across) < 1e-5)))) { at = next; continue; }
      shared = false;
      if (j.type === 'fixed') continue;
      chain += ` ${way * (i + 1)}`;
      let link = chains.get(chain);
      if (link === undefined) {
        const origin = scale(to, 1e-3);
        joints.push({ ...j, name: unique(`${j.name} copy`), parent: at, child: order.length, origin: sub(origin, origins[at]), axis: scale(axis, way) });
        const leads = follows.find((f) => f.joint === i);
        follows.push({ joint: joints.length - 1, of: leads ? leads.of : [{ joint: i, ratio: 1 }], offset: leads?.offset ?? 0, like: i });
        link = order.push(chain) - 1;
        origins.push(origin);
        inLink.push([]);
        chains.set(chain, link);
      }
      at = link;
    }
    const zeroSeed = after(there(of), seed.pose), pose = after(zero, zeroSeed);
    inLink[at].push({ id: c.id, name: `${seed.name} copy`, part: seed.part, at: { p: sub(pose.p, scale(origins[at], 1e3)), q: pose.q } });
  }

  // And its mass.
  const bare = new Set<string>();
  const links = inLink.map((mine, i): Link => {
    if (!mine.length) return { name: unique(`${joints[i - 1].name} carrier`), parts: [], mass: 1e-3, com: [0, 0, 0], inertia: [[1e-7, 0, 0], [0, 1e-7, 0], [0, 0, 1e-7]] };
    let mass = 0, com: V3 = [0, 0, 0], inertia = zeros();
    const each = mine.flatMap((p) => {
      const m = partMass(p.part);
      if (!m) return [];
      if (!hasMass(p.part)) bare.add(p.part.label);
      return [{ mass: m.mass, com: scale(add(p.at.p, quatRotate(p.at.q, m.center)), 1e-3), inertia: turned(m.inertia, p.at.q) }];
    });
    for (const m of each) { mass += m.mass; com = add(com, scale(m.com, m.mass)); }
    if (mass) com = scale(com, 1 / mass);
    for (const m of each) inertia = plus(inertia, plus(m.inertia, steiner(m.mass, sub(m.com, com))));
    const heaviest = [...mine].sort((a, b) => (partMass(b.part)?.mass ?? 0) - (partMass(a.part)?.mass ?? 0))[0];
    return { name: unique(heaviest.name), parts: mine, mass, com, inertia };
  });
  if (bare.size) notes.push(`${[...bare].join(', ')} ${bare.size === 1 ? 'has' : 'have'} no material, so ${bare.size === 1 ? 'it weighs' : 'they weigh'} what water would, 1 g/cm³.`);
  return { links, joints, follows, ways, root: origins[0], notes, exact, open };
}

/**
 * What a loop of parts couples on top of relations, as more of them: with a planetary gearbox's sun mated to the housing
 * and to the carrier, and one of those geared, the other goes along as well, though no relation says so. Turns that a
 * whole one more or less doesn't tell apart are taken as zero together, within half a turn.
 */
export function loopTies(m: Mechanism, relations: SolverRelation[], name: string): SolverRelation[] {
  const by = new Map(m.follows.map((f) => [f.joint, f]));
  const related = new Set(relations.flatMap((r) => [`${r.first.mate}:${r.first.key}`, `${r.second.mate}:${r.second.key}`]));
  /** By the one joint they go by, each way to move with how far it goes for that, in degrees or millimetres. */
  const sets = new Map<number, { mate: string; key: 'turn' | 'travel'; ratio: number; offset: number; known: boolean }[]>();
  for (const [way, sum] of m.ways) {
    const of = new Map<number, number>();
    let offset = sum.offset;
    for (const [i, k] of sum.of) {
      const f = by.get(i);
      for (const x of f ? f.of : [{ joint: i, ratio: 1 }]) of.set(x.joint, (of.get(x.joint) ?? 0) + k * x.ratio);
      offset += k * (f?.offset ?? 0);
    }
    const left = [...of].filter(([, k]) => Math.abs(k) > 1e-9);
    if (left.length !== 1) continue;
    const [mate, key] = way.split(':') as [string, 'turn' | 'travel'], unit = key === 'turn' ? 1 / RAD : 1e3;
    sets.set(left[0][0], [...(sets.get(left[0][0]) ?? []), { mate, key, ratio: left[0][1] * unit, offset: offset * unit, known: related.has(way) }]);
  }
  return [...sets.values()].flatMap((set) => {
    const first = relations.map((r) => set.find((x) => x.mate === r.first.mate && x.key === r.first.key)).find((x) => x);
    if (!first) return [];
    return set.filter((x) => !x.known).map((x): SolverRelation => {
      const ratio = x.ratio / first.ratio, phase = x.offset - ratio * first.offset;
      return { id: `${x.mate}:loop`, name, first: { mate: first.mate, key: first.key }, second: { mate: x.mate, key: x.key }, ratio, phase: x.key === 'turn' ? phase - 360 * Math.ceil((phase - 180) / 360 - 1e-6) : phase };
    });
  });
}

/** A number of joints' values, each times something, and something added. */
interface Sum { of: Map<number, number>; offset: number }

/**
 * How far a mate that closes a loop has turned, as a sum of the turns of the joints round it, which it is when they all
 * turn about parallel axes. `same` if it's about the one axis they all share.
 */
function turnAround(joints: Joint[], root: V3, a: number, b: number, m: SolverMate, poses: Map<string, Pose>): { sum: Sum; same: boolean } | null {
  const second = secondFrame(m), pose = poses.get(m.b)!;
  const z = quatRotate(pose.q, second.z), o = scale(add(pose.p, quatRotate(pose.q, second.o)), 1e-3);
  const at = linksAt({ joints, root }, joints.map((j) => j.value));
  const of = new Map<number, number>();
  for (const [link, side] of [[a, 1], [b, -1]]) for (let i = link - 1; i >= 0; i = joints[i].parent - 1) of.set(i, (of.get(i) ?? 0) + side);
  let same = true, offset = (m.turned ?? jointValue(m, poses).turn) * RAD;
  for (const [i, side] of of) {
    const j = joints[i];
    if (!side || j.type === 'fixed') { of.delete(i); continue; }
    if (j.type === 'prismatic') { of.delete(i); same = false; continue; }
    const along = dot(quatRotate(at[j.parent].q, j.axis), z), away = sub(at[i + 1].p, o);
    if (Math.abs(along) < 1 - 1e-9) return null;
    if (dot(away, away) - dot(away, z) ** 2 > 1e-16) same = false;
    of.set(i, side * Math.sign(along));
    offset -= of.get(i)! * j.value;
  }
  return { sum: { of, offset }, same };
}

/**
 * Has a joint keep the limits of another mate about the same axis, in degrees, as well as its own: whichever of the two
 * became the joint, both hold. False if that mate goes by several joints.
 */
function limitBy(joints: Joint[], { of, offset }: Sum, limits: Range): boolean {
  if (of.size !== 1) return false;
  const [[i, way]] = of, j = joints[i], whole = 2 * Math.PI;
  let [least, most] = limits.map((v) => (v === null ? null : (v * RAD - offset) / way));
  if (way < 0) [least, most] = [most, least];
  // The two may count from a whole turn apart, so it's the turn that has the middles of both nearest each other.
  const own = j.limits[0] !== null && j.limits[1] !== null ? (j.limits[0] + j.limits[1]) / 2 : 0;
  const by = whole * Math.round(((least !== null && most !== null ? (least + most) / 2 : -offset / way) - own) / whole);
  if (least !== null) j.limits[0] = Math.max(j.limits[0] ?? -Infinity, least - by);
  if (most !== null) j.limits[1] = Math.min(j.limits[1] ?? Infinity, most - by);
  return true;
}

/** Which joints relations make follow which, by eliminating one joint with each. The ones relations start from lead. */
function followsOf(joints: Joint[], couples: { r: SolverRelation; a: Sum; b: Sum }[]): Follow[] {
  const n = joints.length, own = (s: Sum) => (s.of.size === 1 && !s.offset ? [...s.of.keys()] : []);
  const lead = [...new Set([...couples.flatMap((c) => own(c.a)), ...couples.flatMap((c) => own(c.b)), ...joints.keys()])];
  const rows = couples.map(({ r, a, b }) => {
    const unit = (key: 'turn' | 'travel') => (key === 'turn' ? 1 / RAD : 1e3), ka = -r.ratio * unit(r.first.key), kb = unit(r.second.key);
    const row = new Array(n + 1).fill(0);
    for (const [i, k] of b.of) row[i] += kb * k;
    for (const [i, k] of a.of) row[i] += ka * k;
    row[n] = r.phase - kb * b.offset - ka * a.offset;
    const most = Math.max(...row.slice(0, n).map(Math.abs)) || 1;
    return row.map((x) => x / most);
  });
  const follows: Follow[] = [];
  const done: { column: number; row: number[] }[] = [];
  for (const column of lead.reverse()) {
    const row = rows.filter((r) => !done.some((d) => d.row === r)).sort((x, y) => Math.abs(y[column]) - Math.abs(x[column]))[0];
    if (!row || Math.abs(row[column]) < 1e-9) continue;
    const by = row[column];
    for (let i = 0; i <= n; i++) row[i] /= by;
    for (const other of rows) if (other !== row && other[column]) { const k = other[column]; for (let i = 0; i <= n; i++) other[i] -= k * row[i]; }
    done.push({ column, row });
  }
  for (const { column, row } of done) follows.push({ joint: column, offset: row[n], of: joints.flatMap((_, i) => (i !== column && Math.abs(row[i]) > 1e-9 ? [{ joint: i, ratio: -row[i] }] : [])) });
  return follows.sort((x, y) => x.joint - y.joint);
}

/** The joints' values with the ones that follow others put where those have them. */
export function followed(m: Mechanism, q: ArrayLike<number>): number[] {
  const out = Array.from(q);
  for (const f of m.follows) out[f.joint] = f.of.reduce((t, x) => t + x.ratio * q[x.joint], f.offset);
  return out;
}

/** Where the mates are with the joints at these values, in degrees and millimetres, but for those in `not`. */
export function waysAt(m: Mechanism, q: ArrayLike<number>, not: ReadonlySet<string> = new Set()): Map<string, { turn?: number; travel?: number }> {
  const out = new Map<string, { turn?: number; travel?: number }>();
  for (const [way, sum] of m.ways) {
    const [mate, key] = way.split(':') as [string, 'turn' | 'travel'];
    if (!not.has(mate)) out.set(mate, { ...out.get(mate), [key]: [...sum.of].reduce((t, [i, k]) => t + k * q[i], sum.offset) * (key === 'turn' ? 1 / RAD : 1e3) });
  }
  return out;
}

/** Where each link is with the joints at these values: its turn, and its origin in metres. */
export function linksAt(m: Pick<Mechanism, 'joints' | 'root'>, q: ArrayLike<number>): { p: V3; q: Quat }[] {
  const out: { p: V3; q: Quat }[] = [{ p: m.root, q: [0, 0, 0, 1] }];
  m.joints.forEach((j, i) => {
    const a = out[j.parent];
    let p = add(a.p, quatRotate(a.q, j.origin)), r = a.q;
    if (j.type === 'revolute') r = quatNormalize(quatMul(a.q, quatAxis(j.axis, q[i])));
    if (j.type === 'prismatic') p = add(p, quatRotate(a.q, scale(j.axis, q[i])));
    out.push({ p, q: r });
  });
  return out;
}

/** Where each part is with the joints at these values, as the assembly keeps it. */
export function partsAt(m: Mechanism, q: ArrayLike<number>): Map<string, Pose> {
  const at = linksAt(m, q), out = new Map<string, Pose>();
  m.links.forEach((l, i) => { for (const p of l.parts) out.set(p.id, after({ p: scale(at[i].p, 1e3), q: at[i].q }, p.at)); });
  return out;
}

