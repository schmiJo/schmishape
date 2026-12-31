import { createEffect, createResource, createSignal, For, on, onCleanup, onMount, Show, type JSX } from 'solid-js';
import { desktop, type OnshapeState, type OnshapeWhat } from '../desktop';
import { brought, type Brought, linkIn, openAnswers, setOnshapeOpen } from '../onshape/open';
import { toast } from '../store/ui';
import { Icon } from './icons';
import { calls, said, day } from './onshape-words';
import { OnshapeProject } from './OnshapeProject';
import { OnshapeShapes } from './OnshapeShapes';
import { Ticks } from './Ticks';
import { job, runJob, running, type Run } from '../onshape/job';
import { piecesOf, type Piece, type TabThere } from '../onshape/project';
import { placesKept } from '../onshape/places';
import { bringProject } from '../onshape/bring';
import { borrowed } from '../onshape/variables';
import { openFolder } from '../store/tabs';

const EXPLORER = 'https://cad.onshape.com/glassworks/explorer/#/PartStudio/getPartStudioFeatures';
type Link = NonNullable<ReturnType<typeof linkIn>>;
type Answers = { name: string; text: string }[];
/** What's begun is there again when the panel is opened again, as it closes when an import starts. */
const [address, setAddress] = createSignal(''), [wrong, setWrong] = createSignal(''), [ticked, setTicked] = createSignal<string[]>([]), [pasted, setPasted] = createSignal('');
/** Imports in the background, with the panel out of the way. */
export type Import = (work: (run: Run) => ReturnType<typeof openAnswers>) => Promise<void>;
const inBackground: Import = async (work) => {
  if (running()) return;
  setWrong('');
  setOnshapeOpen(false);
  await runJob('import', work).catch((e) => setWrong(e.message));
};


const outcome = (b: Brought) => (
  <><b>{b.name}</b>: {b.kind === 'variables' ? `${b.done} of ${b.total} variables brought over.` : b.kind === 'assembly' ? `${b.done} of ${b.total} parts placed, ${b.mates} ${b.mates === 1 ? 'mate' : 'mates'}.` : `${b.done} of ${b.total} features brought over.`}</>
);
const Notes = (props: { of: Brought }) => <For each={props.of.notes}>{(n) => <p><b>{n.feature}</b>: {n.what}.</p>}</For>;

/** Brings a Part Studio over from Onshape with its history: by itself in the desktop app, or from what Onshape's own API Explorer gives for it. */
export function OnshapePanel() {
  const [asking, setBusy] = createSignal(false), busy = () => asking() || running();
  const link = () => linkIn(address());
  const open = (answers: Answers) => inBackground((run) => openAnswers(answers, run));
  const field = () => (
    <>
      <input type="text" spellcheck={false} aria-label="Address in Onshape" data-testid="onshape-address" placeholder="https://cad.onshape.com/documents/…" value={address()} onInput={(e) => setAddress(e.currentTarget.value)} />
      <Show when={address().trim() && !link()}><p class="refused">That isn’t the address of a document in Onshape. Open it there and copy what the browser shows.</p></Show>
    </>
  );
  return (
    <section class="mass-panel claude-panel onshape-panel" aria-label="Import from Onshape" data-testid="onshape-panel" data-card="onshape">
      <header class="flat-head">
        <h2>Import from Onshape</h2>
        <button class="mini" aria-label="Close Import from Onshape" data-tip="Close" onClick={() => setOnshapeOpen(false)}><Icon name="close" /></button>
      </header>
      <div class="mass-body">
        <p>Brings over Part Studios with their sketches, variables and features, still editable, and assemblies with their mates.</p>
        <Show when={running() && job()}>{(j) => <div class="onshape-now" data-testid="onshape-progress" role="status"><i class="spinner" /><span>{[j().step, j().name].filter(Boolean).join(': ')}</span><span class="onshape-when">{Math.round(j().part * 100)}%</span></div>}</Show>
        <Show when={desktop?.onshape} fallback={<ByFile link={link()} field={field} busy={busy()} open={open} />}>
          <ByKeys link={link()} field={field} busy={busy()} setBusy={setBusy} />
          <details>
            <summary>With a downloaded file instead</summary>
            <ByFile link={link()} busy={busy()} open={open} />
          </details>
        </Show>
        <For each={brought()}>
          {(b) => (
            <div class="claude-deeds" data-testid="onshape-result">
              <Show when={!b.error} fallback={<p class="refused">{b.name} couldn’t be read. {b.error}</p>}>
                <Show when={brought().length > 3 && b.notes.length} fallback={<><p>{outcome(b)}</p><Notes of={b} /></>}>
                  <details><summary>{outcome(b)} {b.notes.length} {b.notes.length === 1 ? 'note' : 'notes'}</summary><Notes of={b} /></details>
                </Show>
              </Show>
            </div>
          )}
        </For>
      </div>
    </section>
  );
}

/** Asks Onshape with the person's own keys. Nothing is sent but by a click on a button that says how many calls it takes. */
function ByKeys(props: { link: Link | null; field: () => JSX.Element; busy: boolean; setBusy: (b: boolean) => void }) {
  const onshape = desktop!.onshape!;
  const [state, { refetch }] = createResource<OnshapeState>(() => said(onshape.state()).catch((e) => { setWrong(e.message); return { stored: null, safe: false, today: 0, year: 0, limit: 0, left: null }; }));
  // Another window may have sent some meanwhile.
  onMount(() => window.addEventListener('focus', refetch));
  onCleanup(() => window.removeEventListener('focus', refetch));

  const what = (l: Link, kind: OnshapeWhat['kind'], eid?: string): OnshapeWhat => ({ kind, host: l.host, did: l.did, wvm: l.wvm, wvmid: l.wvmid, ...(eid ? { eid } : {}) });
  /** What's there already for the address: the document's tabs, and when each Part Studio was fetched. */
  const [known, { refetch: look }] = createResource(() => props.link && JSON.stringify(props.link), async (key) => {
    const l = JSON.parse(key) as Link;
    const list = await said(onshape.get(what(l, 'tabs'), 'saved'));
    const tabs = list && (JSON.parse(list.text) as TabThere[]);
    const studios = tabs ? tabs.filter((t) => t.elementType === 'PARTSTUDIO').map((t) => ({ eid: t.id, name: t.name })) : l.eid ? [{ eid: l.eid, name: '' }] : [];
    const times = await said(onshape.when(studios.map((s) => what(l, 'features', s.eid))));
    const other = tabs?.find((t) => t.id === l.eid && t.elementType !== 'PARTSTUDIO')?.name;
    // A tab that isn't listed yet is taken by itself. In the list it's ticked from the start.
    setTicked((before) => { const still = before.filter((e) => studios.some((s) => s.eid === e)); return still.length ? still : studios.filter((s) => s.eid === l.eid).map((s) => s.eid); });
    const pieces = tabs ? piecesOf(tabs, l) : [], when = await said(onshape.when(pieces.map((p) => p.what))), all: Piece[] = pieces.map((p, i) => ({ ...p, when: when[i] }));
    return { key, link: l, listed: list?.when, pieces: all, tabs: tabs || [], studios: studios.map((s, i) => ({ ...s, when: times[i] })), other };
  });
  /** Only what belongs to the address there now, so that a button never means another one. */
  const here = () => (!known.error && props.link && known.latest?.key === JSON.stringify(props.link) ? known.latest : undefined);
  const chosen = () => here()?.studios.filter((s) => ticked().includes(s.eid)) ?? [];
  /**
   * The Variable Studios that aren't saved and that what's ticked may take its sizes from. One that's saved says whether it
   * does, and one that isn't may. Without keys or calls for them what's saved is imported all the same.
   */
  const [lacks] = createResource(() => { const h = here(), l = h?.pieces.filter((p) => p.sort === 'variables' && !p.when) ?? []; return h && l.length && chosen().length ? { h, l, of: chosen() } : null; }, async ({ h, l, of }) => {
    for (const s of of) {
      if (!s.when) return l;
      const a = await said(onshape.get(what(h.link, 'features', s.eid), 'saved'));
      try { if (a && borrowed(JSON.parse(a.text)).length) return l; } catch { /* The import says so. */ }
    }
    return [];
  });
  const own = () => chosen().filter((s) => !s.when).length;
  const variables = (tabs = own()): Piece[] => { const l = chosen().length ? (lacks.latest ?? []) : []; return state.latest?.stored && tabs + l.length <= room() ? l : []; };
  const missing = () => own() + variables().length;
  /** One of a version or of a point in the history never changes, so there's nothing to fetch again. */
  const fixed = () => here()?.link.wvm !== 'w';
  const room = () => Math.max(0, (state.latest?.limit ?? 0) - (state.latest?.today ?? 0));
  const may = (n: number) => !props.busy && (!n || (!!state.latest?.stored && n <= room()));

  createEffect(on(() => JSON.stringify(props.link), () => setWrong(''), { defer: true }));
  // An import that fetched something has changed what's saved, and the count.
  createEffect(on(running, (now) => { if (!now) { void refetch(); if (props.link) void look(); } }, { defer: true }));

  const run = async (f: () => Promise<void>) => {
    if (props.busy) return;
    props.setBusy(true);
    setWrong('');
    await f().catch((e) => setWrong(e.message));
    await Promise.all([refetch(), props.link && look()]);
    props.setBusy(false);
  };
  const list = (how: 'fetch' | 'again') => run(async () => { await said(onshape.get(what(here()!.link, 'tabs'), how)); });
  const bring = (again: boolean) => inBackground(async (run) => {
    const { link } = here()!, got: Answers = [], list = chosen(), first = variables(again ? list.length : undefined), sent = first.length + (again ? list.length : own()), fetched = sent ? 0.25 : 0.02, tabs = here()!.listed ? here()!.tabs : null, came = new Set<string>();
    let stopped: Error | undefined;
    try {
      for (const p of first) { run.say('Fetching the variables', p.name, 0); await said(onshape.get(p.what, 'fetch')); }
    } catch (e) { stopped = new Error(`The variables: ${(e as Error).message}`); }
    for (const [i, s] of stopped ? [] : list.entries()) {
      run.say(sent ? `Fetching ${i + 1} of ${list.length}` : 'Reading what’s saved', s.name || 'The Part Studio', (fetched * i) / list.length);
      // What was shown as saved is never sent for, so it's never more calls than the button said. After one that failed no other is tried.
      try {
        const a = await said(onshape.get(what(link, 'features', s.eid), again ? 'again' : s.when ? 'saved' : 'fetch'));
        if (!a) throw new Error('What was saved is gone. Fetch it again.');
        came.add(s.eid);
        got.push({ name: s.name || 'From Onshape', text: a.text });
      } catch (e) {
        stopped = new Error(`${s.name ? `${s.name}: ` : ''}${(e as Error).message}`);
        break;
      }
    }
    if (!got.length) throw stopped;
    // With what's saved of the rest of the document: its variables, its folders and the finished shapes.
    const bringSome = async (tabs: TabThere[], eids: Set<string>) => {
      const pieces = piecesOf(tabs, link).filter((p) => p.sort === 'variables' || p.sort === 'folders' || (p.sort === 'studios' && eids.has(p.what.eid!))), times = await said(onshape.when(pieces.map((p) => p.what)));
      return bringProject(tabs, pieces.map((p, i) => ({ ...p, when: times[i] })), async (p) => (await said(onshape.get(p.what, 'saved')))?.text ?? null, run, placesKept(link.did), { into: openFolder(), from: fetched });
    };
    const result = tabs ? await bringSome(tabs, came) : await openAnswers(got, run, fetched);
    if (!stopped) return result;
    // What was fetched before is in, and the rest is said.
    setWrong(stopped.message);
    return { ...result, says: `${result.says}. The rest wasn’t fetched. ${stopped.message}` };
  });

  return (
    <>
      <Show when={state.latest}>
        {(s) => <Show when={s().stored} fallback={<Keys safe={s().safe} keep={(a, b) => run(async () => { await said(onshape.keep(a, b)); })} />}>
          <div class="onshape-line" data-testid="onshape-keys">
            <span>{s().stored === 'kept' ? 'Your keys are stored on this computer, encrypted.' : 'Your keys are kept until the app closes.'}</span>
            <button class="link" data-testid="onshape-forget" disabled={props.busy} onClick={() => void run(async () => { await said(onshape.forget()); })}>Forget the keys</button>
          </div>
        </Show>}
      </Show>
      <label class="onshape-field">Address of a document or a tab in Onshape{props.field()}</label>
      <Show when={known.error}><p class="refused">{known.error.message}</p></Show>
      <Show when={here()}>
        {(h) => (
          <div class="onshape-tabs" data-testid="onshape-tabs">
            <Show when={h().listed}>
              {(t) => (
                <>
                  <div class="onshape-line">
                    <span>{h().studios.length ? `Listed ${day(t())}` : 'There’s no Part Studio in that document.'}</span>
                    <Show when={!fixed()}><button class="link" data-testid="onshape-relist" disabled={!may(1)} onClick={() => void list('again')}>List again, 1 call</button></Show>
                  </div>
                  <OnshapeProject at={h().link} tabs={h().tabs} busy={props.busy} keys={!!state.latest?.stored} room={room()} stamp={h().studios.map((s) => s.when).join()} bring={inBackground} wrong={setWrong} />
                  <Show when={h().studios.length}><h3>Single Part Studios</h3></Show>
                  <Show when={h().studios.length}><Ticks label="Part Studios" mark="tab" of={h().studios.map((s) => ({ ...s, id: s.eid }))} ticked={ticked()} setTicked={setTicked} disabled={props.busy} says={(s) => (s.when ? `saved ${day(s.when)}` : '1 call')} /></Show>
                  <OnshapeShapes at={h().link} tabs={h().tabs} busy={props.busy} keys={!!state.latest?.stored} room={room()} stamp={h().studios.map((s) => s.when).join()} wrong={setWrong} />
                  <Show when={h().other}><p>{h().other} isn’t a Part Studio, and can’t be imported by itself.</p></Show>
                </>
              )}
            </Show>
            <Show when={!h().listed && h().studios[0]?.when}>{(t) => <p>This tab was saved {day(t())}.</p>}</Show>
            <div class="onshape-do">
              <Show when={h().studios.length}>
                <button class="btn primary" data-testid="onshape-bring" disabled={!chosen().length || lacks.loading || !may(missing())} data-tip={variables().length ? 'With the Variable Studios, which its sizes may come from' : undefined} onClick={() => void bring(false)}>
                  {`Import ${h().listed ? `${chosen().length || ''} ` : 'this tab'}`.trim()}{chosen().length ? `, ${calls(missing())}` : ''}
                </button>
                <Show when={!fixed() && chosen().some((s) => s.when)}>
                  <button class="btn" data-testid="onshape-again" data-tip="Fetches it as it is in Onshape now, and imports that" disabled={!may(chosen().length)} onClick={() => void bring(true)}>{`Fetch again, ${calls(chosen().length + variables(chosen().length).length)}`}</button>
                </Show>
              </Show>
              <Show when={!h().listed}><button class="btn" data-testid="onshape-list" disabled={!may(1)} onClick={() => void list('fetch')}>List the document’s tabs, 1 call</button></Show>
            </div>
            <Show when={fixed() && (h().listed || h().studios.some((s) => s.when))}><p>It’s a version, and never changes.</p></Show>
            <Show when={state.latest?.stored && (!room() || missing() > room())}><p data-testid="onshape-full">{room() ? `Only ${calls(room())} left for today.` : 'Today’s limit is reached.'} What’s saved can still be imported.</p></Show>
          </div>
        )}
      </Show>
      <Show when={wrong()}><p class="refused" data-testid="onshape-wrong" role="alert">{wrong()}</p></Show>
      <Show when={state.latest}>
        {(s) => (
          <div class="onshape-calls" data-testid="onshape-calls">
            <span>{`${s().today} of`}</span>
            <input type="text" class="input" inputMode="numeric" aria-label="Most calls in a day" data-testid="onshape-limit" data-tip="The most calls in a day. At this many nothing more is sent" value={s().limit} disabled={props.busy} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} onChange={(e) => {
              const el = e.currentTarget, n = el.value.trim() ? Number(el.value) : NaN;
              void run(async () => { await said(onshape.limit(n)); }).then(() => { el.value = String(state.latest?.limit); });
            }} />
            <span>{`calls today, ${s().year.toLocaleString('en')} this year`}</span>
            <p>
              Counted here, whether or not Onshape answered. Free and Standard have 2,500 a year. What’s left is in Onshape under My account, Developer.
              <Show when={s().left !== null}>{` For now it takes ${s().left!.toLocaleString('en')} more like the last one.`}</Show>
            </p>
          </div>
        )}
      </Show>
    </>
  );
}

/** The two keys. They're read from the fields when they're stored, and are nowhere else in the page. */
function Keys(props: { safe: boolean; keep: (access: string, secret: string) => Promise<void> }) {
  let access!: HTMLInputElement, secret!: HTMLInputElement;
  return (
    <form class="onshape-keys" data-testid="onshape-keys-form" onSubmit={(e) => {
      e.preventDefault();
      const pair = [access.value, secret.value] as const;
      access.value = secret.value = '';
      void props.keep(...pair);
    }}>
      <p>Make a key in Onshape under My account, Developer. Read access is enough.</p>
      <label class="onshape-field">Access key<input type="text" ref={access} autocomplete="off" spellcheck={false} data-testid="onshape-access" /></label>
      <label class="onshape-field">Secret key<input type="password" ref={secret} autocomplete="off" data-testid="onshape-secret" /></label>
      <p data-testid="onshape-safe">{props.safe ? 'They stay on this computer, encrypted with its keyring.' : 'There’s no keyring here to protect them with, so they’re only kept until the app closes.'}</p>
      <button class="btn" data-testid="onshape-keep">{props.safe ? 'Store the keys' : 'Use the keys'}</button>
    </form>
  );
}

/** From the answer that Onshape's API Explorer gives, downloaded by the person. */
function ByFile(props: { link: Link | null; field?: () => JSX.Element; busy: boolean; open: (answers: Answers) => Promise<void> }) {
  const copy = (text: string) => navigator.clipboard.writeText(text).then(() => toast('Copied'), () => toast('The browser didn’t allow copying. Select it and copy it.', 'error'));
  const ids = () => { const l = props.link; return l?.eid ? Object.entries({ did: l.did, wvm: l.wvm, wvmid: l.wvmid, eid: l.eid }) : null; };
  return (
    <ol class="steps">
      <li>
        Paste the address of the Part Studio’s tab in Onshape{props.field ? ':' : ' above.'}
        {props.field?.()}
        <Show when={props.link && !ids()}><p class="refused">That’s the address of a document. Open the Part Studio’s tab first.</p></Show>
        <Show when={ids()}>
          {(found) => (
            <div class="onshape-ids" data-testid="onshape-ids">
              <For each={found()}>
                {([name, id]) => <><span>{name}</span><code>{id}</code><button class="btn" onClick={() => void copy(id)}>Copy</button></>}
              </For>
            </div>
          )}
        </Show>
      </li>
      <li>Open <a href={EXPLORER} target="_blank" rel="noreferrer">getPartStudioFeatures</a> in Onshape’s API Explorer, signed in to Onshape. Press <b>Try it out</b>, fill in those four and press <b>Execute</b>.</li>
      <li>
        Download the response, and choose it here. You can choose several.
        <input type="file" multiple accept=".json,.txt" data-testid="onshape-file" disabled={props.busy} onChange={async (e) => {
          const input = e.currentTarget;
          // The API Explorer names every download "response_" and a number.
          const files = await Promise.all([...(input.files ?? [])].map(async (f) => ({ name: /^response/i.test(f.name) ? 'From Onshape' : f.name.replace(/\.\w+$/, ''), text: await f.text() })));
          input.value = '';
          if (files.length) await props.open(files);
        }} />
        <textarea data-testid="onshape-text" placeholder="Or paste it" value={pasted()} onInput={(e) => setPasted(e.currentTarget.value)} />
        <Show when={pasted().trim()}>
          <button class="btn primary" data-testid="onshape-import" disabled={props.busy} onClick={async () => {
            await props.open([{ name: 'From Onshape', text: pasted() }]);
            if (!wrong()) setPasted('');
          }}>Import</button>
        </Show>
      </li>
    </ol>
  );
}
