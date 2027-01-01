import { acrossOf, betweenFrame, connectorAt, faceSpots, pointedAt, type Spot } from '../assembly/connectors';
import { assemblyOf } from '../assembly/source';
import { isInner, partsUnder, topOf } from '../assembly/sub';
import { editSub, insertAssembly, subFixed, subName, subProblem } from '../assembly/store';
import { workOut } from '../assembly/exploding';
import type { ConnectorRef, JointValue, LoadsData, MateData, PatternData, PositionData } from '../assembly/model';
import { replicateFrom, replicatePlaces } from '../assembly/extras';
import { canGoOn, checkTravel, goOn, jointWay, positionWay, touching, travel, travelStale, stretches, type Close, type Only, type Way } from '../assembly/travel';
import { assemblyFile, checkInterference, clashes, clashesStale, distanceBetween, partsMass, partsRows, readPartsList, unchecked } from '../assembly/report';
import { pointName } from '../assembly/words';
import { acceptMate, asm, asmCanUndo, asmFreedom, asmUndo, assemblyRead, cancelMate, copies, deleteExtra, deleteInstances, deleteMate, editInstance, editMate, extraDraft, groupInstances, insertParts, limitedHere, instanceById, instanceCalled, instanceName, instanceProblem, jointPoses, jointValues, mateDraft, mateFailures, numberFor, partOf, patternProblem, positionJoints, positionProblem, posesNow, savePosition, selectedInstances, selectedMate, setExplode, setJoints, setPattern, setRelation, setReplicate, showExplode, sideOfDraft, TWO_SIDED, startMate, unreadable, theirLimits, updateDraft, type MateDraft, type PickedConnector, type RelationDraft } from '../assembly/store';
import { relationRests, relationWords } from '../assembly/relations';
import { parseAssembly } from '../assembly/model';
import { isPart, loadStudio } from '../assembly/parts';
import { placedParts } from '../assembly/placed';
import { notNumbered } from '../drawing/extras';
import { wrongBalloon, wrongDimension, wrongList, wrongSheet, wrongView } from '../drawing/form';
import { changeDrawing, dimensionLeftOff, drawingCanUndo, drawingData, drawingError, drawingFile, drawingUndo, numberParts, rendered, tieDimensions, tieViews, viewLeftOff, type DrawingFormat, type KernelDrawing } from '../drawing/store';
import { engine, Engine, type ToolResult } from '../engine/client';
import { BIG_TEXT, wholeText } from '../engine/blobs';
import { listSteps, setStepRoom, stepRoom, stepSettings } from '../engine/steps';
import { MATE_OFFSETS, MATE_LIMITS, type Limits, type Offset, type Range } from '../assembly/solver';
import { askLoads, downWords, findLoads, LEFT_OUT, loadsAsked, motorIn, NONE, payloadName } from '../assembly/holding';
import { goTo, robotFiles, simulating } from '../assembly/motion';
import { standardOf } from '../standard/parts';
import { alongWith } from '../assembly/along';
import { fitFor, insertStandard, layOn, lengthAt, placeOn, placesLike, resizeStandard, workOutSize, seatOf, throughRing, type Place } from '../standard/store';
import { fullName, isScrew, KINDS as STANDARD, lengthsOf, sizesOf, specProblem, TABLES, type StandardKind, type StandardSpec } from '../standard/tables';
import { stepText } from '../files';
import { activeDef } from '../features/dialog';
import { MATERIALS, ownMassProblem, readOwnMass, type OwnMass } from '../features/mass';
import { partLabel } from '../features/words';
import { regionJson } from '../sketch/regions';
import { session } from '../sketch/controller';
import { exactly, besidesIdle, busy, canUndo, changeShared, commit, doc, documentText, edgeList, faceList, insertPosition, massNow, mesh, namedValues, numberOr, ownParameters, partLooks, serial, setParameters, setPartLook, storage, stopEngine, tidyNote, undo, volumeNow, work, plainRegionErrors } from '../store/doc';
import { importRunning } from '../store/imports';
import { clipPlane, SECTION_PLANES } from '../store/section';
import { flatDxf, sheetParts } from '../store/sheetmetal';
import { activateTab, activeTab, activeTabId, createDrawing, createTab, deleteTab, lastDeleted, renameTab, restoreTab, tabById, tabDocumentText, tabs, tabsSettled, type Tab } from '../store/tabs';
import { glProblem, hiddenParts, selectedFeature, selectedRegions, selection, stopped, toast } from '../store/ui';
import { foldersIn, pathOf, pathTo } from '../store/folders';
import { usesOf, worth } from '../store/uses';
import { asOneStep, itemsOf, putInFolders, type Scope } from '../store/varfolders';
import { allWorkedOut } from '../store/worked';
import { sharedByName, assemblies, copiesIn, shared, studios, variablesUsing } from '../store/variables';
import { afterAnswer } from './bridge';
import { createVersion, documentFile, loadVersions, versionEntries, versions } from '../store/versions';
import { view } from '../viewport/instance';
import { add, cross, dot, normalize, quatFromBasis, quatRotate, type V3 } from '../viewport/math';
import { checkNow, checksFor, deleteCheck } from '../checks/store';
import { findCheck, listChecks, newsOfChecks, setFrom } from '../checks/tool';
import { allVersions, versionsOn } from '../versions/graph';
import { checkDraft } from '../checks/ui';
import { dropRemark, listRemarks, measured, newsOfRemarks, openIn, openRemarks, setRemark } from '../remarks/tool';
import { noteDraft } from '../remarks/ui';
import { runBatch, wrongSteps } from './batch';
import { difference } from './diff';
import { printCheck, threeMfFor } from './print';
import { desktop } from '../desktop';
import defs from './tools.json';
import { findFor } from '../variants/tool';
import { rangeFor } from './range';
import { SOME } from '../assembly/aftermath';
import { replacePart } from '../assembly/replace';
import { blockedBy } from '../standard/clear';
import { lookingAt } from '../assembly/notice';
import { readTab, writeTab } from './text';
import { madeFrom, matedBy, supposing, whatIf } from './whatif';

/** What an AI gets back, as an MCP server gives it, and a file for the bridge to save, which isn't sent on. */
export interface Answer {
  content: { type: string; text?: string; data?: string; mimeType?: string }[];
  isError?: boolean;
  file?: { text?: string; base64?: string };
  /** The app opens anew after this answer. */
  leaves?: boolean;
}

/** Something wrong with what was asked, in words for the AI that asked. */
class Refused extends Error {}

const say = (v: unknown): Answer => ({ content: [{ type: 'text', text: typeof v === 'string' ? v : JSON.stringify(v) }] });
const r3 = (v: readonly number[]) => v.map((x) => Math.round(x * 1000) / 1000 + 0);

/** Why the model can't be changed just now: the person is in the middle of something a change would pull from under them. */
export function inTheWay(): string | null {
  if (importRunning()) return 'A STEP file is being imported.';
  const s = session();
  if (s) return `The person is editing ${s.name}. They have to finish that sketch first.`;
  if (activeDef()) return `The person has the ${activeDef()!.title} dialog open. They have to close it first.`;
  if (simulating()) return 'The person has the simulator open. They have to close it first.';
  if (noteDraft()) return 'The person is writing a note in a dialog. They have to close it first.';
  if (checkDraft()) return 'The person has a check open in a dialog. They have to close it first.';
  if (mateDraft() || extraDraft()) return 'The person has a dialog open in the assembly. They have to close it first.';
  return null;
}

function findTab(ref: unknown): Tab {
  const list = tabs().filter((t) => t.kind !== 'folder');
  const t = list.find((x) => x.id === ref) ?? list.find((x) => x.name.toLowerCase() === String(ref ?? '').toLowerCase());
  if (!t) throw new Refused(`There's no tab ${ref}. The tabs are ${list.map((x) => `${x.id} ${x.name}`).join(', ')}.`);
  return t;
}

const KINDS = { 'part-studio': 'a Part Studio', assembly: 'an assembly', drawing: 'a drawing', folder: 'a folder' };
/** The tools for one kind of tab are refused in the others, with a way to get there. */
function needs(kind: 'part-studio' | 'assembly' | 'drawing') {
  const t = activeTab();
  if (t?.kind === kind) {
    if (kind === 'assembly' && unreadable()) throw new Refused(unreadable()!);
    return;
  }
  const others = tabs().filter((x) => x.kind === kind).map((x) => `${x.id} ${x.name}`);
  throw new Refused(`${t?.name ?? 'The open tab'} is ${KINDS[t?.kind ?? 'folder']}, and this needs ${KINDS[kind]}. ${others.length ? `Open one with tab_open: ${others.join(', ')}.` : 'Add one with tab_new.'}`);
}

function findInstance(id: unknown) {
  const i = instanceById(String(id)) ?? instanceCalled(id);
  if (!i) throw new Refused(`There's no instance ${id}. ${asm().instances.length ? `They are ${asm().instances.map((x) => `${x.id} ${instanceName(x)}`).join(', ')}.` : 'Add one with instance_add.'}`);
  return i;
}

function facesOf(id: unknown) {
  const i = findInstance(id);
  const part = partOf(i);
  if (!part) throw new Refused(instanceProblem(i) ?? 'Its part is gone.');
  return { i, part };
}

function spotsOn(id: unknown, face: unknown) {
  const { i, part } = facesOf(id);
  const at = part.faces.findIndex((f) => f?.key === face);
  if (at < 0) throw new Refused(`${instanceName(i)} has no face ${face}. connectors_list gives the keys of its faces.`);
  const spots = faceSpots(part, at);
  if (!spots.length) throw new Refused(`A connector can't go on ${face}, which is ${part.faces[at].surface === 'plane' ? 'too small' : `a ${part.faces[at].surface} face`}. Use another face.`);
  return { i, part, spots };
}

function connectorFrom(c: any): PickedConnector {
  if (!c || typeof c !== 'object') throw new Refused('A connector is {"instance": "i1", "face": key}.');
  const { i, part, spots } = spotsOn(c.instance, c.face);
  if (c.across !== undefined) {
    const frame = betweenFrame(part, c.face, c.across);
    if (!frame) throw new Refused('The face across has to be another flat face of that part, parallel to the first.');
    return { instance: i.id, connector: { kind: 'between', ref: `${c.face}|${c.across}`, how: 'between', frame } };
  }
  const near = c.near as V3 | undefined;
  const away = (s: Spot) => Math.hypot(s.frame.o[0] - near![0], s.frame.o[1] - near![1], s.frame.o[2] - near![2]);
  return { instance: i.id, connector: near ? pointedAt(spots.reduce((a, b) => (away(b) < away(a) ? b : a))) : connectorAt(spots[0]) };
}

/** A mate's end as mate_set takes it, so it can be given back. One the person put on an edge has that in place of a face. */
function endOf(instance: string, c: ConnectorRef) {
  if (c.kind === 'between') {
    const [face, across] = acrossOf(c.ref);
    return { instance, face, across };
  }
  return { instance, [c.kind]: c.ref, near: r3(c.frame.o) };
}

/** A mate's offset and limits as they were typed, and what the expressions among them come to now. */
function typedMate(m: MateData) {
  const e = (key: string, v: number | null) => m.typed?.[key] ?? v;
  const offset = Object.fromEntries(Object.entries(m.offset ?? {}).map(([k, v]) => [k, e(`offset.${k}`, v)]));
  const limits = Object.fromEntries(Object.entries(m.limits ?? {}).map(([k, r]) => [k, (r as Range).map((v, i) => e(`limits.${k}.${i}`, v))]));
  const typed = Object.keys(m.typed ?? {});
  return {
    ...(Object.keys(offset).length ? { offset } : {}),
    ...(m.back ? { offset_z_away_from_second: true } : {}),
    ...(Object.keys(limits).length ? { limits } : {}),
    ...(typed.some((k) => k.startsWith('offset')) ? { offset_now: rounded(m.offset!) } : {}),
    ...(typed.some((k) => k.startsWith('limits')) ? { limits_now: m.limits } : {}),
    ...(m.ownLimits ? { limits_set_here: true } : {}),
  };
}

/** A position's joints, as position_save takes them, and what no longer fits, if something doesn't. */
function showPosition(p: PositionData) {
  const joints = new Map<string, Record<string, unknown>>();
  for (const { mate, key, value, typed } of positionJoints(p)) joints.set(mate.id, { ...(joints.get(mate.id) ?? { mate: mate.id }), [key]: typed ?? r3([value])[0] });
  const problem = positionProblem(p);
  return { id: p.id, name: p.name, ...(joints.size ? { joints: [...joints.values()] } : {}), ...(problem ? { no_longer_fits: problem } : {}) };
}

const axisOf = (a: PatternData['axis']) => (typeof a === 'string' ? a : endOf(a.instance, a.connector));
const showPatterns = () => [
  ...(asm().patterns ?? []).map((p) => ({ id: p.id, name: p.name, type: p.type, instances: p.of, axis: axisOf(p.axis), ...(p.type === 'linear' ? { spacing: p.typed?.spacing ?? p.spacing } : { degrees: p.typed?.degrees ?? p.degrees }), count: p.typed?.count ?? p.count, ...(p.typed ? { now: { count: p.count, ...(p.type === 'linear' ? { spacing: p.spacing } : { degrees: p.degrees }) } } : {}), ...(patternProblem(p) ?? mateFailures().get(p.id) ? { problem: patternProblem(p) ?? mateFailures().get(p.id) } : {}), ...(p.suppressed ? { suppressed: true } : {}) })),
  ...(asm().replicates ?? []).map((r) => ({ id: r.id, name: r.name, type: 'replicate', instances: r.of, at: endOf(r.target, r.connector), copies: copies().filter((c) => c.from === r.id).length, ...(mateFailures().get(r.id) ? { problem: mateFailures().get(r.id) } : {}), ...(r.suppressed ? { suppressed: true } : {}) })),
];

/** A subassembly by its id or name. */
const findSub = (id: unknown) => (asm().subs ?? []).find((s) => !isInner(s.id) && (s.id === id || subName(s) === id));

/** A mate, group, relation or pattern of a subassembly is changed where it's from. */
const ownThing = (id: unknown) => { if (typeof id === 'string' && isInner(id)) throw new Refused(`${id} belongs to subassembly ${topOf(id)}. Open its assembly to change it.`); };

function showAssembly() {
  const joints = jointValues();
  return {
    ...(asm().subs?.length ? { subassemblies: asm().subs!.filter((s) => !isInner(s.id)).map((s) => ({ id: s.id, name: subName(s), assembly: tabs().find((t) => t.id === s.tab)?.name ?? null, ...(subFixed(s) ? { fixed: true } : {}), ...(s.locked ? { locked: true } : {}), ...(subProblem(s) ? { problem: subProblem(s) } : {}) })) } : {}),
    instances: asm().instances.map((i) => ({
      id: i.id,
      name: instanceName(i),
      part_studio: tabs().find((t) => t.id === i.tab)?.name ?? null,
      position: r3(i.pose.p),
      x: r3(quatRotate(i.pose.q, [1, 0, 0])),
      z: r3(quatRotate(i.pose.q, [0, 0, 1])),
      ...(i.fixed ? { fixed: true } : {}),
      ...(i.hidden ? { hidden: true } : {}),
      ...(i.typed ? { size: standardOf(i.tab)?.size, size_by: i.typed } : {}),
      ...(instanceProblem(i) ? { problem: instanceProblem(i) } : {}),
    })),
    mates: asm().mates.map((m) => ({
      id: m.id,
      name: m.name,
      type: m.type,
      first: endOf(m.a, m.ca),
      second: endOf(m.b, m.cb),
      ...(TWO_SIDED.includes(m.type) ? { flip: m.flip } : m.flip ? { flip: true } : {}),
      ...(m.quarter ? { quarter: m.quarter } : {}),
      ...typedMate(m),
      ...(joints.has(m.id) ? { now: rounded(joints.get(m.id)!) } : {}),
      ...(m.suppressed ? { suppressed: true } : {}),
      ...(mateFailures().get(m.id) ? { problem: mateFailures().get(m.id) } : {}),
    })),
    ...(asm().groups?.length ? { groups: asm().groups!.map((g) => ({ id: g.id, name: g.name, instances: Object.keys(g.poses), ...(g.suppressed ? { suppressed: true } : {}), ...(mateFailures().get(g.id) ? { problem: mateFailures().get(g.id) } : {}) })) } : {}),
    ...(asm().relations?.length ? { relations: asm().relations!.map((r) => {
      const { id, name, type, first, second, teeth, ratio, radius, perTurn, reverse } = r, rests = relationRests(asm(), r), problem = mateFailures().get(id);
      return { id, name, type, first, ...(type === 'screw' ? {} : { second }), ...(teeth ? { teeth: teeth.map((v, i) => r.typed?.[`teeth.${i}`] ?? v) } : {}), ...(ratio !== undefined && !teeth ? { ratio: r.typed?.ratio ?? ratio } : {}), ...(radius !== undefined ? { radius: r.typed?.radius ?? radius } : {}), ...(perTurn !== undefined ? { per_turn: r.typed?.perTurn ?? perTurn } : {}), ...(r.typed ? { now: teeth ?? ratio ?? radius ?? perTurn } : {}), reverse, means: relationWords(r, asm().mates), ...(r.suppressed ? { suppressed: true } : {}), ...(rests ? { rests } : {}), ...(problem ? { problem } : {}) };
    }) } : {}),
    ways_to_move: asmFreedom(),
    ...(asm().patterns?.length || asm().replicates?.length ? { patterns: showPatterns() } : {}),
    ...(asm().positions?.length ? { positions: asm().positions!.map(showPosition) } : {}),
    ...(asm().loads ? { joint_loads: { ...asm().loads, note: 'What assembly_loads goes by.' } } : {}),
    ...(asm().explodes?.length ? { exploded_views: asm().explodes!.map((x) => ({ id: x.id, name: x.name, steps: x.steps })) } : {}),
  };
}

/** The lists of an assembly, whose things have ids. */
const LISTS = ['instances', 'mates', 'groups', 'relations', 'patterns', 'positions', 'exploded_views'] as const;
/** More of one list than this isn't told one by one. */
const MANY = 40;
/** What there is to say of the model besides failures. Of a feature that changed nothing, its step says so. */
const notesOf = (list: string[]) => [...besidesIdle(list), ...doc.steps.filter((s) => s.idle).map((s) => `f${s.id} (${s.name}): ${s.idle}`)];

/**
 * A change's answer: what was done, what's different for it, and what's wrong. assembly_show gives all there is, which is
 * a lot to read after each step. Something new is told whole, and of the rest only what changed, with null for what it
 * doesn't have any more.
 */
async function assemblyChange(run: () => object | void | Promise<object | void>): Promise<Answer> {
  const before: any = showAssembly();
  const said = (await run()) ?? {};
  const after: any = showAssembly();
  const changed: Record<string, unknown> = {}, gone: string[] = [];
  for (const list of LISTS) {
    const was = new Map<string, any>((before[list] ?? []).map((x: any) => [x.id, x])), now: any[] = after[list] ?? [];
    const out = now.flatMap((x) => {
      const old = was.get(x.id);
      was.delete(x.id);
      if (!old) return [x];
      const keys = [...new Set([...Object.keys(old), ...Object.keys(x)])].filter((k) => k !== 'problem' && k !== 'no_longer_fits' && JSON.stringify(old[k]) !== JSON.stringify(x[k]));
      return keys.length ? [{ id: x.id, name: x.name, ...Object.fromEntries(keys.map((k) => [k, x[k] ?? null])) }] : [];
    });
    if (out.length) changed[list] = out.slice(0, MANY);
    if (out.length > MANY) changed[`more_${list}`] = `${out.length - MANY} more changed. assembly_show has them.`;
    gone.push(...was.keys());
  }
  const wrong = [
    ...LISTS.flatMap((list) => (after[list] ?? []).filter((x: any) => x.problem || x.no_longer_fits).map((x: any) => ({ id: x.id, name: x.name, problem: x.problem ?? x.no_longer_fits }))),
  ];
  // A batch takes the id of what a step made from the first field, so what else there is comes after the ways to move.
  return say({ ...said, ways_to_move: after.ways_to_move, ...(Object.keys(changed).length ? { changed } : gone.length ? {} : { changed: 'nothing' }), ...(gone.length ? { deleted: gone } : {}), ...(wrong.length ? { problems: wrong } : {}) });
}

/** A number, or an expression of the shared variables with what it comes to. */
async function amount(v: unknown, what: string): Promise<{ now: number; typed?: string }> {
  if (typeof v === 'number' && Number.isFinite(v)) return { now: v };
  if (typeof v !== 'string' || !v.trim()) throw new Refused(`${what} has to be a number, or an expression of the shared variables such as "stroke / 2".`);
  const e = numberOr(v);
  if (typeof e === 'number') return { now: e };
  const now = await numberFor(e);
  if (typeof now !== 'number') throw new Refused(`${what} is "${e}", which can't be worked out. ${now.why} shared_variables lists those there are.`);
  return { now, typed: e };
}

/** An offset and limits as they're kept, with what was typed. Either replaces all the mate had of it. */
async function amountsOf(a: any, was: Record<string, string>): Promise<Partial<MateDraft>> {
  const out: Partial<MateDraft> = {}, typed = { ...was };
  const take = async (key: string, v: unknown) => { const x = await amount(v, key.replace(/^limits\.(\w+)\.(\d)$/, (_, k, n) => `The ${n === '0' ? 'least' : 'most'} ${k}`)); if (x.typed) typed[key] = x.typed; return x.now; };
  const forget = (what: string) => { for (const k of Object.keys(typed)) if (k.startsWith(`${what}.`)) delete typed[k]; };
  if (a.offset !== undefined) {
    forget('offset');
    const offset: Offset = {};
    for (const [k, v] of Object.entries(a.offset ?? {})) offset[k as keyof Offset] = await take(`offset.${k}`, v);
    out.offset = offset;
  }
  if (a.limits !== undefined) {
    forget('limits');
    const limits: Limits = {};
    for (const [k, r] of Object.entries(a.limits ?? {})) {
      if (!Array.isArray(r) || r.length !== 2) throw new Refused(`The limits of ${k} are [least, most], with null for none.`);
      limits[k as keyof Limits] = [r[0] === null ? null : await take(`limits.${k}.0`, r[0]), r[1] === null ? null : await take(`limits.${k}.1`, r[1])] as Range;
    }
    out.limits = limits;
  }
  return { ...out, typed };
}

/** Gives a subassembly's mate limits of its own in the assembly above, or with null the subassembly's again. */
async function limitHere(m: MateData, a: any) {
  const other = Object.keys(a).filter((k) => k !== 'id' && k !== 'limits' && a[k] !== undefined);
  if (other.length || a.limits === undefined) throw new Refused(`${m.id} belongs to subassembly ${topOf(m.id)}, so only its limits can be set here, not ${other.join(' or ') || 'nothing'}. Open its assembly to change the rest.`);
  if (!limitedHere(m)) throw new Refused(m.suppressed ? `${m.name} is suppressed, or its subassembly is locked, so it doesn't move here.` : `${m.name} is a ${m.type} mate, which takes no limits.`);
  const takes = MATE_LIMITS[m.type] as string[], wrong = Object.keys(a.limits ?? {}).filter((k) => !takes.includes(k));
  if (wrong.length) throw new Refused(`${m.name} takes limits of ${takes.join(' and ')}, not ${wrong.join(' or ')}.`);
  const amounts = a.limits === null ? null : await amountsOf({ limits: a.limits }, m.typed ?? {});
  editMate(m.id);
  const why = amounts ? (updateDraft(amounts), null) : await theirLimits(), draft = mateDraft()!;
  if (why || draft.error) {
    cancelMate();
    throw new Refused(why ?? `Those limits can't hold, so nothing changed. ${draft.error}`);
  }
  acceptMate();
  return { mate: m.id };
}

async function setMate(a: any) {
  const was = a.id === undefined ? null : asm().mates.find((m) => m.id === a.id);
  if (was === undefined) throw new Refused(`There's no mate ${a.id}. assembly_show lists them.`);
  if (was && isInner(was.id)) return limitHere(was, a);
  if (!was && (!a.type || !a.first || !a.second)) throw new Refused('A new mate needs a type, a first connector and a second.');
  // Read before a dialog's draft is started, so a connector that isn't there leaves nothing half done.
  const first = a.first && connectorFrom(a.first), second = a.second && connectorFrom(a.second);
  const ends = [first?.instance ?? was?.a, second?.instance ?? was?.b];
  if (ends[0] === ends[1]) throw new Refused('A mate is between two instances.');
  const amounts = await amountsOf(a, was?.typed ?? {});
  if (was) editMate(was.id);
  else startMate(a.type);
  const to: Partial<MateDraft> = {};
  if (was && a.type) to.type = a.type;
  if (first) to.first = first;
  if (second) to.second = second;
  Object.assign(to, amounts);
  for (const k of ['flip', 'quarter', 'name', 'suppressed'] as const) if (a[k] !== undefined) (to as any)[k] = a[k];
  // Where nobody says which, it goes on the side a click would have it on.
  const found = was ? null : sideOfDraft({ ...mateDraft()!, ...to } as MateDraft, false), chosen = a.flip === undefined && TWO_SIDED.includes(a.type) ? found : null;
  if (chosen) Object.assign(to, chosen.side, a.quarter === undefined ? {} : { quarter: a.quarter });
  // Told a side, parts that already sit there still aren't turned about it.
  else if (found?.side.keep) Object.assign(to, { keep: found.side.keep }, a.quarter === undefined && (a.flip ?? found.side.flip) === found.side.flip ? { quarter: found.side.quarter } : {}, a.flip === undefined ? { flip: found.side.flip } : {});
  if (a.offset_z_away_from_second !== undefined) to.back = a.offset_z_away_from_second || undefined;
  updateDraft(to);
  const draft = mateDraft()!;
  if (draft.error) {
    cancelMate();
    throw new Refused(`That mate can't hold, so nothing changed. ${draft.error}`);
  }
  acceptMate();
  return {
    mate: draft.id,
    ...(chosen ? { side_chosen: {
      flip: draft.flip, quarter: draft.quarter, ...(chosen.side.keep ? { stays: 'They already sat right, so they weren\'t turned.' } : {}), ...(MATE_OFFSETS[draft.type]?.includes('z') && draft.back === chosen.side.back ? { offset_z: 'positive takes them apart' } : {}),
      ...(chosen.inside ? { note: 'The two are partly inside each other on this side as well, at least at some turn. assembly_check says how much, where they are now.' } : {}),
    } } : {}),
  };
}

/** What says how fast, by type, and what each is kept as. */
const RATES = { gear: ['teeth', 'ratio'], rack: ['radius', 'per_turn'], screw: ['per_turn'], linear: ['ratio'] } as const;

/** Adds a relation between two mates, or changes one. */
async function coupleMates(a: any) {
  const was = a.id === undefined ? null : asm().relations?.find((r) => r.id === a.id);
  if (was === undefined) throw new Refused(`There's no relation ${a.id}. assembly_show lists them.`);
  const type = (a.type ?? was?.type) as keyof typeof RATES;
  if (!Object.hasOwn(RATES, type ?? '')) throw new Refused('A relation is a gear, a rack, a screw or linear. Say which in type.');
  const other = !was || was.type !== type;
  const mate = (ref: unknown) => {
    const m = asm().mates.find((x) => x.id === ref) ?? asm().mates.find((x) => x.name === ref);
    if (!m) throw new Refused(`There's no mate ${ref}. assembly_show lists them.`);
    return m;
  };
  if (type === 'screw' && a.second !== undefined && mate(a.second) !== mate(a.first ?? was?.first)) throw new Refused('A screw is one cylindrical mate, which goes in first, so it has no second.');
  let first = a.first === undefined ? was?.first ?? null : mate(a.first).id, second = type === 'screw' ? null : a.second === undefined ? was?.second ?? null : mate(a.second).id;
  if (!first || (!second && type !== 'screw')) throw new Refused(type === 'screw' ? 'A screw needs a cylindrical mate, in first.' : 'A relation needs two mates, first and second.');
  // A rack whose slide is given first is still that rack.
  if (type === 'rack' && mate(first).type === 'slider' && mate(second).type === 'revolute') [first, second] = [second, first];
  const rates = RATES[type] as readonly string[], given = ['teeth', 'ratio', 'radius', 'per_turn'].filter((k) => a[k] !== undefined);
  const wrong = given.find((k) => !rates.includes(k));
  if (wrong) throw new Refused(`A ${type} relation takes ${rates.join(' or ')}, not ${wrong}.`);
  if (given.length > 1 || (!given.length && other)) throw new Refused(`A ${type} relation needs ${rates.length > 1 ? `either ${rates.join(' or ')}` : rates[0]}.`);
  if (given[0] === 'teeth' && !(Array.isArray(a.teeth) && a.teeth.length === 2)) throw new Refused('teeth is both counts, like [24, 12].');
  const typed: Record<string, string> = {}, numbers: number[] = [];
  for (const [i, v] of (given.length ? given[0] === 'teeth' ? a.teeth : [a[given[0]]] : []).entries()) {
    const x = await amount(v, given[0]);
    if (!(x.now > 0)) throw new Refused(`${given[0]} has to be above zero${x.typed ? `, and "${x.typed}" comes to ${r3([x.now])[0]}` : ''}. ${given[0] === 'teeth' ? 'teeth is both counts, like [24, 12].' : 'For the other direction, give reverse.'}`);
    if (x.typed) typed[given[0] === 'teeth' ? `teeth.${i}` : given[0] === 'per_turn' ? 'perTurn' : given[0]] = x.typed;
    numbers.push(x.now);
  }
  const to: Partial<RelationDraft> = { type, first, second: type === 'screw' ? first : second };
  if (given.length) Object.assign(to, { teeth: undefined, ratio: undefined, radius: undefined, perTurn: undefined, [given[0] === 'per_turn' ? 'perTurn' : given[0]]: given[0] === 'teeth' ? numbers : numbers[0], typed: Object.keys(typed).length ? typed : undefined });
  if (a.reverse !== undefined || (other && was)) to.reverse = a.reverse ?? type === 'gear';
  if (a.name !== undefined && String(a.name).trim()) to.name = String(a.name).trim();
  if (a.suppressed !== undefined) to.suppressed = a.suppressed;
  const r = setRelation(was?.id ?? null, to);
  if ('why' in r) throw new Refused(`That relation can't hold, so nothing changed. ${r.why}`);
  return { relation: r.id };
}

const rounded = (v: object) => Object.fromEntries(Object.entries(v).map(([k, x]) => [k, r3([x])[0]]));

function findMate(ref: unknown) {
  const m = asm().mates.find((x) => x.id === ref) ?? asm().mates.find((x) => x.name === ref);
  if (!m) throw new Refused(`There's no mate ${ref}. assembly_show lists them.`);
  return m;
}

/** Joints as they're asked to be, within their limits, and what was typed for those that are expressions. */
async function jointsFrom(list: any) {
  if (!Array.isArray(list) || !list.length) throw new Refused('Give joints, a list like [{"mate": "m4", "turn": 30}].');
  const to = new Map<string, JointValue>(), typed: Record<string, string> = {};
  for (const j of list) {
    const m = findMate(j?.mate);
    const takes: readonly string[] = MATE_LIMITS[m.type] ?? [];
    const given = Object.keys(j).filter((k) => k !== 'mate');
    if (!given.length || given.some((k) => !takes.includes(k))) throw new Refused(takes.length ? `${m.name} takes ${takes.join(' and ')}, as a number or an expression.` : `${m.name} is a ${m.type} mate, which has no turn or travel to set.`);
    if (m.suppressed || mateFailures().has(m.id)) throw new Refused(`${m.name} isn't holding, so it can't be moved.`);
    const at: JointValue = {};
    for (const k of given as (keyof JointValue)[]) {
      const v = await amount(j[k], `${m.name}'s ${k}`);
      inLimits(m, k, v.now);
      at[k] = v.now;
      if (v.typed) typed[`${m.id}.${k}`] = v.typed;
    }
    to.set(m.id, at);
  }
  return { to, typed };
}
function inLimits(m: MateData, k: keyof JointValue, v: number) {
  const [least, most] = m.limits?.[k] ?? [null, null];
  if ((least !== null && v < least - 1e-6) || (most !== null && v > most + 1e-6)) throw new Refused(`${m.name} goes from ${least ?? 'anywhere'} to ${most ?? 'anywhere'}, and ${v} is past that.`);
}

/** Moves joints to where they're asked to be. */
async function moveJoints(list: any) {
  const done = setJoints((await jointsFrom(list)).to);
  if (typeof done === 'string') throw new Refused(`The parts can't get there, so nothing changed. ${done}`);
  return alongWords([...new Set(done.along.map((j) => j.mate))]);
}
/** The joints that had to go along with the ones that were asked for, if any did. */
function alongWords(ids: string[]) {
  const names = ids.map((id) => `${asm().mates.find((m) => m.id === id)?.name ?? id} (${id})`);
  return names.length ? { went_along: `${names.join(', ')} had to move too, as the parts tie ${names.length === 1 ? 'it' : 'them'} to what was asked for: on the same axis between the same parts, or in a loop. Every other joint is where it was.` } : {};
}

function findPosition(ref: unknown) {
  const p = asm().positions?.find((x) => x.name === ref || x.id === ref);
  if (!p) throw new Refused(`There's no position ${ref}. There ${asm().positions?.length ? `are ${asm().positions!.map((x) => x.name).join(', ')}` : 'are none yet'}.`);
  return p;
}

/** Keeps a position: where the parts are, or with some joints somewhere else, which then may follow shared variables. */
async function keepPosition(a: any) {
  const name = String(a.name ?? '').trim();
  if (!name) throw new Refused('A position needs a name.');
  if (a.joints === undefined) return savePosition(name);
  const { to, typed } = await jointsFrom(a.joints);
  const at = jointPoses(to);
  if (typeof at === 'string') throw new Refused(`The parts can't get there, so nothing was kept. ${at}`);
  savePosition(name, { at, typed });
}

/** The instances a pattern or replicate copies, by id. */
function copied(list: unknown): string[] {
  if (!Array.isArray(list) || !list.length) throw new Refused('Give instances, the ids of those to copy.');
  return [...new Set(list.map((i) => findInstance(i).id))];
}

async function addPattern(a: any) {
  const was = a.id === undefined ? null : asm().patterns?.find((p) => p.id === a.id || p.name === a.id);
  if (was === undefined) throw new Refused(asm().replicates?.some((r) => r.id === a.id || r.name === a.id) ? `${a.id} is a replicate, which replicate_set changes.` : `There's no pattern ${a.id}. assembly_show lists them.`);
  if (!was && (!a.instances || !a.type)) throw new Refused('A new pattern needs instances and a type, linear or circular.');
  const type: PatternData['type'] = a.type ?? was!.type;
  if (type !== 'linear' && type !== 'circular') throw new Refused('A pattern is linear or circular.');
  const axis: PatternData['axis'] = a.axis === undefined ? was?.axis ?? (type === 'linear' ? 'x' : 'z') : typeof a.axis === 'string' ? a.axis : connectorFrom(a.axis);
  if (typeof axis === 'string' && !['x', 'y', 'z'].includes(axis)) throw new Refused('An axis is x, y or z, or a connector like {"instance": "i1", "face": key}, whose Z it goes along.');
  if (a.count === undefined && !was) throw new Refused('Give count, how many in all with the instances themselves, 2 or more.');
  const typed: Record<string, string> = { ...was?.typed }, numbers = { count: was?.count ?? 0, spacing: was?.spacing ?? 20, degrees: was?.degrees ?? 0 };
  for (const [key, what] of [['count', 'count'], ['spacing', 'spacing'], ['degrees', 'degrees']] as const) {
    if (a[key] === undefined) continue;
    const x = await amount(a[key], what);
    numbers[key] = key === 'count' && Math.abs(x.now - Math.round(x.now)) < 1e-6 ? Math.round(x.now) : x.now;
    delete typed[key];
    if (x.typed) typed[key] = x.typed;
  }
  const { count, spacing } = numbers;
  if (!Number.isInteger(count) || count < (typed.count ? 1 : 2) || count > 1000) throw new Refused(`count is how many there are in all with the instances themselves, a whole number from 2 to 1000${typed.count ? `, and "${typed.count}" comes to ${r3([count])[0]}` : ''}.`);
  // Evenly all round stays so when the count changes.
  if (!was && a.degrees === undefined) {
    numbers.degrees = 360 / count;
    if (typed.count) typed.degrees = `360 / (${typed.count})`;
  }
  const degrees = numbers.degrees;
  if (!was && type === 'linear' && a.spacing === undefined) throw new Refused('A linear pattern needs its spacing, in mm between copies.');
  const id = was?.id ?? `p${asm().next}`;
  setPattern({ id, name: a.name ?? was?.name ?? '', of: a.instances ? copied(a.instances) : was!.of, type, axis, spacing, degrees, count, ...(Object.keys(typed).length ? { typed } : {}), suppressed: a.suppressed ?? was?.suppressed ?? false });
  return { pattern: id, copies: copies().filter((c) => c.from === id).length };
}

function addReplicate(a: any) {
  const was = a.id === undefined ? null : asm().replicates?.find((r) => r.id === a.id || r.name === a.id);
  if (was === undefined) throw new Refused(asm().patterns?.some((p) => p.id === a.id || p.name === a.id) ? `${a.id} is a pattern, which pattern_set changes.` : `There's no replicate ${a.id}. assembly_show lists them.`);
  if (!was && (!a.instances || !a.at)) throw new Refused('A new replicate needs instances and at, the face they are at, such as the hole a screw is in.');
  const at = a.at ? connectorFrom(a.at) : { instance: was!.target, connector: was!.connector }, of = a.instances ? copied(a.instances) : was!.of;
  if (of.includes(at.instance)) throw new Refused('The face has to be on the part the copies go on, not on one being copied.');
  if (at.connector.kind !== 'face') throw new Refused('A replicate goes from one face to those like it, so give a face without across.');
  const { i, part } = facesOf(at.instance), whole = a.at ? undefined : was?.whole, places = replicatePlaces(part, at.connector, whole).length;
  if (!places) throw new Refused(`${instanceName(i)} has no other face like ${at.connector.ref}, so there's nowhere to put copies. Holes are alike if they have the same radius and point the same way, and flat faces if they face the same way.`);
  const id = was?.id ?? `r${asm().next}`;
  setReplicate({ id, name: a.name ?? was?.name ?? '', of, target: at.instance, connector: at.connector, suppressed: a.suppressed ?? was?.suppressed ?? false, ...(whole ? { whole } : {}) });
  const mated = replicateFrom(asm(), { of, target: at.instance, connector: at.connector, whole }, part)?.mated;
  return { replicate: id, places, copies: copies().filter((c) => c.from === id).length, ...(mated ? {} : { note: `No mate holds those instances to ${instanceName(i)}, so the copies are placed as if they were at the face you gave.` }) };
}

const standardKind = (v: unknown) => {
  const k = STANDARD.find((x) => [x.kind, x.standard, x.name].some((n) => n && n.toLowerCase().replace(/\s/g, '') === String(v ?? '').toLowerCase().replace(/\s/g, '')));
  if (!k) throw new Refused(`There's no standard part ${v}. The kinds are ${STANDARD.map((x) => `${x.kind} (${x.name})`).join(', ')}.`);
  return k.kind;
};
/** The kinds there are, or all of one: a line for each size, short enough to read whole. */
function listStandard(of?: StandardKind) {
  if (!of) return { kinds: STANDARD.map((k) => { const s = sizesOf(k.kind); return { kind: k.kind, name: k.standard ? `${k.name} ${k.standard}` : k.name, sizes: s.join(' ') }; }), more: 'Give a kind for its lengths and main sizes.' };
  const row = (size: string) => ({ size, ...(isScrew(of) ? { lengths: lengthsOf(of, size).join(' ') } : {}), mm: Object.fromEntries(Object.entries((TABLES[of] as Record<string, Record<string, number>>)[size]).filter(([k]) => !['from', 'to', 'v', 'r'].includes(k))) });
  return { kind: of, name: fullName({ kind: of, size: '' }).trim(), sizes: sizesOf(of).map(row) };
}

/** Puts a standard part in, in a hole if one's given, with its size and length from the hole where they're left out. */
async function addStandard(a: any) {
  const kind = standardKind(a.kind), size = a.size === undefined ? undefined : String(a.size).replace(/^m/, 'M');
  if ((a.face === undefined) !== (a.instance === undefined)) throw new Refused('A place is an instance and the face of a hole or shaft on it, both.');
  const given = a.face === undefined ? null : placeOn(findInstance(a.instance).id, a.face, a.other_side);
  if (typeof given === 'string') throw new Refused(given);
  let place = given && throughRing(given, { kind });
  if (!place && (a.every_like_hole || a.other_side)) throw new Refused('That needs the hole it goes in: an instance and a face.');
  const hole = place && fitFor(place, kind), fits = hole?.fits;
  const spec: StandardSpec = { kind, size: size ?? (fits && sizesOf(kind).includes(fits.size) ? fits.size : '') };
  // What its size goes by picks it, so all that's needed is one of its kind to start from.
  if (a.size_by && !spec.size) spec.size = kind === 'bearing' ? '608' : 'M5';
  if (!spec.size) throw new Refused(place ? `No size can be told from that hole${hole?.words ? `, ${hole.words}` : ''}. Give one: ${sizesOf(kind).join(', ')}.` : `Give a size: ${sizesOf(kind).join(', ')}.`);
  if (!sizesOf(kind).includes(spec.size)) throw new Refused(specProblem(spec)!);
  /** On the washers that lie on the hole there. Its size has to be known. */
  const settled = (p: Place) => layOn(p, spec, a.other_side !== undefined);
  let why: string | undefined, where = place, sizing: { by: Record<string, string>; wants: object } | undefined;
  const long = () => {
    const found = place && lengthAt(settled(place), spec);
    if (!found) throw new Refused(`${place ? 'How long it should be can\'t be told from what\'s along the hole. ' : ''}Give a length: ${lengthsOf(kind, spec.size).join(', ')}.`);
    why = found.words;
    return found.length;
  };
  if (a.length !== undefined) spec.length = Number(a.length);
  if (a.size_by !== undefined) {
    if (!a.size_by || typeof a.size_by !== 'object') throw new Refused('size_by is like {"bore": "shaft_d"} or {"thread": "screw_d", "length": "plate + 8"}.');
    if (a.length !== undefined && a.size_by.length !== undefined) throw new Refused('Its length is given twice.');
    const found = await workOutSize(spec, a.size_by, a.length === undefined ? (size) => { spec.size = size; return long(); } : undefined);
    if (typeof found === 'string') throw new Refused(found);
    Object.assign(spec, found.spec);
    sizing = { by: found.by, wants: found.wants };
  } else if (a.length === undefined && isScrew(kind)) spec.length = long();
  if (place) place = where = settled(place);
  const clear = place && !specProblem(spec) && typeof seatOf({ spec, place }) !== 'string' ? await sideFor(sizing?.by.length ? { ...a, length: spec.length } : a, spec, place) : null;
  if (clear?.place) { where = clear.place; if (!sizing?.by.length) spec.length = clear.length ?? spec.length; if (clear.words) why = clear.words; }
  const like = where ? placesLike({ spec, place: where }) : 0, under = where && where.instance !== given?.instance ? instanceById(where.instance) : null, along = a.every_like_hole && where && !like ? alongWith(where.instance, true) : null;
  if (under && a.every_like_hole && !like && !along) throw new Refused(`It would lie on ${instanceName(under)}, which is only in that one hole. Put that in every hole like it first, or add one to each hole.`);
  const made = await insertStandard(spec, where, !!a.every_like_hole, sizing);
  if (typeof made === 'string') throw new Refused(made);
  // A washer may lie on the hole's other end, which is the one that was meant then.
  const across = given && !under && a.other_side === undefined && where === place ? placeOn(findInstance(a.instance).id, a.face, true) : null, there = across && typeof across !== 'string' ? layOn(across, spec, true) : null;
  const washer = (p: Place) => { const i = instanceById(p.instance); return i && standardOf(i.tab)?.kind === 'iso7089' ? i : null; }, beyond = there && !washer(given!) ? washer(there) : null;
  return {
    added: made.instances, ...(made.mates.length ? { mates: made.mates } : {}), ...(made.replicate ? { replicate: made.replicate, copies: like } : {}), ...(along ? { copied_by: along.from, copies: along.poses.length } : {}), ...(under ? { lies_on: `${under.id} ${instanceName(under)}` } : {}), ...(beyond ? { on_the_other_side: `${beyond.id} ${instanceName(beyond)} lies on the hole\'s other end. To have this on it, undo this and give other_side: true.` } : {}), part: fullName(spec), ...(sizing ? { size_by: sizing.by } : {}),
    ...(hole?.words ? { hole: hole.words } : {}), ...(why ? { length_picked: why } : {}), ...(like && !made.replicate ? { like_holes: like } : {}), ...(made.note ? { note: made.note } : {}),
    ...clear?.said,
  };
}

/**
 * Whether a standard part has room where it's to go. A hole that's open at both ends takes it from either side: with
 * something in the way on the one it would go on, and nothing on the other, it goes there. Otherwise it's said.
 */
async function sideFor(a: any, spec: StandardSpec, place: Place): Promise<{ place?: Place; length?: number; words?: string; said: object }> {
  let engine: Engine | null = null;
  const look = (s: StandardSpec, p: Place) => blockedBy(s, p, !!a.every_like_hole, () => (engine ??= new Engine()));
  try {
    const here = await look(spec, place);
    if (!here.by.length) return { said: here.unknown ? { could_not_be_checked: `${here.unknown} ${here.unknown === 1 ? 'pair' : 'pairs'} with what's around it. assembly_check says more.` } : {} };
    const across = placeOn(findInstance(a.instance).id, a.face, !a.other_side), other = typeof across === 'string' ? across : layOn(across, spec, true), into = here.by.slice(0, SOME), there = a.other_side ? 'without other_side' : 'with other_side';
    let found: ReturnType<typeof lengthAt> = null, free: Awaited<ReturnType<typeof look>> | null = null;
    if (typeof other !== 'string') {
      // From the other end there's another way for it to go, so it may take another length.
      found = a.length === undefined && isScrew(spec.kind) ? lengthAt(other, spec) : null;
      if (typeof seatOf({ spec, place: other }) !== 'string') free = await look({ ...spec, ...(found ? { length: found.length } : {}) }, other);
    }
    const open = !!free && !free.by.length && !free.unknown;
    if (open && a.other_side === undefined) return { place: other as Place, ...(found ? { length: found.length, words: found.words } : {}), said: { side: `It's on the hole's other side, as on this one it would run into ${listed(into.map((x) => x.name))}. Give other_side: false to have it here all the same.` } };
    return { said: { runs_into: into, remedy: open ? `It has room on the hole's other side: undo this and add it ${there}.` : free ? 'It has no room on the hole\'s other side either, so give another size or length, or make room.' : 'The hole is only open at this end, so give another size or length, or make room.' } };
  } finally {
    (engine as Engine | null)?.dispose();
  }
}

/** How long a check over a travel may take when Claude asks for it, in ms, as it waits for the answer. */
const PATIENCE = 50_000;
/** The instances a name stands for: one by its id or name, or all of a part's. */
function instancesCalled(ref: unknown): string[] {
  // The checks themselves say a part's name with its number, or a copy's.
  const copy = /^(.*) <copy (\d+)>$/.exec(String(ref)), of = copies().find((c, n) => c.id === ref || (copy && n + 1 === Number(copy[2]) && partOf(c.of)?.label === copy[1]))?.of.id;
  const all = asm().instances.filter((x) => x.id === ref || x.id === of || instanceCalled(ref)?.id === x.id || x.name === ref || `${partOf(x)?.label} <${x.number}>` === ref);
  const out = all.length ? all : asm().instances.filter((x) => partOf(x)?.label === ref);
  return out.length ? out.map((x) => x.id) : [findInstance(ref).id];
}
/** Which pairs a check is asked to be of. */
function onlyOf(a: any): Only {
  const out: Only = {};
  if (a.parts !== undefined) {
    if (!Array.isArray(a.parts) || !a.parts.length) throw new Refused('Give parts as a list of instances, by their ids or names.');
    out.parts = a.parts.flatMap(instancesCalled);
  }
  if (a.pairs !== undefined) {
    if (!Array.isArray(a.pairs) || !a.pairs.length || a.pairs.some((p: unknown) => !Array.isArray(p) || p.length !== 2)) throw new Refused('Give pairs as a list of twos, like [["Planet", "Ring"]].');
    out.pairs = a.pairs.flatMap(([x, y]: unknown[]) => instancesCalled(x).flatMap((i) => instancesCalled(y).map((j): [string, string] => [i, j])));
  }
  return out;
}
/** Which parts run into each other on the way of a joint, or between two named positions, and how close the others come. */
async function checkWay(a: any) {
  if (a.go_on) {
    if (Object.keys(a).some((k) => k !== 'go_on' && a[k] !== undefined)) throw new Refused('go_on goes on with the last check as it was, so give nothing else with it.');
    if (!canGoOn()) throw new Refused(travel() && travelStale() ? 'The assembly has changed since that check, so start it again.' : "There's no check that ended early to go on with.");
    const why = await goOn(PATIENCE);
    if (why) throw new Refused(why);
    return toldWay();
  }
  const steps = a.steps ?? 25;
  if (!Number.isInteger(steps) || steps < 2 || steps > 200) throw new Refused('steps is how many places on the way to check, both ends with them: 2 to 200.');
  let way: Way | string;
  if (a.joint === undefined) {
    if (a.from === undefined || a.to === undefined) throw new Refused('Give a joint, a mate that moves, with from and to, or two named positions as from and to.');
    way = await positionWay(findPosition(a.from), findPosition(a.to), steps);
  } else {
    const m = findMate(a.joint), takes = (MATE_LIMITS[m.type] ?? []) as (keyof JointValue)[];
    if (!takes.length) throw new Refused(`${m.name} is a ${m.type} mate, which has no turn or travel to go along.`);
    if (m.suppressed || mateFailures().has(m.id)) throw new Refused(`${m.name} isn't holding, so it can't be moved.`);
    const key = (a.along ?? (takes.length === 1 ? takes[0] : null)) as keyof JointValue | null;
    if (!key || !takes.includes(key)) throw new Refused(`Say along which ${m.name} goes: ${takes.join(' or ')}.`);
    const end = async (v: unknown, n: 0 | 1) => {
      const limit = m.limits?.[key]?.[n] ?? null;
      if (v === undefined && limit === null) throw new Refused(`${m.name} has no ${n ? 'most' : 'least'} ${key}, so say ${n ? 'to' : 'from'} where.`);
      const to = v === undefined ? limit! : (await amount(v, n ? 'to' : 'from')).now;
      inLimits(m, key, to);
      return to;
    };
    way = await jointWay(m, key, await end(a.from, 0), await end(a.to, 1), steps);
  }
  if (typeof way === 'string') throw new Refused(way);
  const why = await checkTravel(way, PATIENCE, onlyOf(a));
  if (why) throw new Refused(why);
  return toldWay();
}
/** What the last check over a travel found. */
function toldWay() {
  const t = travel()!, total = t.way.places.length;
  const joints = (place: number) => ({ place: place + 1, joints: Object.entries(t.way.places[place].joints).map(([mate, v]) => ({ mate, ...rounded(v) })) });
  const gapOf = (c: Close) => (touching(c) ? { touching_or_nearly: true, gap_mm_at_most: Number(Math.max(c.gap + c.offBy, 1e-4).toFixed(4)) } : { gap_mm: Number(c.gap.toFixed(4)), off_by_up_to: Number(Math.max(c.offBy, 1e-4).toFixed(4)) });
  const n = t.clashes.length, some = `${t.checked < total ? `Only the first ${t.checked} of ${total}` : `All ${total}`} places were checked${t.checked < total ? ', as it was stopped or took too long. Call assembly_check with only go_on: true for the rest' : ''}.${t.only.parts || t.only.pairs ? ` Only the ${t.pairs === 1 ? 'pair' : `${t.pairs} pairs`} asked for ${t.pairs === 1 ? 'was' : 'were'} looked at.` : ''}`;
  return {
    ...alongWords(t.way.along ?? []),
    result: `${n ? `${pairs(n)} ${n === 1 ? 'runs' : 'run'} into each other on the way.` : t.unsure.length ? '' : t.checked ? 'No parts run into each other at the places checked.' : ''} ${t.unsure.length ? `${pairs(t.unsure.length)} couldn't be checked everywhere, so this isn't a clean result.` : ''} ${inThreads(t.threaded)} ${some} The parts are where they were. Pairs that keep still against each other aren't in this: assembly_check without a joint has them.${asm().instances.some((i) => i.hidden) ? ' Nor are hidden instances.' : ''}`.trim().replace(/ {2,}/g, ' '),
    run_into_each_other: t.clashes.map((c) => ({ a: c.a, b: c.b, worst_mm3: r3([c.volume])[0], ...(c.offBy ? { off_by_up_to: c.offBy } : {}), worst_at: joints(c.place), at_places: c.places, from_to: stretches(c, t.checked).map((s) => ({ from: joints(s.from), to: joints(s.to), ...(s.before === null ? {} : { clear_before_at: joints(s.before) }), ...(s.after === null ? {} : { clear_after_at: joints(s.after) }) })) })),
    ...(t.unsure.length ? { could_not_be_checked: t.unsure.map((c) => ({ a: c.a, b: c.b, why: c.why, first_at: joints(c.place) })) } : {}),
    closest_otherwise: t.closest.map((c) => ({ a: c.a, b: c.b, ...gapOf(c), at: joints(c.place) })),
    // A pin in its bearing is close by design, so these don't push the others out of the closest.
    ...(t.inPlace.length ? { turn_in_place_with_the_same_gap: t.inPlace.slice(0, MANY).map((c) => ({ a: c.a, b: c.b, ...gapOf(c) })), ...(t.inPlace.length > MANY ? { more_turn_in_place: t.inPlace.length - MANY } : {}) } : {}),
  };
}

/** What everything weighs together, and what's left out of that for want of a material. */
function massWords() {
  const { grams, without } = partsMass();
  return { total_grams: grams === null ? null : r3([grams])[0], ...(without.length ? { without_a_mass: without.map((r) => ({ name: r.name, part_studio: r.studio, quantity: r.count, why: r.volume ? 'It has no material.' : 'It is a surface, which has no volume.' })), total_leaves_out: `${without.reduce((t, r) => t + r.count, 0)} parts` } : {}) };
}

/** What the joints hold against gravity, for what's kept with the assembly or what's asked instead. */
async function jointLoads(a: any) {
  const to: LoadsData = { ...loadsAsked() };
  if (a.down !== undefined) {
    if (!(['x', 'y', 'z', '-x', '-y', '-z'].includes(a.down) || (Array.isArray(a.down) && a.down.length === 3 && a.down.every(Number.isFinite) && Math.hypot(...a.down) > 1e-9))) throw new Refused('down is -z, x, -x, y, -y or z, or a direction like [0, 0.5, -1].');
    to.down = a.down;
  }
  if (a.payload === null) delete to.payload;
  else if (a.payload !== undefined) {
    const { grams, at } = a.payload;
    if (!(typeof grams === 'number' && grams > 0 && Number.isFinite(grams))) throw new Refused('A payload is {"grams": 500, "at": a mate or an instance}.');
    const m = asm().mates.find((x) => x.id === at) ?? asm().mates.find((x) => x.name === at);
    to.payload = { grams, at: m ? { mate: m.id } : { instance: findInstance(at).id } };
  }
  if (a.motors === null) delete to.motors;
  else if (a.motors !== undefined) {
    if (typeof a.motors !== 'object' || Array.isArray(a.motors)) throw new Refused('Give motors as mates and what each gives, like {"Shoulder": 2, "Lift": 50} in N m and N, or "20 kg cm".');
    const motors = { ...to.motors };
    for (const [ref, v] of Object.entries(a.motors)) {
      // One of a cylindrical mate's two ways is said after it, as in m4.turn.
      const [, name, way] = /^(.*?)(?:[. ](turn|travel))?$/s.exec(ref)!, m = asm().mates.find((x) => x.id === ref || x.name === ref) ?? findMate(name), takes: readonly string[] = MATE_LIMITS[m.type] ?? [], k = takes.length === 1 ? takes[0] : way;
      if (!k || !takes.includes(k)) throw new Refused(takes.length ? `${m.name} turns and travels, so say which, as in "${m.id}.turn".` : `${m.name} is a ${m.type} mate, which has no motor.`);
      if (v === null) { delete motors[`${m.id}.${k}`]; continue; }
      const gives = motorIn(String(v), k === 'turn');
      if (gives === null) throw new Refused(`${ref}: what a motor gives is a number of ${k === 'turn' ? 'N m, or like "20 kg cm"' : 'N'}, above 0.`);
      motors[`${m.id}.${k}`] = gives;
    }
    to.motors = motors;
  }
  if (a.keep) askLoads(to);
  const found = (await findLoads(to, a.worst !== false))!, three = (v: number) => (Math.abs(v) < NONE ? 0 : Number(v.toPrecision(4)));
  if (!found.joints.length) throw new Refused('Nothing turns or slides here. Mate a part with a revolute, slider or cylindrical mate first.');
  const over = (key: string, v: number) => to.motors?.[key] !== undefined && Math.abs(v) > to.motors[key] * (1 + 1e-9);
  return {
    gravity: `9.81 m/s² ${downWords(to.down)}`,
    ...(to.payload ? { payload: `${to.payload.grams} g at ${payloadName(to.payload)}` } : {}),
    joints: found.joints.map((j) => {
      const motor = to.motors?.[j.key], past = [...(j.now !== null && over(j.key, j.now) ? ['now'] : []), ...j.places.filter((p) => over(j.key, p.load)).map((p) => p.name), ...(j.worst && over(j.key, j.worst.load) ? ['worst'] : [])];
      return {
        joint: j.name, mate: j.key, unit: j.turns ? 'N m' : 'N',
        ...(j.now === null ? { not_told: j.why } : { now: three(j.now) }),
        ...(j.places.length ? { positions: Object.fromEntries(j.places.map((p) => [p.name, three(p.load)])) } : {}),
        ...(j.worst ? { worst: three(j.worst.load), worst_at: j.worst.joints.length ? Object.fromEntries(j.worst.joints.map((x) => [x.name, `${r3([x.value])[0]} ${x.turns ? 'deg' : 'mm'}`])) : j.worst.sure ? 'everywhere' : 'nowhere more than nothing, as far as tried', worst_is: j.worst.sure ? 'certain' : `the most found in ${j.worst.tried} places, not proven` } : {}),
        ...(j.with.length ? { same_motor_as: j.with } : {}),
        ...(j.copies ? { copies: `${j.copies} more, each with a motor of its own. This is the one with the most.` } : {}),
        ...(motor !== undefined ? { motor_gives: motor, ...(past.length ? { too_weak: past } : {}) } : {}),
      };
    }),
    left_out: LEFT_OUT,
    ...(found.notes.length ? { notes: found.notes } : {}),
  };
}

/** An exploded view, by its id or name. */
function findExplode(ref: unknown) {
  const x = asm().explodes?.find((e) => e.id === ref || e.name === ref);
  if (!x) throw new Refused(`There's no exploded view ${ref}. assembly_show lists them.`);
  return x;
}

/** Sheet, views and dimensions as they'd be given back, with what each measures, and what's wrong or doesn't follow the model. */
const showDrawing = async () => {
  const d = drawingData()!, r = rendered();
  // What the app remembers of a view is its own. A tied one says where it is now.
  const views = d.drawing.views.map(({ made: _, ...v }) => {
    const s = r?.stands.get(v.id), now = v.point && !Array.isArray(v.point) ? s?.point : v.center && !Array.isArray(v.center) ? s?.center : undefined;
    return { ...v, ...(Array.isArray(v.breaks) ? { breaks: v.breaks.map(({ made: __, ...b }) => b) } : {}), ...(now ? { now_at: now.map((x) => Number(x.toFixed(4)) || 0) } : {}) };
  });
  const dimensions = d.drawing.dimensions.map(({ made: _, ...x }) => {
    const s = r?.dims.get(x.id);
    return { ...x, ...(s?.value !== undefined ? { value: s.value } : {}), ...(s?.says ? { says: s.says } : {}), ...(s?.why ? { follows: false } : {}) };
  });
  const loose = [...(r?.dims ?? [])].filter(([, s]) => s.why && !s.wrong && !s.off).map(([id, s]) => `dimension ${id}: ${s.why}`);
  const e = r?.extras, balloons = d.drawing.balloons?.map((b) => { const x = e?.balloons.get(b.id); return { ...b, ...(x ? { item: x.item, part: x.name } : {}) }; });
  return { of: d.source, ...d.drawing, views, dimensions, ...(balloons ? { balloons, not_numbered: await notNumbered(d) } : {}), ...(e?.rows.length ? { parts_list_says: e.rows.map((x, i) => ({ item: i + 1, count: x.count, name: x.name, material: x.material, grams_each: x.mass === null ? null : r3([x.mass])[0], ...(x.own === 'mass' ? { mass_was_typed: true } : {}) })) } : {}), next_id: undefined, ...(Object.keys(r?.filled ?? {}).length ? { title_filled_in: r!.filled } : {}), drawn_at: r?.scale, placed: r?.views.map(({ id, at, scale, box }) => ({ id, at, scale, box })), ...(r?.flat.length ? { flat_corners: r.flat.slice(0, 60).map(r3) } : {}), notes: [...(r?.notes ?? []), ...(r?.doubts ?? []), ...loose], ...(drawingError() ? { problem: drawingError() } : {}) };
};

/** Every instance and copy in an assembly, by its id. */
const instancesOf = async (tab: string) => (await placedParts(assemblyOf(tab), true)).uses.map((u) => u.id);

async function editDrawing(a: any) {
  const known: (keyof KernelDrawing)[] = ['sheet', 'projection', 'language', 'scale', 'auto_dimensions', 'views', 'dimensions', 'title', 'parts_list', 'balloons'];
  const wrong = Object.keys(a).filter((k) => k !== 'number_all' && !known.includes(k as keyof KernelDrawing));
  if (wrong.length) throw new Refused(`A drawing has no ${wrong.join(' or ')}. It has ${known.join(', ')} and number_all.`);
  if (a.views && !a.views.length) throw new Refused('A drawing needs at least one view.');
  const no = (why: string) => new Refused(`Nothing changed. ${why}${why.endsWith('.') ? '' : '.'}`);
  const sheet = wrongSheet(a);
  if (sheet) throw no(sheet);
  if ((a.parts_list || a.balloons?.length || a.number_all) && tabById(drawingData()!.source.tab)?.kind !== 'assembly') throw no('Only an assembly\'s drawing has a parts list and balloons');
  if (a.balloons !== undefined && !Array.isArray(a.balloons)) throw no('balloons has to be the whole list');
  if (a.number_all !== undefined && a.number_all !== true && a.number_all !== false && !(Array.isArray(a.number_all) && a.number_all.length)) throw no('number_all has to be true, for any view, or a list of views\' ids');
  if (a.parts_list && a.parts_list !== true) { const why = wrongList(a.parts_list); if (why) throw no(`parts_list${why}`); }
  // All of it is made and checked first, so that nothing wrong is ever kept.
  const was = drawingData()!, to: any = JSON.parse(JSON.stringify(was.drawing));
  for (const k of known) if (a[k] !== undefined) to[k] = k === 'title' ? { ...to.title, ...a.title } : JSON.parse(JSON.stringify(a[k]));
  if (a.parts_list !== undefined) { if (a.parts_list === true) to.parts_list = was.drawing.parts_list ?? {}; else if (!a.parts_list) delete to.parts_list; }
  if (a.balloons) to.balloons = to.balloons.map((x: any) => { if (!x || typeof x !== 'object') return x; const { item: _, part: __, ...b } = x; return b; });
  // What drawing_show adds to a dimension comes back with it.
  if (a.dimensions) to.dimensions = to.dimensions.map((x: any) => { if (!x || typeof x !== 'object') return x; const { value: _, follows: __, made: ___, says: ____, ...d } = x; return d; });
  if (a.views) to.views = to.views.map((x: any) => { if (!x || typeof x !== 'object' || Array.isArray(x)) return x; const { now_at: _, made: __, ...v } = x; if (Array.isArray(v.breaks)) v.breaks = v.breaks.map((b: any) => { if (!b || typeof b !== 'object') return b; const { made: ___, ...c } = b; return c; }); return v; });
  let next = Math.max(to.next_id ?? 1, 1 + Math.max(0, ...[...to.views, ...to.dimensions, ...(to.balloons ?? [])].map((x: any) => Number(x?.id) || 0)));
  for (const x of [...to.views, ...to.dimensions, ...(to.balloons ?? [])]) if (x && typeof x === 'object' && x.id === undefined) x.id = next++;
  to.next_id = next;
  if (a.views) to.views.forEach((v: unknown, i: number) => { const why = wrongView(v, to.views); if (why) throw no(`views[${i}]${why}`); });
  if (a.views) {
    try { to.views = await tieViews(to.views); } catch (e) { throw no((e as Error).message); }
  }
  let made: number[] = [];
  if (a.dimensions) {
    const ids = to.views.concat(to.dimensions).map((x: any) => x?.id);
    to.dimensions.forEach((d: any, i: number) => {
      const why = wrongDimension(d, to.views) ?? (ids.indexOf(d.id) !== ids.lastIndexOf(d.id) ? `.id is ${d.id}, which something else has` : null);
      if (why) throw no(`dimensions[${i}]${why}`);
    });
    try {
      ({ dims: to.dimensions, made } = await tieDimensions(to.dimensions, to.views));
    } catch (e) {
      throw no((e as Error).message);
    }
  } else {
    // A dimension goes with its view.
    const there = new Set(to.views.map((v: any) => v.id));
    to.dimensions = to.dimensions.filter((x: any) => there.has(x.view));
  }
  if (a.balloons) {
    const ids = [...to.views, ...to.dimensions, ...to.balloons].map((x: any) => x?.id), there = await instancesOf(was.source.tab);
    to.balloons.forEach((b: any, i: number) => {
      const why = wrongBalloon(b, to.views) ?? (ids.indexOf(b.id) !== ids.lastIndexOf(b.id) ? `.id is ${b.id}, which something else has` : !there.includes(b.instance) && !was.drawing.balloons?.some((x) => x.id === b.id && x.instance === b.instance) ? `.instance is "${b.instance}", and the assembly has ${there.join(', ')}` : null);
      if (why) throw no(`balloons[${i}]${why}`);
    });
    if (!to.balloons.length) delete to.balloons;
  } else if (to.balloons) {
    to.balloons = to.balloons.filter((b: any) => to.views.some((v: any) => v.id === b.view));
    if (!to.balloons.length) delete to.balloons;
  }
  if (Array.isArray(a.number_all)) { const v = a.number_all.find((x: unknown) => !to.views.some((y: any) => y.id === x)); if (v !== undefined) throw no(`number_all has ${JSON.stringify(v)}, and the views are ${to.views.map((x: any) => x.id).join(', ')}`); }
  if (drawingData() !== was) throw no('The person changed the drawing meanwhile. Look at it again with drawing_show');
  let why: string | null = null;
  const ok = await changeDrawing((d) => { d.drawing = to; }, false, (e) => { why = e; },
    (notes) => viewLeftOff(notes) ?? dimensionLeftOff(notes, made)?.replace(/^dimension (\d+)/, (_, id) => `dimensions[${to.dimensions.findIndex((x: any) => x.id === Number(id))}]`));
  if (ok === false) throw new Refused(`That couldn't be drawn, so nothing changed. ${why ?? ''}`);
  if (a.number_all) await numberParts(a.number_all === true ? to.views.map((v: any) => v.id) : a.number_all, ok === true);
  return showDrawing();
}

/** What most parts need of the kernel's format guide, which is too long to read whole, and what the app has its own way of doing. */
const BASICS = ['The CoreShape document format', 'Dimensions', 'Names', 'Features', 'Edge selections', 'Constrained sketches'];
/** Parts of those that few need, given when they're asked for. */
const ASIDE = ['Text', 'Projected geometry', 'Fillets with two radii, and conic ones', 'Chamfers with two distances'];
/** How an app keeps large texts apart from a document, which is nothing for who models in one. */
const STORING = /^A file's text can be large[^]*?\n\n/m;
const NOT_HERE = ['Projects and assemblies', 'Drawings', 'Rules a reader enforces'];
let guide: { title: string; text: string }[] | null = null;
async function formatGuide(section?: string) {
  guide ??= (await serial(() => engine.call('format_guide'))).text.replace(/\[([^\]\n]+)\]\(#[^)\n]*\)/g, '$1').split(/^(?=##? )/m).map((text) => ({ title: /^#+ (.*)/.exec(text)?.[1].trim() ?? '', text: text.trim() })).filter((x) => x.text && !NOT_HERE.includes(x.title)).concat({ title: 'Curves by a formula', text: defs.kernel.curves }, { title: 'The model as text', text: defs.kernel.text });
  // The app's own is named in the tool's description, as this is as long as it may be.
  const others = guide.filter((x) => !BASICS.includes(x.title) && x.text !== defs.kernel.curves).map((x) => x.title);
  if (section === undefined) return `${guide.filter((x) => BASICS.includes(x.title)).map((x) => x.text.split(/^(?=### )/m).filter((t) => !ASIDE.includes(/^### (.*)/.exec(t)?.[1].trim() ?? '')).join('').replace(STORING, '').trim()).join('\n\n')}\n\n${defs.kernel.guide}\n\nMore sections, for format_guide's section: ${[...ASIDE, ...others].join(', ')}.`;
  // The text points to parts of its sections by name too, such as Lofts and Thin walls.
  const inside = guide.flatMap((x) => x.text.split(/^(?=### )/m).slice(1)).map((text) => ({ title: /^#+ (.*)/.exec(text)![1].trim(), text: text.trim() }));
  const asked = section.trim().toLowerCase(), is = (x: { title: string }) => x.title.toLowerCase() === asked, has = (x: { title: string }) => x.title.toLowerCase().includes(asked);
  const found = guide.find(is) ?? inside.find(is) ?? guide.find(has) ?? inside.find(has);
  if (!found) throw new Refused(`The sections are ${guide.map((x) => x.title).join(', ')}.`);
  return found.text;
}

async function whatIsSelected() {
  const t = activeTab();
  if (t?.kind === 'assembly') {
    const m = asm().mates.find((x) => x.id === selectedMate()), g = asm().groups?.find((x) => x.id === selectedMate());
    return {
      instances: selectedInstances().map((id) => ({ id, name: instanceName(instanceById(id)!) })),
      ...(m ? { mate: { id: m.id, name: m.name } } : {}),
      // Its parts are lit in the view.
      ...(g ? { group: { id: g.id, name: g.name, instances: Object.keys(g.poses) } } : {}),
    };
  }
  if (t?.kind !== 'part-studio') return { nothing: true };
  const sel = selection();
  const faces = sel.faces.length ? await faceList() : [], edges = sel.edges.length ? await edgeList() : [];
  const f = doc.features.find((x) => x.id === selectedFeature());
  const out = {
    ...(f ? { feature: { id: f.id, name: f.name } } : {}),
    ...(selectedRegions() ? { sketch_regions: { sketch: selectedRegions()!.sketch, regions: selectedRegions()!.ids.map((id) => regionJson({ sketch: selectedRegions()!.sketch, id }, selectedRegions()!.sketch)) } } : {}),
    ...(sel.faces.length ? { faces: sel.faces.map((i) => faces[i]).filter(Boolean) } : {}),
    ...(sel.edges.length ? { edges: sel.edges.map((i) => edges[i]).filter(Boolean) } : {}),
    // As a plane or anything else that takes points names them.
    ...(sel.points?.length ? { points: sel.points.map((p) => ({ point: p.ref, at: p.at })) } : {}),
  };
  return Object.keys(out).length ? out : { nothing: true };
}

const GL_GONE = { missing: 'The app can’t draw 3D here: there’s no WebGL.', lost: 'The app’s 3D view has stopped, because the graphics driver went away. It comes back with a reload.' };

const VIEW_NAMES = ['iso', 'front', 'back', 'left', 'right', 'top', 'bottom'];
/** From the front round Z, and up from the XY plane, in degrees, as render takes them. */
function viewFrom(azimuth: number, elevation: number) {
  const a = (azimuth * Math.PI) / 180, e = (Math.max(-90, Math.min(90, elevation)) * Math.PI) / 180;
  const right: V3 = [Math.cos(a), Math.sin(a), 0], back: V3 = [Math.sin(a) * Math.cos(e), -Math.cos(a) * Math.cos(e), Math.sin(e)];
  return quatFromBasis(right, cross(back, right), back);
}

/** The parts on show, each with what it's called and its faces in the mesh. */
function shownParts() {
  const parts = mesh()?.parts ?? [];
  if (activeTab()?.kind !== 'assembly') return parts.flatMap((p, i) => (hiddenParts().has(i) ? [] : [{ names: [p.name, partLabel(parts, p.name, partLooks())], faces: p.faces }]));
  // The mesh has the instances on show in their order, and then the copies patterns make of them, which have no names.
  const on = asm().instances.filter((i) => !i.hidden && partOf(i));
  return parts.map((p, n) => ({ names: on[n] ? [on[n].id, instanceName(on[n])] : [], faces: p.faces }));
}

/** The corners of what's to be fitted in: all that's on show, or the parts named. */
function pointsOf(focus: unknown): Float32Array {
  const m = mesh()!, shown = shownParts();
  let wanted = shown;
  if (focus !== undefined) {
    if (!Array.isArray(focus) || !focus.length) throw new Refused('Give focus as a list of parts, like ["f2"], or in an assembly of instances, like ["i1", "i4"].');
    wanted = focus.map((x) => {
      const p = shown.find((s) => s.names[0] === x) ?? shown.find((s) => s.names[1] === x);
      if (!p) throw new Refused(`There's no ${activeTab()!.kind === 'assembly' ? 'instance' : 'part'} ${x} on show. There ${shown.length > 1 ? 'are' : 'is'} ${shown.filter((s) => s.names.length).map((s) => [...new Set(s.names)].join(' ')).join(', ')}.`);
      return p;
    });
  }
  const faces = new Set(wanted.flatMap((p) => p.faces)), out: number[] = [];
  m.faceIds.forEach((f, i) => { if (faces.has(f)) out.push(m.positions[i * 3], m.positions[i * 3 + 1], m.positions[i * 3 + 2]); });
  return new Float32Array(out);
}

/** A section to look at, as the plane the app's section view would cut with. */
async function sectionFrom(a: any): Promise<{ normal: V3; offset: number }> {
  const v3 = (v: unknown, what: string): V3 => {
    if (!Array.isArray(v) || v.length !== 3 || !v.every(Number.isFinite)) throw new Refused(`The section's ${what} is [x, y, z].`);
    return v as V3;
  };
  const by = ['plane', 'face', 'normal'].filter((k) => a[k] !== undefined);
  if (by.length !== 1) throw new Refused('Give a section either plane, which is top, front or right, or face, a flat face, or normal, like [1, 1, 0].');
  if (a.offset !== undefined && !Number.isFinite(a.offset)) throw new Refused('The section\'s offset is a number, in mm.');
  let normal: V3, point: V3 = [0, 0, 0];
  if (a.plane !== undefined) {
    if (!Object.hasOwn(SECTION_PLANES, a.plane)) throw new Refused('The section\'s plane is top, front or right.');
    normal = SECTION_PLANES[a.plane as keyof typeof SECTION_PLANES];
  } else if (a.normal !== undefined) {
    normal = v3(a.normal, 'normal');
    if (!Math.hypot(...normal)) throw new Refused('The section\'s normal has no direction.');
    normal = normalize(normal);
  } else {
    const inAsm = activeTab()?.kind === 'assembly';
    if (inAsm && a.instance === undefined) throw new Refused('In an assembly, say which instance the section\'s face is on, as in {"face": "f2:end", "instance": "i1"}.');
    const on = inAsm ? facesOf(a.instance) : null, f = (on ? on.part.faces : await faceList()).find((x) => x?.key === a.face || x?.name === a.face);
    if (!f) throw new Refused(`There's no face ${a.face}. ${on ? 'connectors_list' : 'faces_list'} has them.`);
    if (f.surface !== 'plane') throw new Refused(`${a.face} isn't flat, so it can't cut.`);
    normal = normalize(f.normal);
    point = f.center;
    if (on) {
      const { p, q } = on.i.pose;
      normal = quatRotate(q, normal);
      point = add(quatRotate(q, point), p);
    }
  }
  if (a.point !== undefined) point = v3(a.point, 'point');
  return clipPlane({ by: a.plane ?? 'face', point, normal, offset: a.offset ?? 0, flip: !!a.flip });
}

async function look(a: any): Promise<Answer> {
  const png = (data: string, words?: string): Answer => ({ content: [{ type: 'image', data, mimeType: 'image/png' }, ...(words ? [{ type: 'text', text: words }] : [])] });
  if (activeTab()?.kind === 'drawing') {
    const other = Object.keys(a).filter((k) => k !== 'view');
    if (other.length) throw new Refused(`A drawing is shown whole, so ${listed(other)} ${other.length > 1 ? 'are' : 'is'} for a Part Studio or an assembly. export_file saves the sheet as a PNG or PDF.`);
    return png(await drawingFile('png', 110));
  }
  const r = view.renderer, m = mesh();
  const gone = glProblem();
  if (gone) throw new Refused(`${GL_GONE[gone]} In a Part Studio, render draws without it.`);
  if (!r) throw new Refused('The app has no 3D view here. In a Part Studio, render draws without it.');
  const size = a.size;
  if (size !== undefined && !(Array.isArray(size) && size.length === 2 && size.every((x) => Number.isInteger(x) && x >= 100) && size[0] <= 1600 && size[1] <= 1200)) throw new Refused('size is [width, height] in pixels, from 100 to 1600 wide and 100 to 1200 high.');
  const turned = a.azimuth !== undefined || a.elevation !== undefined;
  if (turned && a.view !== undefined) throw new Refused('Give either a view, or an azimuth and elevation.');
  if (a.view !== undefined && a.view !== 'as-is' && !VIEW_NAMES.includes(a.view)) throw new Refused(`A view is as-is, ${listed(VIEW_NAMES)}.`);
  // The person's own section is in what they see, and not in the other views.
  if (a.view === 'as-is' && a.focus === undefined && !a.section) return png(r.picture({ size }));
  if (!m?.indices.length) throw new Refused('There is nothing to see in this tab yet.');
  const section = a.section ? await sectionFrom(a.section) : null;
  const all = pointsOf(undefined), points = a.focus === undefined ? all : pointsOf(a.focus);
  if (!all.length) throw new Refused('Everything in this tab is hidden.');
  let words: string | undefined;
  // Left to itself, a section is seen square on.
  const straight = section && a.view === undefined && !turned;
  const rot = turned ? viewFrom(a.azimuth ?? 0, a.elevation ?? 0)
    : straight ? viewFrom((Math.atan2(section.normal[0], 0 - section.normal[1]) * 180) / Math.PI, (Math.asin(Math.max(-1, Math.min(1, section.normal[2]))) * 180) / Math.PI)
    : a.view === 'as-is' ? r.camera.rot : r.camera.viewRot(a.view ?? 'iso');
  if (section) {
    let lo = Infinity, hi = -Infinity;
    for (let i = 0; i < all.length; i += 3) {
      const d = all[i] * section.normal[0] + all[i + 1] * section.normal[1] + all[i + 2] * section.normal[2];
      lo = Math.min(lo, d);
      hi = Math.max(hi, d);
    }
    const ends = [lo, hi].map((d) => r3([(d - section.offset) * (a.section.flip ? -1 : 1) + (a.section.offset ?? 0)])[0]).sort((x, y) => x - y);
    if (section.offset <= lo || section.offset > hi) throw new Refused(`That section misses what's on show. An offset between ${ends[0]} and ${ends[1]} goes through it.`);
    const at = r3(section.normal.map((x) => x * section.offset));
    words = `Cut through [${at.join(', ')}]. What's on the side of [${r3(section.normal).join(', ')}] is taken away.${dot(quatRotate(rot, [0, 0, 1]), section.normal) < 1e-3 ? ' This view is from behind the cut, so it doesn\'t show. Use flip or another view.' : ''}`;
  }
  return png(r.picture({ rot, points: a.view === 'as-is' && a.focus === undefined ? undefined : points, size: size ?? (a.view === 'as-is' ? undefined : [1000, 750]), section }), words);
}

const pairs = (n: number) => (n === 1 ? 'One pair of parts' : `${n} pairs of parts`);
const inThreads = (n: number) => (n ? `${n === 1 ? 'One screw in its thread isn\'t' : `${n} screws in their threads aren't`} counted.` : '');
/** What the interference check came to, in words, so that a pair that couldn't be checked never reads as fine. */
function verdict() {
  const unsure = unchecked().length, found = clashes()!.list.length - unsure;
  const shown = asm().instances.filter((i) => !i.hidden).length, hidden = asm().instances.length - shown;
  return [
    found ? `${pairs(found)} ${found === 1 ? 'is' : 'are'} in the same place.` : unsure ? '' : 'No parts are in the same place.',
    unsure ? `${pairs(unsure)} couldn't be checked, so ${unsure === 1 ? 'it' : 'they'} may be in the same place. This isn't a clean result.` : '',
    inThreads(clashes()!.threaded.length),
    hidden ? `${hidden} hidden ${hidden === 1 ? 'instance wasn\'t' : 'instances weren\'t'} checked.` : '',
  ].filter(Boolean).join(' ');
}

/** The flat pattern of a sheet metal part, or of the only one there is. */
function flatOf(body?: string) {
  const parts = mesh()?.parts ?? [], all = sheetParts(), called = (b: string) => `${b} ${partLabel(parts, b, partLooks())}`;
  if (!all.length) throw new Refused('A .dxf is a sheet metal part\'s flat pattern, and there is no sheet metal part here. A drawing can be saved as one too.');
  if (body === undefined && all.length > 1) throw new Refused(`Say which part in body. The sheet metal parts are ${all.map((p) => called(p.body)).join(', ')}.`);
  const part = body === undefined ? all[0] : all.find((p) => p.body === body);
  if (!part) throw new Refused(`${body} isn't a sheet metal part. They are ${all.map((p) => called(p.body)).join(', ')}.`);
  if (!part.flat) throw new Refused(part.error ?? `${called(part.body)} can't be laid flat.`);
  return part.flat;
}

const FILES: Record<string, string[]> = { 'part-studio': ['step', 'stl', '3mf', 'dxf', 'cshape'], assembly: ['step', 'stl', '3mf', 'zip'], drawing: ['pdf', 'svg', 'dxf', 'png'] };
async function exportFile(a: any): Promise<Answer> {
  const path = String(a.path ?? ''), body: string | undefined = a.body;
  const kind = activeTab()?.kind ?? 'folder';
  const format = /\.([a-z0-9]+)$/i.exec(path)?.[1].toLowerCase().replace(/^stp$/, 'step').replace(/^coreshape$/, 'cshape') ?? '';
  if (!FILES[kind]?.includes(format)) throw new Refused(`${activeTab()?.name} can be saved as ${FILES[kind]?.join(', ')}, by what the path ends in.`);
  // It's saved from what the kernel has, and not from the shape of last time.
  if (format !== 'cshape' && stopped() === null) await tabsSettled();
  if (format === '3mf') {
    const made = await threeMfFor(a);
    if (typeof made === 'string') throw new Refused(made);
    return { content: [], file: { base64: base64(made) } };
  }
  if (a.instance !== undefined || a.up !== undefined) throw new Refused('instance and up are for a .3mf file.');
  if (body !== undefined && !(kind === 'part-studio' && format === 'dxf')) throw new Refused('Only a 3MF, or a flat pattern, a Part Studio\'s .dxf, takes a body. Anything else is saved whole.');
  if (kind === 'drawing') {
    const data = await drawingFile(format as DrawingFormat);
    return { content: [], file: format === 'pdf' || format === 'png' ? { base64: data } : { text: data } };
  }
  if (kind === 'assembly' && format === 'zip') {
    const made = robotFiles({ name: activeTab()!.name, paths: 'relative', effort: 10, speed: 3 });
    return { content: made.notes.length ? [{ type: 'text', text: made.notes.join('\n') }] : [], file: { base64: base64(made.zip) } };
  }
  if (kind === 'assembly') {
    const data = await assemblyFile(format as 'step' | 'stl');
    return { content: [], file: format === 'step' ? { text: data } : { base64: data } };
  }
  if (format === 'cshape') return { content: [], file: { text: await wholeText(tabDocumentText(activeTabId()) ?? '') } };
  if (!doc.solid) throw new Refused('There is no part to save in this Part Studio yet.');
  if (format === 'dxf') return { content: [], file: { text: flatDxf(flatOf(body)) } };
  if (format === 'step') {
    return { content: [], file: { text: await serial(stepText) } };
  }
  const bytes = await serial(() => engine.stl());
  return { content: [], file: { base64: base64(bytes) } };
}

function base64(bytes: Uint8Array) {
  let chars = '';
  for (let i = 0; i < bytes.length; i += 0x8000) chars += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(chars);
}

/** The assemblies that other values of shared variables reach, or none where a value can't be: changing it says why. */
async function assembliesReached(values: Record<string, number | string>): Promise<string[]> {
  const to = await supposing(values, null).catch(() => null);
  return to ? madeFrom(new Set([...to.changed.map((c) => c.t.id), ...to.heavy.map((t) => t.id)]), matedBy(Object.keys(to.took))).filter((t) => t.kind === 'assembly').map((t) => t.id) : [];
}

/** Every shared variable, with what uses it: Part Studios and other shared ones, and what follows through those. */
function showShared() {
  const open = activeTab(), known = new Map<string, { name: string; copies: string[]; own: string[] }>();
  for (const s of [...(open?.kind === 'part-studio' ? [{ id: open.id, name: open.name, text: documentText() }] : []), ...studios.others()]) {
    const d = JSON.parse(s.text || '{}'), copies = copiesIn(d);
    known.set(s.id, { name: s.name, copies, own: (d.parameters ?? []).map((p: any) => p.name).filter((n: string) => !copies.includes(n)) });
  }
  const using = (names: string[]) => [...known].filter(([, s]) => names.some((n) => s.copies.includes(n))).map(([id]) => id);
  return shared().map((v) => {
    const direct = using([v.name]), by = variablesUsing(v.name), all = variablesUsing(v.name, true), reached = using([v.name, ...all]);
    const own = [...known.values()].filter((s) => s.own.includes(v.name)).map((s) => s.name);
    const mated = assemblies.using(v.name), later = all.flatMap((n) => assemblies.using(n));
    const variables = all.filter((n) => !by.includes(n)), follows = madeFrom(new Set(reached), new Set([...mated, ...later].map((t) => t.id))).filter((t) => !mated.some((m) => m.id === t.id));
    const further = [...reached.filter((id) => !direct.includes(id)).map((id) => known.get(id)!.name), ...follows.map((t) => t.name)];
    return {
      name: v.name, ...(pathTo(itemsOf('shared'), v.name) ? { folder: pathTo(itemsOf('shared'), v.name) } : {}), value: v.value, ...(typeof v.value === 'string' ? { now: v.now } : {}), used_in: [...direct.map((id) => known.get(id)!.name), ...mated.map((t) => t.name)], ...(by.length ? { used_by: by } : {}),
      ...(variables.length || further.length ? { further: { ...(variables.length ? { variables } : {}), ...(further.length ? { tabs: further } : {}) } } : {}),
      ...(own.length ? { but_its_own_in: own } : {}),
    };
  });
}

/** Whether a name means the open Part Studio's own variable or the shared one, as it does in an expression there. */
function scopeOf(name: string): Scope {
  if (activeTab()?.kind === 'part-studio' && ownParameters().some((p) => p.name === name)) return 'own';
  if (!shared().some((v) => v.name === name)) throw new Refused(`There's no variable ${name}, shared or of the open Part Studio's own.`);
  return 'shared';
}
/** Every place some variables are used, with what's typed there and what it comes to. */
async function showUses(names: string[]) {
  const found = names.map((name) => ({ name, scope: scopeOf(name) })).map((x) => ({ ...x, ...usesOf(x.scope, x.name) }));
  for (let n = 0; n < 50; n++) {
    if (found.flatMap((f) => f.uses.map(worth)).every((v) => v !== undefined)) break;
    await allWorkedOut();
  }
  return found.map(({ name, scope, uses, followers }) => ({
    name, shared: scope === 'shared', ...(pathTo(itemsOf(scope), name) ? { folder: pathTo(itemsOf(scope), name) } : {}),
    uses: uses.map((u) => {
      const v = worth(u);
      return {
        ...(u.tab ? { tab: tabById(u.tab)?.name } : {}), kind: u.kind === 'variable' && !u.tab ? 'shared variable' : u.kind, where: u.feature !== undefined ? `f${u.feature} ${u.where}` : u.id && u.id !== u.where && u.kind !== 'configuration' ? `${u.id} ${u.where}` : u.where, ...(u.what ? { what: u.what } : {}),
        ...(u.dim !== undefined ? { constraint: u.dim } : {}), expression: u.expression, ...(typeof v === 'number' ? { now: Number(v.toFixed(6)) } : { now: "can't be worked out" }), ...(u.unit ? { unit: u.unit } : {}),
        ...(u.through.length ? { through: u.through } : {}), ...(u.off ? { suppressed: true } : {}),
      };
    }),
    ...(followers.length ? { also_shown_in: followers.map((f) => f.name) } : {}),
  }));
}
function showFolders() {
  const each = (scope: Scope) => { const items = itemsOf(scope), out: Record<string, string[]> = {}; for (const f of foldersIn(items)) out[pathOf(items, f)] = f.items.filter((i): i is string => typeof i === 'string'); const loose = items.filter((i): i is string => typeof i === 'string'); return { ...out, ...(loose.length ? { '': loose } : {}) }; };
  return { shared: each('shared'), ...(activeTab()?.kind === 'part-studio' ? { own: each('own') } : {}) };
}

/** Takes one change back in the open tab, if there's one. */
async function undoOne(): Promise<boolean> {
  const kind = activeTab()?.kind;
  if (!(kind === 'assembly' ? asmCanUndo() : kind === 'drawing' ? drawingCanUndo() : canUndo())) return false;
  await (kind === 'assembly' ? asmUndo() : kind === 'drawing' ? drawingUndo() : undo());
  return true;
}

async function putAway(folders: Record<string, string>) {
  const by = { own: {} as Record<string, string>, shared: {} as Record<string, string> };
  for (const [name, folder] of Object.entries(folders)) by[scopeOf(name)][name] = folder;
  for (const scope of ['own', 'shared'] as const) if (Object.keys(by[scope]).length) await putInFolders(scope, by[scope]);
}

/** The document's branches. Loaded when they're asked for, as going from one to another builds on what's here. */
async function branchesNow() {
  const [b] = await Promise.all([import('../versions/branches'), loadVersions()]), open = b.openBranch(), all = b.branches();
  if (!open) throw new Refused('This browser has no room for versions here.');
  const find = (ref: unknown) => {
    const x = all.find((y) => y.name.toLowerCase() === String(ref ?? '').trim().toLowerCase());
    if (!x) throw new Refused(`There's no branch ${ref}. They are ${all.map((y) => y.name).join(', ')}.`);
    return x;
  };
  return { ...b, all, open, find };
}

async function runApp(name: string, a: any): Promise<Answer> {
  switch (name) {
    case 'tabs_list': {
      const busy = inTheWay();
      const saved = await (await import('../store/filed')).savedAs().catch(() => null);
      return say({ document: doc.title, ...(saved ? { saved_as: saved } : {}), open: activeTabId(), tabs: tabs().filter((t) => t.kind !== 'folder').map((t) => ({ id: t.id, name: t.name, kind: t.kind })), ...(openRemarks() ? { notes_on_the_model: openRemarks() } : {}), ...(busy ? { busy } : {}) });
    }
    case 'text_read': {
      const t = a.tab === undefined ? activeTab()! : findTab(a.tab);
      if (t.kind !== 'part-studio') throw new Refused(`${t.name} is ${KINDS[t.kind]}, and only a Part Studio has a text.`);
      const { about, text } = readTab(t);
      const n = openIn(t.id);
      return { content: [{ type: 'text', text: n ? `${about}${/[.]$/.test(about) ? '' : '.'} ${n} ${n === 1 ? 'note is' : 'notes are'} on the model: notes_list` : about }, { type: 'text', text }] };
    }
    case 'text_write': {
      const before = seen(), notes = modelNotes(doc.notes), { did, result } = await writeTab(a);
      showNew(before);
      // What the last step says of itself isn't what was asked for.
      return result ? changed({ ...result, content: result.content.filter((c) => c.text?.trimStart().startsWith('{')) }, did.join('\n'), notes) : say(did.join('\n'));
    }
    case 'format_guide': return say(await formatGuide(a.section));
    case 'tab_open': {
      const t = findTab(a.tab);
      if (!(await activateTab(t.id))) throw new Refused(`${t.name} couldn't be opened.`);
      return say(`${t.name} is open.`);
    }
    case 'tab_new': {
      if (a.kind === 'drawing') {
        const of = a.of === undefined ? activeTab()! : findTab(a.of);
        if (of.kind === 'drawing') throw new Refused('A drawing shows a Part Studio or an assembly. Say which in "of".');
        if (a.body && !(await loadStudio(of.id, tabDocumentText(of.id))).parts.some((p) => p.body === a.body || p.kernel === a.body)) throw new Refused(`${of.name} has no body ${a.body}.`);
        await createDrawing({ tab: of.id, ...(a.body ? { body: a.body } : {}) }, a.name);
      } else if (a.kind === 'part-studio' || a.kind === 'assembly') {
        await createTab(a.kind);
        if (a.name) renameTab(activeTabId(), a.name);
      } else throw new Refused('A tab is a part-studio, an assembly or a drawing.');
      return say({ open: activeTabId(), name: activeTab()!.name, kind: activeTab()!.kind });
    }
    case 'document_name': {
      const name = String(a.name ?? '').replace(/\s+/g, ' ').trim().slice(0, 80);
      if (!name) throw new Refused('A document needs a name.');
      const was = doc.title, { nameDocument } = await import('../store/filed'), saved = await nameDocument(name);
      return say(`The document is called ${name} now. It was ${was}. ${saved ? `It saves itself, in ${saved}.` : desktop?.fileState ? 'It saves itself once there’s something in it, in the folder schmishape in the person’s Documents. tabs_list says where.' : 'It’s kept in the browser.'}`);
    }
    case 'tab_rename': renameTab(findTab(a.tab).id, String(a.name ?? '')); return say('Renamed.');
    case 'tab_delete': {
      const t = findTab(a.tab);
      if (tabs().filter((x) => x.kind !== 'folder').length < 2) throw new Refused(`${t.name} is the only tab, and a document needs at least one.`);
      await deleteTab(t.id);
      if (tabById(t.id)) throw new Refused(`${t.name} couldn't be deleted.`);
      return say(`Deleted ${t.name}. ${activeTab()!.name} is open. tab_restore puts it back.`);
    }
    case 'tab_restore': {
      const t = lastDeleted();
      if (!t) throw new Refused('No tab has been deleted since the app was opened.');
      await restoreTab();
      return say(`${t.name} is back, and open.`);
    }
    case 'saved_steps': {
      const was = stepRoom();
      if (a.document_mb !== undefined || a.all_mb !== undefined) {
        const now = await setStepRoom({ document: a.document_mb, all: a.all_mb });
        if (now.document !== was.document || now.all !== was.all) toast(`Claude set the room for saved steps to ${now.document} MB for each document and ${now.all} MB for all. It’s in the settings.`, 'info');
      }
      const { about } = await listSteps(), kept = new Set(about.filter((x) => !x.bad && x.size).map((x) => x.key)), mb = (n: number) => Math.round(n / 1e5) / 10;
      const slow = activeTab()?.kind === 'part-studio' ? (await engine.stepSources()).filter((s) => s.key && (s.ms ?? 0) >= stepSettings.least) : null;
      const step = (s: { feature: number; ms?: number; bytes?: number }) => ({ feature: s.feature, seconds: Math.round((s.ms ?? 0) / 100) / 10, ...(s.bytes ? { mb: mb(s.bytes) } : {}) });
      return say({
        document_mb: stepRoom().document, all_mb: stepRoom().all, used_mb: mb(about.reduce((n, x) => n + x.size, 0)),
        ...(slow ? { open: { name: activeTab()!.name, kept: slow.filter((s) => kept.has(s.key!)).map(step), not_kept: slow.filter((s) => !kept.has(s.key!)).map(step) } } : {}),
        note: 'Steps are kept once the document has been quiet for a few seconds, so one just built may still be on its way.',
      });
    }
    case 'undo': {
      let done = 0;
      for (let n = Math.min(20, Math.max(1, a.steps ?? 1)); n > 0 && await undoOne(); n--) done++;
      return say(done ? `${done} ${done === 1 ? 'change' : 'changes'} taken back.` : 'There is nothing to take back in this tab.');
    }
    case 'selection': return say(await whatIsSelected());
    case 'look': return look(a);
    case 'part_look': {
      needs('part-studio');
      const parts = mesh()?.parts ?? [];
      if (!parts.some((p) => p.name === a.body)) throw new Refused(`There's no body ${a.body}. They are ${parts.map((p) => `${p.name} ${partLabel(parts, p.name, partLooks())}`).join(', ') || 'none yet'}.`);
      if (a.color && !/^#[0-9a-f]{6}$/i.test(a.color)) throw new Refused('A color is like #4f7cac.');
      if (a.material && !MATERIALS.some((m) => m.name === a.material)) throw new Refused(`The materials are ${MATERIALS.map((m) => m.name).join(', ')}.`);
      const { name, color, material, grams, density, center } = a, masses = [grams, density, center].some((v) => v !== undefined);
      if (material && (grams || density)) throw new Refused('A part has a material, or a mass or density of its own in place of one. Give one of them.');
      if (masses && parts.find((p) => p.name === a.body)!.sheet) throw new Refused('It’s a surface, which has no mass.');
      let mass: OwnMass | undefined = readOwnMass(partLooks()[a.body]?.mass);
      if (masses) {
        const { grams: g, density: d, center: c } = mass ?? {};
        // One takes the other's place, and null takes it away.
        const to: OwnMass = { ...(grams || (grams === undefined && !density && g) ? { grams: grams || g } : {}), ...(density || (density === undefined && !grams && d) ? { density: density || d } : {}), ...(center || (center === undefined && c) ? { center: center || c } : {}) };
        if (to.grams === undefined && to.density === undefined) {
          if (center) throw new Refused('A center of mass goes with a mass or a density of the part’s own. Give grams or density too.');
          mass = undefined;
        } else {
          const wrong = ownMassProblem(to);
          if (wrong) throw new Refused(wrong);
          mass = await massNow(a.body, to);
        }
      }
      await setPartLook(a.body, {
        ...(name !== undefined ? { name } : {}), ...(color !== undefined ? { color } : {}), ...(material !== undefined ? { material } : {}),
        ...(masses ? { mass, ...(mass ? { material: '' } : {}) } : material ? { mass: undefined } : {}),
      });
      if (!mass || !masses) return say('Done.');
      return say({ result: 'Done.', ...(mass.grams !== undefined ? { grams: mass.grams, note: 'Typed, so it stays when the part’s shape changes. assembly_check says when the volume isn’t what it was.' } : { density: mass.density }), ...(mass.center ? { center: mass.center } : {}) });
    }
    case 'shared_variables': {
      if (a.folders && (typeof a.folders !== 'object' || Array.isArray(a.folders) || !Object.values(a.folders).every((v) => typeof v === 'string'))) throw new Refused('Give folders as names and folders, like {"bore_d": "Motor / Gears", "wall": ""}.');
      if (a.uses && !(Array.isArray(a.uses) && a.uses.every((n: unknown) => typeof n === 'string'))) throw new Refused('Give uses as a list of names.');
      let did: object | null = null;
      if (a.set || a.remove || a.share) {
        if (a.set && (typeof a.set !== 'object' || Array.isArray(a.set) || !Object.values(a.set).every((v) => Number.isFinite(v) || (typeof v === 'string' && v.trim())))) throw new Refused('Give set as names and values, like {"bore_d": 22, "wall": "bore_d / 4"}.');
        for (const k of ['remove', 'share']) if (a[k] && !(Array.isArray(a[k]) && a[k].every((n: unknown) => typeof n === 'string'))) throw new Refused(`Give ${k} as a list of names.`);
        const set = a.set && Object.fromEntries(Object.entries(a.set).map(([k, v]) => [k, numberOr(String(v))]));
        const change = { set, remove: a.remove, share: a.share };
        const run = async () => {
          if (a.folders && Object.keys(a.folders).length) await asOneStep(async () => { await changeShared(change); await putAway(a.folders); });
          else await changeShared(change);
        };
        // Which assemblies other values reach is known before, and how they are has to be.
        const values: Record<string, number | string> = Object.fromEntries(Object.entries((set ?? {}) as Record<string, number | string>).filter(([k, v]) => { const was = sharedByName(k); return was && was.value !== v; }));
        did = await lookingAt(Object.keys(values).length ? await assembliesReached(values) : [], run);
      } else if (a.folders && Object.keys(a.folders).length) await asOneStep(() => putAway(a.folders));
      const said = say(a.uses ? { uses: await showUses(a.uses), ...(a.folders ? { folders: showFolders() } : {}) } : a.folders ? { variables: showShared(), folders: showFolders() } : showShared());
      return did ? { ...said, content: [...said.content, ...say(did).content] } : said;
    }
    case 'what_if': {
      const { values } = a, of = a.tab === undefined ? undefined : findTab(a.tab);
      if (!values || typeof values !== 'object' || Array.isArray(values) || !Object.keys(values).length || !Object.values(values).every((v) => Number.isFinite(v) || (typeof v === 'string' && v.trim()))) throw new Refused('Give values, like {"stroke": 15.6, "wall": "stroke / 4"}.');
      if (of && of.kind !== 'part-studio') throw new Refused(`${of.name} is ${KINDS[of.kind]}. Only a Part Studio has variables of its own.`);
      return say(await whatIf(Object.fromEntries(Object.entries(values).map(([k, v]) => [k, numberOr(String(v))])), of));
    }
    case 'variable_range': {
      const of = a.tab === undefined ? undefined : findTab(a.tab);
      if (of && of.kind !== 'part-studio') throw new Refused(`${of.name} is ${KINDS[of.kind]}. Only a Part Studio has variables of its own.`);
      return say(await rangeFor(a, of));
    }
    case 'variants_find': {
      const [of, goal] = [a.tab, a.of].map((t) => (t === undefined ? undefined : findTab(t)));
      if (of && of.kind !== 'part-studio') throw new Refused(`${of.name} is ${KINDS[of.kind]}. Only a Part Studio has variables of its own.`);
      return say(await findFor(a, of, goal));
    }
    case 'version_save': {
      await loadVersions();
      const name = String(a.name ?? '').trim();
      if (name && versions().some((v) => v.name === name)) throw new Refused(`There's a version ${name} already.`);
      return say({ version: (await createVersion(name, String(a.description ?? ''))).name });
    }
    case 'branches_list': {
      const b = await branchesNow(), told = [];
      for (const x of b.all) {
        const list = versionsOn(x.id), off = x.from && allVersions().find((v) => v.id === x.from), open = x.id === b.open.id;
        const goes = open ? null : await b.whatGoes(x);
        told.push({ name: x.name, ...(open ? { open: true } : {}), ...(off ? { goes_off: `${off.name} of ${b.all.find((y) => y.id === off.branch)?.name ?? 'a branch that’s gone'}` } : {}), versions: list.map((v) => v.name), ...(goes?.loose ? { changed_since_the_last: true } : {}) });
      }
      return say({ branches: told });
    }
    case 'branch_new': {
      const b = await branchesNow(), word = String(a.name ?? '').trim(), wrong = b.wrongName(word);
      if (wrong) throw new Refused(wrong);
      if (a.from === undefined) {
        await b.branchOff(null, word);
        return say(`${word} is open, as the document is now. ${b.open.name} stays as it is.`);
      }
      const from = versions().find((v) => v.name === a.from) ?? versions().find((v) => v.name.toLowerCase() === String(a.from).toLowerCase());
      if (!from) throw new Refused(`There's no version ${a.from}. branches_list has them.`);
      afterAnswer(() => b.branchOff(from, word));
      return { ...say(`${word} is being opened, as it was in ${from.name}. The app opens anew for it, so what can be undone begins there. ${b.open.name} stays as it is.`), leaves: true };
    }
    case 'branch_open': {
      const b = await branchesNow(), to = b.find(a.branch);
      if (to.id === b.open.id) return say(`${to.name} is open already.`);
      afterAnswer(() => b.openThe(to.id));
      return { ...say(`${to.name} is being opened. The app opens anew for it, so what can be undone begins there. ${b.open.name} stays as it is.`), leaves: true };
    }
    case 'merge_prepare': {
      const b = await branchesNow(), from = b.find(a.branch), { gaps, prepare, resultOf, undecided, NothingNew } = await import('../versions/joining');
      if (a.show) { const busy = inTheWay(); if (busy) throw new Refused(busy); }
      let p;
      try { p = await prepare(from.id); } catch (e) { if (e instanceof NothingNew) return say(e.message); throw e; }
      const given = Object.entries(a.choices ?? {}) as [string, unknown][], no = given.find(([id, side]) => !p.lines.some((l) => l.id === id) || !['here', 'there'].includes(side as string));
      if (no) throw new Refused(p.lines.some((l) => l.id === no[0]) ? `${no[0]} takes here or there, not ${no[1]}.` : `There's no change ${no[0]}. They are listed without choices.`);
      const choices = new Map(given.map(([id, side]) => [id, side === 'here' ? 'ours' as const : 'theirs' as const])), left = undecided(p, choices);
      const told = p.groups.map((g) => ({ ...(g.tab ? { tab: g.tab, name: g.name } : { name: 'the document' }), changes: g.lines.map((l) => ({ id: l.id, there: l.theirs, ...(l.ours ? { here: l.ours } : {}), ...(l.clash ? { conflict: true } : {}), takes: { ours: 'here', theirs: 'there', open: 'undecided' }[choices.get(l.id) ?? (l.clash ? 'open' : 'theirs')] })) }));
      const result = await resultOf(p, choices), missing = gaps(p, result).map((x) => x.text), does = left.length || missing.length ? null : await difference(p.merge.ours, result);
      if (a.show) (await import('../store/merging')).showMerge(p, { choices, note: a.note ? String(a.note) : null });
      return say({ into: p.into.name, from: p.from.name, in_common: p.since, tabs: told, ...(missing.length ? { not_possible_so: missing } : {}), ...(left.length ? { undecided: left.map((l) => l.id) } : {}), ...(does ? { would_change: does } : {}), ...(a.show ? { shown: 'The person has it on the screen and accepts it there, or not.' } : { next: 'With show, the person sees it and can accept it.' }) });
    }
    case 'diff': {
      await loadVersions();
      const told = versions().map((v) => ({ name: v.name, created: new Date(v.created).toLocaleString('sv-SE'), ...(v.description ? { description: v.description } : {}), ...(v.auto ? { kept_by_the_app: true } : {}) }));
      if (a.from === undefined) return say({ versions: told, ...(told.length ? {} : { none: 'version_save keeps one.' }) });
      // The newest first, as the app names those it keeps itself alike.
      const of = (ref: unknown) => {
        const v = versions().find((x) => x.name === ref) ?? versions().find((x) => x.name.toLowerCase() === String(ref).toLowerCase());
        if (!v) throw new Refused(`There's no version ${ref}. ${told.length ? `They are ${told.map((x) => x.name).join(', ')}.` : 'There are none yet.'}`);
        return v;
      };
      const from = of(a.from), to = a.to === undefined ? null : of(a.to);
      return say({ from: from.name, to: to?.name ?? 'now', ...(await difference(await versionEntries(from.id), await versionEntries(to?.id))) });
    }
    case 'batch': {
      const why = wrongSteps(a, (tool) => [...defs.kernel.read, ...defs.kernel.change, ...defs.app.map((t) => t.name)].includes(tool));
      if (why) throw new Refused(`${why} Nothing was done.`);
      return runBatch(a, runOne, undoOne);
    }
    case 'checks_list': {
      if (a.now) await checkNow(PATIENCE - 5000);
      return say({ checks: listChecks(a.tab === undefined ? undefined : checksFor(findTab(a.tab).id)) });
    }
    case 'check_set': return say(await setFrom(a));
    case 'check_delete': { const c = findCheck(a.check); await deleteCheck(c.tab.id, c.check.id); return say('Done.'); }
    case 'measure': needs('part-studio'); return say(await measured(a));
    case 'notes_list': return say(await listRemarks(a.tab === undefined ? undefined : findTab(a.tab).id, !!a.done));
    case 'note_set': return say(await setRemark(a));
    case 'note_delete': await dropRemark(a.note); return say('Done.');
    case 'assembly_show': needs('assembly'); return say(showAssembly());
    case 'instance_add': {
      needs('assembly');
      const t = findTab(a.tab);
      if (t.kind === 'assembly') {
        if (a.part !== undefined) throw new Refused('An assembly goes in whole, as a subassembly. Leave out part.');
        return assemblyChange(async () => {
          const why = await insertAssembly(t.id);
          if (why) throw new Refused(why);
          return { subassembly: topOf(selectedInstances()[0]), added: selectedInstances() };
        });
      }
      if (t.kind !== 'part-studio') throw new Refused(`${t.name} is ${KINDS[t.kind]}. Parts come from a Part Studio, and subassemblies from an assembly.`);
      const studio = await loadStudio(t.id, tabDocumentText(t.id));
      if (!studio.parts.length) throw new Refused(studio.error ? `${t.name} couldn't be read. ${studio.error}` : `${t.name} has no parts yet.`);
      const part = a.part === undefined ? null : studio.parts.find((p) => p.body === a.part || p.kernel === a.part || p.label.toLowerCase() === String(a.part).toLowerCase());
      if (part === undefined) throw new Refused(`${t.name} has no part ${a.part}. It has ${studio.parts.map((p) => p.label).join(', ')}.`);
      return assemblyChange(async () => {
        const why = await insertParts(t.id, part?.body ?? null);
        if (why) throw new Refused(why);
        return { added: selectedInstances() };
      });
    }
    case 'instance_edit': {
      needs('assembly');
      const { name, fixed, hidden, position, locked } = a, whole = findSub(a.instance);
      if (whole) {
        if ([position, a.size, a.length, a.size_by].some((x) => x !== undefined)) throw new Refused('A subassembly is placed by a mate on one of its parts, and its parts have their sizes in its own assembly.');
        if (locked !== undefined && subProblem(whole)) throw new Refused(subProblem(whole)!);
        return assemblyChange(() => editSub(whole.id, { name, fixed, hidden, locked }));
      }
      if (locked !== undefined) throw new Refused('Only a subassembly can be locked.');
      const i = findInstance(a.instance);
      if (isInner(i.id) && [name, a.size, a.length, a.size_by].some((x) => x !== undefined)) throw new Refused(`${instanceName(i)} belongs to a subassembly. Open its assembly to change its name or size.`);
      if (a.size !== undefined || a.length !== undefined || a.size_by !== undefined || a.all_of_this_size !== undefined) {
        if (a.size === undefined && a.length === undefined && a.size_by === undefined) throw new Refused('Give the size or length it should have, or size_by.');
        if (a.size_by !== undefined && (typeof a.size_by !== 'object' || Array.isArray(a.size_by))) throw new Refused('size_by is like {"bore": "shaft_d"}, or null to have the size stay.');
        if ([name, fixed, hidden, position].some((x) => x !== undefined)) throw new Refused('Change its size in a call of its own, without the rest.');
        return assemblyChange(async () => {
          const changed = await resizeStandard(i.id, { size: a.size === undefined ? undefined : String(a.size), length: a.length, ...(a.size_by === undefined ? {} : { by: a.size_by }) }, !!a.all_of_this_size);
          if (typeof changed === 'string') throw new Refused(changed);
          return { resized: changed };
        });
      }
      if (position && !(Array.isArray(position) && position.length === 3 && position.every(Number.isFinite))) throw new Refused('A position is [x, y, z] in mm.');
      return assemblyChange(() => editInstance(i.id, { name, fixed, hidden, position }));
    }
    case 'instance_replace': {
      needs('assembly');
      if (findSub(a.instance)) throw new Refused('A subassembly can\'t be replaced, only a part.');
      const i = findInstance(a.instance);
      if (a.with === null || typeof a.with !== 'object' || a.with.tab === undefined) throw new Refused('Give with, the Part Studio the new part is from and which it is, like {"tab": "Bracket", "part": "Part 1"}.');
      const t = findTab(a.with.tab);
      if (t.kind !== 'part-studio') throw new Refused(`${t.name} is ${KINDS[t.kind]}. The new part has to come from a Part Studio.`);
      const { parts, error } = await loadStudio(t.id, tabDocumentText(t.id)), named = a.with.part;
      if (!parts.length) throw new Refused(error ? `${t.name} couldn't be read. ${error}` : `${t.name} has no parts yet.`);
      const part = named === undefined ? (parts.length === 1 ? parts[0] : null) : parts.find((p) => isPart(p, named) || p.label.toLowerCase() === String(named).toLowerCase());
      if (!part) throw new Refused(`${named === undefined ? `Say which part of ${t.name}` : `${t.name} has no part ${named}`}. It has ${parts.map((p) => p.label).join(', ')}.`);
      return assemblyChange(async () => {
        const done = await replacePart(i.id, t.id, part.body, !!a.all_of_this_part);
        if (typeof done === 'string') throw new Refused(done);
        return { replaced: done.replaced, ...(done.lost.length ? { need_a_new_place: done.lost, note: 'It can\'t be told for certain where on the new part these go, so they hold nothing until mate_set, pattern_set or replicate_set gives them a place there.' } : { kept: 'Everything that held it holds the new part.' }) };
      });
    }
    case 'instance_delete': needs('assembly'); {
      const whole = findSub(a.instance), i = whole ? null : findInstance(a.instance);
      if (i && isInner(i.id)) throw new Refused(`${instanceName(i)} belongs to subassembly ${topOf(i.id)}. Delete that, or open its assembly to take the part out there.`);
      return assemblyChange(() => deleteInstances(whole ? partsUnder(asm(), whole.id).map((x) => x.id) : [i!.id]));
    }
    case 'connectors_list': {
      needs('assembly');
      if (a.face !== undefined) {
        const { part, spots } = spotsOn(a.instance, a.face);
        return say(spots.map((s) => ({ at: r3(s.frame.o), z: r3(s.frame.z), what: s.how, name: pointName(part, s), ...(s.circles ? { circle_radii: s.circles.map((x) => r3([x])[0]) } : {}) })));
      }
      return say(facesOf(a.instance).part.faces.filter(Boolean).map((f) => ({ face: f.key, surface: f.surface, center: r3(f.center), normal: r3(f.normal), ...(f.radius ? { radius: r3([f.radius])[0] } : {}) })));
    }
    case 'mate_set': needs('assembly'); return assemblyChange(() => setMate(a));
    case 'relation_set': needs('assembly'); ownThing(a.id); return assemblyChange(() => coupleMates(a));
    case 'mate_delete': {
      needs('assembly');
      ownThing(a.id);
      if (![...asm().mates, ...(asm().groups ?? []), ...(asm().relations ?? [])].some((m) => m.id === a.id)) throw new Refused(`There's no mate ${a.id}. assembly_show lists them.`);
      return assemblyChange(() => deleteMate(a.id));
    }
    case 'group_add': {
      needs('assembly');
      const ids = [...new Set((a.instances as string[]).map((i) => findInstance(i).id))];
      if (ids.length < 2) throw new Refused('A group needs two instances or more.');
      // What the person has selected stays as it is.
      return assemblyChange(() => ({ group: groupInstances(ids, a.name, false) }));
    }
    case 'joints_set': needs('assembly'); return assemblyChange(() => moveJoints(a.joints));
    case 'position_save': {
      needs('assembly');
      await keepPosition(a);
      const p = asm().positions!.find((x) => x.name === String(a.name).trim())!;
      return say({ position: p.id, kept: showPosition(p), positions: asm().positions!.map((p) => p.name) });
    }
    case 'position_go': {
      needs('assembly');
      return assemblyChange(() => goTo(findPosition(a.name).id));
    }
    case 'position_delete': {
      needs('assembly');
      return assemblyChange(() => deleteExtra('position', findPosition(a.name).id));
    }
    case 'pattern_set': needs('assembly'); ownThing(a.id); return assemblyChange(() => addPattern(a));
    case 'standard_parts_list': return say(listStandard(a.kind === undefined ? undefined : standardKind(a.kind)));
    case 'standard_part_add': needs('assembly'); return assemblyChange(() => addStandard(a));
    case 'replicate_set': needs('assembly'); ownThing(a.id); return assemblyChange(() => addReplicate(a));
    case 'pattern_delete': {
      needs('assembly');
      ownThing(a.id);
      const kind = asm().patterns?.some((p) => p.id === a.id || p.name === a.id) ? 'pattern' : 'replicate';
      const x = (kind === 'pattern' ? asm().patterns : asm().replicates)?.find((p) => p.id === a.id || p.name === a.id);
      if (!x) throw new Refused(`There's no pattern or replicate ${a.id}. assembly_show lists them.`);
      return assemblyChange(() => deleteExtra(kind, x.id));
    }
    case 'explode_set': {
      needs('assembly');
      const was = a.id === undefined ? null : findExplode(a.id);
      if (a.automatic) {
        if (a.steps !== undefined) throw new Refused('Give either steps or automatic, not both.');
        const made = workOut();
        if (typeof made === 'string') throw new Refused(made);
        return say({ exploded_view: setExplode({ id: was?.id, name: a.name, steps: made }), steps: made });
      }
      if (!Array.isArray(a.steps) || (!was && !a.steps.length)) throw new Refused('An exploded view needs steps, a list like [{"instances": ["i2"], "shift": [0, 0, 30]}], or automatic to have them worked out.');
      const steps = a.steps.map((s: any) => {
        if (!Array.isArray(s?.instances) || !s.instances.length || !Array.isArray(s.shift) || s.shift.length !== 3 || !s.shift.every(Number.isFinite)) throw new Refused('Each step needs instances, a list of ids, and shift, [x, y, z] in mm.');
        return { instances: s.instances.map((i: unknown) => findInstance(i).id), shift: s.shift };
      });
      return say({ exploded_view: setExplode({ id: was?.id, name: a.name, steps }) });
    }
    case 'explode_show': {
      needs('assembly');
      if (a.id === null || a.id === undefined) showExplode(null);
      else showExplode(findExplode(a.id).id, Number.isFinite(a.amount) ? Math.min(1, Math.max(0, a.amount)) : 1);
      return say(a.id ? 'Shown. Give no id to put the parts back together.' : 'The parts are back together.');
    }
    case 'distance': {
      needs('assembly');
      const [x, y] = [a.a, a.b].map((id: any) => { const i = asm().instances.find((k) => k.id === id) ?? instanceCalled(id); if (!i) throw new Refused(`There's no instance ${JSON.stringify(id)}. assembly_show lists them.`); return i.id; });
      if (x === y) throw new Refused('That\'s one instance twice.');
      const d = await distanceBetween(x, y);
      if (typeof d === 'string') throw new Refused(d);
      return say({ between: d.names, distance: Number(d.distance.toFixed(6)), ...(d.exact ? {} : { at_least: Number(d.atLeast.toFixed(6)), why: 'It couldn\'t be told exactly: it\'s between at_least and distance.' }), from: r3(d.from), to: r3(d.to), ...(d.distance > 0 ? {} : { touching: 'They touch or run into each other. assembly_check says which.' }) });
    }
    case 'assembly_check': {
      needs('assembly');
      if (['joint', 'along', 'from', 'to', 'steps', 'parts', 'pairs', 'go_on'].some((k) => a[k] !== undefined)) return say(await checkWay(a));
      // One the person started may be of how the parts stood before.
      const why = (await checkInterference()) ?? (clashesStale() ? await checkInterference() : null) ?? (await readPartsList());
      if (why) throw new Refused(why);
      return say({
        result: verdict(),
        in_the_same_place: clashes()!.list.filter((c) => c.volume !== null).map((c) => ({ a: c.a, b: c.b, mm3: r3([c.volume!])[0], ...(c.offBy ? { off_by_up_to: c.offBy } : {}) })),
        ...(clashes()!.threaded.length ? { in_their_threads_not_counted: clashes()!.threaded.map((c) => ({ a: c.a, b: c.b })) } : {}),
        ...(unchecked().length ? { could_not_be_checked: unchecked().map((c) => ({ a: c.a, b: c.b, why: c.why })) } : {}),
        parts: partsRows().map((p) => ({ name: p.name, part_studio: p.studio, quantity: p.count, material: p.material, mm3_each: r3([p.volume])[0], grams_each: p.mass === null ? null : r3([p.mass])[0], ...(p.own ? { [p.own === 'mass' ? 'mass_was_typed' : 'density_of_its_own']: true } : {}), ...(p.outgrown ? { note: 'It has another volume than when its mass was typed.' } : {}) })),
        ...massWords(),
      });
    }
    case 'assembly_loads': needs('assembly'); return say(await jointLoads(a));
    case 'print_check': {
      if (activeTab()?.kind !== 'assembly') needs('part-studio');
      const found = await printCheck(a);
      if (typeof found === 'string') throw new Refused(found);
      return say(found);
    }
    case 'drawing_show': needs('drawing'); return say(await showDrawing());
    case 'drawing_edit': needs('drawing'); return say(await editDrawing(a));
    case 'document_save': {
      if (!/\.(sshape|schmishape)$/i.test(String(a.path ?? ''))) throw new Refused('The whole document is saved as a .sshape file, so the path has to end in that.');
      return { content: [], file: { text: await documentFile() } };
    }
    case 'export_file': return exportFile(a);
  }
  throw new Refused(`There's no tool ${name}.`);
}

/** These change nothing, so they work whatever the person is doing. */
const LOOKING = new Set(['text_read', 'measure', 'notes_list', 'checks_list', 'tabs_list', 'format_guide', 'selection', 'look', 'assembly_show', 'connectors_list', 'standard_parts_list', 'distance', 'assembly_check', 'assembly_loads', 'print_check', 'what_if', 'variable_range', 'variants_find', 'diff', 'version_save', 'branches_list', 'merge_prepare', 'drawing_show', 'document_save', 'export_file']);

/** These don't wait for an assembly that's still reading its parts. */
const AT_ONCE = new Set(['tabs_list', 'format_guide', 'tab_open', 'document_save']);

interface Schema { type?: string | string[]; properties?: Record<string, Schema>; items?: Schema; $ref?: string; $defs?: Record<string, Schema> }
const listed = (names: string[]) => (names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : names[0]);

/** What's given that a tool doesn't take, which would otherwise be left out without a word. A schema that doesn't say what's in an object leaves that to what reads it. */
function unknownField(schema: Schema, given: any, where: string, all = schema.$defs ?? {}): string | null {
  const s = schema.$ref ? all[schema.$ref.replace('#/$defs/', '')] : schema;
  if (!s || !given || typeof given !== 'object') return null;
  if (Array.isArray(given)) return s.items ? given.reduce((why, x) => why ?? unknownField(s.items!, x, where, all), null) : null;
  const takes = s.properties;
  if (!takes) return null;
  for (const [k, v] of Object.entries(given)) {
    if (!Object.hasOwn(takes, k)) return `${where} takes no "${k}", so nothing was done. ${Object.keys(takes).length ? `It takes ${listed(Object.keys(takes))}.` : 'It takes nothing.'}`;
    const why = unknownField(takes[k], v, `${where}'s ${k}`, all);
    if (why) return why;
  }
  return null;
}

/** The kernel's tools as they're offered: without the fields the app has its own way of doing. */
let kernelSchemas: Map<string, Schema> | null = null;
async function schemaOf(name: string): Promise<Schema | undefined> {
  if (!defs.kernel.read.includes(name) && !defs.kernel.change.includes(name)) return defs.app.find((t) => t.name === name)?.inputSchema as Schema | undefined;
  kernelSchemas ??= new Map(((await engine.tools()) as { name: string; inputSchema: Schema }[]).map((t) => [t.name, { ...t.inputSchema, properties: Object.fromEntries(Object.entries(t.inputSchema.properties ?? {}).filter(([k]) => !defs.kernel.without.includes(k))) }]));
  return kernelSchemas.get(name);
}

/** parameter_set with several values, of which those that stay the same aren't built again. */
async function setSeveral(a: any): Promise<Answer> {
  const { values } = a;
  if (a.name !== undefined || a.value !== undefined) throw new Refused('Give either values, or a name and a value.');
  if (!values || typeof values !== 'object' || Array.isArray(values) || !Object.keys(values).length) throw new Refused('values is like {"width": 40, "half": "width / 2"}.');
  const wrong = Object.entries(values).find(([, v]) => typeof v !== 'string' && !Number.isFinite(v));
  if (wrong) throw new Refused(`${wrong[0]} has to be a number or an expression.`);
  const notes = modelNotes(doc.notes);
  const r = await setParameters(values, true);
  return r ? await changed(r, `Set ${Object.entries(values).map(([k, v]) => `${k} to ${v}`).join(', ')}.`, notes) : say('They have those values already, so nothing changed.');
}

/** What a change did, in a sentence. The kernel says it itself for one that doesn't build anything. */
function deedOf(name: string, a: any): string {
  const f = doc.features.find((x) => x.id === a.id);
  const which = f ? `f${f.id} (${f.name})` : `f${a.id}`;
  switch (name) {
    case 'parameter_set': return `Set ${a.name} to ${a.value}.`;
    case 'feature_edit': return `Changed ${which}.`;
    case 'feature_suppress': return `${a.suppressed ? 'Suppressed' : 'Unsuppressed'} ${which}.`;
    case 'feature_delete': return `Deleted ${which}.`;
    case 'feature_move': return `Moved ${which} to position ${a.position}.`;
    case 'bend_edit': return `Changed ${a.bend}.`;
  }
  return '';
}

/** What there is to say of the model besides failures. Of a feature that changed nothing, its step says so. */
const modelNotes = (list: string[]) => [...besidesIdle(list), ...doc.steps.filter((s) => s.idle).map((s) => `f${s.id} (${s.name}): ${s.idle}`)];

const VOLUME_NOTE = /^the volume is only good/;
/** The volume of all the history makes, wherever the rollback bar is. */
async function wholeVolume(): Promise<number | undefined> {
  if (doc.rollback === null) return volumeNow();
  return serial(async () => {
    const r = await engine.call('rebuild', { mass: true });
    await engine.call('rebuild', { upto: doc.rollback });
    return r.ok ? JSON.parse(r.text.slice(r.text.indexOf('{'))).solid?.volume : undefined;
  });
}

/**
 * A change's answer: what was done, what's wrong, and the parts it left. The kernel's own lists every step of the history
 * each time, which features_list gives when it's wanted. `before` is the notes there were, which aren't said again.
 */
async function changed(r: ToolResult, did: string, before: string[], also: string[] = []): Promise<Answer> {
  const said = r.content.map((c) => c.text ?? '');
  const summary = said.map((x) => { try { return JSON.parse(x); } catch { return null; } }).find((v) => Array.isArray(v?.features));
  if (!summary) return { content: r.content };
  const words = said.filter((x) => x.trim() && !x.trimStart().startsWith('{'));
  const { solid } = summary, raw = summary.failed;
  plainRegionErrors(doc, summary);
  // With its number, as other tools take it.
  if (summary.failed !== raw) { const f = doc.features.find((x) => String(raw).startsWith(`f${x.id} `)); summary.failed = `${f ? `f${f.id} ` : ''}${summary.failed}${/ The solid shown is from before it\.$/.test(raw) ? '. The solid shown is from before it.' : ''}`; }
  if (solid && solid.volume === undefined) Object.assign(solid, { volume: await wholeVolume() });
  // The kernel leaves the built part as it was before the first feature that failed.
  const waiting = summary.features.filter((s: any) => s.state === 'blocked').length;
  const notes = [...modelNotes([...new Set([...(summary.notes ?? []), ...doc.notes.filter((n) => VOLUME_NOTE.test(n))])]).filter((n: string) => !before.includes(n) || VOLUME_NOTE.test(n)).map(tidyNote), ...also];
  return say([...words, did, JSON.stringify({
    ...(summary.failed ? { failed: summary.failed } : {}),
    ...(waiting ? { not_built_after_it: waiting } : {}),
    ...(notes.length ? { notes } : {}),
    ...(solid ? { volume: solid.volume, size: r3((solid.bounds_max as number[]).map((v, i) => v - solid.bounds_min[i])), valid: solid.valid, ...(solid.defects ? { defects: solid.defects } : {}) } : { parts: 'none yet' }),
  })].filter(Boolean).join('\n'));
}

/**
 * Keeps the model in view as it grows, as the person is watching: the first thing in an empty tab, and then all of it, if
 * all of it was in view before. Someone who has zoomed in on a part of it is left there.
 */
function seen(): 'nothing' | 'all' | 'some' {
  const m = mesh();
  if (!m?.indices.length) return 'nothing';
  return !view.renderer || view.renderer.camera.holds(m.min, m.max) ? 'all' : 'some';
}
function showNew(before: ReturnType<typeof seen>) {
  const m = mesh(), now = seen();
  if (m && now !== 'nothing' && (before === 'nothing' || (before === 'all' && now === 'some'))) view.renderer?.camera.fitBox(m.min, m.max);
  view.renderer?.invalidate();
}

/** The kernel indents its JSON, which an AI pays to read. This keeps any words before it, and puts a list's items on a line each. */
function tight(text: string) {
  const at = text.search(/^[[{]/m);
  if (at < 0) return text;
  try {
    const v = JSON.parse(text.slice(at));
    return text.slice(0, at) + (Array.isArray(v) ? `[${v.map((x) => JSON.stringify(x)).join(',\n')}]` : JSON.stringify(v));
  } catch {
    return text;
  }
}

/** Runs one tool for an AI, the same way the UI would do it: each change shows at once and is one step to undo. */
export async function runTool(name: string, args: any): Promise<Answer> {
  const answer = await runOne(name, args);
  const looks = defs.kernel.read.includes(name) || LOOKING.has(name);
  const news = await newsOfChecks(!looks && !answer.isError, name === 'checks_list' || name === 'check_set').catch(() => null);
  const lost = await newsOfRemarks(!looks && !answer.isError).catch(() => null), more = [news, lost].filter((x): x is string => !!x);
  return more.length ? { ...answer, content: [...answer.content, ...more.map((text) => ({ type: 'text' as const, text }))] } : answer;
}

/** Stops a rebuild that takes longer than was allowed, and says so in what the call is answered. */
async function within(seconds: unknown, run: () => Promise<Answer>): Promise<Answer> {
  if (typeof seconds !== 'number' || !(seconds > 0)) throw new Refused('max_seconds has to be a number of seconds above 0.');
  let on: string | null = null;
  const until = performance.now() + seconds * 1000, clock = setInterval(() => {
    // What's built after that is the model as it was.
    if (on !== null || performance.now() < until || !busy()) return;
    on = beingBuilt();
    stopEngine(true);
  }, 100);
  try {
    const answer = await run();
    if (on === null) return answer;
    return { ...say(`Stopped after ${seconds} s, on ${on}. ${answer.content.map((c) => c.text ?? '').join(' ')}`), isError: true };
  } finally {
    clearInterval(clock);
  }
}
const beingBuilt = () => { const id = work()?.feature; return doc.features.find((f) => f.id === id)?.name ?? 'the model'; };

async function runOne(name: string, args: any): Promise<Answer> {
  const a = args && typeof args === 'object' ? args : {};
  if (name === 'rebuild_stop') {
    if (!busy()) return say('Nothing is being rebuilt.');
    const on = beingBuilt();
    stopEngine();
    return say(`Stopped, on ${on}.`);
  }
  if (a.max_seconds !== undefined && (defs.kernel.limited.includes(name) || name === 'shared_variables' || name === 'text_write')) {
    const { max_seconds, ...rest } = a;
    // What's allowed is for the change, and stopping before that would stop a tab from opening.
    await tabsSettled();
    try { return await within(max_seconds, () => runOne(name, rest)); } catch (e) { return { ...say(exactly(e)), isError: true }; }
  }
  try {
    // The document is still there to save.
    if (stopped() !== null && name !== 'document_save') throw new Refused(`The app has stopped, and needs a reload: ask the person to press Reload in it. It said: ${stopped()}`);
    // A tab the person has just clicked may still be opening, and isn't what it will be yet.
    if (!AT_ONCE.has(name)) { await tabsSettled(); await assemblyRead(); }
    const reads = defs.kernel.read.includes(name), changes = defs.kernel.change.includes(name);
    // Without anything to change, it only lists them.
    const lists = name === 'shared_variables' && !a.set && !a.remove && !a.share && !Object.keys(a.folders ?? {}).length;
    if (!reads && !lists && (!LOOKING.has(name) || ((name === 'print_check' || name === 'assembly_loads') && a.keep))) {
      const busy = inTheWay();
      if (busy) throw new Refused(busy);
    }
    const schema = await schemaOf(name);
    const unknown = schema && unknownField(schema, a, name);
    if (unknown) throw new Refused(unknown);
    const before = seen();
    if (!reads && !changes) {
      const answer = await runApp(name, a);
      if (name === 'instance_add') showNew(before);
      return answer;
    }
    if (name === 'render' && activeTab()?.kind === 'assembly') throw new Refused(`${activeTab()!.name} is an assembly, and render draws a Part Studio's parts. look draws an assembly, from any side, with a size, a focus and a section.`);
    if (name !== 'sketch_solve') needs('part-studio');
    const given: any = { ...a };
    if (name === 'sketch_solve') given.parameters = { ...(activeTab()?.kind === 'part-studio' ? namedValues() : {}), ...given.parameters };
    if (name === 'document_show') given.omit_texts_over = BIG_TEXT;
    // In the parts' own colors, as the person sees them.
    if (name === 'render' && given.colors === undefined && given.part_colors === undefined) {
      const looks = partLooks(), colored = (mesh()?.parts ?? []).filter((p) => looks[p.name]?.color && (!given.body || p.name === given.body));
      if (colored.length) given.part_colors = Object.fromEntries(colored.map((p) => [p.name, looks[p.name].color]));
    }
    if (name === 'parameter_set' && given.values !== undefined) {
      const answer = await setSeveral(given);
      showNew(before);
      return answer;
    }
    if (changes) {
      if (name === 'feature_add') given.position ??= insertPosition();
      const did = deedOf(name, given), notes = modelNotes(doc.notes), had = [...(mesh()?.parts ?? [])];
      const also = name === 'feature_add' && given.feature?.type === 'sketch' ? ['the person can see this sketch in the app but not open it, as it\'s of the plain sketch type. A constrained_sketch can be opened, and can hold a curve by a formula too: see Curves by a formula in format_guide'] : [];
      const r = await commit(name, given, true), left = mesh()?.parts ?? [];
      // Parts joined to others by an Add that lists no bodies are easily missed.
      const gone = name === 'feature_add' || name === 'feature_edit' ? had.filter((p) => !left.some((q) => q.name === p.name)).map((p) => `${p.name} (${partLabel(had, p.name, partLooks())})`) : [];
      const answer = await changed(r, [did, gone.length ? `No longer a part of its own, joined to another or cut away: ${gone.join(', ')}. The parts are now ${left.map((p) => p.name).join(', ') || 'none'}.` : ''].filter(Boolean).join('\n'), notes, also);
      showNew(before);
      return answer;
    }
    // Whoever asks for a rebuild by itself wants all it has to say.
    if (name === 'rebuild') given.mass ??= true;
    const r = await serial(() => engine.call(name, given));
    return { content: r.content.map((c) => (c.text === undefined ? c : { ...c, text: tight(c.text) })), ...(r.ok ? {} : { isError: true }) };
  } catch (e) {
    return { ...say(exactly(e) || String(e)), isError: true };
  }
}
