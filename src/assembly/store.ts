import { createSignal } from 'solid-js';
import { returnShared, setDoc, setMesh, storage } from '../store/doc';
import { assemblyHooks, tabById, tabDocumentText, tabs } from '../store/tabs';
import { setHoverText, setSelection, toast } from '../store/ui';
import { pushStep, undoStacks, type SharedOp, type UndoStep } from '../store/variables';
import { bakeParts, ownerOf, type Baked } from './bake';
import { betweenFrame, findSpot, shapeOf } from './connectors';
import { emptyAssembly, parseAssembly, type AssemblyData, type ConnectorRef, type ExplodeData, type GroupData, type InstanceData, type MateData, type PatternData, type RelationData, type ReplicateData } from './model';
import { derivedCopies, explodeShifts, replicatePlaces } from './extras';
import { knownStudio, loadStudio, type PartMesh } from './parts';
import { mechanismOf, type Mechanism, type MechanismPart } from './mechanism';
import { canRelate, RELATION_NAMES, relationProblem, relationRatio, relationRests, toSolverRelation, type RelationType } from './relations';
import { quatRotate } from '../viewport/math';
import { dragTo, freedom, IDENTITY, jointValue, MATE_LIMITS, MATE_OFFSETS, mateTypeName, poseFrom, poseOnto, snapFirst, snapSecond, solve, type DragGoal, type Limits, type MateType, type Offset, type Pose, type SolverBody, type SolverMate, type SolverRelation, type SolveResult, turnedBy, unwound } from './solver';

const assemblyKey = (tab: string) => `schmishape.assembly.${tab}`;

export const [asm, setAsm] = createSignal<AssemblyData>(emptyAssembly());
export const [selectedInstances, setSelectedInstances] = createSignal<string[]>([]);
export const [selectedMate, setSelectedMate] = createSignal<string | null>(null);
export const [renamingInstance, setRenamingInstance] = createSignal<string | null>(null);
export const [renamingMate, setRenamingMate] = createSignal<string | null>(null);
/** How much the parts can still move, or null before anything's placed. */
export const [asmFreedom, setAsmFreedom] = createSignal(0);
export const [mateFailures, setMateFailures] = createSignal<Map<string, string>>(new Map());
export const [insertOpen, setInsertOpen] = createSignal(false);
export interface InsertRow { tab: string; name: string; parts: { body: string; label: string }[]; error?: string }
export const [insertRows, setInsertRows] = createSignal<InsertRow[] | null>(null);
export const [asmCanUndo, setAsmCanUndo] = createSignal(false);
export const [asmCanRedo, setAsmCanRedo] = createSignal(false);

export interface PickedConnector { instance: string; connector: ConnectorRef }
export interface MateDraft {
  /** The mate being changed, or the id a new one will have. */
  id: string;
  editing: boolean;
  name: string;
  type: MateType;
  first: PickedConnector | null;
  second: PickedConnector | null;
  flip: boolean;
  quarter: number;
  offset: Offset;
  limits: Limits;
  suppressed: boolean;
  /** The whole assembly as it was, for Cancel. */
  before: string;
  /** A width mate's first face of a pair, waiting for the face across from it. */
  half?: PickedConnector | null;
  error: string | null;
}
export const [mateDraft, setMateDraft] = createSignal<MateDraft | null>(null);

let here = '';
let baked: Baked | null = null;
let bakedIds: string[] = [];
const stacks = new Map<string, { undo: UndoStep[]; redo: UndoStep[] }>();
undoStacks.push(() => [...stacks.values()]);
const stack = () => {
  if (!stacks.has(here)) stacks.set(here, { undo: [], redo: [] });
  return stacks.get(here)!;
};

export const instanceById = (id: string) => asm().instances.find((i) => i.id === id);
/** Other parts than the Part Studios have now, while `suppose` works out where they'd go. */
let supposed: ((i: InstanceData) => PartMesh | undefined) | null = null;
export const partOf = (i: InstanceData): PartMesh | undefined => (supposed ? supposed(i) : tabById(i.tab) ? knownStudio(i.tab)?.parts.find((p) => p.body === i.body) : undefined);
const studioCount = () => tabs().filter((t) => t.kind === 'part-studio').length;

/** As in Onshape's list: "Part 1 <1>". With several Part Studios it says which one, since each has its own Part 1. */
export function instanceName(i: InstanceData) {
  if (i.name) return i.name;
  const label = partOf(i)?.label ?? 'Part';
  const tab = tabById(i.tab);
  return `${tab && studioCount() > 1 ? `${tab.name}: ` : ''}${label} <${i.number}>`;
}

/** Why an instance can't be shown, if it can't. */
export function instanceProblem(i: InstanceData): string | null {
  const tab = tabById(i.tab);
  if (!tab) return 'Its Part Studio was deleted.';
  const studio = knownStudio(i.tab);
  if (studio?.error) return `${tab.name} couldn’t be read. ${studio.error}`;
  if (!partOf(i)) return `This part is gone from ${tab.name}.`;
  return null;
}

const bodyFor = (i: InstanceData, part: PartMesh): SolverBody => ({ id: i.id, pose: i.pose, fixed: i.fixed, center: part.center, size: part.size });

function solverBodies(data: AssemblyData): SolverBody[] {
  const out: SolverBody[] = [];
  for (const i of data.instances) {
    const part = partOf(i);
    if (part) out.push(bodyFor(i, part));
  }
  return out;
}

/** Each tangent mate's faces, as last found, so a drag solves it as the mate does. */
const shapes = new Map<string, Pick<SolverMate, 'sa' | 'sb'>>();
/** A mate's offset and limits, only those its type takes, so changing the type and back loses nothing. */
function jointOf(m: { type: MateType; offset?: Offset; limits?: Limits }): { offset?: Offset; limits?: Limits } {
  const offset = Object.fromEntries((MATE_OFFSETS[m.type] ?? []).filter((k) => m.offset?.[k]).map((k) => [k, m.offset![k]]));
  const limits = Object.fromEntries((MATE_LIMITS[m.type] ?? []).filter((k) => m.limits?.[k]?.some((v) => v !== null)).map((k) => [k, m.limits![k]]));
  return { ...(Object.keys(offset).length ? { offset } : {}), ...(Object.keys(limits).length ? { limits } : {}) };
}
const toSolverMate = (m: MateData): SolverMate => ({ id: m.id, name: m.name, type: m.type, a: m.a, b: m.b, fa: m.ca.frame, fb: m.cb.frame, flip: m.flip, quarter: m.quarter, ...jointOf(m), ...(m.turned !== undefined ? { turned: m.turned } : {}), ...(m.type === 'tangent' ? shapes.get(m.id) : {}) });

/** Two parts of a group as the solver takes them: one fastened to the other, where they were when they were grouped. */
function tie(g: GroupData, id: string, to: string): SolverMate {
  const at = poseFrom(g.poses[to], g.poses[id]);
  return { id: `${g.id}:${id}`, name: g.name, type: 'fastened', a: id, b: to, fa: { o: [0, 0, 0], x: [1, 0, 0], z: [0, 0, 1] }, fb: { o: at.p, x: quatRotate(at.q, [1, 0, 0]), z: quatRotate(at.q, [0, 0, 1]) } };
}
const membersOf = (data: AssemblyData, g: GroupData) => data.instances.filter((i) => g.poses[i.id] && partOf(i)).map((i) => i.id);
function groupMates(data: AssemblyData): SolverMate[] {
  return (data.groups ?? []).filter((g) => !g.suppressed).flatMap((g) => {
    const [first, ...rest] = membersOf(data, g);
    return rest.map((id) => tie(g, id, first));
  });
}

/** An instance and everything that moves with it through groups. */
function companions(data: AssemblyData, id: string): Set<string> {
  const out = new Set([id]);
  for (let size = 0; size !== out.size;) {
    size = out.size;
    for (const g of data.groups ?? []) if (!g.suppressed && Object.keys(g.poses).some((x) => out.has(x))) Object.keys(g.poses).forEach((x) => out.add(x));
  }
  return out;
}

/** Finds each connector again, since its part may have changed, and gathers the mates that can be solved. */
function liveMates(data: AssemblyData, failures: Map<string, string>): SolverMate[] {
  const out: SolverMate[] = [];
  const instance = (id: string) => data.instances.find((i) => i.id === id);
  for (const m of data.mates) {
    if (m.suppressed) continue;
    const a = instance(m.a), b = instance(m.b);
    const pa = a && partOf(a), pb = b && partOf(b);
    if (!pa || !pb) {
      failures.set(m.id, 'One of its parts is gone.');
      continue;
    }
    const fa = findSpot(pa, m.ca), fb = findSpot(pb, m.cb);
    if (!fa || !fb) {
      const gone = !fa ? m.ca : m.cb;
      failures.set(m.id, `The ${gone.kind} its ${!fa ? 'first' : 'second'} connector was on is gone from its part. Edit this mate to pick another.`);
      continue;
    }
    m.ca = { ...m.ca, frame: fa };
    m.cb = { ...m.cb, frame: fb };
    if (m.type === 'tangent') {
      const sa = shapeOf(pa, m.ca), sb = shapeOf(pb, m.cb);
      if (!sa || !sb) {
        failures.set(m.id, `A tangent mate’s connectors go on flat, cylindrical or spherical faces, and its ${!sa ? 'first' : 'second'} isn’t on one. Edit this mate to pick another.`);
        continue;
      }
      shapes.set(m.id, { sa, sb });
      out.push({ ...toSolverMate(m), sa, sb });
      continue;
    }
    out.push(toSolverMate(m));
  }
  return out;
}

/** The first thing wrong, in the status bar as a failed feature is, in plain words. */
function reportProblems(data: AssemblyData, failures: Map<string, string>) {
  const first = [...data.mates, ...(data.groups ?? []), ...(data.relations ?? [])].find((m) => failures.has(m.id));
  const instance = data.instances.find((i) => instanceProblem(i));
  const text = first ? `${first.name}: ${failures.get(first.id)}` : instance ? `${instanceName(instance)}: ${instanceProblem(instance)}` : null;
  setDoc('failed', text);
}

/** The relations whose two mates can be solved. Why any other can't is put in `failures`, unless it only rests. */
function liveRelations(data: AssemblyData, mates: SolverMate[], failures: Map<string, string>): RelationData[] {
  return (data.relations ?? []).filter((r) => {
    if (r.suppressed || relationRests(data, r)) return false;
    const lost = data.mates.find((m) => (m.id === r.first || m.id === r.second) && !mates.some((x) => x.id === m.id));
    const why = relationProblem(data, r) ?? (lost ? `${lost.name} can’t hold, so this can’t either.` : null);
    if (why) failures.set(r.id, why);
    return !why;
  });
}

/**
 * Solves the mates and groups together. A group holds what the mates leave loose, and where mates alone put its parts
 * somewhere else from each other, after the holes they're in have moved, the mates win: the group takes where they are
 * now as its own. A new mate can't pull a group apart like that, and a changed one only if mates alone held its two parts
 * together already, by `was`, the assembly before the change: otherwise it's the mate that can't hold.
 */
function solveGrouped(data: AssemblyData, mates: SolverMate[], relations: SolverRelation[], light?: string[], was?: { data: AssemblyData; mate: string }): SolveResult {
  const bodies = solverBodies(data);
  // Groups go first, so when not everything can hold it's a mate that's named and not the group.
  const together = solve(bodies, [...groupMates(data), ...mates], { light, relations });
  const groups = (data.groups ?? []).filter((g) => !g.suppressed);
  if (!groups.length || !together.failed.length || (was && !was.data.mates.some((m) => m.id === was.mate))) return together;
  const without = solve(bodies, mates, { light, relations });
  if (!together.failed.some((f) => !f.mate.includes(':') && !without.failed.some((x) => x.mate === f.mate))) return together;
  if (was) {
    const bodies = solverBodies(was.data), mates = liveMates(was.data, new Map()), m = mates.find((x) => x.id === was.mate);
    const at = (id: string) => bodies.find((b) => b.id === id)!.pose;
    if (!m || freedom(bodies, mates) !== freedom(bodies, [...mates, tie({ id: '', name: '', suppressed: false, poses: { [m.a]: at(m.a), [m.b]: at(m.b) } }, m.a, m.b)])) return together;
  }
  const won = solve(bodies, [...mates, ...groupMates(data)], { light, relations });
  for (const g of groups) {
    if (!won.failed.some((f) => f.mate.startsWith(`${g.id}:`))) continue;
    // A part that's gone for now keeps its place by the first that's there.
    const [first] = membersOf(data, g), old = g.poses[first];
    g.poses = Object.fromEntries(Object.entries(g.poses).map(([id, p]) => [id, membersOf(data, g).includes(id) ? won.poses.get(id)! : poseOnto(won.poses.get(first)!, poseFrom(old, p))]));
  }
  return solve(bodies.map((b) => ({ ...b, pose: won.poses.get(b.id)! })), [...groupMates(data), ...mates.map((m) => (won.turned.has(m.id) ? { ...m, turned: won.turned.get(m.id) } : m))], { light, relations });
}

/** Puts every part where its mates say, and gives the mates that can't hold and how much can still move. */
function settle(data: AssemblyData, light?: string[], was?: { data: AssemblyData; mate: string }) {
  const failures = new Map<string, string>();
  const mates = liveMates(data, failures);
  const relations = liveRelations(data, mates, failures);
  const settled = relations.filter((r) => r.phase !== undefined), fresh = relations.filter((r) => r.phase === undefined);
  const keep = (result: SolveResult) => {
    for (const i of data.instances) i.pose = result.poses.get(i.id) ?? i.pose;
    for (const m of data.mates) {
      if (result.turned.has(m.id)) m.turned = result.turned.get(m.id);
      else delete m.turned;
    }
  };
  let result = solveGrouped(data, mates, settled.map(toSolverRelation), light, was);
  if (fresh.length) {
    // A new relation takes its phase from where the two are once everything else holds, so coupling them moves nothing.
    keep(result);
    const now = liveMates(data, new Map());
    const turned = new Map(result.turned);
    const at = (id: string, key: 'turn' | 'travel') => {
      const m = now.find((x) => x.id === id)!;
      if (key === 'travel') return jointValue(m, result.poses).travel;
      if (!turned.has(id)) turned.set(id, turnedBy(m, result.poses));
      return turned.get(id)!;
    };
    for (const r of fresh) {
      const s = toSolverRelation(r);
      r.phase = at(s.second.mate, s.second.key) - s.ratio * at(s.first.mate, s.first.key);
    }
    result = solve(solverBodies(data), [...groupMates(data), ...now.map((m) => (turned.has(m.id) ? { ...m, turned: turned.get(m.id) } : m))], { relations: relations.map(toSolverRelation) });
  }
  keep(result);
  for (const f of result.failed) failures.set(f.mate.split(':')[0], f.reason);
  return { failures, dof: result.dof };
}
function resolve(data: AssemblyData, light?: string[], was?: { data: AssemblyData; mate: string }) {
  const { failures, dof } = settle(data, light, was);
  setMateFailures(failures);
  setAsmFreedom(dof);
  reportProblems(data, failures);
}

/** What the mates would make of an assembly if its parts were these. Only `data` is changed. */
export function suppose(data: AssemblyData, parts: (i: InstanceData) => PartMesh | undefined) {
  const kept = [...shapes];
  supposed = parts;
  try {
    return { ...settle(data), names: new Map(data.instances.map((i) => [i.id, instanceName(i)])), gone: data.instances.filter((i) => !partOf(i)).map((i) => i.id) };
  } finally {
    supposed = null;
    shapes.clear();
    for (const [id, s] of kept) shapes.set(id, s);
  }
}

/** Ends whatever is moving the parts for show, an animation or the simulator, before the assembly is changed. */
export const motionHooks = { settle: () => {}, simulating: () => false };

/** Puts parts somewhere without it being a change, as a drag does until it ends. */
export function showPoses(poses: ReadonlyMap<string, Pose>) {
  for (const i of asm().instances) {
    const pose = poses.get(i.id);
    if (pose) i.pose = pose;
  }
  rebake();
}

/** Keeps the parts at `to`, as one change from where they were at `from`. */
export function keepPoses(from: ReadonlyMap<string, Pose>, to: ReadonlyMap<string, Pose>) {
  for (const i of asm().instances) i.pose = from.get(i.id) ?? i.pose;
  change((data) => { for (const i of data.instances) i.pose = to.get(i.id) ?? i.pose; });
}

export const posesNow = () => new Map(asm().instances.map((i) => [i.id, i.pose]));

/** Where the mates put the parts from a start that needn't hold them, without changing anything. */
export function heldPoses(start: ReadonlyMap<string, Pose>): Map<string, Pose> {
  return solve(solverBodies(asm()).map((b) => ({ ...b, pose: start.get(b.id) ?? b.pose })), dragMates(), { relations: dragRelations() }).poses;
}

/** The assembly as links and joints, as it stands: what animations, the URDF export and the simulator work from. */
export function mechanism(at: ReadonlyMap<string, Pose> = posesNow()): Mechanism {
  const now = asm(), failures = mateFailures();
  const data = { ...now, instances: now.instances.map((i) => ({ ...i, pose: at.get(i.id) ?? i.pose })) };
  const parts = data.instances.flatMap((i): MechanismPart[] => { const part = partOf(i); return part ? [{ id: i.id, name: i.name ?? part.label, part, pose: i.pose, fixed: i.fixed }] : []; });
  // A pattern's copies go with what they're copies of.
  for (const c of derivedCopies(data, partOf)) { const part = partOf(c.of); if (part) parts.push({ id: c.id, name: `${c.of.name ?? part.label} copy`, part, pose: c.pose, fixed: false, with: c.of.id }); }
  const relations = dragRelations(), mates = dragMates();
  const turned = unwound(solverBodies(data), mates, relations, new Map(data.instances.map((i) => [i.id, i.pose])));
  return mechanismOf(parts, mates.map((m) => ({ ...m, turned: turned.get(m.id) })), relations);
}

const publish = (data: AssemblyData) => setAsm({ ...data, instances: data.instances.map((i) => ({ ...i })), mates: data.mates.map((m) => ({ ...m })) });

/** The exploded view on show, and how far, 0 to 1. Only for showing: nothing is moved for good. */
export const [shownExplode, setShownExplode] = createSignal<{ id: string; amount: number } | null>(null);
/** The copies patterns and replicates place just now. */
export const [copies, setCopies] = createSignal<ReturnType<typeof derivedCopies>>([]);
const save = () => { if (here) storage.set(assemblyKey(here), JSON.stringify(asm())); };

/** Everything on show, as one mesh for the viewport. */
export function rebake() {
  const items: { part: PartMesh; pose: InstanceData['pose'] }[] = [];
  bakedIds = [];
  const data = asm();
  const made = derivedCopies(data, partOf);
  setCopies(made);
  const ex = shownExplode();
  const shifts = ex ? explodeShifts(data, ex.id, ex.amount) : new Map();
  const shifted = (id: string, seed: string, pose: InstanceData['pose']) => {
    const d = shifts.get(id) ?? shifts.get(seed);
    return d ? { p: [pose.p[0] + d[0], pose.p[1] + d[1], pose.p[2] + d[2]] as [number, number, number], q: pose.q } : pose;
  };
  for (const i of data.instances) {
    const part = partOf(i);
    if (!part || i.hidden) continue;
    items.push({ part, pose: shifted(i.id, i.id, i.pose) });
    bakedIds.push(i.id);
  }
  // Copies come after the instances, and can't be picked: they follow their instances, as in Onshape.
  for (const c of made) {
    const part = partOf(c.of);
    if (!part) continue;
    items.push({ part, pose: shifted(c.id, c.of.id, c.pose) });
    bakedIds.push(c.id);
  }
  baked = bakeParts(items);
  setMesh(baked.mesh);
  lightSelection();
}

/** What a picked face or edge belongs to. */
export function ownerOfHit(hit: { kind: string; id: number } | null) {
  if (!hit || !baked || (hit.kind !== 'face' && hit.kind !== 'edge')) return null;
  const bases = hit.kind === 'face' ? baked.faceBase : baked.edgeBase;
  const at = ownerOf(bases, hit.id);
  if (at < 0) return null;
  const instance = instanceById(bakedIds[at]);
  const part = instance && partOf(instance);
  return instance && part ? { instance, part, local: hit.id - bases[at] } : null;
}

function lightSelection() {
  // A group selected in the list lights its parts.
  const ids = selectedInstances().length ? selectedInstances() : Object.keys(asm().groups?.find((g) => g.id === selectedMate())?.poses ?? {});
  const faces: number[] = [];
  if (baked) {
    for (const id of ids) {
      const at = bakedIds.indexOf(id);
      if (at >= 0) faces.push(...baked.mesh.parts[at].faces);
    }
  }
  setSelection({ faces, edges: [] });
}

export function selectInstances(ids: string[]) {
  setSelectedInstances(ids);
  setSelectedMate(null);
  lightSelection();
}

function commit(before: string, sharing?: SharedOp[]) {
  const s = stack();
  pushStep(s.undo, before, sharing);
  s.redo = [];
  setAsmCanUndo(true);
  setAsmCanRedo(false);
  save();
}

const snapshot = () => JSON.stringify(asm());

/** A change to the assembly with its own undo step. */
function change(edit: (data: AssemblyData) => void, light?: string[]) {
  motionHooks.settle();
  const before = snapshot();
  const data: AssemblyData = JSON.parse(before);
  edit(data);
  resolve(data, light);
  publish(data);
  rebake();
  commit(before);
}

function showSaved(text: string) {
  const data = parseAssembly(text);
  resolve(data);
  publish(data);
  const ids = new Set(data.instances.map((i) => i.id));
  setSelectedInstances(selectedInstances().filter((id) => ids.has(id)));
  rebake();
  save();
}

/** Goes a step back or forward. Shared variables go with the step that changed them, as in a Part Studio. */
async function takeStep(from: UndoStep[], to: UndoStep[]) {
  motionHooks.settle();
  if (!from.length || mateDraft() || extraDraft()) return;
  const step = from.pop()!, tab = here, now: UndoStep = { text: snapshot() };
  to.push(now);
  setAsmCanUndo(stack().undo.length > 0);
  setAsmCanRedo(stack().redo.length > 0);
  if (step.shared) {
    now.shared = (await returnShared(step.shared)) ?? undefined;
    await loadAll(parseAssembly(step.text));
    if (tab !== here) return;
  }
  showSaved(step.text);
}
export const asmUndo = () => takeStep(stack().undo, stack().redo);
export const asmRedo = () => takeStep(stack().redo, stack().undo);

async function loadAll(data: AssemblyData) {
  const wanted = new Set(data.instances.map((i) => i.tab));
  for (const tab of wanted) {
    if (tabById(tab)) await loadStudio(tab, tabDocumentText(tab));
  }
}

/** Coming to an assembly reads any Part Studio that changed, so its instances and connectors follow. */
async function enterAssembly(tab: string) {
  here = tab;
  const data = parseAssembly(storage.get(assemblyKey(tab)));
  setSelectedInstances([]);
  setSelectedMate(null);
  setMateDraft(null);
  setInsertOpen(false);
  await loadAll(data);
  resolve(data);
  publish(data);
  const s = stack();
  setAsmCanUndo(s.undo.length > 0);
  setAsmCanRedo(s.redo.length > 0);
  rebake();
  save();
}

function leaveAssembly() {
  motionHooks.settle();
  if (mateDraft()) cancelMate();
  if (extraDraft()) cancelExtra();
  setShownExplode(null);
  save();
  setSelectedInstances([]);
  setSelectedMate(null);
  setInsertOpen(false);
  setHoverText('');
  setDoc('failed', null);
  here = '';
}

/** A shared variable changed with this assembly open: its parts are read again, and it's a step to undo here. */
async function followShared(undoing: SharedOp[]) {
  motionHooks.settle();
  const before = snapshot(), tab = here;
  const data: AssemblyData = JSON.parse(before);
  await loadAll(data);
  if (tab !== here) return;
  resolve(data);
  publish(data);
  rebake();
  commit(before, undoing);
}

assemblyHooks.midway = () => (mateDraft() || extraDraft() ? 'Close the open dialog first.' : motionHooks.simulating() ? 'Close the simulator first.' : null);
assemblyHooks.follow = followShared;
assemblyHooks.enter = enterAssembly;
assemblyHooks.leave = leaveAssembly;
assemblyHooks.copy = (from, to) => {
  const text = storage.get(assemblyKey(from));
  if (text) storage.set(assemblyKey(to), text);
};
assemblyHooks.take = (tab) => {
  const text = storage.get(assemblyKey(tab));
  storage.remove(assemblyKey(tab));
  return text;
};
assemblyHooks.put = (tab, text) => {
  if (text) storage.set(assemblyKey(tab), text);
};

// Insert

export async function openInsert() {
  if (mateDraft()) cancelMate();
  setInsertOpen(true);
  setInsertRows(null);
  const rows: InsertRow[] = [];
  // Each Part Studio shows as soon as it's read, so a slow one doesn't hold up the rest.
  for (const t of tabs().filter((x) => x.kind === 'part-studio')) {
    const studio = await loadStudio(t.id, tabDocumentText(t.id));
    if (!insertOpen()) return;
    rows.push({ tab: t.id, name: t.name, parts: studio.parts.map((p) => ({ body: p.body, label: p.label })), error: studio.error });
    setInsertRows([...rows]);
  }
  setInsertRows(rows);
}

/**
 * Puts a part in, or all of a Part Studio's. It lands where it is in the Part Studio, and another of the same part lands
 * a little way off so you can see it. As in Onshape, nothing is fixed until you fix it.
 */
export async function insertParts(tab: string, body: string | null) {
  const studio = await loadStudio(tab, tabDocumentText(tab));
  const parts = studio.parts.filter((p) => body === null || p.body === body);
  if (!parts.length) return;
  const added: string[] = [];
  change((data) => {
    for (const part of parts) {
      const same = data.instances.filter((i) => i.tab === tab && i.body === part.body);
      const used = new Set(same.map((i) => i.number));
      let number = 1;
      while (used.has(number)) number++;
      const off = same.length * part.size * 0.5;
      const id = `i${data.next++}`;
      added.push(id);
      data.instances.push({ id, tab, body: part.body, number, name: null, pose: { p: [off, off, 0], q: [...IDENTITY.q] }, fixed: false, hidden: false });
    }
  });
  selectInstances(added);
}

// Instances

export const setFixed = (id: string, fixed: boolean) => change((data) => {
  const i = data.instances.find((x) => x.id === id);
  if (i) i.fixed = fixed;
});
export const setHidden = (id: string, hidden: boolean) => change((data) => {
  const i = data.instances.find((x) => x.id === id);
  if (i) i.hidden = hidden;
});
/** Several changes to an instance as one step: what's given changes, and what's mated to it follows if it can. */
export const editInstance = (id: string, to: { name?: string; fixed?: boolean; hidden?: boolean; position?: [number, number, number] }) => change((data) => {
  const i = data.instances.find((x) => x.id === id);
  if (!i) return;
  if (to.name !== undefined) i.name = to.name.trim() || null;
  if (to.fixed !== undefined) i.fixed = to.fixed;
  if (to.hidden !== undefined) i.hidden = to.hidden;
  if (to.position) i.pose = { ...i.pose, p: to.position };
}, to.position && asm().instances.filter((i) => i.id !== id).map((i) => i.id));
export const renameInstance = (id: string, name: string) => change((data) => {
  const i = data.instances.find((x) => x.id === id);
  if (i) i.name = name.trim() || null;
});

/** Deletes instances, and the mates they were in, which can't work without them. */
export function deleteInstances(ids: string[]) {
  if (!ids.length) return;
  const lost = asm().mates.filter((m) => ids.includes(m.a) || ids.includes(m.b)).map((m) => m.id), gone = lost.length;
  const left = (g: GroupData) => ({ ...g, poses: Object.fromEntries(Object.entries(g.poses).filter(([id]) => !ids.includes(id))) });
  change((data) => {
    data.instances = data.instances.filter((i) => !ids.includes(i.id));
    data.mates = data.mates.filter((m) => !ids.includes(m.a) && !ids.includes(m.b));
    data.relations = data.relations?.filter((r) => !lost.includes(r.first) && !lost.includes(r.second));
    data.groups = data.groups?.map(left).filter((g) => Object.keys(g.poses).length > 1);
    // Patterns, replicates and explode steps let go of them, and go if nothing's left.
    data.patterns = data.patterns?.map((p) => ({ ...p, of: p.of.filter((x) => !ids.includes(x)) })).filter((p) => p.of.length && (typeof p.axis === 'string' || !ids.includes(p.axis.instance)));
    data.replicates = data.replicates?.map((r) => ({ ...r, of: r.of.filter((x) => !ids.includes(x)) })).filter((r) => r.of.length && !ids.includes(r.target));
    data.explodes = data.explodes?.map((e) => ({ ...e, steps: e.steps.map((st) => ({ ...st, instances: st.instances.filter((x) => !ids.includes(x)) })).filter((st) => st.instances.length) }));
  });
  selectInstances([]);
  if (gone) toast(`Its ${gone === 1 ? 'mate went' : `${gone} mates went`} with it. Ctrl Z brings them back.`);
}

// Dragging

function dragMates(): SolverMate[] {
  const failures = mateFailures();
  const data = asm();
  return [...groupMates(data).filter((m) => !failures.has(m.id.split(':')[0])), ...data.mates.filter((m) => !m.suppressed && !failures.has(m.id)).map(toSolverMate)];
}

/** The relations that hold now, between those mates. */
function dragRelations(): SolverRelation[] {
  const data = asm(), failures = mateFailures();
  return (data.relations ?? []).filter((r) => !r.suppressed && r.phase !== undefined && !failures.has(r.id) && !relationRests(data, r)).map(toSolverRelation);
}

export function isDraggable(id: string) {
  const i = instanceById(id);
  return !!i && !i.fixed && !!partOf(i) && !motionHooks.simulating();
}

/** One step of a drag. It moves whatever the mates allow, and it doesn't count as a change until the drag ends. */
export function applyDrag(goal: DragGoal) {
  if (motionHooks.simulating()) return false;
  const data = asm();
  const turned = new Map<string, number>();
  const poses = dragTo(solverBodies(data), dragMates(), goal, undefined, dragRelations(), turned);
  if (!poses) return false;
  for (const m of data.mates) if (turned.has(m.id)) m.turned = turned.get(m.id);
  for (const i of data.instances) {
    const pose = poses.get(i.id);
    if (pose) i.pose = pose;
  }
  rebake();
  return true;
}

/** What a joint can be set to: how far it's turned, in degrees, and how far along it is, in mm. */
export interface JointValue { turn?: number; travel?: number }

/** Where each mate that moves in one direction or about one axis is now, by its limits' names. With relations a turn counts on past a full one. */
export function jointValues(): Map<string, JointValue> {
  const poses = new Map(asm().instances.map((i) => [i.id, i.pose]));
  const out = new Map<string, JointValue>();
  const turned = unwound(solverBodies(asm()), dragMates(), dragRelations(), poses);
  for (const m of asm().mates) {
    const takes = MATE_LIMITS[m.type];
    if (!takes || m.suppressed || mateFailures().has(m.id) || !poses.has(m.a) || !poses.has(m.b)) continue;
    const now = jointValue(toSolverMate(m), poses);
    out.set(m.id, Object.fromEntries(takes.map((k) => [k, k === 'turn' ? turned.get(m.id) ?? now.turn : now[k]])));
  }
  return out;
}

/** What relations make of joints going to values: where each joint they reach has to go, or why it can't be. */
function followed(data: AssemblyData, relations: SolverRelation[], to: Map<string, JointValue>): { at: Map<string, JointValue> } | { why: string } {
  const at = new Map([...to].map(([id, v]) => [id, { ...v }]));
  const name = (id: string) => data.mates.find((m) => m.id === id)?.name;
  for (let more = true; more;) {
    more = false;
    for (const r of relations) {
      const a = at.get(r.first.mate)?.[r.first.key], b = at.get(r.second.mate)?.[r.second.key];
      if (a === undefined && b === undefined) continue;
      if (a !== undefined && b !== undefined) {
        if (Math.abs(b - r.phase - r.ratio * a) > 1e-4 * Math.max(1, Math.abs(r.ratio))) return { why: `${r.name} couples ${r.first.mate === r.second.mate ? `${name(r.first.mate)}’s turn and travel` : `${name(r.first.mate)} and ${name(r.second.mate)}`}, so set only one of them.` };
        continue;
      }
      const j = a === undefined ? r.first : r.second, v = a === undefined ? (b! - r.phase) / r.ratio : r.phase + r.ratio * a;
      const [least, most] = data.mates.find((m) => m.id === j.mate)?.limits?.[j.key] ?? [null, null];
      if ((least !== null && v < least - 1e-6) || (most !== null && v > most + 1e-6)) return { why: `${r.name} would take ${name(j.mate)} to ${Math.round(v * 1000) / 1000} ${j.key === 'turn' ? 'degrees' : 'mm'}, and it goes from ${least ?? 'anywhere'} to ${most ?? 'anywhere'}.` };
      at.set(j.mate, { ...at.get(j.mate), [j.key]: v });
      more = true;
    }
  }
  return { at };
}

/**
 * Moves joints to values, as one change. What relations couple to them goes along, and the others stay where they are if
 * they can, and only move if the parts are in a loop that needs them to. It goes there in small steps, so that a big
 * turn ends up the way round it was meant. Gives why it can't be done, with nothing changed, or null.
 */
export function setJoints(to: Map<string, JointValue>): string | null {
  const data: AssemblyData = JSON.parse(snapshot());
  const failures = new Map<string, string>();
  const start = [...groupMates(data), ...liveMates(data, failures)];
  const relations = dragRelations();
  const follow = followed(data, relations, to);
  if ('why' in follow) return follow.why;
  const from = jointValues();
  let most = 1;
  for (const [id, v] of to) if (v.turn !== undefined) most = Math.max(most, Math.ceil(Math.abs(v.turn - (from.get(id)?.turn ?? 0)) / 15));
  const coupled = (id: string, k: 'turn' | 'travel') => relations.some((r) => [r.first, r.second].some((j) => j.mate === id && j.key === k));
  /** Which of the other joints are held: all that aren't coupled to these, all in no relation, or none. */
  const go = (hold: 'rest' | 'uncoupled' | 'none'): string | null => {
    let bodies = solverBodies(data), mates = start;
    for (let n = 1; n <= most; n++) {
      const held = mates.map((m) => {
        const now = from.get(m.id), goal = to.get(m.id);
        if (!now || (!goal && hold === 'none')) return m;
        const at: JointValue = {};
        for (const k of ['turn', 'travel'] as const) {
          if (now[k] === undefined) continue;
          if (goal?.[k] !== undefined) at[k] = now[k]! + ((goal[k]! - now[k]!) * n) / most;
          else if (hold !== 'none' && !(hold === 'rest' ? follow.at.get(m.id)?.[k] !== undefined : coupled(m.id, k))) at[k] = now[k];
        }
        return { ...m, hold: at };
      });
      const r = solve(bodies, held, { relations });
      const bad = r.failed.find((f) => !failures.has(f.mate) && !mateFailures().has(f.mate.split(':')[0]));
      if (bad) return bad.reason;
      bodies = bodies.map((b) => ({ ...b, pose: r.poses.get(b.id) ?? b.pose }));
      if (r.turned.size) mates = mates.map((m) => (r.turned.has(m.id) ? { ...m, turned: r.turned.get(m.id) } : m));
    }
    for (const b of bodies) data.instances.find((i) => i.id === b.id)!.pose = b.pose;
    for (const m of data.mates) m.turned = mates.find((x) => x.id === m.id)?.turned;
    return null;
  };
  const why = go('rest') && (relations.length ? go('uncoupled') : 'blocked') && go('none');
  if (why) return why;
  change((d) => {
    for (const i of d.instances) i.pose = data.instances.find((x) => x.id === i.id)!.pose;
    for (const m of d.mates) m.turned = data.mates.find((x) => x.id === m.id)!.turned;
  });
  return null;
}

export const dragSnapshot = () => { if (!motionHooks.simulating()) motionHooks.settle(); return snapshot(); };
export function finishDrag(before: string) {
  if (before === snapshot()) return;
  publish(asm());
  commit(before);
}

// Mates

function firstFreeMateName(data: AssemblyData, type: MateType) {
  const names = new Set(data.mates.map((m) => m.name));
  let n = 1;
  while (names.has(`${mateTypeName(type)} ${n}`)) n++;
  return `${mateTypeName(type)} ${n}`;
}

export function startMate(type: MateType) {
  motionHooks.settle();
  if (mateDraft()) cancelMate();
  setInsertOpen(false);
  selectInstances([]);
  const before = snapshot();
  const data = asm();
  setMateDraft({ id: `m${data.next}`, editing: false, name: firstFreeMateName(data, type), type, first: null, second: null, flip: false, quarter: 0, offset: {}, limits: {}, suppressed: false, before, error: null });
}

export function editMate(id: string) {
  motionHooks.settle();
  if (mateDraft()) cancelMate();
  const m = asm().mates.find((x) => x.id === id);
  if (!m) return;
  setInsertOpen(false);
  selectInstances([]);
  setMateDraft({ id, editing: true, name: m.name, type: m.type, first: { instance: m.a, connector: m.ca }, second: { instance: m.b, connector: m.cb }, flip: m.flip, quarter: m.quarter, offset: m.offset ?? {}, limits: m.limits ?? {}, suppressed: m.suppressed, before: snapshot(), error: null });
  previewDraft();
}

/** Rebuilds the assembly from how it was before the dialog, with the mate as it now stands. */
function previewDraft() {
  const draft = mateDraft();
  if (!draft) return;
  const data = parseAssembly(draft.before);
  // An edited mate keeps its place in the list. A mate's place decides which one is blamed when they can't all hold.
  const place = data.mates.findIndex((m) => m.id === draft.id);
  const was = data.mates[place];
  data.mates = data.mates.filter((m) => m.id !== draft.id);
  let error: string | null = null;
  if (draft.first && draft.second) {
    const mate: MateData = { id: draft.id, name: draft.name, type: draft.type, a: draft.first.instance, b: draft.second.instance, ca: draft.first.connector, cb: draft.second.connector, flip: draft.flip, quarter: draft.quarter, ...jointOf(draft), suppressed: draft.suppressed };
    const a = data.instances.find((i) => i.id === mate.a), b = data.instances.find((i) => i.id === mate.b);
    const how = (m: MateData) => JSON.stringify([m.type, m.a, m.b, m.ca.ref, m.ca.how, m.cb.ref, m.cb.how, m.flip, m.quarter]);
    if (was && how(was) === how(mate)) mate.turned = was.turned;
    // Measured another way, it's coupled again from where it is.
    else for (const r of data.relations ?? []) if (r.first === mate.id || r.second === mate.id) delete r.phase;
    let light: string[] | undefined;
    if (a && b) {
      // The first part picked goes to the second, unless it's the fixed one. With nothing else holding it, it goes right there.
      const mover = !a.fixed ? a : !b.fixed ? b : null;
      if (mover) {
        // What it's grouped with goes along.
        const along = companions(data, mover.id);
        light = [...along];
        const other = mover === a ? b : a;
        const held = along.has(other.id) || data.instances.some((i) => i.fixed && i !== mover && along.has(i.id)) || data.mates.some((m) => !m.suppressed && (m.a === mover.id || m.b === mover.id || along.has(m.a) !== along.has(m.b)));
        // An edit that leaves the connectors as they were, such as a new limit, leaves the part where it has got to.
        if (!held && !(was && how(was) === how(mate))) {
          const from = mover.pose;
          const to = mover === a ? snapFirst(toSolverMate(mate), b.pose) : snapSecond(toSolverMate(mate), a.pose);
          for (const i of data.instances) if (along.has(i.id)) i.pose = i === mover ? to : poseOnto(to, poseFrom(from, i.pose));
        }
      }
    }
    data.mates.splice(place >= 0 ? place : data.mates.length, 0, mate);
    if (!draft.editing) data.next = Math.max(data.next, Number(draft.id.slice(1)) + 1);
    resolve(data, light, { data: parseAssembly(draft.before), mate: draft.id });
    error = mateFailures().get(draft.id) ?? null;
  } else {
    resolve(data);
  }
  publish(data);
  rebake();
  setMateDraft({ ...draft, error });
}

/** Where the joint in the dialog is now, along its axis and about it, to set its limits from. */
export function draftJoint() {
  const draft = mateDraft();
  const m = draft && asm().mates.find((x) => x.id === draft.id);
  const a = m && instanceById(m.a), b = m && instanceById(m.b);
  return m && a && b ? jointValue(toSolverMate(m), new Map([[a.id, a.pose], [b.id, b.pose]])) : null;
}

export function updateDraft(change: Partial<MateDraft>) {
  const draft = mateDraft();
  if (!draft) return;
  const next = { ...draft, ...change };
  if (change.type && !draft.editing) next.name = firstFreeMateName(parseAssembly(draft.before), change.type);
  if (change.type) next.half = null;
  setMateDraft(next);
  previewDraft();
}

/** The next connector goes in the first empty place, or replaces the second. It has to be on another part from the first. */
export function pickConnector(picked: PickedConnector) {
  const draft = mateDraft();
  if (!draft) return;
  if (draft.type === 'width' && picked.connector.kind === 'face') {
    // A width mate's connectors are each midway between two faces: the first click waits for the face across from it.
    const inst = asm().instances.find((i) => i.id === picked.instance);
    const part = inst && partOf(inst);
    const face = part?.faces.find((f) => f.key === picked.connector.ref);
    const half = draft.half;
    if (half && half.instance === picked.instance && part) {
      if (half.connector.ref === picked.connector.ref) {
        // The same face twice: that face's own connector, as any mate takes one.
        setMateDraft({ ...draft, half: null });
        picked = half;
      } else {
        const frame = betweenFrame(part, half.connector.ref, picked.connector.ref);
        if (!frame) {
          toast('The face across has to be flat and parallel to the first.');
          return;
        }
        setMateDraft({ ...draft, half: null });
        picked = { instance: picked.instance, connector: { kind: 'between', ref: `${half.connector.ref}|${picked.connector.ref}`, how: 'between', frame } };
      }
    } else if (face?.surface === 'plane' && (!draft.first || draft.first.instance !== picked.instance || draft.second)) {
      setMateDraft({ ...draft, half: picked });
      return;
    }
  }
  if (!draft.first) return updateDraft({ first: picked });
  if (picked.instance === draft.first.instance) {
    toast('Pick a connector on a different part.');
    return;
  }
  updateDraft({ second: picked });
}

export function acceptMate() {
  const draft = mateDraft();
  if (!draft || !draft.first || !draft.second || draft.error) return;
  setMateDraft(null);
  commit(draft.before);
  setSelectedMate(draft.id);
}

export function cancelMate() {
  const draft = mateDraft();
  if (!draft) return;
  setMateDraft(null);
  const data = parseAssembly(draft.before);
  resolve(data);
  publish(data);
  rebake();
}

export const setMateSuppressed = (id: string, suppressed: boolean) => change((data) => {
  const m = [...data.mates, ...(data.groups ?? []), ...(data.relations ?? [])].find((x) => x.id === id);
  if (m) m.suppressed = suppressed;
});
export const renameMate = (id: string, name: string) => change((data) => {
  const m = [...data.mates, ...(data.groups ?? []), ...(data.relations ?? [])].find((x) => x.id === id);
  if (m && name.trim()) m.name = name.trim();
});
/** Deletes a mate, with the relations it was in, or a group or a relation. */
export function deleteMate(id: string) {
  const gone = (asm().relations ?? []).filter((r) => r.id !== id && (r.first === id || r.second === id));
  change((data) => {
    data.mates = data.mates.filter((m) => m.id !== id);
    data.groups = data.groups?.filter((g) => g.id !== id);
    data.relations = data.relations?.filter((r) => r.id !== id && r.first !== id && r.second !== id);
  });
  if (gone.length) toast(`${gone.map((r) => r.name).join(' and ')} went with it. Ctrl Z brings ${gone.length === 1 ? 'both' : 'them all'} back.`);
  if (selectedMate() === id) setSelectedMate(null);
}

/** Keeps parts where they are from each other, so they move as one. Returns the group's id. */
export function groupInstances(ids: string[], name?: string) {
  const id = `g${asm().next}`;
  change((data) => {
    data.next++;
    const list = (data.groups ??= []);
    list.push({ id, name: name?.trim() || nextName(list, 'Group'), poses: Object.fromEntries(data.instances.filter((i) => ids.includes(i.id)).map((i) => [i.id, i.pose])), suppressed: false });
  });
  selectGroup(id);
  return id;
}

/** Selects a group in the list, and lights its parts in the view. */
export function selectGroup(id: string) {
  selectInstances([]);
  setSelectedMate(id);
  lightSelection();
}

export { edgeSpots, faceSpots } from './connectors';

// Patterns, replicates, exploded views and named positions

export type ExtraDraft =
  | { kind: 'pattern'; item: PatternData; editing: boolean; before: string; picking: boolean }
  | { kind: 'replicate'; item: ReplicateData | (Omit<ReplicateData, 'connector'> & { connector: ConnectorRef | null }); editing: boolean; before: string; picking: boolean }
  | { kind: 'explode'; item: ExplodeData; editing: boolean; before: string; picking: false }
  | { kind: 'relation'; item: RelationDraft; editing: boolean; before: string; picking: false };
export type RelationDraft = Omit<RelationData, 'first' | 'second'> & { first: string | null; second: string | null };
export const [extraDraft, setExtraDraft] = createSignal<ExtraDraft | null>(null);

function nextName(list: { name: string }[], base: string) {
  const names = new Set(list.map((x) => x.name));
  let n = 1;
  while (names.has(`${base} ${n}`)) n++;
  return `${base} ${n}`;
}

/** Puts the draft into the assembly as it was before the dialog, and shows it. */
function previewExtra() {
  const d = extraDraft();
  if (!d) return;
  const data = parseAssembly(d.before);
  if (d.kind === 'pattern') data.patterns = [...(data.patterns ?? []).filter((p) => p.id !== d.item.id), d.item];
  if (d.kind === 'replicate' && d.item.connector) data.replicates = [...(data.replicates ?? []).filter((p) => p.id !== d.item.id), d.item as ReplicateData];
  if (d.kind === 'explode') data.explodes = [...(data.explodes ?? []).filter((p) => p.id !== d.item.id), d.item];
  if (d.kind === 'relation') {
    const was = data.relations?.find((r) => r.id === d.item.id), whole = wholeRelation(d.item);
    const how = (r: RelationData) => JSON.stringify([r.type, r.first, r.second, relationRatio(r)]);
    if (whole) data.relations = was ? data.relations!.map((r) => (r === was ? { ...whole, phase: how(was) === how(whole) ? was.phase : undefined } : r)) : [...(data.relations ?? []), whole];
    else data.relations = data.relations?.filter((r) => r !== was);
  }
  resolve(data);
  publish(data);
  rebake();
}

export function updateExtra(change: Record<string, unknown>, picking?: boolean) {
  const d = extraDraft();
  if (!d) return;
  setExtraDraft({ ...d, item: { ...d.item, ...change }, ...(picking === undefined ? {} : { picking }) } as ExtraDraft);
  previewExtra();
}

function openExtra(d: ExtraDraft) {
  motionHooks.settle();
  if (mateDraft()) cancelMate();
  if (extraDraft()) cancelExtra();
  setInsertOpen(false);
  setExtraDraft(d);
  previewExtra();
}

export function startPattern(type: 'linear' | 'circular') {
  const data = asm();
  const of = selectedInstances().filter((id) => data.instances.some((i) => i.id === id));
  const id = `p${data.next}`;
  openExtra({ kind: 'pattern', editing: false, before: snapshot(), picking: false, item: { id, name: nextName(data.patterns ?? [], type === 'linear' ? 'Linear pattern' : 'Circular pattern'), of, type, axis: type === 'linear' ? 'x' : 'z', spacing: 20, degrees: 60, count: type === 'linear' ? 3 : 6, suppressed: false } });
}

export function startReplicate() {
  const data = asm();
  const of = selectedInstances().filter((id) => data.instances.some((i) => i.id === id));
  openExtra({ kind: 'replicate', editing: false, before: snapshot(), picking: true, item: { id: `r${data.next}`, name: nextName(data.replicates ?? [], 'Replicate'), of, target: '', connector: null, suppressed: false } });
}

export function startExplode() {
  const data = asm();
  const sel = selectedInstances();
  openExtra({ kind: 'explode', editing: false, before: snapshot(), picking: false, item: { id: `x${data.next}`, name: nextName(data.explodes ?? [], 'Exploded view'), steps: sel.length ? [{ instances: sel, shift: [0, 0, 30] }] : [] } });
  setShownExplode({ id: `x${data.next}`, amount: 1 });
  rebake();
}

/** The draft with both its mates, once it has them. */
const wholeRelation = (r: RelationDraft): RelationData | null => (r.first && (r.second || r.type === 'screw') ? { ...r, first: r.first, second: r.type === 'screw' ? r.first : r.second! } : null);

/** What a relation starts with, by its type: gears that mesh turn opposite ways, and the rest go the same way. */
export function relationStart(type: RelationType): Pick<RelationData, 'type' | 'ratio' | 'teeth' | 'radius' | 'perTurn' | 'reverse'> {
  return { type, ratio: type === 'gear' || type === 'linear' ? 1 : undefined, teeth: undefined, radius: undefined, perTurn: type === 'screw' ? 1 : type === 'rack' ? 10 : undefined, reverse: type === 'gear' };
}

const relationName = (data: AssemblyData, type: RelationType) => nextName(data.relations ?? [], RELATION_NAMES[type]);

export function startRelation(type?: RelationType) {
  const data = asm(), mate = data.mates.find((m) => m.id === selectedMate());
  const of = type ?? (mate?.type === 'slider' ? 'linear' : 'gear');
  openExtra({ kind: 'relation', editing: false, before: snapshot(), picking: false, item: { id: `k${data.next}`, name: relationName(data, of), ...relationStart(of), first: mate && canRelate(of, 0, mate.type) ? mate.id : null, second: null, suppressed: false } });
}

/** Another type in the dialog, with the mates that still fit it. */
export function setRelationType(type: RelationType) {
  const d = extraDraft();
  if (d?.kind !== 'relation' || d.item.type === type) return;
  const fits = (id: string | null, end: 0 | 1) => { const m = asm().mates.find((x) => x.id === id); return m && canRelate(type, end, m.type) ? id : null; };
  const first = fits(d.item.first, 0), second = type === 'screw' ? null : fits(d.item.second, 1);
  updateExtra({ ...relationStart(type), first, second: second === first ? null : second, ...(d.editing ? {} : { name: relationName(parseAssembly(d.before), type) }) });
}

/** A mate clicked in the list goes in the first place that's empty and takes it, or else replaces the second. */
export function pickRelationMate(id: string) {
  const d = extraDraft(), m = asm().mates.find((x) => x.id === id);
  if (d?.kind !== 'relation' || !m) return;
  const { type, first, second } = d.item;
  if (type === 'screw') return canRelate(type, 0, m.type) ? updateExtra({ first: id }) : toast('A screw takes a cylindrical mate, which turns and slides.');
  if (id === first || id === second) return;
  const fits = [canRelate(type, 0, m.type), canRelate(type, 1, m.type)];
  if (fits[0] && !first) return updateExtra({ first: id });
  if (fits[1]) return updateExtra({ second: id });
  if (fits[0]) return updateExtra({ first: id });
  toast(type === 'gear' ? 'A gear takes mates that turn: revolute or cylindrical.' : type === 'linear' ? 'A linear relation takes mates that slide: slider or cylindrical.' : 'A rack and pinion takes one mate that turns and one that slides.');
}

/** Adds a relation or changes one without its dialog. Gives its id, or why it can't be. */
export function setRelation(id: string | null, to: Partial<RelationDraft>): { id: string } | { why: string } {
  if (id) editExtra('relation', id);
  else startRelation(to.type);
  const d = extraDraft();
  if (d?.kind !== 'relation') return { why: 'It’s gone.' };
  updateExtra(to);
  const why = extraMissing();
  if (why) {
    cancelExtra();
    return { why };
  }
  acceptExtra();
  return { id: d.item.id };
}

export function editExtra(kind: 'pattern' | 'replicate' | 'explode' | 'relation', id: string) {
  const data = asm();
  const list = kind === 'pattern' ? data.patterns : kind === 'replicate' ? data.replicates : kind === 'relation' ? data.relations : data.explodes;
  const item = list?.find((x) => x.id === id);
  if (!item) return;
  openExtra({ kind, editing: true, before: snapshot(), picking: false, item: JSON.parse(JSON.stringify(item)) } as ExtraDraft);
  if (kind === 'explode') {
    setShownExplode({ id, amount: 1 });
    rebake();
  }
}

/** A part clicked while a pattern, replicate or exploded view is open goes in or out of it. */
export function toggleExtraInstance(id: string) {
  const d = extraDraft();
  if (!d || d.picking) return;
  if (d.kind === 'explode' || d.kind === 'relation') return;
  const of = d.item.of.includes(id) ? d.item.of.filter((x) => x !== id) : [...d.item.of, id];
  if (d.kind === 'replicate' && id === d.item.target) return toast('That’s the part the copies go on.');
  updateExtra({ of });
}

/** A connector clicked for a pattern's axis or a replicate's place. */
export function pickExtraConnector(picked: PickedConnector) {
  const d = extraDraft();
  if (!d || !d.picking) return;
  if (d.kind === 'pattern') return updateExtra({ axis: { instance: picked.instance, connector: picked.connector } }, false);
  if (d.kind === 'replicate') {
    if (d.item.of.includes(picked.instance)) return toast('Click a face of the part the copies go on, not of one being copied.');
    const inst = instanceById(picked.instance);
    const part = inst && partOf(inst);
    if (picked.connector.kind !== 'face' || !part) return toast('Click a face, such as the hole a screw is in.');
    if (!replicatePlaces(part, picked.connector).length) toast('That part has no other face like this one, so there’s nowhere to put copies.');
    updateExtra({ target: picked.instance, connector: picked.connector }, false);
  }
}

/** Why the draft can't be kept yet, if it can't. */
export function extraMissing(): string | null {
  const d = extraDraft();
  if (!d) return null;
  if (d.kind === 'explode') return d.item.steps.length ? null : 'Select parts and add a step';
  if (d.kind === 'relation') {
    if (!d.item.first || (!d.item.second && d.item.type !== 'screw')) return d.item.type === 'screw' ? 'Click a cylindrical mate in the list' : 'Click two mates in the list';
    return mateFailures().get(d.item.id) ?? null;
  }
  if (!d.item.of.length) return 'Click the parts to copy';
  if (d.kind === 'pattern') return d.item.count >= 2 ? null : 'A pattern needs two or more';
  return d.item.connector ? null : 'Click the face the copies go at, such as a hole';
}

export function acceptExtra() {
  const d = extraDraft();
  if (!d || extraMissing()) return;
  setExtraDraft(null);
  const data = asm();
  if (!d.editing) data.next = Math.max(data.next, Number(d.item.id.slice(1)) + 1);
  publish(data);
  commit(d.before);
  if (d.kind === 'explode') setShownExplode(null);
  if (d.kind === 'relation') setSelectedMate(d.item.id);
  rebake();
}

export function cancelExtra() {
  const d = extraDraft();
  if (!d) return;
  setExtraDraft(null);
  if (d.kind === 'explode') setShownExplode(null);
  const data = parseAssembly(d.before);
  resolve(data);
  publish(data);
  rebake();
}

export function deleteExtra(kind: 'pattern' | 'replicate' | 'explode' | 'position', id: string) {
  if (shownExplode()?.id === id) setShownExplode(null);
  change((data) => {
    if (kind === 'pattern') data.patterns = data.patterns?.filter((x) => x.id !== id);
    if (kind === 'replicate') data.replicates = data.replicates?.filter((x) => x.id !== id);
    if (kind === 'explode') data.explodes = data.explodes?.filter((x) => x.id !== id);
    if (kind === 'position') data.positions = data.positions?.filter((x) => x.id !== id);
  });
}

export const setExtraSuppressed = (kind: 'pattern' | 'replicate', id: string, suppressed: boolean) => change((data) => {
  const list = kind === 'pattern' ? data.patterns : data.replicates;
  const x = list?.find((y) => y.id === id);
  if (x) x.suppressed = suppressed;
});

/** Shows an exploded view part of the way, or puts everything back with null. */
export function showExplode(id: string | null, amount = 1) {
  setShownExplode(id ? { id, amount } : null);
  rebake();
}

/** Keeps where every instance is now, under a name. One that has the name given already is changed to it. */
export function savePosition(name?: string) {
  change((data) => {
    const list = (data.positions ??= []);
    const poses = Object.fromEntries(data.instances.map((i) => [i.id, i.pose]));
    const same = name && list.find((x) => x.name === name);
    if (same) same.poses = poses;
    else list.push({ id: `n${data.next++}`, name: name || nextName(list, 'Position'), poses });
  });
}

/** Adds an exploded view, or changes one, without its dialog. One left without steps is deleted. */
export function setExplode(to: { id?: string; name?: string; steps: ExplodeData['steps'] }): string {
  const id = to.id ?? `x${asm().next}`;
  if (!to.steps.length) {
    deleteExtra('explode', id);
    return id;
  }
  change((data) => {
    const list = (data.explodes ??= []);
    const was = list.find((x) => x.id === id);
    if (was) Object.assign(was, { steps: to.steps, ...(to.name ? { name: to.name } : {}) });
    else {
      list.push({ id, name: to.name || nextName(list, 'Exploded view'), steps: to.steps });
      data.next++;
    }
  });
  return id;
}

/** Takes the instances back to a named position, as far as the mates let them: the solve starts from there. */
export function goToPosition(id: string) {
  const pos = asm().positions?.find((x) => x.id === id);
  if (!pos) return;
  change((data) => {
    for (const i of data.instances) {
      const p = pos.poses[i.id];
      if (p) i.pose = p;
    }
  });
}

export const renameExtra = (kind: 'pattern' | 'replicate' | 'explode' | 'position', id: string, name: string) => change((data) => {
  const list = { pattern: data.patterns, replicate: data.replicates, explode: data.explodes, position: data.positions }[kind] as { id: string; name: string }[] | undefined;
  const x = list?.find((y) => y.id === id);
  if (x && name.trim()) x.name = name.trim();
});
