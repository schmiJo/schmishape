import { inEachOther, sideFor } from './sides';
import { createSignal } from 'solid-js';
import { numberOr, returnShared, setDoc, setMesh, storage } from '../store/doc';
import { assemblyHooks, tabById, tabDocumentText, tabs } from '../store/tabs';
import { setHoverText, setSelection, toast } from '../store/ui';
import { assemblies, eachLimit, isAside, limitNames, namesIn, pushStep, renameIn, shared, undoStacks, workOut, type Shared, type SharedOp, type UndoStep } from '../store/variables';
import { writeFollowing } from '../store/versions';
import { bakeParts, ownerOf, type Baked } from './bake';
import { betweenFrame, lostWords, refind, shapeOf } from './connectors';
import { emptyAssembly, parseAssembly, readable, type AssemblyData, type ConnectorRef, type ExplodeData, type GroupData, type InstanceData, type JointValue, type MateData, type PatternData, type PositionData, type RelationData, type ReplicateData, type SubData } from './model';
import { derivedCopies, explodeShifts, replicatePlaces, replicateSpot } from './extras';
import { knownStudio, loadStudio, type PartMesh, type StudioParts } from './parts';
import { loopTies, mechanismOf, type Mechanism, type MechanismPart } from './mechanism';
import { drive, driveJoints } from './drive';
import { fmtNum } from '../features/words';
import { add, quatAxis, quatMul, quatNormalize, quatRotate, scale, sub, dot, type V3 } from '../viewport/math';
import { adjustedFrame, apply, dragTo, freedom, IDENTITY, jointValue, loopedWith, MATE_LIMITS, MATE_OFFSETS, mateFrames, mateTypeName, poseFrom, poseOnto, secondFrame, snapFirst, snapPose, snapSecond, solve, type DragGoal, type JointRef, type Limits, type MateType, type Offset, type Pose, type Range, type SolverBody, type SolverMate, type SolverRelation, type SolveResult, turnedBy, unwound } from './solver';
import { isTrial, standardOf } from '../standard/parts';
import { nextSize, sizeTrouble } from '../standard/sized';
import { shortName } from '../standard/tables';
import type { StandardItem } from '../standard/store';
import type { OwnWay } from './placing';
import { heavyText } from '../engine/client';
import { enginesAtMost } from '../engine/cores';
import { sourceOf, tabName, wouldLoop } from './source';
import type { Side } from './aftermath';
import { anchors, bringUp, isInner, isUnder, partsUnder, topOf, withLimits } from './sub';
import { canRelate, coupledValues, RELATION_NAMES, relationNumbers, relationProblem, relationRatio, relationRests, toSolverRelation, type RelationType } from './relations';
import { keysOr } from '../shortcuts';

const assemblyKey = (tab: string) => `schmishape.assembly.${tab}`;

export const [asm, setAsm] = createSignal<AssemblyData>(emptyAssembly());
export const [selectedInstances, setSelectedInstances] = createSignal<string[]>([]);
/** The mates, groups and relations selected in the list, the last one clicked last. */
export const [selectedMates, setSelectedMates] = createSignal<string[]>([]);
export const selectedMate = () => selectedMates().at(-1) ?? null;
export const setSelectedMate = (id: string | null) => setSelectedMates(id ? [id] : []);
export const [renamingInstance, setRenamingInstance] = createSignal<string | null>(null);
export const [renamingMate, setRenamingMate] = createSignal<string | null>(null);
/** How much the parts can still move, or null before anything's placed. */
export const [asmFreedom, setAsmFreedom] = createSignal(0);
export const [mateFailures, setMateFailures] = createSignal<Map<string, string>>(new Map());
export const [insertOpen, setInsertOpen] = createSignal(false);
/** The standard part Insert is open for, instead of its list. */
export const [insertingStandard, setInsertingStandard] = createSignal<StandardItem | null>(null);
export interface InsertRow { tab: string; name: string; /** An assembly, which goes in whole. */ assembly?: boolean; parts: { body: string; label: string }[]; error?: string }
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
  back?: true;
  /** The way round its parts already sat when they were picked. They stay there, and turning the mate over turns them from there. */
  keep?: { flip: boolean; quarter: number };
  offset: Offset;
  limits: Limits;
  /** What was typed for those that are expressions, as a mate keeps it. */
  typed: Record<string, string>;
  suppressed: boolean;
  /** One of a subassembly's mates, of which only the limits can be changed here: whether they're set here, or the subassembly's. */
  inner?: { own: boolean };
  /** The whole assembly as it was, for Cancel. */
  before: string;
  /** A width mate's first face of a pair, waiting for the face across from it. */
  half?: PickedConnector | null;
  error: string | null;
}
export const [mateDraft, setMateDraft] = createSignal<MateDraft | null>(null);

/** What's being read before the open assembly can be shown or changed again: `opening` until it's there at all. */
export const [reading, setReading] = createSignal<{ what: string; /** The Part Studio's tab. */ tab?: string; done: number; of: number; opening: boolean } | null>(null);
/** Why the assembly in the open tab couldn't be opened. It's kept as it was. */
export const [unreadable, setUnreadable] = createSignal<string | null>(null);

/** The assembly in the open tab has been read, or couldn't be: with no parts in it before that, it isn't known to be empty. */
export const [entered, setEntered] = createSignal(false);

/** The assembly that's open. While its parts are still being read it's none, so nothing can be kept in its place. */
let here = '';
let baked: Baked | null = null;
let bakedItems: { part: PartMesh; pose: InstanceData['pose'] }[] = [];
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
let supposedSubs: SubData[] | undefined, supposedAll: InstanceData[] | undefined;
export const partOf = (i: InstanceData): PartMesh | undefined => (supposed ? supposed(i) : tabById(i.tab) || isTrial(i.tab) ? knownStudio(i.tab)?.parts.find((p) => p.body === i.body) : undefined);
const studioCount = () => tabs().filter((t) => t.kind === 'part-studio' && !standardOf(t.id)).length;

export const subById = (id: string | null) => asm().subs?.find((s) => s.id === id);
export const subName = (s: SubData) => s.name ?? `${tabById(s.tab)?.name ?? 'Assembly'} <${s.number}>`;
/** Why a subassembly doesn't follow what it's of, if it can't. */
export const subProblem = (s: SubData) => (tabById(s.tab) ? null : 'Its assembly was deleted, so it stays as it was.');
/** What a subassembly's part or mate can't have done to it here, as it's the other assembly's. */
function notHere(id: string): boolean {
  const s = subById(topOf(id));
  if (s) toast(`That belongs to ${tabById(s.tab)?.name ?? 'its subassembly'}. Open that assembly to change it.`);
  return !!s;
}
/** An instance as it's known here: one in a subassembly by that as well. */
export function instanceName(i: InstanceData) {
  const top = topOf(i.id), s = top && (supposed ? supposedSubs : asm().subs)?.find((x) => x.id === top);
  return s ? `${subName(s)}: ${ownName(i)}` : ownName(i);
}
/** As in Onshape's list: "Part 1 <1>". Where that alone doesn't say which part it is, its Part Studio's name goes before it. */
export function ownName(i: InstanceData) {
  if (i.name) return i.name;
  const label = partOf(i)?.label ?? 'Part', standard = standardOf(i.tab);
  // Its size has to be in sight where there's little room, and the parts list has its whole name.
  if (standard) return `${shortName(standard)}${/,.*$/.exec(label)?.[0] ?? ''} <${i.number}>`;
  return `${studioPrefix(i)}${label} <${i.number}>`;
}
/** The Part Studio's name as it stands before the part's, or nothing where there's no need of it: it's for parts nobody has named, and those with a namesake from another one. */
export function studioPrefix(i: InstanceData) {
  const label = partOf(i)?.label ?? 'Part', tab = i.name || standardOf(i.tab) || studioCount() < 2 || !(/^Part( \d+)?$/.test(label) || alike(label, i.tab)) ? undefined : tabById(i.tab);
  return tab ? `${tab.name}: ` : '';
}
let labels: { of: InstanceData[]; tabs: Map<string, Set<string>> } | null = null;
/** Whether a part of another Part Studio in this assembly has this name too. */
function alike(label: string, tab: string): boolean {
  const all = supposedAll ?? asm().instances;
  if (labels?.of !== all) {
    const tabs = new Map<string, Set<string>>();
    for (const i of all) if (!i.name && !standardOf(i.tab)) { const l = partOf(i)?.label ?? 'Part'; tabs.set(l, (tabs.get(l) ?? new Set()).add(i.tab)); }
    labels = { of: all, tabs };
    // For all the names that are asked for at once. A part can be renamed with the assembly as it was.
    queueMicrotask(() => { labels = null; });
  }
  const from = labels.tabs.get(label);
  return !!from && from.size > (from.has(tab) ? 1 : 0);
}
/** An instance by any name it goes by here: with its Part Studio's too, where that isn't needed. */
export const instanceCalled = (name: unknown) => {
  const all = asm().instances;
  return all.find((i) => instanceName(i) === name) ?? all.find((i) => !i.name && `${tabById(i.tab)?.name}: ${partOf(i)?.label} <${i.number}>` === name);
};

/** Why an instance can't be shown, or hasn't the size it should have. */
export function instanceProblem(i: InstanceData): string | null {
  if (isTrial(i.tab)) return null;
  const tab = tabById(i.tab);
  if (!tab) return 'Its Part Studio was deleted.';
  const studio = knownStudio(i.tab);
  if (studio?.error) return `${tab.name} couldn’t be read. ${studio.error}`;
  if (!partOf(i)) return `This part is gone from ${tab.name}.`;
  return sizeTrouble(i, untold)?.why ?? null;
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
/** The same for the expressions typed for them. */
function typedOf(m: { type: MateType; typed?: Record<string, string> }): { typed?: Record<string, string> } {
  const takes = (key: string) => { const [what, k] = key.split('.'); return ((what === 'offset' ? MATE_OFFSETS : MATE_LIMITS)[m.type] as string[] | undefined)?.includes(k); };
  const typed = Object.fromEntries(Object.entries(m.typed ?? {}).filter(([key]) => takes(key)));
  return Object.keys(typed).length ? { typed } : {};
}

// Expressions of the shared variables. The number each came to last is kept beside it, so that everything else only has
// numbers to do with, and is put right when the assembly is opened and when a variable changes.

/** Expressions that can't be worked out now, with why. */
let untold = new Map<string, string>();
const mayBeTyped = (text: string) => text.includes('"typed"') || text.includes('"checks"');
const typedIn = (data: AssemblyData) => [...data.instances, ...data.mates, ...(data.relations ?? []), ...(data.positions ?? []), ...(data.patterns ?? [])].filter((x) => x.typed);

function putNumber(x: InstanceData | MateData | RelationData | PositionData | PatternData, key: string, v: number) {
  if ('pose' in x) { (x.wants ??= {})[key] = v; return; }
  const [a, b, c] = key.split('.');
  if ('count' in x) {
    // 360 / 7.2 is a hair off a whole number.
    x[a as 'count' | 'spacing' | 'degrees'] = a === 'count' && Math.abs(v - Math.round(v)) < 1e-6 ? Math.round(v) : v;
    return;
  }
  if ('first' in x) {
    if (a === 'teeth') (x.teeth ??= [1, 1])[Number(b)] = v;
    else x[a as 'ratio' | 'radius' | 'perTurn'] = v;
    return;
  }
  if ('poses' in x) (((x.joints ??= {})[a] ??= {}) as Record<string, number>)[b] = v;
  else if (a === 'offset') (x.offset ??= {})[b as keyof Offset] = v;
  else ((x.limits ??= {})[b as keyof Limits] ??= [null, null])[Number(c)] = v;
}

/** Works out every expression in these again, and puts its number beside it. One that can't be keeps the number it had. */
async function freshen(list: AssemblyData[], variables = shared(), untoldOf = untold) {
  const all = list.flatMap(typedIn);
  if (!all.length) return;
  const now = await workOut(all.flatMap((x) => Object.values(x.typed!)), variables);
  for (const [e, v] of now) {
    if (typeof v === 'number') untoldOf.delete(e);
    else untoldOf.set(e, v.why);
  }
  for (const x of all) {
    const was = 'first' in x && x.phase !== undefined ? relationRatio(x) : null;
    for (const [key, e] of Object.entries(x.typed!)) { const v = now.get(e); if (typeof v === 'number') putNumber(x, key, v); }
    if ('first' in x && was !== null && Math.abs(relationRatio(x) - was) > 1e-12) x.loose = true;
  }
}

/** The same for an assembly and the steps of undo it has. */
async function freshenAll(data: AssemblyData, tab: string) {
  const s = stacks.get(tab);
  const steps = [...(s?.undo ?? []), ...(s?.redo ?? [])].filter((x) => mayBeTyped(x.text)).map((step) => ({ step, data: parseAssembly(step.text) }));
  await freshen([data, ...steps.map((x) => x.data)]);
  for (const x of steps) x.step.text = JSON.stringify(x.data);
  // A step has its standard parts as they were, which are given the sizes they're to have when it's gone to.
  await standardHooks.follow(data, true);
}

const usesName = (data: AssemblyData, name: string) => limitNames(data.checks).has(name) || typedIn(data).some((x) => Object.values(x.typed!).some((e) => namesIn(e).includes(name)));
const textOf = (tab: string) => (tab === here ? JSON.stringify(asm()) : storage.get(assemblyKey(tab)) ?? '');
/** The step this assembly is on its way to, while the shared variables go there. What it uses then is what counts. */
let goingTo: UndoStep | null = null;
assemblies.using = (name) => tabs().filter((t) => t.kind === 'assembly').filter((t) => { const text = goingTo && t.id === here ? goingTo.text : textOf(t.id); return mayBeTyped(text) && usesName(parseAssembly(text), name); }).map((t) => ({ id: t.id, name: t.name }));
assemblies.renamed = (from, to) => {
  const put = (text: string) => {
    if (!mayBeTyped(text)) return text;
    const data = parseAssembly(text);
    for (const x of typedIn(data)) for (const [key, e] of Object.entries(x.typed!)) x.typed![key] = renameIn(e, from, to);
    for (const c of data.checks ?? []) eachLimit(c, (e) => renameIn(e, from, to));
    return JSON.stringify(data);
  };
  for (const s of [...stacks.values()].flatMap((x) => [...x.undo, ...x.redo]).concat(goingTo ?? [])) s.text = put(s.text);
  for (const t of tabs()) {
    if (t.kind !== 'assembly') continue;
    const was = textOf(t.id), now = put(was);
    if (now === was) continue;
    if (t.id === here) setAsm(parseAssembly(now));
    storage.set(assemblyKey(t.id), now);
  }
};
/** What's wrong with a mate's own numbers, if something is. */
function wrongNumbers(m: MateData): string | null {
  const { typed } = typedOf(m);
  for (const e of Object.values(typed ?? {})) if (untold.has(e)) return `“${e}” can’t be worked out. ${untold.get(e)}`;
  for (const [k, r] of Object.entries(jointOf(m).limits ?? {})) if (r[0] !== null && r[1] !== null && r[0] > r[1]) return `Its least ${k}, ${withUnit(k, r[0])}, is past its most, ${withUnit(k, r[1])}.`;
  return null;
}
/** The same for a pattern's. */
export function patternProblem(p: PatternData): string | null {
  for (const key of ['count', p.type === 'linear' ? 'spacing' : 'degrees']) { const e = p.typed?.[key]; if (e && untold.has(e)) return `“${e}” can’t be worked out. ${untold.get(e)}`; }
  return Number.isInteger(p.count) && p.count >= 1 && p.count <= 1000 ? null : `Its count${p.typed?.count ? `, “${p.typed.count}”,` : ''} comes to ${fmtNum(p.count)}, and has to be a whole number from 1 to 1000.`;
}
/** The same for a relation's. */
function wrongRelation(r: RelationData): string | null {
  for (const { key, what, value } of relationNumbers(r)) {
    const e = r.typed?.[key];
    if (e && untold.has(e)) return `“${e}” can’t be worked out. ${untold.get(e)}`;
    if (!(value > 0 && Number.isFinite(value))) return `Its ${what} ${what.endsWith('teeth') ? 'come' : 'comes'} to ${fmtNum(value)}, and has to be above zero.`;
  }
  return null;
}
const withUnit = (k: string, v: number) => `${fmtNum(v)}${k === 'turn' ? '°' : ' mm'}`;

/** The solver measures every offset along the second connector as it's flipped. */
const turnedBack = (m: MateData, joint: ReturnType<typeof jointOf>) => (m.back && joint.offset?.z ? { ...joint, offset: { ...joint.offset, z: -joint.offset.z } } : joint);
const toSolverMate = (m: MateData): SolverMate => ({ id: m.id, name: m.name, type: m.type, a: m.a, b: m.b, fa: m.ca.frame, fb: m.cb.frame, flip: m.flip, quarter: m.quarter, ...turnedBack(m, jointOf(m)), ...(m.turned !== undefined ? { turned: m.turned } : {}), ...(m.type === 'tangent' ? shapes.get(m.id) : {}) });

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
    const ca = refind(pa, m.ca), cb = refind(pb, m.cb);
    if (!ca || !cb) {
      failures.set(m.id, `${lostWords(!ca ? pa : pb, !ca ? m.ca : m.cb, `its ${!ca ? 'first' : 'second'} connector`)} Edit this mate to pick one.`);
      continue;
    }
    m.ca = ca;
    m.cb = cb;
    const wrong = wrongNumbers(m);
    if (wrong) {
      failures.set(m.id, wrong);
      continue;
    }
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

/** Every connector of an assembly's own that was kept before connectors knew what they're at, with its instance and how to put another in its place. */
function unsurePlaces(data: AssemblyData) {
  const out: { instance: string; connector: ConnectorRef; put: (c: ConnectorRef) => void }[] = [];
  const add = (instance: string, connector: ConnectorRef, put: (c: ConnectorRef) => void) => { if (connector?.how && connector.kind !== 'between' && !connector.at && !connector.lost) out.push({ instance, connector, put }); };
  for (const m of data.mates) if (!isInner(m.id)) { add(m.a, m.ca, (c) => { m.ca = c; }); add(m.b, m.cb, (c) => { m.cb = c; }); }
  for (const p of data.patterns ?? []) { const axis = p.axis; if (!isInner(p.id) && typeof axis !== 'string') add(axis.instance, axis.connector, (connector) => { p.axis = { ...axis, connector }; }); }
  for (const r of data.replicates ?? []) if (!isInner(r.id)) add(r.target, r.connector, (c) => { r.connector = c; });
  return out;
}
/**
 * Finds out for assemblies that aren't open what their connectors are at, while their parts are still as they were: once
 * a hole has moved, a point is all that's left to tell it by. Only the first change of a document from before needs this.
 */
assemblies.remember = async () => {
  for (const t of tabs()) {
    if (t.kind !== 'assembly' || t.id === here) continue;
    const text = storage.get(assemblyKey(t.id)), data = parseAssembly(text), list = unsurePlaces(data);
    if (!text || !list.length) continue;
    const all = sourceOf(t.id)?.instances ?? [];
    let found = false;
    for (const x of list) {
      const i = all.find((y) => y.id === x.instance), of = i && tabById(i.tab), studio = of && tabDocumentText(of.id);
      // A large import takes minutes to build.
      if (!i || !studio || (heavyText(studio) && knownStudio(i.tab)?.text !== studio)) continue;
      const part = (await loadStudio(i.tab, studio)).parts.find((p) => p.body === i.body), now = part && refind(part, x.connector);
      if (now) { x.put(now); found = true; }
    }
    if (found && storage.get(assemblyKey(t.id)) === text) storage.set(assemblyKey(t.id), JSON.stringify(data));
  }
};

/** All that can fail to hold, or lose the place it's at. */
export const everything = (d: AssemblyData): { id: string; name: string }[] => [...d.mates, ...(d.groups ?? []), ...(d.relations ?? []), ...(d.patterns ?? []), ...(d.replicates ?? [])];

/** The same for the faces and edges that patterns go along and replicates go by. */
function livePlaces(data: AssemblyData, failures: Map<string, string>) {
  const again = (id: string, c: ConnectorRef, [of, so]: [string, string]): ConnectorRef => {
    const i = data.instances.find((x) => x.id === id), part = i && partOf(i);
    // A subassembly's own X, Y or Z isn't on anything.
    const now = part && c.how ? refind(part, c) : c;
    if (!now) failures.set(of, `${lostWords(part!, c, 'it')} ${so} Edit it to pick one.`);
    return now ?? c;
  };
  for (const p of data.patterns ?? []) if (!p.suppressed && typeof p.axis !== 'string') p.axis = { ...p.axis, connector: again(p.axis.instance, p.axis.connector, [p.id, 'It keeps the direction it had.']) };
  for (const r of data.replicates ?? []) if (!r.suppressed) r.connector = again(r.target, r.connector, [r.id, 'It makes no copies.']);
}

/** The first thing wrong, in the status bar as a failed feature is, in plain words. */
function reportProblems(data: AssemblyData, failures: Map<string, string>) {
  const first = everything(data).find((m) => failures.has(m.id));
  const instance = data.instances.find((i) => instanceProblem(i));
  const text = first ? `${first.name}: ${failures.get(first.id)}` : instance ? `${instanceName(instance)}: ${instanceProblem(instance)}` : null;
  setDoc('failed', text);
}

/** The relations whose two mates can be solved. Why any other can't is put in `failures`, unless it only rests. */
function liveRelations(data: AssemblyData, mates: SolverMate[], failures: Map<string, string>): RelationData[] {
  return (data.relations ?? []).filter((r) => {
    if (r.suppressed || relationRests(data, r)) return false;
    const lost = data.mates.find((m) => (m.id === r.first || m.id === r.second) && !mates.some((x) => x.id === m.id));
    const why = wrongRelation(r) ?? relationProblem({ ...data, relations: data.relations!.filter((x) => x === r || !wrongRelation(x)) }, r) ?? (lost ? `${lost.name} can’t hold, so this can’t either.` : null);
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

/**
 * Puts the parts where relations have them after a shared variable has changed how fast one goes. They stay coupled as
 * they were: with the first at zero the second is where it was, so changing it there and back changes nothing. The first
 * stays where it is and the second moves, as far as its limits let it. Without a way there it's left to the solver.
 */
function recouple(data: AssemblyData, list: RelationData[]) {
  const relations = list.map(toSolverRelation), poses = new Map(data.instances.map((i) => [i.id, i.pose]));
  const mates = liveMates(data, new Map());
  const from = new Map(mates.filter((m) => MATE_LIMITS[m.type]).map((m) => { const now = jointValue(m, poses); return [m.id, Object.fromEntries(MATE_LIMITS[m.type]!.map((k) => [k, k === 'turn' ? turnedBy(m, poses) : now[k]])) as JointValue]; }));
  const all = coupledValues(relations, from, [], (id, k) => mates.find((m) => m.id === id)?.limits?.[k]);
  const to = new Map([...all].map(([id, v]) => [id, Object.fromEntries(Object.entries(v).filter(([k]) => isCoupled(relations, id, k as keyof JointValue))) as JointValue]));
  const go = (keep: boolean) => drive(solverBodies(data), [...groupMates(data), ...mates], [], from, to, () => keep);
  const kept = go(true), at = 'why' in kept ? go(false) : kept;
  if ('why' in at) return;
  putPlaces(data, at);
  for (const m of data.mates) if (to.get(m.id)?.turn !== undefined) m.turned = to.get(m.id)!.turn;
}

/** How each joint stands, and what its mate and the fastened ones go by, before the parts under them change. */
type Stands = { joints: Map<string, JointValue>; by: Map<string, string>; x: Map<string, [V3, V3]> };
const goesBy = (m: SolverMate) => JSON.stringify([m.fa, m.fb, m.offset]);
function standsNow(data: AssemblyData): Stands {
  const mates = data.mates.filter((m) => !m.suppressed && !wrongNumbers(m)).map(toSolverMate), poses = new Map(data.instances.map((i) => [i.id, i.pose]));
  return {
    joints: new Map(mates.filter((m) => MATE_LIMITS[m.type] && poses.has(m.a) && poses.has(m.b)).map((m) => { const now = jointValue(m, poses); return [m.id, Object.fromEntries(MATE_LIMITS[m.type]!.map((k) => [k, k === 'turn' ? turnedBy(m, poses) : now[k]])) as JointValue]; })),
    by: new Map(mates.map((m) => [m.id, goesBy(m)])), x: new Map(mates.map((m) => [m.id, [m.fa.x, m.fb.x]])),
  };
}
/**
 * Has the joints stand as they did once parts have other sizes: a longer arm keeps its angle and what's on its end goes
 * along, where the least movement would turn every joint of a chain a little. Those in a loop of parts have to give, and
 * are left to the solver, as is all of it when it can't hold that way.
 */
function keepJoints(data: AssemblyData, was: Stands) {
  const failures = new Map<string, string>(), live = liveMates(data, failures);
  if (live.every((m) => was.by.get(m.id) === goesBy(m))) return;
  livePlaces(data, new Map());
  const bodies = solverBodies(data), mates = [...groupMates(data), ...live], relations = liveRelations(data, live, new Map()).filter((r) => r.phase !== undefined).map(toSolverRelation);
  const parts = data.instances.flatMap((i): MechanismPart[] => { const part = partOf(i); return part ? [{ id: i.id, name: '', part, pose: i.pose, fixed: i.fixed }] : []; });
  const loops = loopedWith(bodies, mates, relations, mechanismOf(parts, mates, relations).open);
  // A connector whose X points elsewhere now has another zero, so its angle says nothing of how it stood.
  const same = (m: SolverMate) => { const x = was.x.get(m.id); return !!x && dot(x[0], m.fa.x) > 0.7 && dot(x[1], m.fb.x) > 0.7; };
  const held = mates.map((m) => { const at = loops.has(m.id) || !same(m) ? undefined : was.joints.get(m.id); return at ? { ...m, hold: { ...at }, ...(at.turn === undefined ? {} : { turned: at.turn }) } : m; });
  const r = solve(bodies, held, { quick: true, whole: true });
  if (!r.failed.length) for (const i of data.instances) i.pose = r.poses.get(i.id) ?? i.pose;
}

/** Puts every part where its mates say, and gives the mates that can't hold and how much can still move. */
function settle(data: AssemblyData, light?: string[], was?: { data: AssemblyData; mate: string }) {
  const failures = new Map<string, string>();
  let mates = liveMates(data, failures);
  livePlaces(data, failures);
  const relations = liveRelations(data, mates, failures);
  if (relations.some((r) => r.loose && r.phase !== undefined)) recouple(data, relations.filter((r) => r.phase !== undefined));
  for (const r of relations) delete r.loose;
  mates = liveMates(data, new Map());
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

/** What the mates would make of an assembly if its parts and the shared variables were these. Only `data` is changed. */
export async function suppose(data: AssemblyData, parts: (i: InstanceData) => PartMesh | undefined, variables: Shared[]) {
  const why = new Map<string, string>(), stood = standsNow(data);
  await freshen([data], variables, why);
  // Standard parts that go by a variable have other sizes then, whose parts aren't among those given.
  const brought = await standardHooks.follow(data, false);
  const kept = [...shapes], told = untold;
  supposed = (i) => parts(i) ?? brought.get(i.tab)?.parts.find((p) => p.body === i.body);
  supposedSubs = data.subs;
  supposedAll = data.instances;
  untold = why;
  try {
    keepJoints(data, stood);
    return { ...settle(data), untold: why, brought, patterns: new Map((data.patterns ?? []).flatMap((p) => { const wrong = p.suppressed ? null : patternProblem(p); return wrong ? [[p.id, wrong] as const] : []; })), names: new Map(data.instances.map((i) => [i.id, instanceName(i)])), gone: data.instances.filter((i) => !partOf(i)).map((i) => i.id) };
  } finally {
    supposed = null;
    supposedAll = undefined;
    untold = told;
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
export function keepPoses(from: ReadonlyMap<string, Pose>, to: ReadonlyMap<string, Pose>, turned: ReadonlyMap<string, number> = new Map()) {
  if (!changeable()) return;
  for (const i of asm().instances) i.pose = from.get(i.id) ?? i.pose;
  putAt({ poses: to, turned });
}
const putAt = ({ poses, turned }: { poses: ReadonlyMap<string, Pose>; turned: ReadonlyMap<string, number> }) => change((data) => {
  for (const i of data.instances) i.pose = poses.get(i.id) ?? i.pose;
  for (const m of data.mates) m.turned = turned.get(m.id) ?? m.turned;
});

export const posesNow = () => new Map(asm().instances.map((i) => [i.id, i.pose]));

/** Where the mates put the parts from a start that needn't hold them, without changing anything. The joints in `at` are kept there. */
export function heldPoses(start: ReadonlyMap<string, Pose>, at?: ReadonlyMap<string, JointValue>): Map<string, Pose> {
  const mates = dragMates().map((m) => { const hold = at?.get(m.id); return hold ? { ...m, hold, ...(hold.turn === undefined ? {} : { turned: hold.turn }) } : m; });
  return solve(solverBodies(asm()).map((b) => ({ ...b, pose: start.get(b.id) ?? b.pose })), mates, { relations: dragRelations(), quick: true }).poses;
}
/** The mates that what a mechanism leaves open may have to move, as in a loop. The rest move just as its joints say. */
export const inLoops = (m: Mechanism) => loopedWith(solverBodies(asm()), dragMates(), dragRelations(), m.open);

/** The assembly as links and joints, as it stands: what animations, the URDF export and the simulator work from. Copies are only worth it where their parts count. */
export function mechanism(at: ReadonlyMap<string, Pose> = posesNow(), withCopies = true): Mechanism {
  const now = asm(), failures = mateFailures();
  const data = { ...now, instances: now.instances.map((i) => ({ ...i, pose: at.get(i.id) ?? i.pose })) };
  const parts = data.instances.flatMap((i): MechanismPart[] => { const part = partOf(i); return part ? [{ id: i.id, name: i.name ?? part.label, part, pose: i.pose, fixed: i.fixed }] : []; });
  const made = withCopies ? derivedCopies(data, partOf).map((c) => ({ id: c.id, of: c.of.id, pose: c.pose, by: c.by, place: `${c.from}.${c.nth}` })) : [];
  const relations = dragRelations(), mates = dragMates();
  const turned = unwound(solverBodies(data), mates, coupling(), new Map(data.instances.map((i) => [i.id, i.pose])));
  return mechanismOf(parts, mates.map((m) => ({ ...m, turned: turned.get(m.id) })), relations, made);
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
  baked = bakeParts(items, baked);
  bakedItems = items;
  setMesh(baked.mesh);
  lightSelection();
}

/** What a mesh was made of, if it's an assembly's: its parts in order, each where it stands, with the number of its first face. */
export const madeOf = (m: unknown) => (baked && baked.mesh === m ? bakedItems.map((x, i) => ({ ...x, first: baked!.faceBase[i] })) : null);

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

/** A copy as an instance standing where it does. It's only to look at: the copy itself goes by what it's of. */
const asInstance = (c: ReturnType<typeof copies>[number]): InstanceData => ({ ...c.of, id: c.id, pose: c.pose });
export const copyById = (id: string) => copies().find((c) => c.id === id);
/** An instance, or a copy as one. */
export const standingById = (id: string): InstanceData | undefined => { const i = instanceById(id), c = i ? undefined : copyById(id); return i ?? (c && asInstance(c)); };
/** Everything on show, copies too, with its part. */
export const standing = () => [...asm().instances.filter((i) => !i.hidden), ...copies().map(asInstance)].flatMap((instance) => { const part = partOf(instance); return part ? [{ instance, part }] : []; });
/** What a picked face or edge belongs to, if it's a copy's too. */
export function standingOf(hit: { kind: string; id: number } | null) {
  const own = ownerOfHit(hit);
  if (own || !hit || !baked || (hit.kind !== 'face' && hit.kind !== 'edge')) return own;
  const bases = hit.kind === 'face' ? baked.faceBase : baked.edgeBase, at = ownerOf(bases, hit.id), instance = at < 0 ? undefined : standingById(bakedIds[at]), part = instance && partOf(instance);
  return instance && part ? { instance, part, local: hit.id - bases[at] } : null;
}

/** The faces of these instances, by the mesh's numbers. */
export const facesOf = (ids: string[]): number[] => (baked ? ids.flatMap((id) => { const at = bakedIds.indexOf(id); return at >= 0 ? [...baked!.mesh.parts[at].faces] : []; }) : []);
/** The faces on show of a Part Studio's parts whose names are asked for, by the mesh's numbers: on every instance and every copy. */
export function facesMadeIn(tab: string, wanted: (name: string) => boolean): number[] {
  const parts = new Set(knownStudio(tab)?.parts);
  return baked ? bakedItems.flatMap((x, i) => (parts.has(x.part) ? x.part.faces.flatMap((f, k) => (wanted(f.name) ? [baked!.faceBase[i] + k] : [])) : [])) : [];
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

const WAIT = 'The assembly is still reading its parts.';
/** Whether the assembly can be changed now, or it says why not. What would be changed meanwhile would be lost. */
export function changeable(): boolean {
  if (here && !reading()) return true;
  toast(unreadable() ?? WAIT);
  return false;
}
let onceRead: Promise<unknown> = Promise.resolve();
/** The tab of the assembly that's open, or '' while none is there. Anything that waits looks whether it's still the one. */
export const openAssembly = () => here;
export const LEFT = 'Another tab was opened before that was done, so nothing changed.';
/** Waits until the open assembly is there and its parts have been read. */
export const assemblyRead = async () => { while (reading()) { await onceRead; await Promise.resolve(); } };

/** A change to the assembly with its own undo step. */
export function change(edit: (data: AssemblyData) => void, light?: string[]) {
  if (!changeable()) return;
  motionHooks.settle();
  const before = snapshot();
  const data: AssemblyData = JSON.parse(before);
  edit(data);
  resolve(data, light);
  publish(data);
  rebake();
  commit(before);
}

/** The same for parts that are put in, which are then said if they run into something. False if it can't be changed now. */
export function changeAdding(edit: (data: AssemblyData) => void): boolean {
  if (!changeable()) return false;
  const before = snapshot();
  change(edit);
  sayNew(before);
  return true;
}

/** Keeps what has to hold in the open assembly, as one step to undo. */
export const changeChecks = (list: AssemblyData['checks']) => change((data) => { if (list?.length) data.checks = list; else delete data.checks; });

function showSaved(text: string) {
  const data = bringUp(parseAssembly(text), sourceOf, tabName);
  resolve(data);
  publish(data);
  const ids = new Set(data.instances.map((i) => i.id));
  setSelectedInstances(selectedInstances().filter((id) => ids.has(id)));
  rebake();
  save();
}

/** Goes a step back or forward. Shared variables go with the step that changed them, as in a Part Studio. */
async function takeStep(from: UndoStep[], to: UndoStep[]) {
  if (reading()) return void changeable();
  motionHooks.settle();
  if (!from.length || mateDraft() || extraDraft()) return;
  const step = from.pop()!, tab = here, now: UndoStep = { text: snapshot() };
  to.push(now);
  setAsmCanUndo(stack().undo.length > 0);
  setAsmCanRedo(stack().redo.length > 0);
  const { shared } = step;
  if (shared?.every(isAside)) now.shared = (await returnShared(shared)) ?? undefined;
  else if (shared) {
    await whileReading(false, async () => {
      goingTo = step;
      try {
        now.shared = (await returnShared(shared)) ?? undefined;
      } finally {
        goingTo = null;
      }
      const data = bringUp(parseAssembly(step.text), sourceOf, tabName);
      await loadAll(data, false);
      await freshenAll(data, tab);
      step.text = JSON.stringify(data);
    });
    // Left meanwhile, it's as the step has it all the same, and its parts are put where they go when it's opened.
    if (tab !== here) return storage.set(assemblyKey(tab), step.text);
  } else if (step.text.includes('"wants"')) {
    // A variable was changed from another tab since.
    const data = bringUp(parseAssembly(step.text), sourceOf, tabName);
    if (data.instances.some(nextSize)) await whileReading(false, async () => { await standardHooks.follow(data, true); step.text = JSON.stringify(data); });
    if (tab !== here) return storage.set(assemblyKey(tab), step.text);
  }
  showSaved(step.text);
}
/** An exploded view's dialog has steps back and forward of its own, which src/assembly/exploding.ts fills in. */
export const explodeHooks = { opened: () => {}, undo: () => {}, redo: () => {} };
export const asmUndo = () => (extraDraft()?.kind === 'explode' ? explodeHooks.undo() : takeStep(stack().undo, stack().redo));
export const asmRedo = () => (extraDraft()?.kind === 'explode' ? explodeHooks.redo() : takeStep(stack().redo, stack().undo));

let giveUp: (() => void) | null = null;

/** Reads the parts of an assembly. False if it was given up, which nothing but opening one can be. */
async function loadAll(data: AssemblyData, opening: boolean): Promise<boolean> {
  const wanted = [...new Set(data.instances.map((i) => i.tab))].filter((t) => tabById(t));
  let left = false;
  const leaving = opening ? new Promise<void>((done) => { giveUp = () => { left = true; done(); }; }) : null;
  // Several are read side by side. The first one still being read is the one that's named.
  const missing = new Set(wanted);
  let next = 0;
  const say = () => { const [tab] = missing; if (tab && !left) setReading({ what: tabById(tab)?.name ?? '', tab, done: wanted.length - missing.size, of: wanted.length, opening }); };
  const lane = async () => {
    try {
      while (next < wanted.length && !left) {
        const tab = wanted[next++], read = loadStudio(tab, tabDocumentText(tab));
        await (leaving ? Promise.race([read, leaving]) : read);
        missing.delete(tab);
        say();
      }
    } catch (e) {
      // The others stop too, and say nothing more once it's been told.
      left = true;
      throw e;
    }
  };
  say();
  await Promise.all(Array.from({ length: enginesAtMost() }, lane));
  return !left;
}

/** Runs something that reads parts, with the assembly not to be changed until it's over. */
async function whileReading<T>(opening: boolean, run: () => Promise<T>): Promise<T> {
  let done = () => {};
  onceRead = new Promise<void>((r) => { done = r; });
  setReading({ what: '', done: 0, of: 0, opening });
  try {
    return await run();
  } finally {
    giveUp = null;
    setReading(null);
    done();
  }
}

/**
 * Coming to an assembly reads any Part Studio that changed, so its instances and connectors follow. Until they're all
 * read there's no assembly open. False if it was left before that.
 */
async function enterAssembly(tab: string): Promise<boolean> {
  const text = storage.get(assemblyKey(tab)), data = parseAssembly(text);
  setEntered(false);
  here = '';
  bakedIds = [];
  setAsm(emptyAssembly());
  setCopies([]);
  setMateFailures(new Map());
  setAsmFreedom(0);
  setAsmCanUndo(false);
  setAsmCanRedo(false);
  setSelectedInstances([]);
  setSelectedMate(null);
  setMateDraft(null);
  setInsertOpen(false);
  setUnreadable(null);
  try {
    return await whileReading(true, async () => {
      if (text && !readable(text)) throw new Error('It was saved by another version of the app, or its text is damaged.');
      bringUp(data, (t) => (t === tab ? null : sourceOf(t)), tabName);
      const stood = standsNow(data);
      if (!(await loadAll(data, true))) return false;
      await freshenAll(data, tab);
      here = tab;
      keepJoints(data, stood);
      resolve(data);
      publish(data);
      setEntered(true);
      const s = stack();
      setAsmCanUndo(s.undo.length > 0);
      setAsmCanRedo(s.redo.length > 0);
      rebake();
      writeFollowing(assemblyKey(tab), JSON.stringify(asm()));
      const was = leftAs.get(tab);
      if (was) changeHooks.followed(was, sideOf(data));
      return true;
    });
  } catch (e) {
    here = '';
    setAsm(emptyAssembly());
    setUnreadable(`This assembly couldn’t be opened, and is kept as it was. ${(e as Error).message}`);
    setEntered(true);
    return true;
  }
}

function leaveAssembly() {
  setEntered(false);
  motionHooks.settle();
  if (mateDraft()) cancelMate();
  if (extraDraft()) cancelExtra();
  setShownExplode(null);
  save();
  if (here && asm().instances.length) {
    leftAs.delete(here);
    leftAs.set(here, sideOf(asm()));
    if (leftAs.size > LEFT_KEPT) leftAs.delete([...leftAs.keys()][0]);
  }
  setSelectedInstances([]);
  setSelectedMate(null);
  setInsertOpen(false);
  setHoverText('');
  setDoc('failed', null);
  setUnreadable(null);
  here = '';
}

/** Told what an assembly was before its parts changed under it and what it is now, for saying what that did. */
export const changeHooks = { followed: (_was: Side, _now: Side) => {} };
/** An assembly with the parts it's made of as they are now, to be held against another. They're never changed, only replaced. */
export const sideOf = (data: AssemblyData): Side => ({
  data: JSON.parse(JSON.stringify(data)), names: new Map(data.instances.map((i) => [i.id, instanceName(i)])), untold: new Map(untold),
  studios: new Map([...new Set(data.instances.map((i) => i.tab))].flatMap((t) => { const s = tabById(t) && knownStudio(t); return s ? [[t, s] as const] : []; })),
});
/** How the last assemblies were left, as their parts may be changed before they're opened again. */
const leftAs = new Map<string, Side>();
const LEFT_KEPT = 3;

/** A shared variable changed with this assembly open: its parts are read again, and it's a step to undo here. */
async function followShared(undoing: SharedOp[]) {
  // Folders move nothing here.
  if (undoing.every(isAside)) return commit(snapshot(), undoing);
  motionHooks.settle();
  const before = snapshot(), tab = here, was = sideOf(asm());
  const data: AssemblyData = JSON.parse(before), stood = standsNow(data);
  await whileReading(false, async () => {
    await loadAll(data, false);
    await freshenAll(data, tab);
  });
  if (tab !== here) return;
  keepJoints(data, stood);
  resolve(data);
  publish(data);
  rebake();
  commit(before, undoing);
  changeHooks.followed(was, sideOf(data));
}

assemblyHooks.midway = () => (reading() ? WAIT : unreadable() ? unreadable() : mateDraft() || extraDraft() ? 'Close the open dialog first.' : motionHooks.simulating() ? 'Close the simulator first.' : null);
assemblyHooks.follow = followShared;
assemblyHooks.enter = enterAssembly;
assemblyHooks.giveUp = () => giveUp?.();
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

/** What Insert's list is open for instead: another part in place of this one, or of every one like it. */
export const [replacing, setReplacing] = createSignal<{ id: string; all: boolean } | null>(null);
export async function openInsert(instead: unknown = null) {
  if (!changeable()) return;
  setReplacing(typeof instead === 'string' ? { id: instead, all: false } : null);
  if (mateDraft()) cancelMate();
  setInsertingStandard(null);
  setInsertOpen(true);
  setInsertRows(null);
  const rows: InsertRow[] = [];
  // Each Part Studio shows as soon as it's read, so a slow one doesn't hold up the rest.
  for (const t of tabs().filter((x) => x.kind === 'part-studio' && !standardOf(x.id))) {
    const studio = await loadStudio(t.id, tabDocumentText(t.id));
    if (!insertOpen()) return;
    rows.push({ tab: t.id, name: t.name, parts: studio.parts.map((p) => ({ body: p.body, label: p.label })), error: studio.error });
    setInsertRows([...rows]);
  }
  if (!replacing()) for (const t of tabs().filter((x) => x.kind === 'assembly' && x.id !== here)) {
    const n = sourceOf(t.id)?.instances.length ?? 0;
    rows.push({ tab: t.id, name: t.name, assembly: true, parts: [], error: wouldLoop(t.id, here) ? 'This assembly is in it, so it can’t go in here.' : n ? undefined : 'No parts yet' });
  }
  setInsertRows(rows);
}

/** Puts another assembly in as a subassembly, where its origin is on this one's, or a little way off if it's there already. */
export async function insertAssembly(tab: string): Promise<string | null> {
  if (!changeable()) return WAIT;
  const name = tabById(tab)?.name, source = sourceOf(tab), into = here;
  if (wouldLoop(tab, here)) return tab === here ? 'An assembly can’t go into itself.' : `This assembly is in ${name}, so ${name} can’t go in here.`;
  if (!source?.instances.length) return `${name} has no parts yet.`;
  await whileReading(false, () => loadAll(source, false));
  if (into !== here) return LEFT;
  let id = '';
  change((data) => {
    const used = new Set((data.subs ?? []).filter((s) => s.tab === tab && !isInner(s.id)).map((s) => s.number));
    let number = 1;
    while (used.has(number)) number++;
    let size = 0;
    if (used.size) for (const i of source.instances) size = Math.max(size, partOf(i)?.size ?? 0);
    id = `i${data.next++}`;
    (data.subs ??= []).push({ id, tab, number, name: null, locked: false, at: { p: [used.size * size * 2, 0, 0], q: [...IDENTITY.q] } });
    bringUp(data, sourceOf, tabName);
  });
  selectSub(id);
  return null;
}

/** What's about to be put in: a Part Studio's part, all of its parts, or an assembly, with its parts where they are in it. */
export interface Loose { tab: string; body: string | null; assembly: boolean; name: string; items: { /** The part's name for itself, or its id in the assembly. */ key: string; part: PartMesh; pose: Pose }[]; /** For one that knows itself where it goes and how it's put in, as a standard part does. */ own?: OwnWay }
/** Reads it, or says why it can't go in. */
export async function readLoose(tab: string, body: string | null, assembly: boolean): Promise<Loose | string> {
  const into = here, name = tabById(tab)?.name ?? '';
  if (!changeable()) return WAIT;
  if (assembly) {
    const source = sourceOf(tab);
    if (wouldLoop(tab, here)) return tab === here ? 'An assembly can’t go into itself.' : `This assembly is in ${name}, so ${name} can’t go in here.`;
    if (!source?.instances.length) return `${name} has no parts yet.`;
    await whileReading(false, () => loadAll(source, false));
    if (into !== here) return LEFT;
    const seen = source.instances.some((i) => !i.hidden && partOf(i));
    const items = source.instances.flatMap((i) => { const part = i.hidden && seen ? undefined : partOf(i); return part ? [{ key: i.id, part, pose: i.pose }] : []; });
    return items.length ? { tab, body: null, assembly, name, items } : `None of the parts in ${name} could be read.`;
  }
  const studio = await loadStudio(tab, tabDocumentText(tab));
  if (into !== here) return LEFT;
  const parts = studio.parts.filter((p) => body === null || p.body === body);
  if (!parts.length) return 'There are no parts in it.';
  return { tab, body, assembly, name: body === null ? name : parts[0].label, items: parts.map((part) => ({ key: part.body, part, pose: IDENTITY })) };
}

/** The mate it gets there: `key` says which of its parts it holds, and `z` how far off along the second connector. */
export interface Fastening { key: string; ca: ConnectorRef; b: string; cb: ConnectorRef; flip: boolean; quarter: number; z: number }
export function fastenTo(data: AssemblyData, a: string, { ca, b, cb, flip, quarter, z }: Fastening) {
  data.mates.push({ id: `m${data.next++}`, name: firstFreeMateName(data, 'fastened'), type: 'fastened', a, b, ca, cb, flip, quarter, ...(z ? { offset: { z } } : {}), suppressed: false });
}
/** Puts it down at `at`, as one step to undo, with a fastened mate if one's asked for, and selects it. False if it couldn't be. */
export function putDown(what: Loose, at: Pose, fasten: Fastening | null, also?: (data: AssemblyData, ids: string[]) => void): boolean {
  if (!changeable()) return false;
  const ids = new Map<string, string>(), pose = (): Pose => ({ p: [...at.p], q: [...at.q] });
  const free = (used: Set<number>) => { let n = 1; while (used.has(n)) n++; return n; };
  let sub = '';
  const before = snapshot();
  change((data) => {
    if (what.assembly) {
      const number = free(new Set((data.subs ?? []).filter((s) => s.tab === what.tab && !isInner(s.id)).map((s) => s.number)));
      sub = `i${data.next++}`;
      (data.subs ??= []).push({ id: sub, tab: what.tab, number, name: null, locked: false, at: pose() });
      bringUp(data, sourceOf, tabName);
      for (const { key } of what.items) ids.set(key, `${sub}/${key}`);
    } else for (const { key } of what.items) {
      const number = free(new Set(data.instances.filter((i) => i.tab === what.tab && i.body === key).map((i) => i.number)));
      const id = `i${data.next++}`;
      ids.set(key, id);
      data.instances.push({ id, tab: what.tab, body: key, number, name: null, pose: pose(), fixed: false, hidden: false });
    }
    const a = fasten && ids.get(fasten.key);
    if (a) fastenTo(data, a, fasten);
    also?.(data, [...ids.values()]);
  });
  sayMoved(before);
  if (sub) selectSub(sub);
  else selectInstances([...ids.values()]);
  return true;
}

/** Selects all of a subassembly's parts. */
export const selectSub = (id: string) => selectInstances(partsUnder(asm(), id).map((i) => i.id));
/** The subassembly that's selected, if it's all of one and nothing else. */
export const selectedSub = () => {
  const ids = selectedInstances(), top = ids.length ? topOf(ids[0]) : null;
  return top && ids.every((id) => isUnder(id, top)) && ids.length === partsUnder(asm(), top).length ? subById(top) : undefined;
};
const anchorsOf = (s: SubData) => { const source = sourceOf(s.tab), there = partsUnder(asm(), s.id).map((i) => i.id); const of = source ? anchors(source, s).filter((id) => there.includes(id)) : []; return of.length ? of : there.slice(0, 1); };
export const subFixed = (s: SubData) => { const of = anchorsOf(s); return of.length > 0 && of.every((id) => instanceById(id)?.fixed); };
/** Several changes to a subassembly as one step. Fixing it fixes what it has fixed itself, and the rest still moves unless it's locked. */
export function editSub(id: string, to: { name?: string; fixed?: boolean; hidden?: boolean; locked?: boolean }) {
  const s = subById(id);
  if (!s) return;
  const of = anchorsOf(s);
  change((data) => {
    const x = data.subs!.find((y) => y.id === id)!;
    if (to.name !== undefined) x.name = to.name.trim() || null;
    if (to.hidden !== undefined) for (const i of partsUnder(data, id)) i.hidden = to.hidden;
    if (to.fixed !== undefined) for (const i of partsUnder(data, id)) i.fixed = to.fixed && of.includes(i.id);
    if (to.locked !== undefined) x.locked = to.locked;
    if (to.locked !== undefined || to.name !== undefined) bringUp(data, sourceOf, tabName);
  });
}

/**
 * Puts a part in, or all of a Part Studio's. It lands where it is in the Part Studio, and another of the same part lands
 * a little way off so you can see it. As in Onshape, nothing is fixed until you fix it.
 */
export async function insertParts(tab: string, body: string | null): Promise<string | null> {
  const into = here, studio = await loadStudio(tab, tabDocumentText(tab));
  if (into !== here) return LEFT;
  const parts = studio.parts.filter((p) => body === null || p.body === body);
  if (!parts.length) return 'There are no parts in it.';
  if (!changeable()) return WAIT;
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
  return null;
}

// Copies

/** What Ctrl C took: parts as they were, with the mates and groups that are between them alone, and whole subassemblies. */
interface Taken { from: string; parts: InstanceData[]; mates: MateData[]; groups: GroupData[]; subs: SubData[]; /** Those subassemblies' mates that have limits of their own here. */ limited: MateData[]; /** How far they reach along X, in all. */ width: number }
let taken: Taken | null = null;
/** How often what was taken has been pasted, so that each lands beside the one before. */
let pasted = 0;

function take(ids: string[]): Taken {
  const data = asm();
  // A subassembly goes as one when all of it is selected, and otherwise the parts of it do by themselves.
  const subs = (data.subs ?? []).filter((s) => !isInner(s.id) && partsUnder(data, s.id).length && partsUnder(data, s.id).every((i) => ids.includes(i.id)));
  const parts = data.instances.filter((i) => ids.includes(i.id) && !subs.some((s) => isUnder(i.id, s.id)));
  const has = new Set(parts.map((i) => i.id));
  let low = Infinity, high = -Infinity;
  for (const i of data.instances) {
    const part = ids.includes(i.id) ? partOf(i) : undefined;
    if (!part) continue;
    // Where X of the assembly runs in the part, for the nearest and furthest corner of the box round it.
    const [x, y, z, w] = i.pose.q, along = [1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)];
    low = Math.min(low, along.reduce((sum, c, k) => sum + Math.min(c * part.min[k], c * part.max[k]), i.pose.p[0]));
    high = Math.max(high, along.reduce((sum, c, k) => sum + Math.max(c * part.min[k], c * part.max[k]), i.pose.p[0]));
  }
  return JSON.parse(JSON.stringify({
    from: here, parts, subs, limited: data.mates.filter((m) => m.ownLimits && subs.some((s) => isUnder(m.id, s.id))), width: high > low ? high - low : 0,
    mates: data.mates.filter((m) => !isInner(m.id) && has.has(m.a) && has.has(m.b)),
    groups: (data.groups ?? []).filter((g) => !isInner(g.id) && Object.keys(g.poses).every((id) => has.has(id))),
  }));
}

/** Puts in another of each, to the side of the ones they're from, as one step to undo, and selects them. */
async function putIn(t: Taken, nth: number): Promise<string | null> {
  if (!changeable()) return WAIT;
  if (mateDraft() || extraDraft()) return 'Finish or cancel the open dialog first.';
  const into = here;
  for (const x of [...t.parts, ...t.subs]) if (!tabById(x.tab)) return 'The tab it’s from has been deleted.';
  for (const s of t.subs) if (wouldLoop(s.tab, here)) return `This assembly is in ${tabById(s.tab)!.name}, so ${tabById(s.tab)!.name} can’t go in here.`;
  await whileReading(false, async () => {
    for (const tab of new Set(t.parts.map((i) => i.tab))) await loadStudio(tab, tabDocumentText(tab));
    for (const s of t.subs) { const source = sourceOf(s.tab); if (source) await loadAll(source, false); }
  });
  if (into !== here) return LEFT;
  if (t.parts.some((i) => !partOf(i))) return 'That part isn’t in its Part Studio any more.';
  const off = t.width * 1.15 * nth;
  const added: string[] = [], tops: string[] = [];
  change((data) => {
    const now = new Map<string, string>();
    const free = (used: number[]) => { let n = 1; while (used.includes(n)) n++; return n; };
    for (const i of t.parts) {
      const id = `i${data.next++}`;
      now.set(i.id, id);
      added.push(id);
      const { p, q } = i.pose;
      data.instances.push({ id, tab: i.tab, body: i.body, number: free(data.instances.filter((x) => x.tab === i.tab && x.body === i.body).map((x) => x.number)), name: null, pose: { p: [p[0] + off, p[1], p[2]], q: [...q] }, fixed: false, hidden: false });
    }
    for (const m of t.mates) data.mates.push({ ...m, id: `m${data.next++}`, name: firstFreeMateName(data, m.type), a: now.get(m.a)!, b: now.get(m.b)! });
    for (const g of t.groups) {
      const list = (data.groups ??= []);
      const poses = Object.fromEntries(Object.entries(g.poses).map(([id, pose]) => [now.get(id)!, { p: [pose.p[0] + off, pose.p[1], pose.p[2]] as [number, number, number], q: pose.q }]));
      list.push({ ...g, id: `g${data.next++}`, name: nextName(list, 'Group'), poses });
    }
    for (const s of t.subs) {
      const id = `i${data.next++}`;
      tops.push(id);
      (data.subs ??= []).push({ id, tab: s.tab, number: free(data.subs.filter((x) => x.tab === s.tab && !isInner(x.id)).map((x) => x.number)), name: null, locked: s.locked, at: { p: [s.at.p[0] + off, s.at.p[1], s.at.p[2]], q: [...s.at.q] } });
    }
    if (tops.length) bringUp(data, sourceOf, tabName);
    for (const m of t.limited) {
      const n = t.subs.findIndex((s) => isUnder(m.id, s.id)), id = tops[n] + m.id.slice(t.subs[n].id.length);
      data.mates = data.mates.map((x) => (x.id === id ? withLimits(x, m) : x));
    }
  });
  selectInstances([...added, ...tops.flatMap((s) => partsUnder(asm(), s).map((i) => i.id))]);
  return null;
}

/** Another of each of these parts, right away. */
export const insertAnother = (ids: string[]) => putIn(take(ids), 1);
export function copyInstances(ids: string[]) {
  if (!ids.length) return false;
  taken = take(ids);
  pasted = 0;
  return true;
}
export const canPaste = () => !!taken;
export async function pasteInstances(): Promise<string | null> {
  if (!taken) return null;
  // In the assembly they're from the first goes beside them. In another there's nothing there yet.
  const problem = await putIn(taken, taken.from === here ? pasted + 1 : pasted);
  if (!problem) pasted++;
  return problem;
}

// Instances

export const setFixed = (id: string, fixed: boolean) => change((data) => {
  const i = data.instances.find((x) => x.id === id);
  if (i) i.fixed = fixed;
});
/** Shows every part that's hidden, or hides all but these, as one step. */
export const showAll = () => change((data) => { for (const i of data.instances) i.hidden = false; });
export const showOnly = (ids: string[]) => change((data) => { for (const i of data.instances) i.hidden = !ids.includes(i.id); });
export function setHidden(id: string, hidden: boolean) {
  const hide = (data: AssemblyData) => {
    const i = data.instances.find((x) => x.id === id);
    if (i) i.hidden = hidden;
  };
  const mate = mateDraft(), extra = extraDraft();
  if (!mate && !extra) return change(hide);
  if (!changeable()) return;
  // A dialog builds on the assembly as it was before it, so it has to be hidden or shown there too, or the next click in
  // the dialog would bring it back. It's part of the dialog's step then, and stays with Cancel.
  const inText = (text: string) => { const data: AssemblyData = JSON.parse(text); hide(data); return JSON.stringify(data); };
  if (mate) setMateDraft({ ...mate, before: inText(mate.before) });
  if (extra) setExtraDraft({ ...extra, before: inText(extra.before) });
  const data: AssemblyData = JSON.parse(snapshot());
  hide(data);
  publish(data);
  rebake();
}
/** Several changes to an instance as one step: what's given changes, and what's mated to it follows if it can. */
export const editInstance = (id: string, to: { name?: string; fixed?: boolean; hidden?: boolean; position?: [number, number, number] }) => void ((to.name === undefined || !notHere(id)) && change((data) => {
  const i = data.instances.find((x) => x.id === id);
  if (!i) return;
  if (to.name !== undefined) i.name = to.name.trim() || null;
  if (to.fixed !== undefined) i.fixed = to.fixed;
  if (to.hidden !== undefined) i.hidden = to.hidden;
  if (to.position) i.pose = { ...i.pose, p: to.position };
}, to.position && asm().instances.filter((i) => i.id !== id).map((i) => i.id)));
export const renameInstance = (id: string, name: string) => !notHere(id) && change((data) => {
  const i = data.instances.find((x) => x.id === id);
  if (i) i.name = name.trim() || null;
});

/** Deletes instances, and the mates they were in, which can't work without them. A part of a subassembly goes with all of it. */
export function deleteInstances(given: string[]) {
  if (!given.length) return;
  const tops = new Set(given.map(topOf).filter((x) => x !== null)), under = (id: string) => tops.has(topOf(id) ?? '');
  const ids = [...new Set([...given, ...asm().instances.filter((i) => under(i.id)).map((i) => i.id)])];
  const lost = asm().mates.filter((m) => ids.includes(m.a) || ids.includes(m.b)).map((m) => m.id), gone = lost.filter((id) => !under(id)).length;
  const left = (g: GroupData) => ({ ...g, poses: Object.fromEntries(Object.entries(g.poses).filter(([id]) => !ids.includes(id))) });
  change((data) => {
    data.instances = data.instances.filter((i) => !ids.includes(i.id));
    data.mates = data.mates.filter((m) => !ids.includes(m.a) && !ids.includes(m.b));
    data.relations = data.relations?.filter((r) => !lost.includes(r.first) && !lost.includes(r.second));
    data.groups = data.groups?.map(left).filter((g) => Object.keys(g.poses).length > 1);
    data.subs = data.subs?.filter((s) => !tops.has(s.id) && !under(s.id));
    if (!data.subs?.length) delete data.subs;
    // Patterns, replicates and explode steps let go of them, and go if nothing's left.
    data.patterns = data.patterns?.map((p) => ({ ...p, of: p.of.filter((x) => !ids.includes(x)) })).filter((p) => p.of.length && (typeof p.axis === 'string' || !ids.includes(p.axis.instance)));
    data.replicates = data.replicates?.map((r) => ({ ...r, of: r.of.filter((x) => !ids.includes(x)) })).filter((r) => r.of.length && !ids.includes(r.target));
    data.explodes = data.explodes?.map((e) => ({ ...e, steps: e.steps.map((st) => ({ ...st, instances: st.instances.filter((x) => !ids.includes(x)) })).filter((st) => st.instances.length) }));
  });
  selectInstances([]);
  if (gone) toast(`Its ${gone === 1 ? 'mate went' : `${gone} mates went`} with it. ${keysOr('undo', 'Undo')} brings them back.`);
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

let loopsOf: { of: string; meshes: (PartMesh | undefined)[]; ties: SolverRelation[] } | null = null;
/** Those, and what a loop of parts couples along with them, which holds by itself but tells which whole turn each is in. */
function coupling(): SolverRelation[] {
  const relations = dragRelations();
  if (!relations.length) return relations;
  // It's the same wherever the parts are, so it's only worked out again when they or what joins them change.
  const data = asm(), of = JSON.stringify([data.instances.map((i) => [i.id, i.fixed]), data.mates.map((m) => ({ ...m, turned: 0 })), relations, data.groups?.map((g) => [Object.keys(g.poses), g.suppressed]), [...mateFailures().keys()]]), meshes = data.instances.map(partOf);
  if (loopsOf?.of !== of || !loopsOf.meshes.every((m, i) => m === meshes[i])) {
    const parts = data.instances.flatMap((i, n): MechanismPart[] => (meshes[n] ? [{ id: i.id, name: '', part: meshes[n]!, pose: i.pose, fixed: i.fixed }] : []));
    loopsOf = { of, meshes, ties: loopTies(mechanismOf(parts, dragMates(), relations), relations, 'The loop of parts') };
  }
  return [...relations, ...loopsOf.ties];
}

export function isDraggable(id: string) {
  const i = instanceById(id);
  return !!i && !i.fixed && !!partOf(i) && !motionHooks.simulating() && !reading();
}

/** One step of a drag. It moves whatever the mates allow, and it doesn't count as a change until the drag ends. */
export function applyDrag(goal: DragGoal) {
  if (motionHooks.simulating() || reading()) return false;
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

/** Where each mate that moves in one direction or about one axis is now, by its limits' names. With relations a turn counts on past a full one, and otherwise it's told within the mate's limits if it's in them. */
export function jointValues(poses = posesNow(), last?: ReadonlyMap<string, number>): Map<string, JointValue> {
  const out = new Map<string, JointValue>();
  const turned = unwound(solverBodies(asm()), dragMates().map((m) => (last?.has(m.id) ? { ...m, turned: last.get(m.id) } : m)), coupling(), poses);
  for (const m of asm().mates) {
    const takes = MATE_LIMITS[m.type];
    if (!takes || m.suppressed || mateFailures().has(m.id) || !poses.has(m.a) || !poses.has(m.b)) continue;
    const mate = toSolverMate(m), now = jointValue(mate, poses);
    out.set(m.id, Object.fromEntries(takes.map((k) => [k, k === 'turn' ? turned.get(m.id) ?? turnedBy({ ...mate, turned: undefined }, poses) : now[k]])));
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

/** Where the parts are, and how far the joints that relations reach have turned, counting whole turns. */
export interface Places { poses: Map<string, Pose>; turned: Map<string, number> }
/** Puts the parts of `data` there. */
function putPlaces(data: AssemblyData, at: Places) {
  for (const i of data.instances) i.pose = at.poses.get(i.id) ?? i.pose;
  for (const m of data.mates) m.turned = at.turned.get(m.id);
}
const isCoupled = (relations: SolverRelation[], id: string, k: keyof JointValue) => relations.some((r) => [r.first, r.second].some((j) => j.mate === id && j.key === k));
/** Whether a joint goes by a relation that holds now, so that its turns are told apart. */
export const coupledNow = (id: string, k: keyof JointValue) => isCoupled(coupling(), id, k);

/**
 * Where the parts are with joints at values, or why they can't be there. What relations couple to them goes along, and every
 * other joint stays exactly where it is, but for those the parts tie to these: `along` has them. Nothing is moved.
 * `start` is where they come from, if that's not where they are.
 */
export function jointPoses(to: ReadonlyMap<string, JointValue>, start?: { poses: ReadonlyMap<string, Pose>; turned?: ReadonlyMap<string, number> }): (Places & { along: JointRef[] }) | string {
  const data: AssemblyData = JSON.parse(snapshot());
  if (start) for (const i of data.instances) i.pose = start.poses.get(i.id) ?? i.pose;
  if (start?.turned) for (const m of data.mates) m.turned = start.turned.get(m.id) ?? m.turned;
  // What doesn't hold as it is has no say in it.
  const mates = [...groupMates(data), ...liveMates(data, new Map())].filter((m) => !mateFailures().has(m.id.split(':')[0]));
  const relations = dragRelations(), tied = coupling();
  const follow = followed(data, tied, new Map(to));
  if ('why' in follow) return follow.why;
  const posesOf = () => new Map(data.instances.map((i) => [i.id, i.pose]));
  const from = jointValues(posesOf(), start?.turned);
  for (const m of mates) if (isCoupled(tied, m.id, 'turn')) m.turned = from.get(m.id)?.turn ?? m.turned;
  // From places another ratio had, the joints go to where they agree with each other, and only the way there does without the relations.
  const off = (r: SolverRelation, at: ReadonlyMap<string, JointValue>) => Math.abs((at.get(r.second.mate)?.[r.second.key] ?? 0) - r.phase - r.ratio * (at.get(r.first.mate)?.[r.first.key] ?? 0)) > 1e-3 * Math.max(1, Math.abs(r.ratio));
  const apart = tied.some((r) => off(r, from)), goals = apart ? follow.at : to;
  const at = driveJoints(solverBodies(data), mates, apart ? [] : relations, tied, from, goals, follow.at);
  if ('why' in at) return at.why;
  putPlaces(data, at);
  if (apart) {
    // Relations between joints that none of these reach, but by the parts alone, come to hold once these are there.
    const there = jointValues(posesOf(), new Map(data.mates.flatMap((m) => { const v = goals.get(m.id)?.turn ?? m.turned; return v === undefined ? [] : [[m.id, v] as const]; })));
    if (relations.some((r) => off(r, there))) {
      const rest = drive(solverBodies(data), mates.map((m) => ({ ...m, turned: there.get(m.id)?.turn ?? m.turned })), relations, there, goals, () => false, true);
      if ('why' in rest) return rest.why;
      putPlaces(data, rest);
    }
    for (const m of data.mates) if (isCoupled(tied, m.id, 'turn')) m.turned = goals.get(m.id)?.turn ?? m.turned;
  }
  return { poses: posesOf(), turned: new Map(data.mates.flatMap((m) => (m.turned !== undefined ? [[m.id, m.turned] as const] : []))), along: at.along };
}

/** Moves joints to values, as one change. Gives which others had to go along, or why it can't be done, with nothing changed. */
export function setJoints(to: Map<string, JointValue>): string | { along: JointRef[] } {
  const at = jointPoses(to);
  if (typeof at === 'string') return at;
  change((d) => {
    for (const i of d.instances) i.pose = at.poses.get(i.id)!;
    for (const m of d.mates) m.turned = at.turned.get(m.id);
  });
  return { along: at.along };
}

export const dragSnapshot = () => { if (!motionHooks.simulating()) motionHooks.settle(); return snapshot(); };
export function finishDrag(before: string) {
  if (before === snapshot() || reading()) return;
  publish(asm());
  commit(before);
}

// Mates

export function firstFreeMateName(data: AssemblyData, type: MateType) {
  const names = new Set(data.mates.map((m) => m.name));
  let n = 1;
  while (names.has(`${mateTypeName(type)} ${n}`)) n++;
  return `${mateTypeName(type)} ${n}`;
}

export function startMate(type: MateType) {
  if (!changeable()) return;
  motionHooks.settle();
  if (mateDraft()) cancelMate();
  setInsertOpen(false);
  selectInstances([]);
  const before = snapshot();
  const data = asm();
  setMateDraft({ id: `m${data.next}`, editing: false, name: firstFreeMateName(data, type), type, first: null, second: null, flip: false, quarter: 0, offset: {}, limits: {}, typed: {}, suppressed: false, before, error: null });
}

/** Whether a subassembly's mate can have limits of its own here: one that moves, unless all of the subassembly is kept still. */
export const limitedHere = (m: MateData) => isInner(m.id) && !m.suppressed && !!MATE_LIMITS[m.type];

/** Gives a subassembly's mate the limits it has there again. Gives why it can't be, if so. */
export async function theirLimits(): Promise<string | null> {
  const id = mateDraft()?.id ?? '', s = subById(topOf(id)), source = s && sourceOf(s.tab), there = source?.mates.find((m) => `${s!.id}/${m.id}` === id);
  if (!there) return 'Its assembly was deleted, so there are no other limits to take.';
  // What was typed there may come to something else since that assembly was last open.
  const run = freshen([{ ...emptyAssembly(), mates: [there] }]);
  typing = run.catch(() => {});
  await run;
  if (mateDraft()?.id === id) updateDraft({ limits: there.limits ?? {}, typed: there.typed ?? {}, inner: { own: false } });
  return null;
}

export function editMate(id: string) {
  if (!changeable()) return;
  motionHooks.settle();
  if (mateDraft()) cancelMate();
  const m = asm().mates.find((x) => x.id === id);
  if (!m || (!limitedHere(m) && notHere(id))) return;
  setInsertOpen(false);
  selectInstances([]);
  setMateDraft({ ...(isInner(id) ? { inner: { own: !!m.ownLimits } } : {}), id, editing: true, name: m.name, type: m.type, first: { instance: m.a, connector: m.ca }, second: { instance: m.b, connector: m.cb }, flip: m.flip, quarter: m.quarter, back: m.back, offset: m.offset ?? {}, limits: m.limits ?? {}, typed: m.typed ?? {}, suppressed: m.suppressed, before: snapshot(), error: null });
  previewDraft();
}

/** What goes along with an instance as one, by mates, groups and subassemblies, or null if that has something fixed in it, or `not`. */
function looseSide(data: AssemblyData, id: string, not: string, without = ''): Set<string> | null {
  const out = new Set<string>(), next = [id], mates = data.mates.filter((m) => !m.suppressed && m.id !== without);
  for (let x = next.pop(); x !== undefined; x = next.pop()) {
    if (out.has(x)) continue;
    if (x === not || data.instances.find((i) => i.id === x)?.fixed) return null;
    out.add(x);
    const top = topOf(x);
    next.push(...companions(data, x), ...(top ? partsUnder(data, top).map((i) => i.id) : []), ...mates.flatMap((m) => (m.a === x ? [m.b] : m.b === x ? [m.a] : [])));
  }
  return out;
}

/** Brings a joint that's past its limits back to them by moving what hangs on it, so that no other joint turns. In a loop it's left to the solver. */
function intoLimits(data: AssemblyData, mate: MateData) {
  const limits = jointOf(mate).limits, a = data.instances.find((i) => i.id === mate.a), b = data.instances.find((i) => i.id === mate.b);
  if (!limits || mate.suppressed || mate.type === 'pin-slot' || !a || !b || wrongNumbers(mate) || (data.relations ?? []).some((r) => !r.suppressed && (r.first === mate.id || r.second === mate.id))) return;
  // A hinge on the same axis between the same parts is no loop to speak of, but the solver has to say whether both can hold.
  const side = looseSide(data, a.id, b.id, mate.id) ?? looseSide(data, b.id, a.id, mate.id);
  if (!side) return;
  const m = toSolverMate({ ...mate, turned: undefined }), poses = new Map([a, b].map((i) => [i.id, i.pose])), sign = side.has(a.id) ? 1 : -1;
  const { b: at } = mateFrames(m, poses), now = { ...jointValue(m, poses), turn: turnedBy(m, poses) };
  for (const k of ['turn', 'travel'] as const) {
    const off = limits[k] ? offLimit(k, now[k], limits[k]) : 0;
    if (Math.abs(off) < 1e-6) continue;
    const q = quatAxis(at.z, (-sign * off * Math.PI) / 180);
    for (const i of data.instances) {
      if (!side.has(i.id)) continue;
      i.pose = k === 'turn' ? { p: add(at.o, quatRotate(q, sub(i.pose.p, at.o))), q: quatNormalize(quatMul(q, i.pose.q)) } : { ...i.pose, p: add(i.pose.p, scale(at.z, -sign * off)) };
    }
  }
}

/**
 * Has a new or changed mate hold with every joint outside its own loops of parts staying where it is, if that can be.
 * Otherwise the least movement would turn all the joints of a chain a little.
 */
function settleAround(data: AssemblyData, mate: MateData, light?: string[]) {
  if (mate.suppressed) return;
  const bodies = solverBodies(data), poses = new Map(bodies.map((b) => [b.id, b.pose]));
  const mates = [...groupMates(data), ...liveMates(data, new Map())].filter((m) => m.id === mate.id || !mateFailures().has(m.id.split(':')[0]));
  const relations = dragRelations(), others = relations.filter((r) => r.first.mate !== mate.id && r.second.mate !== mate.id);
  // Fastened mates tie parts into one, and this one still has to.
  const loops = loopedWith(bodies, mates.map((m) => (m.id === mate.id ? { ...m, type: 'revolute' as const } : m)), relations, [mate.id]);
  const held = mates.map((m) => {
    const takes = loops.has(m.id) ? undefined : MATE_LIMITS[m.type], now = takes && jointValue(m, poses);
    return takes ? { ...m, hold: Object.fromEntries(takes.map((k) => [k, k === 'turn' ? turnedBy(m, poses) : now![k]])) } : m;
  });
  const r = solve(bodies, held, { light, relations: others, quick: true, whole: true });
  if (!r.failed.length) for (const i of data.instances) i.pose = r.poses.get(i.id) ?? i.pose;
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
  if (draft.inner && was) {
    const { limits: _, typed: __, ownLimits: ___, ...rest } = was, mate = withLimits({ ...rest, ...typedOf({ type: was.type, typed: Object.fromEntries(Object.entries(was.typed ?? {}).filter(([k]) => !k.startsWith('limits.'))) }) }, { ...jointOf({ type: was.type, limits: draft.limits }), ...typedOf({ type: was.type, typed: draft.typed }) });
    if (!draft.inner.own) delete mate.ownLimits;
    data.mates.splice(place, 0, mate);
    intoLimits(data, mate);
    settleAround(data, mate);
    resolve(data);
    error = mateFailures().get(draft.id) ?? null;
  } else if (draft.first && draft.second) {
    const mate: MateData = { id: draft.id, name: draft.name, type: draft.type, a: draft.first.instance, b: draft.second.instance, ca: draft.first.connector, cb: draft.second.connector, flip: draft.flip, quarter: draft.quarter, ...(draft.back ? { back: true as const } : {}), ...jointOf(draft), ...typedOf(draft), suppressed: draft.suppressed };
    const a = data.instances.find((i) => i.id === mate.a), b = data.instances.find((i) => i.id === mate.b);
    const how = (m: MateData) => JSON.stringify([m.type, m.a, m.b, m.ca.ref, m.ca.how, m.cb.ref, m.cb.how, m.flip, m.quarter]);
    if (was && how(was) === how(mate)) mate.turned = was.turned;
    // Measured another way, it's coupled again from where it is.
    else for (const r of data.relations ?? []) if (r.first === mate.id || r.second === mate.id) delete r.phase;
    let light: string[] | undefined;
    if (a && b) {
      // The first part picked goes to the second, unless it's fixed, or held by something that is while the second isn't.
      // All that's mated to it goes along as it is, so no other joint turns for it.
      const loose = [a, b].map((i) => looseSide(data, i.id, i === a ? b.id : a.id));
      const mover = loose[0] ? a : loose[1] ? b : !a.fixed ? a : !b.fixed ? b : null;
      if (mover) {
        // What it's grouped with goes along.
        const along = companions(data, mover.id), top = topOf(mover.id);
        // All of a subassembly goes along too, with its parts where they are from each other.
        if (top) for (const i of partsUnder(data, top)) for (const x of companions(data, i.id)) along.add(x);
        light = [...along];
        const side = loose[mover === a ? 0 : 1];
        const go = (from: Pose, to: Pose) => { for (const i of data.instances) if (side!.has(i.id)) i.pose = poseOnto(to, poseFrom(from, i.pose)); };
        const snap = (m: MateData) => (mover === a ? snapFirst(toSolverMate(m), b.pose) : snapSecond(toSolverMate(m), a.pose)), { keep } = draft;
        // As far as the mate now is from the one they already sat in, and no turn or travel besides.
        if (side && !was && keep) go(mover.pose, poseOnto(snap(mate), poseFrom(snap({ ...mate, ...keep, offset: undefined, back: undefined, typed: undefined }), mover.pose)));
        else if (side && !(was && how(was) === how(mate))) go(mover.pose, snap(mate));
        else if (side && was && JSON.stringify([jointOf(was).offset, was.back]) !== JSON.stringify([jointOf(mate).offset, mate.back])) {
          // An edit that leaves the connectors as they were leaves the joint where it has got to, only as far off as it's now meant to be.
          const place = (m: MateData, at: Pose) => { const f = secondFrame(toSolverMate(m)); return poseOnto(at, snapPose({ o: [0, 0, 0], x: [1, 0, 0], z: [0, 0, 1] }, f)); };
          if (mover === a) go(place(was, b.pose), place(mate, b.pose));
          else go(b.pose, poseOnto(place(was, b.pose), poseFrom(place(mate, IDENTITY), IDENTITY)));
        }
      }
    }
    data.mates.splice(place >= 0 ? place : data.mates.length, 0, mate);
    intoLimits(data, mate);
    if (!draft.editing) data.next = Math.max(data.next, Number(draft.id.slice(1)) + 1);
    settleAround(data, mate, light);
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
/** The offset whose box in the mate dialog has the keyboard, so that its arrow is lit. */
export const [offsetAt, setOffsetAt] = createSignal<string | null>(null);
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
  // A name that was never typed says the type, and goes with it.
  if (draft.inner && change.limits && !change.inner) next.inner = { own: true };
  if (change.type && change.type !== draft.type && (!draft.editing || new RegExp(`^${mateTypeName(draft.type)} \\d+$`).test(draft.name))) next.name = firstFreeMateName(parseAssembly(draft.before), change.type);
  if (change.type) next.half = null;
  setMateDraft(next);
  previewDraft();
}

/** An expression's number, for a box or a tool that takes one, or why there's none. */
export async function numberFor(e: string): Promise<number | { why: string }> {
  const v = (await workOut([e])).get(e)!;
  if (typeof v === 'number') untold.delete(e);
  return v;
}

/** Takes a joint to what's typed for it, a number or an expression, as one change. The others stay as they are, but for those tied to it. */
export async function typeInJoint(id: string, key: keyof JointValue, text: string): Promise<void> {
  const e = String(numberOr(text)), v = e === '' ? null : Number.isFinite(Number(e)) ? Number(e) : await numberFor(e), m = asm().mates.find((x) => x.id === id);
  if (v === null || !m || !changeable()) return;
  if (typeof v !== 'number') return void toast(`“${e}” can’t be worked out. ${v.why}`, 'error');
  const [least, most] = m.limits?.[key] ?? [null, null], unit = key === 'turn' ? '°' : ' mm', say = (x: number) => `${Math.round(x * 1000) / 1000}${unit}`;
  if ((least !== null && v < least - 1e-6) || (most !== null && v > most + 1e-6)) return void toast(`${m.name} goes ${least === null ? `up to ${say(most!)}` : most === null ? `from ${say(least)} on` : `from ${say(least)} to ${say(most)}`}, and ${say(v)} is past that.`, 'info');
  const done = setJoints(new Map([[id, { [key]: v }]]));
  if (typeof done === 'string') return void toast(`${m.name} can’t get to ${say(v)}. ${done}`, 'info');
  const along = [...new Set(done.along.map((j) => j.mate))].flatMap((x) => (x === id ? [] : asm().mates.find((y) => y.id === x)?.name ?? []));
  if (along.length) toast(`${along.join(', ')} moved along, as the parts tie ${along.length === 1 ? 'it' : 'them'} to ${m.name}.`, 'info');
}

/** What's being worked out for a box in a dialog, which OK waits for. */
let typing: Promise<unknown> = Promise.resolve();
export const whenTyped = (then: () => void) => void typing.then(then);
export const typingIn = (work: () => Promise<boolean>): Promise<boolean> => { const run = work(); typing = run.catch(() => {}); return run; };

/** Takes what was typed in one of the mate dialog's boxes, a number or an expression, or nothing. False if it can't be. */
export function typeInMate(key: string, text: string): Promise<boolean> {
  const run = (async () => {
    const e = String(numberOr(text)), id = mateDraft()?.id;
    const v = e === '' ? null : Number.isFinite(Number(e)) ? Number(e) : await numberFor(e);
    const draft = mateDraft();
    if (!draft || draft.id !== id) return false;
    if (v !== null && typeof v !== 'number') {
      toast(`“${e}” can’t be worked out. ${v.why}`, 'error');
      return false;
    }
    const typed = { ...draft.typed };
    delete typed[key];
    if (v !== null && !Number.isFinite(Number(e))) typed[key] = e;
    const [what, k, end] = key.split('.');
    if (what === 'offset') {
      updateDraft({ offset: { ...draft.offset, [k]: v ?? 0 }, typed });
      return true;
    }
    const range = [...(draft.limits[k as keyof Limits] ?? [null, null])] as Range;
    range[Number(end)] = v;
    // Two numbers the wrong way round are what was meant, the other way round. An expression stays where it was typed.
    if (range[0] !== null && range[1] !== null && range[0] > range[1] && !typed[`limits.${k}.0`] && !typed[`limits.${k}.1`]) range.reverse();
    updateDraft({ limits: { ...draft.limits, [k]: range }, typed });
    return true;
  })();
  typing = run.catch(() => {});
  return run;
}

/** The next connector goes in the first empty place, or replaces the second. It has to be on another part from the first. */
export function pickConnector(picked: PickedConnector) {
  const draft = mateDraft();
  if (!draft || draft.inner) return;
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
  // One that's there already stays the way round it is.
  updateDraft({ second: picked, ...(draft.editing ? {} : sideOfDraft({ ...draft, second: picked }, false)?.side) });
}

/** The mates that hold a part on one side of the other. */
export const TWO_SIDED: MateType[] = ['fastened', 'revolute', 'slider', 'cylindrical', 'planar', 'pin-slot'];
/** The side of the second connector a mate being made goes to, and which way its offset counts there. */
export function sideOfDraft(draft: MateDraft, keep: boolean): { side: Partial<Pick<MateDraft, 'flip' | 'back' | 'quarter' | 'keep'>>; inside: boolean } | null {
  const { first, second, type, quarter, flip } = draft, sat = keep ? null : satAlready(draft);
  const [a, b] = [first, second].map((x) => { const i = x && instanceById(x.instance), part = i && partOf(i); return part ? { part, frame: x!.connector.frame } : null; });
  if (!a || !b || !TWO_SIDED.includes(type)) return keep ? null : { side: { ...sat, keep: sat ?? undefined }, inside: false };
  if (sat) return { side: { ...sat, keep: sat, back: sideFor(a, b, type, sat.quarter, sat.flip).back || undefined }, inside: false };
  let side = sideFor(a, b, type, quarter, keep ? flip : undefined);
  if (!keep) {
    // Not there yet, they turn no further than they have to, unless that has one in the other.
    const near = nearestTurn(draft, side.flip), at = near === quarter ? side : sideFor(a, b, type, near, side.flip), turn = at.inside && !side.inside ? quarter : near;
    if (turn === near) side = at;
    return { side: { flip: side.flip, back: side.back || undefined, quarter: turn, keep: undefined }, inside: side.inside };
  }
  return { side: { flip: side.flip, back: side.back || undefined }, inside: side.inside };
}
/** The quarter turn of the second connector that has the two's sideways directions nearest to each other as the parts are now. */
function nearestTurn({ first, second }: Pick<MateDraft, 'first' | 'second'>, flip: boolean): number {
  const x = quatRotate(instanceById(first!.instance)!.pose.q, first!.connector.frame.x), on = instanceById(second!.instance)!.pose.q;
  const turns = [0, 1, 2, 3].map((q) => dot(x, quatRotate(on, adjustedFrame(second!.connector.frame, flip, q).x))), most = Math.max(...turns);
  return turns.findIndex((v) => v > most - 1e-6);
}
/** How far parts may be from where a mate has them for it to be taken that they were put there: a share of the smaller one's size, and the cosine of how far they may be turned. */
const BESIDE = 0.1, LEVEL = Math.cos((8 * Math.PI) / 180);
/** The way round two parts already sit as a new mate would have them, clear of each other, or null if they aren't there yet. */
function satAlready({ id, name, type, first, second }: MateDraft): { flip: boolean; quarter: number } | null {
  const i = first && instanceById(first.instance), j = second && instanceById(second.instance), a = i && partOf(i), b = j && partOf(j);
  if (!i || !j || !a || !b) return null;
  const bodies = solverBodies(asm()).filter((x) => x.id === i.id || x.id === j.id).map((x) => ({ ...x, fixed: x.id === j.id })), mid = apply(i.pose, a.center);
  const z = [i, j].map((x, n) => quatRotate(x.pose.q, [first, second][n]!.connector.frame.z));
  let best: { flip: boolean; quarter: number; pose: Pose; off: number } | null = null;
  for (const flip of [false, true]) {
    if (['ball', 'tangent'].includes(type) ? flip : dot(z[0], z[1]) * (flip ? -1 : 1) < LEVEL) continue;
    const quarter = ['ball', 'tangent', 'parallel', 'width'].includes(type) ? 0 : nearestTurn({ first, second }, flip);
    const mate: MateData = { id, name, type, a: i.id, b: j.id, ca: first!.connector, cb: second!.connector, flip, quarter, suppressed: false };
    const at = solve(bodies, liveMates({ ...asm(), mates: [mate], groups: [], relations: [] }, new Map()), { quick: true, whole: true }), pose = at.failed.length ? undefined : at.poses.get(i.id);
    if (!pose || Math.abs(dot4(pose.q, i.pose.q)) < Math.cos((4 * Math.PI) / 180)) continue;
    const off = Math.hypot(...sub(apply(pose, a.center), mid));
    if (off < BESIDE * Math.min(a.size, b.size) && (!best || off < best.off)) best = { flip, quarter, pose, off };
  }
  return best && inEachOther(a, best.pose, b, j.pose) < 0.003 ? { flip: best.flip, quarter: best.quarter } : null;
}
const dot4 = (a: readonly number[], b: readonly number[]) => a.reduce((s, v, k) => s + v * b[k], 0);
/** Turns a mate's first part over. Unless it has an offset that was there before, that goes on counting away from the other part. */
export function flipDraft() {
  const draft = mateDraft();
  if (!draft) return;
  const flip = !draft.flip, was = draft.editing && asm().mates.find((m) => m.id === draft.id)?.offset?.z;
  updateDraft({ flip, ...(was ? {} : sideOfDraft({ ...draft, flip }, true)?.side) });
}

export function acceptMate() {
  const draft = mateDraft();
  if (!draft || !draft.first || !draft.second || draft.error) return;
  setMateDraft(null);
  commit(draft.before);
  setSelectedMate(draft.id);
  // Where it brought the parts, one can be inside another.
  if (!draft.inner) sayMoved(draft.before);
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

export const setMateSuppressed = (id: string, suppressed: boolean) => setMatesSuppressed([id], suppressed);
export const setMatesSuppressed = (ids: string[], suppressed: boolean) => !ids.some(notHere) && change((data) => {
  for (const m of [...data.mates, ...(data.groups ?? []), ...(data.relations ?? [])]) if (ids.includes(m.id)) m.suppressed = suppressed;
});
export const renameMate = (id: string, name: string) => !notHere(id) && change((data) => {
  const m = [...data.mates, ...(data.groups ?? []), ...(data.relations ?? [])].find((x) => x.id === id);
  if (m && name.trim()) m.name = name.trim();
});
/** Deletes a mate, with the relations it was in, or a group or a relation. */
export const deleteMate = (id: string) => deleteMates([id]);
export function deleteMates(ids: string[]) {
  if (!ids.length || ids.some(notHere)) return;
  const has = (id: string) => ids.includes(id);
  const gone = (asm().relations ?? []).filter((r) => !has(r.id) && (has(r.first) || has(r.second)));
  change((data) => {
    data.mates = data.mates.filter((m) => !has(m.id));
    data.groups = data.groups?.filter((g) => !has(g.id));
    data.relations = data.relations?.filter((r) => !has(r.id) && !has(r.first) && !has(r.second));
  });
  if (gone.length) toast(`${gone.map((r) => r.name).join(' and ')} went with it. ${keysOr('undo', 'Undo')} brings ${gone.length + ids.length === 2 ? 'both' : 'them all'} back.`);
  if (selectedMates().some(has)) setSelectedMates(selectedMates().filter((id) => !has(id)));
}

/** Keeps parts where they are from each other, so they move as one. Returns the group's id. */
export function groupInstances(ids: string[], name?: string, select = true) {
  const id = `g${asm().next}`;
  change((data) => {
    data.next++;
    const list = (data.groups ??= []);
    list.push({ id, name: name?.trim() || nextName(list, 'Group'), poses: Object.fromEntries(data.instances.filter((i) => ids.includes(i.id)).map((i) => [i.id, i.pose])), suppressed: false });
  });
  if (select) selectGroup(id);
  return id;
}

/** Selects a group in the list, and lights its parts in the view. */
export const selectGroup = (id: string) => selectMates([id]);
/** Selects mates, groups and relations, and lets go of the parts. */
export function selectMates(ids: string[]) {
  selectInstances([]);
  setSelectedMates(ids);
  lightSelection();
}

export { edgeSpots, faceSpots } from './connectors';

// Patterns, replicates, exploded views and named positions

export type ExtraDraft =
  | { kind: 'pattern'; item: PatternData; editing: boolean; before: string; picking: boolean }
  | { kind: 'replicate'; item: ReplicateData | (Omit<ReplicateData, 'connector'> & { connector: ConnectorRef | null }); editing: boolean; before: string; picking: boolean }
  | { kind: 'explode'; item: ExplodeData; editing: boolean; before: string; picking: false }
  | { kind: 'position'; item: PositionData; editing: true; before: string; picking: false }
  | { kind: 'standard'; item: StandardItem; editing: boolean; before: string; picking: boolean }
  | { kind: 'relation'; item: RelationDraft; editing: boolean; before: string; picking: false };
export type RelationDraft = Omit<RelationData, 'first' | 'second'> & { first: string | null; second: string | null };
export const [extraDraft, setExtraDraft] = createSignal<ExtraDraft | null>(null);

/** What inserting a standard part does to an assembly, which its own code fills in: puts it there, says what's missing, and keeps it. */
export const standardHooks = { place: (_data: AssemblyData, _item: StandardItem) => {}, missing: (_item: StandardItem): string | null => null, keep: (_data: AssemblyData, _item: StandardItem) => {},
  /** Gives those that go by a variable the size it asks for now, with `keep` out of a tab of their own. Answers with the Part Studios it took them from. */
  follow: async (_data: AssemblyData, _keep: boolean): Promise<Map<string, StudioParts>> => new Map() };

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
  if (d.kind === 'explode') data.explodes = d.editing ? data.explodes?.map((p) => (p.id === d.item.id ? d.item : p)) : [...(data.explodes ?? []), d.item];
  if (d.kind === 'standard') standardHooks.place(data, d.item);
  if (d.kind === 'position') {
    data.positions = (data.positions ?? []).map((p) => (p.id === d.item.id ? d.item : p));
    const { poses, turned } = positionPlaces(d.item);
    for (const i of data.instances) i.pose = poses.get(i.id) ?? i.pose;
    for (const m of data.mates) m.turned = turned.get(m.id) ?? m.turned;
  }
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

export function openExtra(d: ExtraDraft) {
  if (!changeable()) return;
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
  openExtra({ kind: 'explode', editing: false, before: snapshot(), picking: false, item: { id: `x${data.next}`, name: nextName(data.explodes ?? [], 'Exploded view'), steps: [] } });
  if (extraDraft()?.kind !== 'explode') return;
  setShownExplode({ id: `x${data.next}`, amount: 1 });
  explodeHooks.opened();
  rebake();
}

/** The draft with both its mates, once it has them. */
const wholeRelation = (r: RelationDraft): RelationData | null => (r.first && (r.second || r.type === 'screw') ? { ...r, first: r.first, second: r.type === 'screw' ? r.first : r.second! } : null);

/** What a relation starts with, by its type: gears that mesh turn opposite ways, and the rest go the same way. */
export function relationStart(type: RelationType): Pick<RelationData, 'type' | 'ratio' | 'teeth' | 'radius' | 'perTurn' | 'typed' | 'reverse'> {
  return { type, typed: undefined, ratio: type === 'gear' || type === 'linear' ? 1 : undefined, teeth: undefined, radius: undefined, perTurn: type === 'screw' ? 1 : type === 'rack' ? 10 : undefined, reverse: type === 'gear' };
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

export function editExtra(kind: 'pattern' | 'replicate' | 'explode' | 'relation' | 'position', id: string) {
  const data = asm();
  const list = { pattern: data.patterns, replicate: data.replicates, explode: data.explodes, relation: data.relations, position: data.positions }[kind] as { id: string }[] | undefined;
  const item = list?.find((x) => x.id === id);
  if (!item || notHere(id)) return;
  openExtra({ kind, editing: true, before: snapshot(), picking: false, item: JSON.parse(JSON.stringify(item)) } as ExtraDraft);
  if (kind === 'explode') {
    setShownExplode({ id, amount: 1 });
    explodeHooks.opened();
    rebake();
  }
}

/** A part clicked while a pattern or replicate is open goes in or out of it. */
export function toggleExtraInstance(id: string) {
  const d = extraDraft();
  if (!d || d.picking) return;
  if (d.kind === 'explode' || d.kind === 'relation' || d.kind === 'position' || d.kind === 'standard') return;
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
    const connector = part && replicateSpot(part, picked.connector);
    if (!connector) return toast('Click a face, such as the hole a screw is in.');
    if (!replicatePlaces(part, connector, d.item.whole).length) toast('That part has no other face like this one, so there’s nowhere to put copies.');
    updateExtra({ target: picked.instance, connector }, false);
  }
}

/** Why the draft can't be kept yet, if it can't. */
export function extraMissing(): string | null {
  const d = extraDraft();
  if (!d) return null;
  if (d.kind === 'position') return null;
  if (d.kind === 'standard') return standardHooks.missing(d.item);
  if (d.kind === 'explode') return d.item.steps.length ? null : 'Explode all parts, or drag one, first';
  if (d.kind === 'relation') {
    if (!d.item.first || (!d.item.second && d.item.type !== 'screw')) return d.item.type === 'screw' ? 'Click a cylindrical mate in the list' : 'Click two mates in the list';
    return mateFailures().get(d.item.id) ?? null;
  }
  if (!d.item.of.length) return 'Click the parts to copy';
  if (d.kind === 'pattern') return d.item.typed?.count ? patternProblem(d.item) : d.item.count >= 2 ? null : 'A pattern needs two or more';
  return d.item.connector ? null : 'Click the face the copies go at, such as a hole';
}

export function acceptExtra() {
  const d = extraDraft();
  if (!d || extraMissing()) return;
  setExtraDraft(null);
  const data = asm();
  if (d.kind === 'standard') standardHooks.keep(data, d.item);
  else if (!d.editing) data.next = Math.max(data.next, Number(d.item.id.slice(1)) + 1);
  publish(data);
  commit(d.before);
  // One just made stays on show, or it would seem to be gone. Its row in the list puts the parts back.
  if (d.kind === 'explode') { setShownExplode({ id: d.item.id, amount: 1 }); selectInstances([]); }
  if (d.kind === 'relation') setSelectedMate(d.item.id);
  rebake();
  if (d.kind === 'standard') sayNew(d.before);
}

/** Says what parts just put in run into. Put in every hole at once, some can be where nobody looks. */
function sayNew(text: string) {
  // What was there stands where it did, so before it is now without what's new.
  const data = asm(), before = parseAssembly(text), now = sideOf(data), had = new Set(before.instances.map((i) => i.id)), kept = (id: string) => isInner(id) || had.has(id);
  changeHooks.followed({ ...now, data: { ...now.data, instances: now.data.instances.filter((i) => kept(i.id)), mates: now.data.mates.filter((m) => kept(m.a) && kept(m.b)), replicates: before.replicates, patterns: before.patterns } }, now);
}

/** The same after a change that may only have moved some. */
function sayMoved(text: string) {
  const now = sideOf(asm());
  changeHooks.followed({ ...now, data: JSON.parse(text) }, now);
}

export function cancelExtra() {
  const d = extraDraft();
  if (!d) return;
  setExtraDraft(null);
  if (d.kind === 'explode') {
    setShownExplode(null);
    setAsmCanUndo(stack().undo.length > 0);
    setAsmCanRedo(stack().redo.length > 0);
  }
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

/** The end of a mate's limits a joint's value is at, if it's at one. */
function endAt(m: MateData, k: keyof JointValue, v: number): 0 | 1 | undefined {
  const range = jointOf(m).limits?.[k];
  const at = range?.findIndex((x) => x !== null && Math.abs(offLimit(k, v, [x, x])) < 1e-4) ?? -1;
  return at < 0 ? undefined : (at as 0 | 1);
}
/** How far a value is past a joint's limits, below zero under the least. A turn counts whichever way round it's given. */
function offLimit(k: string, v: number, [least, most]: Range): number {
  const off = (x: number) => (least !== null && x < least ? x - least : most !== null && x > most ? x - most : 0);
  return (k === 'turn' ? [v, v - 360, v + 360] : [v]).map(off).reduce((a, b) => (Math.abs(b) < Math.abs(a) ? b : a));
}

/**
 * Keeps where every instance is now, under a name. One that has the name given already is changed to it. `to` is for
 * keeping some joints somewhere else, by a number or an expression: where the parts are then, and what was typed.
 */
export function savePosition(name?: string, to?: { at: Places; typed: Record<string, string> }) {
  const at = to?.at.poses ?? posesNow(), joints = Object.fromEntries(jointValues(at, to?.at.turned));
  const ends: PositionData['ends'] = {};
  for (const m of asm().mates) for (const [k, v] of Object.entries(joints[m.id] ?? {}) as [keyof JointValue, number][]) {
    const end = endAt(m, k, v);
    if (end !== undefined) (ends[m.id] ??= {})[k] = end;
  }
  const typed = to && Object.keys(to.typed).length ? to.typed : undefined;
  change((data) => {
    const list = (data.positions ??= []);
    const kept = { poses: Object.fromEntries(data.instances.map((i) => [i.id, at.get(i.id) ?? i.pose])), joints, ends, typed };
    const same = name && list.find((x) => x.name === name);
    if (same) Object.assign(same, kept);
    else list.push({ id: `n${data.next++}`, name: name || nextName(list, 'Position'), ...kept });
  });
}

/** Where joints start from. Without `turned` the turns are those the parts show. */
interface Begin { poses: Map<string, Pose>; turned?: ReadonlyMap<string, number> }
/** How long joints may be tried one after the other, in ms. */
const IN_TURN = 5000;
/** Has joints go to values one after the other, as `mate.turn` or `mate.travel`, each only if those before can stay where they are. Nothing else can be done meanwhile, so after `IN_TURN` the rest is `untried`. */
function holdInTurn(keys: string[], values: ReadonlyMap<string, JointValue>, start: Begin) {
  let got = start, untried = 0;
  const until = performance.now() + IN_TURN;
  const held = new Map<string, JointValue>(), refused: string[] = [];
  for (const key of keys) {
    if (performance.now() > until) {
      untried++;
      refused.push(key);
      continue;
    }
    const [id, k] = key.split('.') as [string, keyof JointValue], to = { ...held.get(id), [k]: values.get(id)![k]! };
    const next = jointPoses(new Map([...held, [id, to]]), got);
    if (typeof next === 'string') refused.push(key);
    else {
      got = next;
      held.set(id, to);
    }
  }
  return { got, held, refused, untried };
}

/** Where a position has the parts and joints, and which of its joints couldn't be had there, with what was typed for them. */
interface Stood { poses: Map<string, Pose>; turned?: ReadonlyMap<string, number>; joints: Map<string, JointValue>; apart: string[]; /** Those that aren't typed and couldn't be had, with where they were. */ lost?: { mate: string; key: keyof JointValue; was: number }[]; /** How many joints there was no time to try. */ untried?: number }
const stood = new Map<string, { of: string; meshes: (PartMesh | undefined)[]; at: Stood }>();

/**
 * Works a position out. Its joints go to their values together where they can. Where they can't, as after a change that
 * has some follow others another way, those that were typed as expressions win, one after the other, and of the rest the
 * ones that can still be where they were are. What relations or a loop of parts tie to the typed ones goes along.
 */
function standAt(p: PositionData): Stood {
  const now = asm();
  // Nothing it depends on changes as parts are dragged about, so it's worked out once.
  const of = JSON.stringify([p.poses, p.joints, p.typed, now.instances.map((i) => [i.id, i.fixed, p.poses[i.id] ? 0 : i.pose]), now.mates.map((m) => ({ ...m, turned: 0 })), now.relations, now.groups, [...mateFailures().keys()]]), meshes = now.instances.map(partOf);
  const known = stood.get(p.id);
  if (known?.of === of && known.meshes.every((m, i) => m === meshes[i])) return known.at;

  const poses = new Map([...posesNow(), ...Object.entries(p.poses)]);
  // One saved before the values were kept has them in where its parts were.
  const joints = p.joints ?? Object.fromEntries(jointValues(poses)), typed = Object.keys(p.typed ?? {});
  const relations = coupling(), limitsOf = (id: string, k: keyof JointValue): Range | undefined => { const m = now.mates.find((x) => x.id === id); return m && jointOf(m).limits?.[k]; };
  // Joints that relations couple go where one of them has the rest, as their ratio may have changed since: one that's typed, first of all.
  const want = coupledValues(relations, new Map(Object.entries(joints)), typed);
  let at: Stood = { poses, joints: want, apart: [] };
  if (p.joints) {
    const live = new Set(now.mates.filter((m) => MATE_LIMITS[m.type] && !m.suppressed && !mateFailures().has(m.id)).map((m) => m.id));
    const to = new Map<string, JointValue>();
    for (const [id, v] of want) for (const [k, x] of Object.entries(v) as [keyof JointValue, number][]) if (live.has(id) && MATE_LIMITS[now.mates.find((m) => m.id === id)!.type]!.includes(k)) to.set(id, { ...to.get(id), [k]: isCoupled(relations, id, k) ? x : x - offLimit(k, x, limitsOf(id, k) ?? [null, null]) });
    const within = coupledValues(relations, to, typed, limitsOf);
    const turned = new Map(Object.entries(joints).flatMap(([id, v]) => (v.turn === undefined ? [] : [[id, v.turn] as const])));
    let all = to.size ? jointPoses(within, { poses, turned }) : null;
    let start: Begin = { poses, turned };
    if (typeof all === 'string') {
      // Once a mate has changed, the places the parts had then may not hold. So it starts from the nearest that do, or from where they are now.
      const mates = dragMates().map((m) => ({ ...m, turned: turned.get(m.id) ?? m.turned }));
      const near = solve(solverBodies(now).map((b) => ({ ...b, pose: poses.get(b.id)! })), mates, { relations: dragRelations(), quick: true, whole: true });
      start = near.failed.length ? { poses: posesNow() } : near;
      all = jointPoses(within, start);
    }
    if (all && typeof all !== 'string') at = { ...all, joints: want, apart: [] };
    else if (all) {
      const keys = [...within].flatMap(([id, v]) => Object.keys(v).map((k) => `${id}.${k}`)), first = typed.filter((k) => keys.includes(k));
      const free = keys.filter((k) => !typed.includes(k)), coupled = (key: string) => { const [id, k] = key.split('.'); return isCoupled(relations, id, k as keyof JointValue); };
      // Of joints that aren't typed the coupled ones come first, as a loop's other joints go by them.
      const { got, held, refused, untried } = holdInTurn([...first, ...free.filter(coupled), ...free.filter((k) => !coupled(k))], within, start);
      const apart = refused.filter((k) => typed.includes(k));
      const ends = jointValues(got.poses, got.turned);
      const lost = refused.flatMap((x) => {
        const [mate, key] = x.split('.') as [string, keyof JointValue], was = want.get(mate)![key]!, now = ends.get(mate)?.[key] ?? was;
        return typed.includes(x) || Math.abs(offLimit(key, was, [now, now])) < 1e-3 || typed.some((t) => { const [id, k] = t.split('.'); return coupled(x) && isCoupled(relations, id, k as keyof JointValue); }) ? [] : [{ mate, key, was }];
      });
      at = { ...got, apart, lost, untried, joints: new Map([...want].map(([id, v]) => [id, Object.fromEntries(Object.entries(v).map(([k, x]) => [k, held.get(id)?.[k as keyof JointValue] !== undefined || typed.includes(`${id}.${k}`) ? x : ends.get(id)?.[k as keyof JointValue] ?? x]))])) };
    }
  }
  // One that's typed and coupled to another that is goes by that one.
  for (const key of typed) {
    const [id, k] = key.split('.') as [string, keyof JointValue], v = joints[id]?.[k];
    if (v === undefined || Math.abs((want.get(id)?.[k] ?? v) - v) < 1e-3) continue;
    at.apart = [...new Set([...at.apart, key])];
    at.joints = new Map([...at.joints, [id, { ...at.joints.get(id), [k]: v }]]);
  }
  stood.set(p.id, { of, meshes, at });
  return at;
}

/** The joints a position has values for, with the mates they're of as they are now. */
export function positionJoints(p: PositionData): { mate: MateData; key: keyof JointValue; value: number; typed?: string }[] {
  const now = standAt(p).joints;
  return asm().mates.flatMap((mate) => (MATE_LIMITS[mate.type] ?? []).flatMap((key) => {
    const value = now.get(mate.id)?.[key];
    return value === undefined || mate.suppressed || mateFailures().has(mate.id) ? [] : [{ mate, key, value, typed: p.typed?.[`${mate.id}.${key}`] }];
  }));
}

/** Why a position isn't what it was when it was saved, if it isn't: the assembly has changed under it. */
export function positionProblem(p: PositionData): string | null {
  const { apart } = standAt(p), first = positionJoints(p).find((x) => x.typed && !apart.includes(`${x.mate.id}.${x.key}`));
  const said = positionJoints(p).flatMap(({ mate, key, value, typed }) => {
    if (typed && untold.has(typed)) return [`${mate.name}: “${typed}” can’t be worked out. ${untold.get(typed)}`];
    const range: Range = jointOf(mate).limits?.[key] ?? [null, null], off = offLimit(key, value, range);
    if (Math.abs(off) > 1e-3) return [`${mate.name} would be at ${withUnit(key, value)}, past its ${off < 0 ? 'least' : 'most'}, ${withUnit(key, range[off < 0 ? 0 : 1]!)}.`];
    if (apart.includes(`${mate.id}.${key}`)) return [`${mate.name} can’t get to “${typed}”, ${withUnit(key, value)}${first ? `, with ${first.mate.name} at “${first.typed}”` : ''}, so it isn’t there.`];
    const end = p.ends?.[mate.id]?.[key], limit = end === undefined ? null : range[end];
    if (!typed && limit !== null && Math.abs(offLimit(key, value, [limit, limit])) > 1e-3) return [`${mate.name} was at its ${end ? 'most' : 'least'}, ${withUnit(key, value)}, which is ${withUnit(key, limit)} now.`];
    return [];
  });
  const { lost = [], untried } = standAt(p);
  for (const { mate, key, was } of lost) {
    const m = asm().mates.find((x) => x.id === mate), now = positionJoints(p).find((x) => x.mate === m && x.key === key)?.value;
    if (m && now !== undefined) said.push(`${m.name} was at ${withUnit(key, was)} and can’t be there with the other joints any more, so it’s at ${withUnit(key, now)}.`);
  }
  if (untried) said.push(`Working out where its joints can still be took too long, so ${untried} of them ${untried === 1 ? 'wasn’t' : 'weren’t'} tried. Go to it, set the joints and save it again.`);
  return said.length ? said.join(' ') : null;
}

/** Where a position has every part now: where they were, with each joint at its value as far as its limits let it. */
export const positionPoses = (p: PositionData): Map<string, Pose> => standAt(p).poses;
/** The same with which whole turn each joint is in. */
export const positionPlaces = (p: PositionData): Places => { const { poses, turned } = standAt(p); return { poses, turned: new Map(turned) }; };

/** Sets one of a position's joints in its dialog, to a number or an expression. False if it can't be. */
export function typeInPosition(key: string, text: string): Promise<boolean> {
  const run = (async () => {
    const e = String(numberOr(text)), v = Number.isFinite(Number(e)) ? Number(e) : await numberFor(e);
    const d = extraDraft();
    if (d?.kind !== 'position' || e === '') return false;
    if (typeof v !== 'number') {
      toast(`“${e}” can’t be worked out. ${v.why}`, 'error');
      return false;
    }
    const item: PositionData = JSON.parse(JSON.stringify(d.item));
    const [mate, k] = key.split('.') as [string, keyof JointValue];
    item.joints ??= Object.fromEntries(jointValues(new Map([...posesNow(), ...Object.entries(item.poses)])));
    putNumber(item, key, v);
    delete item.typed?.[key];
    if (!Number.isFinite(Number(e))) (item.typed ??= {})[key] = e;
    // What relations couple to it goes along, and what was typed for that is given up.
    const relations = coupling();
    if (isCoupled(relations, mate, k)) {
      for (const [id, x] of coupledValues(relations, new Map(Object.entries(item.joints)), [key])) for (const [way, to] of Object.entries(x) as [keyof JointValue, number][]) {
        if (item.joints[id][way] === to) continue;
        item.joints[id][way] = to;
        delete item.typed?.[`${id}.${way}`];
        delete item.ends?.[id]?.[way];
      }
    }
    // The same for what a loop of parts ties to it, which nothing but trying tells.
    const poses = new Map([...posesNow(), ...Object.entries(item.poses)]), there = new Map(Object.entries(item.joints));
    const turned = new Map(Object.entries(d.item.joints ?? {}).flatMap(([id, x]) => (x.turn === undefined ? [] : [[id, x.turn] as const])));
    if (typeof jointPoses(there, { poses, turned }) === 'string') {
      const { got, refused } = holdInTurn([key, ...Object.keys(item.typed ?? {}).filter((x) => x !== key)], there, { poses, turned });
      if (!refused.includes(key)) {
        for (const x of refused) delete item.typed?.[x];
        item.poses = { ...item.poses, ...Object.fromEntries(got.poses) };
        for (const [id, x] of jointValues(got.poses, got.turned)) if (item.joints[id]) item.joints[id] = x;
        putNumber(item, key, v);
      }
    }
    const m = asm().mates.find((x) => x.id === mate), end = m && endAt(m, k, v);
    delete item.ends?.[mate]?.[k];
    if (end !== undefined) ((item.ends ??= {})[mate] ??= {})[k] = end;
    updateExtra(item as unknown as Record<string, unknown>);
    return true;
  })();
  typing = run.catch(() => {});
  return run;
}

/** Takes what was typed for a pattern's count, spacing or angle in its dialog. False if it can't be. */
export function typeInPattern(key: 'count' | 'spacing' | 'degrees', text: string): Promise<boolean> {
  const run = (async () => {
    const e = text.trim(), plain = Number.isFinite(Number(e)), v = plain ? Number(e) : await numberFor(e);
    const d = extraDraft();
    if (d?.kind !== 'pattern' || e === '') return false;
    if (typeof v !== 'number') {
      toast(`“${e}” can’t be worked out. ${v.why}`, 'error');
      return false;
    }
    const item: PatternData = JSON.parse(JSON.stringify(d.item)), typed = { ...item.typed };
    putNumber(item, key, v);
    delete typed[key];
    if (!plain) typed[key] = e;
    if (key === 'count' && !(Number.isInteger(item.count) && item.count >= 1 && item.count <= 1000)) {
      toast('How many there are has to be a whole number from 1 to 1000.', 'error');
      return false;
    }
    updateExtra({ [key]: item[key], typed: Object.keys(typed).length ? typed : undefined });
    return true;
  })();
  typing = run.catch(() => {});
  return run;
}

/** Takes what was typed for one of a relation's numbers in its dialog. False if it can't be. */
export function typeInRelation(key: string, text: string): Promise<boolean> {
  const run = (async () => {
    const e = String(numberOr(text)), v = Number.isFinite(Number(e)) ? Number(e) : await numberFor(e);
    const d = extraDraft();
    if (d?.kind !== 'relation' || e === '') return false;
    if (typeof v !== 'number' || !(v > 0)) {
      toast(typeof v !== 'number' ? `“${e}” can’t be worked out. ${v.why}` : 'It has to be above zero.', 'error');
      return false;
    }
    const item: RelationDraft = JSON.parse(JSON.stringify(d.item));
    putNumber(item as RelationData, key, v);
    const typed = { ...item.typed };
    delete typed[key];
    if (!Number.isFinite(Number(e))) typed[key] = e;
    updateExtra({ teeth: item.teeth, ratio: item.ratio, radius: item.radius, perTurn: item.perTurn, typed: Object.keys(typed).length ? typed : undefined });
    return true;
  })();
  typing = run.catch(() => {});
  return run;
}

/** Adds a pattern, or changes the one that has its id, without its dialog. */
export function setPattern(to: PatternData) {
  change((data) => {
    const list = (data.patterns ??= []), at = list.findIndex((x) => x.id === to.id);
    if (at < 0) data.next++;
    list.splice(at < 0 ? list.length : at, at < 0 ? 0 : 1, { ...to, name: to.name || nextName(list, to.type === 'linear' ? 'Linear pattern' : 'Circular pattern') });
  });
}
/** The same for a replicate. */
export function setReplicate(to: ReplicateData) {
  change((data) => {
    const list = (data.replicates ??= []), at = list.findIndex((x) => x.id === to.id);
    if (at < 0) data.next++;
    list.splice(at < 0 ? list.length : at, at < 0 ? 0 : 1, { ...to, name: to.name || nextName(list, 'Replicate') });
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
    if (was) Object.assign(was, { steps: to.steps, spread: undefined, ...(to.name ? { name: to.name } : {}) });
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
  putAt(positionPlaces(pos));
}

export const renameExtra = (kind: 'pattern' | 'replicate' | 'explode' | 'position', id: string, name: string) => change((data) => {
  const list = { pattern: data.patterns, replicate: data.replicates, explode: data.explodes, position: data.positions }[kind] as { id: string; name: string }[] | undefined;
  const x = list?.find((y) => y.id === id);
  if (x && name.trim()) x.name = name.trim();
});
