import './remarks.css';
import { createEffect, createSignal, For, on, onCleanup, Show, untrack } from 'solid-js';
import { activeDef } from '../features/dialog';
import { busy, doc, edgeList, faceList, mesh, type EdgeInfo, type FaceInfo } from '../store/doc';
import { activeTabId, notStudio } from '../store/tabs';
import { hiddenParts, mode, selectedFeature, selectedPart, selection, toast } from '../store/ui';
import { previewOpen } from '../preview/store';
import { ContextMenu, closeOnEscape, type MenuItem } from '../ui/ContextMenu';
import { DialogFrame } from '../ui/DialogFrame';
import { Icon } from '../ui/icons';
import { frame, view } from '../viewport/instance';
import { addRemark, anchorText, changeRemark, deleteRemark, findAll, remarks, selectFound } from './store';
import type { Anchor, Found, Remark } from './model';

type V3 = [number, number, number];
interface Draft { tab: string; id?: string; text: string; on: Anchor[]; moved?: boolean }
export const [noteDraft, setNoteDraft] = createSignal<Draft | null>(null);
/** How what each note is on stood when the model was last built. While a dialog is open it's as before that. */
const [found, setFound] = createSignal<ReadonlyMap<string, Found>>(new Map());
/** Where a note is in the view, and which way its face looks, if it's a flat one. */
interface Spot { id: string; at: V3; out?: V3; part: number }
const [spots, setSpots] = createSignal<Spot[]>([]);
const fail = (e: unknown) => toast((e as Error).message, 'error');
export const canNote = () => !notStudio() && mode() === 'part' && !activeDef() && !previewOpen();

/** Starts a note on what's given, or on what's selected. */
export async function startNote(on?: Anchor[]) {
  if (!canNote()) return;
  setNoteDraft({ tab: activeTabId(), text: '', on: on ?? (await selected()) });
}
/** For the menus of the view and the lists. */
export const noteItem = (on?: Anchor[]): MenuItem => ({ label: 'Add note…', disabled: !canNote(), run: () => startNote(on) });
const editNote = (r: Remark) => { if (canNote()) setNoteDraft({ tab: activeTabId(), id: r.id, text: r.text, on: r.on }); };

async function selected(): Promise<Anchor[]> {
  const s = selection(), faces = s.faces.length ? await faceList() : [], edges = s.edges.length ? await edgeList() : [], part = selectedPart(), f = selectedFeature();
  const picks: Anchor[] = [...s.faces.flatMap((i) => (faces[i] ? [{ face: faces[i].key }] : [])), ...s.edges.flatMap((i) => (edges[i] ? [{ edge: edges[i].select }] : []))];
  if (picks.length) return picks;
  if (part !== null && mesh()?.parts[part]) return [{ body: mesh()!.parts[part].name }];
  return f !== null ? [{ of: f }] : [];
}

/** The point on some faces nearest a place, as near as the middle of a triangle is. The middle of a face may be in a hole, or on a cylinder's axis. */
function onFaces(of: ReadonlySet<number>, center: V3): V3 {
  const m = mesh()!;
  let best: V3 = center, least = Infinity;
  for (let t = 0; t < m.indices.length; t += 3) {
    const [a, b, c] = [m.indices[t], m.indices[t + 1], m.indices[t + 2]];
    if (!of.has(m.faceIds[a])) continue;
    const p = [0, 1, 2].map((k) => (m.positions[a * 3 + k] + m.positions[b * 3 + k] + m.positions[c * 3 + k]) / 3) as V3, d = Math.hypot(...p.map((v, k) => v - center[k]));
    if (d < least) { least = d; best = p; }
  }
  return best;
}
function spotOf(r: Remark, f: Found, faces: FaceInfo[], edges: EdgeInfo[]): Spot | null {
  const m = mesh();
  if (!m) return null;
  if (f.faces.length && faces[f.faces[0]]) { const i = f.faces[0], x = faces[i]; return { id: r.id, at: onFaces(new Set([i]), x.center), ...(x.surface === 'plane' ? { out: x.normal } : {}), part: m.parts.findIndex((p) => p.faces.includes(i)) }; }
  if (f.edges.length && edges[f.edges[0]]) return { id: r.id, at: edges[f.edges[0]].midpoint, part: m.parts.findIndex((p) => p.edges.includes(f.edges[0])) };
  if (!f.parts.length) return null;
  // The middle of its top.
  const own = new Set(m.parts[f.parts[0]].faces), lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let v = 0; v < m.faceIds.length; v++) if (own.has(m.faceIds[v])) for (let k = 0; k < 3; k++) { const x = m.positions[v * 3 + k]; lo[k] = Math.min(lo[k], x); hi[k] = Math.max(hi[k], x); }
  return { id: r.id, at: onFaces(own, [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, hi[2]]), part: f.parts[0] };
}

const goTo = (r: Remark) => { if (canNote() && !busy()) selectFound(found().get(r.id)); };
const menuFor = (r: Remark): (MenuItem | null)[] => [
  { label: 'Edit', disabled: !canNote(), run: () => editNote(r) },
  { label: r.done ? 'Not done' : 'Done', disabled: !canNote(), run: () => changeRemark(r.id, { done: !r.done }) },
  null,
  { label: 'Delete', danger: true, disabled: !canNote(), run: () => deleteRemark(r.id) },
];
const STATE: Record<Found['state'], string> = { there: '', partly: 'partly gone', away: 'not there now', gone: 'gone' };
const tip = (r: Remark) => [r.text, r.answer ? `Answer: ${r.answer}` : '', found().get(r.id)?.why ?? ''].filter(Boolean).join('\n');

/** The notes on the open Part Studio, in the sidebar. Without any there's no section. */
export function Remarks() {
  const [menu, setMenu] = createSignal<{ x: number; y: number; id: string } | null>(null);
  const open = () => remarks().filter((r) => !r.done).length;
  const of = (id: string) => remarks().find((r) => r.id === id);
  return (
    <Show when={!notStudio() && remarks().length}>
      <section class="panel remarks" aria-label="Notes" data-testid="remarks">
        <h2>Notes ({open()})</h2>
        <div class="remark-list">
          <For each={[...remarks()].sort((a, b) => Number(!!a.done) - Number(!!b.done)).map((r) => r.id)}>
            {(id) => (
              <Show when={of(id)}>
                {(r) => (
                  <div
                    class="asm-row remark-row" classList={{ done: !!r().done }} tabIndex={0} data-remark={id} data-state={found().get(id)?.state} data-tip={tip(r())}
                    onClick={() => goTo(r())} onDblClick={() => editNote(r())}
                    onKeyDown={(e) => { if (e.key === 'Enter') editNote(r()); }}
                    onContextMenu={(e) => { e.preventDefault(); setMenu({ x: e.clientX, y: e.clientY, id }); }}
                  >
                    <Icon name={r().done ? 'check' : 'comment'} size={14} />
                    <span class="feature-name">{r().text.split('\n')[0]}</span>
                    <span class="remark-state">{STATE[found().get(id)?.state ?? 'there'] || (r().by === 'agent' ? 'Agent' : r().answer ? 'answered' : '')}</span>
                  </div>
                )}
              </Show>
            )}
          </For>
        </div>
        <Show when={menu() && of(menu()!.id)}>{(r) => <ContextMenu x={menu()!.x} y={menu()!.y} close={() => setMenu(null)} items={menuFor(r())} />}</Show>
      </section>
    </Show>
  );
}

/** A small sign in a list's row, for a feature or part with an open note on it. */
export function RemarkSign(props: { on: { of: number } | { body: string } }) {
  const mine = () => remarks().filter((r) => !r.done && r.on.some((a) => ('of' in props.on ? 'of' in a && a.of === props.on.of : 'body' in a && a.body === props.on.body)));
  return <Show when={mine().length}><span class="remark-sign" aria-label="Has a note" data-testid="remark-sign" data-tip={mine().map((r) => r.text).join('\n')}><Icon name="comment" size={13} /></span></Show>;
}

/** The open notes in the view: a small sign at each. One on the far side is fainter. */
export function RemarkMarks() {
  let look = 0;
  // Not by whether the kernel is busy: looking makes it so.
  createEffect(on([remarks, mesh, activeDef, () => doc.steps.map((s) => s.state).join()], ([list, , def]) => {
    if (def || notStudio()) return;
    const n = ++look;
    if (!list.length) { setFound(new Map()); setSpots([]); return; }
    void findAll(list).then(async (now) => {
      const live = list.filter((r) => !r.done), some = (k: 'faces' | 'edges') => live.some((r) => now.get(r.id)?.[k].length);
      const faces = some('faces') ? await faceList() : [], edges = some('edges') ? await edgeList() : [];
      if (n !== look) return;
      setFound(now);
      setSpots(live.flatMap((r) => spotOf(r, now.get(r.id)!, faces, edges) ?? []));
    }).catch(() => { /* The kernel was stopped. It's looked at again once the model is built. */ });
  }));
  const [menu, setMenu] = createSignal<{ x: number; y: number; id: string } | null>(null);
  const of = (id: string) => remarks().find((r) => r.id === id);
  const shown = () => (canNote() && !noteDraft() ? spots().filter((s) => of(s.id) && !of(s.id)!.done && !hiddenParts().has(s.part)) : []);
  const place = (s: Spot) => {
    frame();
    const cam = view.renderer?.camera;
    if (!cam) return { display: 'none' };
    const [x, y] = cam.project(s.at), back = cam.back(), far = s.out && s.out.reduce((t, v, k) => t + v * back[k], 0) < 0.02;
    return { transform: `translate(${x}px, ${y}px)`, opacity: far ? 0.35 : 1 };
  };
  return (
    <div class="remark-marks" data-testid="remark-marks">
      <For each={shown()}>
        {(s) => (
          <button class="remark-mark" style={place(s)} data-remark-mark={s.id} aria-label={`Note: ${of(s.id)?.text}`} data-tip={of(s.id) ? tip(of(s.id)!) : ''}
            onClick={() => goTo(of(s.id)!)} onDblClick={() => editNote(of(s.id)!)}
            onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); setMenu({ x: e.clientX, y: e.clientY, id: s.id }); }}
          ><Icon name="comment" size={14} /></button>
        )}
      </For>
      <Show when={menu() && of(menu()!.id)}>{(r) => <ContextMenu x={menu()!.x} y={menu()!.y} close={() => setMenu(null)} items={menuFor(r())} />}</Show>
    </div>
  );
}

export function NoteDialog() {
  return <Show when={noteDraft()?.tab === activeTabId() && canNote()}><Fields /></Show>;
}

function Fields() {
  const d = () => noteDraft()!, was = () => remarks().find((r) => r.id === d().id);
  const [done, setDone] = createSignal(!!untrack(was)?.done);
  let area!: HTMLTextAreaElement;
  const close = () => setNoteDraft(null);
  closeOnEscape(() => true, close);
  // What's clicked while it's open is what it's on from then on.
  createEffect(on([selection, selectedPart, selectedFeature], () => {
    let live = true;
    onCleanup(() => { live = false; });
    void selected().then((on) => { if (live && noteDraft() && on.length) setNoteDraft({ ...noteDraft()!, on, moved: true }); });
  }, { defer: true }));
  const accept = async () => {
    const { id, text, on, moved } = d();
    if (!text.trim() || !on.length) { area.focus(); return; }
    close();
    if (id) await changeRemark(id, { text, done: done(), ...(moved ? { on } : {}) });
    else await addRemark({ text, on });
  };
  const words = () => d().on.map((a) => anchorText(a));
  return (
    <DialogFrame
      label={d().id ? 'Edit note' : 'Add note'} testid="note-dialog" icon="comment" title={d().id ? 'Edit note' : 'Add note'}
      actions={
        <>
          <button class="dialog-action ok" aria-label="OK" data-tip="OK" data-testid="note-ok" disabled={!d().text.trim() || !d().on.length} onClick={() => accept().catch(fail)}><Icon name="check" /></button>
          <button class="dialog-action" aria-label="Cancel" data-tip="Cancel" data-keys="Esc" onClick={close}><Icon name="close" /></button>
        </>
      }
    >
      <textarea
        ref={(el) => { area = el; queueMicrotask(() => { el.focus(); el.setSelectionRange(el.value.length, el.value.length); }); }}
        class="remark-text" rows={3} maxLength={2000} placeholder="What’s to be done, or to be known" aria-label="Note" data-testid="note-text" value={d().text}
        onInput={(e) => setNoteDraft({ ...d(), text: e.currentTarget.value })}
        onKeyDown={(e) => { if (e.key !== 'Escape') e.stopPropagation(); if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); accept().catch(fail); } }}
      />
      <Show when={was()?.answer}>{(a) => <p class="field-hint" data-testid="note-answer">Answer: {a()}</p>}</Show>
      <div class="pick-box" classList={{ waiting: !d().on.length }} data-testid="note-on">
        <div class="pick-head"><span class="pick-label">On</span></div>
        <Show when={d().on.length} fallback={<div class="pick-prompt">Click a face, an edge, a part or a feature</div>}>
          <div class="pick-rows">
            <For each={words().slice(0, 4)}>{(w) => <div class="pick-row"><span class="pick-name">{w}</span></div>}</For>
            <Show when={words().length > 4}><div class="pick-row"><span class="pick-name">and {words().length - 4} more</span></div></Show>
          </div>
        </Show>
      </div>
      <Show when={d().id}><label class="check"><input type="checkbox" data-testid="note-done" checked={done()} onChange={(e) => setDone(e.currentTarget.checked)} /> Done</label></Show>
    </DialogFrame>
  );
}
