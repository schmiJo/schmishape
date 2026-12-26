import { desktop } from '../desktop';
import './documents.css';
import { createEffect, createMemo, createSignal, For, on, onCleanup, onMount, Show } from 'solid-js';
import { fmtNum } from '../features/words';
import { openWholeDocument } from '../files';
import { documentsOpen, setDocumentsOpen, toast } from '../store/ui';
import type { Tab } from '../store/tabs';
import { Icon } from '../ui/icons';
import { rotationPivot } from '../ui/Viewport';
import { DARK, LIGHT, Renderer } from '../viewport/renderer';
import { dark } from '../ui/theme';
import type { V3 } from '../viewport/math';
import { addFolder, askFolder, can, removeFolder, type Item } from './list';
import type { Shown } from './frame';
import { cards, choose, closeList, dropPreview, found, listError, load, matching, openChosen, openList, pictureKey, preview, query, setQuery, setStage, showTab, source, stage, switchTo, want } from './store';

const DAY = 86_400_000;
/** When it was changed: the time for today and yesterday, and otherwise the day. */
function when(t: number, long = false) {
  const d = new Date(t), time = d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' }), midnight = new Date().setHours(0, 0, 0, 0);
  if (long) return d.toLocaleString(undefined, { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  if (t >= midnight && t < midnight + DAY) return `Today ${time}`;
  if (t >= midnight - DAY && t < midnight) return `Yesterday ${time}`;
  return d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', ...(d.getFullYear() === new Date().getFullYear() ? {} : { year: 'numeric' }) });
}
const bytes = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1e3))} KB`);
const sizes = (v: readonly number[]) => `${v.map(fmtNum).join(' × ')} mm`;
const bare = (name: string) => name.replace(/\.(schmishape|coreshape)$/i, '');

// ----- The cards -----

function CardOf(props: { item: Item; seen: (el: HTMLElement, item: Item) => void }) {
  let el!: HTMLButtonElement;
  const card = () => cards[pictureKey(props.item)], chosen = () => preview()?.item === props.item;
  onMount(() => props.seen(el, props.item));
  createEffect(() => { if (chosen()) el.scrollIntoView({ block: 'nearest' }); });
  return (
    <button
      ref={el} class="document" classList={{ on: chosen() }} role="option" aria-selected={chosen()} tabIndex={-1} data-document={props.item.name}
      title={[props.item.name, props.item.folder].filter(Boolean).join('\n')}
      onClick={() => void choose(props.item)} onDblClick={() => { void choose(props.item); void openChosen(); }}
    >
      <span class="document-picture">
        <Show when={card()?.image} fallback={<Show when={card()?.why} fallback={<Show when={card()?.busy} fallback={<Icon name="part" />}><span class="spinner" /></Show>}>{(why) => <span class="document-why">{why()}</span>}</Show>}>
          {(src) => <img src={src()} alt="" draggable={false} />}
        </Show>
        <Show when={props.item.open}><span class="document-open">Open now</span></Show>
      </span>
      <span class="document-name">{bare(props.item.name)}</span>
      <span class="document-about"><Show when={props.item.folder}><span class="document-folder">{props.item.kind === 'file' ? props.item.folder.split(/[\\/]/).pop() : props.item.folder}</span></Show><Show when={props.item.modified}>{(t) => <span>{when(t())}</span>}</Show></span>
    </button>
  );
}

function Cards(props: { grid: (el: HTMLElement) => void }) {
  let el!: HTMLDivElement;
  const inSight = new Set<Item>(), items = new Map<Element, Item>();
  let io: IntersectionObserver | undefined;
  const tell = () => want(matching().filter((i) => inSight.has(i)));
  createEffect(on(dark, tell, { defer: true }));
  onMount(() => {
    props.grid(el);
    io = new IntersectionObserver((list) => {
      for (const x of list) {
        const item = items.get(x.target);
        if (!item || !x.target.isConnected) continue;
        if (x.isIntersecting) inSight.add(item);
        else inSight.delete(item);
      }
      tell();
    }, { root: el });
    for (const x of items.keys()) io.observe(x);
    onCleanup(() => io!.disconnect());
  });
  // One that's searched away isn't in sight any more.
  createEffect(on(matching, (now) => { const there = new Set(now); for (const i of inSight) if (!there.has(i)) inSight.delete(i); tell(); }, { defer: true }));
  const seen = (card: HTMLElement, item: Item) => {
    items.set(card, item);
    io?.observe(card);
    onCleanup(() => { items.delete(card); io?.unobserve(card); });
  };
  return (
    <div class="documents-cards" ref={el} role="listbox" aria-label="Documents" data-testid="documents-cards">
      <For each={matching()}>{(item) => <CardOf item={item} seen={seen} />}</For>
    </div>
  );
}

// ----- The preview -----

/** The model, turned, moved and zoomed as in the main view, and only looked at. */
function ModelView(props: { shown: Shown | undefined }) {
  let canvas!: HTMLCanvasElement, host!: HTMLDivElement;
  const [wrong, setWrong] = createSignal(false);
  const mesh = () => (props.shown?.kind === 'model' && props.shown.mesh.indices.length ? props.shown.mesh : null);
  const fit = () => { const r = stage(), m = mesh(); if (r && m) { r.camera.fitPoints(m.positions, r.camera.viewRot('iso')); r.invalidate(); } };
  let drag: { button: number; x: number; y: number; ctrl: boolean; alt: boolean; pivot: V3 } | null = null;
  onMount(() => {
    let r: Renderer;
    try {
      r = new Renderer(canvas);
    } catch {
      return void setWrong(true);
    }
    const resize = () => { if (host.clientWidth && host.clientHeight) r.resize(host.clientWidth, host.clientHeight, Math.min(window.devicePixelRatio || 1, 2)); };
    const ro = new ResizeObserver(() => { const { width, height } = r.camera; resize(); if (!mesh() || (width === 1 && height === 1)) fit(); });
    ro.observe(host);
    resize();
    createEffect(() => { r.shades = dark() ? DARK : LIGHT; r.invalidate(); });
    setStage(r);
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const b = host.getBoundingClientRect();
      r.camera.zoomAt(Math.exp(e.deltaY * (e.ctrlKey ? 0.012 : 0.0016)), e.clientX - b.left, e.clientY - b.top);
      r.invalidate();
    };
    host.addEventListener('wheel', wheel, { passive: false });
    onCleanup(() => {
      ro.disconnect();
      host.removeEventListener('wheel', wheel);
      setStage(null);
      r.dispose();
      // A browser only has room for a few of these, and lets go of the oldest one, which is the main view's.
      r.gl.getExtension('WEBGL_lose_context')?.loseContext();
    });
  });
  createEffect(on([mesh, stage], ([m, r]) => {
    if (!r) return;
    if (props.shown?.kind === 'model') r.setFaceColors(new Map(props.shown.colors));
    r.setMesh(m);
    fit();
  }));
  const at = (e: PointerEvent) => { const b = host.getBoundingClientRect(); return [e.clientX - b.left, e.clientY - b.top] as const; };
  const down = (e: PointerEvent) => {
    const r = stage(), [x, y] = at(e);
    if (!r || !mesh() || e.button > 2) return;
    host.setPointerCapture(e.pointerId);
    drag = { button: e.button, x, y, ctrl: e.ctrlKey || e.metaKey, alt: e.altKey, pivot: e.button === 2 ? rotationPivot(mesh(), r, x, y, new Set()) : r.camera.target };
    e.preventDefault();
  };
  const move = (e: PointerEvent) => {
    const r = stage();
    if (!drag || !r) return;
    const [x, y] = at(e), dx = x - drag.x, dy = y - drag.y;
    drag.x = x;
    drag.y = y;
    // Left selects in the main view, and here there's nothing to select.
    if (drag.button === 0) return;
    if (drag.button === 1 || drag.ctrl) r.camera.pan(dx, dy);
    else r.camera.orbit(dx, dy, drag.pivot, drag.alt);
    r.invalidate();
  };
  return (
    <div
      class="documents-model" ref={host} style={{ visibility: mesh() ? undefined : 'hidden' }} data-testid="documents-model"
      onPointerDown={down} onPointerMove={move} onPointerUp={() => { drag = null; }} onPointerCancel={() => { drag = null; }} onContextMenu={(e) => e.preventDefault()}
    >
      <canvas ref={canvas} />
      <Show when={wrong()}><p class="documents-says" style={{ visibility: mesh() ? 'visible' : undefined }}>This window can’t draw 3D, so there’s no picture of it.</p></Show>
      <Show when={mesh() && !wrong()}><button class="mini documents-fit" aria-label="Fit to window" data-tip="Fit to window" onPointerDown={(e) => e.stopPropagation()} onClick={fit}><Icon name="fit" /></button></Show>
    </div>
  );
}

function SheetView(props: { sheet: Shown & { kind: 'sheet' } }) {
  let host!: HTMLDivElement;
  const [place, setPlace] = createSignal({ zoom: 0, x: 0, y: 0 });
  const url = createMemo(() => { const u = URL.createObjectURL(new Blob([props.sheet.svg], { type: 'image/svg+xml' })); onCleanup(() => URL.revokeObjectURL(u)); return u; });
  const fit = () => {
    const w = host.clientWidth, h = host.clientHeight, zoom = Math.max(0.05, Math.min((w - 20) / props.sheet.width, (h - 20) / props.sheet.height));
    setPlace({ zoom, x: (w - props.sheet.width * zoom) / 2, y: (h - props.sheet.height * zoom) / 2 });
  };
  onMount(() => {
    const ro = new ResizeObserver(fit);
    ro.observe(host);
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const b = host.getBoundingClientRect(), p = place(), x = e.clientX - b.left, y = e.clientY - b.top;
      const zoom = Math.min(Math.max(p.zoom * Math.exp(-e.deltaY * 0.0015), 0.05), 40);
      setPlace({ zoom, x: x - ((x - p.x) * zoom) / p.zoom, y: y - ((y - p.y) * zoom) / p.zoom });
    };
    host.addEventListener('wheel', wheel, { passive: false });
    onCleanup(() => { ro.disconnect(); host.removeEventListener('wheel', wheel); });
  });
  createEffect(on(() => props.sheet, fit, { defer: true }));
  let from: { x: number; y: number } | null = null;
  return (
    <div
      class="documents-sheet" ref={host} data-testid="documents-sheet" onDblClick={fit} onContextMenu={(e) => e.preventDefault()}
      onPointerDown={(e) => { host.setPointerCapture(e.pointerId); from = { x: e.clientX, y: e.clientY }; e.preventDefault(); }}
      onPointerMove={(e) => { if (!from) return; const { zoom, x, y } = place(); setPlace({ zoom, x: x + e.clientX - from.x, y: y + e.clientY - from.y }); from = { x: e.clientX, y: e.clientY }; }}
      onPointerUp={() => { from = null; }} onPointerCancel={() => { from = null; }}
    >
      <img src={url()} alt="The drawing’s sheet" draggable={false} style={{ left: `${place().x}px`, top: `${place().y}px`, width: `${props.sheet.width * place().zoom}px`, height: `${props.sheet.height * place().zoom}px` }} />
    </div>
  );
}

const KINDS: [Tab['kind'], string, string][] = [['part-studio', 'Part Studio', 'Part Studios'], ['assembly', 'assembly', 'assemblies'], ['drawing', 'drawing', 'drawings']];

function PreviewPane() {
  const p = preview, item = () => p()?.item, content = () => p()?.content, shown = () => p()?.shown;
  // What the parts come to first: there are often a dozen Part Studios.
  const ordered = () => (['assembly', 'drawing', 'part-studio'] as const).flatMap((k) => content()!.tabs.filter((t) => t.kind === k));
  const model = () => { const s = shown(); return s?.kind === 'model' ? s : null; };
  const sheet = () => { const s = shown(); return s?.kind === 'sheet' ? s : null; };
  const inFolder = (t: Tab) => { const f = content()?.tabs.find((x) => x.id === t.parent); return f ? `${f.name} / ${t.name}` : t.name; };
  const counts = () => KINDS.flatMap(([kind, one, more]) => { const n = content()?.tabs.filter((t) => t.kind === kind).length ?? 0; return n ? [`${n} ${n === 1 ? one : more}`] : []; }).join(', ');
  const say = () => p()?.why ?? p()?.tabWhy ?? (model() && !model()!.mesh.indices.length ? 'There’s nothing in this tab yet.' : null);
  const showIt = () => { item()!.show!().catch((e: Error) => toast(e.message, 'error')); };
  return (
    <section class="documents-preview" aria-label="Preview" data-testid="documents-preview">
      <Show when={item()} fallback={<p class="documents-hint">Select a document to look at it here. Your open document stays as it is.</p>}>
        {(i) => (
          <>
            <header>
              <h3 title={i().name}>{bare(i().name)}</h3>
              <p title={i().folder}>{[i().folder, i().modified && `changed ${when(i().modified!, true)}`, i().size && bytes(i().size!)].filter(Boolean).join(', ')}</p>
            </header>
            <Show when={content()}>
              <div class="documents-tabs" role="tablist" data-testid="documents-tabs">
                <For each={ordered()}>
                  {(t) => <button role="tab" ref={(el) => createEffect(() => { if (p()?.tab === t.id) el.scrollIntoView({ block: 'nearest' }); })} aria-selected={p()!.tab === t.id} classList={{ on: p()!.tab === t.id }} title={inFolder(t)} data-tab={t.name} onClick={() => void showTab(t.id)}><Icon name={t.kind} size={14} /><span>{t.name}</span></button>}
                </For>
              </div>
            </Show>
          </>
        )}
      </Show>
      <div class="documents-view" classList={{ none: !item() }}>
        <ModelView shown={shown()} />
        <Show when={sheet()}>{(s) => <SheetView sheet={s()} />}</Show>
        <Show when={item() && say()}><p class="documents-says" role="alert" data-testid="documents-says">{say()}</p></Show>
        <Show when={item() && !p()!.why && (!content() || p()!.busy)}><p class="documents-says" role="status" data-testid="documents-busy"><span class="spinner" />{p()!.busy ?? 'Reading'}</p></Show>
      </div>
      <Show when={item()}>
        <div class="documents-facts" data-testid="documents-facts">
          <Show when={content()}><p>{counts()}<Show when={model()?.size}>{(v) => <>. This tab: {model()!.about ? 'about ' : ''}<b>{sizes(v())}</b></>}</Show><Show when={sheet()}>{(s) => <>. This sheet: <b>{fmtNum(s().width)} × {fmtNum(s().height)} mm</b>, {s().scale}</>}</Show></p></Show>
          <For each={model()?.notes}>{(n) => <p class="documents-note">{n}</p>}</For>
          <Show when={model()?.parts.length}>
            <ul data-testid="documents-parts">
              <For each={model()!.parts}>{(x) => <li><span class="documents-part" title={x.name}>{x.name}</span><Show when={x.count > 1}><span>{x.count} ×</span></Show><span>{sizes(x.size)}</span></li>}</For>
            </ul>
          </Show>
        </div>
        <footer>
          <Show when={item()!.show}><button class="btn" data-testid="documents-show" onClick={showIt}>Show in folder</button></Show>
          <span class="documents-kept">{item()!.open ? 'It’s the open document, as last saved.' : item()!.kind === 'file' && desktop?.openWindow ? 'It opens in a window of its own.' : 'What’s open now is kept as a version.'}</span>
          <button class="btn primary" data-testid="documents-open" disabled={!!p()!.broken} onClick={() => void openChosen()}>{item()!.open ? 'Go back to it' : 'Open'}</button>
        </footer>
      </Show>
    </section>
  );
}

// ----- The window -----

const fail = (e: Error) => toast(e.message, 'error');
const add = () => void addFolder().then((added) => { if (added) return load('files'); }).catch(fail);

function Folders() {
  const list = () => found().files?.folders ?? [];
  const drop = (id: string) => Promise.resolve(removeFolder(id)).then(() => { dropPreview(); return load('files'); }).catch(fail);
  return (
    <footer class="documents-folders" data-testid="documents-folders">
      <Show when={list().length}><span>Looks in</span></Show>
      <For each={list()}>
        {(f) => (
          <span class="documents-place" classList={{ gone: f.state === 'gone' }} title={f.path}>
            <span>{f.path}{f.state === 'gone' ? ' (not there now)' : ''}</span>
            <Show when={f.state === 'ask'}><button class="link" data-testid="documents-ask" onClick={() => void askFolder(f.id).then(() => load('files')).catch(fail)}>Allow reading it again</button></Show>
            <button class="mini" aria-label={`Stop looking in ${f.path}`} data-tip="Stop looking in this folder" onClick={() => void drop(f.id)}><Icon name="close" size={12} /></button>
          </span>
        )}
      </For>
      <button class="btn" data-testid="documents-add" onClick={add}>Add a folder</button>
      <Show when={found().files?.cut}><span class="documents-note">There’s more in there than is looked through. Choose a smaller folder.</span></Show>
    </footer>
  );
}

function Nothing() {
  return (
    <div class="documents-nothing" data-testid="documents-nothing">
      <Show when={!listError()} fallback={<p>{listError()}</p>}>
        <Show when={!query().trim()} fallback={<p>No document’s name has “{query().trim()}” in it.</p>}>
          <Show when={source() === 'files'} fallback={<p>No versions are kept yet. One is made each time you open another document, and with Versions, beside Undo.</p>}>
            <Show when={can() === 'folders'} fallback={<p>No file is open.</p>}>
              <p>Your .schmishape and .coreshape files appear here once you’ve said which folder to look in, such as Documents. Folders in it are looked in too. Files are only read.</p>
              <Show when={!found().files?.folders.length}><button class="btn primary" data-testid="documents-add" onClick={add}>Choose a folder</button></Show>
            </Show>
          </Show>
        </Show>
      </Show>
    </div>
  );
}

function DocumentsWindow() {
  let box!: HTMLDivElement, search!: HTMLInputElement, grid: HTMLElement | undefined;
  const before = document.activeElement as HTMLElement | null;
  const close = () => setDocumentsOpen(false);
  openList();
  onCleanup(() => { closeList(); if (before?.isConnected) before.focus(); });

  const go = (by: 'row' | 'one', way: 1 | -1) => {
    const list = matching(), at = list.findIndex((i) => i === preview()?.item);
    if (!list.length) return;
    let step = 1;
    if (by === 'row' && grid) {
      const all = [...grid.children] as HTMLElement[];
      step = Math.max(1, all.filter((x) => x.offsetTop === all[0]?.offsetTop).length);
    }
    const to = at < 0 ? 0 : at + way * step;
    if (list[to]) void choose(list[to], true);
  };
  // Before anything of the app hears of them, as nothing there may.
  const key = (e: KeyboardEvent) => {
    e.stopImmediatePropagation();
    const el = e.target as HTMLElement, typing = el === search, ctrl = e.ctrlKey || e.metaKey;
    if (ctrl || e.altKey) {
      // The browser's own of these would act on the page behind.
      if (ctrl && (!typing || ['s', 'o', 'k', 'p', 'f'].includes(e.key.toLowerCase())) && !['r', 'c', 'w', 't'].includes(e.key.toLowerCase())) e.preventDefault();
      return;
    }
    if (e.key === 'Escape') { e.preventDefault(); return close(); }
    if (e.key === 'Enter') {
      if (el.tagName === 'BUTTON' && !el.classList.contains('document')) return;
      e.preventDefault();
      return void openChosen();
    }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); return go('row', e.key === 'ArrowDown' ? 1 : -1); }
    if ((e.key === 'ArrowRight' || e.key === 'ArrowLeft') && !(typing && search.value)) { e.preventDefault(); return go('one', e.key === 'ArrowRight' ? 1 : -1); }
    if (e.key === 'Tab') {
      const all = [...box.querySelectorAll<HTMLElement>('button, input')].filter((x) => x.tabIndex >= 0 && !(x as HTMLButtonElement).disabled && x.offsetParent), at = all.indexOf(document.activeElement as HTMLElement);
      e.preventDefault();
      all[(at + (e.shiftKey ? -1 : 1) + all.length) % all.length]?.focus();
      return;
    }
    // Any letter goes to the search, wherever the mouse has been.
    if (!typing && e.key.length === 1 && e.key !== ' ') search.focus();
  };
  onMount(() => {
    window.addEventListener('keydown', key, true);
    onCleanup(() => window.removeEventListener('keydown', key, true));
    search.focus();
  });
  const none = () => found()[source()] && !matching().length;
  return (
    <div class="palette-scrim documents-scrim" onPointerDown={close} onContextMenu={(e) => e.preventDefault()}>
      <div class="documents" ref={box} role="dialog" aria-modal="true" aria-label="Documents" data-testid="documents" onPointerDown={(e) => e.stopPropagation()}>
        <header class="documents-head">
          <h2>Documents</h2>
          <div class="segment" role="group" aria-label="What to list">
            <button classList={{ on: source() === 'files' }} aria-pressed={source() === 'files'} data-testid="documents-files" onClick={() => switchTo('files')}>Files</button>
            <button classList={{ on: source() === 'versions' }} aria-pressed={source() === 'versions'} data-testid="documents-versions" onClick={() => switchTo('versions')}>Versions</button>
          </div>
          <label class="documents-search"><Icon name="search" size={14} /><input ref={search} placeholder="Search by name" aria-label="Search by name" spellcheck={false} value={query()} data-testid="documents-search" onInput={(e) => setQuery(e.currentTarget.value)} /></label>
          <button class="mini" aria-label="Close documents" data-tip="Close" data-keys="Esc" onClick={close}><Icon name="close" /></button>
        </header>
        <Show when={source() === 'files' && can() !== 'folders'}>
          <p class="documents-limits" data-testid="documents-limits">
            <span>{can() === 'old-package' ? 'This is only the open file. Listing all your files needs the new desktop package, which has to be installed once.' : 'This browser can’t let an app look into folders, so your files can’t be listed. Chrome and Edge can, and so can the desktop app.'}</span>
            <button class="link" onClick={() => { close(); void openWholeDocument(); }}>Open a file</button>
          </p>
        </Show>
        <div class="documents-list">
          <Show when={found()[source()]} fallback={<p class="documents-nothing"><span class="spinner" /></p>}>
            <Show when={!none()} fallback={<Nothing />}><Cards grid={(el) => { grid = el; }} /></Show>
          </Show>
          <Show when={source() === 'files' && can() === 'folders' && (found().files?.folders.length || found().files?.items.length)}><Folders /></Show>
        </div>
        <PreviewPane />
      </div>
    </div>
  );
}

/** A window over the app with all the documents there are, to look at and to open. */
export const Documents = () => <Show when={documentsOpen()}><DocumentsWindow /></Show>;
