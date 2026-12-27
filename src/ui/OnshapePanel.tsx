import { createSignal, For, Show } from 'solid-js';
import { brought, idsIn, openAnswers, setOnshapeOpen } from '../onshape/open';
import { toast } from '../store/ui';
import { Icon } from './icons';

const EXPLORER = 'https://cad.onshape.com/glassworks/explorer/#/PartStudio/getPartStudioFeatures';

/** Brings a Part Studio over from Onshape with its history, from what Onshape's own API Explorer gives for it. */
export function OnshapePanel() {
  const [address, setAddress] = createSignal('');
  const [pasted, setPasted] = createSignal('');
  const [busy, setBusy] = createSignal(false);
  const ids = () => idsIn(address());
  const copy = (text: string) => navigator.clipboard.writeText(text).then(() => toast('Copied'), () => toast('The browser didn’t allow copying. Select it and copy it.', 'error'));
  const open = async (answers: { name: string; text: string }[]) => {
    setBusy(true);
    await openAnswers(answers).finally(() => setBusy(false));
  };
  return (
    <section class="mass-panel claude-panel onshape-panel" aria-label="Import from Onshape" data-testid="onshape-panel" data-card="onshape">
      <header class="flat-head">
        <h2>Import from Onshape</h2>
        <button class="mini" aria-label="Close Import from Onshape" data-tip="Close" onClick={() => setOnshapeOpen(false)}><Icon name="close" /></button>
      </header>
      <div class="mass-body">
        <p>Brings over a Part Studio’s sketches, variables and features, still editable.</p>
        <ol class="steps">
          <li>
            Paste the address of the Part Studio’s tab in Onshape:
            <input type="text" data-testid="onshape-address" placeholder="https://cad.onshape.com/documents/…" value={address()} onInput={(e) => setAddress(e.currentTarget.value)} />
            <Show when={ids()} fallback={<Show when={address().trim()}><p class="refused">That isn’t the address of a tab in an Onshape document.</p></Show>}>
              {(found) => (
                <div class="onshape-ids" data-testid="onshape-ids">
                  <For each={Object.entries(found())}>
                    {([name, id]) => <><span>{name}</span><code>{id}</code><button class="btn" onClick={() => void copy(id)}>Copy</button></>}
                  </For>
                </div>
              )}
            </Show>
          </li>
          <li>Open <a href={EXPLORER} target="_blank" rel="noreferrer">getPartStudioFeatures</a> in Onshape’s API Explorer, signed in to Onshape. Press <b>Try it out</b>, fill in those four and press <b>Execute</b>.</li>
          <li>
            Download the response, and choose it here. You can choose several.
            <input type="file" multiple accept=".json,.txt" data-testid="onshape-file" disabled={busy()} onChange={async (e) => {
              const input = e.currentTarget;
              const files = await Promise.all([...(input.files ?? [])].map(async (f) => ({ name: f.name, text: await f.text() })));
              input.value = '';
              if (files.length) await open(files);
            }} />
            <textarea data-testid="onshape-text" placeholder="Or paste it" value={pasted()} onInput={(e) => setPasted(e.currentTarget.value)} />
            <Show when={pasted().trim()}>
              <button class="btn primary" data-testid="onshape-import" disabled={busy()} onClick={async () => {
                await open([{ name: 'From Onshape', text: pasted() }]);
                if (!brought().some((b) => b.error)) setPasted('');
              }}>Import</button>
            </Show>
          </li>
        </ol>
        <For each={brought()}>
          {(b) => (
            <div class="claude-deeds" data-testid="onshape-result">
              <Show when={!b.error} fallback={<p class="refused">{b.name} couldn’t be read. {b.error}</p>}>
                <p><b>{b.name}</b>: {b.done} of {b.total} features brought over.</p>
                <For each={b.notes}>{(n) => <p><b>{n.feature}</b>: {n.what}.</p>}</For>
              </Show>
            </div>
          )}
        </For>
      </div>
    </section>
  );
}
