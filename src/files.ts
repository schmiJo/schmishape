import { desktop, desktopHandle, openPicker, savePicker } from './desktop';
import { engine } from './engine/client';
import { expectBlob, wholeText } from './engine/blobs';
import { partLabel } from './features/words';
import { fitView } from './commands';
import { doc, documentText, lastingText, insertPosition, lastTime, mesh, mutate, opens, openText, partLooks, pushUndo, sayOpening, stopEngine, tidyError, ToolError, unaddInKernel, UNTITLED } from './store/doc';
import { importJob, importRunning, setImportJob, updateImport } from './store/imports';
import { flatDxf, sheetParts, shownSheet } from './store/sheetmetal';
import { activeTab, activeTabId, openBlankStudio, openInTab } from './store/tabs';
import { StlFile } from './stl/open';
import { choices, MANY_FACES, MOST_FACES, UNITS } from './stl/prepare';
import { MOST_READ } from './stl/read';
import { session } from './sketch/controller';
import { withoutPictures } from './sketch/picture-file';
import { view } from './viewport/instance';
import { hiddenParts, selectedParts, toast } from './store/ui';
import { documentFile, isDocumentFile, markSaved, markStudioSaved, openDocumentFile, untouched } from './store/versions';

/** The file each Part Studio was opened from or saved to, so saving one never writes over another's. */
const handles = new Map<string, any>();
let lastPicked: any = null;

const safeName = () => [doc.title === UNTITLED ? '' : doc.title, activeTab()?.name].filter(Boolean).join(' - ').replace(/[^\p{L}\p{N}_\- ]+/gu, '').trim() || 'part';

/** What the engine writes as base64 inside a JSON answer. */
export const base64Bytes = (text: string) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

/** Saves a file where the person says, or as a download, and says so once it's done, with `more` after it. Null if there's no telling where it went, or it was called off. */
export async function saveBlob(blob: Blob, name: string, description: string, ext: string, more = '') {
  const picker = savePicker();
  if (picker) {
    try {
      const h = await picker({ suggestedName: name, types: [{ description, accept: { 'application/octet-stream': [ext] } }] });
      const w = await h.createWritable();
      await w.write(blob);
      await w.close();
      toast(more ? `Saved ${h.name}. ${more}` : `Saved ${h.name}`);
      return h;
    } catch (e) {
      if ((e as Error).name === 'AbortError') return null;
      if (desktop) throw e;
    }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  toast(`Saved ${name} to your downloads${more ? `. ${more}` : ''}`);
  return null;
}

function pickFile(accept: string, types: { description: string; accept: Record<string, string[]> }[]): Promise<File | null> {
  const picker = openPicker();
  if (picker) {
    return picker({ types })
      .then(async ([h]: any[]) => {
        lastPicked = h;
        return h.getFile();
      })
      .catch((e: Error) => {
        if (e.name !== 'AbortError') toast(`The file couldn't be opened. ${e.message}`, 'error');
        return null;
      });
  }
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.onchange = () => resolve(input.files?.[0] ?? null);
    input.click();
  });
}

const PICTURE = /\.(png|jpe?g|webp)$/i;
const isPicture = (f: File) => PICTURE.test(f.name) || /^image\/(png|jpeg|webp)$/.test(f.type);
/** Asks for a picture to put behind a sketch. */
export const pickPicture = () => pickFile('.png,.jpg,.jpeg,.webp', [{ description: 'PNG, JPG or WebP picture', accept: { 'image/*': ['.png', '.jpg', '.jpeg', '.webp'] } }]);

/** A picture pasted into a sketch, or else what was last copied in one. */
export function takePasted(e: ClipboardEvent) {
  const s = session(), at = e.target as HTMLElement | null;
  if (!s || at?.closest?.('input, textarea, [contenteditable]')) return;
  const f = [...(e.clipboardData?.files ?? [])].find(isPicture);
  if (f) void s.pictures.add(/^image\.\w+$/.test(f.name) ? new File([f], 'Pasted picture', { type: f.type }) : f);
  else if (!s.pasteClipboard()) return;
  e.preventDefault();
}

export async function saveDocument() {
  // A saved file has everything in it, an imported file's text too.
  // While it's being opened that's the text it's opened from: neither the tab before it nor nothing goes into its file.
  const now = openText(), tab = activeTabId();
  if (!now) return sayOpening();
  const text = await wholeText(now);
  const handle = handles.get(tab);
  if (handle) {
    try {
      const w = await handle.createWritable();
      await w.write(text);
      await w.close();
      markStudioSaved(tab);
      toast(`Saved ${handle.name}`);
      return;
    } catch (e) {
      handles.delete(tab);
      if (desktop) toast(`${handle.name} couldn't be written. ${(e as Error).message}`, 'error');
    }
  }
  const h = await saveBlob(new Blob([text], { type: 'application/json' }), `${safeName()}.cshape`, 'CoreShape document', '.cshape');
  if (h) {
    handles.set(tab, h);
    markStudioSaved(tab);
  }
}

const docName = () => (doc.title === UNTITLED ? 'document' : doc.title).replace(/[^\w\- ]+/g, '').trim() || 'document';

/** The whole document, every tab of it, as one file, or a version of it. */
export async function saveWholeDocument(version?: { id: string; name: string }, as = false) {
  try {
    const text = await documentFile(version?.id);
    // The desktop app knows which file the document is, and saves into it. A browser can't keep that over a reload.
    const known = desktop && !version && !as ? await desktop.document() : null;
    if (known) {
      await desktop!.write(known.id, text);
      markSaved();
      toast(`Saved ${known.name}`);
      return;
    }
    const name = `${docName()}${version ? ` - ${version.name.replace(/[^\w\- ]+/g, '').trim()}` : ''}.sshape`;
    const h = await saveBlob(new Blob([text], { type: 'application/json' }), name, 'schmishape document', '.sshape');
    if (desktop && h && !version) {
      await desktop.setDocument(h.id);
      markSaved();
    }
  } catch (e) {
    toast(`The document couldn't be saved. ${(e as Error).message}`, 'error');
  }
}

/** The desktop app opens a document in a window of its own, unless this one is still empty. */
const inAnother = async (handle: any) => (await desktop?.openWindow?.(handle.id, untouched())) ?? false;

/** Opens a whole document file. In a browser that's in place of this one, which is kept as a version first. */
export async function openWholeDocument() {
  const f = await pickFile('.sshape,.schmishape,.json', [{ description: 'schmishape document', accept: { 'application/json': ['.sshape', '.schmishape', '.json'] } }]);
  if (!f) return;
  const picked = lastPicked;
  try {
    if (await inAnother(picked)) return;
    await openDocumentFile(await f.text(), f.name);
    if (desktop) await desktop.setDocument(picked.id);
  } catch (e) {
    toast(`${f.name} couldn't be opened. ${(e as Error).message}`, 'error');
  }
}

export async function openFile() {
  lastPicked = null;
  const f = await pickFile('.cshape,.sshape,.coreshape,.schmishape,.json,.step,.stp,.p21,.stl', [{ description: 'Document, STEP or STL file', accept: { 'application/json': ['.cshape', '.sshape', '.coreshape', '.schmishape', '.json'], 'application/octet-stream': ['.step', '.stp', '.p21', '.stl'] } }]);
  if (f) await openGiven(f, lastPicked);
}

/** Files opened with the desktop app, as by a double-click, one after the other. */
export function takeOpened() {
  let last: Promise<unknown> = Promise.resolve();
  return desktop?.onOpen((given) => {
    const h = desktopHandle(given);
    last = last.then(async () => openGiven(await h.getFile(), h, undefined, true)).catch((e) => toast(`${h.name} couldn't be opened. ${(e as Error).message}`, 'error'));
  });
}

/** Opens a document or a Part Studio from its file. `from` is where the list of documents has it, and `here` keeps it to this window. */
export async function openGiven(f: File, handle: any, from?: string, here = false) {
  if (IMPORTED.test(f.name)) return void (await importGiven(f));
  try {
    const text = await f.text();
    // A whole document, not one Part Studio, opens in place of this one.
    if (isDocumentFile(text)) {
      if (!here && (await inAnother(handle))) return;
      await openDocumentFile(text, f.name, from);
      if (desktop) await desktop.setDocument(handle.id);
      return;
    }
    await openInTab(await withoutPictures(text), f.name.replace(/\.[^.]+$/, ''));
    if (handle) {
      handles.set(activeTabId(), handle);
      markStudioSaved(activeTabId());
    }
  } catch (e) {
    toast(`${f.name} couldn't be opened. ${(e as Error).message}`, 'error');
  }
}

/** Reads a file as text in pieces, saying how far it's got, and stopping when asked. */
async function readText(f: File, progress: (fraction: number) => void, stopped: () => boolean): Promise<string | null> {
  const reader = f.stream().getReader();
  const decoder = new TextDecoder();
  const parts: string[] = [];
  let done = 0;
  for (;;) {
    if (stopped()) {
      await reader.cancel();
      return null;
    }
    const { value, done: end } = await reader.read();
    if (end) break;
    done += value.byteLength;
    parts.push(decoder.decode(value, { stream: true }));
    progress(f.size ? done / f.size : 1);
  }
  parts.push(decoder.decode());
  return parts.join('');
}

let stopImport = false;
/** The STL file being opened, whose unit is being asked for or whose triangles are being put together. */
let stl: StlFile | null = null;
const leaveStl = () => { stl?.end(); stl = null; };
/** Stops the import: while the file is coming off the disk or being put together, or by stopping the kernel, which puts the model back. */
export function cancelImport() {
  const stage = importJob()?.stage;
  if (stage === 'asking' || stage === 'detailed') { leaveStl(); setImportJob(null); return; }
  if (!importRunning()) return;
  stopImport = true;
  if (stage === 'preparing') leaveStl();
  else if (stage !== 'reading') stopEngine();
}

/** A STEP file this big takes minutes and gigabytes to build. */
const BIG_IMPORT = 20e6;

const mb = (bytes: number) => (bytes >= 1e6 ? `${(bytes / 1e6).toFixed(bytes >= 1e7 ? 0 : 1)} MB` : `${Math.max(1, Math.round(bytes / 1e3))} KB`);

/** Files that are imported into a Part Studio, not opened as a document. */
const IMPORTED = /\.(step|stp|p21|stl)$/i;

const failImport = (error: string, hint?: string) => { leaveStl(); updateImport({ stage: 'failed', error, hint, ended: performance.now() }); };
const importStopped = () => updateImport({ stage: 'stopped', ended: performance.now() });

/** Asks for a STEP or STL file and brings it in. */
export async function importFile() {
  if (importRunning()) return toast('A file is already being imported.');
  if (opens()) return sayOpening();
  const f = await pickFile('.step,.stp,.p21,.stl', [{ description: 'STEP or STL file', accept: { 'application/octet-stream': ['.step', '.stp', '.p21', '.stl'] } }]);
  if (f) await importGiven(f);
}

/** Brings in a file that was chosen, or dropped onto the window. */
export async function importGiven(f: File) {
  if (importRunning()) return toast('A file is already being imported.');
  if (opens()) return sayOpening();
  if (activeTab()?.kind !== 'part-studio') return toast(`Go to a Part Studio to import ${f.name}.`);
  if (session()) return toast(`Finish the sketch first, then import ${f.name}.`);
  // One whose unit was being asked for makes room for this one.
  leaveStl();
  stopImport = false;
  setImportJob({ name: f.name, bytes: f.size, stage: 'reading', read: 0, started: performance.now(), bar: 0 });
  await (/\.stl$/i.test(f.name) ? readStlFile(f) : importStep(f));
}

/** Files dropped anywhere on the window. Without this a browser would leave the app to show one. */
export function takeDropped(e: DragEvent) {
  if (!e.dataTransfer?.types.includes('Files')) return;
  e.preventDefault();
  if (e.type !== 'drop') { e.dataTransfer.dropEffect = 'copy'; return; }
  const s = session(), picture = [...e.dataTransfer.files].find(isPicture);
  if (picture) {
    if (!s) return toast(`Open a sketch first, then drop ${picture.name} on it to draw over it.`);
    const b = view.renderer && document.querySelector('[data-testid=viewport]')?.getBoundingClientRect();
    return void s.pictures.add(picture, b ? [e.clientX - b.left, e.clientY - b.top] : undefined);
  }
  const files = [...e.dataTransfer.files], f = files.find((x) => IMPORTED.test(x.name));
  if (!f) return toast(files.length ? `${files[0].name} can’t be dropped here. STEP and STL files can.` : 'Only files can be dropped here.');
  if (files.length > 1) toast(`One file at a time: only ${f.name} is imported.`);
  void importGiven(f);
}

/**
 * A large file goes into a Part Studio of its own, as Onshape imports one, so the one being worked in stays quick to
 * change and undo, and has its own engine. False if that couldn't be opened.
 */
async function roomFor(name: string, bytes: number, size: string) {
  if (bytes <= BIG_IMPORT || !doc.features.length) return true;
  await openBlankStudio(name);
  if (activeTab()?.kind !== 'part-studio' || doc.features.length > 0) { failImport('A Part Studio for it couldn’t be opened.'); return false; }
  toast(`${name} ${size}, so it’s imported into a Part Studio of its own.`, 'info');
  return true;
}

type Brought = { id: number; notes: string[] } | { refused: string } | { failed: [string, string?] } | 'stopped';
/** Adds a STEP text as a feature. One the kernel refuses leaves nothing behind. `app` is kept with the feature. */
async function bring(text: string, name: string, mode: 'new_body' | 'surface', app?: object): Promise<Brought> {
  const no = (...failed: [string, string?]): Brought => ({ failed });
  /** What the kernel said when it refused the file, which then never reaches the page. */
  let refused: string | null = null;
  let id = NaN, notes: string[] = [];
  try {
    // Each solid its own part, as Onshape imports them: merging an assembly's touching parts would be slow, and wrong.
    const feature = { type: 'import_step', text, mode };
    expectBlob(text);
    await mutate('feature_add', { feature, name, position: insertPosition() }, async (r) => {
      id = Number(/\(id (\d+)\)/.exec(r.text)?.[1]);
      const summary = r.content.map((c) => c.text?.trim() ?? '').find((t) => t.startsWith('{'));
      const step = summary ? JSON.parse(summary).features?.find((x: { id: number }) => x.id === id) : null;
      if (Number.isFinite(id) && step?.state !== 'failed') {
        // It built, perhaps without some solids: the kernel names each one it left out, and why.
        notes = (step?.notes ?? []).map(String);
        if (app) await engine.call('app_set', { id, app });
        updateImport({ stage: 'drawing' });
        return;
      }
      // Nothing is kept of a file that couldn't be read, and there's nothing to undo. Taken out before the page
      // catches up, a big file costs no second wait.
      refused = step?.error ?? '';
      if (Number.isFinite(id)) await unaddInKernel(id);
      throw new ToolError('refused');
    });
  } catch (e) {
    expectBlob(null);
    if (stopImport) return 'stopped';
    const crash = e instanceof ToolError ? e.crash : undefined;
    if (crash) {
      const memory = /memory|alloc|unreachable|out of bounds/i.test(crash);
      return no(
        memory
          ? `The kernel ran out of memory reading this ${mb(importJob()!.bytes)} file, so it wasn’t added.`
          : `The kernel crashed reading this file, so it wasn’t added. It said: ${crash}`,
        memory ? 'Export fewer parts at a time, or the parts as separate files, and import those.' : undefined,
      );
    }
    if (refused === null) return no(`It couldn’t be added. ${(e as Error).message}`);
  }
  if (stopImport) return 'stopped';
  return refused === null ? { id, notes } : { refused };
}

const said = (notes: string[], start: RegExp) => notes.filter((n) => start.test(n)).map((n) => tidyError(n.replace(start, '')));

/** One step to undo, and the parts these features made in view. */
function finishImport(before: string, ids: number[], more: object = {}) {
  pushUndo(before);
  const tags = ids.map((id) => `f${id}`);
  const parts = (mesh()?.parts ?? []).filter((p) => tags.includes(p.name.split('.')[0])).length;
  updateImport({ stage: 'done', parts, ended: performance.now(), ...more });
  fitView();
}

/** Reads an STL file, then asks for its unit, which it doesn't say. */
async function readStlFile(f: File) {
  // Written as text a triangle takes a few times what it does in numbers.
  if (f.size > MOST_READ * 300) return failImport(`The file is ${mb(f.size)}, and up to ${MOST_READ.toLocaleString('en')} triangles can be read.`, 'Export it more coarsely, or reduce its triangles in a mesh tool first.');
  let bytes: Uint8Array;
  try {
    bytes = new Uint8Array(await f.arrayBuffer());
  } catch (e) {
    return failImport(`The file couldn't be read from the disk. ${(e as Error).message}`);
  }
  if (stopImport) return importStopped();
  updateImport({ read: 1 });
  const file = (stl = new StlFile());
  try {
    const look = await file.look(bytes);
    if (stl !== file) return;
    if (stopImport) { leaveStl(); return importStopped(); }
    updateImport({ stage: 'asking', look, unit: 'mm' });
  } catch (e) {
    if (stl === file) failImport((e as Error).message);
  }
}

/** Brings in the STL file whose unit was asked for, in the one chosen. */
export async function importStl() {
  const file = stl, job = importJob();
  if (!file || job?.stage !== 'asking') return;
  if (opens()) return sayOpening();
  if (activeTab()?.kind !== 'part-studio' || session()) return toast('Go to a Part Studio, with no sketch open, to import it.');
  updateImport({ stage: 'preparing', started: performance.now() });
  try {
    const { faces, size } = await file.put(UNITS[job.unit ?? 'mm']);
    if (faces <= MANY_FACES) return await buildStl();
    // Only the person can say whether it may be made simpler. What's too much to work with has no other way.
    const may = choices(size);
    updateImport({ stage: 'detailed', detail: { faces, may, chosen: null, found: {}, busy: false } });
    if (faces > MOST_FACES) await simplerStl(may[0]);
  } catch (e) {
    return stopImport ? importStopped() : failImport((e as Error).message);
  }
}

/** Has the mesh made simpler, no farther off than this, to see what it comes to. Null is as it is. */
export async function simplerStl(most: number | null) {
  const file = stl, detail = importJob()?.detail;
  if (!file || !detail || detail.busy || importJob()?.stage !== 'detailed') return;
  updateImport({ detail: { ...detail, chosen: most, busy: true } });
  try {
    const got = await file.simpler(most);
    if (stl === file) updateImport({ detail: { ...detail, chosen: most, busy: false, found: { ...detail.found, [String(most)]: got } } });
  } catch (e) {
    if (stl === file) failImport((e as Error).message);
  }
}

/** Has the kernel build the mesh, as it is or as simple as was chosen. */
export async function buildStl() {
  const file = stl, job = importJob();
  if (!file || !job || job.detail?.busy) return;
  if (opens() || activeTab()?.kind !== 'part-studio' || session()) {
    const why = 'Go to a Part Studio, with no sketch open, to import it.';
    // It was gone from while the triangles were put together, and there's nothing left to press.
    return job.stage === 'detailed' ? toast(why) : failImport(why);
  }
  const name = job.name.replace(/\.[^.]+$/, ''), unit = job.unit ?? 'mm';
  // The time spent choosing isn't the import's.
  updateImport({ stage: 'preparing', ...(job.stage === 'detailed' ? { started: performance.now() } : {}) });
  let made;
  try {
    made = await file.write(name);
  } catch (e) {
    return stopImport ? importStopped() : failImport((e as Error).message);
  }
  leaveStl();
  const { count } = made;
  if (!(await roomFor(name, (made.solids?.length ?? 0) + (made.surfaces?.length ?? 0), `has ${count.faces.toLocaleString('en')} faces`))) return;
  updateImport({ stage: 'translating', translating: performance.now(), solids: count.solids + count.surfaces, mesh: count, off: made.off });
  const before = lastingText(), ids: number[] = [], notes: string[] = [];
  let gapsLeft = false;
  for (const [text, mode, title] of [[made.solids, 'new_body', name], [made.surfaces, 'surface', made.solids ? `${name} (surfaces)` : name]] as const) {
    if (!text) continue;
    const r = await bring(text, title, mode, { stl: { triangles: count.triangles, faces: count.faces, unit, ...(made.off === undefined ? {} : { off: made.off }), ...(mode === 'surface' ? { gaps: count.rims, crossing: count.crossing } : {}) } });
    if (r !== 'stopped' && 'id' in r) { ids.push(r.id); notes.push(...r.notes); continue; }
    // The whole pieces are in already, and stay.
    if (ids.length) { gapsLeft = true; break; }
    if (r === 'stopped') return importStopped();
    if ('failed' in r) return failImport(...r.failed);
    return failImport('No part could be made of this mesh. Its triangles cross or touch each other in ways a solid can’t have.', 'A mesh repair tool can often mend that. Or export the part as STEP, if its program can.');
  }
  finishImport(before, ids, { gapsLeft, leftOut: said(notes, /^left out /) });
}

/**
 * Brings a STEP file in as a feature, each solid a part of its own, as Onshape does. A card shows how it's going, and
 * says why if it doesn't work. A failed import leaves nothing behind in the history.
 */
async function importStep(f: File) {
  const fail = failImport;
  let text: string | null;
  try {
    text = await readText(f, (read) => updateImport({ read }), () => stopImport);
  } catch (e) {
    return fail(`The file couldn't be read from the disk. ${(e as Error).message}`);
  }
  if (text === null) return importStopped();
  if (!text.trim()) return fail('The file is empty.');
  if (!/^\s*ISO-10303-21\s*;/.test(text.slice(0, 400))) {
    return fail('This isn’t a STEP file. A STEP file starts with “ISO-10303-21”, and this one doesn’t.', 'In the program it came from, export it as STEP (AP203, AP214 or AP242).');
  }
  if (/^\s*ISO-10303-28|<\?xml/i.test(text.slice(0, 400))) return fail('This is a STEP XML file, which can’t be read. Only ordinary STEP files can.');
  const solids = (text.match(/MANIFOLD_SOLID_BREP|BREP_WITH_VOIDS/g) ?? []).length;
  const surfaces = (text.match(/SHELL_BASED_SURFACE_MODEL/g) ?? []).length;
  const name = f.name.replace(/\.[^.]+$/, '');
  if (!(await roomFor(name, f.size, `is ${mb(f.size)}`))) return;
  updateImport({ stage: 'translating', read: 1, translating: performance.now(), solids });

  const before = lastingText(), r = await bring(text, name, 'new_body');
  if (r === 'stopped') return importStopped();
  if ('failed' in r) return fail(...r.failed);
  if ('refused' in r) {
    const raw = r.refused.replace(/^(near-degenerate|invalid) input: /i, '');
    const why = tidyError(raw.replace(/^this STEP file can.t be read: /i, '')).replace(/\.?$/, '.');
    if (/imported solid isn.t valid/i.test(raw)) {
      const detail = tidyError(raw.replace(/^.*imported solid isn.t valid:\s*/i, '')).replace(/\.?$/, '.');
      return fail(
        `${solids > 1 ? 'None of the solids in this file are valid' : 'The solid in this file isn’t a valid solid'}, so nothing was imported. The kernel found: ${detail}`,
        'Exporting it again from its own program, with a tighter tolerance, often repairs it.',
      );
    }
    if (/^this STEP file can.t be read/i.test(raw)) {
      return fail(`The file couldn’t be read. It may be damaged, or cut short. The kernel stopped at: ${why.charAt(0).toLowerCase()}${why.slice(1)}`, 'Download it or export it again, and import the new copy.');
    }
    const hint = !solids && !surfaces
      ? 'The file has no solids or surfaces in it. It may hold only a mesh, or drawings.'
      : undefined;
    return fail(raw ? why : 'The kernel didn’t say why.', hint);
  }
  finishImport(before, [r.id], { leftOut: said(r.notes, /^left out /), repaired: said(r.notes, /^repaired /) });
}

export interface Exported { /** By the kernel's names. */ bodies: string[]; /** Every part there is. */ all: boolean; file: string; /** What isn't in it, in words. */ more: string }
/** What of the open Part Studio an export is of: the parts asked for, or else those selected, or else all that are shown. */
export function toExport(only?: string[]): Exported {
  const parts = mesh()?.parts ?? [], looks = partLooks(), chosen = only ?? selectedParts().map((i) => parts[i]?.name).filter(Boolean);
  const label = (name: string) => partLabel(parts, name, looks), hidden = parts.filter((_, i) => hiddenParts().has(i));
  const of = chosen.length ? parts.filter((p) => chosen.includes(p.name)) : parts.filter((p) => !hidden.includes(p));
  if (parts.length && !of.length) throw new Error('Every part is hidden. Show those that are to be in the file, or select them.');
  const plain = label(of[0]?.name ?? '').replace(/[^\p{L}\p{N}_\- ]+/gu, '').trim(), all = of.length === parts.length;
  const more = all ? '' : chosen.length ? (of.length === 1 ? `Only ${label(of[0].name)} is in it.` : `Only the ${of.length} selected parts are in it.`)
    : hidden.length === 1 ? `${label(hidden[0].name)} is hidden, so it isn’t in it.` : `${hidden.length} parts are hidden, so they aren’t in it.`;
  return { bodies: of.map((p) => p.name), all, file: of.length === 1 && !all && plain ? `${safeName()} - ${plain}` : safeName(), more };
}

/** Some of the open Part Studio's parts, where they are: STEP text, or an STL in base64. */
async function someParts(format: 'step' | 'stl', bodies: string[]): Promise<string> {
  const looks = partLooks(), parts = mesh()?.parts ?? [], name = (b: string) => partLabel(parts, b, looks);
  const r = await engine.assembly({
    do: format, name: safeName(), docs: [await wholeText(documentText())],
    parts: bodies.map((body) => ({ doc: 0, body, name: name(body), ...(looks[body]?.color ? { color: looks[body].color } : {}) })),
    uses: bodies.map((body, part) => ({ part, name: name(body), at: { origin: [0, 0, 0], x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] } })),
  });
  if (!r.ok) throw new Error(r.error);
  return r.data!;
}

/** The open Part Studio's parts as STEP, each with the name and color it has here. */
export async function stepText(): Promise<string> {
  const looks = partLooks(), parts = mesh()?.parts ?? [];
  const named = Object.fromEntries(parts.map((p) => [p.name, { name: partLabel(parts, p.name, looks), ...(looks[p.name]?.color ? { color: looks[p.name].color } : {}) }]));
  const r = await engine.assembly({ do: 'studio', name: safeName(), parts: named });
  if (!r.ok) throw new Error(r.error);
  return r.data!;
}

export async function exportStep(only?: string[]) {
  if (lastTime()) return sayOpening();
  try {
    const of = toExport(only);
    await saveBlob(new Blob([of.all ? await stepText() : await someParts('step', of.bodies)], { type: 'application/step' }), `${of.file}.step`, 'STEP file', '.step', of.more);
  } catch (e) {
    toast((e as Error).message, 'error');
  }
}

/** The flat pattern on show, or the only one, as a DXF to cut it from. */
export async function exportFlatDxf() {
  if (lastTime()) return sayOpening();
  const part = shownSheet();
  if (!part?.flat) return toast(part?.error ?? 'There is no sheet metal part to lay flat.', 'error');
  const label = partLabel(mesh()?.parts ?? [], part.body, partLooks()).replace(/[^\p{L}\p{N}_\- ]+/gu, '').trim();
  const name = sheetParts().length > 1 && label ? `${safeName()} - ${label} flat` : `${safeName()} flat`;
  await saveBlob(new Blob([flatDxf(part.flat)], { type: 'image/vnd.dxf' }), `${name}.dxf`, 'DXF file', '.dxf');
}

export async function exportStl(only?: string[]) {
  if (lastTime()) return sayOpening();
  try {
    const of = toExport(only), bytes = of.all ? await engine.stl() : base64Bytes(await someParts('stl', of.bodies));
    if (!bytes.length) return toast('There is no solid to export yet.', 'error');
    await saveBlob(new Blob([bytes as BlobPart], { type: 'model/stl' }), `${of.file}.stl`, 'STL file', '.stl', of.more);
  } catch (e) {
    toast((e as Error).message, 'error');
  }
}

/** A small part built only through the tool layer, the same way an AI would build it. */
export async function loadExample() {
  const sketch = {
    format: 'coreshape-sketch',
    version: 1,
    entities: [
      [[0, 0], [40, 0]], [[40, 0], [40, 8]], [[40, 8], [8, 8]], [[8, 8], [8, 45]], [[8, 45], [0, 45]], [[0, 45], [0, 0]],
    ].map(([start, end], i) => ({ id: i + 1, type: 'line', start, end })),
    constraints: [] as any[],
  };
  const add = (c: any) => sketch.constraints.push({ id: sketch.constraints.length + 1, ...c });
  for (let i = 1; i <= 6; i++) add({ type: 'coincident', a: `${i}.end`, b: `${(i % 6) + 1}.start` });
  add({ type: 'coincident', a: '1.start', b: 'origin' });
  [1, 3, 5].forEach((a) => add({ type: 'horizontal', a: String(a) }));
  [2, 4, 6].forEach((a) => add({ type: 'vertical', a: String(a) }));
  add({ type: 'distance', a: '1', value: 'depth' });
  add({ type: 'distance', a: '2', value: 'wall' });
  add({ type: 'distance', a: '5', value: 'wall' });
  add({ type: 'distance', a: '6', value: 'height' });
  const before = lastingText();
  await mutate('document_new');
  for (const [name, value] of [['width', 60], ['depth', 40], ['height', 45], ['wall', 8], ['hole', 9]]) await mutate('parameter_set', { name, value });
  await mutate('feature_add', { name: 'Section', feature: { type: 'constrained_sketch', plane: { origin: [0, 0, 0], z: [0, -1, 0], x: [1, 0, 0] }, sketch } });
  await mutate('feature_add', { name: 'Body', feature: { type: 'extrude', sketch: 1, start: '-width', length: 'width' } });
  const edges = JSON.parse((await engine.call('edges_list')).text);
  const inner = edges.find((e: any) => {
    const s = new Set(e.name.split('|'));
    return s.size === 2 && s.has('f2:side.3') && s.has('f2:side.4');
  });
  await mutate('feature_add', { name: 'Inner round', feature: { type: 'fillet', edges: inner.select, radius: 6 } });
  await mutate('feature_add', { name: 'Hole positions', feature: { type: 'sketch', regions: [{ outer: { type: 'circle', cx: 26, cy: 'width * 0.25', r: 'hole / 2' } }, { outer: { type: 'circle', cx: 26, cy: 'width * 0.75', r: 'hole / 2' } }] } });
  await mutate('feature_add', { name: 'Holes', feature: { type: 'extrude', sketch: 4, start: -1, length: 'wall + 2', mode: 'remove' } });
  pushUndo(before);
  handles.delete(activeTabId());
}
