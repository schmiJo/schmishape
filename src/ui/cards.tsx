import { createSignal, For, Index, onCleanup, onMount, Show } from 'solid-js';
import { activeTabId } from '../store/tabs';
import { mode } from '../store/ui';

/**
 * The cards that float over the view: a window by itself, or several joined into one with a section for each. A window is
 * a section taken out of the sidebar, or a panel from the dock under the view cube, marked there with `data-card`.
 *
 * Like the sidebar's sections, the windows know nothing of it and stay where they are in the page. Only their place and
 * size are set, over a sheet that's the card, so nothing in them starts anew when they're joined or dragged out.
 */
export interface Card {
  /** The windows joined in it, from the top. Those that are closed stay in it, for when they're opened again. */
  names: string[];
  /** Where it floats. A card without a place is in the dock, among the panels there. */
  x?: number; y?: number; w?: number;
  /** The heights given to windows. The others are as tall as what's in them. */
  h: Record<string, number>;
  /** The one with the highest lies over the others. */
  z: number;
}
export interface Win { name: string; el: HTMLElement; head: HTMLElement; side: boolean }
/** What the sidebar has to say of its sections, set by src/ui/sections.tsx. */
export interface Side { wins: () => Win[]; arrange: () => void; isFolded: (el: HTMLElement) => boolean; fold: (el: HTMLElement, folded: boolean) => void }
/** A place in the sidebar for the window being dragged. */
export interface SideDrop { at: (m: PointerEvent) => number | null; mark: (slot: number | null) => void; put: (slot: number) => void }

const KEY = 'schmishape.cards', OLD = 'schmishape.sidebar';
const EDGE = 8, STRIP = 12, LEAST = 36, NARROWEST = 180;
/** How far the pointer goes before it's a drag, how far a window has to go to leave the dock, and how near to a card counts as on it. */
const FAR = 4, LOOSE = 24, NEAR = 12;

const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), Math.max(lo, hi));
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

function read(): { cards: Card[]; folded: Set<string> } {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? 'null'), seen = new Set<string>(), out: Card[] = [];
    if (!saved) {
      // Sections that floated before there were cards.
      const side = JSON.parse(localStorage.getItem(OLD) ?? '{}') ?? {};
      for (const kind of ['studio', 'assembly', 'drawing']) for (const [label, f] of Object.entries((side[kind]?.floats ?? {}) as Record<string, { x: number; y: number; w?: number; h?: number }>)) {
        const name = `${kind}/${label}`;
        if (finite(f?.x) && finite(f?.y)) out.push({ names: [name], x: f.x, y: f.y, w: finite(f.w) ? f.w : undefined, h: finite(f.h) ? { [name]: f.h } : {}, z: out.length });
      }
      return { cards: out, folded: new Set() };
    }
    for (const c of Array.isArray(saved.cards) ? saved.cards : []) {
      const names = (Array.isArray(c?.names) ? c.names : []).filter((n: unknown): n is string => typeof n === 'string' && !seen.has(n) && !!seen.add(n));
      const h = Object.fromEntries(Object.entries(c?.h ?? {}).filter(([n, v]) => names.includes(n) && finite(v))) as Record<string, number>;
      const floats = finite(c?.x) && finite(c?.y);
      if (names.length) out.push({ names, x: floats ? c.x : undefined, y: floats ? c.y : undefined, w: finite(c?.w) ? c.w : undefined, h, z: finite(c?.z) ? c.z : 0 });
    }
    return { cards: out, folded: new Set((Array.isArray(saved.folded) ? saved.folded : []).filter((n: unknown) => typeof n === 'string')) };
  } catch { return { cards: [], folded: new Set() }; }
}
let { cards, folded } = read();
const written = () => JSON.stringify({ cards, folded: [...folded] });
const keep = () => { try { localStorage.setItem(KEY, written()); } catch { /* It only costs remembering this for next time. */ } };
keep();

let side: Side | null = null, dock: HTMLElement | undefined;
export const setSide = (s: Side | null) => { side = s; };

// ----- Which windows are open, and in which card -----

const dockWins = (): Win[] => (dock ? [...dock.children].flatMap((el) => {
  const name = (el as HTMLElement).dataset.card, head = el.querySelector<HTMLElement>(':scope > header');
  return name && head ? [{ name, el: el as HTMLElement, head, side: false }] : [];
}) : []);
const windows = () => [...(side?.wins() ?? []), ...dockWins()];
export const cardOf = (name: string) => cards.find((c) => c.names.includes(name));
const shownIn = (card: Card, all = windows()) => card.names.flatMap((n) => all.find((w) => w.name === n) ?? []);
/** The windows it shares a card with, itself among them, from the top. */
export const mates = (w: Win) => { const c = cardOf(w.name); return c ? shownIn(c) : [w]; };
/** A panel of the dock that has a place of its own, or isn't alone in its card. */
export const outOfDock = (w: Win) => cardOf(w.name)?.x !== undefined || mates(w).length > 1;
/** The window whose heading was meant, unless it was a button in there. */
export function winAt(e: Event, buttons = false) {
  const at = e.target as HTMLElement;
  if (!buttons && at.closest('button, input, select, textarea, a')) return null;
  return windows().find((w) => w.head.contains(at)) ?? null;
}

export const isFolded = (w: Win) => (w.side ? !!side?.isFolded(w.el) : w.el.classList.contains('folded'));
export function fold(w: Win, to = !isFolded(w)) {
  if (to === isFolded(w)) return;
  if (w.side) return side!.fold(w.el, to);
  // One that's alone is never folded, as it's closed instead.
  if (mates(w).length < 2) return;
  if (to) folded.add(w.name); else folded.delete(w.name);
  changed();
}

/** Without cards that say nothing: empty ones, and a panel alone in the dock, where it is anyway. */
const prune = () => { cards = cards.filter((c) => c.names.length > 1 || (c.names.length && (c.x !== undefined || c.names[0].includes('/')))); };
export const changed = () => { prune(); keep(); arrange(); };
function raise(card: Card) {
  const top = Math.max(0, ...cards.filter((c) => c !== card).map((c) => c.z));
  if (card.z > top || cards.length < 2) return false;
  card.z = top + 1;
  return true;
}
/** Takes windows out of their cards, but not out of `but`. */
function takeOut(names: string[], but?: Card) {
  for (const c of cards) {
    if (c === but || !c.names.some((n) => names.includes(n))) continue;
    c.names = c.names.filter((n) => !names.includes(n));
    for (const n of names) delete c.h[n];
  }
}
/** Has a window float by itself. */
export function floatAt(w: Win, x: number, y: number, width: number) {
  takeOut([w.name]);
  const card: Card = { names: [w.name], x, y, w: width, h: {}, z: 0 };
  cards.push(card);
  raise(card);
  return card;
}
/** Back where it's from: the sidebar's sections into the sidebar and the panels into the dock. */
export function putBack(w: Win) { takeOut([w.name]); changed(); }
function dockCard(card: Card) {
  if (card.names.every((n) => n.includes('/'))) card.names = [];
  else { card.x = card.y = card.w = undefined; }
  changed();
}
export function shift(w: Win, by: number) {
  const card = cardOf(w.name), shown = mates(w), to = shown[shown.findIndex((x) => x.name === w.name) + by];
  if (!card || !to) return;
  const rest = card.names.filter((n) => n !== w.name);
  rest.splice(rest.indexOf(to.name) + (by > 0 ? 1 : 0), 0, w.name);
  card.names = rest;
  changed();
}

// ----- Laying them out -----

interface Laid { card: Card; shown: Win[]; rect: { x: number; y: number; w: number; h: number }; heights: number[] }
let laid: Laid[] = [];
const parts = new Map<Card, { sheet: HTMLElement; over: HTMLElement; setSplits: (at: { i: number; y: number }[]) => void }>();
const [frames, setFrames] = createSignal<Card[]>([]);

/** How tall what's in a window is, kept until something in it changes. To find out it's let go for a moment, which would scroll it to the top. */
const sizes = new WeakMap<HTMLElement, { as: string; h: number }>();
const scrolled = new Set<Element>();
let restore: [Element, number][] = [];
function natural(el: HTMLElement) {
  const as = `${el.style.width} ${el.className}`, was = sizes.get(el);
  if (was?.as === as) return was.h;
  for (const x of scrolled) { if (!x.isConnected) scrolled.delete(x); else if (el.contains(x) && x.scrollTop) restore.push([x, x.scrollTop]); }
  const before = el.style.height;
  el.style.height = 'auto';
  const h = Math.ceil(el.getBoundingClientRect().height);
  el.style.height = before;
  sizes.set(el, { as, h });
  return h;
}

/** Heights that fit in `room`: the tallest give way first, so small ones stay whole. */
function squeeze(want: number[], fixed: boolean[], room: number) {
  const out = want.slice(), total = (l: number[]) => l.reduce((t, v) => t + v, 0);
  if (total(want) <= room) return out;
  let lo = LEAST, hi = Math.max(...want);
  const cut = (level: number) => want.map((v, i) => (fixed[i] ? v : Math.min(v, Math.floor(level))));
  while (hi - lo > 0.5) { const mid = (lo + hi) / 2; if (total(cut(mid)) > room) hi = mid; else lo = mid; }
  const fit = cut(lo), last = fit.reduce((l, v, i) => (v < want[i] ? i : l), -1);
  if (last >= 0) fit[last] = Math.min(want[last], Math.max(LEAST, fit[last] + room - total(fit)));
  return fit;
}

/** The top and bottom of what's free for a card there: under the bar along the top, and over the tools and the readout. */
function free(x: number, w: number): [number, number] {
  const box = (sel: string) => { const b = document.querySelector(sel)?.getBoundingClientRect(); return b?.height && b.width ? b : null; };
  let bottom = innerHeight - EDGE;
  for (const sel of ['.toolbar', '.readout']) { const b = box(sel); if (b && b.left < x + w && b.right > x) bottom = Math.min(bottom, b.top - EDGE); }
  return [(box('.topbar')?.bottom ?? 0) + EDGE, bottom];
}

const PLACED = ['left', 'top', 'width', 'height', 'z-index'], STATES = ['stacked', 'joined', 'upper', 'lower'];
let open: Set<string> | null = null, lastPlace = '';

export function arrange() {
  if (!dock) return;
  side?.arrange();
  const all = windows(), names = new Set(all.map((w) => w.name)), place = `${mode()} ${activeTabId()}`;
  // One that was closed is opened to be looked at, so unfolded. One that only made way for a sketch or a tab stays as it is.
  if (place === lastPlace) for (const n of open ?? []) if (!names.has(n)) folded.delete(n);
  lastPlace = place;
  const next: Laid[] = [];
  for (const card of cards) {
    const shown = shownIn(card, all);
    if (!shown.length || (card.x === undefined && shown.length === 1 && !shown[0].side)) continue;
    if (open && shown.some((w) => !open!.has(w.name))) raise(card);
    next.push({ card, shown, rect: { x: 0, y: 0, w: 0, h: 0 }, heights: [] });
  }
  open = names;
  const inCard = new Set(next.flatMap((l) => l.shown.map((w) => w.name)));
  for (const { name, el, head, side: s } of all) {
    if (inCard.has(name)) continue;
    if (el.classList.contains('stacked')) { el.classList.remove(...STATES, 'floating'); for (const k of PLACED) el.style.removeProperty(k); }
    if (!s) { el.classList.remove('folded'); head.removeAttribute('tabindex'); head.removeAttribute('aria-expanded'); }
  }
  // In the dock a card stands where the first of its panels would.
  const order = new Map([...dock.children].map((el, i) => [el, i + 1]));
  for (const [el, i] of order) if (!(el as HTMLElement).matches('.dialog, [class^=stack]')) (el as HTMLElement).style.order = String(i);
  laid = next;
  if (next.length !== frames().length || next.some((l, i) => l.card !== frames()[i])) setFrames(next.map((l) => l.card));
  // While the page is only being made, the sheets come a moment later.
  if (next.some((l) => !parts.has(l.card))) return queueMicrotask(arrange);

  const height = new Map<Laid, number[]>();
  for (const l of next) {
    const { card, shown } = l, sheet = parts.get(card)!.sheet, joined = shown.length > 1, floats = card.x !== undefined;
    sheet.classList.toggle('floating', floats);
    const w = Math.round(floats ? clamp(card.w ?? dock.clientWidth, NARROWEST, innerWidth - 2 * EDGE) : dock.clientWidth);
    shown.forEach(({ el, head, name, side: s }, i) => {
      el.classList.add('stacked');
      el.classList.toggle('joined', joined);
      el.classList.toggle('upper', i === 0);
      el.classList.toggle('lower', i === shown.length - 1);
      // For src/ui/layout.ts a panel only covers the dock's side of the view while it's in there.
      el.classList.toggle('floating', s || floats);
      if (!s) {
        el.classList.toggle('folded', joined && folded.has(name));
        if (joined) { head.tabIndex = 0; head.setAttribute('aria-expanded', String(!folded.has(name))); } else { head.removeAttribute('tabindex'); head.removeAttribute('aria-expanded'); }
      }
      el.style.width = `${w - 2}px`;
    });
    const shut = shown.map(isFolded), want = shown.map((x, i) => (shut[i] ? natural(x.el) : Math.max(LEAST, card.h[x.name] ?? natural(x.el))));
    height.set(l, want);
    const rest = 2 + (joined ? STRIP : 0), tall = rest + want.reduce((t, v) => t + v, 0), least = rest + want.reduce((t, v, i) => t + (shut[i] ? v : Math.min(v, LEAST)), 0);
    if (floats) {
      // Near the bottom it moves up only so far that something can be seen in each section.
      const some = 100 + 90 * shut.filter((x) => !x).length;
      // What's saved stays as it was left, so a window that shrinks and grows back puts it back.
      const x = Math.round(clamp(card.x!, EDGE, innerWidth - EDGE - w)), [top, bottom] = free(x, w);
      const y = Math.round(clamp(card.y!, top, bottom - Math.min(tall, Math.max(some, least))));
      l.rect = { x, y, w, h: Math.max(least, Math.min(tall, Math.floor(bottom - y))) };
      Object.assign(sheet.style, { left: `${x}px`, top: `${y}px`, width: `${w}px`, height: `${l.rect.h}px`, minHeight: '' });
    } else {
      const at = Math.min(...shown.map((x) => (x.side ? 99 : order.get(x.el)!)));
      Object.assign(sheet.style, { left: '', top: '', width: '', height: `${tall}px`, minHeight: `${least}px`, order: String(at) });
    }
  }
  const by = [...next].sort((a, b) => Number(a.card.x !== undefined) - Number(b.card.x !== undefined) || a.card.z - b.card.z);
  for (const l of next) {
    const { card, shown, rect } = l, { sheet, over, setSplits } = parts.get(card)!, joined = shown.length > 1;
    if (card.x === undefined) { const b = sheet.getBoundingClientRect(); Object.assign(rect, { x: b.left, y: b.top, w: b.width, h: b.height }); }
    const z = card.x === undefined ? 1 : 3 + 2 * Math.min(by.indexOf(l), 12);
    sheet.style.zIndex = String(z);
    l.heights = squeeze(height.get(l)!, shown.map(isFolded), rect.h - 2 - (joined ? STRIP : 0));
    let y = rect.y + 1 + (joined ? STRIP : 0);
    const splits: { i: number; y: number }[] = [], shut = shown.map(isFolded);
    shown.forEach(({ el }, i) => {
      Object.assign(el.style, { left: `${rect.x + 1}px`, top: `${y}px`, height: `${l.heights[i]}px`, zIndex: String(z + 1) });
      if (i && shut.slice(0, i).includes(false) && shut.slice(i).includes(false)) splits.push({ i, y: y - rect.y });
      y += l.heights[i];
    });
    Object.assign(over.style, { left: `${rect.x}px`, top: `${rect.y}px`, width: `${rect.w}px`, height: `${rect.h}px`, zIndex: String(z + 1) });
    over.classList.toggle('joined', joined);
    over.classList.toggle('in-dock', card.x === undefined);
    setSplits(splits);
  }
  for (const [el, at] of restore) el.scrollTop = at;
  restore = [];
}
let asked = 0;
const soon = () => { asked ||= requestAnimationFrame(() => { asked = 0; arrange(); }); };

// ----- Dragging -----

interface Drop { win: string; before: boolean; box: DOMRect; y: number; own: boolean }
const [drop, setDrop] = createSignal<Drop | null>(null);
/** Keeps the place in the dock of what's dragged out of it, so the others don't move under the pointer. */
const [gap, setGap] = createSignal<{ order: string; h: number } | null>(null);

/** Where windows let go of at a point would be joined: above or below which other. */
function dropAt(x: number, y: number, dragged: string[], only?: Card): Drop | null {
  const all = windows(), stacks = laid.map((l) => ({ wins: l.shown, box: parts.get(l.card)!.sheet.getBoundingClientRect(), z: l.card.x === undefined ? -1 : l.card.z, card: l.card as Card | null }));
  if (!only) for (const w of all) if (!w.side && !w.el.classList.contains('stacked')) stacks.push({ wins: [w], box: w.el.getBoundingClientRect(), z: -1, card: null });
  let best: { s: (typeof stacks)[number]; far: number } | null = null;
  for (const s of stacks) {
    if (only && s.card !== only) continue;
    s.wins = s.wins.filter((w) => !dragged.includes(w.name));
    const far = Math.max(s.box.left - x, x - s.box.right, s.box.top - y, y - s.box.bottom, 0);
    if (s.wins.length && far <= NEAR && (!best || far < best.far || (far === best.far && s.z > best.s.z))) best = { s, far };
  }
  if (!best) return null;
  const { wins, box } = best.s, boxes = wins.map((w) => w.el.getBoundingClientRect()), at = boxes.findIndex((b) => y < b.top + b.height / 2);
  return at < 0 ? { win: wins.at(-1)!.name, before: false, box, y: boxes.at(-1)!.bottom, own: !!only } : { win: wins[at].name, before: true, box, y: boxes[at].top, own: !!only };
}
function join(names: string[], to: Drop) {
  let card = cardOf(to.win);
  if (!card) cards.push((card = { names: [to.win], h: {}, z: 0 }));
  takeOut(names, card);
  const rest = card.names.filter((n) => !names.includes(n));
  rest.splice(rest.indexOf(to.win) + (to.before ? 0 : 1), 0, ...names);
  card.names = rest;
  raise(card);
}

/** Drags a window by its heading, or with `whole` the card by the strip above its sections. Let go at once it was a click. */
export function drag(e: PointerEvent, w: Win | null, whole?: Card, sidebar?: SideDrop, click?: () => void) {
  if (e.button !== 0) return;
  e.preventDefault();
  let own = whole ?? cardOf(w!.name);
  const alone = !!whole || (own ? shownIn(own).length < 2 : false), names = alone ? own!.names : [w!.name];
  const sheet = alone ? laid.find((l) => l.card === own) && parts.get(own!)?.sheet : null;
  const at = (sheet ?? w!.el).getBoundingClientRect();
  // A section is within the line around its card, and a panel in the dock has that line itself.
  const line = sheet || !(w!.side || own) ? 0 : 1, box = new DOMRect(at.x - line, at.y - line, at.width + 2 * line, at.height);
  const grip = { x: Math.min(e.clientX - box.left, 160), y: e.clientY - box.top };
  // Whether it leaves a gap in the dock, where it goes back to unless it's really taken away.
  const fromDock = alone ? own!.x === undefined : !own && !w!.side;
  const before = written();
  let moving = false, card: Card | null = null, slot: number | null = null, x = 0, y = 0;

  const move = (m: PointerEvent) => {
    if (m.pointerId !== e.pointerId) return;
    if (!moving && Math.hypot(m.clientX - e.clientX, m.clientY - e.clientY) < FAR) return;
    moving = true;
    [x, y] = [m.clientX, m.clientY];
    document.body.classList.add('dragging-feature');
    // Within its own card, or the sidebar, it stays and a line shows where it would go. Out of there it goes along.
    let to = !card && own && !alone ? dropAt(x, y, names, own) : null;
    slot = to ? null : sidebar?.at(m) ?? null;
    if (!card && !to && (slot === null || own)) {
      if (fromDock) setGap({ order: (sheet ?? w!.el).style.order, h: box.height });
      if (alone) { card = own!; card.w ??= box.width; raise(card); } else card = floatAt(w!, 0, 0, box.width);
    }
    if (card) {
      card.x = x - grip.x;
      card.y = y - grip.y;
      arrange();
      to = dropAt(x, y, names);
      // A card that floats over the sidebar is what's meant there, but one in the dock is never near it.
      if (to) slot = null;
      parts.get(card)?.sheet.classList.add('moving');
    }
    for (const o of windows()) o.el.classList.toggle('moving', names.includes(o.name));
    setDrop(to);
    sidebar?.mark(slot);
  };
  const end = (put: boolean) => {
    window.removeEventListener('pointermove', move, true);
    window.removeEventListener('pointerup', up, true);
    window.removeEventListener('pointercancel', cancel, true);
    window.removeEventListener('keydown', key, true);
    if (!moving) { if (put) click?.(); return; }
    document.body.classList.remove('dragging-feature');
    for (const o of windows()) o.el.classList.remove('moving');
    if (card) parts.get(card)?.sheet.classList.remove('moving');
    const to = drop();
    setDrop(null);
    setGap(null);
    sidebar?.mark(null);
    const back = !put || (fromDock && !to && slot === null && Math.hypot(x - e.clientX, y - e.clientY) < LOOSE);
    if (back) {
      const was = JSON.parse(before);
      cards = was.cards;
      folded = new Set(was.folded);
    } else if (to) join(names, to);
    else if (slot !== null) { takeOut([w!.name]); return sidebar!.put(slot); }
    else if (card) { const at = laid.find((l) => l.card === card)?.rect; if (at) { card.x = at.x; card.y = at.y; } }
    changed();
  };
  // A quick flick may be let go of before the last move was told.
  const up = (u: PointerEvent) => { if (u.pointerId === e.pointerId) { move(u); end(true); } };
  const cancel = () => end(false);
  const key = (k: KeyboardEvent) => { if (k.key !== 'Escape') return; k.preventDefault(); k.stopImmediatePropagation(); end(false); };
  window.addEventListener('pointermove', move, true);
  window.addEventListener('pointerup', up, true);
  window.addEventListener('pointercancel', cancel, true);
  window.addEventListener('keydown', key, true);
}

/** Drags an edge of a card, or with `split` the line above its section of that number. */
function resize(e: PointerEvent, card: Card, grip: string, split = 0) {
  const l = laid.find((o) => o.card === card);
  if (e.button !== 0 || !l) return;
  e.preventDefault();
  e.stopPropagation();
  const el = e.currentTarget as HTMLElement, { rect, shown } = l, from = l.heights.slice(), wide = shown.map((w) => !isFolded(w));
  const right = rect.x + rect.w, room = free(rect.x, rect.w)[1] - rect.y - rect.h;
  /** The one that gives way above the line, and the one below it. */
  const a = wide.lastIndexOf(true, split - 1), b = wide.indexOf(true, split);
  const move = (m: PointerEvent) => {
    const dx = m.clientX - e.clientX, dy = m.clientY - e.clientY, to = from.slice();
    if (grip.includes('e')) card.w = clamp(rect.w + dx, NARROWEST, innerWidth - EDGE - rect.x);
    if (grip.includes('w')) { card.w = clamp(rect.w - dx, NARROWEST, right - EDGE); card.x = right - card.w; }
    if (grip === 'split') {
      const d = clamp(dy, LEAST - from[a], from[b] - LEAST);
      to[a] += d;
      to[b] -= d;
    } else if (grip.includes('s')) {
      // The last section takes it, and when that can't get smaller the ones above it.
      let d = Math.min(dy, room);
      for (let i = to.length - 1; i >= 0 && d; i--) if (wide[i]) { const h = Math.max(LEAST, to[i] + d); d -= h - to[i]; to[i] = h; if (d > 0) break; }
    }
    if (grip === 'split' || grip.includes('s')) shown.forEach((w, i) => { if (wide[i]) card.h[w.name] = to[i]; });
    arrange();
  };
  const done = () => { el.removeEventListener('pointermove', move); el.removeEventListener('lostpointercapture', done); changed(); };
  el.setPointerCapture(e.pointerId);
  el.addEventListener('pointermove', move);
  el.addEventListener('lostpointercapture', done);
}

/** The card itself, under its windows. */
function Sheet(props: { card: Card }) {
  let sheet!: HTMLDivElement, over!: HTMLDivElement;
  const [splits, setSplits] = createSignal<{ i: number; y: number }[]>([]);
  // The heights that were given go again, as the sidebar's width does.
  const asBefore = (e: Event) => { e.stopPropagation(); props.card.h = {}; changed(); };
  onCleanup(() => parts.delete(props.card));
  const ready = () => parts.set(props.card, { sheet, over, setSplits });
  return (
    <>
      <div class="stack" ref={(el) => { sheet = el; }} data-testid="card" />
      <div class="stack-over floating" ref={(el) => { over = el; ready(); }}>
        <div class="stack-strip" data-testid="card-strip" onPointerDown={(e) => drag(e, null, props.card)} onDblClick={() => dockCard(props.card)} />
{/* By their order, so the one that's being dragged stays while it moves. */}
        <Index each={splits()}>{(s) => <div class="stack-split" data-testid="card-split" style={{ top: `${s().y - 3}px` }} onPointerDown={(e) => resize(e, props.card, 'split', s().i)} onDblClick={asBefore} />}</Index>
        <For each={['e', 'w', 's', 'se', 'sw']}>{(g) => <div class={`stack-grip ${g}`} data-grip={g} onPointerDown={(e) => resize(e, props.card, g)} onDblClick={asBefore} />}</For>
      </div>
    </>
  );
}

/** The column under the view cube: the open dialog, and the panels that haven't been taken elsewhere. */
export function Dock(props: { children: any; onPointerDown: (e: PointerEvent) => void; onContextMenu: (e: MouseEvent) => void; onKeyDown: (e: KeyboardEvent) => void }) {
  onMount(() => {
    const el = dock!, panel = document.querySelector<HTMLElement>('.sidebar')!;
    const watched = new WeakSet<Element>(), sized = new ResizeObserver(soon);
    const watch = () => { for (const x of [el, ...el.children, ...document.querySelectorAll('.topbar, .toolbar-place, .readout')]) if (!watched.has(x)) { watched.add(x); sized.observe(x); } };
    const seen = new MutationObserver((list) => {
      let now = false;
      for (const r of list) {
        const at = r.target as Node;
        // A window was opened or closed, which is dealt with before it's drawn.
        if (at === el || at === panel) { if (r.type === 'childList') now = true; continue; }
        const inside = (at instanceof Element ? at : at.parentElement)?.closest<HTMLElement>('.stacked');
        // What's set on the window itself was set here.
        if (inside && inside !== at) { sizes.delete(inside); soon(); }
      }
      if (now) { arrange(); watch(); }
    });
    for (const x of [el, panel]) {
      seen.observe(x, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['class', 'style', 'open', 'hidden'] });
      x.addEventListener('scroll', (e) => scrolled.add(e.target as Element), { capture: true, passive: true });
      x.addEventListener('pointerdown', (e) => { const on = laid.find((l) => l.shown.some((w) => w.el.contains(e.target as Node)) || parts.get(l.card)?.over.contains(e.target as Node)); if (on && raise(on.card)) { keep(); arrange(); } }, true);
    }
    // Lists are as tall as they may be for the window's height, so all is measured again.
    const resized = () => { for (const l of laid) for (const w of l.shown) sizes.delete(w.el); arrange(); };
    window.addEventListener('resize', resized);
    queueMicrotask(() => { arrange(); watch(); });
    onCleanup(() => { seen.disconnect(); sized.disconnect(); window.removeEventListener('resize', resized); });
  });
  const back = (e: MouseEvent) => { const w = winAt(e), c = w && cardOf(w.name); if (c && !w.side && c.x !== undefined && mates(w).length < 2) dockCard(c); };
  return (
    <div class="dock" ref={(el) => { dock = el; }} onPointerDown={(e) => props.onPointerDown(e)} onContextMenu={(e) => props.onContextMenu(e)} onKeyDown={(e) => props.onKeyDown(e)} onDblClick={back}>
      {props.children}
      <Show when={gap()}>{(g) => <div class="stack-gap" style={{ order: g().order, height: `${g().h}px` }} />}</Show>
      <For each={frames()}>{(c) => <Sheet card={c} />}</For>
      <Show when={drop()}>
        {(d) => (
          <div class="stack-drop floating" classList={{ own: d().own }} data-testid="card-drop" style={{ left: `${d().box.left}px`, top: `${d().box.top}px`, width: `${d().box.width}px`, height: `${d().box.height}px` }}>
            <i style={{ top: `${clamp(d().y - d().box.top - 1, 1, d().box.height - 3)}px` }} />
          </div>
        )}
      </Show>
    </div>
  );
}
