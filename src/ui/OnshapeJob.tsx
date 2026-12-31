import { createEffect, createSignal, onCleanup, Show } from 'solid-js';
import { job, running, setJob, stopJob, type Job } from '../onshape/job';
import { brought, missingIn, onshapeOpen, setOnshapeOpen } from '../onshape/open';
import { readying } from '../documents/ready';
import { Icon } from './icons';

const clock = (ms: number) => { const s = Math.max(0, Math.floor(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
const TITLE: Record<Job['kind'], Record<Job['state'], string>> = {
  import: { running: 'Importing from Onshape', stopping: 'Stopping', done: 'Imported from Onshape', failed: 'Couldn’t import' },
  fetch: { running: 'Fetching from Onshape', stopping: 'Stopping', done: 'Fetched', failed: 'Couldn’t fetch' },
};
const ROUND = 2 * Math.PI * 17;

/** The ring fills as far as it's come, and what turns on it says that it's at work while nothing else changes. */
function Ring(props: { job: Job }) {
  return (
    <div class="job-ring" role="progressbar" aria-label={TITLE[props.job.kind][props.job.state]} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(props.job.part * 100)}>
      <svg viewBox="0 0 40 40" aria-hidden="true">
        <circle class="job-track" cx="20" cy="20" r="17" />
        <circle class="job-far" cx="20" cy="20" r="17" stroke-dasharray={`${props.job.part * ROUND} ${ROUND}`} />
        <Show when={running()}><circle class="job-turn" cx="20" cy="20" r="17" stroke-dasharray={`${ROUND * 0.16} ${ROUND}`} /></Show>
      </svg>
      <Show when={running()} fallback={<Icon name={props.job.state === 'done' && !missingIn(brought()) ? 'check' : 'warn'} size={16} />}><span>{Math.round(props.job.part * 100)}<small>%</small></span></Show>
    </div>
  );
}

/**
 * How the import from Onshape is going, in the corner while the document is worked in. When it's in, it says what came
 * and offers to show it, and it stays until it's closed: nothing is opened by itself.
 */
export function OnshapeJob() {
  const [now, setNow] = createSignal(performance.now());
  createEffect(() => {
    if (!running()) return;
    setNow(performance.now());
    const t = setInterval(() => setNow(performance.now()), 500);
    onCleanup(() => clearInterval(t));
  });
  // The panel says itself how fetching goes, and what went wrong with it.
  const shown = () => { const j = job(); return j && !(onshapeOpen() && (j.kind === 'fetch' || j.state === 'failed')) ? j : null; };
  const details = () => { setOnshapeOpen(true); if (!running()) setJob(null); };
  return (
    <Show when={shown()}>
      {(j) => (
        <section class="job" classList={{ [j().state]: true }} data-testid="onshape-job" data-state={j().state}>
          <Ring job={j()} />
          <div class="job-body">
            <header>
              <h2 role="status">{TITLE[j().kind][j().state]}</h2>
              <Show when={running()} fallback={<button class="mini" aria-label="Close" data-tip="Close" data-testid="onshape-job-close" onClick={() => setJob(null)}><Icon name="close" /></button>}><span class="job-time">{clock(now() - j().started)}</span></Show>
            </header>
            <Show when={running()} fallback={<p class="job-says" data-testid="onshape-job-says">{j().says}</p>}>
              <p class="job-name" title={j().name}>{j().name || j().step}</p>
              <p class="job-step">{j().name ? j().step : 'You can go on working'}</p>
            </Show>
            <Show when={!running() && readying()}>{(r) => <p class="job-step" data-testid="onshape-job-ready">{`Making them quick to open, ${r().done} of ${r().of}`}</p>}</Show>
            <div class="job-do">
              <Show when={running()} fallback={<>
                <Show when={brought().some((b) => b.notes.length || b.error) || j().state === 'failed'}><button class="btn" data-testid="onshape-job-details" onClick={details}>{j().state === 'failed' ? 'Back to the import' : 'What to check'}</button></Show>
                <Show when={j().open}>{(open) => <button class="btn primary" data-testid="onshape-job-open" onClick={() => { const f = open(); setJob(null); void f(); }}>Open</button>}</Show>
              </>}>
                <button class="link" data-testid="onshape-job-stop" disabled={j().state === 'stopping'} data-tip="Nothing of it is added. What was fetched stays saved" onClick={stopJob}>Stop</button>
              </Show>
            </div>
          </div>
        </section>
      )}
    </Show>
  );
}
