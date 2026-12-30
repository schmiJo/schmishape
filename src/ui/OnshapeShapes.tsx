import { createResource, createSignal, Show } from 'solid-js';
import { desktop } from '../desktop';
import { shapeOf, type TabThere, type Where } from '../onshape/project';
import type { OnshapeWhat } from '../desktop';
import { calls, day, said } from './onshape-words';
import { runJob } from '../onshape/job';
import { Ticks } from './Ticks';

interface Row { id: string; name: string; what: OnshapeWhat; when: number | null }

/**
 * The finished shapes of Part Studios, as Onshape has them, to compare those built here with. Each is asked for as it was
 * when its features were fetched, as its ids are only the same then. So there's one only for a Part Studio that's saved.
 */
export function OnshapeShapes(props: { at: Where; tabs: TabThere[]; busy: boolean; keys: boolean; room: number; stamp: string; wrong: (why: string) => void }) {
  const onshape = desktop!.onshape!;
  const [ticked, setTicked] = createSignal<string[]>([]);
  const [open, setOpen] = createSignal(false);
  const [rows, { refetch }] = createResource(() => open() && JSON.stringify([props.at, props.tabs.map((t) => t.id), props.stamp]), async (): Promise<Row[]> => {
    const out: Omit<Row, 'when'>[] = [];
    for (const t of props.tabs.filter((x) => x.elementType === 'PARTSTUDIO')) {
      const saved = await said(onshape.get({ ...props.at, kind: 'features', eid: t.id } as OnshapeWhat, 'saved')), what = saved && shapeOf(saved.text, t.id, props.at);
      if (what) out.push({ id: t.id, name: t.name, what });
    }
    const times = await said(onshape.when(out.map((r) => r.what)));
    return out.map((r, i) => ({ ...r, when: times[i] }));
  });
  const chosen = () => (rows.latest ?? []).filter((r) => !r.when && ticked().includes(r.id));
  const fetchThem = () => { props.wrong(''); return runJob('fetch', async (run) => {
    const list = chosen();
    try {
      for (const [i, r] of list.entries()) {
        run.say(`Fetching shape ${i + 1} of ${list.length}`, r.name, i / list.length);
        try { await said(onshape.get(r.what, 'fetch')); } catch (e) { throw new Error(`${r.name}: ${(e as Error).message} No more were asked for.`); }
      }
    } finally { await refetch(); }
  }).catch((e) => props.wrong(e.message)); };
  return (
    <details data-testid="onshape-shapes" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>Finished shapes, to compare with</summary>
      <p>What Onshape made of a Part Studio, face by face, as it was when it was fetched. It’s saved on this computer. Importing doesn’t need it.</p>
      <Show when={rows.error}><p class="refused">{rows.error.message}</p></Show>
      <Show when={rows.latest && !rows.latest.length}><p>There’s one for each Part Studio that’s been fetched, and none has been yet.</p></Show>
      <Show when={rows.latest?.length}><Ticks label="finished shapes" mark="shape" of={rows.latest!} ticked={ticked()} setTicked={setTicked} disabled={props.busy} held={(r) => !!r.when} says={(r) => (r.when ? `saved ${day(r.when)}` : '1 call')} /></Show>
      <Show when={rows.latest?.some((r) => !r.when)}>
        <div class="onshape-do">
          <button class="btn" data-testid="onshape-fetch-shapes" disabled={props.busy || rows.loading || !props.keys || !chosen().length || chosen().length > props.room} onClick={() => void fetchThem()}>{chosen().length ? `Fetch ${chosen().length === 1 ? 'its shape' : `${chosen().length} shapes`}, ${calls(chosen().length)}` : 'Tick what to fetch'}</button>
        </div>
      </Show>
    </details>
  );
}
