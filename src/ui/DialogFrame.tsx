import { children, createSignal, For, onCleanup, onMount, Show, type JSX } from 'solid-js';
import { Icon } from './icons';

const SAVE_KEY = 'schmishape.dialog-place';
const MIN_W = 240;
const MIN_H = 120;
type Box = { x: number; y: number; w: number; h: number | null };

function loadBox(): Box | null {
  try {
    const b = JSON.parse(localStorage.getItem(SAVE_KEY) ?? 'null');
    if (b && Number.isFinite(b.x) && Number.isFinite(b.y) && Number.isFinite(b.w)) return { x: b.x, y: b.y, w: Math.max(b.w, MIN_W), h: Number.isFinite(b.h) ? b.h : null };
  } catch {
    /* It can't be read, so it's as if there were none. */
  }
  return null;
}

/**
 * Where dialogs float and how big they are, or null while they sit in the dock. All dialogs share one, as it's how you
 * like your window.
 */
const [box, setBox] = createSignal<Box | null>(loadBox());
function saveBox() {
  try {
    localStorage.setItem(SAVE_KEY, JSON.stringify(box()));
  } catch {
    /* It only costs remembering this for next time. */
  }
}

const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), Math.max(lo, hi));
const GRIPS = ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'];

/**
 * The window every dialog sits in. It starts in the dock on the right. Drag its header, or an edge, and it floats where
 * you put it, always inside the window however that changes size. A double-click on the header puts it back in the dock.
 */
export function DialogFrame(props: {
  label: string;
  testid?: string;
  icon?: string;
  title: JSX.Element;
  /** Buttons at the right of the header. */
  actions?: JSX.Element;
  /** Fixed below the scrolling body, for what must stay in sight. */
  below?: JSX.Element;
  footer?: JSX.Element;
  children: JSX.Element;
}) {
  let el!: HTMLElement;
  const [stage, setStage] = createSignal({ w: Infinity, h: Infinity });
  const foot = children(() => props.footer);

  onMount(() => {
    const parent = el.closest<HTMLElement>('.stage')!;
    const measure = () => setStage({ w: parent.clientWidth, h: parent.clientHeight });
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(parent);
    onCleanup(() => ro.disconnect());
  });

  /** The box as drawn. What's saved stays as you left it, so a window that shrinks and grows back puts it back. */
  const drawn = () => {
    const b = box(), s = stage();
    if (!b) return null;
    const w = Math.min(b.w, s.w);
    const x = clamp(b.x, 0, s.w - w);
    const y = clamp(b.y, 0, s.h - MIN_H);
    return { x, y, w, room: s.h - y, h: b.h === null ? null : Math.min(b.h, s.h - y) };
  };

  /** Where it is now, floating or docked, for a drag to start from. */
  const place = () => {
    const b = el.getBoundingClientRect(), s = el.closest('.stage')!.getBoundingClientRect();
    return { x: b.left - s.left, y: b.top - s.top, w: b.width };
  };

  const track = (e: PointerEvent, move: (dx: number, dy: number) => void) => {
    e.preventDefault();
    e.stopPropagation();
    const target = e.currentTarget as HTMLElement;
    target.setPointerCapture(e.pointerId);
    const x0 = e.clientX, y0 = e.clientY;
    const onMove = (ev: PointerEvent) => move(ev.clientX - x0, ev.clientY - y0);
    const onUp = () => {
      target.removeEventListener('pointermove', onMove);
      target.removeEventListener('pointerup', onUp);
      target.removeEventListener('pointercancel', onUp);
      saveBox();
    };
    target.addEventListener('pointermove', onMove);
    target.addEventListener('pointerup', onUp);
    target.addEventListener('pointercancel', onUp);
  };

  const startMove = (e: PointerEvent) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest('button, input, select, a')) return;
    const from = place();
    const h = el.offsetHeight;
    track(e, (dx, dy) => {
      const s = stage();
      setBox({ w: from.w, h: box()?.h ?? null, x: clamp(from.x + dx, 0, s.w - from.w), y: clamp(from.y + dy, 0, s.h - h) });
    });
  };

  const startResize = (e: PointerEvent, grip: string) => {
    if (e.button !== 0) return;
    const from = place();
    const h0 = el.offsetHeight;
    track(e, (dx, dy) => {
      const s = stage();
      let { x, y, w } = from;
      let h: number | null = box()?.h ?? null;
      if (grip.includes('e')) w = clamp(from.w + dx, MIN_W, s.w - from.x);
      if (grip.includes('w')) {
        const right = from.x + from.w;
        x = clamp(from.x + dx, 0, right - MIN_W);
        w = right - x;
      }
      if (grip.includes('s')) h = clamp(h0 + dy, MIN_H, s.h - from.y);
      if (grip.includes('n')) {
        const bottom = from.y + h0;
        y = clamp(from.y + dy, 0, bottom - MIN_H);
        h = bottom - y;
      }
      setBox({ x, y, w, h });
    });
  };

  // The first click in a box selects what's in it, as Tab does, so what's typed takes its place. In a box that has the
  // focus already a click places the cursor, and dragging over some of it selects that.
  let entered: EventTarget | null = null;
  const typedIn = (e: Event) => (e.target instanceof HTMLInputElement && /^(text|number)$/.test(e.target.type) ? e.target : null);
  const enter = (e: PointerEvent) => { const box = typedIn(e); entered = box && document.activeElement !== box ? box : null; };
  const select = (e: MouseEvent) => {
    const box = typedIn(e);
    if (box && box === entered && box.selectionStart === box.selectionEnd) box.select();
    entered = null;
  };

  const reset = (e: MouseEvent) => {
    if ((e.target as HTMLElement).closest('button, input, select, a')) return;
    setBox(null);
    saveBox();
  };

  return (
    <aside
      ref={el}
      class="dialog"
      classList={{ floating: !!drawn(), sized: drawn()?.h != null }}
      aria-label={props.label}
      data-testid={props.testid}
      style={(() => {
        const d = drawn();
        return d
          ? { left: `${d.x}px`, top: `${d.y}px`, width: `${d.w}px`, height: d.h === null ? 'auto' : `${d.h}px`, 'max-height': `${d.room}px` }
          : { left: undefined, top: undefined, width: undefined, height: 'auto', 'max-height': undefined };
      })()}
    >
      <header onPointerDown={startMove} onDblClick={reset}>
        <Show when={props.icon}>{(name) => <Icon name={name()} size={16} />}</Show>
        <h3>{props.title}</h3>
        {props.actions}
      </header>
      <div class="dialog-body" onPointerDown={enter} onClick={select}>{props.children}</div>
      {props.below}
      <Show when={foot()}><footer class="dialog-foot">{foot()}</footer></Show>
      <For each={GRIPS}>{(g) => <div class={`dialog-grip ${g}`} data-grip={g} onPointerDown={(e) => startResize(e, g)} />}</For>
    </aside>
  );
}
