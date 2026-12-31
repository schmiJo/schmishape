import { createResource, createSignal, For, Show } from 'solid-js';
import { desktop } from '../desktop';
import { bringProject, foldersOf, nothingHere } from '../onshape/bring';
import { piecesOf, restOf, type Piece, type Sort, type TabThere, type Where } from '../onshape/project';
import { calls, said } from './onshape-words';
import { placesKept } from '../onshape/places';
import { OnshapeFolders } from './OnshapeFolders';
import { runJob } from '../onshape/job';
import type { Import } from './OnshapePanel';

const ROWS: [Sort, string][] = [
  ['studios', 'Part Studios'],
  ['assemblies', 'Assemblies'],
  ['variables', 'Variable Studios'],
  ['folders', 'Folders of the tabs'],
];

/** The whole document at once: what's saved of it, and one button that fetches the rest and says how many calls that is. */
export function OnshapeProject(props: { at: Where; tabs: TabThere[]; busy: boolean; keys: boolean; room: number; /** Changes when something was fetched elsewhere in the panel. */ stamp: string; bring: Import; wrong: (why: string) => void }) {
  const onshape = desktop!.onshape!;
  const [pieces, { refetch }] = createResource(() => JSON.stringify([props.at, props.tabs.map((t) => t.id), props.stamp]), async (): Promise<Piece[]> => {
    const all = piecesOf(props.tabs, props.at), times = await said(onshape.when(all.map((p) => p.what)));
    return all.map((p, i) => ({ ...p, when: times[i] }));
  });
  const all = () => pieces.latest ?? [];
  const of = (s: Sort) => all().filter((p) => p.sort === s);
  const wanted = all;
  /** What was refused goes last the next time, so that one tab Onshape has nothing for doesn't keep the rest from coming. */
  const [refused, setRefused] = createSignal<string[]>([]);
  const missing = () => { const l = wanted().filter((p) => !p.when), late = (p: Piece) => refused().includes(JSON.stringify(p.what)); return [...l.filter((p) => !late(p)), ...l.filter(late)]; };
  /** As many as today's limit still lets through. The rest goes on from there another day. */
  const now = () => missing().slice(0, props.room);
  const may = (n: number) => !props.busy && !pieces.loading && n > 0 && props.keys && n <= props.room;

  /** One after another, each saved as it arrives. After one that failed no other is asked for. */
  const fetchThem = (list: Piece[], how: 'fetch' | 'again') => { props.wrong(''); return runJob('fetch', async (run) => {
    let done = 0;
    try {
      for (const p of list) {
        run.say(`Fetching ${done + 1} of ${list.length}`, p.name, done / list.length);
        try {
          await said(onshape.get(p.what, how));
        } catch (e) {
          setRefused([...refused(), JSON.stringify(p.what)]);
          throw new Error(`${p.name}: ${(e as Error).message}${list.length > 1 ? ` ${done ? `${done} of ${list.length} were fetched and are saved` : 'None were fetched'}, and no more were asked for.` : ''}`);
        }
        done++;
      }
    } finally {
      await refetch();
    }
  }).catch((e) => props.wrong(e.message)); };

  const arranged = () => props.tabs.filter((t) => t.elementType === 'PARTSTUDIO' || t.elementType === 'ASSEMBLY');
  /** The folders as Onshape has them, once they're saved. */
  const [theirs] = createResource(() => { const p = of('folders')[0]; return p?.when ? { p } : null; }, async ({ p }) => {
    try { return foldersOf(JSON.parse((await said(onshape.get(p.what, 'saved')))!.text), props.tabs.map((t) => t.id)); } catch { return new Map<string, string[]>(); }
  });

  const ready = () => all().some((p) => p.when && (p.sort === 'studios' || p.sort === 'assemblies'));
  const bring = () => {
    // The panel is gone by the time it's asked for.
    const tabs = props.tabs, pieces = all(), places = placesKept(props.at.did);
    return props.bring((run) => bringProject(tabs, pieces, async (p) => (await said(onshape.get(p.what, 'saved')))?.text ?? null, run, places));
  };

  return (
    <div class="onshape-project" data-testid="onshape-project">
      <h3>The whole document</h3>
      <For each={ROWS}>
        {([sort, label]) => (
          <Show when={of(sort).length}>
            <div class="check" data-sort={sort}>
              <span class="onshape-name">{sort === 'folders' ? label : `${of(sort).length} ${of(sort).length === 1 ? label.replace(/ies$/, 'y').replace(/ios$/, 'io') : label}`}</span>
              <span class="onshape-when">{((n) => (n ? `${n < of(sort).length ? `${of(sort).length - n} saved, ` : ''}${calls(n)}` : 'saved'))(of(sort).filter((p) => !p.when).length)}</span>
            </div>
          </Show>
        )}
      </For>
      <Show when={arranged().length}><OnshapeFolders did={props.at.did} tabs={arranged()} there={theirs() ?? new Map()} disabled={props.busy} /></Show>
      <div class="onshape-do">
        <Show when={missing().length} >
          <button class="btn primary" data-testid="onshape-fetch" data-tip="Each answer is saved as it arrives, and never fetched twice" disabled={!may(now().length)} onClick={() => void fetchThem(now(), 'fetch')}>
            {`Fetch ${now().length && now().length < missing().length ? `the first ${now().length} of ${missing().length}` : 'what’s missing'}, ${calls(now().length || missing().length)}`}
          </button>
        </Show>
        <Show when={ready()}>
          <button class="btn" classList={{ primary: !missing().length }} data-testid="onshape-import-all" disabled={props.busy || pieces.loading} onClick={() => void bring()}>{missing().length ? 'Import what’s saved, no calls' : 'Import the whole document, no calls'}</button>
        </Show>
      </div>
      <Show when={ready() && of('folders').some((p) => !p.when) && !placesKept(props.at.did)}><p data-testid="onshape-no-folders">Onshape’s own folders aren’t fetched yet. Fetch them, or put the tabs into folders above yourself.</p></Show>
      <Show when={ready()}>
        <p data-testid="onshape-whole">{missing().length ? 'What’s fetched' : 'All of it'} is saved on this computer, and can be imported again at any time with no calls, for instance after an update of the app. {nothingHere() ? '' : 'It goes into a folder of its own, beside what’s in this document.'}</p>
      </Show>
      <For each={restOf(props.tabs, props.at)}>{(t) => <p class="onshape-rest">{t}</p>}</For>
      <Show when={props.at.wvm === 'w' && wanted().some((p) => p.when)}>
        <details>
          <summary>Changed in Onshape since?</summary>
          <button class="btn" data-testid="onshape-fetch-again" disabled={!may(wanted().length)} onClick={() => void fetchThem(wanted(), 'again')}>{`Fetch all of it again, ${calls(wanted().length)}`}</button>
        </details>
      </Show>
    </div>
  );
}
