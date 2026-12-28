import { For, Show } from 'solid-js';
import { command } from '../commands';
import { allKeysOf, PLACES, shortcuts, type Shortcut } from '../shortcuts';
import { closeOnEscape } from './ContextMenu';
import { setShortcutsOpen, shortcutsOpen } from '../store/ui';
import { Icon } from './icons';

/**
 * What the list says, in its order: a shortcut by its id, with other words where the list needs them, or keys that stay
 * as they are and what they do. A shortcut that isn't here comes at the end of its group, if it has keys.
 */
type Entry = string | [id: string, words: string] | { keys: string; words: string };
const fixed = (keys: string, words: string): Entry => ({ keys, words });
const GROUPS: { title: string; places: string[]; all: Entry[] }[] = [
  {
    title: 'Part',
    places: ['Part Studio'],
    all: [
      'sketch', 'extrude', 'revolve', 'fillet',
      fixed('Delete', 'Delete the selected feature, or the parts picked in the list'),
      fixed('↑ ↓', 'Move the rollback bar a step, once it has focus'),
      fixed('Enter', 'Accept the dialog. With Shift, open the same tool again'),
      ['select.clear', 'Clear the selection'],
      fixed('Esc', 'Cancel, then clear the selection'),
      ['rename', 'Rename the feature or part selected in the list'],
      'view.section',
    ],
  },
  {
    title: 'Assembly',
    places: ['Assembly'],
    all: [
      'asm.insert',
      fixed('Ctrl C, Ctrl V', 'Another of each part selected, with the mates between them'),
      ['asm.mate.fastened', 'Mate'],
      ['mate.flip', 'While mating or placing a part, flip the primary axis'],
      ['mate.turn', 'While mating or placing a part, turn it about that axis'],
      fixed('Shift', 'While picking a connector, stay on this face or edge'),
      fixed('Delete', 'Delete the selected instances or mate'),
    ],
  },
  { title: 'Drawing', places: ['Drawing'], all: [] },
  {
    title: 'Sketch',
    places: ['Sketch'],
    all: [
      'tool.line', 'tool.rect', 'tool.rect-center', 'tool.circle', 'tool.circle-3pt', 'tool.arc', 'tool.arc-tangent', 'tool.spline', 'tool.point',
      ['tool.polygon', 'Inscribed polygon, with + and − for its sides'],
      'tool.sketch-fillet', 'tool.trim', ['tool.extend', 'Extend to the next curve'], 'tool.offset', 'tool.dimension',
      ['sketch.construction', 'Construction lines: draw them, or switch the selection'],
      'sketch.use',
      'constraint.coincident', 'constraint.horizontal', 'constraint.vertical', 'constraint.parallel', 'constraint.perpendicular', 'constraint.tangent', 'constraint.equal',
      'constraint.concentric', 'constraint.midpoint', 'constraint.symmetric', 'constraint.fix',
      'sketch.snaps',
      fixed('Hold Shift', 'Ignore snaps for a moment'),
      fixed('Enter', 'Finish a spline'),
      fixed('Delete', 'Delete the selection'),
      fixed('0 to 9, Tab', 'Size what was just drawn, then its next size'),
      fixed('Ctrl A', 'Select everything drawn'),
      fixed('Ctrl C, Ctrl V', 'Copy the selection, and paste it at the pointer, in this sketch or another'),
      fixed('Esc', 'Stop the tool and clear the selection, and leave an empty sketch'),
      'sketch.finish', 'sketch.extrude', 'sketch.revolve',
    ],
  },
  {
    title: 'View',
    places: ['3D view', 'Part Studio and assembly'],
    all: [
      'fit',
      ['view.normal', 'Normal to the sketch, plane or flat face'],
      'view.planes', 'view.sketches',
      'view.front', 'view.back', 'view.left', 'view.right', 'view.top', 'view.bottom', 'view.iso',
      fixed('Arrows', 'Turn by 15°, with Ctrl by 5°, with Shift by 90°'),
      fixed('Ctrl Shift arrows', 'Move the view'),
      'zoom.out', 'zoom.in', 'hide', 'hide.others', 'hide.none',
    ],
  },
  {
    title: 'Variable studio',
    places: [],
    all: [
      fixed('Arrows, Tab', 'Go from cell to cell'),
      fixed('Enter, F2', 'Edit a cell. Enter again takes it and goes down, Tab goes right'),
      fixed('Typing', 'Writes over a cell'),
      fixed('Up, Down', 'While typing an expression, choose one of the names offered'),
      fixed('Delete', 'Remove the variable whose name it is on, or empty a note'),
      fixed('Shift, Ctrl with a click', 'Select whole rows. Shift with the arrows and Ctrl A do too'),
      fixed('Ctrl C, Ctrl V', 'Copy the rows selected, or paste rows from a table'),
      fixed('Ctrl F', 'Search the variables'),
      fixed('Esc', 'Leave a cell as it was, or close the view'),
    ],
  },
  {
    title: 'App',
    places: ['Outside a sketch', 'Everywhere'],
    all: [
      fixed('Click, Shift click', 'In a list, select from one row to another'),
      fixed('Ctrl click', 'In a list, add a row or take it away'),
      fixed('Up, Down, Ctrl A', 'In a list, step through it, with Shift taking more along, or select all of it'),
      'palette', 'undo', 'redo', 'save', 'save.document', 'documents',
      ['tab.find', 'Go to a tab by its name. Enter alone goes back to the last one'],
      'tab.manager',
      ['open', 'Open file'],
      'settings',
      fixed('Mouse back, forward', 'Go back to the tab shown before, and forward again'),
      ['shortcuts', 'This list'],
    ],
  },
];

const idOf = (e: Entry) => (typeof e === 'string' ? e : Array.isArray(e) ? e[0] : null);
const LISTED = new Set(GROUPS.flatMap((g) => g.all.map(idOf)));
const inGroup = (s: Shortcut, places: string[]) => PLACES.some((p) => p.in === s.in && places.includes(p.name));

function lines(g: (typeof GROUPS)[number]): [string, string][] {
  const said: [string, string][] = g.all.flatMap((e) => {
    const id = idOf(e);
    if (id === null) return [[(e as { keys: string }).keys, (e as { words: string }).words]];
    const s = shortcuts().find((x) => x.id === id), keys = allKeysOf(id);
    return s && keys.length ? [[keys.join(', '), Array.isArray(e) ? e[1] : s.name]] : [];
  });
  return [...said, ...shortcuts().filter((s) => !LISTED.has(s.id) && inGroup(s, g.places) && allKeysOf(s.id).length).map((s): [string, string] => [allKeysOf(s.id).join(', '), s.name])];
}

export function Shortcuts() {
  closeOnEscape(shortcutsOpen, () => setShortcutsOpen(false));
  return (
    <Show when={shortcutsOpen()}>
      <div class="palette-scrim" onPointerDown={() => setShortcutsOpen(false)}>
        <div class="shortcuts" role="dialog" aria-label="Keyboard shortcuts" data-testid="shortcuts" onPointerDown={(e) => e.stopPropagation()}>
          <header class="shortcuts-head">
            <h2>Keyboard shortcuts</h2>
            <button class="link" data-testid="shortcuts-change" onClick={() => { setShortcutsOpen(false); void command('settings.shortcuts').run(); }}>Change shortcuts</button>
            <button class="mini" aria-label="Close" data-tip="Close" data-keys="Esc" onClick={() => setShortcutsOpen(false)}><Icon name="close" /></button>
          </header>
          <For each={GROUPS.map((g) => ({ title: g.title, all: lines(g) })).filter((g) => g.all.length)}>
            {(g) => (
              <div>
                <h3>{g.title}</h3>
                <For each={g.all}>{([key, what]) => <div class="shortcut"><kbd>{key}</kbd><span>{what}</span></div>}</For>
              </div>
            )}
          </For>
        </div>
      </div>
    </Show>
  );
}
