import { createEffect, createMemo, createSignal, For, onCleanup, Show } from 'solid-js';
import { checkDraft } from '../checks/ui';
import { checks, goToCheck } from '../checks/store';
import { extraDraft, mateDraft, selectInstances, setSelectedInstances, setSelectedMate } from '../assembly/store';
import { activeDef, editFeature } from '../features/dialog';
import { openPreview, previewOpen } from '../preview/store';
import { editSketch, session } from '../sketch/controller';
import { fmt } from '../sketch/dimension';
import { doc, isSketchFeature, mesh, namedValues, ownParameters } from '../store/doc';
import { activateTab, activeTabId, inAssembly, inDrawing, tabById } from '../store/tabs';
import { clearSelection, mode, setLit, setSelectedFeature, toast, type Lit } from '../store/ui';
import { setUsesShown, usesOf, usesShown, worth, type Shown, type Use, type UseKind, type Uses } from '../store/uses';
import { sharedByName } from '../store/variables';
import { unfoldTo } from '../store/varfolders';
import { Icon, iconForFeature } from './icons';
import { backFromUses, facesInAssembly, goesToUses, goToUses } from './showuse';
import { setSharedOpen } from './Sidebar';
import './variables.css';

const ICONS: Record<UseKind, string> = { feature: 'part', dimension: 'sketch', variable: 'preview', check: 'check', mate: 'mate-fastened', relation: 'relation-gear', pattern: 'pattern-linear', position: 'position', standard: 'standard-part', configuration: 'preview' };
const [everything, setEverything] = createSignal(true);

/** What a use is lit by: a feature or a dimension in the view, and its row wherever it has one. */
function litBy(uses: Use[]): Lit {
  const here = uses.filter((u) => u.tab === null || u.tab === activeTabId()), quoted = (s: unknown) => JSON.stringify(String(s));
  return {
    features: [...new Set(here.filter((u) => u.feature !== undefined && !u.off).map((u) => u.feature!))],
    dims: here.filter((u) => u.dim !== undefined && !u.off).map((u) => ({ feature: u.feature!, id: u.dim! })).slice(0, 60),
    instances: [...new Set(here.flatMap((u) => u.instances ?? []))],
    rows: [...new Set(here.flatMap((u) => (u.feature !== undefined ? [`[data-feature=${quoted(u.feature)}]`]
      : u.kind === 'variable' ? [u.tab === null ? `[data-shared=${quoted(u.id)}]` : `[data-variable=${quoted(u.id)}]`]
      : u.kind === 'mate' ? [`[data-mate=${quoted(u.id)}]`] : u.kind === 'relation' ? [`[data-relation=${quoted(u.id)}]`] : u.kind === 'pattern' || u.kind === 'position' ? [`[data-extra=${quoted(u.id)}]`]
      : u.kind === 'standard' ? [`[data-instance=${quoted(u.id)}]`]
      : u.kind === 'check' ? [`[data-check=${quoted(`${u.tab}.${u.id}`)}]`] : [])))],
  };
}

export const busyWith = () => (session() || mode() !== 'part' ? 'Finish the sketch first.' : activeDef() || mateDraft() || extraDraft() || checkDraft() ? 'Close the open dialog first.' : previewOpen() ? 'Close the preview first.' : null);
const toRow = (selector: string) => requestAnimationFrame(() => document.querySelector(selector)?.scrollIntoView({ block: 'nearest' }));

/** Takes the person to a use, in whichever tab it is. */
export async function goTo(u: Use, edit = false) {
  const why = busyWith();
  if (why) return void toast(why);
  if (u.tab && u.tab !== activeTabId()) await activateTab(u.tab);
  if (u.kind === 'variable') {
    const scope = u.tab === null ? 'shared' : 'own';
    if (scope === 'shared') setSharedOpen(true);
    unfoldTo(scope, u.id!);
  } else if (u.kind === 'check') {
    const c = checks().find((x) => x.tab.id === u.tab && x.check.id === u.id);
    if (c) await goToCheck(c);
  } else if (u.feature !== undefined) {
    clearSelection();
    setSelectedFeature(u.feature);
    const f = doc.features.find((x) => x.id === u.feature);
    if (edit && f) {
      if (!isSketchFeature(f)) await editFeature(f.id);
      else {
        editSketch(f.id);
        if (u.dim !== undefined) session()?.selection[1]([`c${u.dim}`]);
      }
    }
  } else if (u.kind === 'standard') {
    clearSelection();
    selectInstances(u.instances ?? [u.id!]);
  } else if (u.kind === 'mate' || u.kind === 'relation' || u.kind === 'pattern' || u.kind === 'position') {
    clearSelection();
    setSelectedInstances([]);
    setSelectedMate(u.id!);
  }
  const row = litBy([u]).rows[0];
  if (row) toRow(row);
}

const fail = (e: unknown) => toast((e as Error).message, 'error');

type Go = (u: Use, edit?: boolean) => Promise<unknown>;
function UseRow(props: { use: Use; hover: (u: Use | null) => void; go: Go }) {
  const u = () => props.use;
  const icon = () => (u().look ? iconForFeature(u().look!) : ICONS[u().kind]);
  const value = () => { const v = worth(u()); return typeof v === 'number' ? ` = ${fmt(v)}${u().unit === '°' ? '°' : u().unit ? ` ${u().unit}` : ''}` : v === null ? ' can’t be worked out' : ''; };
  const text = () => [u().where, u().what].filter(Boolean).join(' · ');
  return (
    <button
      class="use-row"
      classList={{ off: !!u().off }}
      data-use={u().key}
      data-tip={Math.max(text().length, u().expression.length + value().length) > 38 ? `${text()}\n${u().expression}${value()}` : undefined}
      onPointerEnter={() => props.hover(u())}
      onPointerLeave={() => props.hover(null)}
      onFocus={() => props.hover(u())}
      onBlur={() => props.hover(null)}
      onClick={(e) => { if (e.detail < 2) void props.go(u()).catch(fail); }}
      onDblClick={() => void props.go(u(), true).catch(fail)}
    >
      <Icon name={icon()} size={14} />
      <span class="use-where">{u().where}<Show when={u().what}><span class="use-what"> · {u().what}</span></Show></span>
      <span class="use-expression">{u().expression}<span class="use-worth">{value()}</span></span>
      <Show when={u().through.length || u().off}><span class="use-through">{[u().off ? 'suppressed' : '', u().through.length ? `through ${u().through.join(', then ')}` : ''].filter(Boolean).join(', ')}</span></Show>
    </button>
  );
}

/** The uses by the tab they're in, and then the tabs that only show what those change. */
export function UsesLists(props: { found: Uses; hover: (u: Use | null) => void; go: Go }) {
  /** The document's own lists first, then each tab with the open one before the others. */
  const groups = createMemo(() => {
    const out: { tab: string | null; title: string; uses: Use[] }[] = [];
    for (const u of props.found.uses) {
      let g = out.find((x) => x.tab === u.tab);
      if (!g) out.push((g = { tab: u.tab, title: u.tab === null ? 'Shared variables' : tabById(u.tab)?.name ?? '', uses: [] }));
      g.uses.push(u);
    }
    const rank = (g: { tab: string | null }) => (g.tab === activeTabId() ? 0 : g.tab === null ? 1 : 2);
    return out.sort((a, b) => rank(a) - rank(b));
  });
  return (
    <>
      <For each={groups()}>
        {(g) => (
          <div class="uses-group" data-uses-tab={g.tab ?? 'shared'}>
            <h3>{g.title}</h3>
            <For each={g.uses}>{(u) => <UseRow use={u} hover={props.hover} go={props.go} />}</For>
          </div>
        )}
      </For>
      <Show when={props.found.followers.length}>
        <div class="uses-group" data-uses-tab="followers">
          <h3>Also show what it changes</h3>
          <For each={props.found.followers}>{(f) => <button class="use-row follower" data-follower={f.tab} onClick={() => { const why = busyWith(); if (why) toast(why); else void activateTab(f.tab); }}><Icon name={f.kind} size={14} /><span class="use-where">{f.name}</span></button>}</For>
          <p class="uses-note">These are made from the tabs above. Which of their parts, views or dimensions change isn’t told here.</p>
        </div>
      </Show>
    </>
  );
}

/** Every place a variable is used, by tab, with what's there and what it comes to. What the pointer is on is lit in the view. */
export function UsesPanel() {
  return <Show when={usesShown()}>{(s) => <Panel shown={s()} />}</Show>;
}

function Panel(props: { shown: Shown }) {
  const s = () => props.shown;
  const found = createMemo(() => usesOf(s().scope, s().name, s().tab));
  const [hovered, setHovered] = createSignal<Use | null>(null);
  const there = () => (s().scope === 'shared' ? !!sharedByName(s().name) : s().tab !== activeTabId() ? !!tabById(s().tab) : ownParameters().some((p) => p.name === s().name));
  const now = () => (s().scope === 'shared' ? sharedByName(s().name)?.now : s().tab === activeTabId() ? namedValues()[s().name] : undefined);
  createEffect(() => {
    const h = hovered(), all = found().uses;
    // In a preview the view shows other shapes than these.
    const uses = previewOpen() ? [] : h ? all.filter((u) => u.key === h.key) : everything() ? all : [];
    // In an assembly, what's made in its Part Studios is lit on their parts, wherever those have got to.
    if (inAssembly()) mesh();
    setLit(uses.length ? { ...litBy(uses), ...(inAssembly() ? { faces: facesInAssembly(uses) } : {}) } : null);
  });
  // The view goes there too: at once when the panel opens, and to a single use when the pointer stays on it.
  let gone = '';
  createEffect(() => {
    const h = hovered(), uses = previewOpen() || !goesToUses() ? [] : h ? [h] : everything() ? found().uses : [];
    const what = `${activeTabId()} ${s().scope} ${s().name} ${h?.key ?? ''}`;
    // Again only for something else, not whenever a value changes, but once there's a model to look at.
    if (!mesh() || !uses.length || what === gone || (!h && gone.startsWith(what))) return;
    const later = window.setTimeout(() => void goToUses(uses).then((went) => { if (went) gone = what; }), h ? 250 : 60);
    onCleanup(() => clearTimeout(later));
  });
  // The rows, by a sheet of its own, so that none of the lists has to know of it.
  const sheet = new CSSStyleSheet();
  document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
  createEffect(() => {
    const h = hovered(), rows = previewOpen() ? [] : h ? litBy([h]).rows : everything() ? litBy(found().uses).rows : [];
    sheet.replaceSync(rows.length ? `:is(${rows.join(',')}){box-shadow:inset 2px 0 0 var(--marker)}` : '');
  });
  onCleanup(() => {
    backFromUses();
    setLit(null);
    document.adoptedStyleSheets = document.adoptedStyleSheets.filter((x) => x !== sheet);
  });
  const indirect = () => found().uses.filter((u) => u.through.length).length;
  const total = () => { const n = found().uses.length; return `${n} ${n === 1 ? 'use' : 'uses'}${indirect() ? `, ${indirect()} through other variables` : ''}`; };
  return (
    <section class="mass-panel uses-panel" aria-label={`Where ${s().name} is used`} data-testid="uses-panel" data-card="uses">
      <header class="flat-head">
        <h2 data-tip={s().name}>{s().name}<Show when={now() !== undefined}><span class="use-worth"> = {fmt(now()!)}</span></Show></h2>
        <button class="mini" classList={{ on: everything() }} aria-label="Light everything it drives" aria-pressed={everything()} data-tip="Light everything it drives" onClick={() => setEverything(!everything())} data-testid="uses-light"><Icon name="eye" size={14} /></button>
        <Show when={!inDrawing() && (s().scope === 'shared' || s().tab === activeTabId())}>
          <button class="mini" aria-label={`Preview other values of ${s().name}`} data-tip="Preview other values" onClick={() => openPreview(s().name)} data-testid="uses-preview"><Icon name="preview" size={13} /></button>
        </Show>
        <button class="mini" aria-label="Close" data-tip="Close" onClick={() => setUsesShown(null)} data-testid="uses-close"><Icon name="close" /></button>
      </header>
      <div class="uses-body">
        <Show when={there()} fallback={<p class="uses-note">There’s no variable {s().name} any more.</p>}>
          <Show when={found().uses.length} fallback={<p class="uses-note" data-testid="uses-none">{s().name} isn’t used anywhere, so changing it changes nothing.</p>}>
            <p class="uses-note" data-testid="uses-total">{total()}</p>
          </Show>
          <UsesLists found={found()} hover={setHovered} go={goTo} />
        </Show>
      </div>
    </section>
  );
}
