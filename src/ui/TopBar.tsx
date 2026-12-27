import { createSignal, For, Show } from 'solid-js';
import { command } from '../commands';
import { desktop } from '../desktop';
import { doc, setTitle, UNTITLED } from '../store/doc';
import { setPaletteOpen } from '../store/ui';
import { versionsOpen } from '../store/versions';
import { closeOnEscape } from './ContextMenu';
import { branches } from '../versions/branches';
import { place } from '../versions/graph';
import { Icon } from './icons';
import { TabBar } from './TabBar';
import { keysOf } from '../shortcuts';

type MenuEntry = string | { heading: string } | null;
const APP_MENU: MenuEntry[] = [
  { heading: 'File' },
  ...(desktop?.newWindow ? ['window.new', null] : []), 'new', 'tab.assembly', 'tab.drawing', 'tab.folder', null, 'documents', 'open', 'save', null, 'versions', 'save.document', ...(desktop ? ['save.document.as'] : []), 'open.document', null, 'import', 'import.onshape', 'export.step', 'export.stl', 'export.3mf', 'export.urdf', 'export.dxf', null, 'example',
  { heading: 'Edit' },
  'undo', 'redo', 'palette', null, 'claude', 'settings',
  { heading: 'View' },
  'fit', 'view.normal', 'view.planes', 'view.sketches', 'view.section', 'mass', 'print', 'variables', 'tab.manager',
  { heading: 'Help' },
  'shortcuts',
];

/** The mark: an S traced along the edges of a cube, ending in a sketch handle. Drawn in a line, it becomes a shape. */
function LogoMark() {
  return (
    <svg class="logo-mark" width="20" height="20" viewBox="0 0 24 24" aria-hidden="true">
      <path d="M20.66 7L12 2L3.34 7L20.66 17L12 22L3.34 17" fill="none" stroke-width="3" stroke-linejoin="miter" />
      <rect x="1.2" y="14.7" width="4.4" height="4.4" fill="#FFB61E" />
    </svg>
  );
}

function LogoMenu() {
  const [open, setOpen] = createSignal<{ x: number; y: number } | null>(null);
  closeOnEscape(() => !!open(), () => setOpen(null));
  return (
    <>
      <button
        class="logo"
        classList={{ on: !!open() }}
        aria-label="schmishape menu"
        aria-haspopup="menu"
        aria-expanded={!!open()}
        data-testid="file-menu"
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          setOpen(open() ? null : { x: r.left, y: r.bottom + 1 });
        }}
      >
        <LogoMark />
        <span class="wordmark">schmi<b>shape</b></span>
        <Icon name="caret" size={10} />
      </button>
      <Show when={open()}>
        {(o) => (
          <>
            <div class="menu-scrim" onPointerDown={() => setOpen(null)} />
            <div class="menu app-menu" role="menu" style={{ left: `${o().x}px`, top: `${o().y}px` }}>
              <For each={APP_MENU}>
                {(entry) => {
                  if (entry === null) return <div class="menu-rule" />;
                  if (typeof entry !== 'string') return <div class="menu-heading">{entry.heading}</div>;
                  const c = command(entry);
                  return (
                    <button role="menuitem" disabled={c.enabled ? !c.enabled() : false} onClick={() => { setOpen(null); void c.run(); }} data-command={c.id}>
                      {c.title}
                      <Show when={c.keys}><kbd>{c.keys}</kbd></Show>
                    </button>
                  );
                }}
              </For>
            </div>
          </>
        )}
      </Show>
    </>
  );
}

/** Along the top: the document and its tabs on the left, and what acts on all of it on the right. */
export function TopBar() {
  const c = (id: string) => command(id);
  return (
    <header class="topbar">
      <div class="bar bar-document">
        <LogoMenu />
        <span class="brand-rule" />
        <input class="title" value={doc.title} aria-label="Document name" spellcheck={false} onChange={(e) => setTitle(e.currentTarget.value.trim() || UNTITLED)} onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') e.currentTarget.blur(); }} />
        <span class="brand-rule" />
        <TabBar />
      </div>
      <div class="bar bar-actions">
        <button class="tool" aria-label="Undo" data-tip="Undo" data-keys={keysOf('undo')} disabled={!c('undo').enabled!()} onClick={() => void c('undo').run()}><Icon name="undo" /></button>
        <button class="tool" aria-label="Redo" data-tip="Redo" data-keys={keysOf('redo')} disabled={!c('redo').enabled!()} onClick={() => void c('redo').run()}><Icon name="redo" /></button>
        <button class="tool" classList={{ on: versionsOpen(), 'with-branch': branches().length > 1 }} aria-label="Versions" data-tip={branches().length > 1 ? `Versions. The branch ${place()!.name} is open` : 'Versions'} data-testid="versions-button" disabled={!c('versions').enabled!()} onClick={() => void c('versions').run()}><Icon name="versions" /><Show when={branches().length > 1}><span class="tool-branch" data-testid="open-branch">{place()!.name}</span></Show></button>
        <button class="search" onClick={() => setPaletteOpen(true)} aria-label="Search commands" data-tip="Search commands" data-keys={keysOf('palette')} data-testid="search"><Icon name="search" size={14} /><span class="search-words">Search</span><Show when={keysOf('palette')}><kbd>{keysOf('palette')}</kbd></Show></button>
      </div>
    </header>
  );
}
