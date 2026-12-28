import { createEffect, createMemo, createSignal, For, on, onCleanup, Show, type JSX } from 'solid-js';
import { selectInstances, setSelectedMate } from '../assembly/store';
import { switchTo } from '../documents/store';
import { saveWholeDocument } from '../files';
import { busy as building, doc, edition } from '../store/doc';
import { activateTab, activeTabId, tabById, tabs } from '../store/tabs';
import { setDocumentsOpen, setSelectedFeature, toast } from '../store/ui';
import { createVersion, deleteVersion, loadVersions, nextVersionName, restoreVersion, setVersionsOpen, versions, type VersionInfo } from '../store/versions';
import { branches, branchOff, going, openBranch, openThe, removeBranch, renameBranch, whatGoes, whyStay, wrongName } from '../versions/branches';
import { countOf, summaryOf, type Change, type Group } from '../versions/changes';
import { allVersions, isMain, parentOf, tipOf, versionsOn, type Branch } from '../versions/graph';
import { openMerge } from '../store/merging';
import { changesLeft, changesNow, changesOf, lookAtNow } from '../versions/worked';
import { Icon } from './icons';

const whole = (t: number) => new Date(t).toLocaleString(undefined, { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
/** As short as it can be: the time today, the day this year, and else the month. */
function when(t: number) {
  const d = new Date(t), now = new Date();
  if (d.toDateString() === now.toDateString()) return d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
  return d.toLocaleDateString(undefined, d.getFullYear() === now.getFullYear() ? { month: 'short', day: 'numeric' } : { month: 'short', year: 'numeric' });
}
const several = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

/** What's in the list: the open branch as it is now, the others as they were left, and then every version, newest first. */
type Row = { key: string; branch: Branch; version?: VersionInfo };
type What = 'restore' | 'delete' | 'branch' | 'rename' | 'remove';

/**
 * Onshape's Versions: the document as it stood, by name, with what was done to get there. The dots and lines on the left
 * say which came from which, one lane for each branch. Nothing is asked in a window of its own: it's asked in the row.
 */
export function VersionsPanel() {
  const [name, setName] = createSignal('');
  const [description, setDescription] = createSignal('');
  const [describing, setDescribing] = createSignal(false);
  const [saving, setSaving] = createSignal(false);
  const busy = () => saving() || going();
  /** The row that's unfolded, and what's being asked in it. */
  const [open, setOpen] = createSignal<string | null>(null);
  const [asking, setAsking] = createSignal<{ key: string; what: What; more?: string } | null>(null);
  const [typed, setTyped] = createSignal('');

  void loadVersions();
  const attempt = async (f: () => Promise<unknown>, sorry = '') => {
    setSaving(true);
    try { await f(); } catch (e) { toast(`${sorry}${(e as Error).message}`, 'error'); } finally { setSaving(false); }
  };
  const create = () => attempt(async () => {
    const v = await createVersion(name() || nextVersionName(), description());
    setName('');
    setDescription('');
    setDescribing(false);
    toast(`Version ${v.name} created`);
  }, 'The version couldn’t be created. ');

  // ----- The rows and their lanes -----

  const rows = createMemo((): Row[] => {
    const here = openBranch(), list = branches();
    if (!here) return [];
    const by = new Map(list.map((b) => [b.id, b]));
    return [here, ...list.filter((b) => b.id !== here.id)].map((b): Row => ({ key: b.id, branch: b })).concat(versions().map((v) => ({ key: v.id, branch: by.get(v.branch)!, version: v })).filter((r) => r.branch));
  });
  const lanes = createMemo(() => {
    const at = new Map(rows().map((r, i) => [r.key, i])), list = branches(), pitch = Math.min(11, 55 / Math.max(1, list.length - 1));
    return {
      width: 15 + pitch * (list.length - 1),
      of: list.map((b, i) => {
        const own = versionsOn(b.id), from = b.from === null ? undefined : at.get(b.from);
        return { id: b.id, x: 7 + pitch * i, open: b.id === openBranch()?.id, first: at.get(b.id) ?? 0, from, last: from ?? Math.max(at.get(b.id) ?? 0, ...own.map((v) => at.get(v.id) ?? 0)) };
      }),
    };
  });
  const DOT = 14;
  const Lanes = (p: { row: Row }) => {
    const i = createMemo(() => rows().findIndex((r) => r.key === p.row.key));
    const own = () => lanes().of.find((l) => l.id === p.row.branch.id);
    // What was merged into this version came from that lane.
    const mergedLane = () => { const from = p.row.version?.merged && allVersions().find((v) => v.id === p.row.version!.merged); return own() && from ? lanes().of.find((l) => l.id === from.branch) : undefined; };
    // The open one's lane is drawn last, over the others.
    const list = () => [...lanes().of].sort((a, b) => Number(a.open) - Number(b.open));
    return (
      <svg class="version-lanes" width={lanes().width} aria-hidden="true">
        <For each={list()}>
          {(l) => (
            <g classList={{ open: l.open }}>
              <Show when={i() > l.first && i() <= l.last && !(l.from === i())}><line x1={l.x} x2={l.x} y1="0" y2={DOT} /></Show>
              <Show when={i() >= l.first && i() < l.last}><line x1={l.x} x2={l.x} y1={DOT} y2="100%" /></Show>
              <Show when={l.from === i()}><path d={`M${l.x} 0 C${l.x} ${DOT * 0.75} ${own()!.x} ${DOT * 0.25} ${own()!.x} ${DOT}`} /></Show>
            </g>
          )}
        </For>
        <Show when={mergedLane()}>{(l) => <path class="merged" d={`M${own()!.x} ${DOT} C${own()!.x} ${DOT + 14} ${l().x} ${DOT + 8} ${l().x} ${DOT + 24}`} />}</Show>
        <Show when={own()}>
          {(o) => <circle cx={o().x} cy={DOT} r={p.row.version?.auto ? 2.5 : 4} classList={{ now: !p.row.version && o().open, left: !p.row.version && !o().open, auto: !!p.row.version?.auto, open: o().open }} />}
        </Show>
      </svg>
    );
  };

  // ----- What was done -----

  createEffect(on([edition, tabs, () => doc.title, building, () => openBranch() && tipOf(openBranch()!)?.id], () => {
    if (building() || !openBranch()) return;
    const t = window.setTimeout(() => void lookAtNow(tipOf(openBranch()!)).catch(() => {}), 350);
    onCleanup(() => clearTimeout(t));
  }));
  // Only what's come into view is worked out.
  const [seen, setSeen] = createSignal<ReadonlySet<string>>(new Set());
  const watcher = new IntersectionObserver((list) => {
    const fresh = list.filter((e) => e.isIntersecting).map((e) => (e.target as HTMLElement).dataset.key!);
    if (fresh.length) setSeen((s) => new Set([...s, ...fresh]));
  }, { rootMargin: '80px' });
  onCleanup(() => watcher.disconnect());
  const done = (r: Row): Group[] | undefined => {
    if (!r.version && r.branch.id === openBranch()?.id) return changesNow();
    if (!seen().has(r.key)) return undefined;
    return r.version ? changesOf(r.version) : changesLeft(r.branch);
  };
  /** The version it's told against, in words. */
  const since = (r: Row) => (r.version ? parentOf(r.version) : tipOf(r.branch))?.name;
  const mergedFrom = (v: VersionInfo) => { const x = v.merged && allVersions().find((y) => y.id === v.merged); return x ? branches().find((b) => b.id === x.branch)?.name : undefined; };
  const summary = (r: Row) => {
    const g = done(r);
    if (!g) return ' ';
    if (countOf(g)) return summaryOf(g);
    const s = since(r);
    return s ? `Nothing changed since ${s}` : 'Nothing in it yet';
  };
  const go = async (g: Group, c: Change) => {
    if (!g.tab || !tabById(g.tab) || !(await activateTab(g.tab))) return;
    const { feature, instance, mate } = c.on ?? {};
    if (feature !== undefined) {
      if (!doc.features.some((f) => f.id === feature)) return toast('That isn’t there any more.');
      setSelectedFeature(feature);
    } else if (instance) selectInstances([instance]);
    else if (mate) setSelectedMate(mate);
  };
  const still = (g: Group, c: Change) => !!c.on && !!g.tab && !!tabById(g.tab) && (c.on.feature === undefined || g.tab !== activeTabId() || doc.features.some((f) => f.id === c.on!.feature));

  // ----- What can be done -----

  const ask = async (r: Row, what: What) => {
    setTyped(what === 'rename' ? r.branch.name : '');
    if (what === 'remove') {
      const goes = await whatGoes(r.branch).catch(() => null);
      const n = goes?.versions ? `, its ${several(goes.versions, 'version')}` : '', also = goes?.loose ? `${n ? ' and' : ','} changes that aren’t in any version` : '';
      setAsking({ key: r.key, what, more: `Delete the branch “${r.branch.name}”${n}${also}? This can’t be undone.` });
    } else setAsking({ key: r.key, what });
    if (r.version || what === 'branch') setOpen(r.key);
  };
  const answer = (r: Row) => {
    const what = asking()!.what, word = typed(), v = r.version;
    if ((what === 'branch' || what === 'rename') && wrongName(word, what === 'rename' ? r.branch.id : undefined)) return;
    setAsking(null);
    void attempt(async () => {
      if (what === 'restore') await restoreVersion(v!.id);
      else if (what === 'delete') { await deleteVersion(v!.id); toast(`Version ${v!.name} deleted`); }
      else if (what === 'branch') { await branchOff(v ?? null, word); setOpen(null); }
      else if (what === 'rename') await renameBranch(r.branch.id, word);
      else { await removeBranch(r.branch.id); toast(`Branch ${r.branch.name} deleted`); }
    });
  };
  const question = (r: Row) => {
    const { what, more } = asking()!, v = r.version!;
    if (what === 'restore') return `Replace the whole document with ${v.name}? The document as it is now is kept as a version first.`;
    if (what === 'delete') return `Delete ${v.name}? This can’t be undone.`;
    return more;
  };
  const YES: Record<What, string> = { restore: 'Restore', delete: 'Delete', branch: 'Branch', rename: 'Rename', remove: 'Delete' };

  const Asked = (p: { row: Row }) => {
    const naming = () => asking()!.what === 'branch' || asking()!.what === 'rename';
    const wrong = () => (naming() && typed().trim() ? wrongName(typed(), asking()!.what === 'rename' ? p.row.branch.id : undefined) : null);
    return (
      <form class="version-confirm" role="alert" ref={(el) => queueMicrotask(() => el.scrollIntoView({ block: 'nearest' }))} onSubmit={(e) => { e.preventDefault(); answer(p.row); }}>
        <Show when={naming()} fallback={<p>{question(p.row)}</p>}>
          <input class="input" value={typed()} placeholder={asking()!.what === 'branch' ? 'Name of the new branch' : 'Name'} aria-label="Branch name" data-testid="branch-name" ref={(el) => queueMicrotask(() => { el.focus(); el.select(); })}
            onInput={(e) => setTyped(e.currentTarget.value)} onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Escape') setAsking(null); }} />
          <Show when={wrong()}><p class="version-wrong">{wrong()}</p></Show>
        </Show>
        <div class="version-actions">
          <button class="btn primary" type="submit" data-action="confirm" disabled={busy() || (naming() && (!typed().trim() || !!wrong()))}>{YES[asking()!.what]}</button>
          <button class="btn" type="button" onClick={() => setAsking(null)}>Cancel</button>
        </div>
      </form>
    );
  };
  const Action = (p: { does: string; tip?: string; off?: string | null; run: () => void; children: JSX.Element }) => (
    <button class="link" disabled={busy() || !!p.off} data-tip={p.off ?? p.tip} data-action={p.does} onClick={() => p.run()}>{p.children}</button>
  );

  const Entry = (r: Row) => {
    const v = r.version, isOpen = () => r.branch.id === openBranch()?.id;
    // A branch that was renamed or left anew is still the same row.
    const b = () => branches().find((x) => x.id === r.branch.id) ?? r.branch, row = (): Row => ({ ...r, branch: b() });
    const many = () => branches().length > 1, unfolded = () => open() === r.key;
    const title = () => v?.name ?? (isOpen() ? (many() ? b().name : 'Now') : b().name);
    return (
      <li class="version" classList={{ auto: v?.auto, now: !v && isOpen(), head: !v, unfolded: unfolded() }} data-key={r.key} data-version={v?.name} data-branch={v ? undefined : b().name} data-on={b().name} data-testid={!v && isOpen() ? 'version-now' : undefined}
        ref={(el) => { watcher.observe(el); onCleanup(() => watcher.unobserve(el)); }}>
        <Lanes row={r} />
        <div class="version-body">
          <button class="version-row" aria-expanded={unfolded()} onClick={() => { setOpen(unfolded() ? null : r.key); setAsking(null); }}>
            <span class="version-head">
              <span class="version-name">{title()}</span>
              <Show when={!v && many() && isOpen()}><span class="version-state">open now</span></Show>
              <Show when={v}><time class="version-time" data-tip={whole(v!.created)}>{when(v!.created)}</time></Show>
            </span>
            <span class="version-summary">{summary(row())}</span>
          </button>
          <Show when={!v && !isOpen()}><button class="btn version-switch" disabled={busy()} data-action="switch" data-tip={`Open ${b().name}. ${openBranch()?.name} stays as it is.`} onClick={() => void attempt(() => openThe(b().id))}>Open</button></Show>
          <Show when={v?.description}><p class="version-description">{v!.description}</p></Show>
          <Show when={asking()?.key === r.key} fallback={
            <div class="version-actions" hidden={!unfolded()}>
              <Show when={v || isOpen()}><Action does="branch" tip="Go on from here on a branch of its own" run={() => void ask(row(), 'branch')}>Branch from here</Action></Show>
              <Show when={v}>
                <Action does="restore" tip={`Has the document as it was, on ${openBranch()?.name}`} run={() => void ask(row(), 'restore')}>Restore</Action>
                <Action does="save" run={() => void saveWholeDocument(v!)}>Save to file</Action>
                <Action does="delete" run={() => void ask(row(), 'delete')}>Delete</Action>
              </Show>
              <Show when={!v && !isOpen()}><Action does="merge" tip={`See what ${b().name} would bring to ${openBranch()?.name}, and choose. Nothing changes before you accept it`} run={() => void attempt(() => openMerge(b().id))}>Merge into {openBranch()?.name}</Action></Show>
              <Show when={!v && many()}>
                <Action does="rename" run={() => void ask(row(), 'rename')}>Rename</Action>
                <Show when={!isMain(b())}><Action does="remove" off={whyStay(b())} run={() => void ask(row(), 'remove')}>Delete</Action></Show>
              </Show>
            </div>
          }>
            <Asked row={row()} />
          </Show>
          <Show when={unfolded()}>
            <Show when={v}><p class="version-when">{whole(v!.created)}{many() ? ` on ${b().name}` : ''}{since(row()) ? `, since ${since(row())}` : ''}{mergedFrom(v!) ? `, with ${mergedFrom(v!)} merged` : ''}</p></Show>
            <Show when={!v}><p class="version-when">{since(row()) ? `Since ${since(row())}` : 'Since it was new'}</p></Show>
            <Show when={done(row())} fallback={<p class="version-when">Comparing…</p>}>
              {(groups) => (
                <div class="version-changes">
                  <For each={groups()} fallback={<p>Nothing changed.</p>}>
                    {(g) => (
                      <section>
                        <h4><Icon name={g.kind === 'document' ? 'versions' : g.kind} size={12} />{g.name}</h4>
                        <ul>
                          <For each={g.changes}>
                            {(c) => <li data-how={c.how}><Show when={still(g, c)} fallback={c.text}><button class="version-goto" data-tip="Select it" onClick={() => void go(g, c)}>{c.text}</button></Show></li>}
                          </For>
                        </ul>
                      </section>
                    )}
                  </For>
                </div>
              )}
            </Show>
          </Show>
        </div>
      </li>
    );
  };
  // Rows stay the same ones as long as what they're of is there.
  const kept = new Map<string, Row>();
  const steady = createMemo(() => rows().map((r) => { const k = kept.get(r.key), use = k && k.version?.name === r.version?.name && k.version?.description === r.version?.description ? k : r; kept.set(r.key, use); return use; }));
  const others = () => allVersions().length - versions().length;

  return (
    <section class="mass-panel versions-panel" aria-label="Versions" data-testid="versions-panel" data-card="versions">
      <header class="flat-head">
        <h2>Versions</h2>
        <button class="mini" aria-label="Close versions" data-tip="Close" onClick={() => setVersionsOpen(false)}><Icon name="close" /></button>
      </header>
      <form class="version-new" classList={{ describing: describing() }} onFocusIn={() => setDescribing(true)} onSubmit={(e) => { e.preventDefault(); void create(); }}>
        <input class="input" value={name()} placeholder={nextVersionName()} aria-label="Version name" data-testid="version-name" onInput={(e) => setName(e.currentTarget.value)} onKeyDown={(e) => e.stopPropagation()} />
        <button class="btn primary" type="submit" disabled={busy()} data-tip="Keeps every tab as it is now" data-testid="version-create">Create version</button>
        <textarea class="input" rows={2} value={description()} placeholder="Description" aria-label="Version description" data-testid="version-description" onInput={(e) => setDescription(e.currentTarget.value)} onKeyDown={(e) => e.stopPropagation()} />
      </form>
      <ol class="version-list" data-testid="version-list" style={{ '--lanes': `${lanes().width}px` }}>
        <For each={steady()}>{(r) => Entry(r)}</For>
      </ol>
      <p class="version-foot">
        Versions stay on this computer. Saving to a file saves the document as it is now, without its versions.
        <Show when={others()}> <button class="link" data-testid="versions-others" onClick={() => { setDocumentsOpen('documents'); switchTo('versions'); }}>{several(others(), 'version')} of other documents</button></Show>
      </p>
    </section>
  );
}
