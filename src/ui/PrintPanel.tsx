import { createEffect, createMemo, createSignal, For, on, onCleanup, Show } from 'solid-js';
import { asm, instanceById, instanceName, partOf, selectedInstances, shownExplode } from '../assembly/store';
import { activeDef } from '../features/dialog';
import { faceWord, fmtNum, partLabel } from '../features/words';
import { alike, AXES, AXIS_NAMES, checkPart, export3mf, placedAt, printPart, setPrintMarks, setPrintOpen, setPrintPart, setPrintSettings, solidParts, targetOf, tooNarrow, tooThin, upFor, wrongSettings, type PrintSettings, type Target } from '../print/check';
import { setThickOpen, thickOpen, thickShown } from '../print/colors';
import type { Checked } from '../print/worker';
import { doc, faceList, mesh, partLooks, type ToolError } from '../store/doc';
import { inAssembly } from '../store/tabs';
import { hiddenParts, selectedPart, selection, toast } from '../store/ui';
import { view } from '../viewport/instance';
import { cross, normalize, quatRotate, type V3 } from '../viewport/math';
import { Icon } from './icons';

const area = (v: number) => `${fmtNum(v >= 100 ? Math.round(v) : v)} mm²`;
const AXIS_WORDS: Record<string, string> = { z: 'Z up', '-z': 'Z down', x: 'X up', '-x': 'X down', y: 'Y up', '-y': 'Y down' };

/** A flat face to lie on, by which way is up then. */
const wayName = (up: V3) => { const a = AXIS_NAMES.find((k) => AXES[k].every((v, i) => Math.abs(v - up[i]) < 1e-4)); return a ? AXIS_WORDS[a] : 'On a slanted face'; };

interface Shown { target: Target; found: Checked; up: { up: V3; lost: boolean; face: number | null } }
/** A place clicked in a list: where it is, a line across it if it's a wall, and from where it can be seen. */
interface Spot { id: string; from: V3; to: V3 | null; look: V3 | null; marks?: Float32Array }

/** A box for one number, which goes back to what it was if what's typed is no good. */
function NumberBox(props: { value: number; label: string; tip?: string; unit?: string; testid: string; set: (v: number) => boolean }) {
  return (
    <span class="field-input">
      <input
        aria-label={props.label} data-tip={props.tip} data-testid={props.testid} value={String(props.value)} onKeyDown={(e) => e.stopPropagation()}
        onChange={(e) => { const text = e.currentTarget.value.trim().replace(',', '.'); if (!text || !props.set(Number(text))) e.currentTarget.value = String(props.value); }}
      />
      <Show when={props.unit}><span class="unit">{props.unit}</span></Show>
    </span>
  );
}

/** What would go wrong printing a part: thin walls, overhangs, how it stands on the bed and which way to lay it. */
export function PrintPanel() {
  const [shown, setShown] = createSignal<Shown | null>(null);
  const [busy, setBusy] = createSignal(false);
  const [problem, setProblem] = createSignal<string | null>(null);
  const [spot, setSpot] = createSignal<Spot | null>(null);
  const [turn, setTurn] = createSignal(true);

  // It's about the part last picked, in the view or a list, and at first the first one.
  createEffect(() => {
    if (inAssembly()) {
      const picked = selectedInstances()[0];
      if (picked) setPrintPart(picked);
      return;
    }
    const all = mesh()?.parts ?? [], row = selectedPart(), sel = selection().faces;
    const picked = row !== null ? all[row] : all.find((p) => p.faces.some((f) => sel.includes(f)));
    if (picked && !picked.sheet) setPrintPart(picked.name);
  });
  const which = createMemo(() => {
    const p = printPart();
    if (inAssembly()) return p && instanceById(p) ? p : null;
    const list = solidParts();
    return (list.find((x) => x.name === p) ?? list[0])?.name ?? null;
  });

  /** What a check is of: not where an assembly's part stands, so moving it doesn't check it again. */
  const source = createMemo(() => { const m = mesh(), p = which(), i = p && inAssembly() ? instanceById(p) : undefined; return inAssembly() ? i && partOf(i) : m; });
  const settings = createMemo(() => (inAssembly() ? '' : JSON.stringify([doc.app?.print, doc.app?.parts])));

  let turnOf = 0;
  createEffect(() => {
    const part = which();
    source();
    settings();
    // A dialog's preview isn't the part yet.
    if (activeDef()) return;
    const mine = ++turnOf;
    if (!part) { setShown(null); setBusy(false); setProblem(null); return; }
    setBusy(true);
    void (async () => {
      const target = await targetOf(part);
      if (mine !== turnOf) return;
      if (!target) { setShown(null); setProblem('That’s a surface, not a solid part.'); return; }
      const up = upFor(target, target.settings.up[target.body]);
      const found = await checkPart(target, target.settings, up.up);
      if (mine !== turnOf) return;
      setSpot(null);
      setProblem(null);
      setShown({ target, found, up });
    })().catch((e) => { if (mine === turnOf) { setShown(null); setProblem(`The part couldn’t be checked. ${(e as Error).message}`); } }).finally(() => { if (mine === turnOf) setBusy(false); });
  });

  const pose = () => (inAssembly() ? instanceById(which() ?? '')?.pose : undefined);
  const world = (p: V3): V3 => { const at = pose(); return at ? (Array.from(placedAt(Float32Array.from(p), at)) as V3) : p; };
  const inSight = () => {
    if (inAssembly()) return !shownExplode() && !asm().instances.find((i) => i.id === which())?.hidden;
    return ![...hiddenParts()].some((i) => mesh()?.parts[i]?.name === which());
  };
  // The view has it only as long as it's true of what's on show.
  createEffect(() => {
    const s = shown();
    if (!s || busy() || activeDef() || !inSight()) return void setPrintMarks(null);
    const at = pose(), put = (a: Float32Array) => (at ? placedAt(a, at) : a), x = spot();
    setPrintMarks({ thin: put(s.found.walls.thin), over: put(s.found.lay.drawn), line: x?.to ? [world(x.from), world(x.to)] : null, spot: x?.marks ? put(x.marks) : null, at: x ? world(x.to ? [0, 1, 2].map((k) => (x.from[k] + x.to![k]) / 2) as V3 : x.from) : null });
  });
  onCleanup(() => { turnOf++; setPrintMarks(null); });

  const show = (x: Spot) => {
    setSpot(x);
    const r = view.renderer, s = shown();
    if (!r || !s) return;
    const at = pose(), a = world(x.from), b = world(x.to ?? x.from), away = Math.max(Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) * 1.5, Math.hypot(...s.found.lay.size) * 0.15);
    const back = x.look && (at ? quatRotate(at.q, x.look) : x.look);
    let rot;
    if (back) {
      const right = Math.abs(back[2]) > 0.999 ? ([1, 0, 0] as V3) : normalize(cross([0, 0, 1], back));
      rot = r.camera.rotFromBasis(right, cross(back, right), back);
    }
    r.camera.fitBox([0, 1, 2].map((k) => Math.min(a[k], b[k]) - away) as V3, [0, 1, 2].map((k) => Math.max(a[k], b[k]) + away) as V3, 340, rot);
    r.invalidate();
  };

  const change = (patch: Partial<PrintSettings>): boolean => {
    const why = wrongSettings(patch);
    if (why) toast(why, 'error');
    else setPrintSettings(patch).catch((e) => toast((e as ToolError).message, 'error'));
    return !why;
  };
  const setUp = (t: Target, up: string) => change({ up: { ...t.settings.up, [t.body]: up } });
  const keyOf = (t: Target, face: number) => `face:${t.faces[face]?.key ?? t.faces[face]?.name}`;
  /** Lays the part on the flat face selected in the view. */
  const layOnSelected = async (t: Target) => {
    const own = mesh()?.parts.find((p) => p.name === t.body), at = selection().faces.find((f) => own?.faces.includes(f)), f = at === undefined ? undefined : (await faceList())[at];
    if (f?.surface !== 'plane') return toast('Select a flat face of the part first, the one to lie on the bed.', 'error');
    setUp(t, `face:${f.key ?? f.name}`);
  };
  const faceName = (t: Target, face: number) => faceWord(t.faces[face]?.surface);

  return (
    <section class="mass-panel" aria-label="Print check" aria-busy={busy()} data-testid="print-panel" data-card="print">
      <header class="flat-head">
        <h2>Print check</h2>
        <button class="mini" aria-label="Close print check" data-tip="Close" onClick={() => setPrintOpen(false)}><Icon name="close" /></button>
      </header>
      <div class="print-body">
        <Show when={!inAssembly() && solidParts().length > 1}>
          <label class="field">
            <span class="field-label">Part</span>
            <select class="select" data-testid="print-part" value={which() ?? ''} onChange={(e) => setPrintPart(e.currentTarget.value)}>
              <For each={solidParts()}>{(p) => <option value={p.name} selected={p.name === which()}>{partLabel(mesh()?.parts ?? [], p.name, partLooks())}</option>}</For>
            </select>
          </label>
        </Show>
        <Show when={inAssembly()}>
          <p class="report-note" data-testid="print-scope">{which() ? instanceName(instanceById(which()!)!) : 'Select a part to check it.'}</p>
        </Show>
        <Show when={problem()}><p class="report-warn" role="alert">{problem()}</p></Show>
        <Show when={shown()} fallback={<Show when={busy()}><p class="report-note">Checking the part…</p></Show>}>
          {(s) => {
            const t = () => s().target, set = () => t().settings, lay = () => s().found.lay;
            const thin = () => alike(tooThin(s().found.walls, set().wall));
            const narrow = () => tooNarrow(s().found.walls, set().wall);
            const least = () => s().found.walls.places[0];
            const upNow = () => t().settings.up[t().body] ?? 'z';
            const isUp = (up: V3) => up.every((v, i) => Math.abs(v - lay().up[i]) < 1e-6);
            const wallSpot = (w: Checked['walls']['places'][number], id: string): Spot => ({ id, from: w.from, to: w.runsOut ? null : w.to, look: w.look });
            /** Clicking a line again goes on to the next of the places like it. */
            const nextOf = (g: Checked['walls']['places'], i: number) => {
              const [line, at] = (spot()?.id ?? '').split('.'), n = line === `w${i}` ? (Number(at) + 1) % g.length : 0;
              show(wallSpot(g[n], `w${i}.${n}`));
            };
            const showTip = () => {
              const [line, at] = (spot()?.id ?? '').split('.'), all = narrow(), n = line === 'tip' ? (Number(at) + 1) % all.length : 0, x = all[n];
              show({ id: `tip.${n}`, from: x.from, to: x.width > 0 ? x.to : null, look: x.look });
            };
            return (
              <>
                <Show
                  when={!inAssembly()}
                  fallback={<p class="report-note">Checked by the settings of {t().studio || 'its Part Studio'}: walls from {fmtNum(set().wall)} mm, overhangs to {fmtNum(set().overhang)}°.</p>}
                >
                  <div class="field"><span class="field-label">Thinnest wall</span><NumberBox label="Thinnest wall" value={set().wall} unit="mm" testid="print-wall" set={(wall) => change({ wall })} /></div>
                  <div class="field"><span class="field-label">Overhang to</span><NumberBox label="Overhang to" value={set().overhang} unit="°" testid="print-overhang" set={(overhang) => change({ overhang })} /></div>
                  <div class="field"><span class="field-label">Bridge to</span><NumberBox label="Bridge to" value={set().bridge} unit="mm" testid="print-bridge" set={(bridge) => change({ bridge })} /></div>
                  <div class="field">
                    <span class="field-label">Bed</span>
                    <span class="print-bed">
                      <For each={['Width', 'Depth', 'Height']}>{(name, i) => (
                        <NumberBox label={`Bed ${name.toLowerCase()}`} tip={name} value={set().bed[i()]} testid={`print-bed-${i()}`} set={(v) => change({ bed: set().bed.map((x, k) => (k === i() ? v : x)) as V3 })} />
                      )}</For>
                    </span>
                  </div>
                  <label class="field">
                    <span class="field-label">Which way up</span>
                    <select class="select" data-testid="print-up" value={AXIS_WORDS[upNow()] ? upNow() : 'face'} onChange={(e) => (e.currentTarget.value === 'face' ? undefined : setUp(t(), e.currentTarget.value))}>
                      <For each={AXIS_NAMES}>{(a) => <option value={a} selected={upNow() === a}>{AXIS_WORDS[a]}</option>}</For>
                      <Show when={!AXIS_WORDS[upNow()]}><option value="face" selected>On a flat face</option></Show>
                    </select>
                  </label>
                  <button class="btn" data-testid="print-on-face" data-tip="Select the flat face that goes on the bed, then press this" onClick={() => void layOnSelected(t())}>Lay on the selected face</button>
                </Show>
                <Show when={s().up.lost}><p class="report-warn" role="status" data-testid="print-lost">The face it was laid on is gone, so Z is up for now.</p></Show>

                <h3>
                  <Show when={!thickShown()}><span class="print-key" /></Show>Walls
                  <button class="mini print-colors" classList={{ on: thickOpen() }} aria-pressed={thickOpen()} aria-label="Color the parts by wall thickness" data-tip="Color the parts by wall thickness" data-testid="print-colors" onClick={() => setThickOpen(!thickOpen())}><Icon name="thickness" /></button>
                </h3>
                <Show
                  when={thin().length}
                  fallback={
                    <Show when={least()} fallback={<p class="report-note">No walls to measure.</p>}>
                      {(w) => <p class="report-note" data-testid="print-walls-fine">None is under {fmtNum(set().wall)} mm. The thinnest is <button class="report-pair link" data-testid="print-thinnest" onClick={() => show(wallSpot(w(), 'least'))}>{w().thickness.toFixed(2)} mm</button>.</p>}
                    </Show>
                  }
                >
                  <table class="report-table" data-testid="print-walls">
                    <thead><tr><th scope="col">Under {fmtNum(set().wall)} mm</th><th scope="col">Thickness</th></tr></thead>
                    <tbody>
                      <For each={thin().slice(0, 12)}>
                        {(g, i) => (
                          <tr classList={{ lit: !!spot()?.id.startsWith(`w${i()}.`) }}>
                            <td><button class="report-pair" data-tip={g.length > 1 ? 'Show it. Click again for the next one.' : 'Show it'} onClick={() => nextOf(g, i())}>{g[0].runsOut ? 'Sharp edge' : g[0].faces[0] === g[0].faces[1] ? `Across a ${faceName(t(), g[0].faces[0]).toLowerCase()}` : `${faceName(t(), g[0].faces[0])} to ${faceName(t(), g[0].faces[1]).toLowerCase()}`}{g.length > 1 ? `, ${g.length} places` : ''}</button></td>
                            <td data-tip={g[0].runsOut ? undefined : `Give or take ${g[0].offBy.toFixed(3)} mm`}>{g[0].runsOut ? 'Runs out' : `${g[0].thickness.toFixed(2)} mm`}</td>
                          </tr>
                        )}
                      </For>
                    </tbody>
                  </table>
                  <Show when={thin().length > 12}><p class="report-note">And {thin().length - 12} more, all marked in the view.</p></Show>
                </Show>

                <Show when={narrow().length}>
                  <p class="report-note" data-testid="print-tips">
                    <button class="report-pair link" data-tip={narrow().length > 1 ? 'Show the narrowest. Click again for the next one.' : 'Show it'} onClick={showTip}>
                      Narrow tips: {narrow().length === 1 ? '1 place' : `${narrow().length} places`}, {narrow()[0].width > 0 ? `down to ${narrow()[0].width.toFixed(2)} mm` : 'down to a sharp edge or point'}
                    </button>
                  </p>
                </Show>

                <h3><Show when={!thickShown()}><span class="print-key over" /></Show>Overhangs</h3>
                <Show when={thickShown() && lay().overhangs.length}><p class="report-note">They’re marked in the view again once the thickness colors are off.</p></Show>
                <Show when={lay().overhangs.length} fallback={<p class="report-note" data-testid="print-no-overhang">Nothing needs support.</p>}>
                  <table class="report-table" data-testid="print-overhangs">
                    <thead><tr><th scope="col">Over {fmtNum(set().overhang)}° from the vertical</th><th scope="col">Area</th></tr></thead>
                    <tbody>
                      <For each={lay().overhangs.slice(0, 8)}>
                        {(o, i) => (
                          <tr classList={{ lit: spot()?.id === `o${i()}` }}>
                            <td><button class="report-pair" data-tip="Show it" onClick={() => show({ id: `o${i()}`, from: o.at, to: null, look: o.look, marks: o.marks })}>{faceName(t(), o.face)}, {o.steepest > 89.5 ? 'flat ceiling' : `up to ${Math.round(o.steepest)}°`}</button></td>
                            <td>{area(o.area)}</td>
                          </tr>
                        )}
                      </For>
                    </tbody>
                    <tfoot><tr><td>Total{lay().overhangs.length > 8 ? `, ${lay().overhangs.length} faces` : ''}</td><td data-testid="print-over-area">{area(lay().area)}</td></tr></tfoot>
                  </table>
                </Show>
                <Show when={lay().bridged > 0.5}><p class="report-note" data-testid="print-bridged">{area(lay().bridged)} more is bridged or a small hole’s top, and fine.</p></Show>

                <h3>On the bed</h3>
                <dl class="mass-facts">
                  <dt>Stands on</dt><dd data-testid="print-foot">{lay().foot > 0 ? area(lay().foot) : 'No flat face'}</dd>
                  <dt>Size</dt><dd data-testid="print-size">{lay().size.map((v) => fmtNum(v)).join(' × ')} mm</dd>
                  <dt>Bed</dt><dd data-testid="print-fits">{!lay().fits ? 'Doesn’t fit' : lay().turned ? `Fits turned ${lay().turned}°` : 'Fits'}</dd>
                </dl>
                <Show when={lay().tips}><p class="report-warn" role="status">It would tip over: its weight isn’t over what it stands on.</p></Show>

                <Show when={s().found.ways.length}>
                  <table class="report-table" data-testid="print-ways">
                    <thead><tr><th scope="col">Best ways to lay it</th><th scope="col">Overhang</th><th scope="col">Foot</th></tr></thead>
                    <tbody>
                      <For each={s().found.ways}>
                        {(w) => (
                          <tr classList={{ lit: isUp(w.up) }}>
                            <td>
                              <Show when={!inAssembly() && !isUp(w.up)} fallback={<>{wayName(w.up)}{isUp(w.up) ? ', as now' : ''}</>}>
                                <button class="report-pair" data-tip="Lay it on this face" onClick={() => setUp(t(), keyOf(t(), w.face))}>{wayName(w.up)}</button>
                              </Show>
                            </td>
                            <td>{area(w.area)}</td><td>{area(w.foot)}</td>
                          </tr>
                        )}
                      </For>
                    </tbody>
                  </table>
                </Show>

                <Show when={!isUp([0, 0, 1])}>
                  <label class="check"><input type="checkbox" data-testid="print-turn" checked={turn()} onChange={(e) => setTurn(e.currentTarget.checked)} /> Turn it this way up in the file</label>
                </Show>
                <button class="btn" data-testid="print-3mf" onClick={() => void export3mf({ target: t(), ...(turn() && !isUp([0, 0, 1]) ? { up: lay().up } : {}) })}>Save part as 3MF</button>

                <details class="print-rules">
                  <summary>What counts</summary>
                  <p>A wall is measured straight through, between two surfaces that face away from each other to within 30°. So corners, edges and fillets don’t count as thin, but an outside edge sharper than 30° runs out to nothing. What tapers by 30° to 60°, as a gear’s teeth, has no one thickness: it’s told apart as a narrow tip, by how wide it is at its end. A thin spot under {fmtNum(s().found.walls.span)} mm across can be missed.</p>
                  <p>An overhang is what looks down and leans more than {fmtNum(set().overhang)}° from the vertical. A chamfer at just that is fine, and so is what’s held on both sides within {fmtNum(set().bridge)} mm, as a ceiling between two walls or the top of a small hole, and the first 0.3 mm over the bed.</p>
                </details>
              </>
            );
          }}
        </Show>
      </div>
    </section>
  );
}
