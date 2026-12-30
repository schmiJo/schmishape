import { createSignal } from 'solid-js';
import { Engine } from '../engine/client';
import { toast } from '../store/ui';

/**
 * What the import from Onshape is doing in the background. It has kernels of its own, and what it makes is added all at
 * once at the end, so the document can be worked in meanwhile and nothing is left of an import that was stopped.
 */
export interface Job {
  kind: 'import' | 'fetch';
  state: 'running' | 'stopping' | 'done' | 'failed';
  /** What it's on, and which one of that. */
  step: string;
  name: string;
  /** How far it is, from 0 to 1. It never goes back. */
  part: number;
  started: number;
  ended?: number;
  /** What came of it, or why nothing did. */
  says?: string;
  /** Shows what was imported. */
  open?: () => Promise<void>;
}
export const [job, setJob] = createSignal<Job | null>(null);
export const running = () => job()?.state === 'running' || job()?.state === 'stopping';

/** It was stopped by the person. */
export class Stopped extends Error {}

export interface Run {
  say(step: string, name: string, part: number): void;
  /** Ends it here if it was stopped meanwhile. */
  go(): void;
  /** A kernel for it, which ends with it. */
  engine(): Engine;
}

/** Kept while one runs, so that it can be said if the page went away in the middle of it, as when another version is opened. */
const RUNS = 'schmishape.onshape-runs';
const remember = (on: boolean) => { try { if (on) sessionStorage.setItem(RUNS, '1'); else sessionStorage.removeItem(RUNS); } catch { /* Then it isn't said. */ } };
try {
  if (sessionStorage.getItem(RUNS)) setTimeout(() => toast('The import from Onshape was broken off, and nothing of it was added. What was fetched is saved.', 'info'), 1500);
  sessionStorage.removeItem(RUNS);
} catch { /* As above. */ }

let stopped = false, engines: Engine[] = [];
export function stopJob() {
  if (!running()) return;
  stopped = true;
  setJob({ ...job()!, state: 'stopping' });
  for (const e of engines) e.dispose();
}

/** Runs one, unless there's one already. What went wrong is thrown as well as shown, and being stopped isn't wrong. */
export async function runJob(kind: Job['kind'], work: (run: Run) => Promise<Pick<Job, 'says' | 'open'> | void>): Promise<void> {
  if (running()) return;
  stopped = false;
  setJob({ kind, state: 'running', step: 'Starting', name: '', part: 0, started: performance.now() });
  remember(kind === 'import');
  const go = () => { if (stopped) throw new Stopped(); };
  const run: Run = {
    go,
    say: (step, name, part) => { go(); const j = job(); if (j) setJob({ ...j, step, name, part: Math.min(1, Math.max(j.part, part)) }); },
    engine: () => { const e = new Engine(); engines.push(e); return e; },
  };
  try {
    const came = await work(run);
    // Once it's all in there's no stopping it any more. What was only fetched says so in the panel.
    setJob(kind === 'fetch' ? null : { ...job()!, ...came, state: 'done', part: 1, ended: performance.now() });
  } catch (e) {
    // Whatever failed because it was stopped only failed because of that.
    if (stopped) return void setJob(null);
    setJob({ ...job()!, state: 'failed', says: (e as Error).message, ended: performance.now() });
    throw e;
  } finally {
    remember(false);
    for (const e of engines) e.dispose();
    engines = [];
  }
}
