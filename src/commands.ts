import { canCheck, startCheck } from './checks/ui';
import { acceptDialog, activeDef, escapeDialog, leaveDialog, startFeature } from './features/dialog';
import { checkInterference, exportAssembly, report, setReport } from './assembly/report';
import { exportFlatDxf, exportStep, exportStl, importFile, loadExample, openFile, openWholeDocument, saveDocument, saveWholeDocument } from './files';
import { desktop } from './desktop';
import { loadVersions, setVersionsOpen, versionsOpen } from './store/versions';
import { claudeOpen, setClaudeOpen } from './ai/bridge';
import { onshapeOpen, setOnshapeOpen } from './onshape/open';
import { finishSketch, looksAtSketch, normalTo, onFace, session, startSketch, visibleSketches } from './sketch/controller';
import { PLANES, polyline, toWorld, type Ent, type Plane } from './sketch/geometry';
import { copiedHere } from './sketch/session';
import { showDocuments, showTabs } from './documents/level';
import { asmKey } from './assembly/interaction';
import { MATE_TYPES } from './assembly/model';
import { selectInstances, setHidden, showAll, showOnly, asm, canPaste, copyInstances, pasteInstances, asmCanRedo, asmCanUndo, asmRedo, asmUndo, groupInstances, openInsert, savePosition, selectedInstances, startExplode, startMate, startPattern, startRelation, startReplicate } from './assembly/store';
import { openStandard } from './standard/picker';
import { mateTypeName } from './assembly/solver';
import { besideSteps, setRenaming, busy, canRedo, canUndo, deleteFeatures, deleteParts, doc, faceList, lastTime, mesh, namedValues, opens, redo, sayOpening, undo } from './store/doc';
import { createTab, inAssembly, inDrawing, notStudio, openBlankStudio, tabs } from './store/tabs';
import { drawingCanRedo, drawingCanUndo, drawingRedo, drawingUndo } from './drawing/store';
import { hiddenParts, setHiddenParts, showAllParts, displayMode, setDisplayMode, type DisplayMode, clearSelection, glProblem, mode, paletteOpen, tabFinderOpen, setTabFinderOpen, selectedFeature, selectedFeatures, selectedGeometry, selectedParts, selectedRegions, selection, setMode, setRenamingPart, setPaletteOpen, documentsOpen, setSettingsOpen, setShortcutsOpen, setSketchesHidden, shortcutsOpen, sketchesHidden, toast, toggleSnaps } from './store/ui';
import { isPlaneFeature, planeFrame, sketchPlane, togglePlanes } from './store/planes';
import { flatOpen, isSheetMetalFeature, setFlatOpen, shownSheet } from './store/sheetmetal';
import { section, setSection, throughMiddle } from './store/section';
import { loadsOpen, setLoadsOpen } from './assembly/holding';
import { closeSimulator, openSimulator, robotOpen, setRobotOpen, simulating } from './assembly/motion';
import { massOpen, setMassOpen } from './ui/MassPanel';
import { buttonHas } from './ui/focus';
import { export3mf, printOpen, setPrintOpen, solidParts } from './print/check';
import { setThickOpen, thickOpen } from './print/colors';
import { applying, closePreview, openPreview, previewOpen, searching } from './preview/store';
import { startFinding, stopSearch } from './variants/store';
import { shared } from './store/variables';
import { closeStudio, openStudio, studioShown } from './store/studio';
import { does, notTyped, pressedIn, setSettingsPage, takeCommands, type Place } from './shortcuts';
import { view } from './viewport/instance';
import type { Camera } from './viewport/camera';
import { cross, normalize, type Quat, type V3 } from './viewport/math';
import { shownBox } from './viewport/shown';

export interface Command {
  id: string;
  title: string;
  icon: string;
  /** Its key by default, and once src/shortcuts.ts has it, the one it has now. */
  keys?: string;
  group: string;
  enabled?: () => boolean;
  /** For a choice of several, whether this one is the one chosen, for a check beside it in a menu. */
  checked?: () => boolean;
  run: () => void | Promise<void>;
}

const notSketching = () => mode() !== 'sketch' && !glProblem();
const inStudio = () => notSketching() && !notStudio();
/** Not while what's on show is only the shape of last time: the document it belongs to isn't open yet. */
const inPart = () => inStudio() && !lastTime();
const inAsm = () => notSketching() && inAssembly();
const hasSolid = () => doc.solid !== null;
const canExport = () => (inAsm() ? asm().instances.some((i) => !i.hidden) : inPart() && hasSolid());
const sketchCount = () => doc.features.filter((f) => (f.type === 'constrained_sketch' || f.type === 'sketch') && !(f.name ?? '').startsWith('~')).length;
const hasSketch = () => sketchCount() > 0;
const hasSheet = () => !!mesh()?.parts.some((p) => p.sheet);
const partCount = () => mesh()?.parts.length ?? 0;
export const hasSheetMetal = () => doc.features.some(isSheetMetalFeature);

/**
 * Turns the section view on or off. A flat face selected when it's turned on is what cuts, as in Onshape, and otherwise
 * it's Top, through the middle of the model.
 */
async function toggleSection() {
  if (section()) return setSection(null);
  const sel = selection();
  // In an assembly it's whole parts that are selected, and a flat face there is chosen by its right-click.
  if (sel.faces.length === 1 && !inAssembly()) {
    const f = (await faceList())[sel.faces[0]];
    if (f?.surface === 'plane') {
      setSection({ by: 'face', point: f.center, normal: normalize(f.normal), offset: 0, flip: false, faceName: f.name });
      return;
    }
  }
  setSection(throughMiddle('top', mesh()));
}

export function fitView() {
  const r = view.renderer;
  const m = mesh();
  if (!r) return;
  // Everything on show: the parts, the sketches, the one being drawn above all, and the pictures behind it.
  const s = session(), pts: V3[] = [];
  const take = (plane: Plane, ents: Ent[]) => { for (const e of ents) for (const p of e.type === 'point' ? [e.at!] : polyline(e)) pts.push(toWorld(plane, p)); };
  if (s) take(s.plane, s.data.entities);
  if (!notStudio()) for (const f of visibleSketches()) if (f.id !== s?.featureId) take(sketchPlane(f), f.sketch.entities);
  const pictures = r.pictures.box();
  if (pictures) pts.push(...pictures);
  // With every part hidden and nothing else on show, it's where they are.
  const box = m && m.indices.length ? shownBox(m) ?? (pts.length ? null : m) : null;
  if (box) pts.push(box.min, box.max);
  if (!pts.length) return r.camera.animateTo({ target: [0, 0, 0], halfH: 70 });
  if (inAssembly() && m?.indices.length) return r.camera.fitShape([m.positions, pts.flat()]);
  const end = (pick: (a: number, b: number) => number) => pts.reduce((b, p) => [pick(b[0], p[0]), pick(b[1], p[1]), pick(b[2], p[2])] as V3);
  r.camera.fitBox(end(Math.min), end(Math.max));
}

/** The whole model from some way: an assembly by its shape, as its box is mostly empty. */
const lookAll = (camera: Camera, m: NonNullable<ReturnType<typeof mesh>>, rot: Quat) => (inAssembly() ? camera.fitShape([m.positions], 340, rot) : camera.fitBox((shownBox(m) ?? m).min, (shownBox(m) ?? m).max, 340, rot));

export function setView(name: string) {
  const r = view.renderer;
  if (!r) return;
  const rot = r.camera.viewRot(name);
  const m = mesh();
  if (m && m.indices.length) lookAll(r.camera, m, rot);
  else r.camera.animateTo({ rot }, 340);
}

/** Looks along a direction with Z up, for the cube's edges and corners. */
export function setViewDirection(back: V3) {
  const r = view.renderer;
  if (!r) return;
  const right = normalize(cross([0, 0, 1], back));
  const rot = r.camera.rotFromBasis(right, cross(back, right), back);
  const m = mesh();
  if (m && m.indices.length) lookAll(r.camera, m, rot);
  else r.camera.animateTo({ rot }, 340);
}

/**
 * The plane a sketch or a normal view would use, from what's selected, and what a sketch on it is on when that's more
 * than its numbers: a plane feature, which the sketch then follows.
 */
async function selectedPlane(): Promise<{ plane: Plane; placement?: unknown } | null> {
  const g = selectedGeometry();
  if (typeof g === 'number') return PLANES[g - 1] ? { plane: PLANES[g - 1].plane } : null;
  const chosen = doc.features.find((f) => f.id === selectedFeature());
  if (chosen && isPlaneFeature(chosen)) {
    const frame = planeFrame(chosen.id);
    return frame ? { plane: frame, placement: { on_plane: chosen.id } } : null;
  }
  const picked = selectedRegions();
  if (picked) {
    const f = doc.features.find((x) => x.id === picked.sketch);
    // On whatever that sketch is on, so the two stay together.
    return f ? { plane: sketchPlane(f), placement: f.plane } : null;
  }
  const sel = selection();
  if (sel.faces.length === 1) {
    const f = (await faceList())[sel.faces[0]];
    if (f?.surface === 'plane') return onFace(f);
  }
  return null;
}

/** Starts a sketch on what's selected, or asks for a plane. */
export async function beginSketch() {
  const on = await selectedPlane();
  if (on) return startSketch(on.plane, on.placement ?? null);
  if (opens()) return sayOpening();
  await leaveDialog();
  setMode('pick-plane');
}

export async function viewNormal() {
  if (session()) return looksAtSketch();
  const on = await selectedPlane();
  if (on) normalTo(on.plane);
  else toast('Select a plane or a flat face first.');
}

export const COMMANDS: Command[] = [
  { id: 'sketch', title: 'Sketch', icon: 'sketch', keys: 'Shift S', group: 'Model', enabled: inPart, run: beginSketch },
  { id: 'plane', title: 'Plane', icon: 'plane', group: 'Model', enabled: inPart, run: () => startFeature('plane') },
  { id: 'extrude', title: 'Extrude', icon: 'extrude', keys: 'Shift E', group: 'Model', enabled: () => inPart() && (hasSketch() || hasSolid()), run: () => startFeature('extrude') },
  { id: 'revolve', title: 'Revolve', icon: 'revolve', keys: 'Shift W', group: 'Model', enabled: () => inPart() && hasSketch(), run: () => startFeature('revolve') },
  { id: 'fillet', title: 'Fillet', icon: 'fillet', keys: 'Shift F', group: 'Model', enabled: () => inPart() && hasSolid(), run: () => startFeature('fillet') },
  { id: 'full-round', title: 'Full round', icon: 'full-round', group: 'Model', enabled: () => inPart() && hasSolid(), run: () => startFeature('full-round') },
  { id: 'chamfer', title: 'Chamfer', icon: 'chamfer', group: 'Model', enabled: () => inPart() && hasSolid(), run: () => startFeature('chamfer') },
  { id: 'shell', title: 'Shell', icon: 'shell', group: 'Model', enabled: () => inPart() && hasSolid(), run: () => startFeature('shell') },
  { id: 'sweep', title: 'Sweep', icon: 'sweep', group: 'Model', enabled: () => inPart() && hasSketch(), run: () => startFeature('sweep') },
  { id: 'helix', title: 'Helix', icon: 'helix', group: 'Model', enabled: () => inPart() && hasSketch(), run: () => startFeature('helix') },
  { id: 'gear', title: 'Gear', icon: 'relation-gear', group: 'Model', enabled: inPart, run: () => startFeature('gear') },
  { id: 'loft', title: 'Loft', icon: 'loft', group: 'Model', enabled: () => inPart() && hasSketch(), run: () => startFeature('loft') },
  { id: 'draft', title: 'Draft', icon: 'draft', group: 'Model', enabled: () => inPart() && hasSolid(), run: () => startFeature('draft') },
  { id: 'rib', title: 'Rib', icon: 'rib', group: 'Model', enabled: () => inPart() && hasSolid() && hasSketch(), run: () => startFeature('rib') },
  { id: 'hole', title: 'Hole', icon: 'hole', group: 'Model', enabled: () => inPart() && hasSolid(), run: () => startFeature('hole') },
  { id: 'split', title: 'Split', icon: 'split', group: 'Model', enabled: () => inPart() && hasSolid(), run: () => startFeature('split') },
  { id: 'offset', title: 'Offset', icon: 'offset', group: 'Model', enabled: () => inPart() && hasSolid(), run: () => startFeature('offset') },
  { id: 'thicken', title: 'Thicken', icon: 'thicken', group: 'Model', enabled: () => inPart() && hasSolid(), run: () => startFeature('thicken') },
  { id: 'delete-face', title: 'Delete face', icon: 'delete-face', group: 'Model', enabled: () => inPart() && hasSolid(), run: () => startFeature('delete-face') },
  { id: 'mirror', title: 'Mirror', icon: 'mirror', group: 'Model', enabled: () => inPart() && hasSolid(), run: () => startFeature('mirror') },
  { id: 'pattern-linear', title: 'Linear pattern', icon: 'pattern-linear', group: 'Model', enabled: () => inPart() && hasSolid(), run: () => startFeature('pattern-linear') },
  { id: 'pattern-circular', title: 'Circular pattern', icon: 'pattern-circular', group: 'Model', enabled: () => inPart() && hasSolid(), run: () => startFeature('pattern-circular') },
  { id: 'copy-faces', title: 'Copy faces', icon: 'copy-faces', group: 'Model', enabled: () => inPart() && hasSolid(), run: () => startFeature('copy-faces') },
  { id: 'transform', title: 'Transform', icon: 'transform', group: 'Model', enabled: () => inPart() && hasSolid(), run: () => startFeature('transform') },
  { id: 'boolean', title: 'Boolean', icon: 'boolean', group: 'Model', enabled: () => inPart() && partCount() >= 2, run: () => startFeature('boolean') },
  { id: 'delete-bodies', title: 'Delete part', icon: 'delete-part', group: 'Model', enabled: () => inPart() && hasSolid(), run: () => startFeature('delete-bodies') },
  { id: 'sheet-metal', title: 'Sheet metal model', icon: 'sheet-metal', group: 'Sheet metal', enabled: () => inPart() && hasSketch(), run: () => startFeature('sheet-metal') },
  { id: 'convert', title: 'Convert to sheet metal', icon: 'convert', group: 'Sheet metal', enabled: () => inPart() && !!mesh()?.parts.some((p) => !p.sheet), run: () => startFeature('convert') },
  { id: 'flange', title: 'Flange', icon: 'flange', group: 'Sheet metal', enabled: () => inPart() && hasSheetMetal(), run: () => startFeature('flange') },
  { id: 'hem', title: 'Hem', icon: 'hem', group: 'Sheet metal', enabled: () => inPart() && hasSheetMetal(), run: () => startFeature('hem') },
  { id: 'bend', title: 'Bend', icon: 'bend', group: 'Sheet metal', enabled: () => inPart() && hasSheetMetal() && hasSketch(), run: () => startFeature('bend') },
  { id: 'tab', title: 'Tab', icon: 'tab', group: 'Sheet metal', enabled: () => inPart() && hasSheetMetal() && hasSketch(), run: () => startFeature('tab') },
  { id: 'join', title: 'Join walls', icon: 'join', group: 'Sheet metal', enabled: () => inPart() && hasSheetMetal(), run: () => startFeature('join') },
  { id: 'rip', title: 'Rip', icon: 'rip', group: 'Sheet metal', enabled: () => inPart() && hasSheetMetal() && hasSketch(), run: () => startFeature('rip') },
  { id: 'flat-pattern', title: 'Flat pattern', icon: 'flat-pattern', group: 'Sheet metal', enabled: () => !notStudio() && hasSheetMetal(), run: () => { setFlatOpen(!flatOpen()); } },
  { id: 'fill', title: 'Fill', icon: 'fill', group: 'Surface', enabled: () => inPart() && hasSketch(), run: () => startFeature('fill') },
  { id: 'sew', title: 'Sew', icon: 'sew', group: 'Surface', enabled: () => inPart() && hasSheet(), run: () => startFeature('sew') },
  { id: 'trim-surface', title: 'Trim surface', icon: 'trim-surface', group: 'Surface', enabled: () => inPart() && hasSheet(), run: () => startFeature('trim') },
  { id: 'mutual-trim', title: 'Mutual trim', icon: 'mutual-trim', group: 'Surface', enabled: () => inPart() && (mesh()?.parts.filter((p) => p.sheet).length ?? 0) >= 2, run: () => startFeature('mutual-trim') },
  { id: 'extend-surface', title: 'Extend surface', icon: 'extend-surface', group: 'Surface', enabled: () => inPart() && hasSheet(), run: () => startFeature('extend') },
  { id: 'undo', title: 'Undo', icon: 'undo', keys: 'Ctrl Z', group: 'Edit', enabled: () => (inDrawing() ? drawingCanUndo() : inAssembly() ? asmCanUndo() : session() ? session()!.canUndo[0]() : !!activeDef() || (canUndo() && !lastTime())), run: () => (inDrawing() ? drawingUndo() : inAssembly() ? asmUndo() : session() ? session()!.undo() : activeDef() && !besideSteps()?.undo ? escapeDialog() : undo()) },
  { id: 'redo', title: 'Redo', icon: 'redo', keys: 'Ctrl Shift Z', group: 'Edit', enabled: () => (inDrawing() ? drawingCanRedo() : inAssembly() ? asmCanRedo() : session() ? session()!.canRedo[0]() : canRedo() && !lastTime()), run: () => (inDrawing() ? drawingRedo() : inAssembly() ? asmRedo() : session() ? session()!.redo() : activeDef() && !besideSteps()?.redo ? undefined : redo()) },
  { id: 'new', title: 'Create Part Studio', icon: 'part-studio', group: 'File', enabled: notSketching, run: () => createTab('part-studio') },
  { id: 'tab.assembly', title: 'Create Assembly', icon: 'assembly', group: 'File', enabled: notSketching, run: () => createTab('assembly') },
  { id: 'tab.drawing', title: 'Create Drawing', icon: 'drawing', group: 'File', enabled: () => notSketching() && tabs().some((t) => t.kind === 'part-studio'), run: () => createTab('drawing') },
  { id: 'tab.folder', title: 'Create folder', icon: 'folder', group: 'File', enabled: notSketching, run: () => createTab('folder') },
  ...(desktop?.newWindow ? [{ id: 'window.new', title: 'New window', icon: 'plus', keys: 'Ctrl Shift N', group: 'File', run: () => desktop!.newWindow!() } satisfies Command] : []),
  { id: 'open', title: 'Open file as a Part Studio', icon: 'import', keys: 'Ctrl O', group: 'File', enabled: notSketching, run: openFile },
  { id: 'save', title: 'Save this Part Studio to a file', icon: 'download', keys: 'Ctrl S', group: 'File', enabled: inStudio, run: saveDocument },
  { id: 'save.document', title: 'Save the whole document to a file', icon: 'download', keys: 'Ctrl Shift S', group: 'File', enabled: notSketching, run: () => saveWholeDocument() },
  ...(desktop ? [{ id: 'save.document.as', title: 'Save the whole document as another file', icon: 'download', group: 'File', enabled: notSketching, run: () => saveWholeDocument(undefined, true) } satisfies Command] : []),
  { id: 'open.document', title: 'Open a document file', icon: 'import', group: 'File', enabled: notSketching, run: openWholeDocument },
  { id: 'documents', title: 'Documents', icon: 'folder', keys: 'Shift D', group: 'File', enabled: () => mode() !== 'sketch', run: showDocuments },
  { id: 'versions', title: 'Versions', icon: 'versions', group: 'File', enabled: notSketching, run: () => { if (!versionsOpen()) void loadVersions(); setVersionsOpen(!versionsOpen()); } },
  { id: 'claude', title: 'Connect Claude Code', icon: 'claude', group: 'File', checked: claudeOpen, run: () => { setClaudeOpen(!claudeOpen()); } },
  { id: 'import.onshape', title: 'Import from Onshape', icon: 'import', group: 'File', enabled: notSketching, checked: onshapeOpen, run: () => { setOnshapeOpen(!onshapeOpen()); } },
  { id: 'import', title: 'Import STEP or STL', icon: 'import', group: 'File', enabled: inPart, run: importFile },
  { id: 'export.step', title: 'Export STEP', icon: 'download', group: 'File', enabled: canExport, run: () => (inAssembly() ? exportAssembly('step') : exportStep()) },
  { id: 'export.stl', title: 'Export STL', icon: 'download', group: 'File', enabled: canExport, run: () => (inAssembly() ? exportAssembly('stl') : exportStl()) },
  { id: 'export.3mf', title: 'Export 3MF', icon: 'download', group: 'File', enabled: canExport, run: () => export3mf() },
  { id: 'export.urdf', title: 'Export robot (URDF)', icon: 'download', group: 'File', enabled: () => inAsm() && asm().instances.length >= 1, checked: () => robotOpen(), run: () => { setRobotOpen(!robotOpen()); } },
  { id: 'export.dxf', title: 'Export flat pattern as DXF', icon: 'download', group: 'File', enabled: () => inPart() && !!shownSheet()?.flat, run: exportFlatDxf },
  { id: 'example', title: 'Open the example bracket', icon: 'iso', group: 'File', enabled: notSketching, run: async () => { await openBlankStudio('Angle bracket'); await loadExample(); setView('iso'); } },
  { id: 'fit', title: 'Fit to window', icon: 'fit', keys: 'F', group: 'View', run: fitView },
  { id: 'view.iso', title: 'Isometric view', icon: 'iso', keys: 'Shift 7', group: 'View', run: () => setView('iso') },
  { id: 'view.top', title: 'Top view', icon: 'plane', keys: 'Shift 5', group: 'View', run: () => setView('top') },
  { id: 'view.front', title: 'Front view', icon: 'plane', keys: 'Shift 1', group: 'View', run: () => setView('front') },
  { id: 'view.right', title: 'Right view', icon: 'plane', keys: 'Shift 4', group: 'View', run: () => setView('right') },
  { id: 'view.back', title: 'Back view', icon: 'plane', keys: 'Shift 2', group: 'View', run: () => setView('back') },
  { id: 'view.left', title: 'Left view', icon: 'plane', keys: 'Shift 3', group: 'View', run: () => setView('left') },
  { id: 'view.bottom', title: 'Bottom view', icon: 'plane', keys: 'Shift 6', group: 'View', run: () => setView('bottom') },
  { id: 'view.normal', title: 'Normal to sketch, plane or face', icon: 'plane', keys: 'N', group: 'View', run: viewNormal },
  ...([['shaded', 'Shaded'], ['no-edges', 'Shaded without edges'], ['hidden-edges', 'Shaded with hidden edges'], ['hidden-removed', 'Hidden edges removed'], ['translucent', 'Translucent'], ['wireframe', 'Hidden edges visible']] as [DisplayMode, string][]).map(
    ([m, title]): Command => ({ id: `display.${m}`, title, icon: 'iso', group: 'View', checked: () => displayMode() === m, run: () => setDisplayMode(m) }),
  ),
  { id: 'mass', title: 'Mass properties', icon: 'mass', group: 'Inspect', enabled: () => inPart() && !!mesh()?.parts.some((p) => !p.sheet), checked: massOpen, run: () => { setMassOpen(!massOpen()); } },
  { id: 'print', title: 'Print check', icon: 'print', group: 'Inspect', enabled: () => (inPart() && solidParts().length > 0) || (inAsm() && asm().instances.length > 0), checked: () => printOpen(), run: () => { setPrintOpen(!printOpen()); } },
  { id: 'thickness', title: 'Wall thickness colors', icon: 'thickness', group: 'Inspect', enabled: () => (inPart() && solidParts().length > 0) || (inAsm() && asm().instances.length > 0), checked: () => thickOpen(), run: () => { setThickOpen(!thickOpen()); } },
  { id: 'preview', title: 'Preview other values', icon: 'preview', group: 'Inspect', enabled: () => !inDrawing() && notSketching() && (shared().length > 0 || (!notStudio() && doc.parameters.length > 0)), checked: () => previewOpen(), run: () => (previewOpen() ? closePreview() : openPreview()) },
  { id: 'variants', title: 'Find variants', icon: 'variants', group: 'Inspect', enabled: () => !inDrawing() && notSketching() && (shared().length > 0 || (!notStudio() && doc.parameters.length > 0)), run: startFinding },
  { id: 'check.add', title: 'Add a check', icon: 'check', group: 'Inspect', enabled: canCheck, run: () => startCheck() },
  { id: 'variables', title: 'Variable studio', icon: 'variables', group: 'View', enabled: notSketching, checked: () => !!studioShown(), run: () => { if (studioShown()) closeStudio(); else openStudio(shared().length || notStudio() ? 'shared' : 'own'); } },
  { id: 'view.section', title: 'Section view', icon: 'section', keys: 'Shift X', group: 'View', enabled: () => !inDrawing() && !!mesh()?.indices.length, run: toggleSection },
  { id: 'view.planes', title: 'Show or hide planes', icon: 'plane', keys: 'P', group: 'View', run: togglePlanes },
  { id: 'view.sketches', title: 'Show or hide sketches', icon: 'sketch', keys: 'Shift H', group: 'View', run: () => setSketchesHidden(!sketchesHidden()) },
  // Its key is watched in ui/TabFinder.tsx.
  { id: 'tab.find', title: 'Go to a tab', icon: 'search', keys: 'Ctrl Space', group: 'View', run: () => setTabFinderOpen(true) },
  { id: 'tab.manager', title: 'Tabs of this document', icon: 'tab-manager', keys: 'Alt T', group: 'View', run: () => showTabs() },
  { id: 'asm.insert', title: 'Insert parts', icon: 'insert', keys: 'I', group: 'Assembly', enabled: inAsm, run: openInsert },
  { id: 'asm.standard', title: 'Insert standard part', icon: 'standard-part', group: 'Assembly', enabled: inAsm, run: openStandard },
  { id: 'asm.pattern.linear', title: 'Linear pattern of parts', icon: 'pattern-linear', group: 'Assembly', enabled: () => inAsm() && asm().instances.length >= 1, run: () => startPattern('linear') },
  { id: 'asm.pattern.circular', title: 'Circular pattern of parts', icon: 'pattern-circular', group: 'Assembly', enabled: () => inAsm() && asm().instances.length >= 1, run: () => startPattern('circular') },
  { id: 'asm.group', title: 'Group parts', icon: 'group', group: 'Assembly', enabled: () => inAsm() && selectedInstances().length >= 2, run: () => { groupInstances(selectedInstances()); } },
  { id: 'asm.replicate', title: 'Replicate', icon: 'replicate', group: 'Assembly', enabled: () => inAsm() && asm().instances.length >= 2, run: () => startReplicate() },
  { id: 'asm.explode', title: 'Exploded view', icon: 'explode', group: 'Assembly', enabled: () => inAsm() && asm().instances.length >= 1, run: () => startExplode() },
  { id: 'asm.parts', title: 'Parts list', icon: 'parts-list', group: 'Assembly', enabled: inAsm, checked: () => report() === 'parts', run: () => { setReport(report() === 'parts' ? null : 'parts'); } },
  {
    id: 'asm.interference', title: 'Check for interference', icon: 'interference', group: 'Assembly', enabled: () => inAsm() && asm().instances.length >= 2, checked: () => report() === 'interference',
    run: () => {
      setReport(report() === 'interference' ? null : 'interference');
      if (report()) void checkInterference();
    },
  },
  { id: 'asm.simulate', title: 'Simulate', icon: 'simulate', group: 'Assembly', enabled: () => inAsm() && asm().instances.length >= 2, checked: () => simulating(), run: () => (simulating() ? closeSimulator() : openSimulator()) },
  { id: 'asm.loads', title: 'Joint loads', icon: 'loads', group: 'Assembly', enabled: () => inAsm() && asm().instances.length >= 2, checked: loadsOpen, run: () => { setLoadsOpen(!loadsOpen()); } },
  { id: 'asm.position', title: 'Save named position', icon: 'position', group: 'Assembly', enabled: () => inAsm() && asm().instances.length >= 1, run: () => savePosition() },
  ...MATE_TYPES.map((t): Command => ({ id: `asm.mate.${t}`, title: `${mateTypeName(t)} mate`, icon: `mate-${t}`, keys: t === 'fastened' ? 'M' : undefined, group: 'Assembly', enabled: () => inAsm() && asm().instances.length >= 2, run: () => startMate(t) })),
  { id: 'asm.relation', title: 'Couple two mates', icon: 'relation-gear', group: 'Assembly', enabled: () => inAsm() && asm().mates.length >= 1, run: () => startRelation() },
  // Its key is watched in ui/Settings.tsx, as it also works from a field that keeps its keys to itself.
  { id: 'settings', title: 'Settings', icon: 'settings', keys: 'Ctrl ,', group: 'File', run: () => { setSettingsPage('general'); setSettingsOpen(true); } },
  { id: 'settings.shortcuts', title: 'Change keyboard shortcuts', icon: 'settings', group: 'File', run: () => { setSettingsPage('shortcuts'); setSettingsOpen(true); } },
  { id: 'shortcuts', title: 'Keyboard shortcuts', icon: 'search', keys: '?', group: 'View', run: () => setShortcutsOpen(true) },
  { id: 'palette', title: 'Search commands', icon: 'search', keys: 'Ctrl K', group: 'View', run: () => setPaletteOpen(true) },
];
takeCommands(COMMANDS);

export const command = (id: string) => COMMANDS.find((c) => c.id === id)!;

/** Whether a key pressed there types something. */
export function typing(target: EventTarget | null) {
  const t = target as HTMLElement | null;
  if (t?.tagName === 'INPUT' && ['checkbox', 'range'].includes((t as HTMLInputElement).type)) return false;
  return !!t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable);
}

const runIfAllowed = (id: string) => {
  const c = command(id);
  if (!c.enabled || c.enabled()) void c.run();
  else if (lastTime() && !notStudio() && ['Model', 'Edit'].includes(c.group)) sayOpening();
};

function zoom(by: number) {
  const c = view.renderer?.camera;
  if (!c) return;
  c.zoomAt(by, c.width / 2, c.height / 2);
  view.redraw();
}

/** The arrows turn the view: by 15°, with Ctrl 5°, with Shift 90°. With both they move it. Not where a list has the keyboard. */
function arrowKey(e: KeyboardEvent): boolean {
  const to = ({ ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] } as Record<string, [number, number]>)[e.key];
  const c = view.renderer?.camera, t = e.target as HTMLElement | null;
  if (!to || !c || e.altKey || e.defaultPrevented || inDrawing() || (t && t !== document.body && !t.closest?.('[data-testid=viewport]'))) return false;
  const ctrl = e.ctrlKey || e.metaKey;
  if (ctrl && e.shiftKey) c.pan(to[0] * 40, to[1] * 40);
  else {
    const by = ((ctrl ? 5 : e.shiftKey ? 90 : 15) * Math.PI) / 180 / 0.0062;
    c.orbit(to[0] * by, to[1] * by);
  }
  view.redraw();
  return true;
}

/** Hides the parts selected, or with `rest` every other one. */
function hidePicked(rest = false) {
  if (inAssembly()) {
    const ids = selectedInstances();
    if (!ids.length) return toast('Select a part first.', 'info');
    if (rest) showOnly(ids);
    else for (const id of ids) setHidden(id, true);
    return;
  }
  const faces = new Set(selection().faces), edges = new Set(selection().edges), parts = mesh()?.parts ?? [];
  const on = parts.flatMap((p, i) => (p.faces.some((f) => faces.has(f)) || p.edges.some((e) => edges.has(e)) ? [i] : []));
  if (!on.length) return toast('Select a part first, or a face or edge of it.', 'info');
  setHiddenParts(new Set(rest ? parts.map((_, i) => i).filter((i) => !on.includes(i)) : [...hiddenParts(), ...on]));
}

/** Escape in a text box, which keeps its keys to itself: the box deals with its text, and what's selected goes as anywhere. */
export function escapeTyping(e: KeyboardEvent) {
  if (e.key !== 'Escape' || !typing(e.target) || session() || activeDef() || paletteOpen() || tabFinderOpen() || shortcutsOpen() || documentsOpen()) return;
  if (inAssembly()) selectInstances([]);
  else clearSelection();
}

/** Which shortcuts count now. */
export const placeNow = (): Place => (session() ? 'sketch' : inDrawing() ? 'drawing' : inAssembly() ? 'assembly' : 'part');

const finishAnd = (id: string) => void finishSketch().then(() => startFeature(id));
Object.assign(does, {
  // These two are watched before anything else, in ui/Settings.tsx and ui/TabFinder.tsx, and aren't wanted where they weren't taken.
  settings: () => {},
  'tab.find': () => {},
  'window.new': (e) => { if (!e.repeat) void desktop?.newWindow?.(); },
  'zoom.out': () => zoom(1.25),
  'zoom.in': () => zoom(1 / 1.25),
  hide: () => hidePicked(),
  'hide.others': () => hidePicked(true),
  'hide.none': () => (inAssembly() ? showAll() : showAllParts()),
  'select.clear': () => { if (!activeDef()) { if (inAssembly()) selectInstances([]); else clearSelection(); } },
  rename: () => {
    if (activeDef()) return;
    const part = inPart() && selectedParts().length === 1 ? mesh()?.parts[selectedParts()[0]] : undefined;
    if (selectedFeature() !== null) setRenaming(selectedFeature());
    else if (part) setRenamingPart(part.name);
  },
  'mate.flip': () => void asmKey('a'),
  'mate.turn': () => void asmKey('q'),
  'sketch.construction': () => session()?.toggleConstruction(),
  'sketch.use': () => session()?.useSelection(),
  'sketch.snaps': () => toggleSnaps(),
  'sketch.finish': () => void finishSketch(),
  'sketch.extrude': () => finishAnd('extrude'),
  'sketch.revolve': () => finishAnd('revolve'),
} satisfies typeof does);

function runShortcut(id: string, e: KeyboardEvent) {
  const s = session();
  if (id.startsWith('tool.')) s?.setTool(id.slice(5) as Parameters<typeof s.setTool>[0]);
  else if (id.startsWith('constraint.')) s?.useConstraint(id.slice(11));
  else if (does[id]) does[id](e);
  else if (command(id)) runIfAllowed(id);
}

/**
 * A letter pressed while the sizes of what was just drawn wait beside it. Alone it's a shortcut, as L or D right after a
 * shape is. If a variable's name begins with it, it's held for a moment: with the next letter of such a name it's that
 * name, going into the size, and with anything else, or nothing, it's the shortcut after all.
 */
let held: { text: string; run: () => void; timer: ReturnType<typeof setTimeout> } | null = null;
const HOLD = 450;
export function letHeldGo() {
  const h = held;
  held = null;
  if (h) { clearTimeout(h.timer); h.run(); }
}
const names = () => Object.keys(namedValues());
/** Whether the key went to a name, or is held to see if it will. */
function nameKey(s: NonNullable<ReturnType<typeof session>>, e: KeyboardEvent, run: () => void): boolean {
  if (['Shift', 'CapsLock', 'AltGraph'].includes(e.key)) return false;
  if (held) {
    if (e.repeat) return true;
    const { text } = held, whole = names().includes(text), more = text + e.key;
    if (s.sizing[0]() && ((e.key.length === 1 && (names().some((n) => n.startsWith(more)) || (whole && /[-+*/^ ()]/.test(e.key)))) || (whole && e.key === 'Enter'))) {
      clearTimeout(held.timer);
      held = null;
      s.beginSize(e.key === 'Enter' ? text : more);
      if (e.key === 'Enter') void s.setSizes();
      return true;
    }
    letHeldGo();
  }
  if (!s.sizing[0]() || !/^[\p{L}_]$/u.test(e.key) || !names().some((n) => n.startsWith(e.key))) return false;
  held = { text: e.key, run, timer: setTimeout(letHeldGo, HOLD) };
  return true;
}

/** These work from a field too, unless they'd type something there. */
const FROM_FIELDS = new Set(['palette', 'window.new', 'save', 'save.document', 'open']);
/** With Ctrl, what the browser would do itself if the app didn't, whether or not it does anything here. */
const TAKEN = new Set(['k', 'o', 's', 'y', 'z']);

/** What was pressed: a shortcut from src/shortcuts.ts, or one of the keys that stay as they are. */
export function handleKey(e: KeyboardEvent) {
  const ctrl = e.ctrlKey || e.metaKey;
  const key = e.key.toLowerCase();
  if (paletteOpen() || tabFinderOpen() || shortcutsOpen() || documentsOpen()) return;
  const s = session(), hit = pressedIn(e, placeNow());
  if (typing(e.target)) {
    if (hit && FROM_FIELDS.has(hit.id) && notTyped(e)) {
      e.preventDefault();
      runShortcut(hit.id, e);
    } else if (ctrl && ['k', 'o', 's'].includes(key)) e.preventDefault();
    return;
  }
  if (held && (ctrl || e.altKey) && !['Control', 'Meta', 'Alt'].includes(e.key)) letHeldGo();
  if (s && !ctrl && !e.altKey) {
    // Letters typed before the box for a new text is there are for it, not tools.
    if (s.typeAhead(e.key)) return e.preventDefault();
    if (nameKey(s, e, () => { if (hit && session() === s) runShortcut(hit.id, e); })) return e.preventDefault();
    // A number goes to the size of what was just drawn, or of what's being drawn.
    if (/^[\d.(]$/.test(e.key) && s.beginSize(e.key)) return e.preventDefault();
  }
  // The space bar presses the button that has the keyboard.
  if (hit && !(e.code === 'Space' && buttonHas(e.target))) {
    e.preventDefault();
    return runShortcut(hit.id, e);
  }
  if (ctrl && inAssembly() && !e.shiftKey && (key === 'c' || key === 'v')) {
    // Words marked on the page are copied as anywhere.
    if (key === 'c' && (!getSelection()?.isCollapsed || !copyInstances(selectedInstances()))) return;
    if (key === 'v' && !canPaste()) return;
    e.preventDefault();
    if (key === 'c') toast('Copied. Ctrl V puts in another.', 'info');
    else if (!e.repeat) void pasteInstances().then((p) => { if (p) toast(p, 'error'); });
    return;
  }
  // Not the whole page as text, as a browser would. In a sketch it's everything drawn.
  if (ctrl && key === 'a') {
    e.preventDefault();
    s?.selectAll();
    return;
  }
  if (ctrl && TAKEN.has(key)) return e.preventDefault();
  if (key === 'enter' && !ctrl && buttonHas(e.target)) return;
  if (arrowKey(e)) return e.preventDefault();
  if (s) {
    if (ctrl && key === 'c' && s.copySelection()) return e.preventDefault();
    // What was copied in another program comes with the paste event that follows: files.ts.
    if (ctrl && key === 'v' && copiedHere() && s.pasteClipboard()) return e.preventDefault();
    if (ctrl || e.altKey) return;
    if (key === 'tab' && s.editing[0]()) {
      e.preventDefault();
      document.querySelector<HTMLInputElement>('.dim-edit .dim-input')?.focus();
      return;
    }
    if (key === 'tab' && !e.shiftKey && s.sizing[0]() && !buttonHas(e.target)) {
      e.preventDefault();
      s.focusSize(0);
      return;
    }
    if (e.shiftKey) return;
    if (s.tool[0]() === 'polygon' && (e.key === '+' || e.key === '=' || e.key === '-')) return s.morePolygonSides(e.key === '-' ? -1 : 1);
    if (s.pattern[0]() && (e.key === '+' || e.key === '=' || e.key === '-')) return s.setPattern({ count: s.pattern[0]()!.count + (e.key === '-' ? -1 : 1) });
    if (key === 'enter') return s.enterKey();
    if (key === 'escape') {
      // As in Onshape, Esc never closes a sketch with something in it: once too often pressed, it would be gone from view.
      // The first curve may still be with the kernel, so the sketch is looked at once that's done.
      if (!s.escape()) void s.settled().then((d) => { if (session() === s && !d.entities.length && !s.links.pictures.length) void finishSketch(); });
      return;
    }
    if (key === 'delete' || key === 'backspace') {
      e.preventDefault();
      s.deleteSelection();
    }
    return;
  }
  if (key === 'escape' && previewOpen()) return void (searching() ? stopSearch() : applying() || closePreview());
  // Its letters are shortcuts.
  if (inAssembly() && key.length > 1 && asmKey(key)) {
    e.preventDefault();
    return;
  }
  if (key === 'escape') {
    if (mode() === 'pick-plane') setMode('part');
    if (activeDef()) void escapeDialog();
    else clearSelection();
    return;
  }
  if (key === 'enter' && activeDef()) {
    e.preventDefault();
    // With Shift, the same tool opens again for the next one.
    const again = e.shiftKey ? activeDef()!.id : null;
    void acceptDialog().then(() => { if (again && !activeDef()) startFeature(again); });
    return;
  }
  if (ctrl || e.altKey || e.shiftKey) return;
  if ((key === 'delete' || key === 'backspace') && !activeDef()) {
    const ids = selectedFeatures();
    // Whole parts, as picking them in the list selects them, go as in Onshape, with a Delete part feature. A face alone
    // isn't taken as its part, so a stray Delete can't take a whole part away.
    const picked = new Set(selection().faces);
    const parts = mesh()?.parts ?? [];
    const bodies = parts.filter((p) => p.faces.length && p.faces.every((f) => picked.has(f))).map((p) => p.name);
    if (!ids.length && !bodies.length) {
      if (picked.size) toast('Delete takes whole parts. Pick the part in the Parts list, or use Delete part.', 'info');
      return;
    }
    e.preventDefault();
    if (opens()) return sayOpening();
    if (busy()) toast('The model is still working. This happens once it’s done, or press Stop rebuild.', 'info');
    const done = ids.length ? deleteFeatures(ids) : deleteParts(bodies);
    done.then(clearSelection).catch((err) => toast((err as Error).message, 'error'));
    return;
  }
}
