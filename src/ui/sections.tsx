import { createSignal, onCleanup, onMount, Show } from 'solid-js';
import { ContextMenu, type MenuItem } from './ContextMenu';

/**
 * The sidebar's sections, moved about by their headings: up and down in the sidebar, or out of it to float over the view.
 * A click on a heading folds its section. Each kind of tab has its own arrangement, kept in this browser.
 *
 * The sections themselves know nothing of it. They're the `section.panel` elements in the sidebar, known by their labels,
 * and stay where they are in the page: only their order, place and size are set, so nothing in them starts anew.
 */
interface Float { x: number; y: number; w?: number; h?: number }
interface Arrangement { order: string[]; folded: string[]; floats: Record<string, Float> }
type Kind = 'studio' | 'assembly' | 'drawing';

const KEY = 'schmishape.sidebar', WIDTH_KEY = 'schmishape.sidebar.width';
const NARROWEST = 180, WIDEST = 480, EDGE = 8, FAR = 4;

const empty = (): Arrangement => ({ order: [], folded: [], floats: {} });
function read(): Partial<Record<Kind, Arrangement>> {
  try {
    const all = JSON.parse(localStorage.getItem(KEY) ?? '{}'), out: Partial<Record<Kind, Arrangement>> = {};
    for (const kind of ['studio', 'assembly', 'drawing'] as const) {
      const a = all?.[kind];
      if (!a) continue;
      const names = (l: unknown) => (Array.isArray(l) ? l.filter((x): x is string => typeof x === 'string') : []);
      const floats = Object.fromEntries(Object.entries((a.floats ?? {}) as Record<string, Float>).filter(([, f]) => Number.isFinite(f?.x) && Number.isFinite(f?.y)));
      out[kind] = { order: names(a.order), folded: names(a.folded), floats };
    }
    return out;
  } catch { return {}; }
}
const all = read();
const keep = () => { try { localStorage.setItem(KEY, JSON.stringify(all)); } catch { /* It only costs remembering this for next time. */ } };

const nameOf = (s: Element) => s.getAttribute('aria-label') ?? '';
const headOf = (s: Element) => s.querySelector<HTMLElement>(':scope > h2');
/** The shared variables beside an assembly have a fold of their own, which other things open. */
const ownFold = (s: Element) => (nameOf(s) === 'Shared variables' ? s.querySelector<HTMLElement>('[data-testid=shared-toggle]') : null);

/** Where a section dragged to `y` goes among those in the sidebar. */
const slotAt = (docked: HTMLElement[], y: number) => {
  const n = docked.findIndex((s) => { const b = s.getBoundingClientRect(); return y < b.top + b.height / 2; });
  return n < 0 ? docked.length : n;
};

export function Sections(props: { kind: () => Kind; children: any }) {
  let side!: HTMLElement;
  const [menu, setMenu] = createSignal<{ x: number; y: number; items: (MenuItem | null)[] } | null>(null);
  const now = () => (all[props.kind()] ??= empty());
  const sections = () => [...side.children].filter((e): e is HTMLElement => e.matches('section.panel'));
  /** In the order they're shown: those moved as they were left, and one that's new after the one it follows by itself. */
  const inOrder = () => {
    const list = sections(), { order } = now(), out = list.filter((s) => order.includes(nameOf(s))).sort((a, b) => order.indexOf(nameOf(a)) - order.indexOf(nameOf(b)));
    if (!out.length) return list;
    list.forEach((s, i) => { if (!out.includes(s)) out.splice(i ? out.indexOf(list[i - 1]) + 1 : 0, 0, s); });
    return out;
  };
  const docked = () => inOrder().filter((s) => !now().floats[nameOf(s)]);

  function place(s: HTMLElement, f: Float | undefined) {
    s.classList.toggle('floating', !!f);
    if (!f) { for (const k of ['left', 'top', 'width', 'height'] as const) s.style[k] = ''; return; }
    const w = Math.min(f.w ?? side.closest('.left-panel')?.getBoundingClientRect().width ?? 224, innerWidth - 2 * EDGE);
    s.style.width = `${Math.max(w, NARROWEST)}px`;
    s.style.height = f.h && !s.classList.contains('folded') ? `${Math.min(f.h, innerHeight - 2 * EDGE)}px` : '';
    // Its heading stays within reach, however small the window has become.
    s.style.left = `${Math.max(EDGE, Math.min(f.x, innerWidth - Math.max(w, NARROWEST) - EDGE))}px`;
    s.style.top = `${Math.max(EDGE, Math.min(f.y, innerHeight - 40))}px`;
  }
  function arrange() {
    const a = now(), list = inOrder();
    let first = true;
    list.forEach((s, i) => {
      const name = nameOf(s), f = a.floats[name], head = headOf(s);
      s.style.order = String(i);
      s.classList.toggle('folded', !ownFold(s) && a.folded.includes(name));
      s.classList.toggle('first', !f && first);
      if (!f) first = false;
      place(s, f);
      if (head && head.tabIndex !== 0) head.tabIndex = 0;
      if (!ownFold(s)) head?.setAttribute('aria-expanded', String(!s.classList.contains('folded')));
    });
  }
  const changed = () => { keep(); arrange(); };

  const isFolded = (s: Element) => { const own = ownFold(s); return own ? own.getAttribute('aria-label') === 'Show shared variables' : s.classList.contains('folded'); };
  function fold(s: Element, folded = !isFolded(s)) {
    if (folded === isFolded(s)) return;
    const own = ownFold(s), a = now(), name = nameOf(s);
    if (own) return own.click();
    a.folded = folded ? [...a.folded, name] : a.folded.filter((n) => n !== name);
    changed();
  }
  /** Puts it in the sidebar, before the section that's `slot`th there without it. */
  function dock(s: HTMLElement, slot: number) {
    const a = now(), rest = docked().filter((x) => x !== s), before = rest[slot], list = inOrder().filter((x) => x !== s);
    list.splice(before ? list.indexOf(before) : list.length, 0, s);
    a.order = list.map(nameOf);
    delete a.floats[nameOf(s)];
    changed();
  }
  function float(s: HTMLElement, at?: Float) {
    const b = s.getBoundingClientRect(), sideRight = side.closest('.left-panel')!.getBoundingClientRect().right;
    now().floats[nameOf(s)] = at ?? { x: sideRight + 12, y: b.top };
    changed();
  }

  /** While one is dragged: the line where it would go. */
  function mark(slot: number | null, s?: HTMLElement) {
    for (const x of sections()) x.classList.remove('drop-above', 'drop-below');
    if (slot === null) return side.classList.remove('drop-here');
    const rest = docked().filter((x) => x !== s);
    side.classList.toggle('drop-here', !rest.length);
    if (rest[slot]) rest[slot].classList.add('drop-above');
    else rest.at(-1)?.classList.add('drop-below');
  }

  function down(e: PointerEvent) {
    const target = e.target as HTMLElement, head = target.closest('h2'), s = head?.parentElement;
    if (e.button !== 0 || !head || !s || s.parentElement !== side || headOf(s) !== head || target.closest('button, input, select')) return;
    e.preventDefault();
    const a = now(), name = nameOf(s), box = s.getBoundingClientRect(), before = a.floats[name] && { ...a.floats[name] };
    const grip = { x: e.clientX - box.left, y: e.clientY - box.top };
    let moving = false, slot: number | null = null;
    const over = (m: PointerEvent) => {
      const p = side.closest('.left-panel')!.getBoundingClientRect(), shown = p.width > 0;
      return shown && m.clientX > p.left - 20 && m.clientX < p.right + 20 && m.clientY > p.top - 40 && m.clientY < p.bottom + 60;
    };
    const move = (m: PointerEvent) => {
      if (m.pointerId !== e.pointerId) return;
      if (!moving && Math.hypot(m.clientX - e.clientX, m.clientY - e.clientY) < FAR) return;
      moving = true;
      document.body.classList.add('dragging-feature');
      s.classList.add('moving');
      const inside = over(m);
      if (!inside || a.floats[name]) {
        // Out of the sidebar it goes along with the pointer, as large as it was.
        a.floats[name] = { ...(before ?? { w: box.width }), x: m.clientX - Math.min(grip.x, 160), y: m.clientY - grip.y };
        arrange();
      }
      slot = inside ? slotAt(docked().filter((x) => x !== s), m.clientY) : null;
      mark(slot, s);
    };
    const end = (put: 'here' | 'back') => {
      window.removeEventListener('pointermove', move, true);
      window.removeEventListener('pointerup', up, true);
      window.removeEventListener('pointercancel', cancel, true);
      window.removeEventListener('keydown', key, true);
      document.body.classList.remove('dragging-feature');
      s.classList.remove('moving');
      mark(null);
      if (!moving) { if (put === 'here') fold(s); return; }
      if (put === 'back') { if (before) a.floats[name] = before; else delete a.floats[name]; changed(); }
      else if (slot !== null) dock(s, slot);
      else changed();
    };
    const up = (u: PointerEvent) => { if (u.pointerId === e.pointerId) end('here'); };
    const cancel = () => end('back');
    const key = (k: KeyboardEvent) => { if (k.key !== 'Escape') return; k.preventDefault(); k.stopImmediatePropagation(); end('back'); };
    window.addEventListener('pointermove', move, true);
    window.addEventListener('pointerup', up, true);
    window.addEventListener('pointercancel', cancel, true);
    window.addEventListener('keydown', key, true);
  }

  const sectionOf = (e: Event) => {
    const head = (e.target as HTMLElement).closest('h2'), s = head?.parentElement;
    return head && s && s.parentElement === side && headOf(s) === head ? s : null;
  };
  function shift(s: HTMLElement, by: number) {
    const list = docked(), at = list.indexOf(s), to = at + by;
    if (at >= 0 && to >= 0 && to < list.length) { dock(s, to); headOf(s)?.focus(); }
  }
  function openMenu(e: MouseEvent) {
    const s = sectionOf(e);
    if (!s) return;
    e.preventDefault();
    const list = docked(), at = list.indexOf(s), floats = at < 0;
    setMenu({ x: e.clientX, y: e.clientY, items: [
      { label: isFolded(s) ? 'Unfold' : 'Fold', command: 'section.fold', run: () => fold(s) },
      { label: 'Fold the others', command: 'section.others', run: () => { for (const x of sections()) fold(x, x !== s); } },
      null,
      ...(floats ? [] : [
        { label: 'Move up', keys: 'Alt ↑', command: 'section.up', disabled: at === 0, run: () => shift(s, -1) },
        { label: 'Move down', keys: 'Alt ↓', command: 'section.down', disabled: at === list.length - 1, run: () => shift(s, 1) },
      ]),
      floats ? { label: 'Put back in the sidebar', command: 'section.dock', run: () => dock(s, docked().length) } : { label: 'Float over the view', command: 'section.float', run: () => float(s) },
      null,
      { label: 'Reset the sidebar', command: 'section.reset', run: () => { all[props.kind()] = empty(); setWidth(null); changed(); } },
    ] });
  }
  function onKey(e: KeyboardEvent) {
    const s = sectionOf(e);
    if (!s || e.target !== headOf(s)) return;
    if (e.key === 'Enter' || e.key === ' ') fold(s);
    else if (e.altKey && e.key === 'ArrowUp') shift(s, -1);
    else if (e.altKey && e.key === 'ArrowDown') shift(s, 1);
    else return;
    e.preventDefault();
    e.stopPropagation();
  }
  /** A button in a folded section's heading, as for adding a variable, needs the section open. */
  function onClick(e: MouseEvent) {
    const s = sectionOf(e);
    if (s?.classList.contains('folded') && (e.target as HTMLElement).closest('button')) fold(s, false);
  }
  /** A floating section is made larger or smaller by its corner, which the browser does. */
  function resized() {
    const a = now();
    let any = false;
    for (const s of sections()) {
      const f = a.floats[nameOf(s)];
      if (!f || s.classList.contains('folded')) continue;
      const w = parseFloat(s.style.width), h = parseFloat(s.style.height);
      if (Number.isFinite(h) && (h !== f.h || w !== f.w)) { f.w = w; f.h = h; any = true; }
    }
    if (any) keep();
  }

  onMount(() => {
    const seen = new MutationObserver(arrange);
    seen.observe(side, { childList: true });
    arrange();
    window.addEventListener('resize', arrange);
    window.addEventListener('pointerup', resized);
    onCleanup(() => { seen.disconnect(); window.removeEventListener('resize', arrange); window.removeEventListener('pointerup', resized); });
  });
  return (
    <>
      <aside class="sidebar" ref={side} onPointerDown={down} onContextMenu={openMenu} onKeyDown={onKey} on:click={{ handleEvent: onClick, capture: true }}>{props.children}</aside>
      <Show when={menu()}>{(m) => <ContextMenu {...m()} close={() => setMenu(null)} />}</Show>
    </>
  );
}

function setWidth(w: number | null) {
  if (w === null) document.documentElement.style.removeProperty('--side');
  else document.documentElement.style.setProperty('--side', `${w}px`);
  try { if (w === null) localStorage.removeItem(WIDTH_KEY); else localStorage.setItem(WIDTH_KEY, String(w)); } catch { /* As above. */ }
}
const fitting = (w: number) => Math.round(Math.max(NARROWEST, Math.min(w, WIDEST, innerWidth * 0.45)));

/** The sidebar's right edge, which makes it wider or narrower. A double-click puts it back. */
export function SideEdge() {
  try { const w = Number(localStorage.getItem(WIDTH_KEY)); if (w) setWidth(fitting(w)); } catch { /* Then it's as wide as always. */ }
  const down = (e: PointerEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const el = e.currentTarget as HTMLElement, from = el.parentElement!.getBoundingClientRect().width - e.clientX;
    el.setPointerCapture(e.pointerId);
    const move = (m: PointerEvent) => setWidth(fitting(from + m.clientX));
    const up = () => { el.removeEventListener('pointermove', move); el.removeEventListener('lostpointercapture', up); };
    el.addEventListener('pointermove', move);
    el.addEventListener('lostpointercapture', up);
  };
  return <div class="side-edge" aria-hidden="true" data-testid="side-edge" onPointerDown={down} onDblClick={() => setWidth(null)} />;
}
