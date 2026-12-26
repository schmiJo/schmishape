import './checks.css';
import { createEffect, createSignal, For, on, onCleanup, Show, untrack } from 'solid-js';
import type { PositionData } from '../assembly/model';
import { MATE_LIMITS } from '../assembly/solver';
import { asm, extraDraft, instanceById, instanceName, mateDraft, reading, selectedInstances, selectInstances, unreadable } from '../assembly/store';
import { NumberField } from '../assembly/ui';
import { activeDef } from '../features/dialog';
import { measure } from '../features/measure';
import { partLabel } from '../features/words';
import { edgeList, faceList, mesh, numberOr, partLooks } from '../store/doc';
import { activeTab, activeTabId, inAssembly, inDrawing } from '../store/tabs';
import { mode, selection, toast } from '../store/ui';
import { ContextMenu, closeOnEscape } from '../ui/ContextMenu';
import { DialogFrame } from '../ui/DialogFrame';
import { Icon } from '../ui/icons';
import { chosenRow, findThings } from './kinds';
import { KIND_NAMES, KINDS_IN, type CheckData, type CheckKind, type Thing } from './model';
import { allowFound, brokenChecks, checkAgain, checks, checksFor, deleteCheck, goToCheck, setCheck, takeThere, wrongCheck, type Shown } from './store';

/** What the dialog holds: a check, with what's typed for its numbers as it's typed. */
interface Draft {
  id?: string;
  tab: string;
  kind: CheckKind;
  name: string;
  least: string;
  most: string;
  box: [string, string, string];
  things: Thing[];
  what?: string;
  body?: string;
  a: string[];
  b: string[];
  except: [string, string][];
  tips: boolean;
  /** What moves: a joint as "m4.turn", the positions, or nothing. */
  move: string;
  from: string;
  to: string;
  places: number;
  well: 'a' | 'b';
}
export const [checkDraft, setCheckDraft] = createSignal<Draft | null>(null);
const update = (d: Partial<Draft>) => { const was = checkDraft(); if (was) setCheckDraft({ ...was, ...d }); };
const fail = (e: unknown) => toast((e as Error).message, 'error');
const kindOf = () => (inAssembly() ? 'assembly' : 'part-studio');
/** Whether a check can be added or changed now: another dialog or a sketch has to be finished first. */
export const canCheck = () => !!activeTab() && !inDrawing() && !(inAssembly() && (reading() || unreadable())) && mode() === 'part' && !activeDef() && !mateDraft() && !extraDraft();

export function startCheck(c?: CheckData) {
  if (!canCheck()) return;
  const text = (v: unknown) => (v === undefined || v === null ? '' : String(v)), o = c?.over, picked = selectedInstances();
  setCheckDraft({
    id: c?.id, tab: activeTabId(), name: c?.name ?? '', what: c?.what, body: c?.body, well: 'a',
    kind: c?.kind ?? (inAssembly() ? 'gap' : selection().faces.length || selection().edges.length ? 'measure' : 'size'),
    least: text(c?.least), most: text(c?.most), box: [0, 1, 2].map((i) => text(c?.box?.[i])) as Draft['box'],
    things: c?.things ?? [], a: c?.a ?? picked.slice(0, 1), b: c?.b ?? picked.slice(1), except: c?.except ?? [], tips: c?.tips === 'any',
    move: !o ? '' : o.mate ? `${o.mate}.${o.along}` : 'positions', from: text(o?.from), to: text(o?.to), places: o?.places ?? 25,
  });
}

const asCheck = (d: Draft): Omit<CheckData, 'id'> & { id?: string } => {
  const n = (t: string) => (t.trim() ? numberOr(t.trim()) : undefined);
  const [mate, along] = d.move.split('.');
  const between = d.move === 'positions';
  return {
    ...(d.id ? { id: d.id } : {}),
    name: d.name.trim() || KIND_NAMES[d.kind],
    kind: d.kind,
    ...(d.kind === 'size' ? { box: d.box.map((t) => n(t) ?? null) } : d.kind === 'collisions' ? {} : d.kind === 'wall' ? { least: n(d.least) } : { least: n(d.least), most: n(d.most) }),
    ...(d.kind === 'measure' ? { things: d.things, what: d.what } : {}),
    ...(kindOf() === 'part-studio' && d.kind !== 'measure' && d.body ? { body: d.body } : {}),
    ...(d.kind === 'wall' && d.tips ? { tips: 'any' as const } : {}),
    ...(d.kind === 'gap' ? { a: d.a, b: d.b } : {}),
    ...(d.kind === 'collisions' && d.except.length ? { except: d.except } : {}),
    ...(d.move && (d.kind === 'gap' || d.kind === 'collisions') ? { over: between ? { from: d.from, to: d.to, places: d.places } : { mate, along: along as 'turn', from: n(d.from), to: n(d.to), places: d.places } } : {}),
  };
};

/** A check's mark: a tick, a cross, a question mark, or a ring for what isn't checked yet. */
export function Mark(props: { state: Shown['state']; running?: boolean }) {
  return (
    <span class={`check-mark ${props.state}`} classList={{ running: props.running }}>
      <Show when={props.state === 'holds'}><Icon name="check" size={12} /></Show>
      <Show when={props.state === 'broken'}><Icon name="close" size={12} /></Show>
      <Show when={props.state === 'unsure'}>?</Show>
    </span>
  );
}
export const STATE_WORDS = { holds: 'Holds', broken: 'Broken', unsure: 'Can’t tell', stale: 'Not checked since the last change' };

/** What it asks for, in short: "≥ 0.03 mm". A limit that's an expression is shown as it was typed. */
function needs(c: CheckData) {
  const unit = c.kind === 'volume' ? ' mm³' : c.kind === 'mass' ? ' g' : '';
  if (c.kind === 'collisions') return c.over ? 'on the way' : '';
  if (c.kind === 'size') return `≤ ${[0, 1, 2].map((i) => c.box?.[i] ?? '–').join(' × ')}`;
  return `${[c.least !== undefined ? `≥ ${c.least}` : '', c.most !== undefined ? `≤ ${c.most}` : ''].filter(Boolean).join(', ')}${unit}`;
}

/** What has to hold, in the sidebar: this tab's own, and those of the tabs it's made from or that are made from it. */
export function Checks() {
  const [menu, setMenu] = createSignal<{ x: number; y: number; row: Shown } | null>(null);
  const list = () => checksFor(activeTabId());
  const tip = (c: Shown) => [`${c.check.name}${c.verdict?.now ? `: ${c.verdict.now}` : ''}`, c.running ? 'Being checked' : STATE_WORDS[c.state], c.why ?? '', c.verdict?.note ?? '', c.check.over && c.state === 'holds' ? `Checked at ${c.check.over.places} places on the way.` : ''].filter(Boolean).join('\n');
  return (
    <section class="panel checks" aria-label="Checks" data-testid="checks">
      <h2>
        <span>Checks ({list().length})</span>
        <Show when={!inDrawing()}>
          <span class="panel-tools"><button class="mini" aria-label="Add a check" data-tip="Add a check: what has to hold, watched after every change" data-testid="check-add" disabled={!canCheck()} onClick={() => startCheck()}><Icon name="plus" /></button></span>
        </Show>
      </h2>
      <div class="check-list">
        <For each={list().map((c) => c.key)}>
          {(key) => {
            const c = () => checks().find((x) => x.key === key);
            return (
              <Show when={c()}>
                {(row) => (
                  <div
                    class={`asm-row check-row ${row().state}`}
                    tabIndex={0}
                    data-check={key}
                    data-state={row().state}
                    data-tip={tip(row())}
                    onClick={() => goToCheck(row()).catch(fail)}
                    onDblClick={() => void goToCheck(row()).then(() => startCheck(row().check)).catch(fail)}
                    onKeyDown={(e) => { if (e.key === 'Enter') goToCheck(row()).catch(fail); }}
                    onContextMenu={(e) => { e.preventDefault(); setMenu({ x: e.clientX, y: e.clientY, row: row() }); }}
                  >
                    <Mark state={row().state} running={row().running} />
                    <span class="feature-name">{row().check.name}<Show when={row().tab.id !== activeTabId()}><span class="check-tab"> {row().tab.name}</span></Show></span>
                    <span class="check-now">{row().verdict?.now ?? needs(row().check)}</span>
                  </div>
                )}
              </Show>
            );
          }}
        </For>
      </div>
      <Show when={menu()}>
        {(m) => {
          // The menu closes before what was clicked runs.
          const { x, y, row } = m();
          return <ContextMenu
            x={x}
            y={y}
            close={() => setMenu(null)}
            items={[
              { label: 'Edit', disabled: !canCheck(), run: async () => { await goToCheck(row); startCheck(row.check); } },
              { label: 'Check now', run: () => checkAgain(row.key) },
              ...(row.verdict?.poses && row.tab.id === activeTabId() ? [{ label: 'Take the parts there', run: () => takeThere(row) }] : []),
              ...(row.verdict?.pairs ? [{ label: row.verdict!.pairs!.length === 1 ? 'Allow this pair' : 'Allow these pairs', run: () => allowFound(row) }] : []),
              null,
              { label: 'Delete', danger: true, run: () => deleteCheck(row.tab.id, row.check.id) },
            ]}
          />;
        }}
      </Show>
    </section>
  );
}

/** The word that's always in sight, whichever tab is open: how many are broken, and a click goes there. */
export function ChecksWord() {
  const count = (s: Shown['state']) => checks().filter((c) => c.state === s).length;
  const words = () => {
    const bad = count('broken'), unsure = count('unsure'), stale = count('stale');
    if (bad) return `${bad} ${bad === 1 ? 'check' : 'checks'} broken`;
    if (stale) return `${stale} not checked`;
    return unsure ? `${unsure} can’t be told` : 'Checks hold';
  };
  const first = () => brokenChecks()[0] ?? checks().find((c) => c.state === 'unsure') ?? checks()[0];
  return (
    <Show when={checks().length}>
      <button class="status-checks" classList={{ broken: count('broken') > 0 }} data-testid="status-checks" data-tip={first()?.why ? `${first().check.name}: ${first().why}` : undefined} onClick={() => goToCheck(first()).catch(fail)}>{words()}</button>
    </Show>
  );
}

export function CheckDialog() {
  return <Show when={checkDraft()?.tab === activeTabId() && canCheck()}><Fields /></Show>;
}

function Fields() {
  const d = () => checkDraft()!;
  const [why, setWhy] = createSignal<string | null>(null);
  const [rows, setRows] = createSignal<ReturnType<typeof measure>['rows']>([]);
  const close = () => setCheckDraft(null);
  closeOnEscape(() => true, close);
  // What's selected is what it's about.
  createEffect(on(selection, async (s) => {
    if (untrack(d).kind !== 'measure' || !(s.faces.length + s.edges.length)) return;
    let live = true;
    onCleanup(() => { live = false; });
    const [faces, edges] = [await faceList(), await edgeList()];
    if (!live || !checkDraft()) return;
    update({ things: [...s.faces.map((i) => ({ face: faces[i]?.key })), ...s.edges.map((i) => ({ edge: edges[i]?.select }))].slice(0, 2) as Thing[] });
  }));
  createEffect(on(selectedInstances, (ids) => { if (untrack(d).kind === 'gap') update({ [untrack(d).well]: ids }); }, { defer: true }));
  createEffect(on([() => d().things, mesh], async ([things]) => {
    // An earlier look that takes longer mustn't have the last word.
    let live = true;
    onCleanup(() => { live = false; });
    const found = findThings(things, [{ faces: await faceList(), edges: await edgeList() }] as never);
    if (!live) return;
    setRows(things.length && !found.gone ? measure(found.faces, found.edges).rows : []);
  }));
  const accept = async () => {
    (document.activeElement as HTMLElement | null)?.blur();
    const c = asCheck(d()), wrong = await wrongCheck(d().tab, { id: '', ...c } as CheckData);
    setWhy(wrong);
    if (wrong) return;
    close();
    await setCheck(c);
  };
  const joints = () => asm().mates.filter((m) => !m.suppressed).flatMap((m) => (MATE_LIMITS[m.type] ?? []).map((k) => ({ id: `${m.id}.${k}`, name: MATE_LIMITS[m.type]!.length > 1 ? `${m.name}, ${k}` : m.name })));
  const positions = (): PositionData[] => asm().positions ?? [];
  const unit = () => (d().kind === 'volume' ? 'mm³' : d().kind === 'mass' ? 'g' : d().kind === 'measure' ? (chosenRow(rows(), d().what)?.unit.trim() ?? 'mm') : 'mm');
  const Typed = (props: { label: string; value: string; set: (t: string) => void; unit: string; testid: string; hint?: string }) => (
    <label class="field">
      <span class="field-label">{props.label}</span>
      <span class="field-input">
        <input data-testid={props.testid} spellcheck={false} placeholder={props.hint} value={props.value} onKeyDown={(e) => { if (e.key !== 'Escape') e.stopPropagation(); if (e.key === 'Enter') accept().catch(fail); }} onInput={(e) => props.set(e.currentTarget.value)} />
        <span class="unit">{props.unit}</span>
      </span>
    </label>
  );
  const well = (which: 'a' | 'b', label: string) => (
    <div class="pick-box" classList={{ waiting: !d()[which].length, idle: d().well !== which }} data-testid={`check-${which}`} onPointerDown={() => { if (d().well !== which) { update({ well: which }); selectInstances(d()[which]); } }}>
      <div class="pick-head"><span class="pick-label">{label}</span></div>
      <Show when={d()[which].length} fallback={<div class="pick-prompt">Click a part, or several with Shift</div>}>
        <div class="pick-rows"><For each={d()[which]}>{(id) => <div class="pick-row"><span class="pick-name">{instanceById(id) ? instanceName(instanceById(id)!) : 'A part that’s gone'}</span></div>}</For></div>
      </Show>
    </div>
  );
  const thing = (t: Thing) => ('face' in t ? `Face ${t.face}` : 'Edge');
  return (
    <DialogFrame
      label={d().id ? 'Edit check' : 'Add check'}
      testid="check-dialog"
      icon="check"
      title={d().id ? 'Edit check' : 'Add check'}
      actions={
        <>
          <button class="dialog-action ok" aria-label="OK" data-tip="OK" data-testid="check-ok" onClick={() => accept().catch(fail)}><Icon name="check" /></button>
          <button class="dialog-action" aria-label="Cancel" data-tip="Cancel" data-keys="Esc" onClick={close}><Icon name="close" /></button>
        </>
      }
    >
      <label class="field">
        <span class="field-label">What</span>
        <select class="select" data-testid="check-kind" onChange={(e) => update({ kind: e.currentTarget.value as CheckKind })}>
          <For each={KINDS_IN[kindOf()]}>{(k) => <option value={k} selected={k === d().kind}>{KIND_NAMES[k]}</option>}</For>
        </select>
      </label>
      <label class="field">
        <span class="field-label">Name</span>
        <span class="field-input"><input data-testid="check-name" placeholder={KIND_NAMES[d().kind]} value={d().name} onKeyDown={(e) => { if (e.key !== 'Escape') e.stopPropagation(); }} onInput={(e) => update({ name: e.currentTarget.value })} /></span>
      </label>
      <Show when={d().kind === 'measure'}>
        <div class="pick-box" classList={{ waiting: !d().things.length }} data-testid="check-things">
          <div class="pick-head"><span class="pick-label">Of</span></div>
          <Show when={d().things.length} fallback={<div class="pick-prompt">Click one or two faces or edges</div>}>
            <div class="pick-rows"><For each={d().things}>{(t) => <div class="pick-row"><span class="pick-name">{thing(t)}</span></div>}</For></div>
          </Show>
        </div>
        <Show when={rows().length}>
          <label class="field">
            <span class="field-label">Its</span>
            <select class="select" data-testid="check-what" onChange={(e) => update({ what: e.currentTarget.value })}>
              <For each={rows()}>{(r) => <option value={r.label} selected={r === chosenRow(rows(), d().what)}>{r.label}, now {r.value}</option>}</For>
            </select>
          </label>
        </Show>
      </Show>
      <Show when={kindOf() === 'part-studio' && d().kind !== 'measure'}>
        <label class="field">
          <span class="field-label">Of</span>
          <select class="select" data-testid="check-body" onChange={(e) => update({ body: e.currentTarget.value || undefined })}>
            <option value="" selected={!d().body}>All parts</option>
            <For each={(mesh()?.parts ?? []).filter((p) => !p.sheet)}>{(p) => <option value={p.name} selected={p.name === d().body}>{partLabel(mesh()!.parts, p.name, partLooks())}</option>}</For>
          </select>
        </label>
      </Show>
      <Show when={d().kind === 'gap'}>{well('a', 'Between')}{well('b', 'And')}</Show>
      <Show when={d().kind === 'gap' || d().kind === 'collisions'}>
        <label class="field">
          <span class="field-label">When</span>
          <select class="select" data-testid="check-move" onChange={(e) => { const move = e.currentTarget.value; update({ move, from: move === 'positions' ? positions()[0].id : '', to: move === 'positions' ? positions()[1].id : '' }); }}>
            <option value="" selected={!d().move}>As the parts are</option>
            <For each={joints()}>{(j) => <option value={j.id} selected={j.id === d().move}>Over {j.name}</option>}</For>
            <Show when={positions().length > 1}><option value="positions" selected={d().move === 'positions'}>Between two positions</option></Show>
          </select>
        </label>
        <Show when={d().move && d().move !== 'positions'}>
          <Typed label="From" value={d().from} set={(from) => update({ from })} unit={d().move.endsWith('turn') ? '°' : 'mm'} testid="check-from" hint="its least limit" />
          <Typed label="To" value={d().to} set={(to) => update({ to })} unit={d().move.endsWith('turn') ? '°' : 'mm'} testid="check-to" hint="its most limit" />
        </Show>
        <Show when={d().move === 'positions'}>
          <For each={['from', 'to'] as const}>
            {(end) => (
              <label class="field">
                <span class="field-label">{end === 'from' ? 'From' : 'To'}</span>
                <select class="select" onChange={(e) => update({ [end]: e.currentTarget.value })}><For each={positions()}>{(p) => <option value={p.id} selected={p.id === d()[end]}>{p.name}</option>}</For></select>
              </label>
            )}
          </For>
        </Show>
        <Show when={d().move}><NumberField label="Places" value={d().places} testid="check-places" set={(v) => update({ places: Math.round(v) })} /></Show>
      </Show>
      <Show when={d().kind === 'size'}>
        <For each={[0, 1, 2]}>{(i) => <Typed label={`Most ${'XYZ'[i]}`} value={d().box[i]} set={(t) => update({ box: d().box.map((v, k) => (k === i ? t : v)) as Draft['box'] })} unit="mm" testid={`check-box-${i}`} hint="any" />}</For>
      </Show>
      <Show when={d().kind !== 'size' && d().kind !== 'collisions'}>
        <Typed label="At least" value={d().least} set={(least) => update({ least })} unit={unit()} testid="check-least" />
        <Show when={d().kind !== 'wall'}><Typed label="At most" value={d().most} set={(most) => update({ most })} unit={unit()} testid="check-most" /></Show>
        <Show when={d().kind === 'wall'}><label class="check"><input type="checkbox" data-testid="check-tips" checked={d().tips} onChange={(e) => update({ tips: e.currentTarget.checked })} /> Narrow tips, as of teeth, don’t matter</label></Show>
      </Show>
      <Show when={d().kind === 'collisions'}>
        <Show when={d().except.length} fallback={<p class="field-hint">Every pair of parts counts. Screws in their threads don’t. Others that may be in the same place can be let be once they’re found: right-click the check.</p>}>
          <div class="pick-head"><span class="pick-label">Pairs let be: {d().except.length}</span><button class="link" onClick={() => update({ except: [] })}>Clear</button></div>
        </Show>
      </Show>
      <Show when={why()}><p class="dialog-error" role="alert" data-testid="check-error">{why()}</p></Show>
    </DialogFrame>
  );
}
