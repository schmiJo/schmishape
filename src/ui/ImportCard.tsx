import { createEffect, createSignal, onCleanup, Show } from 'solid-js';
import { buildStl, cancelImport, importFile, importStl, simplerStl } from '../files';
import { importJob, importRunning, progressWords, setImportJob, updateImport, type ImportJob } from '../store/imports';
import { MOST_FACES, UNITS, type Unit } from '../stl/prepare';
import { Icon } from './icons';

const size = (bytes: number) => (bytes >= 1e6 ? `${(bytes / 1e6).toFixed(bytes >= 1e7 ? 0 : 1)} MB` : `${Math.max(1, Math.round(bytes / 1e3))} KB`);
const clock = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};
const count = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;

const TITLE: Record<ImportJob['stage'], string> = {
  reading: 'Importing',
  asking: 'Which unit is it in?',
  preparing: 'Importing',
  detailed: 'Make it simpler?',
  translating: 'Importing',
  drawing: 'Importing',
  done: 'Imported',
  failed: 'Couldn’t import',
  stopped: 'Import stopped',
};

const length = (mm: number) => (mm >= 1 ? mm.toLocaleString('en', { maximumFractionDigits: 1 }) : mm.toLocaleString('en', { maximumSignificantDigits: 2 }));

/** An STL file has only numbers, so it asks what they're in, and shows how large the part would be. */
function UnitQuestion(props: { look: NonNullable<ImportJob['look']>; unit: Unit }) {
  const all = Object.keys(UNITS) as Unit[];
  const step = (e: KeyboardEvent, by: number) => {
    e.preventDefault();
    updateImport({ unit: all[(all.indexOf(props.unit) + by + all.length) % all.length] });
  };
  return (
    <>
      <p class="import-note">STL files don’t say. {count(props.look.triangles, 'triangle')}.</p>
      <div class="import-units" role="radiogroup" aria-label="Unit" onKeyDown={(e) => { if (e.key === 'ArrowRight') step(e, 1); if (e.key === 'ArrowLeft') step(e, -1); }}>
        {all.map((u) => <button class="btn" role="radio" aria-checked={props.unit === u} data-unit={u} onClick={() => updateImport({ unit: u })}>{u}</button>)}
      </div>
      <p class="import-line" data-testid="import-measures">{props.look.size.map((x) => length(x * UNITS[props.unit])).join(' × ')} mm</p>
      <div class="import-actions">
        <button class="btn" onClick={cancelImport}>Cancel</button>
        <button class="btn primary" data-testid="import-go" ref={(el) => queueMicrotask(() => el.focus({ preventScroll: true }))} onClick={() => void importStl()}>Import</button>
      </div>
    </>
  );
}

/** Rounded up, so that it's never said to be closer than it is. */
const offBy = (mm: number) => { const p = 10 ** (Math.floor(Math.log10(mm)) - 1); return `${Number((Math.ceil(mm / p - 1e-9) * p).toPrecision(2))} mm`; };

/** One with very many faces can be made simpler. What that comes to is shown before anything is imported. */
function DetailQuestion(props: { detail: NonNullable<ImportJob['detail']> }) {
  const d = () => props.detail, tooMany = () => d().faces > MOST_FACES, all = () => [...(tooMany() ? [] : [null]), ...d().may];
  const got = () => (d().chosen === null ? { faces: d().faces } : d().found[String(d().chosen)]);
  const ready = () => !d().busy && !!got() && got()!.faces <= MOST_FACES;
  const step = (e: KeyboardEvent, by: number) => { e.preventDefault(); if (!d().busy) void simplerStl(all()[(all().indexOf(d().chosen) + by + all().length) % all().length]); };
  const says = () => {
    const x = d(), g = got();
    if (x.busy) return 'Working it out…';
    if (!g) return 'It can’t be made simpler within that.';
    const many = g.faces > MOST_FACES ? `, and up to ${MOST_FACES.toLocaleString('en')} can be worked with` : '';
    return 'off' in g && g.off !== undefined ? `${count(g.faces, 'face')}, nowhere more than ${offBy(g.off)} off${many}` : `${count(g.faces, 'face')}, as in the file${many}`;
  };
  return (
    <>
      <p class="import-note">It has {count(d().faces, 'flat face')}. {tooMany() ? `Up to ${MOST_FACES.toLocaleString('en')} can be worked with, so it has to be simpler.` : 'Each change to it will take a while.'} Flat areas and sharp edges stay. How far may it be off?</p>
      <div class="import-units" role="radiogroup" aria-label="How far it may be off" onKeyDown={(e) => { if (e.key === 'ArrowRight') step(e, 1); if (e.key === 'ArrowLeft') step(e, -1); }}>
        {all().map((x) => <button class="btn" role="radio" aria-checked={d().chosen === x} data-off={String(x)} disabled={d().busy && d().chosen !== x} onClick={() => void simplerStl(x)}>{x === null ? 'As it is' : `${x} mm`}</button>)}
      </div>
      <p class="import-line" data-testid="import-detail">{says()}</p>
      <div class="import-actions">
        <button class="btn" onClick={cancelImport}>Cancel</button>
        <button class="btn primary" data-testid="import-build" disabled={!ready()} onClick={() => void buildStl()}>Import</button>
      </div>
    </>
  );
}

/** What became of an STL file's mesh, and what can't be done with it. */
function MeshNotes(props: { mesh: NonNullable<ImportJob['mesh']>; gapsLeft: boolean; off?: number }) {
  const holed = () => props.mesh.surfaces - props.mesh.crossing;
  return (
    <div class="import-note" data-testid="import-mesh">
      {count(props.mesh.triangles, 'triangle')} made {count(props.mesh.faces, 'flat face')}. Round shapes stay made of flat pieces, so they have no radius or axis to pick.
      <Show when={props.off !== undefined}> Made simpler, it’s nowhere more than {offBy(props.off!)} off the file.</Show>
      <Show when={props.mesh.splits}> {count(props.mesh.splits, 'corner')} that lay on a neighbor’s side joined to it.</Show>
      <Show when={props.mesh.filled}> {count(props.mesh.filled, 'small gap')} closed.</Show>
      <Show when={props.mesh.dropped}> {count(props.mesh.dropped, 'triangle')} left out, being empty, unreadable or there twice.</Show>
      <Show when={props.mesh.thin}> {count(props.mesh.thin, 'piece')} with no room inside left out.</Show>
      <Show when={props.mesh.overlapping}> <b>{count(props.mesh.overlapping, 'part')} overlap.</b> They came in as they are, each by itself; Boolean can join them.</Show>
      <Show when={props.mesh.crossing && !props.gapsLeft}> <b>{props.mesh.solids || holed() ? `${count(props.mesh.crossing, 'piece')} whose sides run through each other came in as surfaces` : 'Its sides run through each other, so it came in as a surface'}</b>, as there’s no telling what’s inside. A mesh repair tool can mend that.</Show>
      <Show when={holed() && !props.gapsLeft}> <b>{props.mesh.solids || props.mesh.crossing ? `${count(holed(), 'piece')} with gaps came in as surfaces` : 'It has gaps, so it came in as a surface'}</b>, which can be shown, measured and moved, but not cut or joined. A mesh repair tool can close the gaps.</Show>
      <Show when={props.gapsLeft}> <b>{count(props.mesh.surfaces, 'piece')} with gaps or sides that cross couldn’t be brought in.</b> A mesh repair tool can mend them.</Show>
    </div>
  );
}

/**
 * How an import is going, as Onshape shows a translation: the file, a bar, what it's on and for how long, and a way to
 * stop it. When it's done it says what came in, and when it fails it says why, and stays until it's closed.
 */
export function ImportCard() {
  const [now, setNow] = createSignal(performance.now());
  createEffect(() => {
    if (!importRunning()) return;
    setNow(performance.now());
    const t = setInterval(() => setNow(performance.now()), 250);
    onCleanup(() => clearInterval(t));
  });
  // A finished import goes by itself after a moment, as a stopped one does. A failure waits to be read.
  createEffect(() => {
    const j = importJob();
    // One that left solids out stays, so what's missing can be read.
    if (!j || (j.stage !== 'done' && j.stage !== 'stopped') || j.leftOut?.length || j.gapsLeft || j.mesh?.surfaces || j.mesh?.overlapping) return;
    const t = setTimeout(() => setImportJob((x) => (x === j ? null : x)), j.stage === 'done' ? 5000 : 2500);
    onCleanup(() => clearTimeout(t));
  });

  /** What the kernel is on, in its own counts. */
  const kernelLine = (j: ImportJob) => {
    if (j.kernel?.stage === 'solids') return `Building the solids · ${j.kernel.done.toLocaleString()} of ${count(j.kernel.total, 'solid')}`;
    return (j.kernel && progressWords(j.kernel)) || `Translating the geometry${j.solids ? ` · ${count(j.solids, 'solid')}` : ''}`;
  };
  const line = (j: ImportJob) => {
    switch (j.stage) {
      case 'reading': return `Reading the file · ${Math.round(j.read * 100)}%`;
      case 'preparing': return `Putting flat areas together · ${count(j.look?.triangles ?? 0, 'triangle')}`;
      case 'translating': return kernelLine(j);
      case 'drawing': return 'Drawing the parts';
      case 'done': {
        const out = j.leftOut?.length ? `, ${count(j.leftOut.length, 'solid')} left out` : '';
        return `${count(j.parts ?? 0, 'part')} added in ${clock((j.ended ?? now()) - j.started)}${out}`;
      }
      case 'stopped': return 'Nothing was added.';
      default: return '';
    }
  };
  /** The bar, from what the kernel says. Before it has said anything about a file, a moving stripe. */
  const fraction = (j: ImportJob) => (j.stage === 'preparing' || j.stage === 'translating' && !j.kernel ? null : j.bar);

  return (
    <Show when={importJob()}>
      {(j) => (
        <section class="import-card" classList={{ failed: j().stage === 'failed' }} role="status" aria-live="polite" data-testid="import-card" data-stage={j().stage}>
          <header class="import-head">
            <Show when={j().stage === 'failed'} fallback={<Icon name={j().stage === 'done' ? 'check' : 'import'} size={14} />}>
              <Icon name="warn" size={14} />
            </Show>
            <h2>{TITLE[j().stage]}</h2>
            <Show when={importRunning()} fallback={<button class="mini" aria-label="Close" data-tip="Close" onClick={() => { cancelImport(); setImportJob(null); }}><Icon name="close" /></button>}>
              <span class="import-time" data-testid="import-time">{clock(now() - j().started)}</span>
            </Show>
          </header>
          <div class="import-body">
            <p class="import-file" title={j().name}>
              <span class="import-name">{j().name}</span>
              <span class="import-size">{size(j().bytes)}</span>
            </p>
            <Show when={j().stage === 'asking' && j().look}>{(look) => <UnitQuestion look={look()} unit={j().unit ?? 'mm'} />}</Show>
            <Show when={j().stage === 'detailed' && j().detail}>{(detail) => <DetailQuestion detail={detail()} />}</Show>
            <Show when={j().stage !== 'failed' && j().stage !== 'asking' && j().stage !== 'detailed'}>
              <Show when={j().stage !== 'stopped'}>
                <div class="import-bar" classList={{ moving: fraction(j()) === null }} role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={fraction(j()) === null ? undefined : Math.round(fraction(j())! * 100)}>
                  <span style={{ width: fraction(j()) === null ? undefined : `${fraction(j())! * 100}%` }} />
                </div>
              </Show>
              <p class="import-line" data-testid="import-line">{line(j())}</p>
              <Show when={j().stage === 'translating' && j().bytes > 20e6 && now() - (j().translating ?? now()) > 8000}>
                <p class="import-note">A file this size can take a minute or two. You can still turn the view; changes wait until it’s in.</p>
              </Show>
              <Show when={j().stage === 'done' && j().leftOut?.length}>
                <details class="import-left" data-testid="import-left" open={j().leftOut!.length <= 3}>
                  <summary>Left out, and why</summary>
                  <ul>{j().leftOut!.map((n) => <li>{n}</li>)}</ul>
                  <p class="import-note">Exporting those parts again from their own program often repairs them.</p>
                </details>
              </Show>
              <Show when={j().stage === 'done' && j().mesh}>{(m) => <MeshNotes mesh={m()} gapsLeft={!!j().gapsLeft} off={j().off} />}</Show>
              <Show when={j().stage === 'done' && j().repaired?.length}>
                <p class="import-note" data-testid="import-repaired">{count(j().repaired!.length, 'solid')} had faces meeting at a single point, and came in with a corner for each.</p>
              </Show>
            </Show>
            <Show when={j().stage === 'failed'}>
              <p class="import-error" data-testid="import-error">{j().error}</p>
              <Show when={j().hint}><p class="import-note">{j().hint}</p></Show>
            </Show>
            <div class="import-actions">
              <Show when={importRunning()}>
                <button class="btn" data-testid="import-stop" onClick={cancelImport}>Stop</button>
              </Show>
              <Show when={j().stage === 'failed'}>
                <button class="btn" onClick={() => setImportJob(null)}>Close</button>
                <button class="btn primary" onClick={() => void importFile()}>Choose another file</button>
              </Show>
            </div>
          </div>
        </section>
      )}
    </Show>
  );
}
