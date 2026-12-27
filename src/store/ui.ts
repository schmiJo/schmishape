import { createSignal } from 'solid-js';
import type { PointSpot } from '../features/refs';

/** Why the model can't be drawn: no WebGL2 here at all, or the graphics driver went away for now. */
export const [glProblem, setGlProblem] = createSignal<'missing' | 'lost' | null>(null);

/** What the app said as it stopped, when it can't go on without a reload. */
export const [stopped, setStopped] = createSignal<string | null>(null);

export type Mode = 'part' | 'pick-plane' | 'sketch';
export const [mode, setMode] = createSignal<Mode>('part');

export interface Toast { id: number; text: string; kind: 'info' | 'error'; action?: { label: string; run: () => unknown } }
export const [toasts, setToasts] = createSignal<Toast[]>([]);
let nextToast = 1;
export const dismissToast = (id: number) => setToasts((t) => t.filter((x) => x.id !== id));
/** Shows a message for a few seconds, or until it's dismissed when `stays`. Returns its id, for dismissing it. */
export function toast(text: string, kind: Toast['kind'] = 'info', action?: Toast['action'], stays = false) {
  const id = nextToast++;
  setToasts((t) => [...t.slice(-2), { id, text, kind, action }]);
  if (!stays) setTimeout(() => dismissToast(id), kind === 'error' || action ? 7000 : 3200);
  return id;
}

/** What the pointer rests on or the last pick, in words, for the status bar. */
export const [hoverText, setHoverText] = createSignal('');
export const [paletteOpen, setPaletteOpen] = createSignal(false);
/** The search that goes to a tab. */
export const [tabFinderOpen, setTabFinderOpen] = createSignal(false);
/** The window over the app with all documents, or with the tabs of the open one. */
export const [documentsOpen, setDocumentsOpen] = createSignal<'documents' | 'tabs' | false>(false);

/** `points` are corners of parts, and points of the sketches on show, in the order they were clicked. */
export interface Selection { faces: number[]; edges: number[]; points?: PointSpot[] }
export const [selection, setSelection] = createSignal<Selection>({ faces: [], edges: [] });
/** The features selected in the list, the one clicked last at the end, which is the one a tool or the view goes by. */
export const [selectedFeatures, setSelectedFeatures] = createSignal<number[]>([], { equals: (a, b) => a.length === b.length && a.every((x, i) => x === b[i]) });
export const selectedFeature = (): number | null => selectedFeatures().at(-1) ?? null;
export const setSelectedFeature = (id: number | null) => setSelectedFeatures(id === null ? [] : [id]);
/** The feature under the pointer in the list, whose faces light up in the view. */
export const [hoveredFeature, setHoveredFeature] = createSignal<number | null>(null);
/** What uses a variable, lit while that's being looked at: features and sketches, a sketch's dimensions, and an assembly's instances. */
export interface Lit { features: number[]; dims: { feature: number; id: number }[]; instances: string[]; /** Faces of an assembly's parts, by the mesh's numbers. */ faces?: number[]; /** Rows of the panels, by what they're marked with. */ rows: string[] }
export const [lit, setLit] = createSignal<Lit | null>(null);
/** Regions picked in the view. An extrude takes them from one sketch, so a selection stays within one too. */
export const [selectedRegions, setSelectedRegions] = createSignal<{ sketch: number; ids: string[] } | null>(null);
/** A sketch's curve picked in the view, outside of that sketch. */
export const [selectedCurve, setSelectedCurve] = createSignal<{ sketch: number; entity: number } | null>(null);
/** The feature a tool goes by: the one selected in the list, or the sketch whose curve is selected. */
export const chosenFeature = (): number | null => selectedFeature() ?? selectedCurve()?.sketch ?? null;
export const [hoverPlane, setHoverPlane] = createSignal<number | null>(null);
/** The selected row of default geometry: the origin, or a plane by its id. */
export const [selectedGeometry, setSelectedGeometry] = createSignal<'origin' | number | null>(null);
/** The parts selected in the list, and the one if it's a single one. */
export const [selectedParts, setSelectedParts] = createSignal<number[]>([], { equals: (a, b) => a.length === b.length && a.every((x, i) => x === b[i]) });
export const selectedPart = (): number | null => (selectedParts().length === 1 ? selectedParts()[0] : null);
export const setSelectedPart = (i: number | null) => setSelectedParts(i === null ? [] : [i]);
export const [shortcutsOpen, setShortcutsOpen] = createSignal(false);
export const [settingsOpen, setSettingsOpen] = createSignal(false);
export const [sketchesHidden, setSketchesHidden] = createSignal(false);

export function clearSelection() {
  setSelection({ faces: [], edges: [] });
  setSelectedRegions(null);
  setSelectedCurve(null);
  setSelectedGeometry(null);
  setSelectedFeature(null);
  setSelectedPart(null);
}

const HIDDEN_KEY = 'schmishape.hidden-geometry';
function loadHidden(): Set<'origin' | number> {
  try {
    return new Set(JSON.parse(localStorage.getItem(HIDDEN_KEY) ?? '[]'));
  } catch {
    return new Set();
  }
}
/** Which default geometry is hidden. This is how you like your view, so it isn't part of the model. */
export const [geometryHidden, setGeometryHidden] = createSignal(loadHidden());
function saveHidden(next: Set<'origin' | number>) {
  setGeometryHidden(next);
  try { localStorage.setItem(HIDDEN_KEY, JSON.stringify([...next])); } catch { /* It only costs remembering this for next time. */ }
}
export function toggleGeometry(id: 'origin' | number) {
  const next = new Set(geometryHidden());
  if (next.has(id)) next.delete(id);
  else next.add(id);
  saveHidden(next);
}
/** Hides Top, Front and Right, or shows them. */
export function setDefaultPlanesHidden(hidden: boolean) {
  const next = new Set(geometryHidden());
  for (const p of [1, 2, 3]) {
    if (hidden) next.add(p);
    else next.delete(p);
  }
  saveHidden(next);
}

const SNAP_KEY = 'schmishape.snapping';
function loadSnapping() {
  try {
    return localStorage.getItem(SNAP_KEY) !== 'off';
  } catch {
    return true;
  }
}
/** Whether drawing snaps to points, angles and alignments. */
export const [snapsOn, setSnapsOn] = createSignal(loadSnapping());
export function toggleSnaps() {
  const next = !snapsOn();
  setSnapsOn(next);
  try { localStorage.setItem(SNAP_KEY, next ? 'on' : 'off'); } catch { /* It only costs remembering this for next time. */ }
}

export const [hiddenParts, setHiddenParts] = createSignal<Set<number>>(new Set());
/** Hidden parts, by the kernel's names, that the model hasn't got just now, such as while a preview joins them to others. */
let away = new Set<string>();
/** Keeps the parts that are hidden hidden, and the rest shown, as a new model numbers them. */
export function carryHidden(was: string[], now: string[]) {
  const names = new Set([...away, ...[...hiddenParts()].map((i) => was[i])]);
  away = new Set([...names].filter((n) => n && !now.includes(n)));
  const next = now.flatMap((n, i) => (names.has(n) ? [i] : []));
  if (next.length !== hiddenParts().size || next.some((i) => !hiddenParts().has(i))) setHiddenParts(new Set(next));
}
export function showAllParts() {
  away = new Set();
  setHiddenParts(new Set<number>());
}
export function togglePart(i: number) {
  const next = new Set(hiddenParts());
  if (next.has(i)) next.delete(i);
  else next.add(i);
  setHiddenParts(next);
}

/** The part whose appearance is being edited, by the kernel's name for it, and the color it's being tried in. */
export const [appearanceFor, setAppearanceFor] = createSignal<string | null>(null);
export const [lookPreview, setLookPreview] = createSignal<{ body: string; color: string | null } | null>(null);
/** The part being renamed in the Parts list, by the kernel's name for it. */
export const [renamingPart, setRenamingPart] = createSignal<string | null>(null);

/**
 * How parts are drawn, as Onshape's view menu offers: shaded with edges, without them, with hidden edges showing, as a
 * line drawing with hidden edges removed, translucent, or edges only. It's how you like to look, so it isn't saved with
 * the model.
 */
export type DisplayMode = 'shaded' | 'no-edges' | 'hidden-edges' | 'hidden-removed' | 'translucent' | 'wireframe';
const DISPLAY_KEY = 'schmishape.display';
function loadDisplay(): DisplayMode {
  try {
    const v = localStorage.getItem(DISPLAY_KEY);
    return v && ['shaded', 'no-edges', 'hidden-edges', 'hidden-removed', 'translucent', 'wireframe'].includes(v) ? (v as DisplayMode) : 'shaded';
  } catch {
    return 'shaded';
  }
}
export const [displayMode, setDisplayModeSignal] = createSignal<DisplayMode>(loadDisplay());
export function setDisplayMode(m: DisplayMode) {
  setDisplayModeSignal(m);
  try { localStorage.setItem(DISPLAY_KEY, m); } catch { /* It only costs remembering this for next time. */ }
}
