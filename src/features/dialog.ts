import { chainThrough, pathCurves } from '../sketch/ends';
import type { Ent } from '../sketch/geometry';
import { batch, createSignal } from 'solid-js';
import { createStore, produce, reconcile } from 'solid-js/store';
import { closesItself, wholeSketch, type RegionPick } from '../sketch/regions';
import { besideDone, besideFrom, buildAhead, caughtUp, changeComing, doc, documentText, dropUndo, edgeList, findNow, faceList, lastingText, mesh, holdBar, insertPosition, isHidden, isSketchFeature, namedValues, mutate, nextName, onDialogPlace, onDialogRegions, opens, pushUndo, refreshRegions, returnBar, returnTo, sayOpening, setDoc, setRollback, setShapeOnly, standApart, StillOpening, sketchRegions, snapshotAt, ToolError, type EdgeInfo, type FaceInfo, type HeldBar } from '../store/doc';
import type { MeshData } from '../engine/client';
import { chosenFeature, clearSelection, mode, selectedFeature, selectedFeatures, selectedGeometry, selectedParts, selectedRegions, selection, setMode, setSelectedRegions, setSelection, setSelectedFeature, toast, type Selection } from '../store/ui';
import { view } from '../viewport/instance';
import { edgeField, lastSketchId, failureWords, pointsForHoles, defById, defForFeature, LOFT_STARTS, setModelBefore, PICK_KINDS, regionsChosen, setHasBase, SINGLE_KINDS, type FeatureDef, type FieldDef, type FieldKind, type HolePlace, type Section, type Values } from './defs';
import { asksIn, setAnswers } from './asked';
import { copiesFeatures } from './copies';
import { asPart, bodiesOf, madeBy, piece } from './apart';
import { edgesPicked, oneEdge, canonical, isSketchPath, pointWhere, centerSpot, type SketchPath } from './refs';
import { FEATURE_QUAD, isPlaneFeature, refOfQuad, sketchPlane } from '../store/planes';
import { placeIn } from '../store/kernelWords';
import { midName } from '../store/vartext';
import { midUnit, unitProblem, type UnitKind } from '../store/units';

export const [activeDef, setActiveDef] = createSignal<FeatureDef | null>(null);
export const [values, setValues] = createStore<Values>({});
export const [dialogError, setDialogError] = createSignal<string | null>(null);
/** Where in the model that is, if the kernel says, for the view to mark it. */
export const errorPlace = () => (dialogError() && dialogFeature() !== null ? placeIn(doc.steps.find((s) => s.id === dialogFeature())?.error ?? '') : null);
export const [dialogBusy, setDialogBusy] = createSignal(false);
export const [editingId, setEditingId] = createSignal<number | null>(null);
/** The name at the top of the dialog: the feature's own, or what it will be called. */
export const [dialogName, setDialogName] = createSignal('');
/** Showing the finished model while editing an earlier feature, instead of the model as it stood at that feature. */
export const [showingFinal, setShowingFinal] = createSignal(false);
/** Whether any feature comes after this one, for Final to show. At the end of the history it would change nothing. */
export const [hasLaterFeatures, setHasLaterFeatures] = createSignal(false);
/** The field that clicks in the view go to. One at a time, as in Onshape, where it's the box with the blue edge. */
export const [activePick, setActivePick] = createSignal<string | null>(null);

export interface PickBase { faces: FaceInfo[]; edges: EdgeInfo[]; mesh: MeshData }
export const [pickBase, setPickBase] = createSignal<PickBase | null>(null);
/** The model before the feature in a dialog that takes regions, drawn solid under its see-through preview. */
export const [previewBase, setPreviewBase] = createSignal<MeshData | null>(null);
/**
 * Only what the feature adds, for the see-through preview over the model before it. Drawn whole, the model after it would
 * lie exactly in the one before, and their colors would mix in patches.
 */
const [ownShape, setOwnShape] = createSignal<MeshData | null>(null);
export const shapeAlone = () => (showingFinal() || !takesRegions() || values.body === 'surface' || !(values.mode === 'add' || values.mode === 'new_body') ? null : ownShape());
/** A feature shown as a part of its own although it's to be joined to one, whose color it has already. */
export const [lentColor, setLentColor] = createSignal<{ feature: number; from: string } | null>(null);
/** The name of the feature that's being joined to the others with its dialog closed already. */
export const [joining, setJoining] = createSignal<string | null>(null);
setModelBefore(() => {
  const b = pickBase();
  return b ? { faces: b.faces, edges: b.edges, parts: b.mesh.parts } : null;
});

/** Edges of the model before the feature that a fillet or chamfer takes along with those picked, as they run on smoothly from them. */
export const [smoothOn, setSmoothOn] = createSignal<Set<number>>(new Set());
/** How many features there were when the dialog opened, which says whether the one it adds is there yet. */
let countBefore = 0;
let smoothFor = '';
/**
 * Asks the kernel what goes along with the edges picked. Asked before the feature is built with them, so they show at once,
 * however long that takes, or when it can't be built.
 */
function findSmooth() {
  const def = activeDef(), base = pickBase();
  const now: Values | null = def && (def.id === 'fillet' || def.id === 'chamfer') && base && values.edges?.length ? JSON.parse(JSON.stringify(values)) : null;
  // What the feature itself would do: some kinds of fillet always follow them.
  const json = now && def!.make(now);
  const picked = json && json.propagate !== false ? edgeField(now!.edges) : null, ask = JSON.stringify(picked);
  if (ask === smoothFor) return;
  smoothFor = ask;
  if (!picked) return void setSmoothOn(new Set<number>());
  const stands = () => (editingId() !== null || doc.features.length > countBefore ? doc.features[position]?.id : undefined);
  void findNow({ edges: { tangent_to: picked } }, stands).catch(() => null).then((found) => {
    if (smoothFor !== ask || pickBase() !== base) return;
    const all = new Set((found ?? []).map((x) => canonical(x.select)));
    const own = new Set((now!.edges as unknown[]).flatMap((x) => edgesPicked(x, base!.edges)));
    setSmoothOn(new Set(base!.edges.flatMap((e, i) => (all.has(canonical(e.select)) && !own.has(i) ? [i] : []))));
  });
}

let featureId: number | null = null;
/** What was selected when the dialog opened, for Cancel to put back. */
let resume: { feature: number | null; regions: { sketch: number; ids: string[] } | null } = { feature: null, regions: null };
/** Where the rollback bar was when the dialog opened. Editing a feature rolls back to it until the dialog closes. */
let heldBar: HeldBar = { index: null, feature: null };
let position = 0;
let working = false;
let again = false;
/** It's being cancelled, so nothing more is built for it. */
let leaving = false;
let settle: Promise<void> = Promise.resolve();
let touched = false;

const shown = (f: FieldDef) => !f.when || f.when(values);
const pickFields = (def: FeatureDef) => def.fields.filter((f) => PICK_KINDS.has(f.kind));
/** Picks from the model before the feature, rather than from sketches. */
const MODEL_KINDS = new Set<FieldKind>(['edges', 'faces', 'face', 'part', 'parts', 'vertex', 'features', 'plane', 'planes', 'point', 'points', 'line', 'edge', 'path', 'places']);
const takesModelPicks = (def: FeatureDef) => def.fields.some((f) => MODEL_KINDS.has(f.kind));

const activeField = () => {
  const def = activeDef();
  const key = activePick();
  return def && key ? def.fields.find((f) => f.key === key && shown(f)) ?? null : null;
};
/** What a click in the view picks just now. */
export const pickKind = () => activeField()?.kind ?? null;
export const pickKey = () => activeField()?.key ?? null;
/** The field taking clicks, whole, for what it allows beyond its kind. */
export const pickField = () => activeField();
/** Whether the box taking clicks takes planes: one that takes a plane, or a face that a plane can stand in for. */
export const pickTakesPlanes = () => !!planeBox();
/** The plane box that a click on a plane goes in while parts or features are being picked. */
const planeAside = () => {
  const kind = activeField()?.kind;
  return kind === 'parts' || kind === 'features' ? activeDef()!.fields.find((f) => f.aside && shown(f)) ?? null : null;
};
const planeBox = () => {
  const f = activeField();
  return f && (f.kind === 'plane' || f.kind === 'planes' || (f.kind === 'face' && f.takesPlanes)) ? f : planeAside();
};
/** The box a plane clicked now goes in. */
export const planeKey = () => planeBox()?.key ?? null;

const isEmpty = (v: unknown) => v === null || v === undefined || (Array.isArray(v) && v.length === 0);

/** A field that has just come into view and has nothing in it takes the clicks, as Up to face does once it's chosen. */
let lastShown = new Set<string>();
function followPickFields() {
  const def = activeDef();
  if (!def) return;
  const now = pickFields(def).filter(shown);
  const fresh = now.find((f) => !f.waits && !lastShown.has(f.key) && isEmpty(values[f.key]));
  lastShown = new Set(now.map((f) => f.key));
  if (fresh) setActivePick(fresh.key);
  else if (!activeField()) setActivePick(now[0]?.key ?? null);
}


export { canonical };

const regionField = (def: FeatureDef) => def.fields.find((f) => f.kind === 'regions' || f.kind === 'sections');
/** The open dialog takes sketch regions, picked in the view or by a sketch in the list. */
export const takesRegions = () => {
  const def = activeDef();
  return !!def && !!regionField(def);
};
/** It takes regions and has none yet. */
export const nothingPicked = () => takesRegions() && !regionsChosen(values);
/** Its regions box takes a part's flat faces too. */
export const regionsTakeFaces = () => {
  const def = activeDef();
  return !!def && !!def.fields.find((f) => f.kind === 'regions')?.takesFaces;
};
/** Every region the open dialog has picked, from its regions or a loft's profiles, for the view and the list to light. */
export function regionPicksShown(): RegionPick[] {
  const def = activeDef();
  if (!def) return [];
  if (def.fields.some((f) => f.kind === 'sections')) {
    return ((values.sections ?? []) as Section[]).flatMap((x) => (x.id ? [{ sketch: x.sketch, id: x.id }] : wholeSketch(sketchRegions().get(x.sketch)).map((id) => ({ sketch: x.sketch, id }))));
  }
  return (values.regions ?? []) as RegionPick[];
}
/** What the feature still needs before it can be added, if anything. */
const wholeCount = () => {
  const n = Number(values.count);
  return activeDef()?.fields.some((f) => f.key === 'count') && String(values.count ?? '').trim() && Number.isFinite(n) && !Number.isInteger(n) ? 'Count has to be a whole number' : null;
};
export const dialogMissing = () => fieldProblem()?.why ?? wholeCount() ?? activeDef()?.missing?.(values) ?? null;
/** What was typed into one of the dialog's fields that can't be used, such as an angle for a length. The rest stays as it was. */
export const [fieldProblem, setFieldProblem] = createSignal<{ key: string; why: string } | null>(null);
/** Whether anything in the dialog was typed or picked since it opened. */
let byHand = false;
let held: { timer: number; put: () => void } | null = null;
/** Whether what's typed is so far only the beginning of a variable's name. What was wrong before it says nothing of it then. */
export const [namingOn, setNamingOn] = createSignal(false);
/**
 * Takes what's being typed into a field: into the feature at once, unless it has a unit that doesn't fit, or may be about
 * to have one. The m of 100 mm is a hundred metres, so it waits a moment for the next one. The beginning of a variable's
 * name waits for the rest of it, or until the field is left.
 */
export function typeField(key: string, text: string, takes: UnitKind | undefined, put: () => void) {
  if (held) clearTimeout(held.timer);
  held = null;
  setNamingOn(false);
  const take = () => {
    held = null;
    setNamingOn(false);
    const why = unitProblem(text, takes);
    setFieldProblem(why ? { key, why } : null);
    if (!why) put();
  };
  if (midName(text, Object.keys(namedValues()))) {
    held = { timer: 0, put: take };
    setFieldProblem(null);
    setNamingOn(true);
  } else if (midUnit(text)) held = { timer: window.setTimeout(take, 700), put: take };
  else take();
}
/** Takes in what a field was still waiting for more of. */
export const takeTyped = () => { if (held) { clearTimeout(held.timer); held.put(); } };
/** The feature the dialog is making or changing, once its preview has put it in the history. */
const [dialogFeatureId, setDialogFeatureId] = createSignal<number | null>(null);
export const dialogFeature = dialogFeatureId;
/** Only what comes before this feature can be used by it. */
export const pickLimit = () => {
  // With nothing picked its preview is taken out again, and it goes back in where it was.
  const id = dialogFeature();
  const at = id !== null ? doc.features.findIndex((f) => f.id === id) : -1;
  return at >= 0 ? at : position;
};

onDialogPlace(() => (activeDef() ? pickLimit() : null));
onDialogRegions(() => regionPicksShown().map((p) => ({ ...p })));

/** Switches between the finished model and the model as it stood at this feature, with the preview in either. */
export async function toggleFinal() {
  await settle;
  const next = !showingFinal();
  setShowingFinal(next);
  await setRollback(next ? null : featureId !== null ? doc.features.findIndex((f) => f.id === featureId) : position - 1);
}

/** Whether the person has turned the direction themselves. Until then a cut goes into the part. */
let aimed = false;
/** The result and direction the feature had when its dialog opened, for one that's being edited. */
let aimedWith: { mode: string; flip: boolean } | null = null;
const cuts = () => values.mode === 'remove' || values.mode === 'intersect';

/** Whether an extrude has to go against its sketch, or the faces it takes, to go into the part. Null if that isn't plain. */
function inward(): boolean | null {
  const base = pickBase(), sketch = doc.features.find((f) => f.id === ((values.regions ?? []) as RegionPick[])[0]?.sketch);
  if (!base) return null;
  if (!sketch) return values.faces?.length ? true : null;
  const { origin, z } = sketchPlane(sketch);
  const dot = (a: number[], b: number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const ways = new Set(base.faces.filter((f) => f.surface === 'plane' && Math.abs(dot(f.normal, z)) > 1 - 1e-9 && Math.abs(dot(z, [f.center[0] - origin[0], f.center[1] - origin[1], f.center[2] - origin[2]])) < 1e-6).map((f) => dot(f.normal, z) > 0));
  return ways.size === 1 ? [...ways][0] : null;
}

/** Whether the dialog may turn an extrude itself: nobody has, and it doesn't run up to something on one side. */
const mayAim = () => activeDef()?.id === 'extrude' && !aimed && values.body !== 'surface' && !values.symmetric && ['blind', 'through_all', 'up_to_next'].includes(values.end);
/** Points a cut into the part, as Onshape does, and anything else back along its sketch. */
function aim() {
  if (!mayAim()) return;
  const flip = aimedWith && values.mode === aimedWith.mode ? aimedWith.flip : cuts() ? inward() : false;
  if (flip !== null && flip !== !!values.flip) setValues('flip', flip);
}

const featureJson = (def: FeatureDef) => def.make(JSON.parse(JSON.stringify(values)));
const idleNow = () => doc.steps.find((s) => s.id === featureId)?.idle;
/** What the dialog says of a feature that changes nothing. */
/** The feature before this one that keeps it from being built, and why, as this one's own step says nothing of it. */
export const dialogBlocked = () => {
  const own = dialogFeature();
  if (own === null || doc.steps.find((s) => s.id === own)?.state !== 'blocked') return null;
  const at = doc.steps.find((s) => s.state === 'failed'), f = at && doc.features.find((x) => x.id === at.id);
  return f ? { id: f.id, name: f.name, why: failureWords(at.error ?? '', f) } : null;
};
export const dialogIdle = () => (dialogFeature() === null || dialogMissing() ? null : doc.steps.find((s) => s.id === dialogFeature())?.idle ?? null);

/** The parts the preview makes one, by the kernel's names, each list in the order of the parts. */
export const [merged, setMerged] = createSignal<string[][]>([]);
async function findMerged(json: any) {
  const base = pickBase(), now = mesh();
  const joins = json.mode === 'add' || ((json.type === 'mirror' || json.type === 'pattern') && json.mode !== 'new_body');
  const gone = joins && base && now && !showingFinal() ? base.mesh.parts.filter((p) => !p.sheet && !now.parts.some((q) => q.name === p.name)) : [];
  if (!gone.length) return setMerged([]);
  const faces = await faceList();
  const into = new Map<string, string[]>();
  for (const p of gone) {
    const names = new Set(p.faces.map((i) => base!.faces[i]?.name));
    const to = now!.parts.find((q) => q.faces.some((i) => names.has(faces[i]?.name))) ?? (now!.parts.length === 1 ? now!.parts[0] : undefined);
    if (to && base!.mesh.parts.some((q) => q.name === to.name)) into.set(to.name, [...(into.get(to.name) ?? [to.name]), p.name]);
  }
  const order = (name: string) => base!.mesh.parts.findIndex((p) => p.name === name);
  setMerged([...into.values()].map((names) => names.sort((a, b) => order(a) - order(b))));
}
/** Whether the dialog can keep the parts apart: by making the shape a part of its own, or joining only some. */
export const mergeChoices = () => values.mode === 'add' && 'mergeAll' in values;

/** What's being built for the preview. The same again needn't break it off. */
let building = '';
/** Whether it's built as a part of its own first, which is quick, and then joined, which takes long with large parts. */
let twoSteps = false;
/** It's being joined, or about to be, and its shape is on show. */
let atJoin = false;
/** What was built last, and the document that came of it, if it went through to the end. */
let done: { json: string; text: string } | null = null;
const isDone = () => done !== null && done.text === documentText() && done.json === JSON.stringify(activeDef() && featureJson(activeDef()!));
/** Ends the wait before joining. */
let joinNow: (() => void) | null = null;
/** How long the last joining took. A quick one isn't waited for. */
let joinTook = 0;
const PAUSE = 250;
let watchers: (() => void)[] = [];
const tell = () => { const all = watchers; watchers = []; all.forEach((f) => f()); };
/** Once the shape with the dialog's values is on show, or nothing's being built. */
async function shapeShown() {
  while (working && !(atJoin && !again && building === JSON.stringify(activeDef() && featureJson(activeDef()!)))) await new Promise<void>((r) => watchers.push(r));
}

/** The parts whose faces were picked for the shape, or that its sketches lie on. */
function partsUnder(): string[] {
  const base = pickBase();
  if (!base) return [];
  const sketches = new Set([...regionPicksShown().map((p) => p.sketch), values.sketch]);
  const refs = new Set<unknown>([...(values.faces ?? []), ...doc.features.filter((f) => sketches.has(f.id)).map((f) => f.plane?.on_face)]);
  const on = base.faces.flatMap((f, i) => (refs.has(f.name) || refs.has(f.key) ? [partOfFace(base, i)] : []));
  return base.mesh.parts.filter((p) => !p.sheet && on.includes(p.name)).map((p) => p.name);
}
/** Whether the parts it's joined to were chosen by hand, or are those of a feature that's there already. */
let scoped = false;
/**
 * A new shape is joined to the part it was started from and no other, which is what's meant nearly always, and is much
 * quicker than joining large parts to each other. On a plane of its own it's joined to all it meets.
 */
function followPart() {
  if (scoped || editingId() !== null || !('mergeAll' in values) || !takesRegions()) return;
  const several = (pickBase()?.mesh.parts.filter((p) => !p.sheet).length ?? 0) > 1;
  const scope = values.mode === 'add' && values.body !== 'surface' && several ? partsUnder() : [];
  if (JSON.stringify(scope) === JSON.stringify(values.scope) && values.mergeAll === !scope.length) return;
  batch(() => { setValues('mergeAll', !scope.length); setValues('scope', scope); });
}

/** The part a new shape will most likely be joined to: one picked, the one it was started from, or else the first. */
function likelyPart(json: any): string | null {
  const parts = (pickBase()?.mesh ?? previewBase())?.parts ?? [];
  return json.bodies?.[0] ?? partsUnder()[0] ?? parts.find((p) => !p.sheet)?.name ?? null;
}
/** The part it was joined to, as that has other faces now. */
function joinedPart(): string | null {
  const now = new Map(mesh()?.parts.map((p) => [p.name, p.faces.length]));
  return previewBase()?.parts.find((p) => now.has(p.name) && now.get(p.name) !== p.faces.length)?.name ?? null;
}

/**
 * While a dialog reads the model it's opened on. What's typed or picked meanwhile waits for that: without the model to
 * show a new shape over, it would be joined at once, which takes long on a large part.
 */
let reading: Promise<void> | null = null;

async function applyOnce() {
  atJoin = false;
  done = null;
  if (reading) await reading;
  const def = activeDef();
  if (!def || leaving) return;
  followPart();
  aim();
  const json = featureJson(def);
  building = JSON.stringify(json);
  let broken: boolean | undefined;
  twoSteps = json?.mode === 'add' && takesRegions() && def.id !== 'rib' && values.body !== 'surface' && !!previewBase() && !showingFinal();
  if (!json) {
    standApart(null);
    setOwnShape(null);
    if (featureId !== null && editingId() === null) {
      await mutate('feature_delete', { id: featureId });
      featureId = null;
      setDialogFeatureId(null);
    }
    setDialogError(null);
    setMerged([]);
    return;
  }
  const first = twoSteps ? asPart(json) : json;
  const asSet = () => { const j = featureJson(def); building = JSON.stringify(j); if (twoSteps) standApart(featureId, j); return twoSteps ? asPart(j) : j; };
  standApart(twoSteps ? featureId : null, json);
  setShapeOnly(twoSteps);
  if (featureId === null) {
    const r = await mutate('feature_add', { feature: first, name: nextName(def.namePrefix), position });
    featureId = Number(/\(id (\d+)\)/.exec(r.text)![1]);
    setDialogFeatureId(featureId);
    if (twoSteps) standApart(featureId, json);
    broken = r.broken;
  } else {
    // The kernel keeps a feature's parts when an edit doesn't mention them, so an edit back to all of them says so.
    const had = doc.features.find((f) => f.id === featureId);
    const all = Array.isArray(had?.bodies) && had.bodies.length > 0 && !('bodies' in first) && !copiesFeatures(json);
    // The same goes for app data a dialog writes all of, such as a plane's display size turned off again.
    const app = def.ownsApp && had?.app && Object.keys(had.app).length > 0 && !('app' in json);
    const r = await mutate('feature_edit', { id: featureId, feature: { ...first, ...(all ? { bodies: [] } : {}), ...(app ? { app: {} } : {}) } });
    broken = r.broken;
  }
  touched = true;
  // What came of it isn't known, and isn't wanted either.
  if (broken) return;
  // A new rib that misses the part on the side it starts on goes to the other, if it meets it there, and so does an extrude up to a face behind it.
  const behind = def.id === 'rib' ? /without meeting/ : def.id === 'extrude' ? /isn't ahead of the sketch/ : null;
  if (behind && editingId() === null && !aimed && !again && behind.test(doc.steps.find((s) => s.id === featureId)?.error ?? '')) {
    const was = !!values.flip;
    setValues('flip', !was);
    await mutate('feature_edit', { id: featureId, feature: asSet() });
    if (doc.steps.find((s) => s.id === featureId)?.state === 'failed') {
      setValues('flip', was);
      await mutate('feature_edit', { id: featureId, feature: asSet() });
    }
  }
  // A cut into the air goes the other way, if that cuts anything.
  if (values.mode === 'remove' && mayAim() && !(aimedWith && values.mode === aimedWith.mode) && idleNow()) {
    for (let turn = 0; turn < 2 && (turn === 0 || idleNow()); turn++) {
      setValues('flip', !values.flip);
      await mutate('feature_edit', { id: featureId, feature: asSet() });
    }
  }
  const id = featureId!, shown = previewBase() ? bodiesOf(mesh()!, id) : null;
  let final = json;
  if (twoSteps) {
    final = featureJson(def);
    // What can't be a part of its own may still be joined, and if not, that says why.
    if (shown) {
      setOwnShape(shown);
      setLentColor({ feature: id, from: lentColor()?.feature === id && !final.bodies ? lentColor()!.from : likelyPart(final) ?? '' });
      setDialogError(null);
      setMerged([]);
    }
    atJoin = !!shown;
    tell();
    if (shown && !again && !leaving && joinTook > PAUSE) {
      await new Promise<void>((r) => { joinNow = r; setTimeout(r, PAUSE); });
      joinNow = null;
    }
    if (again || leaving) return;
    const from = performance.now();
    setShapeOnly(false);
    const r = await mutate('feature_edit', { id, feature: final });
    atJoin = false;
    if (r.broken) return;
    joinTook = performance.now() - from;
    standApart(null);
    // The dialog was closed meanwhile.
    if (activeDef() !== def || featureId !== id) return;
    const to = joinedPart();
    // One that touches nothing is a part of its own after all.
    if (mesh()?.parts.some((p) => madeBy(p.name, id))) setLentColor(null);
    else if (to) setLentColor({ feature: id, from: to });
    if (!shown) setOwnShape(null);
  } else {
    setLentColor(null);
    setOwnShape(json.mode === 'new_body' ? shown : null);
  }
  if (!again) done = { json: JSON.stringify(final), text: documentText() };
  const step = doc.steps.find((s) => s.id === featureId);
  // With something changed meanwhile, what went wrong was with the settings before.
  setDialogError(step?.state === 'failed' && !again ? failureWords(step.error ?? 'This feature failed.', json, values.at) : null);
  await findMerged(json);
}

/** After this long without a change, in ms, what comes after the feature is built too, for when the dialog closes. */
const PAUSED = 500;
let aheadTimer: ReturnType<typeof setTimeout> | undefined;
function aheadSoon(ms: number) {
  clearTimeout(aheadTimer);
  aheadTimer = setTimeout(async () => {
    if (!activeDef() || working || reading || leaving || !touched || dialogError() || dialogMissing()) return;
    // Something came in between, such as a finer mesh for the view. What was finished by then is kept.
    if (!(await buildAhead(heldBar.index).catch(() => true)) && activeDef() && !working) aheadSoon(2 * PAUSED);
  }, ms);
}

/** What went wrong once the dialog was closed. */
let lost: unknown = null;
/** Builds the feature as it stands, for a live preview. Changes made meanwhile collapse into one more run. */
export function applyPreview() {
  // It's built with what's in the dialog once the model has been read.
  if (working && reading) return settle;
  if (working) {
    const def = activeDef(), other = !!def && JSON.stringify(featureJson(def)) !== building;
    // The same as is being joined already isn't begun again.
    if (atJoin && !other && !again) return settle;
    again = true;
    joinNow?.();
    setDialogError(null);
    if (other) changeComing(position, atJoin);
    return settle;
  }
  working = true;
  setDialogBusy(true);
  settle = (async () => {
    do {
      again = false;
      try {
        await applyOnce();
      } catch (e) {
        if (activeDef()) setDialogError(again ? null : (e as Error).message);
        else lost = e;
      }
      // Within the loop, as something can be changed while it waits for this.
      if (!again && !leaving) await caughtUp().catch(() => {});
    } while (again && !leaving);
    working = atJoin = false;
    setShapeOnly(false);
    setDialogBusy(false);
    tell();
    aheadSoon(PAUSED);
  })();
  return settle;
}

/**
 * Something was changed beside the dialog, such as a variable. What the dialog says went wrong may not be so any more, or
 * something may be wrong with it now, so it's tried again.
 */
function changedBeside() {
  if (!activeDef() || leaving) return;
  if (dialogError() || doc.steps.find((s) => s.id === featureId)?.state === 'failed') void applyPreview();
}

export function setValue(key: string, value: unknown) {
  // A box that's only left says its value again.
  if (JSON.stringify(values[key]) !== JSON.stringify(value)) byHand = true;
  if (key === 'flip') aimed = true;
  if (key === 'mergeAll' || key === 'scope') scoped = true;
  // Put in whole: the store would merge an object into the one there, and a line picked after another would be both.
  setValues(produce((v) => { v[key] = value; }));
  followPickFields();
  findSmooth();
  void applyPreview();
}

/** Changes one thing inside a value, such as one step of a sweep's path, so what shows it stays put while it's typed in. */
export function setValueAt(key: string, index: number, field: string, value: unknown) {
  if (JSON.stringify(values[key]?.[index]?.[field]) !== JSON.stringify(value)) byHand = true;
  (setValues as any)(key, index, field, value);
  void applyPreview();
}

function close() {
  clearTimeout(aheadTimer);
  if (held) clearTimeout(held.timer);
  held = null;
  setFieldProblem(null);
  setActiveDef(null);
  setActivePick(null);
  setEditingId(null);
  setShowingFinal(false);
  setDialogError(null);
  setMerged([]);
  setPickBase(null);
  smoothFor = '';
  setSmoothOn(new Set<number>());
  setPreviewBase(null);
  setOwnShape(null);
  setLentColor(null);
  standApart(null);
  done = null;
  setValues(reconcile({}));
  view.renderer?.setPickMesh(null);
  if (view.renderer) {
    view.renderer.pickMask = { faces: true, edges: true, planes: true, regions: true };
    view.renderer.regionsOnTop = false;
    view.renderer.invalidate();
  }
  featureId = null;
  setDialogFeatureId(null);
  lastShown = new Set();
  setSelection({ faces: [], edges: [] });
  setSelectedRegions(null);
}

/** What the view lets a click land on, for the field taking clicks. */
export function applyPickMask() {
  const r = view.renderer;
  if (!r || !activeDef()) return;
  const kind = pickKind();
  // A point is found near the face or edge under the pointer, and a line can be the axis of a round face.
  const faces = kind === 'faces' || kind === 'face' || kind === 'part' || kind === 'parts' || kind === 'features' || kind === 'plane' || kind === 'planes' || kind === 'point' || kind === 'points' || kind === 'line' || kind === 'axis' || kind === 'places';
  const edges = kind === 'edges' || kind === 'vertex' || kind === 'point' || kind === 'points' || kind === 'line' || kind === 'edge' || kind === 'path' || kind === 'axis';
  // Extrude's box takes a part's flat faces as well as regions, as Onshape's does.
  r.pickMask = { faces: faces || (kind === 'regions' && regionsTakeFaces() && !!pickBase()), edges, planes: pickTakesPlanes(), regions: kind === 'regions' || kind === 'sections' };
  r.regionsOnTop = takesRegions();
  r.invalidate();
}

/** Dialogs that open as soon as the last one is through. */
let waiting = 0;
export async function openDialog(defId: string, editId: number | null = null, preset?: Values) {
  if (opens()) return sayOpening();
  // The pick of a plane for a sketch is over, too: one tool at a time.
  if (mode() === 'pick-plane') setMode('part');
  waiting++;
  try {
    await leaveDialog();
    if (joining()) await settle;
  } finally {
    waiting--;
  }
  byHand = false;
  if (held) clearTimeout(held.timer);
  held = null;
  setNamingOn(false);
  const def = defById(defId);
  if (!def) return;
  const existing = editId !== null ? doc.features.find((f) => f.id === editId) : null;
  position = existing ? doc.features.findIndex((f) => f.id === editId) : insertPosition();
  if (def.needsBody && position === 0) {
    toast(`${def.title} needs a part to work on.`);
    return;
  }
  // Before its picks are read, which are of the face as it is where the feature stands.
  await refreshRegions(position);
  resume = { feature: selectedFeature(), regions: selectedRegions() };
  heldBar = holdBar();
  besideFrom(lastingText(), changedBeside);
  touched = false;
  setHasLaterFeatures(doc.features.slice(existing ? position + 1 : position).some((f) => !isHidden(f)));
  countBefore = doc.features.length;
  featureId = editId;
  setDialogFeatureId(editId);
  setEditingId(editId);
  setDialogName(existing?.name ?? nextName(def.namePrefix));
  setDialogError(null);
  // Anything before this feature that isn't a sketch has made or changed a solid. With none, New is all that makes sense.
  const base = doc.features.slice(0, position).some((f) => !isSketchFeature(f) && !f.suppressed);
  setHasBase(base);
  const initial = { ...(existing ? def.read(existing) : def.defaults()), ...preset };
  if (!base && initial.mode === 'add') initial.mode = 'new_body';
  aimed = false;
  scoped = !!preset && ('mergeAll' in preset || 'scope' in preset);
  aimedWith = existing ? { mode: initial.mode, flip: !!initial.flip } : null;
  setValues(reconcile(initial));
  setActiveDef(def);
  lastShown = new Set(pickFields(def).filter(shown).map((f) => f.key));
  // With its regions already there, as when a sketch was selected first, a revolve wants its axis next, as Onshape's does.
  const axis = def.fields.find((f) => f.kind === 'axis');
  // Otherwise the first box with nothing in it, as a draft's faces come before its neutral plane, which starts as Top.
  const boxes = pickFields(def).filter(shown);
  const first = (existing ? null : boxes.find((f) => f.key === def.startPick) ?? boxes.find((f) => isEmpty(initial[f.key]))) ?? boxes[0];
  setActivePick(axis && !existing && regionsChosen(initial) ? axis.key : first?.key ?? null);
  applyPickMask();
  // As in Onshape, editing shows the model as it stood when this feature was made, with everything after it gone.
  if (existing) await setRollback(position);
  if ((regionField(def) || takesModelPicks(def) || def.needsModel) && position > 0) {
    let read!: () => void;
    const mine = (reading = new Promise<void>((r) => { read = r; }));
    try {
      const snap = await snapshotAt(position - 1, existing ? asksIn(existing) : []);
      if (activeDef() !== def) return;
      if (regionField(def)) setPreviewBase(snap.mesh);
      if (takesModelPicks(def)) view.renderer?.setPickMesh(snap.mesh);
      if (takesModelPicks(def) || def.needsModel) {
        setAnswers(snap, snap.answers, canonical);
        setPickBase({ faces: snap.faces, edges: snap.edges, mesh: snap.mesh });
        applyPickMask();
        findSmooth();
      }
    } finally {
      if (reading === mine) reading = null;
      read();
    }
  }
  if (!existing) void applyPreview();
  else if (previewBase() && existing.mode === 'add') {
    // Until something is changed in it there's only the finished shape, so what it added is found by its faces' names.
    const [faces, edges] = [await faceList(), await edgeList()], now = mesh(), own = `f${existing.id}:`;
    if (activeDef() !== def || featureId !== existing.id || working || touched || !now) return;
    const mine = (list: { name: string }[], is: (n: string) => boolean) => new Set(list.flatMap((x, i) => (is(x.name) ? [i] : [])));
    setOwnShape(piece(now, mine(faces, (n) => n.startsWith(own)), mine(edges, (n) => n.split('|').some((x) => x.startsWith(own)))));
  }
}

/** The body a face of the model before the feature belongs to. */
export const partOfFace = (base: PickBase, face: number) => base.mesh.parts.find((p) => p.faces.includes(face))?.name ?? null;

/** Whether a feature can be picked for a mirror or pattern to copy: one before it that isn't a sketch. */
export function featurePickable(id: number) {
  const at = doc.features.findIndex((f) => f.id === id);
  return at >= 0 && at < pickLimit() && !isSketchFeature(doc.features[at]);
}
/** The feature that made a face, from its name, which starts with that feature's: f3:side.0 was made by feature 3. */
export function featureOfFace(base: PickBase, face: number): number | null {
  const m = /^f(\d+)[:.]/.exec(base.faces[face]?.name ?? '');
  const id = m ? Number(m[1]) : null;
  return id !== null && featurePickable(id) ? id : null;
}
/** The features the box taking clicks has picked, for the list to light them. */
export const featurePicks = (): number[] => (pickKind() === 'features' ? (values[pickKey()!] ?? []) : []);
/** A feature clicked in the list, or by a face it made: in it goes, or out if it was in. They're kept in history order. */
export function pickFeature(id: number) {
  const key = pickKey();
  if (!key || pickKind() !== 'features' || !featurePickable(id)) return;
  const now: number[] = [...(values[key] ?? [])];
  const next = now.includes(id) ? now.filter((x) => x !== id) : [...now, id];
  const order = (x: number) => doc.features.findIndex((f) => f.id === x);
  setValue(key, next.sort((a, b) => order(a) - order(b)));
}

/**
 * Whether a plane drawn in the view can be picked: Top, Front and Right always, and a plane feature that comes before
 * this one. The plane being made is drawn too, but can't be made from itself.
 */
export function quadPickable(quad: number) {
  if (quad < FEATURE_QUAD) return true;
  const at = doc.features.findIndex((f) => f.id === quad - FEATURE_QUAD);
  return at >= 0 && at < pickLimit() && isPlaneFeature(doc.features[at]);
}

/** Whether a reference is in the box taking clicks. */
export function refPicked(ref: unknown) {
  const key = planeAside()?.key ?? pickKey();
  if (!key) return false;
  const v = values[key];
  const c = canonical(ref);
  return Array.isArray(v) ? v.some((x) => canonical(x) === c) : v !== null && v !== undefined && canonical(v) === c;
}

/**
 * A plane, point, line or edge clicked for the box taking clicks. One that holds one thing takes it in place of what
 * it had, or lets it go if it's clicked again. A list adds it, or drops it if it's in, and stops at as many as it takes.
 * Says whether it went in.
 */
/** Whether the box taking clicks is a hole's points, which a sketch in the list gives all of its own to. */
export const takesSketchPoints = () => activeField()?.kind === 'points' && !!activeField()?.sketchOnly;
/** Takes every point drawn as one in a sketch, in place of another sketch's. With all of them in already, it takes them out. */
export function pickSketchPoints(sketch: number) {
  const all = pointsForHoles(sketch), list = (values.at ?? []) as typeof all;
  if (!all.length) return toast('No points are drawn in that sketch. Click the ends or centres of its curves in the view.');
  const allIn = all.every((p) => list.some((x) => canonical(x) === canonical(p)));
  const kept = list.filter((x) => x.sketch === sketch);
  setValue('at', allIn ? kept.filter((x) => !all.some((p) => canonical(p) === canonical(x))) : [...kept, ...all.filter((p) => !kept.some((x) => canonical(x) === canonical(p)))]);
}

/** The place set down by its coordinates that's at the middle of the round thing picked, in the list. */
function fixedThere(ref: any, list: any[]) {
  const base = pickBase(), at = ref?.axis_of !== undefined && base ? pointWhere(ref, base.faces, base.edges) : null;
  return at ? list.findIndex((x) => { const p = Array.isArray(x?.at) && canonical(x.plane) === canonical(ref.plane) ? pointWhere(x, base!.faces) : null; return !!p && Math.hypot(p[0] - at[0], p[1] - at[1], p[2] - at[2]) < 1e-3; }) : -1;
}

export function pickRef(ref: unknown): boolean {
  const field = planeAside() ?? activeField();
  if (!field || ref === null || ref === undefined) return false;
  const key = field.key;
  if (field.kind === 'path') return pickPath(key, ref);
  const c = canonical(ref);
  if (SINGLE_KINDS.has(field.kind)) {
    const again = values[key] !== null && values[key] !== undefined && canonical(values[key]) === c;
    setValue(key, again ? null : JSON.parse(c));
    if (!again) moveOn(field);
    return true;
  }
  const list: unknown[] = JSON.parse(JSON.stringify(values[key] ?? []));
  const at = list.findIndex((x) => canonical(x) === c), fixed = at < 0 ? fixedThere(ref, list) : -1;
  if (at >= 0) list.splice(at, 1);
  // The hole that was set down there goes by what's round from now on, and stays the hole it was.
  else if (fixed >= 0) list[fixed] = JSON.parse(c);
  else if (field.max && list.length >= field.max) return false;
  else list.push(JSON.parse(c));
  setValue(key, list);
  if (field.max && list.length === field.max) moveOn(field);
  return true;
}

const entitiesOf = (sketch: number) => (doc.features.find((f) => f.id === sketch)?.sketch?.entities ?? []) as Ent[];
/** The curves of a sketch that a path goes along. */
export const curvesOfPath = (path: SketchPath) => path.curves ?? pathCurves(entitiesOf(path.sketch));
/** What a click on a sketch's curve adds to a path or takes out of it: it alone once it's in, and otherwise with all that goes on from it. */
export function curvesClicked(sketch: number, entity: number): number[] {
  if (activeField()?.sketchOnly) return pathCurves(entitiesOf(sketch));
  const now = ((values[pickKey()!] ?? []) as unknown[]).find((x) => isSketchPath(x) && x.sketch === sketch) as SketchPath | undefined;
  return now && curvesOfPath(now).includes(entity) ? [entity] : chainThrough(entitiesOf(sketch), entity);
}
/** Puts a sketch's curve into the path, with those that go on from it, or takes it out. */
export function togglePathCurve(sketch: number, entity: number) {
  const key = pickKey();
  if (!key) return;
  if (activeField()?.sketchOnly) return void pickRef({ sketch });
  const now = ((values[key] ?? []) as unknown[]).find((x) => isSketchPath(x) && x.sketch === sketch) as SketchPath | undefined;
  const had = now ? curvesOfPath(now) : [];
  const curves = had.includes(entity) ? had.filter((x) => x !== entity) : [...had, ...chainThrough(entitiesOf(sketch), entity).filter((x) => !had.includes(x))];
  // All of a sketch is just the sketch, so it keeps up as curves come and go.
  const all = pathCurves(entitiesOf(sketch));
  const whole = curves.length === all.length && chainThrough(entitiesOf(sketch), entity).length === all.length;
  setValue(key, !curves.length ? [] : [whole ? { sketch } : { sketch, curves }]);
}

/**
 * A sweep path, as Onshape's takes it: a sketch in the list gives all of its curves, end to end, and clicks on a part's
 * edges add them up. It's one or the other, so a sketch replaces edges and edges replace a sketch.
 */
function pickPath(key: string, ref: unknown): boolean {
  const list: unknown[] = JSON.parse(JSON.stringify(values[key] ?? []));
  if (ref && typeof ref === 'object' && typeof (ref as any).sketch === 'number') {
    const sketch = (ref as any).sketch as number;
    const again = list.length === 1 && isSketchPath(list[0]) && list[0].sketch === sketch && !list[0].curves;
    setValue(key, again ? [] : [{ sketch }]);
    return true;
  }
  if (activeField()?.sketchOnly) return false;
  const edges = list.filter((x) => !isSketchPath(x));
  const c = canonical(ref);
  const at = edges.findIndex((x) => canonical(x) === c);
  if (at >= 0) edges.splice(at, 1);
  else edges.push(JSON.parse(c));
  setValue(key, edges);
  return true;
}

/** A place clicked on a round face for a hole. A hole goes on one face, so another takes the place of the one it had. */
export function pickPlace(face: string, place: HolePlace) {
  const list = values.face === face ? ((values.places ?? []) as HolePlace[]).map((p) => ({ ...p })) : [];
  setValues(produce((v) => { v.face = face; v.places = [...list, place]; }));
  void applyPreview();
}

/** Lets the round face go, with the places on it. */
export function clearPlaces() {
  setValues(produce((v) => { v.face = null; v.places = []; }));
  void applyPreview();
}

/** A box that has all it takes hands the clicks to the next empty one after it, as a point normal's point to its line. */
function moveOn(field: FieldDef) {
  const def = activeDef();
  if (!def) return;
  const boxes = pickFields(def).filter(shown);
  const next = boxes.slice(boxes.indexOf(field) + 1).find((f) => isEmpty(values[f.key]));
  if (next) activatePick(next.key);
}

/** A plane drawn in the view, as the kernel names it, for a box that takes planes. */
export const refOfPlaneQuad = (quad: number) => (quadPickable(quad) ? refOfQuad(quad) : null);

/** Whether two faces lie in one surface: one plane, or one cylinder, cone or sphere about one axis. */
function oneSurface(a: FaceInfo, b: FaceInfo) {
  if (a.surface !== b.surface) return false;
  const dot = (u: number[], v: number[]) => u[0] * v[0] + u[1] * v[1] + u[2] * v[2];
  const sub = (u: number[], v: number[]) => [u[0] - v[0], u[1] - v[1], u[2] - v[2]];
  if (a.surface === 'plane') return dot(a.normal, b.normal) > 1 - 1e-9 && Math.abs(dot(sub(a.center, b.center), a.normal)) < 1e-6;
  if (!a.axis || !b.axis || Math.abs((a.radius ?? 0) - (b.radius ?? 0)) > 1e-6) return false;
  const d = a.axis.direction, len = Math.hypot(d[0], d[1], d[2]) || 1;
  const off = sub(b.axis.point, a.axis.point);
  const along = dot(off, d) / len;
  return Math.abs(Math.abs(dot(d, b.axis.direction)) / len / (Math.hypot(...b.axis.direction) || 1) - 1) < 1e-9 && Math.hypot(...off) ** 2 - along ** 2 < 1e-10;
}

/**
 * A face named for what lies in its surface, a plane or an axis, rather than for the face itself: its name, even when
 * that covers several pieces, as long as they all lie in one surface, which the kernel takes as one. A key only when
 * the name covers faces in different places, such as a pattern's copies.
 */
export function surfaceRef(base: PickBase, i: number) {
  const f = base.faces[i];
  if (!f) return null;
  return base.faces.every((x) => x.name !== f.name || oneSurface(x, f)) ? f.name : f.key;
}

/** How a face is named for the kernel: by its name if nothing else has it, and otherwise by its own key. */
export function faceRef(base: PickBase, i: number) {
  const f = base.faces[i];
  if (!f) return null;
  return base.faces.filter((x) => x.name === f.name).length === 1 ? f.name : f.key;
}

/** A face for the list taking clicks: by its name, or by its own key where the field wants only the one clicked. */
const facePick = (base: PickBase, i: number) => (activeField()?.keyed ? faceRef(base, i) : base.faces[i]?.name ?? null);

const same = (a: RegionPick, b: RegionPick) => a.sketch === b.sketch && a.id === b.id;
const regionPicks = () => ((values.regions ?? []) as RegionPick[]).map((p) => ({ ...p }));

/** A click on a region adds it, or drops it if it's in. Regions of several sketches can go into one extrude. */
/** Whether the regions box takes just one. */
const takesOne = () => !!activeField()?.single;
/** Whether a sketch's open curves can be picked for it too: for a surface or a thin wall, or a dialog that always takes them. */
export const takesOpenCurves = () => !!activeDef() && (!!regionField(activeDef()!)?.takesOpen || values.body === 'surface' || !!values.thinOn);
export function toggleRegion(sketch: number, id: string) {
  const list = regionPicks();
  const i = list.findIndex((p) => same(p, { sketch, id }));
  if (i >= 0 && !(takesOne() && list.length > 1)) list.splice(i, 1);
  else if (takesOne()) list.splice(0, list.length, { sketch, id });
  else list.push({ sketch, id });
  setValues({ sketch: list[0]?.sketch ?? sketch, regions: list });
  void applyPreview();
}

/** Everything inside a selection box joins the picks. Unlike a click, a box only ever adds. */
export function addRegions(found: { sketch: number; id: string }[]) {
  if (!found.length) return;
  const list = regionPicks();
  if (takesOne()) return toggleRegion(found[0].sketch, found[0].id);
  for (const r of found) if (!list.some((p) => same(p, r))) list.push({ sketch: r.sketch, id: r.id });
  setValues({ sketch: list[0].sketch, regions: list });
  void applyPreview();
}

const sectionList = () => ((values.sections ?? []) as Section[]).map((x) => ({ ...x }));
const sameSection = (a: Section, b: Section) => a.sketch === b.sketch && (a.id ?? null) === (b.id ?? null);

/** A loft's profile, clicked in the view: added at the end, in the order they're clicked, or dropped if it's in. */
export function toggleSection(section: Section) {
  const list = sectionList();
  // A region that's all its sketch makes is the same profile as the sketch.
  const whole = wholeSketch(sketchRegions().get(section.sketch));
  const matches = (x: Section) => sameSection(x, section) || (x.sketch === section.sketch && (!x.id || !section.id) && whole.length === 1 && whole[0] === (x.id ?? section.id));
  const i = list.findIndex(matches);
  if (i >= 0) removeSection(i);
  else setValue('sections', [...list, section]);
}

export function removeSection(at: number) {
  // Where each later profile starts moves up with it.
  setValues(produce((v) => {
    v.sections = sectionList().filter((_, i) => i !== at);
    for (let i = at; i < LOFT_STARTS; i++) v[`at${i}`] = v[`at${i + 1}`] ?? null;
  }));
  followPickFields();
  void applyPreview();
}

/** A sketch chosen in the list brings all of it, or takes it all out again if it's all in. A loft takes it as one profile. */
export function pickWholeSketch(sketch: number) {
  if (activeDef()?.fields.some((f) => f.kind === 'sections')) return toggleSection({ sketch });
  if (pickKind() === 'path') return void pickRef({ sketch });
  const all = wholeSketch(sketchRegions().get(sketch)).map((id) => ({ sketch, id }));
  const list = takesOne() ? regionPicks().filter((p) => p.sketch === sketch) : regionPicks();
  if (!all.length && takesOpenCurves()) {
    setValues({ sketch, regions: [], faces: [] });
    return void applyPreview();
  }
  const allIn = all.length > 0 && all.every((r) => list.some((p) => same(p, r)));
  const next = allIn ? list.filter((p) => p.sketch !== sketch) : [...list, ...all.filter((r) => !list.some((p) => same(p, r)))];
  setValues({ sketch: next[0]?.sketch ?? sketch, regions: next });
  void applyPreview();
}

/** Empties the regions and faces. A sketch with regions stays on show to pick from, and one without has nothing to keep it for. */
export function clearRegions() {
  setValues({ regions: [], faces: [], sketch: sketchRegions().get(values.sketch)?.length ? values.sketch : null });
  void applyPreview();
}

/** Whether a face of the model before this feature is flat, which is what an extrude can take. */
export const flatFace = (base: PickBase, i: number) => base.faces[i]?.surface === 'plane';

/** A click on a flat face adds it to an extrude, or drops it if it's in. */
function toggleFace(base: PickBase, i: number) {
  const ref = flatFace(base, i) ? faceRef(base, i) : null;
  if (!ref) return;
  const list: string[] = [...(values.faces ?? [])];
  setValue('faces', list.includes(ref) ? list.filter((x) => x !== ref) : [...list, ref]);
}

export function removeFace(ref: string) {
  setValue('faces', ((values.faces ?? []) as string[]).filter((x) => x !== ref));
}

export function removeRegions(sketch: number, ids?: string[]) {
  const next = regionPicks().filter((p) => p.sketch !== sketch || (ids && !ids.includes(p.id)));
  setValues({ regions: next, sketch: next[0]?.sketch ?? values.sketch });
  void applyPreview();
}

/** What's already selected, for a dialog that takes regions: regions in the view, or a sketch in the list. */
function regionsFromSelection(): Values | undefined {
  const picked = selectedRegions();
  if (picked) {
    const there = sketchRegions().get(picked.sketch) ?? [];
    const ids = picked.ids.filter((id) => there.some((r) => r.id === id));
    if (ids.length) return { sketch: picked.sketch, regions: ids.map((id) => ({ sketch: picked.sketch, id })) };
  }
  const chosen = doc.features.find((f) => f.id === chosenFeature());
  if (chosen && isSketchFeature(chosen)) return { sketch: chosen.id, regions: wholeSketch(sketchRegions().get(chosen.id)).map((id) => ({ sketch: chosen.id, id })) };
  return undefined;
}

/** Makes a field take the clicks. */
export function activatePick(key: string) {
  setActivePick(key);
  applyPickMask();
}

/** A pick in the viewport, while a dialog takes a selection. For a vertex, `end` says which end of the edge was nearer. */
export function togglePick(hit: { kind: string; id: number }, end: 'start' | 'end' = 'start') {
  const base = pickBase();
  const key = pickKey();
  const kind = pickKind();
  if (!base || !key) return;
  const toggled = <T>(list: T[], item: T) => {
    const c = canonical(item);
    return list.some((x) => canonical(x) === c) ? list.filter((x) => canonical(x) !== c) : [...list, item];
  };
  if (hit.kind === 'face' && kind === 'regions') {
    if (regionsTakeFaces()) toggleFace(base, hit.id);
  } else if (hit.kind === 'edge' && kind === 'edges') {
    const select = base.edges[hit.id]?.select;
    if (select !== undefined) setValue(key, toggled(JSON.parse(JSON.stringify(values[key] ?? [])), select));
  } else if (hit.kind === 'edge' && kind === 'vertex') {
    const e = base.edges[hit.id];
    const vertex = e?.[end === 'start' ? 'start_vertex' : 'end_vertex'];
    if (vertex) setValue(key, { faces: vertex.faces, near: e[end] });
  } else if (hit.kind === 'face' && kind === 'faces') {
    const name = facePick(base, hit.id);
    if (name) setValue(key, toggled([...(values[key] ?? [])], name));
  } else if (hit.kind === 'face' && kind === 'face') {
    const ref = activeField()?.surface ? surfaceRef(base, hit.id) : faceRef(base, hit.id);
    if (ref) setValue(key, values[key] === ref ? null : ref);
  } else if (hit.kind === 'plane' && pickTakesPlanes()) {
    pickRef(refOfPlaneQuad(hit.id));
  } else if (hit.kind === 'face' && kind === 'features') {
    const id = featureOfFace(base, hit.id);
    if (id !== null) pickFeature(id);
  } else if (hit.kind === 'face' && (kind === 'part' || kind === 'parts')) {
    const part = partOfFace(base, hit.id);
    if (part) pickPart(part);
  }
}

/** Whether the box taking clicks takes parts. */
export const pickTakesParts = () => pickKind() === 'part' || pickKind() === 'parts';
export const partPicked = (name: string) => (pickKind() === 'parts' ? (values[pickKey()!] ?? []).includes(name) : pickKind() === 'part' && values[pickKey()!] === name);
/** A part clicked in the view or the list: in it goes, or out if it was in. One the feature itself makes can't be picked. */
export function pickPart(name: string) {
  const key = pickKey();
  if (!key || !pickTakesParts() || !pickBase()?.mesh.parts.some((p) => p.name === name)) return;
  if (pickKind() === 'part') {
    const again = values[key] === name;
    setValue(key, again ? null : name);
    if (!again) moveOn(activeField()!);
    return;
  }
  const list: string[] = values[key] ?? [];
  setValue(key, list.includes(name) ? list.filter((x) => x !== name) : [...list, name]);
}

/** A revolve's axis, from a line of its sketch clicked in the view, or one of the sketch's own axes. Once more takes it off. */
export function pickAxisLine(choice: string) {
  const key = pickKey();
  if (key) setValue(key, values[key] === choice ? '' : choice);
}

/** A revolve's axis, from any other line: a part's edge, another sketch's line, or the axis of something round. */
export function pickAxisRef(ref: unknown) {
  const key = pickKey();
  if (!key) return;
  setValue('customAxis', JSON.parse(canonical(ref)));
  setValue(key, 'custom');
}

/** Everything inside a selection box joins the picks. Unlike a click, a box only ever adds. */
export function addPicks(found: { faces: number[]; edges: number[] }) {
  const base = pickBase();
  const key = pickKey();
  const kind = pickKind();
  if (!base || !key) return;
  if (kind === 'edges') {
    const list: unknown[] = JSON.parse(JSON.stringify(values[key] ?? []));
    const have = new Set(list.map(canonical));
    for (const i of found.edges) {
      const select = base.edges[i]?.select;
      if (select !== undefined && !have.has(canonical(select))) {
        have.add(canonical(select));
        list.push(select);
      }
    }
    setValue(key, list);
  } else if (kind === 'faces') {
    const names = new Set<string>(values[key] ?? []);
    for (const i of found.faces) if (base.faces[i]) names.add(facePick(base, i)!);
    setValue(key, [...names]);
  } else if (kind === 'regions' && regionsTakeFaces()) {
    const refs = new Set<string>(values.faces ?? []);
    for (const i of found.faces) {
      const ref = flatFace(base, i) ? faceRef(base, i) : null;
      if (ref) refs.add(ref);
    }
    if (refs.size !== (values.faces ?? []).length) setValue('faces', [...refs]);
  } else if (kind === 'features') {
    const ids = new Set<number>(values[key] ?? []);
    for (const i of found.faces) {
      const id = featureOfFace(base, i);
      if (id !== null) ids.add(id);
    }
    const order = (x: number) => doc.features.findIndex((f) => f.id === x);
    setValue(key, [...ids].sort((a, b) => order(a) - order(b)));
  } else if (kind === 'parts') {
    const names = new Set<string>(values[key] ?? []);
    for (const i of found.faces) {
      const part = partOfFace(base, i);
      if (part) names.add(part);
    }
    setValue(key, [...names]);
  }
}

/** Closes the dialog while its feature is still being joined. */
async function joinAfter(def: FeatureDef) {
  const id = featureId!, was = besideDone(), name = dialogName(), color = lentColor(), meant = featureJson(def);
  lost = null;
  joinNow?.();
  pushUndo(was);
  batch(() => {
    close();
    standApart(id, meant);
    setLentColor(color);
    setJoining(name);
    setSelectedFeature(id);
  });
  await settle;
  standApart(null);
  setLentColor(null);
  setJoining(null);
  const step = doc.steps.find((s) => s.id === id), f = doc.features.find((x) => x.id === id);
  if (!lost && step?.state !== 'failed') return refreshRegions();
  // It was undone, or another document is open.
  if (!f || lost instanceof StillOpening || opens()) return;
  const why = lost ? (lost as Error).message : failureWords(step!.error ?? 'This feature failed.', f);
  if (waiting || activeDef() || mode() !== 'part') return void toast(`${name} can’t be joined. ${why}`, 'error');
  await openDialog(def.id, id);
  if (activeDef() !== def || featureId !== id) return;
  // Cancel leaves it out, as if the dialog had never been closed.
  const without = dropUndo(was, id);
  besideDone();
  besideFrom(without, changedBeside);
  touched = byHand = true;
  setDialogError(why);
}

export async function acceptDialog() {
  takeTyped();
  const def = activeDef();
  if (!def || dialogMissing()) return;
  if (reading) await reading;
  if (activeDef() !== def) return;
  // Joining a large part takes long. With the shape on show the dialog is through, and comes back only if it can't be done.
  if (editingId() === null && heldBar.index === null && !hasLaterFeatures() && previewBase()) {
    if (!working && !isDone()) void applyPreview();
    await shapeShown();
    if (activeDef() !== def) return;
    if (working && atJoin && !dialogError()) return joinAfter(def);
  }
  if (!isDone()) await applyPreview();
  await settle;
  if (dialogError()) return;
  const id = featureId;
  const editing = editingId() !== null;
  const held = heldBar;
  const before = besideDone();
  if (touched) pushUndo(before);
  close();
  if (id !== null) setSelectedFeature(id);
  // An edit goes back to where the bar was. A new feature went in at the bar, so the bar belongs just after it.
  await returnBar(editing || id === null ? held : { ...held, feature: id });
  await refreshRegions();
}

/**
 * Leaves the dialog for something else, such as another tool. What was typed or picked in it by hand is kept, as pressing
 * Enter first would, and one that was only opened goes away again.
 */
export async function leaveDialog() {
  const def = activeDef();
  if (!def) return;
  takeTyped();
  if (!byHand) return cancelDialog();
  if (!dialogMissing()) await acceptDialog();
  if (!activeDef()) return;
  const editing = editingId() !== null, name = dialogName(), why = dialogMissing() ?? dialogError();
  await cancelDialog();
  toast(`${name} ${editing ? 'is as it was before' : 'was left out'}: it wasn’t finished.${why ? ` ${why.replace(/([^.!?])$/, '$1.')}` : ''}`, 'info');
}

export async function cancelDialog() {
  if (!activeDef()) return;
  if (working) {
    // What it's building goes away again.
    leaving = true;
    joinNow?.();
    if (!reading) changeComing(position, atJoin);
  }
  await settle;
  leaving = false;
  const changed = touched;
  const back = resume;
  const held = heldBar;
  close();
  if (changed) {
    // The document goes back to how it was but for what was done beside the dialog, so the bar goes by its feature.
    const without = () => {
      const text = besideDone();
      const at = held.index === null ? -1 : (JSON.parse(text).features ?? []).findIndex((f: any) => f.id === held.feature);
      setDoc('rollback', at >= 0 ? at : held.index);
      return text;
    };
    try {
      await returnTo(without, position);
    } catch (e) {
      toast((e as ToolError).message, 'error');
    }
  } else {
    besideDone();
    await returnBar(held);
  }
  await refreshRegions();
  setSelectedFeature(back.feature);
  setSelectedRegions(back.regions);
}

/** Escape closes the dialog and, as everywhere, leaves nothing selected. */
export const escapeDialog = () => cancelDialog().then(clearSelection);

export function editFeature(id: number) {
  const f = doc.features.find((x) => x.id === id);
  const def = f && defForFeature(f);
  if (!def) {
    toast('This feature has no dialog yet. An AI or the file can still change it.');
    return;
  }
  void openDialog(def.id, id);
}

/** The kind of plane that goes through the points selected, with a flat face or a straight edge beside one of them. */
function planeThrough(sel: Selection): Values {
  const n = sel.points!.length;
  if (n === 1 && sel.faces.length === 1 && !sel.edges.length) return { planeType: 'plane_point' };
  if (n === 1 && sel.edges.length === 1 && !sel.faces.length) return { planeType: 'point_normal' };
  return n === 2 ? { planeType: 'mid_plane', midBy: 'points' } : { planeType: 'three_point' };
}

/** Whether a corner clicked now would start a plane through three points: a new plane with nothing picked for it yet. */
export const cornerStartsPlane = () => activeDef()?.id === 'plane' && editingId() === null && values.planeType === 'offset' && pickKey() === 'plane' && !values.plane;
export function startPlaneAt(ref: unknown) {
  setValue('planeType', 'three_point');
  setActivePick('points');
  applyPickMask();
  pickRef(ref);
}

/** Starts a feature with whatever's already selected in the viewport, if it can use it. */
/** The sketch a new sweep starts with as its path: the one selected, or else the last, if it's open and another has an area to sweep. */
function openPath(chosen: number | null): number | null {
  const id = chosen ?? lastSketchId(), profile = lastSketchId(true);
  if (id === null || profile === null || id === profile || closesItself(sketchRegions().get(id))) return null;
  // Only when its curves make one way to go: of several, it's for a click to say which.
  const curves = pathCurves(entitiesOf(id));
  return curves.length && chainThrough(entitiesOf(id), curves[0]).length === curves.length ? id : null;
}
export async function startFeature(defId: string) {
  const def = defById(defId);
  if (!def) return;
  const sel = selection();
  // A part selected in the list is meant as a whole: every one of its faces is no choice of faces to open, extrude or delete.
  const whole = selectedParts().length > 0 && sel.faces.length === selectedParts().reduce((n, i) => n + (mesh()?.parts[i]?.faces.length ?? 0), 0);
  // A sketch selected first, in the list or by a region of it, is what a feature that takes a sketch takes.
  const picked = doc.features.find((f) => f.id === chosenFeature());
  const chosenSketch = picked && isSketchFeature(picked) ? (picked.id as number) : selectedRegions()?.sketch ?? null;
  const profiles = selectedFeatures().filter((id) => { const f = doc.features.find((x) => x.id === id); return !!f && isSketchFeature(f); });
  const points = sel.points ?? [], order = (id: number) => doc.features.findIndex((f) => f.id === id), chosen = [...selectedFeatures()].sort((a, b) => order(a) - order(b));
  // An open sketch is what a sweep goes along, not what it sweeps.
  const along = defId === 'sweep' ? openPath(chosenSketch) : null;
  await openDialog(defId, null, along !== null ? { pathPick: [{ sketch: along }] } : regionField(def) ? regionsFromSelection() : defId === 'plane' && points.length ? planeThrough(sel) : undefined);
  // Features selected first are what a mirror or a pattern copies.
  const isPlane = (id: number) => isPlaneFeature(doc.features.find((f) => f.id === id));
  const copied = def.fields.some((f) => f.kind === 'features') ? chosen.filter((id) => featurePickable(id) && !isPlane(id)) : [];
  if (copied.length && activeDef()) {
    setValues({ copyType: 'feature' });
    applyPickMask();
    setValue('of', copied);
    const across = def.fields.find((f) => f.aside && f.kind === 'plane'), plane = chosen.find((id) => isPlane(id) && quadPickable(FEATURE_QUAD + id));
    if (across) { if (plane !== undefined) setValue(across.key, plane); else activatePick(across.key); }
    return;
  }
  // Several sketches are a loft's profiles, in the order they were clicked in.
  if (activeDef() && profiles.length > 1 && def.fields.some((f) => f.kind === 'sections')) { setValue('sections', profiles.map((sketch) => ({ sketch }))); return; }
  const sketchField = def.fields.find((f) => f.kind === 'sketch');
  if (sketchField && chosenSketch !== null && activeDef()) setValue(sketchField.key, chosenSketch);
  if (defId === 'hole' && chosenSketch !== null && activeDef()) pickSketchPoints(chosenSketch);
  const base = pickBase();
  const field = activeField();
  if (!field || !activeDef()) return;
  if (points.length) {
    // Points selected first go in the boxes that take them, and what a plane goes through or lies along beside them.
    if (defId === 'plane' && base) {
      const flat = sel.faces.find((i) => flatFace(base, i)), edge = base.edges[sel.edges[0]];
      if (values.planeType === 'plane_point' && flat !== undefined) setValue('plane', surfaceRef(base, flat));
      if (values.planeType === 'point_normal' && edge) setValue('line', JSON.parse(JSON.stringify(oneEdge(base.edges, sel.edges[0]))));
    }
    const box = pickFields(def).find((f) => shown(f) && (f.kind === 'point' || f.kind === 'points' || f.kind === 'vertex'));
    if (box) {
      setActivePick(box.key);
      applyPickMask();
      const fit = points.filter((p) => (box.kind === 'vertex' ? Array.isArray((p.ref as any)?.faces) : !box.sketchOnly || typeof (p.ref as any)?.sketch === 'number')).map((p) => p.ref);
      if (box.kind === 'vertex') { if (fit.length) setValue(box.key, fit[0]); }
      else for (const ref of fit.slice(0, box.kind === 'point' ? 1 : box.max ?? fit.length)) pickRef(ref);
      return;
    }
  }
  // Something round is where a hole goes, in the middle of it.
  if (base && field.kind === 'points' && field.sketchOnly && isEmpty(values[field.key]) && !selectedParts().length && sel.faces.length + sel.edges.length <= 8) {
    const toward = view.renderer?.camera.back();
    for (const hit of [...sel.faces.map((id) => ({ kind: 'face', id })), ...sel.edges.map((id) => ({ kind: 'edge', id }))]) {
      const spot = centerSpot(hit, base.faces, base.edges, (i) => surfaceRef(base, i), toward);
      if (spot && !((values[field.key] ?? []) as unknown[]).some((x) => canonical(x) === canonical(spot.ref))) pickRef(spot.ref);
    }
  }
  // A plane or flat face selected first is what a plane is made from, as in Onshape.
  const aside = planeAside();
  if (field.kind === 'plane' || field.kind === 'planes' || aside) {
    const g = selectedGeometry();
    const chosen = doc.features.find((f) => f.id === chosenFeature());
    const refs: unknown[] = typeof g === 'number' ? [refOfQuad(g)]
      : chosen && isPlaneFeature(chosen) && quadPickable(FEATURE_QUAD + chosen.id) ? [chosen.id]
      : base && !aside ? sel.faces.filter((i) => flatFace(base, i)).map((i) => surfaceRef(base, i)) : [];
    for (const ref of refs.slice(0, field.max ?? 1)) pickRef(ref);
  }
  if (!base) return;
  // A flat face selected first is what the extrude takes, as when you select a face in Onshape and press Extrude.
  if (field.kind === 'regions' && sel.faces.length && !whole) {
    const refs = [...new Set(sel.faces.filter((i) => flatFace(base, i)).map((i) => faceRef(base, i)).filter((x): x is string => !!x))];
    if (refs.length) setValue('faces', refs);
  }
  if (field.kind === 'edges' && sel.edges.length) setValue(field.key, sel.edges.map((i) => base.edges[i]?.select).filter(Boolean));
  if (field.kind === 'faces' && sel.faces.length && !whole) setValue(field.key, [...new Set(sel.faces.map((i) => facePick(base, i)).filter(Boolean))]);
  if (field.kind === 'parts' && sel.faces.length) setValue(field.key, [...new Set(sel.faces.map((i) => partOfFace(base, i)).filter(Boolean))]);
  if (field.kind === 'part' && sel.faces.length) {
    const names = [...new Set(sel.faces.map((i) => partOfFace(base, i)).filter(Boolean))];
    pickFields(def).filter((f) => f.kind === 'part' && shown(f)).slice(0, names.length).forEach((f, i) => setValue(f.key, names[i]));
  }
  const cut = whole && defId === 'split' ? pickFields(def).find((f) => f.kind === 'parts' && shown(f)) : undefined;
  if (cut) setValue(cut.key, [...new Set(sel.faces.map((i) => partOfFace(base, i)).filter(Boolean))]);
  // With the parts settled, by a selection or as there's only one, the plane is what's left to click.
  if (aside && isEmpty(values[aside.key]) && (!isEmpty(values[field.key]) || base.mesh.parts.length === 1)) activatePick(aside.key);
}
