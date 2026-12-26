import { For, Show, type JSX } from 'solid-js';
import { doc } from '../store/doc';
import { folderPath } from '../store/tabs';
import { documentsOpen, setDocumentsOpen } from '../store/ui';
import { levelClass } from '../ui/TabBar';
import { Icon } from '../ui/icons';
import { goUp, inFolder, showDocuments, showTabs } from './level';

/** The top of the window, the same at both levels: the way from all documents to the open one's tabs and its folders, and the search. */
export function WindowHead(props: { search: (el: HTMLInputElement) => void; placeholder: string; query: string; onQuery: (q: string) => void; testid: string; children?: JSX.Element }) {
  const inTabs = () => documentsOpen() === 'tabs', path = () => (inTabs() ? folderPath(inFolder()) : []);
  return (
    <header class="documents-head">
      <nav class="documents-path" aria-label="Where this is">
        <button class="mini" disabled={!inTabs()} aria-label="Back" data-tip={path().length ? 'One level up' : 'All documents'} data-keys="Alt ←" onClick={goUp} data-testid="documents-back"><Icon name="back" /></button>
        <button class="documents-crumb" classList={{ here: !inTabs() }} aria-current={inTabs() ? undefined : 'page'} onClick={showDocuments} data-testid="documents-all">All documents</button>
        <span class="documents-step"><Icon name="caret" size={11} /></span>
        <button
          class={`documents-crumb ${!inTabs() ? 'into' : path().length ? '' : 'here'} ${inTabs() ? levelClass(null) : ''}`} aria-current={inTabs() && !path().length ? 'page' : undefined}
          data-tab-level={inTabs() ? '' : undefined} data-tip={inTabs() ? undefined : 'Tabs of the open document'} data-keys={inTabs() ? undefined : 'Alt →'} onClick={() => showTabs()} data-testid="documents-tabs-of"
        ><Icon name="tab-manager" size={14} /><span class="tab-name">{doc.title}</span></button>
        <For each={path()}>{(f) => (
          <>
            <span class="documents-step"><Icon name="caret" size={11} /></span>
            <button class={`documents-crumb ${f.id === inFolder() ? 'here' : ''} ${levelClass(f.id)}`} aria-current={f.id === inFolder() ? 'page' : undefined} data-tab-level={f.id} onClick={() => showTabs(f.id)}><Icon name="folder" size={14} /><span class="tab-name">{f.name}</span></button>
          </>
        )}</For>
      </nav>
      <Show when={!inTabs()}>{props.children}</Show>
      <label class="documents-search"><Icon name="search" size={14} /><input ref={props.search} placeholder={props.placeholder} aria-label={props.placeholder} spellcheck={false} value={props.query} data-testid={props.testid} onInput={(e) => props.onQuery(e.currentTarget.value)} /></label>
      <Show when={inTabs()}>{props.children}</Show>
      <button class="mini" aria-label="Close" data-tip="Close" data-keys="Esc" onClick={() => setDocumentsOpen(false)} data-testid="documents-close"><Icon name="close" /></button>
    </header>
  );
}
