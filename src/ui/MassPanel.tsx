import { createEffect, createMemo, createResource, createSignal, For, on, Show } from 'solid-js';
import { gramsIn, gramsOf, MATERIALS, meshMass, outgrown, ownMassProblem, readOwnMass, type MassProps, type OwnMass, type Weighed } from '../features/mass';
import { fmtNum, partLabel } from '../features/words';
import { bodyVolumes, doc, mesh, partLooks, setPartsMass, volumeError, type ToolError } from '../store/doc';
import { selectedPart, selection, toast } from '../store/ui';
import { Icon } from './icons';

export const [massOpen, setMassOpen] = createSignal(false);

/** What a part's look says of its mass. A file may hold anything there. */
const weighed = (name: string): Weighed => { const l = partLooks()[name]; return { material: l?.material, mass: readOwnMass(l?.mass) }; };
const massText = (g: number) => (g >= 1000 ? `${fmtNum(g / 1000)} kg` : `${fmtNum(g)} g`);

/**
 * Onshape's mass properties: for the parts selected, or every part, their volume, area and, with a material or a mass
 * or density of their own, mass, with the centre of mass and the moments of inertia about it.
 */
export function MassPanel() {
  const m = () => mesh();
  /** The parts it's about: those with a face selected, or the one picked in the list, or every solid part. */
  const scope = createMemo(() => {
    const parts = (m()?.parts ?? []).map((p, i) => ({ ...p, i })).filter((p) => !p.sheet);
    const sel = selection();
    const chosen = selectedPart() !== null ? parts.filter((p) => p.i === selectedPart()) : parts.filter((p) => p.faces.some((f) => sel.faces.includes(f)));
    return { parts: chosen.length ? chosen : parts, all: !chosen.length };
  });
  const props = createMemo(() => {
    const mm = m();
    if (!mm) return null;
    const each = scope().parts.map((p) => ({ p, mass: meshMass(mm, new Set(p.faces)), of: weighed(p.name) }));
    const ok = each.filter((x): x is typeof x & { mass: MassProps } => !!x.mass);
    if (!ok.length) return null;
    const volume = ok.reduce((t, x) => t + x.mass.volume, 0);
    // The mesh is a close copy of the part. With the kernel's exact volume to hand, what comes from volumes is scaled to it.
    const exact = scope().all && doc.solid?.volume !== undefined ? doc.solid.volume / volume : 1;
    // Weighted by mass where every part has one, and by volume where some don't.
    const known = ok.every((x) => gramsOf(x.of, 1) !== null);
    const w = (x: (typeof ok)[number]) => (known ? gramsOf(x.of, x.mass.volume * exact)! : x.mass.volume * exact);
    const at = (x: (typeof ok)[number]) => (known ? x.of.mass?.center ?? x.mass.center : x.mass.center);
    const total = ok.reduce((t, x) => t + w(x), 0);
    const center = [0, 1, 2].map((k) => ok.reduce((t, x) => t + w(x) * at(x)[k], 0) / total) as [number, number, number];
    // Each part's inertia, moved to the shared centre of mass.
    const inertia = [0, 1, 2].map((i) => [0, 1, 2].map((j) => ok.reduce((t, x) => {
      const d = [0, 1, 2].map((k) => at(x)[k] - center[k]);
      const shift = (i === j ? d[0] * d[0] + d[1] * d[1] + d[2] * d[2] : 0) - d[i] * d[j];
      return t + w(x) * (x.mass.inertia[i][j] / x.mass.volume + shift);
    }, 0)));
    const own = ok.filter((x) => x.of.mass?.grams !== undefined);
    return { volume, mass: known ? total : null, center, inertia, known, typed: own.reduce((t, x) => t + x.of.mass!.grams!, 0), moved: ok.some((x) => x.of.mass?.center) };
  });
  // Exact figures from the kernel when it's about every part.
  const volume = () => (scope().all && doc.solid?.volume !== undefined ? doc.solid.volume : props()?.volume ?? 0);
  const names = () => scope().parts.map((p) => p.name);
  /** What's picked in the list: a material, `grams` or `density` for one of their own, or nothing. */
  const given = (w: Weighed) => (w.mass ? (w.mass.grams !== undefined ? 'grams' : 'density') : w.material ?? '');
  const kinds = createMemo(() => [...new Set(names().map((n) => given(weighed(n))))]);
  /** Picked in the list, but with nothing typed yet. */
  const [asking, setAsking] = createSignal<'grams' | 'density' | null>(null);
  createEffect(on(() => names().join(), () => setAsking(null), { defer: true }));
  const kind = () => asking() ?? (kinds().length === 1 ? kinds()[0] : null);
  /** The one part's own mass, or the density they all have. */
  const own = createMemo((): OwnMass | undefined => { const all = names().map((n) => weighed(n).mass); return all.length && all.every((o) => JSON.stringify(o) === JSON.stringify(all[0])) ? all[0] : undefined; });
  const give = async (to: { material?: string; mass?: OwnMass }) => {
    const wrong = to.mass && ownMassProblem(to.mass);
    if (wrong) return void toast(wrong, 'error');
    try { await setPartsMass(names(), to); setAsking(null); } catch (e) { toast((e as ToolError).message, 'error'); }
  };
  const pick = (v: string) => { if (v === 'grams' || v === 'density') setAsking(v); else void give({ material: v || undefined }); };
  const shapes = () => { const p = scope().parts, mm = m(); return p.length === 1 && mm ? meshMass(mm, new Set(p[0].faces))?.center : undefined; };
  const typeMass = (text: string) => {
    const grams = gramsIn(text);
    if (grams === null) return void toast('A mass is like 390, 390 g or 0.39 kg.', 'error');
    void give({ mass: { grams, ...(own()?.center ? { center: own()!.center } : {}) } });
  };
  const typeDensity = (text: string) => void give({ mass: { density: Number(text.replace(',', '.')) || 0, ...(own()?.center ? { center: own()!.center } : {}) } });
  /** One coordinate of the center of mass. Left empty it's the shape's, and with all three so there's none of its own. */
  const typeCenter = (k: number, text: string) => {
    const of = shapes(), { center, ...rest } = own()!, v = Number(text.replace(',', '.'));
    if (!of || !Number.isFinite(v)) return void toast('A center of mass is in mm, in the part’s own coordinates.', 'error');
    const to = [0, 1, 2].map((i) => (i === k ? (text.trim() ? v : of[i]) : center?.[i] ?? of[i])) as [number, number, number];
    void give({ mass: { ...rest, ...(to.every((x, i) => Math.abs(x - of[i]) < 1e-9) ? {} : { center: to }) } });
  };
  // Whether a typed mass is of the part as it is now, which takes the kernel's own volumes.
  const [volumes] = createResource(() => names().some((n) => weighed(n).mass?.grams !== undefined) && m(), async () => bodyVolumes());
  const changed = () => (volumes.state === 'ready' ? names().filter((n) => { const v = volumes()!.get(n); return v !== undefined && outgrown(weighed(n), v); }) : []);
  const called = (n: string) => partLabel(m()?.parts ?? [], n, partLooks());
  const outside = () => { const s = scope().parts, c = own()?.center, mm = m(); if (!c || s.length !== 1 || !mm) return false; const of = new Set(s[0].faces); let lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity]; mm.faceIds.forEach((f, i) => { if (of.has(f)) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], mm.positions[i * 3 + k]); hi[k] = Math.max(hi[k], mm.positions[i * 3 + k]); } }); return c.some((x, k) => x < lo[k] - 1e-3 || x > hi[k] + 1e-3); };
  const unit = () => (props()?.known ? 'g·mm²' : 'mm⁵');
  return (
    <section class="mass-panel" aria-label="Mass properties" data-testid="mass-panel" data-card="mass">
      <header class="flat-head">
        <h2>Mass properties</h2>
        <button class="mini" aria-label="Close mass properties" data-tip="Close" onClick={() => setMassOpen(false)}><Icon name="close" /></button>
      </header>
      <div class="mass-body">
        <p class="mass-scope" data-testid="mass-scope">
          {scope().all ? `All parts (${scope().parts.length})` : scope().parts.map((p) => partLabel(m()?.parts ?? [], p.name, partLooks())).join(', ')}
        </p>
        <label class="mass-material">
          <span class="field-label">Material</span>
          <select class="select" data-testid="mass-material" value={kind() ?? ''} onChange={(e) => pick(e.currentTarget.value)}>
            <option value="" selected={!kind()}>{kind() === null ? 'Several' : 'None'}</option>
            <For each={MATERIALS}>{(x) => <option value={x.name} selected={kind() === x.name}>{x.name} ({x.density} g/cm³)</option>}</For>
            <option value="density" selected={kind() === 'density'}>Density of its own…</option>
            <option value="grams" selected={kind() === 'grams'} disabled={scope().parts.length !== 1}>Mass of its own…</option>
          </select>
        </label>
        <Show when={kind() === 'grams' && scope().parts.length === 1}>
          <label class="field">
            <span class="field-label">Mass</span>
            <span class="field-input"><input data-testid="mass-own" placeholder="390 g, 0.39 kg" value={own()?.grams ?? ''} onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') e.currentTarget.blur(); }} onChange={(e) => typeMass(e.currentTarget.value)} /><span class="unit">g</span></span>
          </label>
        </Show>
        <Show when={kind() === 'density'}>
          <label class="field">
            <span class="field-label">Density</span>
            <span class="field-input"><input data-testid="mass-density" value={own()?.density ?? ''} onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') e.currentTarget.blur(); }} onChange={(e) => typeDensity(e.currentTarget.value)} /><span class="unit">g/cm³</span></span>
          </label>
        </Show>
        <Show when={own() && !asking() && scope().parts.length === 1}>
          <div class="field" role="group" aria-label="Center of mass of its own">
            <span class="field-label" data-tip="In the part’s own coordinates. Leave one empty for the shape’s">Center</span>
            <span class="field-control mass-center">
              <For each={['X', 'Y', 'Z']}>{(a, k) => <span class="field-input"><input data-testid={`mass-center-${a.toLowerCase()}`} aria-label={`Center of mass, ${a}`} placeholder={shapes() ? fmtNum(shapes()![k()]) : ''} value={own()?.center?.[k()] ?? ''} onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') e.currentTarget.blur(); }} onChange={(e) => typeCenter(k(), e.currentTarget.value)} /></span>}</For>
            </span>
          </div>
        </Show>
        <For each={changed()}>
          {(n) => (
            <div class="mass-note" role="status" data-testid="mass-outgrown">
              <p><b>{called(n)}</b> had {fmtNum(weighed(n).mass!.volume!)} mm³ when its mass was typed, and has {fmtNum(volumes()!.get(n)!)} now. It’s still taken as {massText(weighed(n).mass!.grams!)}.</p>
              <button class="mini" aria-label="The mass still fits" data-tip="The mass still fits" data-testid="mass-fits" onClick={() => void setPartsMass([n], { mass: weighed(n).mass }).catch((e) => toast((e as ToolError).message, 'error'))}><Icon name="check" /></button>
            </div>
          )}
        </For>
        <Show when={outside()}><p class="mass-note" data-testid="mass-outside">Its center of mass is outside the part.</p></Show>
        <Show when={props()} fallback={<p class="flat-empty">No solid part to measure.</p>}>
          {(p) => (
            <dl class="mass-facts">
              <dt>Mass</dt><dd data-fact="mass">{p().mass !== null ? massText(p().mass!) : 'No material'}<Show when={p().mass !== null && p().typed}><span class="mass-typed" data-testid="mass-typed" data-tip="Typed, and not worked out from the volume">{p().typed >= p().mass! * (1 - 1e-9) ? 'typed' : `${massText(p().typed)} of it typed`}</span></Show></dd>
              <dt>Volume</dt><dd data-fact="volume">{fmtNum(volume())}{scope().all && volumeError() !== null ? ` ± ${fmtNum(volumeError()!)}` : ''} mm³</dd>
              <dt>Center of mass</dt>
              <dd data-fact="center">{p().center.map((c) => fmtNum(c)).join(', ')} mm</dd>
              <dt class="mass-wide">Moments of inertia, about the center of mass, {unit()}</dt>
              <dd class="mass-wide">
                <table class="mass-tensor">
                  <tbody>
                    <For each={['x', 'y', 'z']}>
                      {(a, i) => (
                        <tr>
                          <For each={['x', 'y', 'z']}>{(b, j) => <td data-tip={`L${a}${b}`}>{fmtNum(p().inertia[i()][j()])}</td>}</For>
                        </tr>
                      )}
                    </For>
                  </tbody>
                </table>
              </dd>
            </dl>
          )}
        </Show>
        <Show when={props()?.known && props()!.typed}><p class="mass-scope mass-how">A typed mass is spread as the shape is{props()!.moved ? ', about the center it was given' : ''}. It stays when the shape changes.</p></Show>
      </div>
    </section>
  );
}
