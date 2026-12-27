import { createEffect, createMemo, createSelector, createSignal, For, on, onCleanup, onMount, Show, type JSX } from 'solid-js';
import { Portal } from 'solid-js/web';
import { extraDraft, mateDraft } from '../assembly/store';
import { checkDraft } from '../checks/ui';
import { command } from '../commands';
import { activeDef, leaveDialog } from '../features/dialog';
import { closePreview, openPreview, previewOpen } from '../preview/store';
import { session } from '../sketch/controller';
import { booted, doc, numberOr, ownParameters } from '../store/doc';
import { isFolderKey, linesOf, type Line } from '../store/folders';
import { closeStudio, openStudio, setStudioAt, studioAt, studioShown } from '../store/studio';
import { activateTab, activeTab, activeTabId, inDrawing, notStudio } from '../store/tabs';
import { documentsOpen, mode, setMode, toast } from '../store/ui';
import { envOf, gatherUses, usesIn, usesOf, type Gathered, type Use } from '../store/uses';
import { addVariable, deleteFolder, fold, isFolded, itemsOf, notesOf, putVariables, removeVariable, setNote, setVariable, shareVariable, unfoldTo, type Scope } from '../store/varfolders';
import { shared, sharedByName, validName, type Value } from '../store/variables';
import { near, problemWith, rowsPasted } from '../store/vartext';
import { unitsOf } from '../store/varunits';
import { valueOf } from '../store/worked';
import { ContextMenu, type MenuItem } from './ContextMenu';
import { Icon } from './icons';
import { configurationTools, midway, renameShared, shortNumber, variableItems } from './Sidebar';
import { busyWith, goTo, UsesLists } from './UsesPanel';
import { addingIn, deleteSeveral, dragged, drop, FolderRow, isDragged, landing, newFolder, renaming, setAddingIn, setRenaming, severalItems, startDrag, wasDragged } from './VariableTree';
import './variable-studio.css';

const COLUMNS = ['name', 'value', 'note', 'uses'] as const;
type Column = (typeof COLUMNS)[number];
interface Cell { key: string; col: Column }
/** Where the keyboard goes once a cell is taken. `stay` is for a click elsewhere, which has a place of its own. */
type Way = 'down' | 'right' | 'left' | 'stay';

/** The row for a new variable, and with a folder's id after it, the one in that folder. */
const ADD = '+';
const isAdd = (key: string) => key.startsWith(ADD);
/** What the folders' own signals tell the rows here from the sidebar's by. */
const PLACE = 'studio:';

// ---- What's under way ----

/** Changes go one after another, and typing doesn't wait for them. */
let tail: Promise<unknown> = Promise.resolve();
const [waiting, setWaiting] = createSignal(0);
function send<T>(run: () => Promise<T>): Promise<T> {
  setWaiting((n) => n + 1);
  const p = tail.then(run);
  tail = p.then(() => {}, () => {}).then(() => setWaiting((n) => n - 1));
  return p;
}
/** The same for a change of a list. One of a Part Studio's own isn't made in another that was opened meanwhile. */
function change<T>(scope: Scope, what: string, run: () => Promise<T>): Promise<T> {
  const tab = activeTabId();
  return send(() => {
    if (scope === 'own' && activeTabId() !== tab) throw new Error(`${what} stays as it was, as another tab was opened before it could be changed.`);
    return run();
  });
}

/** What's been typed in a cell and isn't in the document: on its way there, or with a reason why it can't be. */
interface Typed { text: string; why?: string }
const [typed, setTyped] = createSignal<ReadonlyMap<string, Typed>>(new Map());
const cellId = (scope: Scope, name: string, col: Column) => `${scope === 'own' ? activeTabId() : ''}/${name}/${col}`;
const note = (id: string, t: Typed | null) => setTyped((m) => { const out = new Map(m); if (t) out.set(id, t); else out.delete(id); return out; });

/** New variables on their way in, or refused. */
interface Coming { id: number; scope: Scope; tab: string; folder: string | null; name: string; value: Value; note: string; why?: string }
const [coming, setComing] = createSignal<Coming[]>([]);
let nextComing = 1;

interface Draft { name: string; value: string; note: string; why?: string }
const EMPTY: Draft = { name: '', value: '', note: '' };
const [drafts, setDrafts] = createSignal<Record<string, Draft>>({});
const [query, setQuery] = createSignal('');
/** Variables whose list of uses is open. */
const [unfolded, setUnfolded] = createSignal<string[]>([]);

const words = (e: unknown) => (e as Error).message;
const fail = (e: unknown) => toast(words(e), 'error');

// ---- The view ----

/** What needs the view itself, or has values in it that a change here would pass by. */
const wantsView = () => !!session() || mode() !== 'part' || !!activeDef() || !!mateDraft() || !!extraDraft() || !!checkDraft() || previewOpen();

/** All variables over the whole view: the document's shared ones, and beside them the open Part Studio's own. */
export function VariableStudio() {
  createEffect(on(studioShown, (now, was) => {
    if (!now || was) return;
    if (previewOpen()) closePreview();
    if (mode() === 'pick-plane') setMode('part');
    if (activeDef()) void leaveDialog();
    if (session() || mateDraft() || extraDraft() || checkDraft()) {
      toast(busyWith() ?? 'Close the open dialog first.');
      closeStudio();
    }
  }));
  createEffect(on(wantsView, (now) => { if (now) closeStudio(); }, { defer: true }));
  createEffect(on(activeTabId, (now, was) => { if (was && now !== was) closeStudio(); }, { defer: true }));
  const scope = (): Scope | null => (booted() && studioShown() ? (notStudio() ? 'shared' : studioShown()) : null);
  return <Show when={scope()} keyed>{(s) => <Studio scope={s} />}</Show>;
}

/** How many of each kind use it, and in how many tabs besides the open one. */
function tally(uses: Use[]) {
  const say = (n: number, one: string, many = `${one}s`) => (n ? [`${n} ${n === 1 ? one : many}`] : []);
  const of = (kind: Use['kind']) => uses.filter((u) => u.kind === kind).length;
  const told = of('dimension') + of('variable') + of('check');
  const features = uses.filter((u) => u.kind === 'feature');
  return [
    ...say(new Set(features.map((u) => `${u.tab}/${u.feature}`)).size, 'feature'),
    ...say(of('dimension'), 'dimension'),
    ...say(of('variable'), 'variable'),
    ...say(of('check'), 'check'),
    ...say(uses.length - features.length - told, 'more', 'more'),
    ...say(new Set(uses.flatMap((u) => (u.tab && u.tab !== activeTabId() ? [u.tab] : []))).size, 'other tab'),
  ].join(', ');
}

function Studio(props: { scope: Scope }) {
  // It starts anew for the other list.
  const scope = props.scope;
  let grid!: HTMLDivElement, scroll!: HTMLDivElement, search!: HTMLInputElement;
  const listOf = (s: Scope) => (s === 'shared' ? shared().map((v) => ({ name: v.name, value: v.value, now: v.now as number | undefined })) : ownParameters().map((p) => ({ name: p.name, value: p.value, now: doc.env[p.name] as number | undefined })));
  const table = createMemo(() => new Map(listOf(scope).map((v) => [v.name, v])));
  const notes = createMemo(() => notesOf(scope));

  // ---- Rows ----

  const asked = createMemo(() => query().trim().toLowerCase().split(/\s+/).filter(Boolean));
  const fits = (...texts: string[]) => { const all = texts.join(' ').toLowerCase(); return asked().every((w) => all.includes(w)); };
  /** The lines of a list that a search leaves: what fits it, all in a folder that does, and the folders around those. */
  const found = (s: Scope): Line[] => {
    const lines = linesOf(itemsOf(s), asked().length ? undefined : (id) => isFolded(s, id));
    if (!asked().length) return lines;
    const list = new Map(listOf(s).map((v) => [v.name, v])), said = notesOf(s), by = new Map(lines.map((l) => [l.key, l])), kept = new Set<string>();
    const around = (l: Line): Line[] => { const up = l.parent && by.get(`:${l.parent.id}`); return up ? [up, ...around(up)] : []; };
    for (const l of lines) {
      const over = around(l);
      const fit = l.folder ? fits(l.folder.name) : fits(l.name!, String(list.get(l.name!)?.value ?? ''), said[l.name!] ?? '');
      if (fit || over.some((f) => fits(f.folder!.name))) for (const x of [l, ...over]) kept.add(x.key);
    }
    return lines.filter((l) => kept.has(l.key));
  };
  const lines = createMemo(() => found(scope));
  const byKey = createMemo(() => new Map(lines().map((l) => [l.key, l])));
  const count = (s: Scope) => (asked().length ? found(s).filter((l) => !l.folder).length : listOf(s).length);
  const folderAdding = () => { const a = addingIn(); return a?.startsWith(PLACE) && byKey().has(`:${a.slice(PLACE.length)}`) ? a.slice(PLACE.length) : null; };
  /** Every row the keyboard goes over, from the top. */
  const rows = createMemo(() => [...lines().flatMap((l) => (l.folder && l.folder.id === folderAdding() ? [l.key, ADD + l.folder.id] : [l.key])), ADD]);

  const [cursor, setCursor] = createSignal<Cell>({ key: rows()[0], col: 'name' }, { equals: (a, b) => a.key === b.key && a.col === b.col });
  const at = createSelector(() => `${cursor().key} ${isFolderKey(cursor().key) ? '' : cursor().col}`);
  const [editing, setEditing] = createSignal<(Cell & { start: string; all: boolean }) | null>(null);
  const edits = createSelector(() => { const e = editing(); return e ? `${e.key} ${e.col}` : ''; });
  /** What's in the cell being typed in. */
  const [live, setLive] = createSignal('');
  const domId = (key: string, col: Column) => `studio-${isFolderKey(key) ? key : `${key}-${col}`}`;
  const show = () => requestAnimationFrame(() => document.getElementById(domId(cursor().key, cursor().col))?.scrollIntoView({ block: 'nearest', inline: 'nearest' }));
  const go = (key: string, col: Column = cursor().col) => { setRowsPicked([]); placed = true; setCursor({ key, col }); show(); };

  // ---- Whole rows ----

  /**
   * Rows selected as a whole, the cursor's among them, with Shift or Ctrl. It's always two or more: one alone is only the
   * cursor's cell, so that Delete and copying do to it what they always have.
   */
  const [rowsPicked, setRowsPicked] = createSignal<string[]>([]);
  const whole = createMemo(() => { const now = rowsPicked().filter((n) => byKey().has(n)); return now.length > 1 ? now : []; });
  const isWhole = createMemo(() => new Set(whole()));
  /** Where a range starts. */
  let anchor = '';
  /** Whether the cursor is where it is by a click or a key. Otherwise its row isn't one that was chosen. */
  let placed = false;
  const variableKeys = () => lines().filter((l) => !l.folder).map((l) => l.key);
  function pickRows(names: string[], key: string) {
    setRowsPicked(names.length > 1 ? names : []);
    placed = true;
    setCursor((c) => ({ key, col: c.col }));
    show();
  }
  /** From where it started to a row, over the folders between. */
  function pickTo(key: string, more: string[] = []) {
    if (!whole().length) anchor = placed ? cursor().key : key;
    const all = lines().map((l) => l.key), to = all.indexOf(key);
    if (!all.includes(anchor)) anchor = key;
    const from = all.indexOf(anchor), taken = all.slice(Math.min(from, to), Math.max(from, to) + 1).filter((k) => !isFolderKey(k));
    pickRows([...new Set([...more, ...taken])], key);
  }
  function pickWith(e: MouseEvent, key: string) {
    const now = whole().length ? whole() : placed && variableKeys().includes(cursor().key) ? [cursor().key] : [];
    if (e.shiftKey) return pickTo(key, e.ctrlKey || e.metaKey ? now : []);
    const left = now.includes(key) ? now.filter((n) => n !== key) : [...now, key];
    if (!left.length) return;
    pickRows(left, left.at(-1)!);
    anchor = left.includes(key) ? key : left.at(-1)!;
  }
  /** With Shift and the arrows. */
  function extend(by: number) {
    const all = variableKeys(), c = cursor().key, at = all.indexOf(c);
    if (at >= 0) return pickTo(all[Math.max(0, Math.min(all.length - 1, at + by))]);
    // From a folder, to the first one below or above it.
    const every = lines().map((l) => l.key), i = every.indexOf(c), next = i < 0 ? undefined : by > 0 ? every.slice(i).find((k) => !isFolderKey(k)) : every.slice(0, i).reverse().find((k) => !isFolderKey(k));
    if (next) pickTo(next); else step(by);
  }
  /** A change of the rows selected, after those under way. What was typed in one that's gone goes with it. */
  const withRows = (run: () => Promise<unknown>) => { const names = whole(); return change(scope, 'The list', run).then(() => { for (const n of names) if (!table().has(n)) forget(n); }); };
  const back = () => grid.focus({ preventScroll: true });
  // A row that goes leaves the cursor where it was. One that comes above the last line doesn't push that out of sight.
  createEffect(on(rows, (now, was) => {
    const c = cursor();
    if (!now.includes(c.key)) placed = false, setCursor({ ...c, key: now[Math.min(Math.max(0, was?.indexOf(c.key) ?? 0), now.length - 1)] });
    else if (isAdd(c.key) && was && now.length > was.length) show();
  }));
  createEffect(on(studioAt, (name) => {
    if (!name) return;
    setStudioAt(null);
    setQuery('');
    unfoldTo(scope, name);
    go(name, 'name');
  }));

  // ---- Values, units and uses ----

  const env = () => envOf(scope === 'shared' ? null : activeTabId());
  const comesTo = (text: string) => { const v = numberOr(text); return typeof v === 'number' ? v : v ? valueOf(v, env()) : undefined; };
  const uses = createMemo(() => gatherUses('shared'));
  const units = createMemo(() => unitsOf(uses()));
  const unitOf = (name: string) => units().get(scope === 'own' ? `${activeTabId()}/${name}` : `/${name}`) ?? '';
  const usedBy = (name: string) => usesIn({ ...uses(), scope, home: activeTabId() } as Gathered, name);
  const withUnit = (v: number, unit: string) => `${shortNumber(v)}${unit === '°' ? '°' : unit ? ` ${unit}` : ''}`;

  /** The names an expression in this list can use, with those on their way in. */
  const known = () => {
    const names = [...(scope === 'own' ? ownParameters().map((p) => p.name) : []), ...shared().map((v) => v.name), ...coming().filter((c) => !c.why && (c.scope === 'shared' || (scope === 'own' && c.tab === activeTabId()))).map((c) => c.name)];
    return [...new Set(names)];
  };
  const wrongWith = (value: Value, self: string) => problemWith(value, {
    self, names: known(),
    valueOf: (n) => table().get(n)?.value ?? sharedByName(n)?.value,
    others: scope === 'shared' && !notStudio() ? ownParameters().map((p) => p.name) : [],
  });

  // ---- Changes ----

  const textOf = (key: string, col: Column): string => {
    if (isAdd(key)) return col === 'uses' ? '' : (drafts()[scope + key] ?? EMPTY)[col];
    const t = typed().get(cellId(scope, key, col));
    if (t) return t.text;
    return col === 'name' ? key : col === 'value' ? String(table().get(key)?.value ?? '') : col === 'note' ? notes()[key] ?? '' : '';
  };
  /** Goes into a cell, at the end of what's there, or with `all`, so that typing writes over it. */
  function edit(key: string, col: Column, start?: string, all = false) {
    if (isFolderKey(key) || col === 'uses') return;
    if (col === 'name' && scope === 'own' && !isAdd(key)) return void toast('A Part Studio’s own variable keeps its name. A shared one can be renamed.');
    const text = start ?? textOf(key, col);
    setRowsPicked([]);
    placed = true;
    setCursor({ key, col });
    setLive(text);
    setEditing({ key, col, start: text, all });
    show();
  }
  const forget = (name: string) => { for (const col of COLUMNS) if (typed().has(cellId(scope, name, col))) note(cellId(scope, name, col), null); };

  function put(name: string, col: Column, text: string) {
    const id = cellId(scope, name, col), refuse = (why: string) => note(id, { text, why });
    const make = (run: () => Promise<unknown>, then?: () => void) => {
      const mine: Typed = { text };
      note(id, mine);
      change(scope, name, run).then(() => {
        // Unless it has been typed over since.
        if (typed().get(id) === mine) note(id, null);
        then?.();
      }, (e) => {
        if (typed().get(id) === mine) note(id, { text, why: words(e) });
      });
    };
    if (col === 'note') {
      if (text.trim() === (notes()[name] ?? '')) return note(id, null);
      return make(() => setNote(scope, name, text));
    }
    if (col === 'name') {
      const to = text.trim();
      if (!to || to === name) return note(id, null);
      if (!validName(to)) return refuse(`“${to}” can’t be a variable’s name. Use letters, digits and _, and no digit first.`);
      if (table().has(to)) return refuse(`There’s a variable ${to} already.`);
      return make(() => renameShared(name, to), () => { setRowsPicked((l) => l.map((n) => (n === name ? to : n))); if (cursor().key === name || !rows().includes(cursor().key)) { setCursor((c) => ({ key: to, col: c.col })); show(); } });
    }
    const value = numberOr(text);
    if (value === '' || value === table().get(name)?.value) return note(id, null);
    const why = wrongWith(value, name);
    if (why) return refuse(why);
    make(() => setVariable(scope, name, value));
  }

  /** Takes a new variable from its row, or says there what's missing or wrong. */
  function add(key: string) {
    const d = drafts()[scope + key] ?? EMPTY, name = d.name.trim(), value = numberOr(d.value);
    const say = (why: string | undefined, col: Column) => { setDrafts((all) => ({ ...all, [scope + key]: { ...d, why } })); edit(key, col); };
    if (!name) return say(undefined, 'name');
    if (!validName(name)) return say(`“${name}” can’t be a variable’s name. Use letters, digits and _, and no digit first.`, 'name');
    if (table().has(name) || coming().some((c) => c.name === name && c.scope === scope && !c.why)) return say(`There’s a variable ${name} already.`, 'name');
    if (scope === 'own' && sharedByName(name)) return say(`${name} is shared already, and can be used here as it is.`, 'name');
    if (value === '') return say(undefined, 'value');
    const why = wrongWith(value, name);
    if (why) return say(why, 'value');
    const c: Coming = { id: nextComing++, scope, tab: activeTabId(), folder: key.slice(1) || null, name, value, note: d.note.trim() };
    setComing((l) => [...l, c]);
    setDrafts((all) => ({ ...all, [scope + key]: EMPTY }));
    change(scope, name, () => addVariable(scope, name, value, c.folder, c.note)).then(
      () => setComing((l) => l.filter((x) => x.id !== c.id)),
      (e) => setComing((l) => l.map((x) => (x.id === c.id ? { ...x, why: words(e) } : x))),
    );
    edit(key, 'name');
  }

  function finish(text: string, way: Way) {
    const e = editing();
    if (!e) return;
    setEditing(null);
    if (way !== 'stay') back();
    if (isAdd(e.key)) {
      setDrafts((all) => ({ ...all, [scope + e.key]: { ...(all[scope + e.key] ?? EMPTY), [e.col]: text, why: undefined } }));
      if (way === 'stay') return;
      if (way === 'left') return e.col === 'name' ? step(-1) : edit(e.key, e.col === 'note' ? 'value' : 'name');
      const d = drafts()[scope + e.key];
      if (!d.name.trim() && !d.value.trim() && !d.note.trim()) { if (e.key !== ADD) setAddingIn(null); return; }
      if (e.col === 'name') return edit(e.key, 'value');
      if (e.col === 'value' && way === 'right') return edit(e.key, 'note');
      return add(e.key);
    }
    if (table().has(e.key)) put(e.key, e.col, text);
    if (way === 'right') sideways(1);
    else if (way === 'left') sideways(-1);
    else if (way === 'down') step(1);
  }
  const giveUp = () => { setEditing(null); back(); };

  function paste(text: string) {
    const key = cursor().key, line = byKey().get(key);
    const read = rowsPasted(text);
    if ('why' in read) return void toast(read.why, 'error');
    const names = read.rows.map((r) => r.name), all = [...known(), ...names], values = Object.fromEntries(read.rows.map((r) => [r.name, r.value]));
    for (const r of read.rows) {
      const why = scope === 'own' && sharedByName(r.name) && !table().has(r.name) ? `${r.name} is shared already, and can be used here as it is.`
        : problemWith(r.value, { self: r.name, names: all, valueOf: (n) => values[n] ?? table().get(n)?.value ?? sharedByName(n)?.value, others: scope === 'shared' && !notStudio() ? ownParameters().map((p) => p.name) : [] });
      if (why) return void toast(`Nothing was pasted. Row ${r.line}: ${why}`, 'error');
    }
    const folder = isAdd(key) ? key.slice(1) || null : line?.folder?.id ?? line?.parent?.id ?? null;
    const fresh = names.filter((n) => !table().has(n)).length, over = names.length - fresh;
    const said = [fresh ? `${fresh} added` : '', over ? `${over} changed` : ''].filter(Boolean).join(', ');
    const texts = Object.fromEntries(read.rows.flatMap((r) => (r.note ? [[r.name, r.note]] : [])));
    change(scope, 'The list', () => putVariables(scope, values, texts, folder)).then(
      () => { for (const n of names) forget(n); toast(`${names.length} ${names.length === 1 ? 'variable' : 'variables'} pasted: ${said}.`); },
      (e) => toast(`Nothing was pasted. ${words(e)}`, 'error'),
    );
  }
  function copied(): string {
    const { key, col } = cursor(), row = (n: string) => [n, String(table().get(n)?.value ?? ''), notes()[n] ?? ''].join('\t').trimEnd();
    if (whole().length) return variableKeys().filter((k) => isWhole().has(k)).map(row).join('\n');
    if (isAdd(key)) return '';
    const folder = byKey().get(key)?.folder;
    if (folder) return linesOf(folder.items).flatMap((l) => (l.name ? [row(l.name)] : [])).join('\n');
    return col === 'name' ? row(key) : col === 'uses' ? tally(usedBy(key)) : textOf(key, col);
  }

  // ---- The keyboard ----

  function step(by: number) {
    const all = rows(), c = cursor(), to = all[Math.max(0, Math.min(all.length - 1, all.indexOf(c.key) + by))];
    go(to, isAdd(to) && !isAdd(c.key) ? 'name' : c.col);
  }
  function sideways(by: 1 | -1) {
    const c = cursor(), i = COLUMNS.indexOf(c.col) + by, all = rows(), row = all.indexOf(c.key);
    if (!isFolderKey(c.key) && COLUMNS[i]) return go(c.key, COLUMNS[i]);
    if (all[row + by]) go(all[row + by], by > 0 ? 'name' : 'uses');
  }
  const unfoldKey = (name: string) => cellId(scope, name, 'uses');
  function toggleUses(name: string, byKeys = false) {
    const k = unfoldKey(name), open = !unfolded().includes(k);
    if (open && !usedBy(name).length) return;
    setUnfolded((l) => (open ? [...l, k] : l.filter((x) => x !== k)));
    if (open && byKeys) requestAnimationFrame(() => grid.querySelector<HTMLElement>(`[data-studio-uses=${CSS.escape(name)}] .use-row`)?.focus());
  }
  const remove = (name: string) => void change(scope, name, () => removeVariable(scope, name)).then(() => forget(name), fail);

  function keys(e: KeyboardEvent) {
    const ctrl = e.ctrlKey || e.metaKey, typedKey = e.key.toLowerCase(), c = cursor();
    const mine = () => { e.preventDefault(); e.stopPropagation(); };
    const altGr = e.getModifierState('AltGraph');
    if (ctrl && !altGr) {
      if (typedKey === 'f') { mine(); return search.select(); }
      if (typedKey === 'a') {
        mine();
        const all = variableKeys(), c = cursor().key;
        if (all.length) { anchor = all[0]; pickRows(all, all.includes(c) ? c : all[0]); }
        return;
      }
      // The page's own copying and pasting, and none of an assembly's parts.
      if (typedKey === 'c' || typedKey === 'v' || typedKey === 'x') return e.stopPropagation();
      if ((typedKey === 'z' || typedKey === 'y') && waiting()) {
        mine();
        const what = command(typedKey === 'y' || e.shiftKey ? 'redo' : 'undo');
        return void tail.then(() => { if (what.enabled?.() ?? true) void what.run(); });
      }
      if (e.key === 'Home' || e.key === 'ArrowUp') { mine(); return e.shiftKey ? extend(-Infinity) : go(rows()[0]); }
      if (e.key === 'End' || e.key === 'ArrowDown') { mine(); return e.shiftKey ? extend(Infinity) : go(ADD); }
      return;
    }
    if (e.altKey && !altGr) return;
    const folder = byKey().get(c.key)?.folder;
    if (e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey)) {
      mine();
      const el = document.getElementById(domId(c.key, c.col)), b = el?.getBoundingClientRect(), on = el?.querySelector('.variable-folder') ?? el;
      if (b) on!.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: b.left + 12, clientY: b.bottom }));
      return;
    }
    const by = { ArrowDown: 1, ArrowUp: -1, PageDown: Math.max(1, Math.floor(scroll.clientHeight / 28) - 2), PageUp: -Math.max(1, Math.floor(scroll.clientHeight / 28) - 2) }[e.key];
    if (by) { mine(); return e.shiftKey ? extend(by) : step(by); }
    switch (e.key) {
      case 'ArrowLeft': mine(); return folder ? fold(scope, folder.id, true) : c.col === 'name' ? undefined : sideways(-1);
      case 'ArrowRight': mine(); return folder ? fold(scope, folder.id, false) : c.col === 'uses' ? undefined : sideways(1);
      case 'Home': mine(); return go(c.key, 'name');
      case 'End': mine(); return go(c.key, 'uses');
      case 'Tab': mine(); return sideways(e.shiftKey ? -1 : 1);
      case 'Enter': case 'F2': case ' ':
        mine();
        if (e.repeat) return;
        if (folder) return e.key === 'F2' ? void setRenaming(PLACE + folder.id) : fold(scope, folder.id);
        return c.col === 'uses' ? (isAdd(c.key) ? undefined : toggleUses(c.key, true)) : edit(c.key, c.col);
      case 'Delete': case 'Backspace':
        mine();
        if (e.repeat) return;
        if (whole().length) { const names = whole(); return e.key === 'Delete' ? void withRows(() => deleteSeveral(scope, names)).catch(fail) : undefined; }
        if (folder) return e.key === 'Delete' ? void change(scope, folder.name, () => deleteFolder(scope, folder.id)).catch(fail) : undefined;
        if (isAdd(c.key) || c.col === 'value') return edit(c.key, c.col, '');
        if (c.col === 'note') return put(c.key, 'note', '');
        return c.col === 'name' && e.key === 'Delete' ? remove(c.key) : undefined;
      case 'Escape':
        mine();
        if (whole().length) return setRowsPicked([]);
        if (COLUMNS.some((col) => typed().get(cellId(scope, c.key, col))?.why)) return forget(c.key);
        if (asked().length) return void setQuery('');
        return closeStudio();
    }
    if (e.key === '?' && c.col !== 'note') return;
    e.stopPropagation();
    if ([...e.key].length !== 1 || folder || c.col === 'uses') return;
    e.preventDefault();
    edit(c.key, c.col, e.key);
  }

  onMount(() => {
    back();
    if (!table().size && !asked().length && !byKey().size) edit(ADD, 'name');
    // Keys pressed with nothing focused are for the list, not for tools whose view is under it.
    const stray = (e: KeyboardEvent) => {
      if (e.target !== document.body || documentsOpen() || document.querySelector('.menu-scrim, .palette-scrim')) return;
      back();
      keys(e);
    };
    window.addEventListener('keydown', stray, true);
    onCleanup(() => window.removeEventListener('keydown', stray, true));
  });
  /** A click on a button or a folder leaves the keyboard with the list. */
  const settle = () => setTimeout(() => {
    const a = document.activeElement;
    if (grid.isConnected && (!a || a === document.body || a.matches('.studio .variable-folder, .studio button:not(.use-row)'))) back();
  });

  async function follow(u: Use, change = false) {
    if (u.kind === 'variable') {
      if (u.tab && u.tab !== activeTabId()) await activateTab(u.tab);
      return openStudio(u.tab === null ? 'shared' : 'own', u.id!);
    }
    closeStudio();
    await goTo(u, change);
  }

  // ---- Drawing it ----

  const [menu, setMenu] = createSignal<{ x: number; y: number; items: (MenuItem | null)[] } | null>(null);
  const locked = () => midway() || !!asked().length;
  const withKeys = (e: MouseEvent) => e.shiftKey || e.ctrlKey || e.metaKey;
  const clicked = (key: string, col: Column, e: MouseEvent) => {
    // With Shift or Ctrl it's for the row.
    if (wasDragged() || (withKeys(e) && !isAdd(key))) return;
    const same = !whole().length && cursor().key === key && cursor().col === col;
    setRowsPicked([]);
    placed = true;
    setCursor({ key, col });
    if (col === 'uses') { if (!isAdd(key)) toggleUses(key); } else if (same || isAdd(key)) edit(key, col, undefined, col !== 'note');
  };

  const onFolder = (key: string) => { setRowsPicked([]); placed = true; setCursor((c) => ({ key, col: c.col })); };

  /** Says all of a cell there isn't room for. */
  const tip = (el: HTMLElement, text: string) => { const t = el.querySelector<HTMLElement>('.studio-text'); if (t && t.scrollWidth > t.clientWidth) el.dataset.tip = text; else delete el.dataset.tip; };
  function TextCell(p: { k: string; col: Exclude<Column, 'uses'>; label: string; hint?: string; lead?: JSX.Element }) {
    const state = () => (isAdd(p.k) ? undefined : typed().get(cellId(scope, p.k, p.col)));
    const text = () => textOf(p.k, p.col);
    return (
      <div
        id={domId(p.k, p.col)} role="gridcell" class={`studio-cell ${p.col}`} data-col={p.col}
        classList={{ cursor: at(`${p.k} ${p.col}`), pending: !!state() && !state()!.why, wrong: !!state()?.why, typing: edits(`${p.k} ${p.col}`) }}
        onClick={(e) => clicked(p.k, p.col, e)} onPointerEnter={(e) => tip(e.currentTarget, text())}
      >
        {p.lead}
        <Show when={edits(`${p.k} ${p.col}`)} fallback={<span class="studio-text" classList={{ hint: !text() && !!p.hint }}>{text() || p.hint}</span>}>
          <Editor start={editing()!.start} all={editing()!.all} label={p.label} names={p.col === 'value' ? () => known().filter((n) => n !== p.k) : undefined} worth={(n) => (n in env() ? shortNumber(env()[n]) : '')} typed={setLive} done={finish} cancel={giveUp} paste={(t) => { giveUp(); paste(t); }} />
        </Show>
      </div>
    );
  }
  function Worth(p: { k: string; name: string }) {
    const typing = () => edits(`${p.k} value`), way = () => (isAdd(p.k) ? textOf(p.k, 'value') : typed().get(cellId(scope, p.k, 'value'))?.text);
    const v = () => (typing() ? comesTo(live()) : way() ? comesTo(way()!) : table().get(p.name)?.now);
    const unit = () => unitOf(p.name);
    return (
      <div class="studio-cell worth" role="gridcell" classList={{ pending: typing() || !!way() }} data-tip={typeof v() === 'number' && unit() ? 'The unit is told by where it’s used' : undefined}>
        <span class="studio-text">{typeof v() === 'number' && Number.isFinite(v()) ? withUnit(v()!, unit()) : ''}</span>
      </div>
    );
  }

  function VariableLine(p: { name: string }) {
    const used = createMemo(() => usedBy(p.name)), told = createMemo(() => tally(used()));
    const open = () => unfolded().includes(unfoldKey(p.name));
    const why = () => { const t = typed(); for (const col of COLUMNS) { const x = t.get(cellId(scope, p.name, col)); if (x?.why) return x.why; } };
    const own = () => scope === 'own' && sharedByName(p.name);
    const more = (e: MouseEvent) => {
      e.preventDefault();
      if (isWhole().has(p.name)) return void setMenu({ x: e.clientX, y: e.clientY, items: severalItems(scope, whole(), locked(), PLACE, withRows) });
      setRowsPicked([]);
      placed = true;
      setCursor((c) => ({ key: p.name, col: c.col }));
      setMenu({ x: e.clientX, y: e.clientY, items: variableItems(scope, p.name, { rename: () => edit(p.name, 'name'), uses: () => { go(p.name, 'uses'); if (!open()) toggleUses(p.name); }, place: PLACE }) });
    };
    return (
      <>
        <div
          class="studio-row" classList={{ picked: isWhole().has(p.name) }} role="row" aria-selected={isWhole().has(p.name)} data-studio={p.name} onContextMenu={more}
          onClick={(e) => { if (wasDragged() || (e.target as Element).closest('button')) return; if (withKeys(e)) pickWith(e, p.name); else setRowsPicked([]); }}
        >
          <TextCell k={p.name} col="name" label={`Name of ${p.name}`} lead={<Show when={own()}>{(v) => <span class="variable-own" data-tip={`This Part Studio’s own ${p.name}, used here in place of the shared one, which is ${shortNumber(v().now)}`}><Icon name="note" size={14} /></span>}</Show>} />
          <TextCell k={p.name} col="value" label={`Value of ${p.name}`} />
          <Worth k={p.name} name={p.name} />
          <TextCell k={p.name} col="note" label={`Note on ${p.name}`} />
          <div id={domId(p.name, 'uses')} role="gridcell" class="studio-cell uses" data-col="uses" classList={{ cursor: at(`${p.name} uses`), none: !told() }} aria-expanded={told() ? open() : undefined} onPointerEnter={(e) => tip(e.currentTarget, told())} onClick={(e) => clicked(p.name, 'uses', e)}>
            <Show when={told()} fallback={<span class="studio-text">Not used</span>}><span class="tab-caret" classList={{ closed: !open() }}><Icon name="caret" size={13} /></span><span class="studio-text">{told()}</span></Show>
          </div>
          <div class="studio-tools" role="gridcell">
            <Show when={scope === 'own'}><button class="mini" tabIndex={-1} aria-label={own() ? `Use the shared ${p.name}` : `Share ${p.name}`} data-tip={own() ? 'Use the shared one instead' : 'Share with every Part Studio'} onClick={() => void change(scope, p.name, () => shareVariable(p.name)).catch(fail)}><Icon name="share" size={14} /></button></Show>
            <button class="mini" tabIndex={-1} aria-label={`Remove ${p.name}`} data-tip="Remove" onClick={() => remove(p.name)}><Icon name="minus" size={13} /></button>
          </div>
        </div>
        <Show when={why()}>{(w) => <p class="studio-why" role="alert" data-testid="studio-why"><span>{w()}</span><button class="link" tabIndex={-1} onClick={() => forget(p.name)}>Put back what it was</button></p>}</Show>
        <Show when={open() && used().length}><UsesOf name={p.name} /></Show>
      </>
    );
  }
  function UsesOf(p: { name: string }) {
    const all = createMemo(() => { uses(); return usesOf(scope, p.name); });
    return (
      <div
        class="studio-uses" data-studio-uses={p.name} onPointerDown={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          const list = [...e.currentTarget.querySelectorAll<HTMLElement>('.use-row')], i = list.indexOf(document.activeElement as HTMLElement);
          if (e.key === 'Enter') return e.stopPropagation();
          e.stopPropagation();
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); const to = list[i + (e.key === 'ArrowDown' ? 1 : -1)]; if (to) to.focus(); else back(); }
          if (e.key === 'Escape' || e.key === 'ArrowLeft') { e.preventDefault(); back(); go(p.name, 'uses'); }
        }}
      >
        <UsesLists found={all()} hover={() => {}} go={follow} />
      </div>
    );
  }

  function AddLine(p: { k: string; depth: number }) {
    const d = () => drafts()[scope + p.k] ?? EMPTY;
    const mine = () => coming().filter((c) => c.scope === scope && (scope === 'shared' || c.tab === activeTabId()) && ADD + (c.folder ?? '') === p.k);
    const again = (c: Coming) => { setComing((l) => l.filter((x) => x !== c)); setDrafts((all) => ({ ...all, [scope + p.k]: { name: c.name, value: String(c.value), note: c.note } })); edit(p.k, 'value'); };
    return (
      <div class="studio-line" style={{ '--in': p.depth }}>
        <For each={mine()}>
          {(c) => (
            <>
              <div class="studio-row coming" role="row" data-coming={c.name}>
                <div class="studio-cell name"><span class="studio-text">{c.name}</span></div>
                <div class="studio-cell value"><span class="studio-text">{String(c.value)}</span></div>
                <div class="studio-cell worth" />
                <div class="studio-cell note"><span class="studio-text">{c.note}</span></div>
              </div>
              <Show when={c.why}><p class="studio-why" role="alert" data-testid="studio-why"><span>{c.why}</span><button class="link" tabIndex={-1} onClick={() => again(c)}>Change it</button><button class="link" tabIndex={-1} onClick={() => setComing((l) => l.filter((x) => x !== c))}>Leave it out</button></p></Show>
            </>
          )}
        </For>
        <div class="studio-row adding" role="row" data-studio-add={p.k.slice(1)}>
          <TextCell k={p.k} col="name" label="Name of a new variable" hint="Add a variable" lead={<Show when={!d().name && !edits(`${p.k} name`)}><Icon name="plus" size={13} /></Show>} />
          <TextCell k={p.k} col="value" label="Value of a new variable" />
          <Worth k={p.k} name="" />
          <TextCell k={p.k} col="note" label="Note on a new variable" />
          <div id={domId(p.k, 'uses')} role="gridcell" class="studio-cell uses" classList={{ cursor: at(`${p.k} uses`) }} />
        </div>
        <Show when={d().why}>{(w) => <p class="studio-why" role="alert" data-testid="studio-why"><span>{w()}</span></p>}</Show>
      </div>
    );
  }

  const conf = configurationTools();
  const Choice = (p: { of: Scope; children: JSX.Element }) => (
    <button role="tab" aria-selected={scope === p.of} classList={{ on: scope === p.of }} data-testid={`studio-list-${p.of}`} onClick={() => openStudio(p.of)}>{p.children}</button>
  );
  return (
    <section class="studio" aria-label="Variables" data-testid="variable-studio" onClick={settle}>
      <header class="studio-head">
        <div class="studio-lists" role="tablist" aria-label="Which variables">
          <Choice of="shared">Shared <span>{count('shared')}</span></Choice>
          <Show when={!notStudio()}><Choice of="own"><b>{activeTab()?.name}</b> <span>{count('own')}</span></Choice></Show>
        </div>
        <Show when={scope === 'own'}><div class="studio-conf">{conf.list()}{conf.button()}</div></Show>
        <label class="studio-search">
          <Icon name="search" size={14} />
          <input
            ref={search} value={query()} placeholder="Search variables" aria-label="Search variables" spellcheck={false} autocomplete="off" data-testid="studio-search"
            onInput={(e) => setQuery(e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.ctrlKey || e.metaKey) return;
              e.stopPropagation();
              if (e.key === 'Escape') { e.preventDefault(); if (query()) setQuery(''); else back(); }
              if (e.key === 'Enter' || e.key === 'ArrowDown') { e.preventDefault(); const first = lines().find((l) => !l.folder); back(); if (first) go(first.key); }
            }}
          />
        </label>
        <div class="studio-actions">
          <Show when={table().size && !inDrawing()}><button class="mini" aria-label="Preview other values" data-tip="Preview other values" data-testid="studio-preview" onClick={() => { const { key } = cursor(); openPreview(table().has(key) ? key : undefined); }}><Icon name="preview" size={14} /></button></Show>
          <button class="mini" aria-label="New folder" data-tip="New folder" data-testid="studio-folder" disabled={locked()} onClick={() => newFolder(scope, PLACE)}><Icon name="folder" size={14} /></button>
          <button class="mini" aria-label="Close" data-tip="Close" data-keys="Esc" data-testid="studio-close" onClick={closeStudio}><Icon name="close" /></button>
        </div>
      </header>
      <div class="studio-scroll" ref={scroll}>
        <div
          class="studio-grid" role="grid" aria-label={scope === 'shared' ? 'Shared variables' : 'Variables of this Part Studio'} aria-multiselectable="true" tabIndex={0} ref={grid}
          aria-activedescendant={domId(cursor().key, cursor().col)}
          onKeyDown={(e) => { if (e.target === grid) keys(e); }}
          onCopy={(e) => { if (e.target !== grid) return; const t = copied(); if (t) { e.preventDefault(); e.clipboardData?.setData('text/plain', t); } }}
          onPaste={(e) => {
            if (e.target !== grid) return;
            e.preventDefault();
            const t = e.clipboardData?.getData('text/plain') ?? '', c = cursor();
            // A single value goes in the cell, as it would by typing it.
            if (!/[\t\n=]/.test(t.trim()) && !isFolderKey(c.key) && c.col !== 'uses' && t.trim()) return isAdd(c.key) ? edit(c.key, c.col, t.trim()) : c.col === 'name' && scope === 'own' ? edit(c.key, 'name') : put(c.key, c.col, t.trim());
            paste(t);
          }}
        >
          <div class="studio-row studio-top" role="row">
            <span role="columnheader">Name</span><span role="columnheader">Value or expression</span><span role="columnheader" class="worth">Comes to</span><span role="columnheader">Note</span><span role="columnheader">Used in</span><span />
          </div>
          <For each={lines().map((l) => l.key)}>
            {(key) => {
              const line = createMemo<Line>((was) => byKey().get(key) ?? was, byKey().get(key)!);
              return (
                <>
                  <div
                    class={`studio-line variable-line ${landing(scope, key)}`} classList={{ dragged: isDragged(scope, key) }} style={{ '--in': Math.min(line().depth, 8) }}
                    data-line={key} data-scope={scope} onPointerDown={(e) => { if (!locked() && !withKeys(e)) startDrag(e, scope, key, whole()); }}
                  >
                    <Show when={line().folder} fallback={<VariableLine name={key} />}>
                      {(f) => <div id={domId(key, 'name')} class="studio-folder" role="row" classList={{ cursor: at(`${key} `) }} onClick={() => onFolder(key)} onContextMenu={() => onFolder(key)}><FolderRow scope={scope} folder={f()} locked={locked} place={PLACE} /></div>}
                    </Show>
                  </div>
                  <Show when={line().folder && folderAdding() === line().folder!.id}><AddLine k={ADD + line().folder!.id} depth={Math.min(line().depth + 1, 8)} /></Show>
                </>
              );
            }}
          </For>
          <Show when={dragged()?.startsWith(`${scope}/`)}><div class="variable-end" classList={{ 'drop-before': drop()?.scope === scope && drop()?.on === null }} data-line="" data-scope={scope} /></Show>
          <Show when={asked().length && !lines().length}><p class="studio-none" data-testid="studio-none">No variable matches that.</p></Show>
          <Show when={!table().size && !asked().length}>
            <p class="studio-none">{scope === 'shared' ? 'Shared variables can be used in every Part Studio and assembly of this document.' : 'These variables are for this Part Studio alone.'} Type a name and a value, or paste rows from a table.</p>
          </Show>
          <AddLine k={ADD} depth={0} />
        </div>
      </div>
      <Show when={menu()}>{(m) => <ContextMenu {...m()} close={() => { setMenu(null); settle(); }} />}</Show>
      <FolderFocus />
    </section>
  );

  /** A new folder's row in a list being typed in opens for it, and one being renamed has the cursor. */
  function FolderFocus() {
    createEffect(on(renaming, (r) => { if (r?.startsWith(PLACE)) go(`:${r.slice(PLACE.length)}`); }, { defer: true }));
    createEffect(on(folderAdding, (id) => { if (id) queueMicrotask(() => edit(ADD + id, 'name')); }, { defer: true }));
    return null;
  }
}

/** What a cell is typed in. For an expression it offers the names there are as one is begun. */
function Editor(props: { start: string; all: boolean; label: string; names?: () => string[]; worth: (name: string) => string | number; typed: (text: string) => void; done: (text: string, way: Way) => void; cancel: () => void; paste: (text: string) => void }) {
  let el!: HTMLInputElement;
  const [word, setWord] = createSignal(''), [picked, setPicked] = createSignal(-1), [box, setBox] = createSignal<DOMRect | null>(null);
  const offered = createMemo(() => (props.names && word() ? near(word(), props.names()) : []));
  const look = () => {
    props.typed(el.value);
    if (!props.names) return;
    const before = el.value.slice(0, el.selectionStart ?? 0), after = el.value.slice(el.selectionStart ?? 0);
    const m = /(?:^|[^\p{Alphabetic}\p{N}_.])([\p{Alphabetic}_][\p{Alphabetic}\p{N}_]*)$/u.exec(before);
    setWord(m && !/^[\p{Alphabetic}\p{N}_]/u.test(after) ? m[1] : '');
    setPicked(-1);
    setBox(el.closest('.studio-cell')!.getBoundingClientRect());
  };
  const take = (name: string) => {
    const end = el.selectionStart ?? el.value.length;
    el.setRangeText(name, end - word().length, end, 'end');
    look();
    setWord('');
    el.focus();
  };
  onMount(() => { el.focus({ preventScroll: true }); el.setSelectionRange(el.value.length, el.value.length); look(); if (props.start.length !== 1 || props.all) setWord(''); if (props.all) el.select(); });
  return (
    <>
      <input
        ref={el} class="studio-input" value={props.start} aria-label={props.label} spellcheck={false} autocomplete="off" role={props.names ? 'combobox' : undefined} aria-expanded={props.names ? !!offered().length : undefined}
        onPointerDown={(e) => e.stopPropagation()} onClick={(e) => e.stopPropagation()}
        onInput={look}
        onBlur={() => props.done(el.value, 'stay')}
        onPaste={(e) => { const t = e.clipboardData?.getData('text/plain') ?? ''; if (/[\t\n]/.test(t.trim())) { e.preventDefault(); props.paste(t); } }}
        onKeyDown={(e) => {
          if (e.isComposing) return;
          if ((e.ctrlKey || e.metaKey) && e.key !== 'Enter') return;
          e.stopPropagation();
          const list = offered();
          if (list.length && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
            e.preventDefault();
            const n = list.length, i = picked();
            return void setPicked(e.key === 'ArrowDown' ? (i + 1) % n : i <= 0 ? n - 1 : i - 1);
          }
          if (e.key === 'Enter' || e.key === 'Tab') {
            e.preventDefault();
            // Tab finishes a name that's begun. Enter takes what's typed, unless one was chosen.
            if (list.length && (picked() >= 0 || (e.key === 'Tab' && !props.names!().includes(word())))) return take(list[Math.max(0, picked())]);
            return props.done(el.value, e.key === 'Enter' ? 'down' : e.shiftKey ? 'left' : 'right');
          }
          if (e.key === 'Escape') { e.preventDefault(); if (list.length) setWord(''); else props.cancel(); }
        }}
      />
      <Show when={offered().length ? box() : null}>
        {(b) => {
          const height = () => offered().length * 24 + 10, up = () => b().bottom + height() + 8 > innerHeight;
          return (
            <Portal>
              <div class="menu studio-names" role="listbox" aria-label="Variables" data-testid="studio-names" style={{ left: `${b().left}px`, width: `${Math.max(200, Math.min(320, b().width))}px`, top: `${up() ? b().top - height() - 2 : b().bottom + 2}px` }} onPointerDown={(e) => e.preventDefault()}>
                <For each={offered()}>{(n, i) => <button role="option" tabIndex={-1} aria-selected={picked() === i()} classList={{ on: picked() === i() }} onClick={() => take(n)}><span>{n}</span><kbd>{props.worth(n)}</kbd></button>}</For>
              </div>
            </Portal>
          );
        }}
      </Show>
    </>
  );
}
