import { batch, createEffect, createMemo, createRoot, createSignal, on, untrack } from 'solid-js';
import { activeDef, leaveDialog } from '../features/dialog';
import { tabDocumentText, tabs, activeTabId } from '../store/tabs';
import { partGeometry } from './parts';
import { appWith, doc, documentText, keepBeside, faceList, lastingText, edgeList, mesh, holdBar, insertPosition, isHidden, mutate, namedValues, nextName, opens, pushUndo, returnBar, sayOpening, setRollback, sketchRegions, tidyError, ToolError, type FaceInfo, type HeldBar } from '../store/doc';
import { emptyLinks, readLinks, type SketchLinks } from './links';
import type { V3 } from '../viewport/math';
import { clearSelection, selectedFeature, setHoverPlane, setMode, setSelectedFeature, sketchesHidden, toast } from '../store/ui';
import { view } from '../viewport/instance';
import { gapText, loadPlaces, savePlaces } from './dimension';
import { nearlyClosed } from './ends';
import { emptySketch, placementOf, planeOnFace, PLANES, type Ent, type Plane, type SketchData } from './geometry';
import { sketchPlane } from '../store/planes';
import { entitiesOf } from './regions';
import { SketchSession } from './session';

export const [session, setSession] = createSignal<SketchSession | null>(null);

// The sketch that's open follows a variable changed beside it.
createRoot(() => createEffect(on(() => JSON.stringify(namedValues()), () => void untrack(session)?.follow(), { defer: true })));

/** What ties a sketch's offsets and patterns together, as the document keeps it. */
export function sketchLinksOf(id: number): SketchLinks {
  const all = doc.app?.sketch_links;
  return readLinks(all && typeof all === 'object' ? all[String(id)] : undefined);
}

/** Keeps a sketch's links with the document, when they've changed. */
async function saveLinks(id: number, links: SketchLinks) {
  const all: Record<string, unknown> = JSON.parse(JSON.stringify(doc.app?.sketch_links ?? {}));
  const was = JSON.stringify(all[String(id)] ?? null);
  if (emptyLinks(links)) delete all[String(id)];
  else all[String(id)] = links;
  if (JSON.stringify(all[String(id)] ?? null) === was) return;
  await mutate('app_set', appWith({ sketch_links: Object.keys(all).length ? all : undefined }));
}

/** A flat face as a sketch is put on it: its plane now, and the face by name, so the sketch follows it from here on. */
export function onFace(f: FaceInfo): { plane: Plane; placement: unknown } {
  const plane = planeOnFace(f.center, f.normal);
  return { plane, placement: { ...placementOf(plane), on_face: f.key } };
}

/** A sketch and a feature's dialog are never open together: the dialog closes first, and keeps what was typed in it, as it does for any other tool. */
function afterDialog(go: () => void) {
  void leaveDialog().then(() => { if (!activeDef() && !session()) go(); });
}

/** Starts a sketch on a plane. `placement` is what the file will say it's on, such as a plane or face it follows. */
export function startSketch(plane: Plane, placement: unknown = null) {
  const r = view.renderer;
  if (!r) return;
  if (opens()) return sayOpening();
  if (activeDef()) return afterDialog(() => {
    // A plane that was only being made may be gone with its dialog.
    const on = (placement as { on_plane?: unknown } | null)?.on_plane;
    if (typeof on !== 'number' || doc.features.some((f) => f.id === on)) startSketch(plane, placement);
  });
  const name = nextName('Sketch');
  const s = new SketchSession(null, plane, name, emptySketch(), r.camera, view.redraw, loadPlaces(null));
  s.placement = placement;
  s.context = { plane: placement ?? placementOf(plane), position: insertPosition() };
  enter(s);
  void loadParts(s);
}

/**
 * A part's corners and edges to pick while sketching. The view shows the model as it stood before the sketch, so they're
 * read from the view's own model, numbered as its edges are for picking.
 */
async function loadParts(s: SketchSession) {
  s.pickModel = (x, y) => view.renderer?.pick(x, y) ?? null;
  s.otherSketches = () => { const at = s.context?.position; return visibleSketches().filter((f) => f.id !== s.featureId && (typeof at !== 'number' || doc.features.indexOf(f) < at)).map((f) => ({ id: f.id, plane: sketchPlane(f), entities: entitiesOf(f) })); };
  s.edgeNear = (x, y, reach) => view.renderer?.edgeNear(x, y, reach) ?? null;
  const g = partGeometry(await edgeList(), mesh()), faces = g ? await faceList() : [];
  if (session() !== s) return;
  s.faceKey = (i) => faces[i]?.name ?? null;
  s.setPart(g);
}

/** Entering a sketch only swaps the toolbar. The camera and the model stay exactly as they were. */
function enter(s: SketchSession) {
  batch(() => {
    clearSelection();
    setHoverPlane(null);
    setSession(s);
    setMode('sketch');
  });
  view.renderer?.invalidate();
}

/**
 * Straight at a plane, with whichever of its four sides up takes the shortest turn from how the view is now, as Onshape
 * does. Halfway between two, as in the isometric view, the plane's own way up wins.
 */
function quatFor(plane: Plane) {
  const cam = view.renderer!.camera, now = cam.goalRot(), { x, y, z } = plane;
  const back = (v: V3): V3 => [-v[0], -v[1], -v[2]];
  let best = cam.rotFromBasis(x, y, z), near = -1;
  for (const [right, up] of [[x, y], [y, back(x)], [back(y), x], [back(x), back(y)]] as [V3, V3][]) {
    const q = cam.rotFromBasis(right, up, z), like = Math.abs(q.reduce((s, c, i) => s + c * now[i], 0));
    if (like > near + 1e-3) { near = like; best = q; }
  }
  return best;
}

/** Turns the view to look straight at a plane. */
export function normalTo(plane: Plane) {
  view.renderer?.camera.animateTo({ rot: quatFor(plane) }, 320);
  view.renderer?.invalidate();
}

export function looksAtSketch() {
  const s = session();
  if (s) view.renderer?.camera.animateTo({ rot: quatFor(s.plane) }, 320);
}

/** Where the rollback bar was before opening a sketch to edit, while the model is rolled back to that sketch. */
let heldBar: HeldBar | null = null;

/** Opens a sketch feature, with the model as it stood at that sketch. The camera stays where it was, as Onshape's does. */
export function editSketch(id: number) {
  const f = doc.features.find((x) => x.id === id);
  if (!f || !view.renderer) return;
  if (opens()) return sayOpening();
  if (f.type !== 'constrained_sketch') {
    toast('This sketch was written as regions rather than drawn, so it can only be changed as data.');
    return;
  }
  if (activeDef()) return afterDialog(() => editSketch(id));
  const plane = sketchPlane(f);
  const data: SketchData = JSON.parse(JSON.stringify(f.sketch));
  heldBar = holdBar();
  const s = new SketchSession(id, plane, f.name, data, view.renderer.camera, view.redraw, loadPlaces(id), sketchLinksOf(id));
  // It stays on whatever it was on, a plane it follows or its own numbers, expressions and all.
  s.placement = f.plane ?? null;
  s.context = { plane: f.plane, position: doc.features.findIndex((x) => x.id === id) };
  s.namedElsewhere = (ent) => namedFrom(id, ent);
  s.inUse = usedSketches(doc.features.length - 1).has(id);
  enter(s);
  // Once the model has gone back to how it stood at this sketch, that's what there is to pick.
  void setRollback(doc.features.findIndex((x) => x.id === id)).then(() => loadParts(s));
}

/** Whether a later feature or another tab goes by a face or a point made from this curve of a sketch, which then keeps its name. */
function namedFrom(sketch: number, ent: number) {
  const uses = (x: unknown): boolean => !!x && typeof x === 'object' && Object.entries(x).some(([k, v]) => (k === 'sketch' || k === 'path') && v === sketch || uses(v));
  const point = (x: unknown): boolean => !!x && typeof x === 'object' && (((x as any).sketch === sketch && ['point', 'line', 'curve', 'entity'].some((k) => String((x as any)[k] ?? '').split('.')[0] === String(ent))) || Object.values(x).some(point));
  const from = doc.features.filter((f) => f.id !== sketch && uses(f)).map((f) => f.id);
  if (doc.features.some((f) => f.id !== sketch && point(f))) return true;
  if (!from.length) return false;
  // Faces are named by the feature that made them and the curve they come from: f5:side.6.
  const name = new RegExp(`f(${from.join('|')}):[^"|\\s]*\\.${ent}(?!\\d)`);
  return [JSON.stringify([doc.features.filter((f) => f.id !== sketch), doc.app ?? {}]), ...tabs().filter((t) => t.id !== activeTabId() && t.kind !== 'folder').map((t) => tabDocumentText(t.id) ?? '')].some((text) => name.test(text));
}

function leave() {
  batch(() => {
    setSession(null);
    setMode('part');
  });
  view.renderer?.invalidate();
  const held = heldBar;
  heldBar = null;
  return held ? returnBar(held) : Promise.resolve();
}

export async function finishSketch() {
  const s = session();
  if (!s) return;
  s.editing[1](null);
  const data = await s.settled();
  const before = lastingText();
  const feature = { type: 'constrained_sketch', plane: s.placement ?? placementOf(s.plane), sketch: data };
  try {
    if (s.featureId === null) {
      if (!data.entities.length && !s.links.pictures.length) return leave();
      const r = await mutate('feature_add', { feature, name: s.name, position: insertPosition() });
      const id = Number(/\(id (\d+)\)/.exec(r.text)?.[1]);
      if (id) {
        setSelectedFeature(id);
        savePlaces(id, s.places);
        await saveLinks(id, s.links);
      }
    } else if ((s.canUndo[0]() && s.drawnAnew()) || s.healed) {
      // Moving a picture is no reason to build everything after it again.
      await mutate('feature_edit', { id: s.featureId, feature });
    }
    if (s.featureId !== null) {
      await saveLinks(s.featureId, s.links);
      savePlaces(s.featureId, s.places);
      setSelectedFeature(s.featureId);
    }
    if (s.featureId === null || s.canUndo[0]() || s.healed) pushUndo(before);
    await leave();
    if (s.healed) toast(`In ${s.name}, ${s.healed === 1 ? 'the rim of a hole is' : `the rims of ${s.healed} holes are`} one circle now instead of halves held in place, so the sketch follows ${s.healed === 1 ? 'it' : 'them'} when the part changes. Nothing has moved.`, 'info');
    const step = doc.steps.find((x) => x.id === (s.featureId ?? selectedFeature()));
    // Said at once, rather than by whatever is made from it next.
    if (step?.state === 'failed') toast(`${s.name} can’t be used as it is. ${tidyError(step.error ?? '')}`, 'error');
    else if (s.featureId === null && !s.regions.length && data.entities.length && !onlyPoints(data.entities)) {
      const [open] = nearlyClosed(data.entities);
      toast(open ? `This sketch isn’t closed. ${gapText(open.gaps)}.` : 'This sketch has no closed area. It’ll do for a path, a rib or a surface, but not for a solid extrude.');
    }
  } catch (e) {
    toast((e as ToolError).message, 'error');
  }
}

/** One drawn for its points, as Hole takes them, with nothing else in it but what they're placed by. */
const onlyPoints = (entities: Ent[]) => entities.some((e) => e.type === 'point') && entities.every((e) => e.type === 'point' || e.construction || (e as { type: string }).type === 'projected');

export function cancelSketch() {
  return leave();
}

/**
 * The sketches a feature has used, even if only some of their areas, so they're out of sight unless shown, as Onshape hides
 * a sketch once it's used. Its eye or a click on it in the list brings it back, to pick what's left of it.
 */
function usedSketches(last = doc.rollback ?? doc.features.length - 1): Set<number> {
  const used = new Set<number>();
  const use = (x: any) => { const id = typeof x === 'number' ? x : x?.sketch; if (typeof id === 'number') used.add(id); };
  doc.features.forEach((f, i) => {
    if (i > last) return;
    // A sweep's path is used as its profile is.
    for (const x of [f.sketch, f.path, ...(Array.isArray(f.sections) ? f.sections : []), ...(Array.isArray(f.regions) ? f.regions : [])]) use(x);
  });
  return used;
}

/** Those as the document is. Every row of the feature list asks, so they're gone through once and not once for each. */
const usedNow = createRoot(() => createMemo(() => usedSketches(), undefined, { equals: (a, b) => a.size === b.size && [...a].every((id) => b.has(id)) }));

/** Sketches shown although they're used, and hidden although they aren't, by id, kept with the document. */
const idList = (v: unknown): number[] => (Array.isArray(v) ? v.filter((x): x is number => typeof x === 'number') : []);
export const shownSketchIds = () => idList(doc.app?.sketches_shown);
export const hiddenSketchIds = () => idList(doc.app?.sketches_hidden);

/** Whether a sketch is on show, by its eye: used sketches are hidden until shown, and the rest shown until hidden. */
export function sketchShown(id: number) {
  return usedNow().has(id) ? shownSketchIds().includes(id) : !hiddenSketchIds().includes(id);
}

/**
 * Shows or hides a sketch, as its eye in the list does. Seeing the model differently isn't a change to undo, so it takes
 * no undo step.
 */
export async function setSketchShown(id: number, shown: boolean) {
  const app = JSON.parse(JSON.stringify(doc.app ?? {}));
  const used = usedSketches().has(id);
  const live = (ids: number[]) => ids.filter((x) => doc.features.some((f) => f.id === x));
  let on = live(shownSketchIds()).filter((x) => x !== id);
  let off = live(hiddenSketchIds()).filter((x) => x !== id);
  if (used && shown) on = [...on, id];
  if (!used && !shown) off = [...off, id];
  if (on.length) app.sketches_shown = on.sort((a, b) => a - b);
  else delete app.sketches_shown;
  if (off.length) app.sketches_hidden = off.sort((a, b) => a - b);
  else delete app.sketches_hidden;
  const before = documentText();
  await mutate('app_set', Object.keys(app).length ? { app } : {});
  keepBeside(before);
}

/** With `eyeWins`, a sketch hidden by its eye stays hidden while it's only selected, for what's under it to be clicked. */
export function visibleSketches(alsoShow: (number | null | undefined)[] = [], eyeWins = false) {
  if (sketchesHidden()) return [];
  const last = doc.rollback ?? doc.features.length - 1;
  const used = usedNow();
  const on = new Set(shownSketchIds());
  const off = new Set(hiddenSketchIds());
  const chosen = selectedFeature();
  const also = new Set(alsoShow.filter((x): x is number => typeof x === 'number'));
  const shown = (id: number) => (used.has(id) ? on.has(id) : !off.has(id));
  return doc.features.filter((f, i) => f.type === 'constrained_sketch' && !isHidden(f) && !f.suppressed && i <= last && (shown(f.id) || (f.id === chosen && !(eyeWins && off.has(f.id))) || also.has(f.id)));
}

export { PLANES };
