import { createEffect, createMemo, createSignal, on, onCleanup, onMount, Show } from 'solid-js';
import { dark } from '../ui/theme';
import { Icon } from '../ui/icons';
import { rotationPivot } from '../ui/Viewport';
import type { V3 } from '../viewport/math';
import { DARK, LIGHT, Renderer } from '../viewport/renderer';
import type { Shown } from './frame';
import { setStage, stage } from './store';

/** The model, turned, moved and zoomed as in the main view, and only looked at. Left turns it too, as there's nothing to select. */
export function ModelView(props: { shown: Shown | undefined; /** As long as this is the same, another shape is seen from where the last one was. */ of?: string }) {
  let canvas!: HTMLCanvasElement, host!: HTMLDivElement;
  const [wrong, setWrong] = createSignal(false);
  const mesh = () => (props.shown?.kind === 'model' && props.shown.mesh.indices.length ? props.shown.mesh : null);
  const fit = () => { const r = stage(), m = mesh(); if (r && m) { r.camera.fitPoints(m.positions, r.camera.viewRot('iso')); r.invalidate(); } };
  let seen: string | undefined;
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
    if (m && (props.of === undefined || props.of !== seen)) { fit(); seen = props.of; } else r.invalidate();
  }));
  const at = (e: PointerEvent) => { const b = host.getBoundingClientRect(); return [e.clientX - b.left, e.clientY - b.top] as const; };
  const down = (e: PointerEvent) => {
    const r = stage(), [x, y] = at(e);
    if (!r || !mesh() || e.button > 2) return;
    host.setPointerCapture(e.pointerId);
    drag = { button: e.button, x, y, ctrl: e.ctrlKey || e.metaKey, alt: e.altKey, pivot: e.button === 1 ? r.camera.target : rotationPivot(mesh(), r, x, y, new Set()) };
    e.preventDefault();
  };
  const move = (e: PointerEvent) => {
    const r = stage();
    if (!drag || !r) return;
    const [x, y] = at(e), dx = x - drag.x, dy = y - drag.y;
    drag.x = x;
    drag.y = y;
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

export function SheetView(props: { sheet: Shown & { kind: 'sheet' } }) {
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
