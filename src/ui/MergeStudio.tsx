// Merging a branch, over the whole view: on the left what the other branch did, tab by tab, with what both changed first,
// to choose between; on the right a tab as it would be, or as it is on either branch, seen from the same side. What's
// shown is built in a frame of its own (src/documents/frame.ts), so the open document isn't touched before it's accepted.
import { createEffect, createMemo, createSignal, For, on, onCleanup, Show } from 'solid-js';
import { inTheWay } from '../ai/tools';
import { contentKey, type Source } from '../documents/content';
import { Apart, Ended, type Shown } from '../documents/frame';
import { findShown, keepShown } from '../documents/here';
import { ModelView, SheetView } from '../documents/looks';
import { patience } from '../documents/store';
import { blobsFor } from '../engine/blobs';
import { booted, tidyError } from '../store/doc';
import { acceptMerge, choices, choose, closeMerge, mergeNote, mergeShown, merging, sideOf } from '../store/merging';
import { activeTabId } from '../store/tabs';
import { closePreview, previewOpen } from '../preview/store';
import { documentsOpen, mode, setMode, toast } from '../store/ui';
import { gaps, resultOf, undecided, type Group, type Line, type Prepared } from '../versions/joining';
import type { Entries } from '../versions/plain';
import { Icon } from './icons';
import './merge-studio.css';

type View = 'merged' | 'ours' | 'theirs';

export function MergeStudio() {
  const p = () => (booted() ? mergeShown() : null);
  createEffect(on(mergeShown, (now, was) => {
    if (!now || was) return;
    if (previewOpen()) closePreview();
    if (mode() === 'pick-plane') setMode('part');
    if (inTheWay()) { toast('Finish what’s open first: a dialog, a sketch or an import.'); closeMerge(); }
  }));
  // Something was opened that needs the view.
  createEffect(on([() => mode() !== 'part', activeTabId], ([away, tab], was) => { if (was && (away || tab !== was[1])) closeMerge(); }, { defer: true }));
  return <Show when={p()} keyed>{(m) => <Studio m={m} />}</Show>;
}

const sourceOf = (e: Entries): Source => ({ tabs: JSON.parse(e['schmishape.tabs']).tabs, read: (k) => e[k] ?? null });

function Studio(props: { m: Prepared }) {
  const m = props.m, first = m.groups.find((g) => g.kind !== 'document' && g.kind !== 'folder')?.tab ?? activeTabId();
  const [view, setView] = createSignal<View>('merged'), [tab, setTab] = createSignal(first);
  const [shown, setShown] = createSignal<Shown | undefined>(), [busy, setBusy] = createSignal<string | null>(null), [why, setWhy] = createSignal<string | null>(null);
  /** What can't be built in a Part Studio as it would be, by its tab. */
  const [broken, setBroken] = createSignal<ReadonlyMap<string, string>>(new Map());
  /** What's made from something that isn't taken. It can't be merged so. */
  const missing = createMemo(() => gaps(m, m.merge.result(new Map([...m.settled, ...choices()]))));
  const left = createMemo(() => undecided(m, choices()));
  const clashes = m.lines.filter((l) => l.clash);
  const taken = () => m.lines.filter((l) => sideOf(l) === 'theirs').length;

  // ----- The picture -----

  const seen = new Map<string, Shown>();
  let apart: { of: string; frame: Apart } | null = null, turn = 0;
  const end = () => { apart?.frame.end(); apart = null; };
  onCleanup(() => { turn++; end(); });
  async function build(e: Entries, id: string, say: (s: string) => void): Promise<Shown> {
    const key = await contentKey(sourceOf(e), id, true), had = key && (seen.get(key) ?? (await findShown(key)));
    if (had) { seen.set(key!, had); return had; }
    const of = JSON.stringify(Object.entries(e).filter(([k]) => !k.includes('dimension-places')).sort());
    if (!apart || apart.frame.gone || apart.of !== of) {
      end();
      const blobs: Record<string, string> = {};
      for (const text of Object.values(e)) Object.assign(blobs, (await blobsFor(text)) ?? {});
      apart = { of, frame: new Apart(e, blobs) };
    }
    const s = await apart.frame.show(id, patience.preview, say);
    if (key) { seen.set(key, s); void keepShown(key, s); }
    return s;
  }
  /** Why it can't be built, with the steps' names as they'd be. */
  const reason = (e: Entries, id: string, s: Shown) => {
    if (s.kind !== 'model' || !s.failed) return null;
    const names = new Map<number, string>((JSON.parse(e[`schmishape.document.${id}`] ?? '{}').features ?? []).map((f: { id: number; name: string }) => [f.id, f.name]));
    return tidyError(s.failed.replace(/\. The solid shown is from before it\.$/, '').replace(/^f\d+ \((.+?)\): (?:invalid (?:input|profile): )?/i, '$1: ').replace(/ of feature (\d+) no longer exists in the model/gi, (_, n) => ` of ${names.get(Number(n)) ?? 'a step that isn’t taken'} isn’t in the model any more`));
  };
  createEffect(on([view, tab, choices], async ([v, id], was) => {
    const mine = ++turn, still = () => mine === turn;
    const timer = window.setTimeout(() => { if (still()) setBusy('Building'); }, 120);
    try {
      // Several may be chosen one after the other.
      if (was && was[2] !== choices()) await new Promise((r) => setTimeout(r, 250));
      if (!still()) return;
      const e = v === 'merged' ? await resultOf(m, choices()) : m.merge[v], there = sourceOf(e).tabs.some((t) => t.id === id);
      if (!still()) return;
      setWhy(there ? null : `It isn’t on ${v === 'ours' ? m.into.name : v === 'theirs' ? m.from.name : 'the result'}.`);
      const gone = v === 'merged' && missing().some((x) => x.tab === id);
      if (gone) setWhy('It can’t be built so. What’s missing is said below.');
      const s = there && !gone ? await build(e, id, (t) => { if (still()) setBusy(t); }) : undefined;
      if (!still()) return;
      setShown(s);
      setBusy(null);
      if (v !== 'merged') return;
      const wrong = new Map<string, string>(), note = (t: string, x: Shown) => { const r = reason(e, t, x); if (r) wrong.set(t, r); };
      if (s) note(id, s);
      setBroken(new Map(wrong));
      // The others are looked at too, so that nothing breaks unseen.
      for (const g of m.groups) if (g.kind === 'part-studio' && g.tab !== id && sourceOf(e).tabs.some((t) => t.id === g.tab)) {
        if (missing().some((x) => x.tab === g.tab)) continue;
        const x = await build(e, g.tab!, () => {}).catch((err) => { if (err instanceof Ended) throw err; wrong.set(g.tab!, (err as Error).message); return null; });
        if (!still()) return;
        if (x) note(g.tab!, x);
        setBroken(new Map(wrong));
      }
    } catch (e) {
      if (!still() || e instanceof Ended) return;
      setShown(undefined);
      setBusy(null);
      setWhy((e as Error).message);
    } finally {
      clearTimeout(timer);
    }
  }));

  // ----- What to take -----

  const look = (id: string | null) => { if (id && m.groups.find((g) => g.tab === id)?.kind !== 'folder') setTab(id); };
  const Sign = (q: { how: Line['how'] }) => <i class="merge-sign">{q.how === 'added' ? '+' : q.how === 'gone' ? '−' : '·'}</i>;
  const Clash = (q: { l: Line }) => (
    <li class="merge-clash" classList={{ open: !sideOf(q.l) }} role="radiogroup" data-testid="merge-clash" data-id={q.l.id}>
      <For each={[['ours', m.into.name, q.l.ours], ['theirs', m.from.name, q.l.theirs]] as const}>
        {([side, name, text]) => (
          <button role="radio" aria-checked={sideOf(q.l) === side} data-side={side} onClick={() => { choose([q.l.id], side); look(q.l.tab); }}>
            <i class="merge-dot" /><b>{name}</b><span>{text}</span>
          </button>
        )}
      </For>
    </li>
  );
  const Fits = (q: { l: Line }) => (
    <li class="merge-line" classList={{ out: sideOf(q.l) === 'ours' }} data-testid="merge-line" data-id={q.l.id}>
      <label><input type="checkbox" checked={sideOf(q.l) === 'theirs'} onChange={(e) => { choose([q.l.id], e.currentTarget.checked ? 'theirs' : 'ours'); look(q.l.tab); }} /><Sign how={q.l.how} /><span>{q.l.theirs}</span></label>
      <Show when={q.l.ours}><p>{`Goes together with ${m.into.name}: ${q.l.ours}`}</p></Show>
    </li>
  );
  const Tabs = (q: { of: (l: Line) => boolean; each: (l: Line) => Element | unknown }) => (
    <For each={m.groups.map((g): Group => ({ ...g, lines: g.lines.filter(q.of) })).filter((g) => g.lines.length)}>
      {(g) => (
        <section class="merge-tab" classList={{ on: g.tab === tab() }}>
          <h4><button disabled={!g.tab || g.kind === 'folder'} onClick={() => look(g.tab)} data-testid="merge-tab" data-tab={g.tab ?? ''}><Icon name={g.kind === 'document' ? 'versions' : g.kind as 'assembly'} size={13} /><span>{g.name}</span></button></h4>
          <ul><For each={g.lines}>{(l) => q.each(l) as Element}</For></ul>
        </section>
      )}
    </For>
  );
  const name = () => m.groups.find((g) => g.tab === tab())?.name ?? sourceOf(m.merge.ours).tabs.find((t) => t.id === tab())?.name ?? '';
  const failing = () => [...missing().map((x) => [x.tab, x.text] as const), ...[...broken()].filter(([id]) => !missing().some((x) => x.tab === id))].map(([id, text]) => ({ id, text, name: m.groups.find((g) => g.tab === id)?.name ?? name() }));

  return (
    <section class="studio merge-studio" aria-label="Merge" data-testid="merge-studio" data-busy={busy() ?? undefined}>
      <header class="studio-head">
        <Icon name="versions" size={14} />
        <h2>Merge <b>{m.from.name}</b> into <b>{m.into.name}</b></h2>
        <span class="merge-count" data-testid="merge-count">{left().length ? `${left().length} to decide` : `${taken()} of ${m.lines.length} taken`}</span>
        <button class="btn primary" disabled={!!left().length || !!missing().length || merging()} data-tip={missing().length ? missing()[0].text : left().length ? 'Choose where both changed the same thing first' : `Both are kept as versions, so ${m.into.name} can go back to how it is now`} data-testid="merge-accept" onClick={() => void acceptMerge()}>Merge</button>
        <button class="mini" aria-label="Close" data-tip="Close. Nothing changes" data-testid="merge-close" onClick={closeMerge}><Icon name="close" /></button>
      </header>
      <div class="merge-body">
        <div class="merge-list">
          <Show when={mergeNote()}><p class="merge-note" data-testid="merge-note"><b>Claude</b>{mergeNote()}</p></Show>
          <Show when={clashes.length}>
            <div class="merge-part">
              <h3>Changed on both</h3>
              <Show when={clashes.length > 1}>
                <button class="link" data-testid="merge-all-ours" onClick={() => choose(clashes.map((l) => l.id), 'ours')}>All of {m.into.name}</button>
                <button class="link" data-testid="merge-all-theirs" onClick={() => choose(clashes.map((l) => l.id), 'theirs')}>All of {m.from.name}</button>
              </Show>
            </div>
            <Tabs of={(l) => l.clash} each={(l) => <Clash l={l} />} />
          </Show>
          <Show when={m.lines.length > clashes.length}>
            <div class="merge-part"><h3>Changed on {m.from.name}</h3></div>
            <Tabs of={(l) => !l.clash} each={(l) => <Fits l={l} />} />
          </Show>
          <p class="merge-foot">Since {m.since}. What was done on {m.into.name} stays.{left().length ? ` What’s undecided is shown as on ${m.into.name}.` : ''}</p>
        </div>
        <div class="merge-view">
          <div class="merge-bar">
            <span class="merge-name">{name()}</span>
            <div class="studio-lists" role="group" aria-label="What to show">
              <For each={[['merged', 'Merged'], ['ours', m.into.name], ['theirs', m.from.name]] as [View, string][]}>
                {([v, label]) => <button classList={{ on: view() === v }} aria-pressed={view() === v} data-testid={`merge-view-${v}`} onClick={() => setView(v)}><b>{label}</b></button>}
              </For>
            </div>
          </div>
          <div class="merge-stage">
            <Show when={!documentsOpen()}><ModelView shown={shown()} of={tab()} /></Show>
            <Show when={shown()?.kind === 'sheet' ? (shown() as Shown & { kind: 'sheet' }) : null}>{(s) => <SheetView sheet={s()} />}</Show>
            <Show when={why()}><p class="documents-says">{why()}</p></Show>
            <Show when={!why() && !busy() && shown()?.kind === 'model' && !(shown() as Shown & { kind: 'model' }).mesh.indices.length}><p class="documents-says">There’s nothing in it to show.</p></Show>
            <Show when={busy()}><p class="documents-says aside"><i class="spinner" />{busy()}</p></Show>
          </div>
          <Show when={view() === 'merged' && failing().length}>
            <ul class="merge-broken" data-testid="merge-broken">
              <For each={failing()}>{(f) => <li><button onClick={() => look(f.id)}><b>{f.name}</b>{f.text}</button></li>}</For>
            </ul>
          </Show>
        </div>
      </div>
    </section>
  );
}
