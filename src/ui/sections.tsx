import { createSignal, onCleanup, onMount, Show } from 'solid-js';
import { cardOf, changed as cardsChanged, Dock, drag, floatAt, fold, isFolded, mates, outOfDock, putBack, setSide, shift as shiftInCard, winAt, type SideDrop, type Win } from './cards';
import { ContextMenu, type MenuItem } from './ContextMenu';

/**
 * The sidebar's sections, moved about by their headings: up and down in the sidebar, or out of it to float over the view.
 * A click on a heading folds its section. Each kind of tab has its own arrangement, kept in this browser. Out of the
 * sidebar a section is a card, alone or joined with others, which src/ui/cards.tsx deals with. The headings of the panels
 * in those cards do the same as the sections' here.
 *
 * The sections themselves know nothing of it. They're the `section.panel` elements in the sidebar, known by their labels,
 * and stay where they are in the page: only their order, place and size are set, so nothing in them starts anew.
 */
interface Arrangement { order: string[]; folded: string[] }
type Kind = 'studio' | 'assembly' | 'drawing';

const KEY = 'schmishape.sidebar', WIDTH_KEY = 'schmishape.sidebar.width';
const NARROWEST = 180, WIDEST = 480;

const empty = (): Arrangement => ({ order: [], folded: [] });
function read(): Partial<Record<Kind, Arrangement>> {
  try {
    const all = JSON.parse(localStorage.getItem(KEY) ?? '{}'), out: Partial<Record<Kind, Arrangement>> = {};
    for (const kind of ['studio', 'assembly', 'drawing'] as const) {
      const a = all?.[kind];
      if (!a) continue;
      const names = (l: unknown) => (Array.isArray(l) ? l.filter((x): x is string => typeof x === 'string') : []);
      out[kind] = { order: names(a.order), folded: names(a.folded) };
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

let side!: HTMLElement, kindNow: () => Kind = () => 'studio';
const now = () => (all[kindNow()] ??= empty());
const sections = () => [...side.children].filter((e): e is HTMLElement => e.matches('section.panel'));
/** What it's called among the cards. A section that several kinds of tab have floats in each by itself. */
const cardName = (s: Element) => `${kindNow()}/${nameOf(s)}`;
const winOf = (s: HTMLElement): Win => ({ name: cardName(s), el: s, head: headOf(s)!, side: true });
/** In the order they're shown: those moved as they were left, and one that's new after the one it follows by itself. */
const inOrder = () => {
  const list = sections(), { order } = now(), out = list.filter((s) => order.includes(nameOf(s))).sort((a, b) => order.indexOf(nameOf(a)) - order.indexOf(nameOf(b)));
  if (!out.length) return list;
  list.forEach((s, i) => { if (!out.includes(s)) out.splice(i ? out.indexOf(list[i - 1]) + 1 : 0, 0, s); });
  return out;
};
const docked = () => inOrder().filter((s) => !cardOf(cardName(s)));

function arrangeSide() {
  const a = now(), list = inOrder();
  let first = true;
  list.forEach((s, i) => {
    const floats = !!cardOf(cardName(s)), head = headOf(s);
    s.style.order = String(i);
    s.classList.toggle('folded', !ownFold(s) && a.folded.includes(nameOf(s)));
    s.classList.toggle('first', !floats && first);
    if (!floats) first = false;
    if (head && head.tabIndex !== 0) head.tabIndex = 0;
    if (!ownFold(s)) head?.setAttribute('aria-expanded', String(!s.classList.contains('folded')));
  });
}
const changed = () => { keep(); cardsChanged(); };

const sideFolded = (s: Element) => { const own = ownFold(s); return own ? own.getAttribute('aria-label') === 'Show shared variables' : s.classList.contains('folded'); };
function foldSide(s: Element, folded: boolean) {
  const own = ownFold(s), a = now(), name = nameOf(s);
  if (own) return own.click();
  a.folded = folded ? [...a.folded, name] : a.folded.filter((n) => n !== name);
  changed();
}
/** Puts it in the sidebar, before the section that's `slot`th there without it. */
function dock(s: HTMLElement, slot: number) {
  const rest = docked().filter((x) => x !== s), before = rest[slot], list = inOrder().filter((x) => x !== s);
  list.splice(before ? list.indexOf(before) : list.length, 0, s);
  now().order = list.map(nameOf);
  keep();
  putBack(winOf(s));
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
const into = (s: HTMLElement): SideDrop => ({
  at: (m) => {
    const p = side.closest('.left-panel')!.getBoundingClientRect();
    const over = p.width > 0 && m.clientX > p.left - 20 && m.clientX < p.right + 20 && m.clientY > p.top - 40 && m.clientY < p.bottom + 60;
    return over ? slotAt(docked().filter((x) => x !== s), m.clientY) : null;
  },
  mark: (slot) => mark(slot, s),
  put: (slot) => dock(s, slot),
});

// ----- What a heading does, in the sidebar and in the cards alike -----

const [menu, setMenu] = createSignal<{ x: number; y: number; items: (MenuItem | null)[] } | null>(null);
/** The sections it's among: those in the sidebar, or in its card. */
const among = (w: Win) => (w.side && !cardOf(w.name) ? docked().map(winOf) : mates(w));

function down(e: PointerEvent) {
  const w = winAt(e);
  if (w) drag(e, w, undefined, w.side ? into(w.el) : undefined, () => fold(w));
}
function shift(w: Win, by: number) {
  if (cardOf(w.name)) shiftInCard(w, by);
  else {
    const list = docked(), at = list.indexOf(w.el), to = at + by;
    if (at < 0 || to < 0 || to >= list.length) return;
    dock(w.el, to);
  }
  w.head.focus();
}
function float(w: Win) {
  const b = w.el.getBoundingClientRect(), panel = side.closest('.left-panel')!.getBoundingClientRect(), card = cardOf(w.name);
  // Beside where it is now, on the side where the view is.
  const x = !card ? panel.right + 12 : b.left - b.width - 20 > panel.right ? b.left - b.width - 20 : b.right + 20;
  floatAt(w, x, b.top, b.width);
  cardsChanged();
}
function openMenu(e: MouseEvent) {
  const w = winAt(e, true);
  // A panel in its usual place has nothing to choose.
  if (!w || (!w.side && !outOfDock(w))) return;
  e.preventDefault();
  const list = among(w), at = list.findIndex((x) => x.name === w.name), inSidebar = w.side && !cardOf(w.name), several = inSidebar || list.length > 1;
  setMenu({ x: e.clientX, y: e.clientY, items: [
    ...(w.side || several ? [
      { label: isFolded(w) ? 'Unfold' : 'Fold', command: 'section.fold', run: () => fold(w) },
      { label: 'Fold the others', command: 'section.others', run: () => { for (const x of several ? list : sections().map(winOf)) fold(x, x.name !== w.name); } },
      null,
    ] : []),
    ...(several ? [
      { label: 'Move up', keys: 'Alt ↑', command: 'section.up', disabled: at === 0, run: () => shift(w, -1) },
      { label: 'Move down', keys: 'Alt ↓', command: 'section.down', disabled: at === list.length - 1, run: () => shift(w, 1) },
      { label: inSidebar ? 'Float over the view' : 'Float by itself', command: 'section.float', run: () => float(w) },
    ] : []),
    ...(inSidebar ? [] : [{ label: w.side ? 'Put back in the sidebar' : 'Put back on the right', command: 'section.dock', run: () => putBack(w) }]),
    ...(w.side ? [null, { label: 'Reset the sidebar', command: 'section.reset', run: () => { for (const s of sections()) putBack(winOf(s)); all[kindNow()] = empty(); setWidth(null); changed(); } }] : []),
  ] });
}
function onKey(e: KeyboardEvent) {
  const w = winAt(e);
  if (!w || e.target !== w.head) return;
  if (e.key === 'Enter' || e.key === ' ') fold(w);
  else if (e.altKey && e.key === 'ArrowUp') shift(w, -1);
  else if (e.altKey && e.key === 'ArrowDown') shift(w, 1);
  else return;
  e.preventDefault();
  e.stopPropagation();
}
/** A button in a folded section's heading, as for adding a variable, needs the section open. */
function onClick(e: MouseEvent) {
  const w = winAt(e, true);
  if (w?.side && w.el.classList.contains('folded') && (e.target as HTMLElement).closest('button')) fold(w, false);
}

export function Sections(props: { kind: () => Kind; children: any }) {
  onMount(() => {
    kindNow = () => props.kind();
    setSide({ wins: () => sections().filter(headOf).map(winOf), arrange: arrangeSide, isFolded: sideFolded, fold: foldSide });
    onCleanup(() => setSide(null));
  });
  return (
    <>
      <aside class="sidebar" ref={(el) => { side = el; }} onPointerDown={down} onContextMenu={openMenu} onKeyDown={onKey} on:click={{ handleEvent: onClick, capture: true }}>{props.children}</aside>
      <Show when={menu()}>{(m) => <ContextMenu {...m()} close={() => setMenu(null)} />}</Show>
    </>
  );
}
/** The dock under the view cube, whose panels can be taken out and joined as the sections can. */
export const Panels = (props: { children: any }) => <Dock onPointerDown={down} onContextMenu={openMenu} onKeyDown={onKey}>{props.children}</Dock>;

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
