import { createEffect, createMemo, createResource, createSignal, For, Index, on, onCleanup, onMount, Show, type JSX } from 'solid-js';
import { loadStudio } from '../assembly/parts';
import { numberOr } from '../store/doc';
import { tabById, tabDocumentText, tabs } from '../store/tabs';
import { toast } from '../store/ui';
import { ContextMenu, type MenuItem } from '../ui/ContextMenu';
import { DialogFrame } from '../ui/DialogFrame';
import { Icon } from '../ui/icons';
import { covered } from '../ui/layout';
import { dot, scale, sub, type V3 } from '../viewport/math';
import { across, breakAxis, isFlat, segmentAt, sheetLines, snapTo, toModel, toSheet, viewAt, viewFrame, type PlacedView, type V2 } from './place';
import { instanceAt } from './extras';
import { wrongDimension, wrongView } from './form';
import {
  leaveWhole, setWholeIn, wholeIn,
  addAuxiliary, addBalloon, addBreak, addDetail, addDimension, addSection, addView, changeDrawing, cornerAt, drawingBusy, drawingData, drawingError, drawingForm,
  exactPlaces, exportDrawing, nextLetter, numberParts, placeBalloon, placePartsList, placeView, removeBreak, removeItem, rendered, SCALES, setDrawingForm, SHEETS, showPartsList, showsHidden, sketchPoints,
  sourceBounds, sourceName, TITLE_FIELDS, VIEW_NAMES, viewName, withoutHidden, type DrawingBalloon, type DrawingDim, type DrawingFormat, type DrawingFormName, type DrawingView, type PlainView,
  type Rendered, type Spot, type TitleField, type ViewBreak,
} from './store';
import { partsToCut, SCREWS } from './uncut';
import './drawing.css';
import { does, keysOf } from '../shortcuts';

type Menu = { x: number; y: number; items: (MenuItem | null)[] };
const keep = (e: KeyboardEvent) => e.stopPropagation();
const TITLE_LABELS: Record<TitleField, string> = { title: 'Title', number: 'Drawing number', part: 'Part', material: 'Material', author: 'Drawn by', date: 'Date', company: 'Company', revision: 'Revision' };
const PLAIN_VIEWS: PlainView[] = ['front', 'top', 'right', 'back', 'bottom', 'left', 'iso'];

/** Whether the drawing is of a Part Studio with sheet metal in it, which can be drawn laid flat. */
const hasSheetMetal = () => { const t = tabById(drawingData()?.source.tab ?? null); return t?.kind === 'part-studio' && /"type":\s*"(sheet_metal|convert)"/.test(tabDocumentText(t.id) ?? ''); };

const VIEW_ICONS: Partial<Record<DrawingView['type'], string>> = { section: 'section-view', iso: 'iso', detail: 'detail-view', auxiliary: 'auxiliary-view' };
const neat = (x: number) => String(Number(x.toFixed(4)));

function viewLabel(v: DrawingView) {
  if (unread(v)) return `${VIEW_NAMES[v.type] ?? 'View'}, can't be read`;
  return viewName(v);
}

/** What a section or a detail goes along with as the model changes, if it's tied to something. */
function follows(v: DrawingView) {
  const s = v.type === 'section' ? v.point : v.type === 'detail' ? v.center : undefined;
  return !s || Array.isArray(s) ? undefined : `${viewLabel(v)} follows ${spotLabel(s).replace(/^[AC](?=[a-z])/, (c) => c.toLowerCase())}`;
}

/** Whether a view or a dimension, from an old file, holds something it can't. It's listed, to be deleted. */
const unread = (v: DrawingView) => !!wrongView(v, drawingData()?.drawing.views ?? []);

/** What a break leaves out, by the model's axis that goes that way across the view. */
function breakLabel(v: DrawingView, i: number) {
  const b = rendered()?.stands.get(v.id)?.breaks?.[i] ?? v.breaks?.[i], along = v.breaks?.[i]?.along;
  if (!along || !Array.isArray(b?.from) || !Array.isArray(b?.to)) return 'Break';
  const { dir, name } = breakAxis(placed().find((x) => x.id === v.id) ?? viewFrame(v, drawingData()?.drawing.views ?? []), along);
  const [from, to] = [dot(b.from, dir), dot(b.to, dir)].sort((x, y) => x - y);
  return `Break, ${name ? `${name} ` : ''}${neat(from)} to ${neat(to)}`;
}

function spotLabel(s: Spot | undefined): string {
  if (!s) return '';
  if (Array.isArray(s)) return `(${s.map((x) => Number(x.toFixed(2))).join(', ')})`;
  if ('face' in s) return `${s.face}${s.instance === undefined ? '' : ` of ${s.instance}`}`;
  if ('edge' in s) return 'an edge';
  if ('faces' in s) return `Corner ${spotLabel(cornerAt(drawingData()?.source, s) ?? s.near)}`.trim();
  const named = sketchPoints(drawingData()?.source).find((p) => p.spot.sketch === s.sketch && p.spot.point === s.point);
  return named?.label ?? `Sketch ${s.sketch} · point ${s.point}`;
}

function dimLabel(d: DrawingDim) {
  if (wrongDimension(d, drawingData()?.drawing.views ?? [])) return `${typeof d.type === 'string' && d.type ? d.type[0].toUpperCase() + d.type.slice(1) : 'Dimension'}, can't be read`;
  const view = drawingData()?.drawing.views.find((v) => v.id === d.view);
  const where = view ? ` · ${viewLabel(view)}` : '';
  if (d.type === 'distance') return `Distance ${spotLabel(d.a)} to ${spotLabel(d.b)}${where}`;
  if (d.type === 'angle') return `Angle ${d.vertex ? `at ${spotLabel(d.vertex)}` : `from ${spotLabel(d.a)} to ${spotLabel(d.b)}`}${where}`;
  if (d.type === 'chamfer') return `Chamfer ${spotLabel(d.a)} to ${spotLabel(d.b)}${where}`;
  if (d.type === 'ordinate') return `Ordinate, ${d.points?.length ?? 0} from ${spotLabel(d.origin)}${where}`;
  const says = rendered()?.dims.get(d.id)?.says;
  if (says) return `${says.replace('<>', String(rendered()?.dims.get(d.id)?.size ?? '\u2026'))}, ${spotLabel(d.near)}${where}`;
  if (d.near && !Array.isArray(d.near) && ('face' in d.near || 'edge' in d.near)) return `${d.type === 'diameter' ? 'Diameter' : 'Radius'} of ${spotLabel(d.near)}${where}`;
  return `${d.type === 'diameter' ? 'Diameter' : 'Radius'} near ${spotLabel(d.near)}${where}`;
}

/** What a balloon says and what it's on: "3 Sun gear · Top". */
function balloonLabel(b: DrawingBalloon) {
  const x = rendered()?.extras.balloons.get(b.id), v = drawingData()?.drawing.views.find((y) => y.id === b.view);
  return `${x ? `${x.item || ''} ${x.name}`.trim() : b.instance}${v ? ` \u00b7 ${viewLabel(v)}` : ''}`;
}
const ofAssembly = () => tabById(drawingData()?.source.tab ?? null)?.kind === 'assembly';

/** A note as the kernel gives it, with the view or dimension called what its list calls it. */
function noteText(n: string) {
  const m = /^(view|dimension|balloon) (\d+): (.*)$/s.exec(n), d = drawingData()?.drawing;
  if (/^parts list: /.test(n)) return n.replace('p', 'P');
  if (!m || !d) return n;
  if (m[1] === 'balloon') { const b = d.balloons?.find((x) => x.id === Number(m[2])); return b ? `Balloon ${balloonLabel(b)}: ${m[3].replace(/\bview (\d+)$/, (all, id) => { const v = d.views.find((x) => x.id === Number(id)); return v ? viewLabel(v) : all; })}` : n; }
  const v = d.views.find((x) => x.id === Number(m[2])), x = d.dimensions.find((y) => y.id === Number(m[2]));
  // What's wrong inside one that can't be read is for Claude and its tools. Here it can only go.
  if (/^it can't be read/.test(m[3]) && (v || x)) return `${v ? viewLabel(v) : dimLabel(x!)}. Delete it from the list.`;
  return v ? `${viewLabel(v)}: ${m[3]}` : x ? `${dimLabel(x)}: ${m[3]}` : n;
}

/** The sidebar of a Drawing tab: what it shows, its sheet, its views and dimensions, and its title block. */
export function DrawingPanels() {
  const d = () => drawingData();
  const [titleOpen, setTitleOpen] = createSignal(false);
  const [menu, setMenu] = createSignal<Menu | null>(null);
  const sources = () => tabs().filter((t) => t.kind === 'part-studio' || t.kind === 'assembly');
  const [parts] = createResource(
    () => { const s = d()?.source; return s && tabById(s.tab)?.kind === 'part-studio' ? { tab: s.tab, text: tabDocumentText(s.tab) } : null; },
    (k) => loadStudio(k.tab, k.text),
  );
  const setSource = async (tab: string, body: string | null) => {
    // The title block names the part by itself. A drawing made before it did has the name written in it.
    const old = await sourceName(d()!.source);
    void changeDrawing((x) => {
      // What's numbered is the old one's parts.
      if (x.source.tab !== tab) { delete x.drawing.balloons; delete x.drawing.parts_list; }
      x.source = { tab, body };
      x.drawing.views = x.drawing.views.map((v) => withoutHidden(v, x.source));
      if (x.drawing.title.part === old) delete x.drawing.title.part;
    }, true);
  };
  const rowMenu = (e: MouseEvent, id: number) => {
    e.preventDefault();
    const placed = d()?.drawing.views.find((v) => v.id === id)?.at, free = d()?.drawing.balloons?.find((b) => b.id === id)?.at;
    setMenu({ x: e.clientX, y: e.clientY, items: [...(ofAssembly() && d()?.drawing.views.find((v) => v.id === id)?.type === 'section' ? [{ label: 'Parts left whole…', command: 'drawing.view.whole', run: () => { setWholeIn(id); setDrawingForm('whole'); } }] : []), ...(placed ? [{ label: 'Put back in the layout', command: 'drawing.view.unplace', run: () => placeView(id, null) }] : []), ...(free ? [{ label: 'Find it a place', command: 'drawing.balloon.unplace', run: () => void placeBalloon(id, null) }] : []), { label: 'Delete', danger: true, run: () => removeItem(id) }] });
  };
  return (
    <Show when={d()}>
      {(data) => (
        <>
          <section class="panel drawing-panel" aria-label="Drawing" data-testid="drawing-panel">
            <h2>Drawing</h2>
            <div class="drawing-fields">
              <label class="drawing-field">
                <span>Source</span>
                <select class="select" data-testid="drawing-source" value={data().source.tab} onChange={(e) => void setSource(e.currentTarget.value, null)}>
                  <Show when={!tabById(data().source.tab)}><option value={data().source.tab} selected>(deleted tab)</option></Show>
                  <For each={sources()}>{(t) => <option value={t.id} selected={t.id === data().source.tab}>{t.name}</option>}</For>
                </select>
              </label>
              <Show when={tabById(data().source.tab)?.kind === 'part-studio'}>
                <label class="drawing-field">
                  <span>Part</span>
                  <select class="select" data-testid="drawing-part" value={data().source.body ?? ''} onChange={(e) => void setSource(data().source.tab, e.currentTarget.value || null)}>
                    <option value="" selected={!data().source.body}>All parts</option>
                    <For each={parts()?.parts ?? []}>{(p) => <option value={p.body} selected={p.body === data().source.body}>{p.label}</option>}</For>
                  </select>
                </label>
              </Show>
              <label class="drawing-field">
                <span>Sheet</span>
                <select class="select" data-testid="drawing-sheet-size" value={data().drawing.sheet} onChange={(e) => { const v = e.currentTarget.value; void changeDrawing((x) => { x.drawing.sheet = v; }); }}>
                  <For each={SHEETS}>{(s) => <option value={s} selected={s === data().drawing.sheet}>{s}</option>}</For>
                </select>
              </label>
              <div class="drawing-field">
                <span>Projection</span>
                <div class="segment" role="radiogroup" aria-label="Projection" data-testid="drawing-projection">
                  <button classList={{ on: data().drawing.projection === 'first_angle' }} role="radio" aria-checked={data().drawing.projection === 'first_angle'} data-tip="First angle, as in Europe: the top view goes below the front" onClick={() => void changeDrawing((x) => { x.drawing.projection = 'first_angle'; })}>First</button>
                  <button classList={{ on: data().drawing.projection === 'third_angle' }} role="radio" aria-checked={data().drawing.projection === 'third_angle'} data-tip="Third angle, as in America: the top view goes above the front" onClick={() => void changeDrawing((x) => { x.drawing.projection = 'third_angle'; })}>Third</button>
                </div>
              </div>
              <div class="drawing-field">
                <span>Language</span>
                <div class="segment" role="radiogroup" aria-label="Language" data-testid="drawing-language">
                  <button classList={{ on: data().drawing.language !== 'de' }} role="radio" aria-checked={data().drawing.language !== 'de'} data-tip="SECTION, and the title block in English" onClick={() => void changeDrawing((x) => { delete x.drawing.language; })}>English</button>
                  <button classList={{ on: data().drawing.language === 'de' }} role="radio" aria-checked={data().drawing.language === 'de'} data-tip="SCHNITT, and the title block in German" onClick={() => void changeDrawing((x) => { x.drawing.language = 'de'; })}>German</button>
                </div>
              </div>
              <label class="drawing-field">
                <span>Scale</span>
                <select class="select" data-testid="drawing-scale" onChange={(e) => { const v = e.currentTarget.value; void changeDrawing((x) => { x.drawing.scale = v ? Number(v) : null; }); }}>
                  <option value="" selected={!data().drawing.scale}>Fit{!data().drawing.scale && rendered() ? ` (${rendered()!.scale})` : ''}</option>
                  <For each={SCALES}>{([label, v]) => <option value={v} selected={data().drawing.scale === v}>{label}</option>}</For>
                </select>
              </label>
              <label class="check">
                <input type="checkbox" data-testid="drawing-auto" checked={data().drawing.auto_dimensions} onChange={(e) => { const v = e.currentTarget.checked; void changeDrawing((x) => { x.drawing.auto_dimensions = v; }); }} />
                Overall sizes and hole diameters
              </label>
            </div>
          </section>
          <section class="panel" aria-label="Views">
            <h2>Views ({data().drawing.views.length})</h2>
            <div class="parts-list" data-testid="drawing-views">
              <For each={data().drawing.views}>
                {(v) => {
                  const hidden = () => showsHidden(v, data().drawing.views);
                  const why = () => rendered()?.stands.get(v.id)?.why;
                  return (
                    <>
                      <div class="feature-row drawing-row" classList={{ loose: !!why() }} data-view={v.id} onContextMenu={(e) => rowMenu(e, v.id)}>
                        <Icon name={why() ? 'warn' : VIEW_ICONS[v.type] ?? 'drawing'} />
                        <span class="feature-name" data-tip={why() ? `${viewLabel(v)}: ${why()}` : follows(v)}>{viewLabel(v)}</span>
                        <Show when={v.type !== 'iso' && v.type !== 'section' && v.type !== 'flat'}>
                          <button class="row-more" classList={{ held: hidden() }} aria-label={`Hidden lines in ${viewLabel(v)}`} aria-pressed={hidden()} data-tip={hidden() ? 'Hide hidden lines' : 'Show hidden lines'} onClick={() => { const show = !hidden(); void changeDrawing((x) => { const w = x.drawing.views.find((y) => y.id === v.id); if (w) w.hidden = show; }); }}><Icon name={hidden() ? 'eye' : 'eye-off'} size={13} /></button>
                        </Show>
                        <button class="row-more" aria-label={`Delete ${viewLabel(v)}`} data-tip="Delete" onClick={() => removeItem(v.id)}><Icon name="minus" size={13} /></button>
                      </div>
                      <For each={unread(v) ? [] : v.breaks ?? []}>
                        {(_, i) => (
                          <div class="feature-row drawing-row drawing-break" data-break={`${v.id}.${i()}`}>
                            <Icon name="break-view" />
                            <span class="feature-name">{breakLabel(v, i())}</span>
                            <button class="row-more" aria-label={`Delete break in ${viewLabel(v)}`} data-tip="Delete" onClick={() => void removeBreak(v.id, i())}><Icon name="minus" size={13} /></button>
                          </div>
                        )}
                      </For>
                    </>
                  );
                }}
              </For>
            </div>
          </section>
          <section class="panel" aria-label="Dimensions">
            <h2>Dimensions ({data().drawing.dimensions.length})</h2>
            <div class="parts-list" data-testid="drawing-dimensions">
              <Show when={!data().drawing.dimensions.length}><p class="panel-empty">{data().drawing.auto_dimensions ? 'Only the automatic ones. ' : ''}Add one with Dimension below the sheet.</p></Show>
              <For each={data().drawing.dimensions}>
                {(m) => {
                  // A corner is called by where it is, which is known once the parts are read.
                  const label = () => (parts(), dimLabel(m));
                  const why = () => { const s = rendered()?.dims.get(m.id); return s?.wrong || s?.off ? s.why : s?.doubt ?? s?.why; };
                  return (
                    <div class="feature-row drawing-row" classList={{ loose: !!why() }} data-dimension={m.id} onContextMenu={(e) => rowMenu(e, m.id)}>
                      <Icon name={why() ? 'warn' : 'dimension'} />
                      <span class="feature-name" data-tip={why() ? `${label()}: ${why()}` : label()}>{m.text ? m.text.replace('<>', '…') : label()}</span>
                      <button class="row-more" aria-label="Delete dimension" data-tip="Delete" onClick={() => removeItem(m.id)}><Icon name="minus" size={13} /></button>
                    </div>
                  );
                }}
              </For>
            </div>
          </section>
          <Show when={ofAssembly()}>
            <section class="panel" aria-label="Parts list and balloons">
              <h2>Balloons ({data().drawing.balloons?.length ?? 0})</h2>
              <div class="drawing-fields">
                <label class="check">
                  <input type="checkbox" data-testid="drawing-parts-list" checked={!!data().drawing.parts_list} onChange={(e) => void showPartsList(e.currentTarget.checked)} />
                  Parts list on the sheet
                </label>
              </div>
              <div class="parts-list" data-testid="drawing-balloons">
                <Show when={!data().drawing.balloons?.length}><p class="panel-empty">Number the parts with Balloons below the sheet.</p></Show>
                <For each={data().drawing.balloons ?? []}>
                  {(b) => {
                    const why = () => rendered()?.extras.balloons.get(b.id)?.why;
                    return (
                      <div class="feature-row drawing-row" classList={{ loose: !!why() }} data-balloon={b.id} onContextMenu={(e) => rowMenu(e, b.id)}>
                        <Icon name={why() ? 'warn' : 'balloon'} />
                        <span class="feature-name" data-tip={why() ? `${balloonLabel(b)}: ${why()}` : balloonLabel(b)}>{balloonLabel(b)}</span>
                        <button class="row-more" aria-label="Delete balloon" data-tip="Delete" onClick={() => removeItem(b.id)}><Icon name="minus" size={13} /></button>
                      </div>
                    );
                  }}
                </For>
              </div>
            </section>
          </Show>
          <section class="panel" aria-label="Title block">
            <h2>
              Title block
              <span class="panel-tools"><button class="mini" aria-label={titleOpen() ? 'Hide title block' : 'Edit title block'} data-testid="drawing-title-toggle" onClick={() => setTitleOpen(!titleOpen())}><Icon name="caret" size={13} /></button></span>
            </h2>
            <Show when={titleOpen()}>
              <div class="drawing-fields">
                <For each={TITLE_FIELDS}>
                  {(k) => (
                    <label class="drawing-field">
                      <span>{TITLE_LABELS[k]}</span>
                      <input class="drawing-input" data-title-field={k} placeholder={rendered()?.filled[k]} value={data().drawing.title[k] ?? ''} onKeyDown={(e) => { keep(e); if (e.key === 'Enter') e.currentTarget.blur(); }} onChange={(e) => { const v = e.currentTarget.value.trim(); void changeDrawing((x) => { if (v) x.drawing.title[k] = v; else delete x.drawing.title[k]; }); }} />
                    </label>
                  )}
                </For>
              </div>
            </Show>
          </section>
          <Show when={menu()}>{(m) => <ContextMenu {...m()} close={() => setMenu(null)} />}</Show>
        </>
      )}
    </Show>
  );
}

/** The drawing's tools, in the tool bar. */
export function DrawingTools() {
  const [menu, setMenu] = createSignal<Menu | null>(null);
  const open = (e: MouseEvent, items: (MenuItem | null)[]) => {
    const b = (e.currentTarget as HTMLElement).getBoundingClientRect();
    // Upward, as the tools are at the bottom of the window.
    setMenu({ x: b.left, y: b.top - 16 - 24 * items.length, items });
  };
  const views = (e: MouseEvent) => open(e, [...PLAIN_VIEWS, ...(hasSheetMetal() ? ['flat' as const] : [])].map((t) => ({ label: t === 'flat' ? VIEW_NAMES.flat : `${VIEW_NAMES[t]} view`, command: `drawing.view.${t}`, run: () => void addView(t) })));
  const exports = (e: MouseEvent) => open(e, (['pdf', 'svg', 'dxf', 'png'] as DrawingFormat[]).map((f) => ({ label: `Export ${f.toUpperCase()}`, command: `drawing.export.${f}`, run: () => void exportDrawing(f) })));
  const form = (name: DrawingFormName, label: string, icon: string) => (
    <button class="tool" classList={{ on: drawingForm() === name }} aria-label={label} data-tip={label} data-keys={keysOf(`drawing.${name}`)} data-testid={`drawing-${name}`} onClick={() => toggleForm(name)}><Icon name={icon} /></button>
  );
  return (
    <div class="tools" role="toolbar" aria-label="Drawing sheet tools">
      <div class="tool-group">
        <button class="tool" aria-label="Insert view" aria-haspopup="menu" data-tip="Insert view" data-testid="drawing-insert-view" onClick={views}><Icon name="insert" /></button>
        {form('section', 'Section view', 'section-view')}
        {form('detail', 'Detail view', 'detail-view')}
        {form('auxiliary', 'Auxiliary view', 'auxiliary-view')}
        {form('break', 'Break view', 'break-view')}
        {form('dimension', 'Dimension', 'dimension')}
        <Show when={ofAssembly()}>
          {form('balloon', 'Balloons', 'balloon')}
          <button class="tool" classList={{ on: !!drawingData()?.drawing.parts_list }} aria-label="Parts list" aria-pressed={!!drawingData()?.drawing.parts_list} data-tip="Parts list on the sheet" data-keys={keysOf('drawing.list')} data-testid="drawing-list" onClick={() => void showPartsList(!drawingData()?.drawing.parts_list)}><Icon name="parts-list" /></button>
        </Show>
      </div>
      <div class="tool-group">
        <button class="tool" aria-label="Export" aria-haspopup="menu" data-tip="Export" data-testid="drawing-export" onClick={exports}><Icon name="download" /></button>
        <button class="tool" aria-label="Fit sheet" data-tip="Fit sheet" data-keys={keysOf('drawing.fit') ?? 'Double-click'} onClick={() => fitSheet()}><Icon name="fit" /></button>
      </div>
      <Show when={menu()}>{(m) => <ContextMenu {...m()} close={() => setMenu(null)} />}</Show>
    </div>
  );
}

/** Fits the sheet on show, for the button among the drawing's tools. */
let fitSheet = () => {};

const toggleForm = (name: DrawingFormName) => setDrawingForm(drawingForm() === name ? null : name);
Object.assign(does, {
  ...Object.fromEntries((['section', 'detail', 'auxiliary', 'break', 'dimension'] as DrawingFormName[]).map((name) => [`drawing.${name}`, () => toggleForm(name)])),
  'drawing.balloon': () => { if (ofAssembly()) toggleForm('balloon'); },
  'drawing.list': () => { if (ofAssembly()) void showPartsList(!drawingData()?.drawing.parts_list); },
  'drawing.fit': () => fitSheet(),
  'drawing.export.pdf': () => void exportDrawing('pdf'),
});

/** A place picked on the sheet: the view it's in, the model point there, and that point by name if it has one. */
interface Picked { view: PlacedView; at: V3; spot: Spot; line?: [V3, V3] }
/** What the next click on the sheet is for: the form's field that waits for it, and whether that takes an edge. */
interface Picking { field: string; edge?: boolean; take: (p: Picked) => void; /** For a part, only the view and where in it. */ part?: (v: PlacedView, at: V2) => void }
const [picking, setPicking] = createSignal<Picking | null>(null);
/** Where the views are, or none while the engine doesn't say. */
const placed = () => rendered()?.views ?? [];
/** The views that aren't of the flat pattern, whose places aren't the model's. */
const bent = (views: DrawingView[]) => views.filter((v) => !isFlat(v, drawingData()?.drawing.views ?? []));
const viewById = (id: number) => drawingData()?.drawing.views.find((v) => v.id === id);

/** Gets a field its value from a click on the sheet. */
function PickButton(props: { field: string; edge?: boolean; take: (p: Picked) => void }) {
  const on = () => picking()?.field === props.field;
  return (
    <Show when={placed().length}>
      <button class="field-flip drawing-pick" classList={{ on: on() }} aria-label="Pick on the sheet" aria-pressed={on()} data-tip={props.edge ? 'Pick an edge on the sheet' : 'Pick on the sheet'} data-testid={`${props.field}-pick`} onClick={() => setPicking(on() ? null : { field: props.field, edge: props.edge, take: props.take })}><Icon name="point" size={14} /></button>
    </Show>
  );
}

/**
 * The sheet, over the 3D view: zoom with the wheel, drag to move it, double-click to fit. A view drags to its own place,
 * and while a form waits for a place, a click gives it one.
 */
export function DrawingSheet() {
  let el!: HTMLDivElement;
  const [zoom, setZoom] = createSignal(0);
  const [pan, setPan] = createSignal<[number, number]>([0, 0]);
  const fit = () => {
    const r = rendered();
    if (!r || !el) return;
    // The sheet fits in what the panels leave free.
    const [left, top, right, tools] = covered();
    // And above the readout, which would otherwise lie across the title block.
    const bottom = Math.max(tools, innerHeight - (document.querySelector('.readout')?.getBoundingClientRect().top ?? innerHeight));
    const w = el.clientWidth - left - right, h = el.clientHeight - top - bottom;
    const z = Math.min((w - 24) / r.width, (h - 24) / r.height);
    setZoom(Math.max(z, 0.05));
    setPan([left + (w - r.width * z) / 2, top + (h - r.height * z) / 2]);
  };
  fitSheet = fit;
  // Fits when a sheet first shows, and when its size changes.
  let fitted = '';
  createEffect(() => {
    const r = rendered();
    const key = r ? `${r.width}x${r.height}` : '';
    if (r && key !== fitted) {
      fitted = key;
      queueMicrotask(fit);
    }
  });
  onMount(() => {
    const ro = new ResizeObserver(() => { if (fitted) fit(); });
    ro.observe(el);
    onCleanup(() => ro.disconnect());
  });
  const wheel = (e: WheelEvent) => {
    e.preventDefault();
    const b = el.getBoundingClientRect();
    const x = e.clientX - b.left, y = e.clientY - b.top;
    const z0 = zoom(), z = Math.min(Math.max(z0 * Math.exp(-e.deltaY * 0.0015), 0.05), 40);
    const [px, py] = pan();
    setPan([x - ((x - px) * z) / z0, y - ((y - py) * z) / z0]);
    setZoom(z);
  };
  /** The place on the sheet under the mouse, in millimetres from its bottom left. */
  const sheetAt = (e: MouseEvent): V2 => {
    const b = el.getBoundingClientRect(), [px, py] = pan();
    return [(e.clientX - b.left - px) / zoom(), (rendered()?.height ?? 0) - (e.clientY - b.top - py) / zoom()];
  };
  /** How far 10 pixels are on the sheet: as near as a click has to be. */
  const reach = () => 10 / zoom();
  // The sheet's lines are only read out for picking, as a large model's are many.
  const isPicking = createMemo(() => !!picking());
  const lines = createMemo(() => { const r = rendered(); return isPicking() && r ? sheetLines(r.svg, r.height) : null; });
  let exact: { of: Rendered; places: ReturnType<typeof exactPlaces> } | null = null;
  const exactly = () => {
    const r = rendered()!;
    if (exact?.of !== r) exact = { of: r, places: exactPlaces(drawingData()!.source).catch(() => []) };
    return exact.places;
  };
  /** The corner or center that shows at a place, the nearest to you, and of those one with a name. */
  const known = async (v: PlacedView, at: V2) => {
    let best: { at: V3; spot: Spot } | null = null, rank = -Infinity;
    // What's on the flat pattern is elsewhere on the model.
    const flat = isFlat(viewById(v.id), drawingData()?.drawing.views ?? []);
    for (const p of flat ? rendered()!.flat.map((q) => ({ at: q, spot: q as Spot })) : await exactly()) {
      const q = toSheet(v, p.at);
      if (Math.hypot(q[0] - at[0], q[1] - at[1]) > 5e-3) continue;
      const mine = dot(p.at, v.toward) + (Array.isArray(p.spot) ? -1e9 : 0);
      if (mine > rank) { best = p; rank = mine; }
    }
    return best;
  };
  /** The places on the sheet of points that don't follow the model. */
  const fixed = createMemo(() => (drawingData()?.drawing.dimensions ?? []).flatMap((d) => {
    const v = placed().find((x) => x.id === d.view), s = rendered()?.dims.get(d.id);
    return v && s?.at && !s.off ? s.at.map((p) => toSheet(v, p)) : [];
  }));
  /** What wasn't drawn, and what's drawn and doubtful. */
  const said = () => [...(rendered()?.notes ?? []), ...(rendered()?.doubts ?? [])];
  const [hover, setHover] = createSignal<{ view: Pick<PlacedView, 'box'>; mark?: V2; line?: [V2, V2] } | null>(null);
  const [moving, setMoving] = createSignal<{ view: PlacedView; at: V2; lined: [boolean, boolean] } | null>(null);
  createEffect(() => { rendered(); picking(); setHover(null); });
  const point = (e: PointerEvent) => {
    if (e.buttons || drawingBusy()) return;
    const at = sheetAt(e), v = viewAt(placed(), at, isPicking() ? reach() : 3), l = lines();
    if (!isPicking()) { const t = thingAt(at); if (t) return setHover({ view: t }); }
    if (!v) return setHover(null);
    if (!l) return setHover({ view: v });
    if (picking()!.part) return setHover({ view: v });
    if (picking()!.edge) return setHover({ view: v, line: segmentAt(l, v, at, reach())?.line });
    setHover({ view: v, mark: snapTo(l, v, at, reach())?.at });
  };
  const pick = async (at: V2) => {
    const p = picking(), l = lines(), v = viewAt(placed(), at, reach());
    if (!p || !l || !v || drawingBusy()) return;
    if (p.part) return p.part(v, at);
    const model = async (q: V2) => (await known(v, q)) ?? (() => { const m = toModel(v, q)?.map((x) => Number(neat(x))) as V3 | undefined; return m && { at: m, spot: m as Spot }; })();
    let got: Picked | undefined;
    if (p.edge) {
      const line = segmentAt(l, v, at, reach())?.line;
      if (!line) return void toast('Click a straight edge.');
      const a = await model(line[0]), b = await model(line[1]);
      if (a && b) got = { view: v, ...a, line: [a.at, b.at] };
    } else {
      const near = snapTo(l, v, at, reach());
      const m = await model(near?.at ?? at);
      if (m) got = { view: v, ...m };
    }
    // The form may have closed, or gone on to another field, while the places were read.
    if (picking() !== p) return;
    if (!got) return void toast('That place is in what the view\'s break leaves out.');
    p.take(got);
  };
  /** Follows the mouse until it's let go, and says whether it went anywhere. */
  const track = (e: PointerEvent, move: (dx: number, dy: number) => void, done: (moved: boolean) => void) => {
    el.setPointerCapture(e.pointerId);
    const [x0, y0] = [e.clientX, e.clientY];
    let moved = false;
    const onMove = (ev: PointerEvent) => {
      moved ||= Math.hypot(ev.clientX - x0, ev.clientY - y0) > 3;
      if (moved) move(ev.clientX - x0, ev.clientY - y0);
    };
    const end = (ev: PointerEvent) => {
      el.removeEventListener('pointermove', onMove);
      el.removeEventListener('pointerup', end);
      el.removeEventListener('pointercancel', end);
      done(moved && ev.type === 'pointerup');
    };
    el.addEventListener('pointermove', onMove);
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
  };
  /** The parts list or a balloon at a place, with its box and what puts it elsewhere. */
  const thingAt = (at: V2) => {
    const x = rendered()?.extras;
    if (!x) return null;
    for (const [id, b] of x.balloons) {
      const v = b.at && placed().find((y) => y.id === drawingData()?.drawing.balloons?.find((z) => z.id === id)?.view);
      if (b.at && v && Math.hypot(b.at[0] - at[0], b.at[1] - at[1]) < b.radius + 1) {
        const [cx, cy] = b.at, r = b.radius;
        return { box: [[cx - r, cy - r], [cx + r, cy + r]] as [V2, V2], put: (d: V2) => placeBalloon(id, [cx + d[0] - v.at[0], cy + d[1] - v.at[1]]) };
      }
    }
    if (!x.list.some((b) => at[0] > b[0][0] && at[0] < b[2][0] && at[1] > b[0][1] && at[1] < b[2][1])) return null;
    const all = x.list.flat(), [xs, ys] = [0, 1].map((k) => all.map((p) => p[k])), left = Math.min(...xs), top = Math.max(...ys);
    return { box: [[left, Math.min(...ys)], [Math.max(...xs), top]] as [V2, V2], put: (d: V2) => placePartsList([left + d[0], top + d[1]]) };
  };
  const [carried, setCarried] = createSignal<{ box: [V2, V2]; by: V2 } | null>(null);
  const down = (e: PointerEvent) => {
    // The problem and the notes over the sheet aren't part of it.
    if ((e.target as HTMLElement).closest('.drawing-problem, .drawing-notes')) return;
    e.preventDefault();
    const at = sheetAt(e), free = e.button === 0 && !isPicking() && !drawingBusy(), thing = free ? thingAt(at) : null, view = free ? viewAt(placed(), at) : null;
    if (thing) {
      const sheet = rendered()!, by = (dx: number, dy: number): V2 => [dx / zoom(), -dy / zoom()];
      track(e, (dx, dy) => setCarried({ box: thing.box, by: by(dx, dy) }), (moved) => {
        const c = carried();
        setCarried(null);
        if (moved && c && rendered() === sheet) void thing.put(c.by);
      });
      return;
    }
    if (view) {
      const sheet = rendered()!;
      const others = placed().filter((v) => v.id !== view.id);
      track(e, (dx, dy) => {
        const to: V2 = [Math.min(Math.max(view.at[0] + dx / zoom(), 0), sheet.width), Math.min(Math.max(view.at[1] - dy / zoom(), 0), sheet.height)];
        // It catches in line with another view, as projected views should be.
        const near = [0, 1].map((k) => others.map((v) => v.at[k]).filter((x) => Math.abs(x - to[k]) < 6 / zoom()).sort((a, b) => Math.abs(a - to[k]) - Math.abs(b - to[k]))[0]);
        setMoving({ view, at: [near[0] ?? to[0], near[1] ?? to[1]], lined: [near[0] !== undefined, near[1] !== undefined] });
      }, (moved) => {
        const m = moving();
        setMoving(null);
        if (moved && m && rendered() === sheet) void placeView(view.id, m.at);
      });
      return;
    }
    const [p0, q0] = pan();
    el.classList.add('panning');
    track(e, (dx, dy) => setPan([p0 + dx, q0 + dy]), (moved) => {
      el.classList.remove('panning');
      if (!moved && e.button === 0 && isPicking()) void pick(at);
    });
  };
  const outline = (v: Pick<PlacedView, 'box'>, [dx, dy]: V2 = [0, 0]) => {
    const [lo, hi] = v.box, h = rendered()!.height;
    return { x: lo[0] - 2 + dx, y: h - hi[1] - 2 - dy, width: hi[0] - lo[0] + 4, height: hi[1] - lo[1] + 4 };
  };
  const style = (r: Rendered) => ({ left: `${pan()[0]}px`, top: `${pan()[1]}px`, width: `${r.width * zoom()}px`, height: `${r.height * zoom()}px` });
  return (
    <div class="drawing-stage" classList={{ picking: isPicking(), 'over-view': !isPicking() && !!hover() }} ref={el} data-testid="drawing-stage" onWheel={wheel} onPointerDown={down} onPointerMove={point} onPointerLeave={() => setHover(null)} onDblClick={() => { if (!isPicking()) fit(); }} onContextMenu={(e) => e.preventDefault()}>
      <Show when={rendered()}>
        {(r) => (
          <>
            <img
              class="drawing-sheet"
              classList={{ stale: drawingBusy() }}
              src={r().url}
              alt="Drawing sheet"
              draggable={false}
              data-testid="drawing-sheet"
              data-scale={r().scale}
              style={style(r())}
            />
            <svg class="drawing-marks" viewBox={`0 0 ${r().width} ${r().height}`} style={style(r())} aria-hidden="true">
              <For each={fixed()}>{([x, y]) => <rect class="fixed" data-testid="drawing-fixed" x={x - 3 / zoom()} y={r().height - y - 3 / zoom()} width={6 / zoom()} height={6 / zoom()} />}</For>
              <Show when={!moving() && hover()}>
                {(h) => (
                  <>
                    <rect class="around" {...outline(h().view)} />
                    <Show when={h().mark}>{(m) => <rect class="snap" x={m()[0] - 4 / zoom()} y={r().height - m()[1] - 4 / zoom()} width={8 / zoom()} height={8 / zoom()} />}</Show>
                    <Show when={h().line}>{(l) => <line class="snap" x1={l()[0][0]} y1={r().height - l()[0][1]} x2={l()[1][0]} y2={r().height - l()[1][1]} />}</Show>
                  </>
                )}
              </Show>
              <Show when={carried()}>{(c) => <rect class="moving" data-testid="drawing-carried" {...outline(c(), c().by)} />}</Show>
              <Show when={moving()}>
                {(m) => (
                  <>
                    <rect class="moving" data-testid="drawing-moving" {...outline(m().view, [m().at[0] - m().view.at[0], m().at[1] - m().view.at[1]])} />
                    <Show when={m().lined[0]}><line class="lined" x1={m().at[0]} x2={m().at[0]} y1={0} y2={r().height} /></Show>
                    <Show when={m().lined[1]}><line class="lined" y1={r().height - m().at[1]} y2={r().height - m().at[1]} x1={0} x2={r().width} /></Show>
                  </>
                )}
              </Show>
            </svg>
          </>
        )}
      </Show>
      <Show when={drawingError()}>{(why) => <div class="drawing-problem" role="alert" data-testid="drawing-error">{why()}</div>}</Show>
      <Show when={!drawingError() && said().length}>
        <div class="drawing-notes" data-testid="drawing-notes">
          <For each={said()}>{(n) => <p><Icon name="warn" size={13} /> {noteText(n)}</p>}</For>
        </div>
      </Show>
      <Show when={drawingBusy() && !rendered()}><div class="drawing-wait">Drawing…</div></Show>
    </div>
  );
}

/** The forms for the views that need more than a name, breaks and dimensions. They sit with the app's other dialogs. */
export function DrawingForms() {
  const escape = (e: KeyboardEvent) => {
    if (!drawingForm()) return;
    if (e.key === 'Escape') setDrawingForm(null);
    if (e.key === 'Enter' && !(e.target as HTMLElement).closest?.('button, a, select')) document.querySelector<HTMLElement>('.dock .dialog-action.ok')?.click();
  };
  onMount(() => window.addEventListener('keydown', escape));
  onCleanup(() => window.removeEventListener('keydown', escape));
  // What's waiting for a click is the form's that asked.
  createEffect(() => { drawingForm(); setPicking(null); });
  return (
    <>
      <Show when={drawingForm() === 'section'}><SectionForm /></Show>
      <Show when={drawingForm() === 'detail'}><DetailForm /></Show>
      <Show when={drawingForm() === 'auxiliary'}><AuxiliaryForm /></Show>
      <Show when={drawingForm() === 'break'}><BreakForm /></Show>
      <Show when={drawingForm() === 'dimension'}><DimensionForm /></Show>
      <Show when={drawingForm() === 'balloon' && ofAssembly()}><BalloonForm /></Show>
      <Show when={drawingForm() === 'whole' && ofAssembly()}><WholeForm /></Show>
    </>
  );
}

const AXES = { front: { label: 'Front', normal: [0, -1, 0] as V3, k: 1 }, top: { label: 'Top', normal: [0, 0, 1] as V3, k: 2 }, right: { label: 'Right', normal: [1, 0, 0] as V3, k: 0 } };
type Axis = keyof typeof AXES;

/** A section: parallel to one of the three planes, at a distance along its normal, cut away on one side. */
function SectionForm() {
  const [axis, setAxis] = createSignal<Axis>('front');
  const [offset, setOffset] = createSignal('0');
  const [flip, setFlip] = createSignal(false);
  const [letter, setLetter] = createSignal(nextLetter(drawingData()));
  const [bounds] = createResource(() => drawingData()?.source, sourceBounds);
  // Through the middle of the part, until a place is typed.
  let typed = false;
  /** What was clicked, until something else is typed. */
  let picked: V3 | null = null;
  createEffect(() => {
    const b = bounds(), k = AXES[axis()].k;
    if (b && !typed) setOffset(String(Number(((b.min[k] + b.max[k]) / 2).toFixed(3))));
  });
  const add = async () => {
    const v = Number(numberOr(offset()));
    if (!Number.isFinite(v)) return;
    const a = AXES[axis()];
    const point: V3 = [0, 0, 0];
    point[a.k] = v;
    const through = picked ?? point;
    const normal = a.normal.map((x) => (flip() ? -x : x) || 0) as V3;
    if (await addSection(through, normal, letter().trim().toUpperCase() || 'A')) setDrawingForm(null);
  };
  const take = (p: Picked) => {
    const { k, label, normal } = AXES[axis()];
    if (Math.abs(dot(p.view.toward, normal)) > 1e-6) return void toast(`Pick it in a view that sees a section parallel to ${label} edge on.`);
    typed = true;
    picked = p.at;
    setOffset(neat(p.at[k]));
    setPicking(null);
  };
  return (
    <DialogFrame
      label="Section view"
      testid="section-form"
      icon="section-view"
      title="Section view"
      actions={
        <>
          <button class="dialog-action ok" aria-label="Add section" data-tip="Add section" data-keys="Enter" data-testid="section-ok" onClick={() => void add()}><Icon name="check" /></button>
          <button class="dialog-action" aria-label="Cancel" data-tip="Cancel" data-keys="Esc" onClick={() => setDrawingForm(null)}><Icon name="close" /></button>
        </>
      }
    >
      <div class="field">
        <span class="field-label">Parallel to</span>
        <div class="segment" role="radiogroup" aria-label="Section plane">
          <For each={Object.keys(AXES) as Axis[]}>{(k) => <button classList={{ on: axis() === k }} role="radio" aria-checked={axis() === k} data-section-axis={k} onClick={() => { typed = false; picked = null; setAxis(k); }}>{AXES[k].label}</button>}</For>
        </div>
      </div>
      <label class="field">
        <span class="field-label">At</span>
        <span class="field-control">
          <span class="field-input"><input data-testid="section-offset" value={offset()} onInput={(e) => { typed = true; picked = null; setOffset(e.currentTarget.value); }} onKeyDown={formKey(() => void add())} /></span>
          <button class="field-flip" classList={{ on: flip() }} aria-label="Look from the other side" data-tip="Look from the other side" aria-pressed={flip()} data-testid="section-flip" onClick={() => setFlip(!flip())}><Icon name="flip" size={14} /></button>
          <PickButton field="section-offset" take={take} />
        </span>
      </label>
      <label class="field">
        <span class="field-label">Letter</span>
        <span class="field-input"><input data-testid="section-letter" value={letter()} maxLength={2} onInput={(e) => setLetter(e.currentTarget.value)} onKeyDown={formKey(() => void add())} /></span>
      </label>
      <p class="field-hint">Cuts the part {AXES[axis()].label === 'Top' ? 'level' : 'upright'} at that distance along the {['x', 'y', 'z'][AXES[axis()].k]} axis, and looks at what's left from the side taken away. Through the middle of a hole or an edge, or a corner, it goes along with that.</p>
    </DialogFrame>
  );
}

/** Keys typed into a form's field stay there, but for Enter, which adds what it's for, and Esc, which closes it. */
const formKey = (enter?: () => void) => (e: KeyboardEvent) => {
  keep(e);
  if (e.key === 'Enter') enter?.();
  if (e.key === 'Escape') setDrawingForm(null);
};

function ToolForm(props: { label: string; testid: string; icon: string; ready: boolean; add: () => void; children: JSX.Element }) {
  return (
    <DialogFrame
      label={props.label}
      testid={`${props.testid}-form`}
      icon={props.icon}
      title={props.label}
      actions={
        <>
          <button class="dialog-action ok" disabled={!props.ready} aria-label={`Add ${props.label.toLowerCase()}`} data-tip={`Add ${props.label.toLowerCase()}`} data-keys="Enter" data-testid={`${props.testid}-ok`} onClick={() => props.add()}><Icon name="check" /></button>
          <button class="dialog-action" aria-label="Cancel" data-tip="Cancel" data-keys="Esc" onClick={() => setDrawingForm(null)}><Icon name="close" /></button>
        </>
      }
    >
      {props.children}
    </DialogFrame>
  );
}

function TextField(props: { label: string; value: string; set: (v: string) => void; testid: string; enter: () => void; unit?: string; placeholder?: string; short?: boolean; children?: JSX.Element }) {
  return (
    <label class="field">
      <span class="field-label">{props.label}</span>
      <span class="field-control">
        <span class="field-input"><input data-testid={props.testid} value={props.value} placeholder={props.placeholder} maxLength={props.short ? 2 : undefined} onInput={(e) => props.set(e.currentTarget.value)} onKeyDown={formKey(props.enter)} /><Show when={props.unit}><span class="unit">{props.unit}</span></Show></span>
        {props.children}
      </span>
    </label>
  );
}

function ViewField(props: { label: string; views: DrawingView[]; value: number; set: (id: number) => void; testid: string }) {
  return (
    <label class="field">
      <span class="field-label">{props.label}</span>
      <select class="select" data-testid={props.testid} onChange={(e) => props.set(Number(e.currentTarget.value))}>
        <For each={props.views}>{(v) => <option value={v.id} selected={v.id === props.value}>{viewLabel(v)}</option>}</For>
      </select>
    </label>
  );
}

/** A number typed in, or null. An empty field is no number, which Number() would make 0. */
const typedNumber = (s: string) => { const v = numberOr(s); return typeof v === 'number' ? v : null; };
const typedPoint = (s: string) => {
  const n = s.split(/[\s,;]+/).filter(Boolean).map(Number);
  return n.length === 3 && n.every(Number.isFinite) ? (n as V3) : null;
};
const letterOf = (s: string) => s.trim().toUpperCase() || nextLetter(drawingData());

/** A detail: what's within a circle on another view, larger. */
function DetailForm() {
  const views = () => drawingData()?.drawing.views ?? [];
  const [of, setOf] = createSignal(views()[0]?.id ?? 0);
  const [center, setCenter] = createSignal('');
  const [radius, setRadius] = createSignal('');
  const [size, setSize] = createSignal('');
  const [letter, setLetter] = createSignal(nextLetter(drawingData()));
  const [bounds] = createResource(() => drawingData()?.source, sourceBounds);
  // Round the middle of the part, an eighth of its size, until something is typed or picked.
  createEffect(() => {
    const b = bounds();
    if (!b) return;
    if (!center()) setCenter(b.min.map((x, k) => neat((x + b.max[k]) / 2)).join(', '));
    if (!radius()) setRadius(String(Number((Math.hypot(...sub(b.max, b.min)) / 8).toPrecision(2))));
  });
  const ready = () => !!typedPoint(center()) && (typedNumber(radius()) ?? 0) > 0 && (!size().trim() || (typedNumber(size()) ?? 0) > 0);
  const add = async () => {
    if (ready() && await addDetail(of(), typedPoint(center())!, typedNumber(radius())!, letterOf(letter()), typedNumber(size()) ?? undefined)) setDrawingForm(null);
  };
  const take = (p: Picked) => { setOf(p.view.id); setCenter(p.at.map(neat).join(', ')); setPicking(null); };
  return (
    <ToolForm label="Detail view" testid="detail" icon="detail-view" ready={ready()} add={() => void add()}>
      <ViewField label="Of" views={views()} value={of()} set={setOf} testid="detail-of" />
      <TextField label="Center" value={center()} set={setCenter} testid="detail-center" enter={() => void add()} placeholder="x, y, z"><PickButton field="detail-center" take={take} /></TextField>
      <TextField label="Radius" value={radius()} set={setRadius} testid="detail-radius" enter={() => void add()} unit="mm" />
      <TextField label="Scale" value={size()} set={setSize} testid="detail-scale" enter={() => void add()} placeholder="Twice the view's" unit="× sheet" />
      <TextField label="Letter" value={letter()} set={setLetter} testid="detail-letter" enter={() => void add()} short />
      <p class="field-hint">Draws what's within that circle again, larger. The center and radius are in the model's millimetres.</p>
    </ToolForm>
  );
}

/** An auxiliary view: the part seen from a direction across another view, given by its angle there. */
function AuxiliaryForm() {
  const views = () => bent(drawingData()?.drawing.views ?? []);
  const [of, setOf] = createSignal((views().find((v) => v.type !== 'iso') ?? views()[0])?.id ?? 0);
  const [angle, setAngle] = createSignal('45');
  const [letter, setLetter] = createSignal(nextLetter(drawingData()));
  const add = async () => {
    const a = typedNumber(angle());
    if (a !== null && await addAuxiliary(of(), across(viewFrame(viewById(of()), views()), a), letterOf(letter()))) setDrawingForm(null);
  };
  // Square to the edge, from the side away from the view's middle.
  const take = ({ view, line }: Picked) => {
    const [a, b] = line!, d = sub(b, a), m = sub(scale([a[0] + b[0], a[1] + b[1], a[2] + b[2]], 0.5), view.center);
    let [x, y] = [-dot(d, view.up), dot(d, view.right)];
    if (x * dot(m, view.right) + y * dot(m, view.up) < 0) [x, y] = [-x, -y];
    setOf(view.id);
    setAngle(String(Number(((Math.atan2(y, x) * 180) / Math.PI).toFixed(8))));
    setPicking(null);
  };
  return (
    <ToolForm label="Auxiliary view" testid="auxiliary" icon="auxiliary-view" ready={typedNumber(angle()) !== null} add={() => void add()}>
      <ViewField label="Of" views={views()} value={of()} set={setOf} testid="auxiliary-of" />
      <TextField label="Seen from" value={angle()} set={setAngle} testid="auxiliary-angle" enter={() => void add()} unit="°">
        <button class="field-flip" aria-label="Look from the other side" data-tip="Look from the other side" data-testid="auxiliary-flip" onClick={() => { const a = typedNumber(angle()); if (a !== null) setAngle(neat(a > 0 ? a - 180 : a + 180)); }}><Icon name="flip" size={14} /></button>
        <PickButton field="auxiliary-angle" edge take={take} />
      </TextField>
      <TextField label="Letter" value={letter()} set={setLetter} testid="auxiliary-letter" enter={() => void add()} short />
      <p class="field-hint">The direction on that view to look from: 0° is its right, 90° its top. Square to a slanted face, it shows the face's true shape.</p>
    </ToolForm>
  );
}

/** A break: a stretch left out of a long part's view. */
function BreakForm() {
  const views = () => bent(drawingData()?.drawing.views.filter((v) => v.type !== 'detail') ?? []);
  const [view, setView] = createSignal(views()[0]?.id ?? 0);
  const [along, setAlong] = createSignal<ViewBreak['along']>('horizontal');
  const [from, setFrom] = createSignal('');
  const [to, setTo] = createSignal('');
  const [bounds] = createResource(() => drawingData()?.source, sourceBounds);
  const axis = createMemo(() => breakAxis(viewFrame(viewById(view()), drawingData()?.drawing.views ?? []), along()));
  // The middle third, until something is typed or picked.
  let typed = false;
  createEffect(() => {
    const b = bounds(), { dir } = axis();
    if (!b || typed) return;
    const [lo, hi] = [0, 1, 2].reduce(([l, h], k) => [l + Math.min(dir[k] * b.min[k], dir[k] * b.max[k]), h + Math.max(dir[k] * b.min[k], dir[k] * b.max[k])], [0, 0]);
    setFrom(String(Number((lo + (hi - lo) / 3).toFixed(1))));
    setTo(String(Number((hi - (hi - lo) / 3).toFixed(1))));
  });
  const ready = () => typedNumber(from()) !== null && typedNumber(to()) !== null;
  const add = async () => {
    if (!ready()) return;
    const at = (v: string) => scale(axis().dir, typedNumber(v)!);
    if (await addBreak(view(), { along: along(), from: at(from()), to: at(to()) })) setDrawingForm(null);
  };
  const type = (set: (v: string) => void) => (v: string) => { typed = true; set(v); };
  // A click is no finer than that, and where a break starts doesn't matter more.
  const tenth = (x: number) => String(Number(x.toFixed(1)));
  const takeFrom = (p: Picked) => {
    if (p.view.type === 'detail') return void toast('A detail can\'t be broken.');
    typed = true;
    setView(p.view.id);
    setFrom(tenth(dot(p.at, axis().dir)));
    setPicking({ field: 'break-to', take: takeTo });
  };
  const takeTo = (p: Picked) => {
    if (p.view.id !== view()) return void toast(`Pick it in ${viewLabel(viewById(view())!)}, the view to break.`);
    typed = true;
    setTo(tenth(dot(p.at, axis().dir)));
    setPicking(null);
  };
  return (
    <ToolForm label="Break view" testid="break" icon="break-view" ready={ready()} add={() => void add()}>
      <ViewField label="View" views={views()} value={view()} set={(id) => { typed = false; setView(id); }} testid="break-view" />
      <div class="field">
        <span class="field-label">Along</span>
        <div class="segment" role="radiogroup" aria-label="Along">
          <For each={['horizontal', 'vertical'] as const}>{(t) => <button classList={{ on: along() === t }} role="radio" aria-checked={along() === t} data-break-along={t} onClick={() => { typed = false; setAlong(t); }}>{t[0].toUpperCase() + t.slice(1)}</button>}</For>
        </div>
      </div>
      <TextField label="From" value={from()} set={type(setFrom)} testid="break-from" enter={() => void add()} unit={axis().name ?? 'mm'}><PickButton field="break-from" take={takeFrom} /></TextField>
      <TextField label="To" value={to()} set={type(setTo)} testid="break-to" enter={() => void add()} unit={axis().name ?? 'mm'}><PickButton field="break-to" take={takeTo} /></TextField>
      <p class="field-hint">Leaves out what's between {axis().name ? `those two places along the ${axis().name} axis` : 'those two distances from the origin along the view'}. Dimensions across it still say the true length.</p>
    </ToolForm>
  );
}

/** A point for a dimension: a sketch point or a corner picked on the sheet, which follow the model, or a place typed in. */
function SpotField(props: { label: string; value: Spot | null; set: (s: Spot | null) => void; testid: string; none?: string; take: (p: Picked) => void }) {
  const points = createMemo(() => sketchPoints(drawingData()?.source));
  const [text, setText] = createSignal('');
  /** Typing a place, which has a row of its own. One picked on the sheet hasn't, so nothing moves under the pointer. */
  const [typing, setTyping] = createSignal(false);
  const [bounds] = createResource(() => drawingData()?.source, sourceBounds);
  // A place that comes from elsewhere, as from a click on the sheet, ends the typing.
  createEffect(on(() => props.value, (v) => {
    if (!v || (typing() && String(v) === String(typedPoint(text())))) return;
    setTyping(false);
    if (Array.isArray(v)) setText(v.join(', '));
  }));
  /** Why what's typed isn't a place on the model, if it isn't. */
  const wrong = (t: string) => {
    const p = typedPoint(t), b = bounds();
    if (!p) return 'A place is three numbers, like 10, 0, 5.';
    return b && p.some((v, k) => v < b.min[k] - 1e-3 || v > b.max[k] + 1e-3) ? 'That place is outside the part.' : null;
  };
  const typed = (t: string) => {
    setText(t);
    props.set(wrong(t) ? null : typedPoint(t));
  };
  const pick = (v: string) => {
    setTyping(v === 'typed');
    if (v === 'typed') return typed(text());
    if (v === 'corner') return;
    const p = v ? points()[Number(v)] : null;
    props.set(p ? p.spot : null);
  };
  const chosen = () => {
    if (typing()) return 'typed';
    const v = props.value;
    if (!v) return '';
    if (Array.isArray(v) || !('sketch' in v)) return 'corner';
    const i = points().findIndex((p) => p.spot.sketch === v.sketch && p.spot.point === v.point);
    return i >= 0 ? String(i) : '';
  };
  return (
    <>
      <label class="field">
        <span class="field-label">{props.label}</span>
        <span class="field-control">
          <select class="select" data-testid={props.testid} onChange={(e) => pick(e.currentTarget.value)}>
            <option value="" selected={chosen() === ''}>{props.none ?? 'Choose a point'}</option>
            <Show when={chosen() === 'corner'}><option value="corner" selected>{spotLabel(props.value!)}</option></Show>
            <For each={points()}>{(p, i) => <option value={String(i())} selected={chosen() === String(i())}>{p.label}</option>}</For>
            <option value="typed" selected={chosen() === 'typed'}>A place, x y z…</option>
          </select>
          <PickButton field={props.testid} take={props.take} />
        </span>
      </label>
      <Show when={typing()}>
        <label class="field">
          <span class="field-label" />
          <span class="field-input"><input data-testid={`${props.testid}-xyz`} value={text()} placeholder="x, y, z" aria-label={`${props.label} x, y, z`} onInput={(e) => typed(e.currentTarget.value)} onKeyDown={formKey()} /></span>
        </label>
        <Show when={text().trim() && wrong(text())}><p class="field-hint" role="alert" data-testid={`${props.testid}-wrong`}>{wrong(text())}</p></Show>
      </Show>
    </>
  );
}

const DIMENSIONS = ['distance', 'diameter', 'radius', 'angle', 'chamfer', 'ordinate'] as const;
const DIMENSION_HINTS: Record<DrawingDim['type'], string> = {
  distance: 'Sketch points and corners follow the model as it changes. A point on anything else is fixed, and marked.',
  diameter: 'The circle seen face on in that view nearest the point, such as a hole\'s sketch point.',
  radius: 'The circle seen face on in that view nearest the point, such as a hole\'s sketch point.',
  angle: 'The angle between two edges, as the view shows them.',
  chamfer: 'From one end of a chamfer seen side on to the other, as its length and angle to the edge that ran into the first end.',
  ordinate: 'How far each point is from the origin, all in one row. A negative offset puts it below, or to the right.',
};
type SpotKey = 'a' | 'b' | 'a2' | 'b2' | 'near' | 'vertex' | 'edge' | 'origin';

function DimensionForm() {
  const views = () => drawingData()?.drawing.views.filter((v) => v.type !== 'iso') ?? [];
  const [view, setView] = createSignal(views()[0]?.id ?? 0);
  const [type, setType] = createSignal<DrawingDim['type']>('distance');
  const [spots, setSpots] = createSignal<Partial<Record<SpotKey, Spot | null>>>({});
  const [points, setPoints] = createSignal<(Spot | null)[]>([null]);
  const [between, setBetween] = createSignal<'corner' | 'lines'>('corner');
  const [along, setAlong] = createSignal<'horizontal' | 'vertical' | 'aligned'>('horizontal');
  const [offset, setOffset] = createSignal('10');
  const [label, setLabel] = createSignal('');
  /** The points this kind of dimension is measured from. */
  const fields = createMemo((): { key: SpotKey; label: string; none?: string }[] => {
    switch (type()) {
      case 'distance': return [{ key: 'a', label: 'From' }, { key: 'b', label: 'To' }];
      case 'chamfer': return [{ key: 'a', label: 'From' }, { key: 'b', label: 'To' }, { key: 'edge', label: 'Along edge', none: 'The way it goes farther' }];
      case 'ordinate': return [{ key: 'origin', label: 'Origin' }];
      case 'angle': return between() === 'corner'
        ? [{ key: 'vertex', label: 'Corner' }, { key: 'a', label: 'One side' }, { key: 'b', label: 'Other side' }]
        : [{ key: 'a', label: 'First line' }, { key: 'a2', label: 'to' }, { key: 'b', label: 'Second line' }, { key: 'b2', label: 'to' }];
      default: return [{ key: 'near', label: 'Circle near' }];
    }
  });
  const chosen = () => points().filter((p): p is Spot => !!p);
  const ready = () => !!view() && fields().every((f) => f.none || spots()[f.key]) && (type() !== 'ordinate' || chosen().length > 0);
  const setSpot = (key: SpotKey, s: Spot | null) => setSpots({ ...spots(), [key]: s });
  // There's always one empty field after the last point, for the next.
  const setPoint = (i: number, s: Spot | null) => setPoints([...points().map((p, k) => (k === i ? s : p)).filter((p, k) => p || k === i), null].filter((p, k, all) => p || k === all.length - 1));
  const add = async () => {
    if (!ready()) return;
    const dim: Omit<DrawingDim, 'id'> = { view: view(), type: type(), offset: typedNumber(offset()) ?? 10 };
    for (const f of fields()) { const s = spots()[f.key]; if (s) dim[f.key] = s; }
    if (type() === 'distance') dim.along = along();
    if (type() === 'ordinate') Object.assign(dim, { points: chosen(), along: along() === 'vertical' ? 'vertical' : 'horizontal' });
    if (label().trim()) dim.text = label().trim();
    if (await addDimension(dim)) setDrawingForm(null);
  };
  /** Takes a picked place for one field, then waits for the next one that's empty. */
  const taking = (set: (s: Spot) => void) => (p: Picked) => {
    if (!views().some((v) => v.id === p.view.id)) return void toast('An isometric view takes no dimensions.');
    if (p.view.id !== view()) {
      if (fields().some((f) => spots()[f.key]) || chosen().length) return void toast(`Pick it in ${viewLabel(viewById(view())!)}, the view this dimension is on.`);
      setView(p.view.id);
    }
    set(p.spot);
    pickNext();
  };
  const takeSpot = (key: SpotKey) => taking((s) => setSpot(key, s));
  const takePoint = (i: number) => taking((s) => setPoint(i, s));
  const pickNext = () => {
    const f = fields().find((x) => !x.none && !spots()[x.key]);
    if (f) return setPicking({ field: `dimension-${f.key}`, take: takeSpot(f.key) });
    const i = points().length - 1;
    setPicking(type() === 'ordinate' ? { field: `dimension-point-${i}`, take: takePoint(i) } : null);
  };
  /** Waits for the first point as soon as the form opens, where the sheet can be picked from. */
  onMount(() => queueMicrotask(() => { if (placed().length) pickNext(); }));
  const change = (f: () => void) => { f(); if (picking()) pickNext(); };
  return (
    <ToolForm label="Dimension" testid="dimension" icon="dimension" ready={ready()} add={() => void add()}>
      <div class="segment dimension-types" role="radiogroup" aria-label="Dimension type">
        <For each={DIMENSIONS}>{(t) => <button classList={{ on: type() === t }} role="radio" aria-checked={type() === t} data-dimension-type={t} onClick={() => change(() => setType(t))}>{t[0].toUpperCase() + t.slice(1)}</button>}</For>
      </div>
      <ViewField label="View" views={views()} value={view()} set={setView} testid="dimension-view" />
      <Show when={type() === 'angle'}>
        <div class="field">
          <span class="field-label">Between</span>
          <div class="segment" role="radiogroup" aria-label="Between">
            <For each={[['corner', 'Two sides'], ['lines', 'Two lines']] as const}>{([k, name]) => <button classList={{ on: between() === k }} role="radio" aria-checked={between() === k} data-angle-between={k} onClick={() => change(() => setBetween(k))}>{name}</button>}</For>
          </div>
        </div>
      </Show>
      <For each={fields()}>{(f) => <SpotField label={f.label} value={spots()[f.key] ?? null} set={(s) => setSpot(f.key, s)} testid={`dimension-${f.key}`} none={f.none} take={takeSpot(f.key)} />}</For>
      <Show when={type() === 'ordinate'}>
        <Index each={points()}>{(p, i) => <SpotField label={i ? '' : 'Points'} value={p()} set={(s) => setPoint(i, s)} testid={`dimension-point-${i}`} none={i ? 'Another point' : undefined} take={takePoint(i)} />}</Index>
      </Show>
      <Show when={type() === 'distance' || type() === 'ordinate'}>
        <div class="field">
          <span class="field-label">Measured</span>
          <div class="segment" role="radiogroup" aria-label="Measured">
            <For each={(['horizontal', 'vertical', 'aligned'] as const).filter((t) => t !== 'aligned' || type() === 'distance')}>{(t) => <button classList={{ on: along() === t }} role="radio" aria-checked={along() === t} data-along={t} onClick={() => setAlong(t)}>{t[0].toUpperCase() + t.slice(1)}</button>}</For>
          </div>
        </div>
      </Show>
      <TextField label="Offset" value={offset()} set={setOffset} testid="dimension-offset" enter={() => void add()} unit="mm" />
      <TextField label="Text" value={label()} set={setLabel} testid="dimension-text" enter={() => void add()} placeholder="The value" />
      <p class="field-hint">{DIMENSION_HINTS[type()]} In the text, &lt;&gt; stands for the value. Without one, a tapped hole says its thread, as 4× M5.</p>
    </ToolForm>
  );
}

/** Balloons: a click on a part gives it one, and the check mark gives one to every part that has none. */
/** The parts a section goes round rather than through, as shafts and screws are drawn. Each tick is drawn at once, and undone alone. */
function WholeForm() {
  const v = () => drawingData()?.drawing.views.find((x) => x.id === wholeIn() && x.type === 'section');
  const [parts] = createResource(() => drawingData()?.source, partsToCut);
  const screws = () => !!v()?.whole?.includes(SCREWS);
  const on = (ids: string[]) => ids.every((id) => v()?.whole?.includes(id));
  return (
    <Show when={v()}>
      {(view) => (
        <DialogFrame
          label="Parts left whole"
          testid="whole-form"
          icon="section-view"
          title={`Parts left whole in ${viewLabel(view())}`}
          actions={<button class="dialog-action ok" aria-label="Done" data-tip="Done" data-keys="Enter" data-testid="whole-ok" onClick={() => setDrawingForm(null)}><Icon name="check" /></button>}
        >
          <label class="check">
            <input type="checkbox" data-testid="whole-screws" checked={screws()} onChange={(e) => void leaveWhole(view().id, [SCREWS], e.currentTarget.checked)} />
            Standard screws, nuts and washers
          </label>
          <For each={(parts() ?? []).filter((p) => !(p.fastener && screws()))}>
            {(p) => (
              <label class="check">
                <input type="checkbox" data-whole={p.name} checked={on(p.ids)} onChange={(e) => void leaveWhole(view().id, p.ids, e.currentTarget.checked)} />
                {p.name}
              </label>
            )}
          </For>
          <p class="field-hint">A section goes round these, as shafts, screws and pins are drawn. Those wholly on the side taken away aren't shown.</p>
        </DialogFrame>
      )}
    </Show>
  );
}

function BalloonForm() {
  const views = () => drawingData()?.drawing.views ?? [];
  const [view, setView] = createSignal(0);
  const add = async () => {
    const unseen = await numberParts(view() ? [view()] : views().map((v) => v.id));
    if (!unseen) return;
    if (unseen.length) toast(`${view() ? 'That view doesn\'t show' : 'No view shows'} ${unseen.length > 3 ? `${unseen.slice(0, 3).join(', ')} and ${unseen.length - 3} more` : unseen.join(', ')}, so there's no balloon for ${unseen.length > 1 ? 'them' : 'it'}. A section shows what's inside.`, 'info');
    setDrawingForm(null);
  };
  const part = async (v: PlacedView, at: V2) => {
    const d = drawingData()!, id = await instanceAt(d, placed(), v, at);
    if (!id) return void toast('Click a part in a view.');
    if (d.drawing.balloons?.some((b) => b.view === v.id && b.instance === id)) return void toast('That part has a balloon in this view.');
    if (drawingData() === d) await addBalloon(v.id, id);
  };
  onMount(() => queueMicrotask(() => setPicking({ field: 'balloon', take: () => {}, part: (v, at) => void part(v, at) })));
  return (
    <ToolForm label="Balloons" testid="balloon" icon="balloon" ready add={() => void add()}>
      <label class="field">
        <span class="field-label">In</span>
        <select class="select" data-testid="balloon-view" onChange={(e) => setView(Number(e.currentTarget.value))}>
          <option value="0" selected={!view()}>Any view</option>
          <For each={views()}>{(v) => <option value={v.id} selected={v.id === view()}>{viewLabel(v)}</option>}</For>
        </select>
      </label>
      <p class="field-hint">The check mark numbers every part that has no balloon yet. Click a part on the sheet to number only that one. The numbers are those of the parts list, and a balloon can be dragged.</p>
    </ToolForm>
  );
}
