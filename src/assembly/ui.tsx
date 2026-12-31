import { assemblyFaults, errorsOf, settleInAssembly } from '../onshape/faults';
import { FaultLine, Ghosts } from '../ui/Faults';
import { clickRow, keyInList, type PickList } from '../ui/listPick';
import { goTo, heading, playAll, simulating, stopTour, touring } from './motion';
import { toast } from '../store/ui';
import { createEffect, createMemo, createRoot, createSignal, For, Match, on, onCleanup, Show, Switch, type JSX } from 'solid-js';
import { closeOnEscape, ContextMenu, type MenuItem } from '../ui/ContextMenu';
import { DialogFrame } from '../ui/DialogFrame';
import { Icon } from '../ui/icons';
import './assembly.css';
import { MATE_TYPES, type GroupData, type MateData, type PositionData, type RelationData } from './model';
import { RELATION_ENDS, RELATION_NAMES, RELATION_TYPES, relationRests, relationWords } from './relations';
import { canHoldElse, fastenToo, flipPlacing, nextHold, placeAtOrigin, placing, setFastenToo, startPlacing, stopPlacing, turnPlacing } from './placing';
import { replaceWith, samePart } from './replace';
import { isInner, isUnder, topOf } from './sub';
import { sourceOf } from './source';
import { ExplodeFields, PlayButton, PlaySlider } from './ExplodeDialog';
import { toggleShown } from './exploding';
import {
  editSub, ownName, studioPrefix, setOffsetAt, selectedSub, selectSub, subById, subFixed, subName, subProblem,
  acceptMate, asm, asmFreedom, everything, cancelMate, deleteInstances, deleteMate, editMate, insertingStandard, insertOpen, limitedHere, theirLimits, insertRows, instanceById, instanceName, instanceProblem, mateDraft, flipDraft, mateFailures,
  openInsert, replacing, setReplacing, renameInstance, renameMate, renamingInstance, renamingMate, selectedInstances, selectedMate, selectedMates, selectMates, setMatesSuppressed, deleteMates, selectInstances, setFixed, setHidden, setInsertOpen, setMateSuppressed, setRenamingInstance,
  setRenamingMate, setSelectedMate, draftJoint, updateDraft, partOf, type PickedConnector,
  acceptExtra, cancelExtra, copies, deleteExtra, editExtra, jointValues, typeInJoint, extraDraft, extraMissing, setExtraSuppressed, shownExplode,
  updateExtra, setExtraDraft, groupInstances, renameExtra, selectGroup, positionJoints, positionProblem, typeInMate, typeInPosition, whenTyped, pickRelationMate, setRelationType, typeInPattern, typeInRelation, patternProblem, reading, unreadable, type RelationDraft, insertAnother,
} from './store';
import { asideWork } from '../store/doc';
import { progressWords } from '../store/imports';
import { activateTab, activeTab, tabById } from '../store/tabs';
import { replicateFrom } from './extras';
import { StandardDialog, StandardInsert } from '../standard/Dialog';
import { openResize, openStandard } from '../standard/picker';
import { standardOf } from '../standard/parts';
import type { ConnectorRef } from './model';
import { MATE_DOF, MATE_LIMITS, MATE_OFFSETS, mateTypeName, tangentFreedom, type MateType, type Range } from './solver';
import { fmtNum } from '../features/words';
import { shapeOf } from './connectors';
import { keysOf } from '../shortcuts';

type Menu = { x: number; y: number; items: (MenuItem | null)[] };

const WHAT_MOVES: Record<MateType, string> = {
  fastened: 'No movement between them',
  revolute: 'Turns about Z',
  slider: 'Slides along Z',
  planar: 'Slides in X and Y, turns about Z',
  cylindrical: 'Slides along Z and turns about Z',
  'pin-slot': 'Turns about Z and slides along X',
  ball: 'Turns any way about a point',
  parallel: 'Moves anywhere and turns about Z',
  tangent: 'Keeps two faces touching: flat, cylindrical or spherical',
  width: 'Keeps the second connector on the first one’s XY plane: pick two faces each side to centre a tab in a slot',
};

export const mateIcon = (t: MateType) => `mate-${t}`;

function RenameInput(props: { value: string; label: string; commit: (name: string) => void; done: () => void }) {
  return (
    <input
      class="feature-rename"
      value={props.value}
      aria-label={props.label}
      spellcheck={false}
      ref={(el) => queueMicrotask(() => { el.focus(); el.select(); })}
      onClick={(e) => e.stopPropagation()}
      onDblClick={(e) => e.stopPropagation()}
      onBlur={(e) => {
        const name = e.currentTarget.value.trim();
        props.done();
        if (name && name !== props.value) props.commit(name);
      }}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Enter') e.currentTarget.blur();
        if (e.key === 'Escape') { e.currentTarget.value = props.value; e.currentTarget.blur(); }
      }}
    />
  );
}

/** Which subassemblies have their parts listed. */
const [unfolded, setUnfolded] = createSignal<ReadonlySet<string>>(new Set());
const foldSub = (id: string) => setUnfolded((was) => { const now = new Set(was); if (!now.delete(id)) now.add(id); return now; });

/** A subassembly in the list, with its parts under it once it's unfolded. */
function SubRow(props: { id: string; openMenu: (m: Menu) => void }) {
  const sub = () => subById(props.id);
  const parts = () => asm().instances.filter((i) => isUnder(i.id, props.id));
  const hidden = () => parts().every((i) => i.hidden);
  const problem = () => {
    const s = sub(), failed = everything(asm()).find((m) => isUnder(m.id, props.id) && mateFailures().has(m.id));
    const part = parts().map(instanceProblem).find(Boolean);
    return !s ? null : subProblem(s) ?? (failed ? `${failed.name}: ${mateFailures().get(failed.id)}` : part ?? null);
  };
  const open = () => unfolded().has(props.id);
  /** Whether a part of it is selected, such as by a click in the view. Folded up, it stands for that part. */
  const holds = () => selectedInstances().some((i) => isUnder(i, props.id));
  const joints = () => asm().mates.filter((m) => isUnder(m.id, props.id) && limitedHere(m));
  const menu = (x: number, y: number) => {
    const s = sub();
    if (!s) return;
    selectSub(s.id);
    props.openMenu({
      x,
      y,
      items: [
        { label: `Open ${tabById(s.tab)?.name ?? 'its assembly'}`, disabled: !tabById(s.tab), run: () => void activateTab(s.tab) },
        null,
        { label: hidden() ? 'Show' : 'Hide', run: () => editSub(s.id, { hidden: !hidden() }) },
        { label: subFixed(s) ? 'Unfix' : 'Fix', run: () => editSub(s.id, { fixed: !subFixed(s) }) },
        { label: s.locked ? 'Let its parts move' : 'Keep its parts still', disabled: !sourceOf(s.tab), run: () => editSub(s.id, { locked: !s.locked }) },
        { label: 'Rename', run: () => setRenamingInstance(s.id) },
        { label: 'Insert another', keys: 'Ctrl C, Ctrl V', run: () => void insertAnother(parts().map((i) => i.id)).then((p) => { if (p) toast(p, 'error'); }) },
        null,
        { label: 'Delete', keys: 'Delete', danger: true, run: () => deleteInstances(parts().map((i) => i.id)) },
      ],
    });
  };
  return (
    <Show when={sub()}>
      {(s) => (
        <>
          <div
            class="asm-row"
            classList={{ selected: selectedSub()?.id === s().id || (holds() && !open()), holds: holds(), off: hidden(), failed: !!problem() }}
            data-sub={s().id}
            tabIndex={0}
            data-tip={problem() ?? undefined}
            onClick={(e) => (e.shiftKey || e.ctrlKey || e.metaKey ? clickRow(picks, e) : (clickRow(picks, e), selectSub(s().id)))}
            onDblClick={() => { if (tabById(s().tab)) void activateTab(s().tab); }}
            onContextMenu={(e) => { e.preventDefault(); menu(e.clientX, e.clientY); }}
            onKeyDown={(e) => {
              if (keyInList(picks, e)) return;
              if (e.key === 'ArrowRight' ? !open() : e.key === 'ArrowLeft' && open()) foldSub(s().id);
              if (e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey)) {
                e.preventDefault();
                const b = e.currentTarget.getBoundingClientRect();
                menu(b.left + 24, b.bottom);
              }
            }}
          >
            <button class="sub-fold" classList={{ open: open() }} aria-expanded={open()} aria-label={`${open() ? 'Fold' : 'Unfold'} ${subName(s())}`} onClick={(e) => { e.stopPropagation(); foldSub(s().id); }} onDblClick={(e) => e.stopPropagation()}><Icon name="caret" size={12} /></button>
            <Icon name="assembly" />
            <Show when={renamingInstance() === s().id} fallback={<span class="feature-name" data-tip={subName(s())}>{subName(s())}</span>}>
              <RenameInput value={subName(s())} label="Subassembly name" commit={(name) => editSub(s().id, { name })} done={() => setRenamingInstance(null)} />
            </Show>
            <Show when={s().locked}><span class="asm-fixed" aria-label="Its parts stay still" data-tip="Its parts stay as they are there"><Icon name="group" /></span></Show>
            <Show when={subFixed(s())}><span class="asm-fixed" aria-label="Fixed" data-tip="Fixed in place"><Icon name="fix" /></span></Show>
            <Show when={problem()}><span class="feature-warn" aria-label="Failed"><Icon name="warn" size={14} /></span></Show>
            <button class="row-eye" classList={{ off: hidden() }} aria-label={`${hidden() ? 'Show' : 'Hide'} ${subName(s())}`} aria-pressed={hidden()} data-tip={hidden() ? 'Show' : 'Hide'} onClick={(e) => { e.stopPropagation(); editSub(s().id, { hidden: !hidden() }); }}>
              <Icon name={hidden() ? 'eye-off' : 'eye'} />
            </button>
          </div>
          <Show when={open()}><div class="sub-parts"><For each={parts().map((i) => i.id)}>{(id) => <InstanceRow id={id} openMenu={props.openMenu} />}</For><For each={joints()}>{(m) => <InnerJoint mate={m} sub={subName(s())} openMenu={props.openMenu} />}</For></div></Show>
        </>
      )}
    </Show>
  );
}

/** The list's rows: an instance of the assembly's own, or a subassembly where its first part is. */
const listRows = () => [...new Set(asm().instances.map((i) => topOf(i.id) ?? i.id))];
const own = <T extends { id: string }>(list: T[] | undefined) => (list ?? []).filter((x) => !isInner(x.id));

/** Copies that the assembly's own patterns and replicates place. */
const ownCopies = () => copies().filter((c) => !isInner(c.from));
/** An instance's copies under it, one row for each pattern or replicate, as they follow it and there can be hundreds. */
function CopyRows(props: { id: string; openMenu: (m: Menu) => void }) {
  const from = () => [...new Set(ownCopies().filter((c) => (topOf(c.of.id) ?? c.of.id) === props.id).map((c) => c.from))];
  return (
    <For each={from()}>
      {(id) => {
        const kind = () => (asm().patterns?.some((p) => p.id === id) ? 'pattern' as const : 'replicate' as const), it = () => [...(asm().patterns ?? []), ...(asm().replicates ?? [])].find((x) => x.id === id);
        const n = () => ownCopies().filter((c) => c.from === id && (topOf(c.of.id) ?? c.of.id) === props.id).length;
        return (
          <Show when={it()}>
            {(x) => (
              <div
                class="asm-copies" data-copies={props.id} data-from={id} tabIndex={0} data-tip={`They follow it. Double-click to change ${x().name}`}
                onDblClick={() => editExtra(kind(), id)} onKeyDown={(e) => { if (e.key === 'Enter') { e.stopPropagation(); editExtra(kind(), id); } }}
                onContextMenu={(e) => { e.preventDefault(); props.openMenu({ x: e.clientX, y: e.clientY, items: [{ label: `Edit ${x().name}`, run: () => editExtra(kind(), id) }] }); }}
              ><Icon name={kind() === 'replicate' ? 'replicate' : (x() as { type?: string }).type === 'linear' ? 'pattern-linear' : 'pattern-circular'} /><span class="feature-name">{n()} {n() === 1 ? 'copy' : 'copies'}</span></div>
            )}
          </Show>
        );
      }}
    </For>
  );
}

/** The parts and subassemblies as rows to select, a subassembly standing for all its parts. */
const picks: PickList = {
  rows: '.asm-row[data-instance], .asm-row[data-sub]',
  of: (row) => (row.dataset.sub ? asm().instances.filter((i) => isUnder(i.id, row.dataset.sub!)).map((i) => i.id) : [row.dataset.instance!]),
  selected: selectedInstances,
  select: selectInstances,
};

/** The mates, relations and groups, which can be selected together. */
const matePicks: PickList = {
  rows: '.asm-mates .asm-row:is([data-mate], [data-relation], [data-group])',
  of: (row) => [(row.dataset.mate ?? row.dataset.relation ?? row.dataset.group)!],
  selected: selectedMates,
  select: selectMates,
};
/** The menu for several of them, when the one it's opened on is among them. */
function severalMates(id: string, off: boolean): (MenuItem | null)[] | null {
  const ids = selectedMates();
  if (ids.length < 2 || !ids.includes(id)) return null;
  return [
    { label: `${off ? 'Unsuppress' : 'Suppress'} ${ids.length}`, run: () => setMatesSuppressed(ids, !off) },
    null,
    { label: `Delete ${ids.length}`, keys: 'Delete', danger: true, run: () => deleteMates(ids) },
  ];
}

function InstanceRow(props: { id: string; openMenu: (m: Menu) => void }) {
  const inst = () => instanceById(props.id);
  const problem = () => { const i = inst(); return i ? instanceProblem(i) : null; };
  const menu = (x: number, y: number) => {
    const i = inst();
    if (!i) return;
    if (!selectedInstances().includes(i.id)) selectInstances([i.id]);
    const several = selectedInstances();
    props.openMenu({
      x,
      y,
      items: [
        { label: i.hidden ? 'Show' : 'Hide', run: () => setHidden(i.id, !i.hidden) },
        { label: i.fixed ? 'Unfix' : 'Fix', run: () => setFixed(i.id, !i.fixed) },
        ...(isInner(i.id) ? [] : [{ label: 'Rename', run: () => setRenamingInstance(i.id) }]),
        ...(standardOf(i.tab) && !isInner(i.id) ? [{ label: 'Change size', run: () => openResize(i.id) }] : []),
        ...(isInner(i.id) ? [] : [{ label: 'Replace with…', run: () => void openInsert(i.id) }]),
        { label: several.length > 1 ? `Insert another ${several.length} parts` : 'Insert another', keys: 'Ctrl C, Ctrl V', run: () => void insertAnother(several).then((p) => { if (p) toast(p, 'error'); }) },
        ...(several.length > 1 ? [{ label: `Group ${several.length} parts`, run: () => void groupInstances(several) }] : []),
        null,
        { label: several.some(isInner) ? 'Delete with its subassembly' : several.length > 1 ? `Delete ${several.length} parts` : 'Delete', keys: 'Delete', danger: true, run: () => deleteInstances(several) },
      ],
    });
  };
  return (
    <Show when={inst()}>
      {(i) => (
        <div
          class="asm-row"
          classList={{ selected: selectedInstances().includes(i().id), off: i().hidden, failed: !!problem() }}
          data-instance={i().id}
          tabIndex={0}
          data-tip={problem() ?? undefined}
          onClick={(e) => clickRow(picks, e)}
          onContextMenu={(e) => { e.preventDefault(); menu(e.clientX, e.clientY); }}
          onKeyDown={(e) => {
            if (keyInList(picks, e)) return;
            if (e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey)) {
              e.preventDefault();
              const b = e.currentTarget.getBoundingClientRect();
              menu(b.left + 24, b.bottom);
            }
          }}
        >
          <Icon name="part" />
          <Show
            when={renamingInstance() === i().id}
            fallback={
              <>
                <span class="feature-name asm-name" data-tip={instanceName(i())}>
                  <Show when={studioPrefix(i())}>{(s) => <span class="asm-studio">{s()}</span>}</Show>
                  <span class="asm-part">{(/^(.*) <\d+>$/.exec(ownName(i()))?.[1] ?? ownName(i())).slice(studioPrefix(i()).length)}</span>
                </span>
                <Show when={/<\d+>$/.exec(ownName(i()))}>{(n) => <span class="asm-number">{n()[0]}</span>}</Show>
              </>
            }
          >
            <RenameInput value={ownName(i())} label="Instance name" commit={(name) => renameInstance(i().id, name)} done={() => setRenamingInstance(null)} />
          </Show>
          <Show when={i().fixed}><span class="asm-fixed" aria-label="Fixed" data-tip="Fixed in place"><Icon name="fix" /></span></Show>
          <Show when={problem()}><span class="feature-warn" aria-label="Failed"><Icon name="warn" size={14} /></span></Show>
          <button
            class="row-eye"
            classList={{ off: i().hidden }}
            aria-label={`${i().hidden ? 'Show' : 'Hide'} ${instanceName(i())}`}
            aria-pressed={i().hidden}
            data-tip={i().hidden ? 'Show' : 'Hide'}
            onClick={(e) => { e.stopPropagation(); setHidden(i().id, !i().hidden); }}
          >
            <Icon name={i().hidden ? 'eye-off' : 'eye'} />
          </button>
        </div>
      )}
    </Show>
  );
}

/** How far a joint goes, such as "-20 to 120°", or nothing without a limit. */
const reach = (m: MateData) => (MATE_LIMITS[m.type] ?? []).flatMap((k) => { const r = m.limits?.[k]; return r?.some((v) => v !== null) ? [`${r.map((v) => (v === null ? '…' : fmtNum(v))).join(' to ')}${k === 'turn' ? '°' : ' mm'}`] : []; }).join(', ');

/** A subassembly's joint, under its parts. How far it goes can be set for this use of it. */
function InnerJoint(props: { mate: MateData; sub: string; openMenu: (m: Menu) => void }) {
  const failure = () => mateFailures().get(props.mate.id);
  const coupling = () => extraDraft()?.kind === 'relation';
  const edit = () => { if (!mateDraft() && !extraDraft()) editMate(props.mate.id); };
  const menu = (x: number, y: number) => {
    if (extraDraft()) return;
    selectInstances([]);
    setSelectedMate(props.mate.id);
    props.openMenu({ x, y, items: [{ label: 'Set limits here', keys: 'Enter', run: edit }] });
  };
  return (
    <div
      class="asm-row"
      classList={{ selected: selectedMate() === props.mate.id, failed: !!failure() }}
      data-mate={props.mate.id}
      tabIndex={0}
      data-tip={failure() ?? (props.mate.ownLimits ? 'Its limits are set here' : reach(props.mate) ? 'Its limits are the subassembly’s' : 'No limits')}
      onClick={() => { if (coupling()) return pickRelationMate(props.mate.id); selectInstances([]); setSelectedMate(props.mate.id); }}
      onDblClick={edit}
      onContextMenu={(e) => { e.preventDefault(); menu(e.clientX, e.clientY); }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') { e.stopPropagation(); edit(); }
        if (e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey)) {
          e.preventDefault();
          const b = e.currentTarget.getBoundingClientRect();
          menu(b.left + 24, b.bottom);
        }
      }}
    >
      <Icon name={mateIcon(props.mate.type)} />
      <span class="feature-name" data-tip={props.mate.name}>{props.mate.name.startsWith(`${props.sub}: `) ? props.mate.name.slice(props.sub.length + 2) : props.mate.name}</span>
      <Show when={reach(props.mate)}>{(r) => <span class="asm-reach" classList={{ own: props.mate.ownLimits }}>{r()}</span>}</Show>
      <Show when={failure()}><span class="feature-warn" aria-label="Failed"><Icon name="warn" size={14} /></span></Show>
    </div>
  );
}

/** One of the parts a mate joins, as short as it can be told: its number only where there are several, of a standard part its size, and of a Part Studio's only part that nobody has named the studio's name. */
function Joined(props: { id: string }) {
  const parts = () => {
    const i = instanceById(props.id), part = i && partOf(i), std = i && !i.name && standardOf(i.tab);
    if (!i) return ['gone', ''];
    const label = i.name ?? (std ? `${std.kind === 'iso4032' ? 'nut ' : std.kind === 'iso7089' ? 'washer ' : std.kind === 'bearing' ? 'bearing ' : ''}${std.size}${std.length === undefined ? '' : `×${std.length}`}` : part?.label === 'Part 1' && studioPrefix(i) ? studioPrefix(i).slice(0, -2) : studioPrefix(i) + (part?.label ?? 'Part'));
    const alone = !!i.name || !asm().instances.some((o) => o !== i && !o.name && partOf(o)?.label === part?.label && (std || o.tab === i.tab));
    return [label, alone ? '' : ` <${i.number}>`];
  };
  return <><span class="asm-end">{parts()[0]}</span><span class="asm-no">{parts()[1]}</span></>;
}
/** The name a mate got by itself, "Revolute 1": its icon says the first word already, so that's left out where the list is narrow. */
const numbered = (m: MateData) => { const kind = `${mateTypeName(m.type)} `, n = m.name.startsWith(kind) ? m.name.slice(kind.length) : ''; return /^\d+$/.test(n) ? { kind, n } : null; };

function MateRow(props: { mate: MateData; openMenu: (m: Menu) => void }) {
  const failure = () => mateFailures().get(props.mate.id);
  const who = () => {
    const a = instanceById(props.mate.a), b = instanceById(props.mate.b);
    return a && b ? `${instanceName(a)} and ${instanceName(b)}` : undefined;
  };
  /** The relation in the dialog, which takes the mates clicked. */
  const coupling = () => { const d = extraDraft(); return d?.kind === 'relation' ? d.item : null; };
  const lit = () => { if (selectedMates().length > 1) return selectedMates().includes(props.mate.id); const r = coupling() ?? asm().relations?.find((x) => x.id === selectedMate()); return r ? r.first === props.mate.id || r.second === props.mate.id : selectedMate() === props.mate.id; };
  const menu = (x: number, y: number) => {
    if (coupling()) return;
    const several = severalMates(props.mate.id, props.mate.suppressed);
    if (several) return props.openMenu({ x, y, items: several });
    selectMates([props.mate.id]);
    props.openMenu({
      x,
      y,
      items: [
        { label: 'Edit', keys: 'Enter', run: () => editMate(props.mate.id) },
        { label: 'Rename', run: () => setRenamingMate(props.mate.id) },
        { label: props.mate.suppressed ? 'Unsuppress' : 'Suppress', run: () => setMateSuppressed(props.mate.id, !props.mate.suppressed) },
        null,
        { label: 'Delete', keys: 'Delete', danger: true, run: () => deleteMate(props.mate.id) },
      ],
    });
  };
  return (
    <div
      class="asm-row"
      classList={{ selected: lit(), off: props.mate.suppressed, failed: !!failure() }}
      data-mate={props.mate.id}
      tabIndex={0}
      data-tip={failure() ?? (who() ? `${props.mate.name}: ${who()}` : undefined)}
      onClick={(e) => { if (coupling()) pickRelationMate(props.mate.id); else clickRow(matePicks, e); }}
      onDblClick={() => { if (!coupling()) editMate(props.mate.id); }}
      onContextMenu={(e) => { e.preventDefault(); menu(e.clientX, e.clientY); }}
      onKeyDown={(e) => {
        if (!coupling() && keyInList(matePicks, e)) return;
        if (e.key === 'Enter') { e.stopPropagation(); if (coupling()) pickRelationMate(props.mate.id); else if (!mateDraft() && !extraDraft()) editMate(props.mate.id); }
        if (e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey)) {
          e.preventDefault();
          const b = e.currentTarget.getBoundingClientRect();
          menu(b.left + 24, b.bottom);
        }
      }}
    >
      <Icon name={mateIcon(props.mate.type)} />
      <Show when={renamingMate() === props.mate.id} fallback={<><span class="feature-name asm-mate"><Show when={numbered(props.mate)} fallback={props.mate.name}>{(n) => <><span class="asm-kind">{n().kind}</span>{n().n}</>}</Show></span><span class="asm-who"><Joined id={props.mate.a} /><span class="asm-to">–</span><Joined id={props.mate.b} /></span></>}>
        <RenameInput value={props.mate.name} label="Mate name" commit={(name) => renameMate(props.mate.id, name)} done={() => setRenamingMate(null)} />
      </Show>
      <For each={MATE_LIMITS[props.mate.type] ?? []}>{(k) => <JointCell mate={props.mate} which={k} />}</For>
      <Show when={failure()}><span class="feature-warn" aria-label="Failed"><Icon name="warn" size={14} /></span></Show>
    </div>
  );
}

/** Where every joint is. It's worked out once for all the rows. */
const jointsNow = createRoot(() => createMemo(() => jointValues()));
/** What a joint is at, at the end of its mate's row. Clicked, it takes another value. */
function JointCell(props: { mate: MateData; which: 'travel' | 'turn' }) {
  const [typing, setTyping] = createSignal(false);
  const unit = () => (props.which === 'turn' ? '°' : ' mm');
  const value = () => jointsNow().get(props.mate.id)?.[props.which], shown = (v: number, by: number) => `${fmtNum(Math.round(v * by) / by + 0)}${unit()}`;
  const open = () => { if (!mateDraft() && !extraDraft() && !simulating()) setTyping(true); };
  return (
    <Show when={value() !== undefined}>
      <Show when={typing()} fallback={<button class="asm-joint" data-joint={props.which} aria-label={`${props.which === 'turn' ? 'Turn' : 'Travel'} of ${props.mate.name}`} data-tip={`${props.which === 'turn' ? 'Turned' : 'Out'} by ${shown(value()!, 1000)}. Click to type another ${props.which === 'turn' ? 'angle' : 'distance'}`} onClick={(e) => { e.stopPropagation(); open(); }} onDblClick={(e) => e.stopPropagation()} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') e.stopPropagation(); }}>{shown(value()!, 10)}</button>}>
        <span class="asm-joint-typed"><RenameInput value={String(Math.round(value()! * 1000) / 1000 + 0)} label={`${props.which === 'turn' ? 'Turn' : 'Travel'} of ${props.mate.name}`} commit={(text) => void typeInJoint(props.mate.id, props.which, text)} done={() => setTyping(false)} /></span>
      </Show>
    </Show>
  );
}

/** Parts that move as one. */
function GroupRow(props: { group: GroupData; openMenu: (m: Menu) => void }) {
  const failure = () => mateFailures().get(props.group.id);
  const menu = (x: number, y: number) => {
    const several = severalMates(props.group.id, props.group.suppressed);
    if (several) return props.openMenu({ x, y, items: several });
    selectGroup(props.group.id);
    props.openMenu({
      x,
      y,
      items: [
        { label: 'Select its parts', run: () => selectInstances(Object.keys(props.group.poses)) },
        { label: 'Rename', run: () => setRenamingMate(props.group.id) },
        { label: props.group.suppressed ? 'Unsuppress' : 'Suppress', run: () => setMateSuppressed(props.group.id, !props.group.suppressed) },
        null,
        { label: 'Ungroup', keys: 'Delete', danger: true, run: () => deleteMate(props.group.id) },
      ],
    });
  };
  return (
    <div
      class="asm-row"
      classList={{ selected: selectedMates().includes(props.group.id), off: props.group.suppressed, failed: !!failure() }}
      data-group={props.group.id}
      tabIndex={0}
      data-tip={failure() ?? Object.keys(props.group.poses).map((id) => instanceById(id)).map((i) => i && instanceName(i)).join(', ')}
      onClick={(e) => clickRow(matePicks, e)}
      onContextMenu={(e) => { e.preventDefault(); menu(e.clientX, e.clientY); }}
      onKeyDown={(e) => {
        if (keyInList(matePicks, e)) return;
        if (e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey)) {
          e.preventDefault();
          const b = e.currentTarget.getBoundingClientRect();
          menu(b.left + 24, b.bottom);
        }
      }}
    >
      <Icon name="group" />
      <Show when={renamingMate() === props.group.id} fallback={<span class="feature-name">{props.group.name}</span>}>
        <RenameInput value={props.group.name} label="Group name" commit={(name) => renameMate(props.group.id, name)} done={() => setRenamingMate(null)} />
      </Show>
      <Show when={failure()}><span class="feature-warn" aria-label="Failed"><Icon name="warn" size={14} /></span></Show>
    </div>
  );
}

/** Two mates that move together. */
function RelationRow(props: { relation: RelationData; openMenu: (m: Menu) => void }) {
  const r = () => props.relation;
  const failure = () => mateFailures().get(r().id);
  const rests = () => relationRests(asm(), r());
  const edit = () => { if (!extraDraft()) editExtra('relation', r().id); };
  const menu = (x: number, y: number) => {
    if (extraDraft()) return;
    const several = severalMates(r().id, r().suppressed);
    if (several) return props.openMenu({ x, y, items: several });
    selectMates([r().id]);
    props.openMenu({
      x,
      y,
      items: [
        { label: 'Edit', keys: 'Enter', run: edit },
        { label: 'Rename', run: () => setRenamingMate(r().id) },
        { label: r().suppressed ? 'Unsuppress' : 'Suppress', run: () => setMateSuppressed(r().id, !r().suppressed) },
        null,
        { label: 'Delete', keys: 'Delete', danger: true, run: () => deleteMate(r().id) },
      ],
    });
  };
  return (
    <div
      class="asm-row"
      classList={{ selected: selectedMates().includes(r().id), off: r().suppressed || !!rests(), failed: !!failure() }}
      data-relation={r().id}
      tabIndex={0}
      data-tip={failure() ?? rests() ?? relationWords(r(), asm().mates)}
      onClick={(e) => { if (!extraDraft()) clickRow(matePicks, e); }}
      onDblClick={edit}
      onContextMenu={(e) => { e.preventDefault(); menu(e.clientX, e.clientY); }}
      onKeyDown={(e) => {
        if (!extraDraft() && keyInList(matePicks, e)) return;
        if (e.key === 'Enter' && !extraDraft()) { e.stopPropagation(); edit(); }
        if (e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey)) {
          e.preventDefault();
          const b = e.currentTarget.getBoundingClientRect();
          menu(b.left + 24, b.bottom);
        }
      }}
    >
      <Icon name={`relation-${r().type}`} />
      <Show when={renamingMate() === r().id} fallback={<span class="feature-name">{r().name}</span>}>
        <RenameInput value={r().name} label="Relation name" commit={(name) => renameMate(r().id, name)} done={() => setRenamingMate(null)} />
      </Show>
      <Show when={failure()}><span class="feature-warn" aria-label="Failed"><Icon name="warn" size={14} /></span></Show>
    </div>
  );
}

type ExtraKind = 'pattern' | 'replicate' | 'explode' | 'position';
const EXTRA_WORDS: Record<ExtraKind, string> = { pattern: 'pattern', replicate: 'replicate', explode: 'exploded view', position: 'position' };

/** A pattern, replicate, exploded view or named position in the list. */
function ExtraRow(props: { kind: ExtraKind; id: string; name: string; icon: string; tip: string; problem?: string | null; suppressed?: boolean; on?: boolean; click?: () => void; extra?: JSX.Element; openMenu: (m: Menu) => void }) {
  const menu = (x: number, y: number) => {
    const items: (MenuItem | null)[] = [];
    items.push({ label: 'Edit', disabled: props.kind === 'position' && simulating(), run: () => editExtra(props.kind, props.id) });
    if (props.kind === 'pattern' || props.kind === 'replicate') items.push({ label: props.suppressed ? 'Unsuppress' : 'Suppress', run: () => setExtraSuppressed(props.kind as 'pattern', props.id, !props.suppressed) });
    items.push({ label: 'Rename', run: () => setRenamingMate(props.id) }, null, { label: 'Delete', danger: true, run: () => deleteExtra(props.kind, props.id) });
    props.openMenu({ x, y, items });
  };
  return (
    <div
      class="asm-row"
      classList={{ off: props.suppressed, selected: props.on }}
      data-extra={props.id}
      data-kind={props.kind}
      tabIndex={0}
      data-tip={props.problem ? `${props.problem} ${props.tip}` : props.tip}
      onClick={() => props.click?.()}
      onDblClick={() => { if (props.kind !== 'position') editExtra(props.kind as 'pattern', props.id); }}
      onContextMenu={(e) => { e.preventDefault(); menu(e.clientX, e.clientY); }}
    >
      <Icon name={props.icon} />
      <Show when={renamingMate() === props.id} fallback={<span class="feature-name">{props.name}</span>}>
        <RenameInput value={props.name} label="Name" commit={(name) => renameExtra(props.kind, props.id, name)} done={() => setRenamingMate(null)} />
      </Show>
      <Show when={props.problem}><span class="extra-note" aria-label="No longer fits" data-testid="position-note"><Icon name="note" size={14} /></span></Show>
      {props.extra}
      <button class="row-more" aria-label={`Delete ${EXTRA_WORDS[props.kind]}`} data-tip="Delete" onClick={(e) => { e.stopPropagation(); deleteExtra(props.kind, props.id); }}><Icon name="minus" size={13} /></button>
    </div>
  );
}

/** An assembly's side of the window: its instances, and the mates between them. */
export function AssemblyPanels() {
  const [menu, setMenu] = createSignal<Menu | null>(null);
  let rows!: HTMLDivElement, mateRows!: HTMLDivElement;
  /** The parts or mates that didn't come over from Onshape. What's only to be checked is here already, and the import says it. */
  const ghosts = (mate: boolean) => <Ghosts of={errorsOf(assemblyFaults()).filter((f) => !!f.mate === mate)} icon={() => (mate ? 'mate-fastened' : 'part')} menu={(e, items) => setMenu({ x: e.clientX, y: e.clientY, items })} settle={settleInAssembly} />;
  // What's selected in the view is brought into sight here. A row clicked in the list is in sight already.
  createEffect(on(selectedInstances, (ids) => {
    const id = ids.at(-1);
    if (id) requestAnimationFrame(() => (document.querySelector(`.asm-row[data-instance="${CSS.escape(id)}"]`) ?? document.querySelector(`.asm-row[data-sub="${CSS.escape(topOf(id) ?? '')}"]`))?.scrollIntoView({ block: 'nearest' }));
  }, { defer: true }));
  return (
    <>
      <section class="panel features" aria-label="Instances">
        <h2>Instances ({listRows().length + ownCopies().length})</h2>
        <FaultLine faults={assemblyFaults().filter((f) => !f.mate)} thing={['part', 'parts']} list={() => rows} />
        <div class="asm-list" data-testid="instances" ref={rows}>
          <For each={listRows()}>{(id) => <>{subById(id) ? <SubRow id={id} openMenu={setMenu} /> : <InstanceRow id={id} openMenu={setMenu} />}<CopyRows id={id} openMenu={setMenu} /></>}</For>
          {ghosts(false)}
        </div>
      </section>
      <section class="panel parts" aria-label="Mates">
        <h2>Mates ({own(asm().mates).length})</h2>
        <FaultLine faults={assemblyFaults().filter((f) => f.mate)} thing={['mate', 'mates']} list={() => mateRows} />
        <div class="asm-mates" data-testid="mates" ref={mateRows}>
          <For each={own(asm().mates)}>{(m) => <MateRow mate={m} openMenu={setMenu} />}</For>
          <For each={own(asm().relations)}>{(r) => <RelationRow relation={r} openMenu={setMenu} />}</For>
          <For each={own(asm().groups)}>{(g) => <GroupRow group={g} openMenu={setMenu} />}</For>
          <For each={own(asm().patterns)}>
            {(p) => <ExtraRow kind="pattern" id={p.id} name={p.name} problem={patternProblem(p) ?? mateFailures().get(p.id)} icon={p.type === 'linear' ? 'pattern-linear' : 'pattern-circular'} suppressed={p.suppressed} tip={`${p.count} in all of ${p.of.length} ${p.of.length === 1 ? 'part' : 'parts'}`} openMenu={setMenu} />}
          </For>
          {ghosts(true)}
          <For each={asm().replicates ?? []}>
            {(r) => <ExtraRow kind="replicate" id={r.id} name={r.name} problem={mateFailures().get(r.id)} icon="replicate" suppressed={r.suppressed} tip={`${copies().filter((c) => c.from === r.id).length} copies`} openMenu={setMenu} />}
          </For>
        </div>
      </section>
      <Show when={(asm().explodes ?? []).length || (asm().positions ?? []).length}>
        <section class="panel" aria-label="Views and positions">
          <Show when={(asm().explodes ?? []).length}>
            <h2>Exploded views</h2>
            <div class="asm-mates" data-testid="explodes">
              <For each={asm().explodes ?? []}>
                {(x) => (
                  <>
                    <ExtraRow kind="explode" id={x.id} name={x.name} icon="explode" tip={`${x.steps.length} ${x.steps.length === 1 ? 'step' : 'steps'}. ${shownExplode()?.id === x.id ? 'Click to put the parts back together.' : 'Click to show it.'}`} openMenu={setMenu} on={shownExplode()?.id === x.id} click={() => { if (!extraDraft()) toggleShown(x.id); }} extra={<Show when={!extraDraft() && x.steps.length}><PlayButton id={x.id} testid="explode-row-play" /></Show>} />
                    <Show when={shownExplode()?.id === x.id && !extraDraft()}>
                      <div class="asm-slider"><PlaySlider id={x.id} name={x.name} testid="explode-amount" /></div>
                    </Show>
                  </>
                )}
              </For>
            </div>
          </Show>
          <Show when={(asm().positions ?? []).length}>
            <h2 class="with-action">
              Named positions
              <Show when={asm().positions!.length > 1 && !simulating()}>
                <button class="mini" aria-label={touring() ? 'Stop' : 'Play them all'} data-tip={touring() ? 'Stop here' : 'Play them all'} data-testid="positions-play" onClick={() => (touring() ? stopTour() : void playAll())}><Icon name={touring() ? 'stop' : 'play'} size={13} /></button>
              </Show>
            </h2>
            <div class="asm-mates" data-testid="positions">
              <For each={asm().positions ?? []}>{(n) => <ExtraRow kind="position" id={n.id} name={n.name} icon="position" problem={positionProblem(n)} tip={simulating() ? 'Click to have the motors go there' : 'Click to take the parts there'} openMenu={setMenu} on={heading() === n.id} click={() => void goTo(n.id)} />}</For>
            </div>
          </Show>
        </section>
      </Show>
      <Show when={menu()}>{(m) => <ContextMenu {...m()} close={() => setMenu(null)} />}</Show>
    </>
  );
}

export function AssemblyStatus() {
  const text = () => (asmFreedom() === 0 ? 'Fully defined' : `${asmFreedom()} ${asmFreedom() === 1 ? 'freedom' : 'freedoms'} left`);
  return <Show when={asm().instances.length > 0}><div class="sketch-status" classList={{ done: asmFreedom() === 0 }} data-testid="assembly-status">{text()}</div></Show>;
}

/** How it's put down, always there so that the list stays where it is once something's picked. */
export function PlacingBar() {
  const p = () => placing(), off = () => !p();
  // The keys go to the view, as the mouse does next.
  const act = (run: () => void) => (e: MouseEvent) => { (e.currentTarget as HTMLElement).blur(); run(); };
  return (
    <div class="placing-bar" data-testid="placing-bar">
      <div class="mate-actions">
        <button class="mate-action" classList={{ on: !!p()?.flip }} disabled={off()} aria-label="Flip it" aria-pressed={!!p()?.flip} data-tip="Flip it" data-keys={keysOf('mate.flip')} data-testid="placing-flip" onClick={act(flipPlacing)}><Icon name="mate-flip" /></button>
        <button class="mate-action" disabled={off()} aria-label="Turn it by 90°" data-tip="Turn it by 90°" data-keys={keysOf('mate.turn')} data-testid="placing-turn" onClick={act(turnPlacing)}><Icon name="mate-turn" /></button>
        <button class="mate-action" disabled={!canHoldElse()} aria-label="Hold it by another connector" data-tip="Hold it by another connector" data-keys="Tab" data-testid="placing-hold" onClick={act(nextHold)}><Icon name="snap" /></button>
        <button class="mate-action" disabled={off()} aria-label="Put it at the origin" data-tip="Put it at the origin, as it is in its own tab" data-keys="Enter" data-testid="placing-origin" onClick={act(placeAtOrigin)}><Icon name="origin" /></button>
      </div>
      <label class="check"><input type="checkbox" data-testid="placing-fasten" checked={fastenToo()} onChange={(e) => { setFastenToo(e.currentTarget.checked); e.currentTarget.blur(); }} />Fasten where it snaps</label>
    </div>
  );
}

function InsertDialog() {
  closeOnEscape(() => insertOpen(), () => (placing() ? stopPlacing() : setInsertOpen(false)));
  onCleanup(stopPlacing);
  createEffect(() => { if (replacing()) stopPlacing(); });
  const chosen = (tab: string, body: string | null) => placing()?.what.tab === tab && placing()!.what.body === body;
  // One deleted meanwhile, as by an undo, can't be replaced any more.
  const old = () => { const r = replacing(); return r ? instanceById(r.id) ?? null : null; };
  createEffect(() => { if (replacing() && !old()) setInsertOpen(false); });
  const like = () => (old() ? samePart(old()!.id).length : 0);
  const pick = (tab: string, body: string | null) => void (replacing() ? body && replaceWith(tab, body) : startPlacing(tab, body));
  const title = () => (old() ? `Replace ${ownName(old()!)}` : 'Insert parts');
  return (
    <DialogFrame
      label={title()}
      testid="insert-dialog"
      icon={replacing() ? 'replace' : 'insert'}
      title={title()}
      actions={<button class="dialog-action" aria-label="Close" data-tip="Close" data-keys="Esc" onClick={() => setInsertOpen(false)}><Icon name="close" /></button>}
    >
        <Show when={!replacing()}><PlacingBar /></Show>
        <Show when={insertRows()} fallback={<p class="field-hint">Reading the Part Studios…</p>}>
          {(rows) => (
            <>
              <Show when={like() > 1}>
                <div class="segment" role="radiogroup" aria-label="What to replace" data-testid="replace-which">
                  <For each={[false, true]}>{(all) => <button role="radio" aria-checked={replacing()?.all === all} classList={{ on: replacing()?.all === all }} onClick={() => setReplacing({ ...replacing()!, all })}>{all ? `All ${like()} of this part` : 'Only this one'}</button>}</For>
                </div>
              </Show>
              <For each={rows()}>
                {(row) => (
                  <div class="insert-group" data-studio={row.tab}>
                    <button class="insert-row studio" classList={{ on: chosen(row.tab, null) }} disabled={row.assembly ? !!row.error : replacing() ? row.parts.length !== 1 : !row.parts.length} data-tip={replacing() ? undefined : row.assembly ? 'Insert it as a subassembly' : row.parts.length ? 'Insert all of its parts' : undefined} onClick={() => void (row.assembly ? startPlacing(row.tab, null, true) : pick(row.tab, replacing() ? row.parts[0].body : null))}>
                      <Icon name={row.assembly ? 'assembly' : 'part-studio'} />
                      <span class="feature-name">{row.name}</span>
                    </button>
                    <For each={row.parts}>
                      {(p) => (
                        <button class="insert-row part" classList={{ on: chosen(row.tab, p.body) }} data-part-body={p.body} disabled={old()?.tab === row.tab && old()?.body === p.body} onClick={() => pick(row.tab, p.body)}>
                          <Icon name="part" />
                          <span class="feature-name">{p.label}</span>
                        </button>
                      )}
                    </For>
                    <Show when={row.error}><p class={row.assembly ? 'field-hint' : 'dialog-error'} role={row.assembly ? undefined : 'alert'}>{row.error}</p></Show>
                    <Show when={!row.assembly && !row.parts.length && !row.error}><p class="field-hint">No parts yet</p></Show>
                  </div>
                )}
              </For>
              <Show when={!rows().length}><p class="field-hint">This document has no Part Studios.</p></Show>
              <Show when={replacing()} fallback={<button class="link" data-testid="insert-standard" onClick={openStandard}>Insert a standard part instead</button>}><p class="field-hint">Its mates, groups and patterns stay. One that can’t be told on the new part asks for a new place.</p></Show>
            </>
          )}
        </Show>
    </DialogFrame>
  );
}

function ConnectorWell(props: { label: string; which: 'first' | 'second' }) {
  const picked = () => mateDraft()?.[props.which] ?? null;
  const name = () => {
    const p = picked();
    const i = p && instanceById(p.instance);
    return i ? instanceName(i) : '';
  };
  return (
    <div class="field">
      <span class="field-label">{props.label}</span>
      <div class="pick-well" classList={{ waiting: !picked() }} data-testid={`mate-${props.which}`}>
        <Show when={picked()} fallback={<>Click a connector</>}>
          <span class="pick-text" data-tip={name()}>{name()}</span>
          <button class="link" onClick={() => updateDraft({ [props.which]: null })}>Clear</button>
        </Show>
      </div>
    </div>
  );
}

/** What can be changed of a subassembly's mate here: how far it goes. */
function InnerLimits() {
  const d = () => mateDraft()!;
  return (
    <>
      <For each={MATE_LIMITS[d().type]}>{(k) => <LimitField which={k} />}</For>
      <p class="field-hint limits-whose" data-testid="limits-whose">
        {d().inner!.own ? 'These limits count for this use of it only. ' : 'These are the subassembly’s limits. Others typed here count for this use of it only.'}
        <Show when={d().inner!.own}><button class="link" data-testid="limits-theirs" onClick={() => void theirLimits().then((why) => { if (why) toast(why, 'error'); })}>Use the subassembly’s</button></Show>
      </p>
    </>
  );
}

function MateDialog() {
  const d = () => mateDraft()!;
  const ready = () => !!d().first && !!d().second;
  /** A tangent mate's freedom depends on the faces: a ball on a plane has more than two planes face to face. */
  const dof = () => {
    if (d().type !== 'tangent') return MATE_DOF[d().type];
    const shape = (p: PickedConnector | null) => {
      const i = p && instanceById(p.instance);
      const part = i && partOf(i);
      return part ? shapeOf(part, p!.connector) ?? undefined : undefined;
    };
    return tangentFreedom(shape(d().first), shape(d().second));
  };
  return (
    <DialogFrame
      label="Mate"
      testid="mate-dialog"
      title={d().editing ? d().name : `${mateTypeName(d().type)} mate`}
      actions={
        <>
          <button class="dialog-action ok" disabled={!ready() || !!d().error} aria-label="Add mate" data-tip={d().editing ? 'Save' : 'Add mate'} data-keys="Enter" data-testid="mate-ok" onClick={() => whenTyped(acceptMate)}><Icon name="check" /></button>
          <button class="dialog-action" aria-label="Cancel" data-tip="Cancel" data-keys="Esc" onClick={cancelMate}><Icon name="close" /></button>
        </>
      }
    >
      <Show when={!d().inner} fallback={<InnerLimits />}>
        <div class="mate-types" role="radiogroup" aria-label="Mate type">
          <For each={MATE_TYPES}>
            {(t) => (
              <button class="mate-type" classList={{ on: d().type === t }} role="radio" aria-checked={d().type === t} aria-label={mateTypeName(t)} data-tip={mateTypeName(t)} data-mate-type={t} onClick={() => updateDraft({ type: t })}>
                <Icon name={mateIcon(t)} />
              </button>
            )}
          </For>
        </div>
        <p class="mate-dof">{WHAT_MOVES[d().type]}. {dof()} {dof() === 1 ? 'freedom' : 'freedoms'}.</p>
        <ConnectorWell label="First" which="first" />
        <ConnectorWell label="Second" which="second" />
        <div class="field">
          <span class="field-label">Align</span>
          <div class="mate-actions">
            <button class="mate-action" classList={{ on: d().flip }} disabled={!ready()} aria-label="Flip primary axis" aria-pressed={d().flip} data-tip="Flip primary axis" data-keys={keysOf('mate.flip')} data-testid="mate-flip" onClick={flipDraft}><Icon name="mate-flip" /></button>
            <button class="mate-action" disabled={!ready()} aria-label="Reorient secondary axis" data-tip="Reorient secondary axis" data-keys={keysOf('mate.turn')} data-testid="mate-turn" onClick={() => updateDraft({ quarter: (d().quarter + 1) % 4 })}><Icon name="mate-turn" /></button>
          </div>
        </div>
        <Show when={MATE_OFFSETS[d().type]}>
          {(keys) => (
            <For each={keys()}>
              {(k) => <TypedField label={k === 'turn' ? 'Turned by' : `Offset ${k.toUpperCase()}`} value={d().offset[k] ?? 0} typed={d().typed[`offset.${k}`]} unit={k === 'turn' ? '°' : 'mm'} testid={`mate-offset-${k}`} at={k} tip={offsetTip(k)} set={(text) => typeInMate(`offset.${k}`, text)} />}
            </For>
          )}
        </Show>
        <Show when={MATE_LIMITS[d().type]}>
          {(keys) => <For each={keys()}>{(k) => <LimitField which={k} />}</For>}
        </Show>
      </Show>
        <Show when={d().error}><p class="dialog-error" role="alert" data-testid="mate-error">{d().error}</p></Show>
    </DialogFrame>
  );
}

/** Enter in a dialog's box takes what's typed and then accepts the dialog, as it does in a feature's. */
const fieldKeys = (e: KeyboardEvent & { currentTarget: HTMLInputElement }) => {
  e.stopPropagation();
  if (e.key !== 'Enter' || !(mateDraft() || extraDraft())) return;
  e.preventDefault();
  e.currentTarget.blur();
  whenTyped(mateDraft() ? acceptMate : acceptExtra);
};
const num = (s: string, fallback: number) => (Number.isFinite(Number(s)) && s.trim() !== '' ? Number(s) : fallback);

export function NumberField(props: { label: string; value: number; unit?: string; testid: string; set: (v: number) => void }) {
  return (
    <label class="field">
      <span class="field-label">{props.label}</span>
      <span class="field-input">
        <input data-testid={props.testid} value={String(props.value)} onKeyDown={fieldKeys} onChange={(e) => props.set(num(e.currentTarget.value, props.value))} />
        <Show when={props.unit}><span class="unit">{props.unit}</span></Show>
      </span>
    </label>
  );
}

/** A box that takes a number, or an expression of the shared variables, and then says what that comes to. */
function TypedBox(props: { value: number | null; typed?: string; unit: string; testid: string; label?: string; placeholder?: string; set: (text: string) => Promise<boolean> }) {
  const shown = () => props.typed ?? (props.value === null ? '' : String(props.value));
  return (
    <span class="field-input" data-tip={props.typed && props.value !== null ? `${props.typed} = ${fmtNum(props.value)} ${props.unit}`.trim() : undefined}>
      <input data-names="" data-testid={props.testid} aria-label={props.label} placeholder={props.placeholder} spellcheck={false} value={shown()} onKeyDown={fieldKeys} onChange={(e) => { const box = e.currentTarget; void props.set(box.value).then(() => { box.value = shown(); }); }} />
      <span class="unit">{props.unit}</span>
    </span>
  );
}
const offsetTip = (k: string) => {
  const i = mateDraft()?.first && instanceById(mateDraft()!.first!.instance);
  if (!i) return undefined;
  return k === 'turn' ? `Turns ${instanceName(i)} about the blue axis` : `Moves ${instanceName(i)} the way the +${k.toUpperCase()} arrow points, and back with a minus`;
};
function TypedField(props: { at?: string; tip?: string; label: string; value: number; typed?: string; unit: string; testid: string; set: (text: string) => Promise<boolean> }) {
  return (
    <label class="field" data-tip={props.tip} onFocusIn={() => props.at && setOffsetAt(props.at)} onFocusOut={() => setOffsetAt(null)}>
      <span class="field-label">{props.label}</span>
      <TypedBox value={props.value} typed={props.typed} unit={props.unit} testid={props.testid} set={props.set} />
    </label>
  );
}

/** The least and most a joint can move. Blank is no limit, and the hint says where it is now. */
function LimitField(props: { which: 'travel' | 'turn' }) {
  const range = (): Range => mateDraft()?.limits[props.which] ?? [null, null];
  const unit = () => (props.which === 'turn' ? '°' : 'mm');
  const now = () => { const j = draftJoint(); return j ? `${fmtNum(j[props.which])} ${unit()}` : null; };
  const box = (end: 0 | 1, word: string) => (
    <TypedBox testid={`mate-${props.which}-${word}`} label={`${props.which === 'turn' ? 'Turn' : 'Travel'}, ${word === 'min' ? 'least' : 'most'}`} placeholder={word} value={range()[end]} typed={mateDraft()?.typed[`limits.${props.which}.${end}`]} unit={unit()} set={(text) => typeInMate(`limits.${props.which}.${end}`, text)} />
  );
  return (
    <div class="field" data-tip={now() ? `Now at ${now()}` : undefined}>
      <span class="field-label">{props.which === 'turn' ? 'Turn limits' : 'Travel limits'}</span>
      <div class="limit-pair">{box(0, 'min')}{box(1, 'max')}</div>
    </div>
  );
}

function PartsWell(props: { of: string[]; prompt: string }) {
  const active = () => !extraDraft()?.picking;
  return (
    <div class="pick-box" classList={{ waiting: !props.of.length, idle: !active() }} data-testid="extra-parts" onPointerDown={() => { const d = extraDraft(); if (d?.picking) setExtraDraft({ ...d, picking: false } as never); }}>
      <div class="pick-head"><span class="pick-label">Parts</span></div>
      <Show when={props.of.length} fallback={<div class="pick-prompt">{props.prompt}</div>}>
        <div class="pick-rows">
          <For each={props.of}>{(id) => <div class="pick-row"><span class="pick-name">{instanceById(id) ? instanceName(instanceById(id)!) : id}</span></div>}</For>
        </div>
      </Show>
    </div>
  );
}

/** What a relation's dialog holds: its type, its two mates, how fast the second goes and which way. */
function RelationFields(props: { item: RelationDraft }) {
  const r = () => props.item;
  const name = (id: string | null) => asm().mates.find((m) => m.id === id)?.name;
  const well = (which: 'first' | 'second') => {
    const key = () => RELATION_ENDS[r().type][which === 'first' ? 0 : 1];
    return (
      <div class="field">
        <span class="field-label">{r().type === 'screw' ? 'Mate' : r().type === 'rack' ? (which === 'first' ? 'Pinion' : 'Rack') : which === 'first' ? 'First' : 'Second'}</span>
        <div class="pick-well" classList={{ waiting: !r()[which] }} data-testid={`relation-${which}`}>
          <Show when={name(r()[which])} fallback={<>{r().type === 'screw' ? 'Click a cylindrical mate' : key() === 'turn' ? 'Click a mate that turns' : 'Click a mate that slides'}</>}>
            <span class="pick-text" data-tip={name(r()[which])}>{name(r()[which])}</span>
            <button class="link" onClick={() => updateExtra({ [which]: null })}>Clear</button>
          </Show>
        </div>
      </div>
    );
  };
  const teeth = () => r().teeth ?? [20, 20];
  const words = () => (r().first && (r().second || r().type === 'screw') ? relationWords({ ...r(), first: r().first!, second: r().second ?? r().first! }, asm().mates) : null);
  return (
    <>
      <div class="mate-types" role="radiogroup" aria-label="Relation type">
        <For each={RELATION_TYPES}>
          {(t) => <button class="mate-type" classList={{ on: r().type === t }} role="radio" aria-checked={r().type === t} aria-label={RELATION_NAMES[t]} data-tip={RELATION_NAMES[t]} data-relation-type={t} onClick={() => setRelationType(t)}><Icon name={`relation-${t}`} /></button>}
        </For>
      </div>
      {well('first')}
      <Show when={r().type !== 'screw'}>{well('second')}</Show>
      <Show when={r().type === 'gear'}>
        <div class="segment" role="radiogroup" aria-label="Given by">
          <button classList={{ on: !r().teeth }} data-testid="relation-by-ratio" onClick={() => { if (r().teeth) updateExtra({ ratio: teeth()[0] / teeth()[1], teeth: undefined, typed: undefined }); }}>Ratio</button>
          <button classList={{ on: !!r().teeth }} data-testid="relation-by-teeth" onClick={() => { if (!r().teeth) updateExtra({ teeth: [20, 20], ratio: undefined, typed: undefined }); }}>Teeth</button>
        </div>
      </Show>
      <Show when={r().type === 'gear' && r().teeth}>
        <TypedField label="First’s teeth" unit="" value={teeth()[0]} typed={r().typed?.['teeth.0']} testid="relation-teeth-first" set={(t) => typeInRelation('teeth.0', t)} />
        <TypedField label="Second’s teeth" unit="" value={teeth()[1]} typed={r().typed?.['teeth.1']} testid="relation-teeth-second" set={(t) => typeInRelation('teeth.1', t)} />
      </Show>
      <Show when={(r().type === 'gear' && !r().teeth) || r().type === 'linear'}>
        <TypedField label="Ratio" unit="" value={r().ratio ?? 1} typed={r().typed?.ratio} testid="relation-ratio" set={(t) => typeInRelation('ratio', t)} />
      </Show>
      <Show when={r().type === 'rack'}>
        <div class="segment" role="radiogroup" aria-label="Given by">
          <button classList={{ on: r().radius === undefined }} data-testid="relation-by-turn" onClick={() => { if (r().radius !== undefined) updateExtra({ perTurn: 2 * Math.PI * r().radius!, radius: undefined, typed: undefined }); }}>Per turn</button>
          <button classList={{ on: r().radius !== undefined }} data-testid="relation-by-radius" onClick={() => { if (r().radius === undefined) updateExtra({ radius: Math.round(((r().perTurn ?? 10) / (2 * Math.PI)) * 1e6) / 1e6, perTurn: undefined, typed: undefined }); }}>Pitch radius</button>
        </div>
      </Show>
      <Show when={r().type === 'rack' && r().radius !== undefined}>
        <TypedField label="Radius" unit="mm" value={r().radius!} typed={r().typed?.radius} testid="relation-radius" set={(t) => typeInRelation('radius', t)} />
      </Show>
      <Show when={r().perTurn !== undefined}>
        <TypedField label="Each turn" unit="mm" value={r().perTurn!} typed={r().typed?.perTurn} testid="relation-per-turn" set={(t) => typeInRelation('perTurn', t)} />
      </Show>
      <label class="check"><input type="checkbox" data-testid="relation-reverse" checked={r().reverse} onChange={(e) => updateExtra({ reverse: e.currentTarget.checked })} />{r().type === 'gear' ? 'Turn opposite ways' : 'Reverse'}</label>
      <Show when={words()}><p class="field-hint" data-testid="relation-words">{words()}. They keep where they are to each other now.</p></Show>
      <Show when={words() && extraMissing()}><p class="dialog-error" role="alert" data-testid="relation-error">{extraMissing()}</p></Show>
    </>
  );
}

function connectorWords(c: { instance: string; connector: ConnectorRef } | null) {
  if (!c) return null;
  const i = instanceById(c.instance);
  return `${c.connector.kind === 'edge' ? 'Edge' : 'Face'} of ${i ? instanceName(i) : 'a part'}`;
}

/** A pattern or replicate of parts, or an exploded view. */
function ExtraDialog() {
  const d = () => extraDraft()!;
  const title = () => d().item.name;
  return (
    <DialogFrame
      label={title()}
      testid="extra-dialog"
      icon={d().kind === 'pattern' ? (d().item as { type: string }).type === 'linear' ? 'pattern-linear' : 'pattern-circular' : d().kind === 'relation' ? `relation-${(d().item as RelationDraft).type}` : d().kind}
      title={title()}
      actions={
        <>
          <button class="dialog-action ok" disabled={!!extraMissing()} aria-label="OK" data-tip={extraMissing() ?? 'OK'} data-keys="Enter" data-testid="extra-ok" onClick={() => whenTyped(acceptExtra)}><Icon name="check" /></button>
          <button class="dialog-action" aria-label="Cancel" data-tip="Cancel" data-keys="Esc" onClick={cancelExtra}><Icon name="close" /></button>
        </>
      }
    >
      <Switch>
        <Match when={d().kind === 'pattern' && (d().item as import('./model').PatternData)}>
          {(p) => (
            <>
              <PartsWell of={p().of} prompt="Click the parts to copy" />
              <div class="segment" role="radiogroup" aria-label="Pattern type">
                <button classList={{ on: p().type === 'linear' }} onClick={() => updateExtra({ type: 'linear' })}>Linear</button>
                <button classList={{ on: p().type === 'circular' }} onClick={() => updateExtra({ type: 'circular' })}>Circular</button>
              </div>
              <div class="field">
                <span class="field-label">{p().type === 'linear' ? 'Direction' : 'Axis'}</span>
                <div class="segment" role="radiogroup" aria-label="Pattern axis" data-testid="pattern-axis">
                  <For each={['x', 'y', 'z'] as const}>{(a) => <button classList={{ on: p().axis === a }} data-axis={a} onClick={() => updateExtra({ axis: a }, false)}>{a.toUpperCase()}</button>}</For>
                  <button classList={{ on: typeof p().axis !== 'string' || d().picking }} data-axis="connector" onClick={() => updateExtra({}, true)}>Pick</button>
                </div>
              </div>
              <Show when={typeof p().axis !== 'string' || d().picking}>
                <p class="field-hint" data-testid="pattern-axis-pick">{d().picking ? 'Click a face or edge in the view: the pattern goes along its connector’s Z.' : `Along ${connectorWords(p().axis as { instance: string; connector: ConnectorRef })}, following it.`}</p>
              </Show>
              <Show when={p().type === 'linear'} fallback={<TypedField label="Angle" unit="°" value={p().degrees} typed={p().typed?.degrees} testid="pattern-degrees" set={(t) => typeInPattern('degrees', t)} />}>
                <TypedField label="Distance" unit="mm" value={p().spacing} typed={p().typed?.spacing} testid="pattern-spacing" set={(t) => typeInPattern('spacing', t)} />
              </Show>
              <TypedField label="Instances" unit="" value={p().count} typed={p().typed?.count} testid="pattern-count" set={(t) => typeInPattern('count', t)} />
              <p class="field-hint">Copies follow the parts as their mates move them. They can't be mated themselves.</p>
            </>
          )}
        </Match>
        <Match when={d().kind === 'replicate' && (d().item as import('./model').ReplicateData)}>
          {(r) => {
            const places = () => {
              const t = r().target && instanceById(r().target);
              const part = t && partOf(t);
              return part ? replicateFrom(asm(), r(), part) : null;
            };
            const count = () => places()?.to.length ?? 0;
            return (
              <>
                <PartsWell of={r().of} prompt="Click the parts to copy, such as a screw" />
                <div class="pick-box" classList={{ waiting: !r().connector, idle: !d().picking }} data-testid="replicate-target" onPointerDown={() => { if (!d().picking) setExtraDraft({ ...d(), picking: true } as never); }}>
                  <div class="pick-head"><span class="pick-label">Placed at</span></div>
                  <Show when={r().connector} fallback={<div class="pick-prompt">Click the face they're at, such as the hole a screw is in</div>}>
                    <div class="pick-rows"><div class="pick-row"><span class="pick-name">{connectorWords({ instance: r().target, connector: r().connector! })}</span></div></div>
                  </Show>
                </div>
                <Show when={r().connector}><p class="field-hint" data-testid="replicate-count">{count() ? `${count()} more ${count() === 1 ? 'place' : 'places'} like it, so ${count()} ${count() === 1 ? 'copy' : 'copies'} of each part.` : 'No other face of that part is like this one.'}</p></Show>
                <Show when={r().of.length && count() && !places()?.mated}><p class="field-hint" data-testid="replicate-loose">No mate holds the parts to that one, so the copies are placed as if the parts were at the face you clicked.</p></Show>
              </>
            );
          }}
        </Match>
        <Match when={d().kind === 'position' && (d().item as PositionData)}>
          {(p) => (
            <>
              <Show when={positionJoints(p()).length} fallback={<p class="field-hint">Nothing here turns or slides by a mate, so it only keeps where the parts are.</p>}>
                <For each={positionJoints(p()).map((j) => `${j.mate.id}.${j.key}`)}>
                  {(key) => {
                    const j = () => positionJoints(p()).find((x) => `${x.mate.id}.${x.key}` === key);
                    return <Show when={j()}>{(x) => <TypedField label={MATE_LIMITS[x().mate.type]!.length > 1 ? `${x().mate.name}, ${x().key}` : x().mate.name} value={Number(x().value.toFixed(3))} typed={x().typed} unit={x().key === 'turn' ? '°' : 'mm'} testid={`position-${key}`} set={(text) => typeInPosition(key, text)} />}</Show>;
                  }}
                </For>
              </Show>
              <Show when={positionProblem(p())}>{(why) => <p class="report-warn" role="status" data-testid="position-problem">{why()}</p>}</Show>
              <p class="field-hint">A joint can be an expression of the shared variables, such as stroke / 2, and then follows them.</p>
            </>
          )}
        </Match>
        <Match when={d().kind === 'relation' && (d().item as RelationDraft)}>{(r) => <RelationFields item={r()} />}</Match>
        <Match when={d().kind === 'explode'}><ExplodeFields /></Match>
      </Switch>
    </DialogFrame>
  );
}

/** What floats over an assembly's view. */
export function AssemblyDialogs() {
  return (
    <>
      <Show when={mateDraft()}><MateDialog /></Show>
      <Show when={extraDraft() && !mateDraft()}><Show when={extraDraft()?.kind === 'standard'} fallback={<ExtraDialog />}><StandardDialog /></Show></Show>
      <Show when={insertOpen() && !mateDraft() && !extraDraft()}><Show when={insertingStandard()} fallback={<InsertDialog />}><StandardInsert /></Show></Show>
    </>
  );
}

export function AssemblyEmpty() {
  return (
    <Show
      when={!reading()?.opening && !unreadable()}
      fallback={
        <div class="empty" data-testid="assembly-opening" role="status">
          <p>{unreadable() ?? `Opening ${activeTab()?.name ?? 'the assembly'}…`}</p>
          <Show when={reading()?.of}><p>Reading {reading()!.what}, {reading()!.done + 1} of {reading()!.of}</p>
            <Show when={progressWords(asideWork().get(reading()!.tab ?? ''))}>{(w) => <p data-testid="assembly-opening-work">{w()}</p>}</Show>
          </Show>
        </div>
      }
    >
      <Show when={!asm().instances.length && !insertOpen()}>
        <div class="empty" data-testid="assembly-empty">
          <p>This assembly is empty.</p>
          <button class="link asm-empty-link" onClick={() => void openInsert()}>Insert a part from a Part Studio</button>
        </div>
      </Show>
    </Show>
  );
}

