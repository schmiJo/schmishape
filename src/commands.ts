import { canCheck, startCheck } from './checks/ui';
import { acceptDialog, activeDef, escapeDialog, leaveDialog, startFeature } from './features/dialog';
import { checkInterference, exportAssembly, report, setReport } from './assembly/report';
import { exportFlatDxf, exportStep, exportStl, importStep, loadExample, openFile, openWholeDocument, saveDocument, saveWholeDocument } from './files';
import { desktop } from './desktop';
import { loadVersions, setVersionsOpen, versionsOpen } from './store/versions';
import { claudeOpen, setClaudeOpen } from './ai/bridge';
import { onshapeOpen, setOnshapeOpen } from './onshape/open';
import { finishSketch, looksAtSketch, normalTo, onFace, session, startSketch } from './sketch/controller';
import { PLANES, type Plane } from './sketch/geometry';
import { showDocuments, showTabs } from './documents/level';
import { asmKey } from './assembly/interaction';
import { MATE_TYPES } from './assembly/model';
import { selectInstances, setHidden, showAll, showOnly, asm, canPaste, copyInstances, pasteInstances, asmCanRedo, asmCanUndo, asmRedo, asmUndo, groupInstances, openInsert, savePosition, selectedInstances, startExplode, startMate, startPattern, startRelation, startReplicate } from './assembly/store';
import { openStandard } from './standard/store';
import { mateTypeName } from './assembly/solver';
import { setRenaming, busy, canRedo, canUndo, deleteFeatures, deleteParts, doc, faceList, lastTime, mesh, opens, redo, sayOpening, undo } from './store/doc';
import { createTab, inAssembly, inDrawing, notStudio, openBlankStudio, tabs } from './store/tabs';
import { drawingCanRedo, drawingCanUndo, drawingRedo, drawingUndo } from './drawing/store';
import { hiddenParts, setHiddenParts, showAllParts, displayMode, setDisplayMode, type DisplayMode, clearSelection, glProblem, mode, paletteOpen, tabFinderOpen, setTabFinderOpen, selectedFeature, selectedFeatures, selectedGeometry, selectedRegions, selection, setMode, setPaletteOpen, documentsOpen, setSettingsOpen, setShortcutsOpen, setSketchesHidden, shortcutsOpen, sketchesHidden, toast, toggleSnaps } from './store/ui';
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
import { view } from './viewport/instance';
import { cross, normalize, type V3 } from './viewport/math';

export interface Command {
  id: string;
  title: string;
  icon: string;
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
  if (sel.faces.length === 1) {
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
  if (m && m.indices.length) r.camera.fitBox(m.min, m.max);
  else r.camera.animateTo({ target: [0, 0, 0], halfH: 70 });
}

export function setView(name: string) {
  const r = view.renderer;
  if (!r) return;
  const rot = r.camera.viewRot(name);
  const m = mesh();
  if (m && m.indices.length) r.camera.fitBox(m.min, m.max, 340, rot);
  else r.camera.animateTo({ rot }, 340);
}

/** Looks along a direction with Z up, for the cube's edges and corners. */
export function setViewDirection(back: V3) {
  const r = view.renderer;
  if (!r) return;
  const right = normalize(cross([0, 0, 1], back));
  const rot = r.camera.rotFromBasis(right, cross(back, right), back);
  const m = mesh();
  if (m && m.indices.length) r.camera.fitBox(m.min, m.max, 340, rot);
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
  { id: 'undo', title: 'Undo', icon: 'undo', keys: 'Ctrl Z', group: 'Edit', enabled: () => (inDrawing() ? drawingCanUndo() : inAssembly() ? asmCanUndo() : session() ? session()!.canUndo[0]() : canUndo() && !lastTime()), run: () => (inDrawing() ? drawingUndo() : inAssembly() ? asmUndo() : session() ? session()!.undo() : undo()) },
  { id: 'redo', title: 'Redo', icon: 'redo', keys: 'Ctrl Shift Z', group: 'Edit', enabled: () => (inDrawing() ? drawingCanRedo() : inAssembly() ? asmCanRedo() : session() ? session()!.canRedo[0]() : canRedo() && !lastTime()), run: () => (inDrawing() ? drawingRedo() : inAssembly() ? asmRedo() : session() ? session()!.redo() : redo()) },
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
  { id: 'import', title: 'Import STEP', icon: 'import', group: 'File', enabled: inPart, run: importStep },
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
  { id: 'view.section', title: 'Section view', icon: 'section', keys: 'Shift X', group: 'View', enabled: () => !notStudio() && !!mesh()?.indices.length, run: toggleSection },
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
  { id: 'settings', title: 'Settings', icon: 'settings', keys: 'Ctrl ,', group: 'File', run: () => setSettingsOpen(true) },
  { id: 'shortcuts', title: 'Keyboard shortcuts', icon: 'search', keys: '?', group: 'View', run: () => setShortcutsOpen(true) },
  { id: 'palette', title: 'Search commands', icon: 'search', keys: 'Ctrl K', group: 'View', run: () => setPaletteOpen(true) },
];

export const command = (id: string) => COMMANDS.find((c) => c.id === id)!;

function typing(target: EventTarget | null) {
  const t = target as HTMLElement | null;
  if (t?.tagName === 'INPUT' && ['checkbox', 'range'].includes((t as HTMLInputElement).type)) return false;
  return !!t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable);
}

const runIfAllowed = (id: string) => {
  const c = command(id);
  if (!c.enabled || c.enabled()) void c.run();
  else if (lastTime() && !notStudio() && ['Model', 'Edit'].includes(c.group)) sayOpening();
};

/** Shift 1 to 7 are the views, and Z zooms, in a sketch too. By the key's place, as Shift 7 is a / on some keyboards. */
function viewKey(e: KeyboardEvent): boolean {
  const c = view.renderer?.camera;
  if (e.key.toLowerCase() === 'z' && c) {
    c.zoomAt(e.shiftKey ? 1 / 1.25 : 1.25, c.width / 2, c.height / 2);
    view.redraw();
    return true;
  }
  const at = e.shiftKey ? /^Digit([1-7])$/.exec(e.code) : null;
  if (!at) return false;
  e.preventDefault();
  setView(['front', 'back', 'left', 'right', 'top', 'bottom', 'iso'][Number(at[1]) - 1]);
  return true;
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
  const picked = new Set(selection().faces), parts = mesh()?.parts ?? [];
  const on = parts.flatMap((p, i) => (p.faces.some((f) => picked.has(f)) ? [i] : []));
  if (!on.length) return toast('Select a part first, or a face of it.', 'info');
  setHiddenParts(new Set(rest ? parts.map((_, i) => i).filter((i) => !on.includes(i)) : [...hiddenParts(), ...on]));
}

/** Escape in a text box, which keeps its keys to itself: the box deals with its text, and what's selected goes as anywhere. */
export function escapeTyping(e: KeyboardEvent) {
  if (e.key !== 'Escape' || !typing(e.target) || session() || activeDef() || paletteOpen() || tabFinderOpen() || shortcutsOpen() || documentsOpen()) return;
  if (inAssembly()) selectInstances([]);
  else clearSelection();
}

export function handleKey(e: KeyboardEvent) {
  const ctrl = e.ctrlKey || e.metaKey;
  const key = e.key.toLowerCase();
  if (paletteOpen() || tabFinderOpen() || shortcutsOpen() || documentsOpen()) return;
  if (ctrl && key === 'k') {
    e.preventDefault();
    setPaletteOpen(true);
    return;
  }
  if (ctrl && e.shiftKey && key === 'n' && desktop?.newWindow) {
    e.preventDefault();
    if (!e.repeat) void desktop.newWindow();
    return;
  }
  if (ctrl && key === 's') {
    e.preventDefault();
    if (e.shiftKey) { if (notSketching()) void saveWholeDocument(); }
    else if (inStudio()) void saveDocument();
    return;
  }
  if (ctrl && key === 'o') {
    e.preventDefault();
    if (notSketching()) void openFile();
    return;
  }
  if (typing(e.target)) return;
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
    session()?.selectAll();
    return;
  }
  if (key === 'enter' && !ctrl && buttonHas(e.target)) return;
  if (ctrl && key === 'z') {
    e.preventDefault();
    runIfAllowed(e.shiftKey ? 'redo' : 'undo');
    return;
  }
  if (ctrl && key === 'y') {
    e.preventDefault();
    runIfAllowed('redo');
    return;
  }
  if (e.key === '?') {
    setShortcutsOpen(true);
    return;
  }
  if (e.altKey && !ctrl && !e.shiftKey && (e.code === 'KeyT' || e.code === 'KeyC')) {
    e.preventDefault();
    if (e.code === 'KeyC') setPaletteOpen(true);
    else runIfAllowed('tab.manager');
    return;
  }
  if (arrowKey(e)) return e.preventDefault();
  const s = session();
  if (s) {
    if (ctrl && key === 'enter') {
      e.preventDefault();
      void finishSketch();
      return;
    }
    if (ctrl && key === 'c' && s.copySelection()) return e.preventDefault();
    if (ctrl && key === 'v' && s.pasteClipboard()) return e.preventDefault();
    if (ctrl || e.altKey) return;
    // Letters typed before the box for a new text is there are for it, not tools.
    if (s.typeAhead(e.key)) return e.preventDefault();
    // A number goes to the size of what was just drawn, or of what's being drawn.
    if (/^[\d.(]$/.test(e.key) && s.beginSize(e.key)) return e.preventDefault();
    if (key === 'tab' && !e.shiftKey && s.sizing[0]() && !buttonHas(e.target)) {
      e.preventDefault();
      s.focusSize(0);
      return;
    }
    if (e.shiftKey && (key === 'e' || key === 'w')) {
      void finishSketch().then(() => startFeature(key === 'e' ? 'extrude' : 'revolve'));
      return;
    }
    if (e.shiftKey && key === 'h') {
      setSketchesHidden(!sketchesHidden());
      return;
    }
    if (viewKey(e)) return;
    // Onshape's keys. Shift C, Shift P, S and J are for what it has no key for.
    if (e.shiftKey) {
      const shifted: Record<string, Parameters<typeof s.setTool>[0]> = { s: 'point', a: 'arc-tangent', f: 'sketch-fillet', c: 'circle-3pt', p: 'polygon' };
      if (shifted[key]) return s.setTool(shifted[key]);
      const held: Record<string, string> = { o: 'concentric', m: 'midpoint', l: 'perpendicular', q: 'symmetric', j: 'fix' };
      if (held[key]) return s.useConstraint(held[key]);
      return;
    }
    const constraints: Record<string, string> = { i: 'coincident', b: 'parallel', h: 'horizontal', v: 'vertical', t: 'tangent', e: 'equal' };
    if (constraints[key]) return s.useConstraint(constraints[key]);
    const tools: Record<string, Parameters<typeof s.setTool>[0]> = { l: 'line', g: 'rect', r: 'rect-center', c: 'circle', a: 'arc', d: 'dimension', m: 'trim', x: 'extend', o: 'offset', s: 'spline' };
    if (tools[key]) return s.setTool(tools[key]);
    if (s.tool[0]() === 'polygon' && (e.key === '+' || e.key === '=' || e.key === '-')) return s.morePolygonSides(e.key === '-' ? -1 : 1);
    if (s.pattern[0]() && (e.key === '+' || e.key === '=' || e.key === '-')) return s.setPattern({ count: s.pattern[0]()!.count + (e.key === '-' ? -1 : 1) });
    if (key === 'j') return toggleSnaps();
    if (key === 'enter') return s.enterKey();
    if (key === 'escape') {
      // As in Onshape, Esc never closes a sketch with something in it: once too often pressed, it would be gone from view.
      if (!s.escape() && !s.data.entities.length) void finishSketch();
      return;
    }
    if (key === 'delete' || key === 'backspace') {
      e.preventDefault();
      s.deleteSelection();
      return;
    }
    if (key === 'q') return s.toggleConstruction();
    if (key === 'u') return s.useSelection();
    if (key === 'f') return fitView();
    if (key === 'n') return looksAtSketch();
    if (key === 'p') return togglePlanes();
    return;
  }
  if (key === 'escape' && previewOpen()) return void (searching() ? stopSearch() : applying() || closePreview());
  if (inAssembly() && !((ctrl || e.altKey || e.shiftKey) && 'aq'.includes(key)) && asmKey(key)) {
    e.preventDefault();
    return;
  }
  if (key === 'escape') {
    if (mode() === 'pick-plane') setMode('part');
    if (activeDef()) void escapeDialog();
    else clearSelection();
    return;
  }
  if (key === 'f2' && !inAssembly() && !activeDef() && selectedFeature() !== null) {
    e.preventDefault();
    return void setRenaming(selectedFeature());
  }
  if (key === 'enter' && activeDef()) {
    e.preventDefault();
    // With Shift, the same tool opens again for the next one.
    const again = e.shiftKey ? activeDef()!.id : null;
    void acceptDialog().then(() => { if (again && !activeDef()) startFeature(again); });
    return;
  }
  if (ctrl || e.altKey) return;
  if (viewKey(e)) return;
  if (key === ' ' && !activeDef() && !buttonHas(e.target)) {
    e.preventDefault();
    if (inAssembly()) selectInstances([]);
    else clearSelection();
    return;
  }
  if (!e.shiftKey && key === 'y') return hidePicked();
  if (e.shiftKey && key === 'y') return inAssembly() ? showAll() : showAllParts();
  if (e.shiftKey && key === 'i') return hidePicked(true);
  if (e.shiftKey) {
    const shifted: Record<string, string> = { s: 'sketch', e: 'extrude', w: 'revolve', f: 'fillet', x: 'view.section' };
    if (shifted[key]) runIfAllowed(shifted[key]);
    if (!['h', 'd'].includes(key)) return;
  }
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
  if (e.shiftKey && key === 'h') return runIfAllowed('view.sketches');
  if (e.shiftKey && key === 'd') {
    // Its search takes the keyboard at once, and would get the letter too.
    e.preventDefault();
    return runIfAllowed('documents');
  }
  if (inAssembly() && key === 'i') return runIfAllowed('asm.insert');
  if (inAssembly() && key === 'm') return runIfAllowed('asm.mate.fastened');
  const single: Record<string, string> = { f: 'fit', n: 'view.normal', p: 'view.planes' };
  if (single[key]) runIfAllowed(single[key]);
}
