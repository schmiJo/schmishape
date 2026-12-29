import { createEffect, createMemo, createSignal, For, on, Show } from 'solid-js';
import { fmtNum } from '../features/words';
import { Icon } from '../ui/icons';
import type { JointValue } from './model';
import { MATE_LIMITS } from './solver';
import { asm, entered, jointValues, mateFailures, keepPoses, posesNow, reading, instanceName, selectedInstances, selectInstances, unreadable } from './store';
import { canGoOn, checkTravel, goOn, jointWay, positionWay, stopTravel, touching, travel, travelling, travelStale, stretches, type Close, type Only, type Way, type Worst } from './travel';
import { NumberField } from './ui';
import { toast } from '../store/ui';
import { checkInterference, clashes, clashesStale, partsMass, partsRows, partsWhy, readPartsList, report, reportBusy, savePartsCsv, setReport, unchecked } from './report';
import { keysOr } from '../shortcuts';

const grams = (g: number) => (g >= 1000 ? `${fmtNum(g / 1000)} kg` : `${fmtNum(g)} g`);

/** How many of each part there are, as Onshape's bill of materials says, with the mass of those that have a material or a mass of their own. */
function PartsList() {
  // Only what it's made of matters here, so dragging a part about doesn't ask the kernel again.
  createEffect(on(() => JSON.stringify([asm().instances.map((i) => [i.tab, i.body]), asm().patterns, asm().replicates]), () => void readPartsList()));
  const mass = createMemo(partsMass);
  return (
    <div class="mass-body">
      <Show when={partsRows().length} fallback={<p class="flat-empty" data-testid="parts-none">{unreadable() ?? (entered() && !asm().instances.length ? 'Insert parts and they’re listed here.' : null) ?? (partsWhy() ?? 'Reading the parts…')}</p>}>
        <table class="report-table" data-testid="parts-list">
          <thead><tr><th scope="col">Part</th><th scope="col">Qty</th><th scope="col">Material</th><th scope="col">Mass</th></tr></thead>
          <tbody>
            <For each={partsRows()}>
              {(r) => (
                <tr>
                  <td><span class="report-name" data-tip={r.studio}>{r.name}</span></td>
                  <td>{r.count}</td>
                  <td classList={{ 'report-own': !!r.own }} data-tip={r.own === 'mass' ? 'Its mass was typed in its Part Studio, and isn’t from its volume' : r.own ? 'It has a density of its own' : undefined}>{r.own === 'mass' ? 'mass typed' : r.own ? 'own density' : r.material ?? '–'}</td>
                  <td data-tip={r.mass !== null && r.count > 1 ? `${grams(r.mass)} each` : undefined}>{r.mass === null ? '–' : grams(r.mass * r.count)}</td>
                </tr>
              )}
            </For>
          </tbody>
          <tfoot>
            <tr>
              <td>Total</td><td>{partsRows().reduce((t, r) => t + r.count, 0)}</td><td />
              <td data-testid="parts-mass">{mass().grams === null ? '–' : grams(mass().grams!)}</td>
            </tr>
          </tfoot>
        </table>
        <Show when={mass().without.length}>
          <p class="report-note" data-testid="parts-without">{mass().grams !== null ? `The total leaves out ${mass().without.map((r) => r.name).join(', ')}, which ${mass().without.length === 1 ? 'has' : 'have'} no ${mass().without.every((r) => !r.material) ? 'material' : 'mass'}.` : 'Give parts a material or a mass in their Part Studio, under Mass properties, to see what they weigh.'}</p>
        </Show>
        <For each={partsRows().filter((r) => r.outgrown)}>{(r) => <p class="report-warn" data-testid="parts-outgrown">{r.name} has another volume than when its mass was typed, and is still taken as {grams(r.mass!)}. Mass properties in its Part Studio changes that.</p>}</For>
        <button class="btn" data-testid="parts-csv" onClick={() => void savePartsCsv()}>Save as CSV</button>
      </Show>
    </div>
  );
}

/** Which pairs couldn't be told about, and why as far as that's of use to anyone. */
function unsureWords(pairs: { a: string; b: string; why?: string }[], everywhere = false) {
  const named = pairs.slice(0, 3).map((x) => `${x.a} and ${x.b}`).join(', '), more = pairs.length - 3;
  return `${named}${more > 0 ? ` and ${more} more pairs` : ''} couldn’t be checked${everywhere ? ' everywhere' : ''}, and may run into each other. ${pairs.every((x) => /degenerate|tangent/.test(x.why ?? '')) ? 'Some of their faces lie too nearly in line to tell where they cross. Moving one part a little usually helps.' : 'What they share couldn’t be worked out where they are now.'}`;
}

function Interference() {
  return (
    <div class="mass-body">
      <Show when={!reportBusy()} fallback={<p class="report-note">Checking every pair of parts…</p>}>
        <Show when={clashes()}>
          {(c) => (
            <div classList={{ outdated: clashesStale() }}>
              <Show when={clashesStale()}><p class="report-warn" role="status" data-testid="clashes-stale">Parts have moved since this was checked.</p></Show>
              <Show when={unchecked().length}>
                <p class="report-warn" role="status" data-testid="unchecked">{unsureWords(unchecked())}</p>
              </Show>
              <Show when={c().list.length} fallback={<p class="report-note" data-testid="no-clashes">{clashesStale() ? 'No parts ran into each other then.' : 'No parts run into each other.'}</p>}>
                <table class="report-table" data-testid="clashes">
                  <thead><tr><th scope="col">Parts</th><th scope="col">Shared</th></tr></thead>
                  <tbody>
                    <For each={c().list}>
                      {(x) => (
                        <tr>
                          <td><button class="report-pair" onClick={() => selectInstances([...new Set(x.instances)])}>{x.a}<br />{x.b}</button></td>
                          <td data-tip={x.volume === null ? unsureWords([x]) : undefined}>{x.volume === null ? 'Not checked' : `${fmtNum(x.volume)} mm³`}</td>
                        </tr>
                      )}
                    </For>
                  </tbody>
                </table>
              </Show>
              <Show when={c().threaded.length}>
                <p class="report-note" data-testid="threaded" data-tip={c().threaded.map((x) => `${x.a} in ${x.b}`).join(', ')}>{c().threaded.length === 1 ? 'One screw in its thread, which isn’t counted.' : `${c().threaded.length} screws in their threads, which aren’t counted.`}</p>
              </Show>
              <Show when={asm().instances.some((i) => i.hidden)}><p class="report-note">Hidden parts aren’t checked.</p></Show>
            </div>
          )}
        </Show>
        <button class="btn" data-testid="check-again" onClick={() => void checkInterference()}>{clashes() ? 'Check again' : 'Check'}</button>
      </Show>
      <TravelCheck />
    </div>
  );
}

const unitOf = (key: string) => (key === 'turn' ? '°' : ' mm');
/** Where on the way something was found: the joints' values there. */
function placeWords(way: Way, place: number) {
  const joints = Object.entries(way.places[place].joints);
  const said = joints.slice(0, 2).flatMap(([id, v]) => Object.entries(v).map(([k, x]) => `${joints.length > 1 ? `${asm().mates.find((m) => m.id === id)?.name ?? id} ` : ''}${fmtNum(x)}${unitOf(k)}`));
  return said.length ? `at ${said.join(', ')}${joints.length > 2 ? ', …' : ''}` : `place ${place + 1} of ${way.places.length}`;
}

/** From where to where two parts run into each other, and where they're clear of each other just before and after that. */
function stretchWords(way: Way, w: Worst, checked: number): { text: string; tip: string }[] {
  const bare = (p: number) => placeWords(way, p).replace(/^at /, '');
  return stretches(w, checked).map(({ from, to, before, after }) => {
    const clear = [before, after].flatMap((p) => (p === null ? [] : [bare(p)]));
    return {
      text: from === to ? `Only ${placeWords(way, from)}` : `From ${bare(from)} to ${bare(to)}`,
      tip: clear.length ? `Clear of each other at ${clear.join(' and ')}. Check a shorter way or more places to have it closer.` : 'All the way that was checked',
    };
  });
}

/** The same check along the way of a joint, or between two named positions. */
function TravelCheck() {
  /** What moves: a mate's id and which way, or the positions. */
  const joints = () => asm().mates.filter((m) => !m.suppressed && !mateFailures().has(m.id)).flatMap((m) => (MATE_LIMITS[m.type] ?? []).map((key) => ({ id: `${m.id}.${key}`, mate: m, key, name: MATE_LIMITS[m.type]!.length > 1 ? `${m.name}, ${key}` : m.name })));
  const positions = () => asm().positions ?? [];
  const [picked, setPicked] = createSignal<string | null>(null);
  const what = () => { const p = picked(); return p === 'positions' && positions().length > 1 ? p : (joints().find((j) => j.id === p) ?? joints()[0])?.id ?? (positions().length > 1 ? 'positions' : null); };
  const joint = () => joints().find((j) => j.id === what());
  const [ends, setEnds] = createSignal<[number | null, number | null]>([null, null]);
  const [between, setBetween] = createSignal<[string | null, string | null]>([null, null]);
  const [places, setPlaces] = createSignal(25);
  /** From limit to limit, or where there's none, a whole turn or 10 mm from where it is. */
  const end = (n: 0 | 1): number => {
    const j = joint();
    if (!j) return 0;
    const typed = ends()[n], range = j.mate.limits?.[j.key] ?? [null, null];
    const now = Math.round((jointValues().get(j.mate.id)?.[j.key as keyof JointValue] ?? 0) * 1000) / 1000, span = j.key === 'turn' ? 360 : 10;
    return typed ?? range[n] ?? (n ? (range[0] ?? now) + span : range[1] !== null ? range[1] - span : now);
  };
  const position = (n: 0 | 1) => positions().find((p) => p.id === between()[n]) ?? positions()[n];
  const setOne = <T,>(pair: [T, T], n: 0 | 1, v: T): [T, T] => (n ? [pair[0], v] : [v, pair[1]]);
  const check = async () => {
    const j = joint();
    const way = j ? await jointWay(j.mate, j.key, end(0), end(1), places()) : await positionWay(position(0), position(1), places());
    const why = typeof way === 'string' ? way : await checkTravel(way, Infinity, only());
    if (why) toast(why, 'error');
  };
  const more = async () => { const why = await goOn(); if (why) toast(why, 'error'); };
  const [of, setOf] = createSignal<'all' | 'any' | 'between'>('all');
  const chosen = () => selectedInstances().filter((id) => asm().instances.some((i) => i.id === id));
  /** With nothing selected it's of all, whatever was picked before. */
  const which = () => (chosen().length < (of() === 'between' ? 2 : 1) ? 'all' : of());
  const only = (): Only => {
    const ids = chosen();
    return which() === 'any' ? { parts: ids } : which() === 'between' ? { pairs: ids.flatMap((a, n) => ids.slice(n + 1).map((b): [string, string] => [a, b])) } : {};
  };
  const names = () => chosen().map((id) => instanceName(asm().instances.find((i) => i.id === id)!)).join(', ');
  const gapWords = (c: Close) => (c.gap + c.offBy < 1e-3 ? 'Touching' : touching(c) ? <>Touching or nearly<br />under {(c.gap + c.offBy).toFixed(3)} mm</> : <>{c.gap.toFixed(3)} mm<Show when={c.offBy >= 5e-4}><br />± {c.offBy.toFixed(3)}</Show></>);
  /** Takes the parts to a place on the way, as a change that can be undone, and selects the pair. */
  const show = (instances: string[], place: number) => {
    const t = travel();
    if (!t) return;
    if (!travelStale()) keepPoses(posesNow(), t.way.places[place].poses);
    selectInstances([...new Set(instances)]);
  };
  return (
    <Show when={what()}>
      <section class="travel" aria-label="Over a travel" data-testid="travel">
        <h3>Over a travel</h3>
        <label class="field">
          <span class="field-label">Move</span>
          <select class="select" data-testid="travel-what" value={what()!} onChange={(e) => { setPicked(e.currentTarget.value); setEnds([null, null]); }}>
            <For each={joints()}>{(j) => <option value={j.id} selected={j.id === what()}>{j.name}</option>}</For>
            <Show when={positions().length > 1}><option value="positions" selected={what() === 'positions'}>Between two positions</option></Show>
          </select>
        </label>
        <Show
          when={joint()}
          fallback={
            <For each={[0, 1] as const}>
              {(n) => (
                <label class="field">
                  <span class="field-label">{n ? 'To' : 'From'}</span>
                  <select class="select" data-testid={`travel-position-${n}`} value={position(n)?.id} onChange={(e) => setBetween(setOne(between(), n, e.currentTarget.value))}>
                    <For each={positions()}>{(p) => <option value={p.id} selected={p.id === position(n)?.id}>{p.name}</option>}</For>
                  </select>
                </label>
              )}
            </For>
          }
        >
          {(j) => <For each={[0, 1] as const}>{(n) => <NumberField label={n ? 'To' : 'From'} value={end(n)} unit={j().key === 'turn' ? '°' : 'mm'} testid={`travel-${n ? 'to' : 'from'}`} set={(v) => setEnds(setOne(ends(), n, v))} />}</For>}
        </Show>
        <label class="field">
          <span class="field-label">Pairs</span>
          <select class="select" data-testid="travel-of" value={which()} data-tip={chosen().length ? names() : 'Select parts first to check only those.'} onChange={(e) => setOf(e.currentTarget.value as 'all')}>
            <option value="all" selected={which() === 'all'}>All parts</option>
            <option value="any" disabled={!chosen().length} selected={which() === 'any'}>With a selected part</option>
            <option value="between" disabled={chosen().length < 2} selected={which() === 'between'}>Between the selected parts</option>
          </select>
        </label>
        <NumberField label="Places" value={places()} testid="travel-places" set={(v) => setPlaces(Math.max(2, Math.min(200, Math.round(v))))} />
        <Show when={travelling() === null} fallback={<div class="travel-run"><progress max="1" value={travelling()!} aria-label="How far the check has got" /><button class="btn" data-testid="travel-stop" onClick={stopTravel}>Stop</button></div>}>
          <button class="btn" data-testid="travel-check" onClick={() => void check()}>Check the travel</button>
        </Show>
        <Show when={travelling() === null && travel()}>
          {(t) => (
            <div data-testid="travel-found" classList={{ outdated: travelStale() }}>
              <Show when={travelStale()}><p class="report-warn" role="status" data-testid="travel-stale">This was found before the parts were changed or moved. Check the travel again.</p></Show>
              <p class="report-note">{t().way.what}, {t().checked < t().way.places.length ? `stopped after ${t().checked} of ${t().way.places.length} places` : `${t().checked} places`}{t().only.parts || t().only.pairs ? `, ${t().pairs === 1 ? 'one pair' : `${t().pairs} pairs`} only` : ''}.</p>
              <Show when={canGoOn()}><button class="btn" data-testid="travel-go-on" data-tip="Check the places that are left" onClick={() => void more()}>Go on</button></Show>
              <Show when={t().unsure.length}><p class="report-warn" role="status">{unsureWords(t().unsure, true)}</p></Show>
              <Show when={t().clashes.length || t().unsure.length} fallback={<p class="report-note" data-testid="travel-clear">{t().checked ? (travelStale() ? 'No parts ran into each other then.' : 'No parts run into each other at the places checked.') : 'Nothing was checked.'}</p>}>
                <table class="report-table" data-testid="travel-clashes">
                  <thead><tr><th scope="col">Parts</th><th scope="col">Worst</th></tr></thead>
                  <tbody>
                    <For each={[...t().clashes, ...t().unsure]}>
                      {(x) => (
                        <>
                        <tr>
                          <td><button class="report-pair" data-tip={`Take the parts there. ${keysOr('undo', 'Undo')} brings them back.`} onClick={() => show(x.instances, x.place)}>{x.a}<br />{x.b}</button></td>
                          <td data-tip={'why' in x ? unsureWords([x]) : `At ${x.places} of the places`}>{'why' in x ? 'Not checked' : `${fmtNum(x.volume)} mm³`}<br /><span class="report-at">{placeWords(t().way, x.place)}</span></td>
                        </tr>
                        <Show when={!('why' in x) && x}>{(w) => <tr class="report-more"><td colSpan={2} data-testid="travel-stretch"><For each={stretchWords(t().way, w(), t().checked)}>{(s) => <div data-tip={s.tip}>{s.text}</div>}</For></td></tr>}</Show>
                        </>
                      )}
                    </For>
                  </tbody>
                </table>
              </Show>
              <Show when={t().threaded}><p class="report-note" data-testid="travel-threaded">{t().threaded === 1 ? 'One screw in its thread, which isn’t counted.' : `${t().threaded} screws in their threads, which aren’t counted.`}</p></Show>
              <Show when={t().closest.length}>
                <table class="report-table" data-testid="travel-gaps">
                  <thead><tr><th scope="col">Closest otherwise</th><th scope="col">Gap</th></tr></thead>
                  <tbody>
                    <For each={t().closest}>
                      {(x) => (
                        <tr>
                          <td><button class="report-pair" data-tip={`Take the parts there. ${keysOr('undo', 'Undo')} brings them back.`} onClick={() => show(x.instances, x.place)}>{x.a}<br />{x.b}</button></td>
                          <td data-tip="Measured on the parts as they’re drawn, which is off by up to this much on round faces.">{gapWords(x)}<br /><span class="report-at">{placeWords(t().way, x.place)}</span></td>
                        </tr>
                      )}
                    </For>
                  </tbody>
                </table>
              </Show>
              <Show when={t().inPlace.length}><p class="report-note" data-testid="travel-in-place" data-tip={t().inPlace.map((x) => `${x.a} in ${x.b}`).join(', ')}>{t().inPlace.length === 1 ? 'One close pair turns' : `${t().inPlace.length} close pairs turn`} in place with the same gap all the way, as a pin in its bearing does.</p></Show>
            </div>
          )}
        </Show>
        <p class="report-note">Only pairs that move against each other are checked. The parts in the view stay where they are meanwhile.</p>
      </section>
    </Show>
  );
}

export function ReportPanel() {
  const title = () => (report() === 'parts' ? 'Parts list' : 'Interference');
  return (
    <section class="mass-panel" aria-label={title()} data-testid="report-panel" data-card="report">
      <header class="flat-head">
        <h2>{title()}</h2>
        <button class="mini" aria-label={`Close ${title().toLowerCase()}`} data-tip="Close" onClick={() => setReport(null)}><Icon name="close" /></button>
      </header>
      <Show when={!reading()?.opening} fallback={<div class="mass-body"><p class="report-note" data-testid="report-waits">Once the assembly is open, it’s here.</p></div>}>
        <Show when={report() === 'parts'} fallback={<Interference />}><PartsList /></Show>
      </Show>
    </section>
  );
}
