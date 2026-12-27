import { For, Show } from 'solid-js';
import { closeOnEscape } from './ContextMenu';
import { setShortcutsOpen, shortcutsOpen } from '../store/ui';

const GROUPS: { title: string; keys: [string, string][] }[] = [
  {
    title: 'Part',
    keys: [
      ['Shift S', 'Sketch'],
      ['Shift E', 'Extrude'],
      ['Shift W', 'Revolve'],
      ['Shift F', 'Fillet'],
      ['Delete', 'Delete the selected feature, or the parts picked in the list'],
      ['↑ ↓', 'Move the rollback bar a step, once it has focus'],
      ['Enter', 'Accept the dialog. With Shift, open the same tool again'],
      ['Space', 'Clear the selection'],
      ['Esc', 'Cancel, then clear the selection'],
      ['F2', 'Rename the feature selected in the list'],
    ],
  },
  {
    title: 'Assembly',
    keys: [
      ['I', 'Insert parts'],
      ['Ctrl C, Ctrl V', 'Another of each part selected, with the mates between them'],
      ['M', 'Mate'],
      ['A', 'While mating, flip the primary axis'],
      ['Q', 'While mating, reorient the secondary axis'],
      ['Shift', 'While picking a connector, stay on this face or edge'],
      ['Delete', 'Delete the selected instances or mate'],
    ],
  },
  {
    title: 'Sketch',
    keys: [
      ['L', 'Line'],
      ['G', 'Corner rectangle'],
      ['R', 'Center rectangle'],
      ['C', 'Center circle'],
      ['Shift C', '3-point circle'],
      ['A', '3-point arc'],
      ['Shift A', 'Tangent arc'],
      ['S', 'Spline'],
      ['Shift S', 'Point'],
      ['Shift P', 'Inscribed polygon, with + and − for its sides'],
      ['Shift F', 'Round a corner'],
      ['M', 'Trim'],
      ['X', 'Extend to the next curve'],
      ['O', 'Offset curves'],
      ['D', 'Dimension'],
      ['Q', 'Construction lines: draw them, or switch the selection'],
      ['U', 'Use a part’s edges'],
      ['I', 'Coincident'],
      ['H', 'Horizontal'],
      ['V', 'Vertical'],
      ['B', 'Parallel'],
      ['Shift L', 'Perpendicular'],
      ['T', 'Tangent'],
      ['E', 'Equal'],
      ['Shift O', 'Concentric'],
      ['Shift M', 'Midpoint'],
      ['Shift Q', 'Symmetric'],
      ['Shift J', 'Fix in place'],
      ['J', 'Snapping on or off'],
      ['Hold Shift', 'Ignore snaps for a moment'],
      ['Enter', 'Finish a spline'],
      ['Delete', 'Delete the selection'],
      ['0 to 9, Tab', 'Size what was just drawn, then its next size'],
      ['Ctrl A', 'Select everything drawn'],
      ['Ctrl C, Ctrl V', 'Copy the selection, and paste it at the pointer, in this sketch or another'],
      ['Esc', 'Stop the tool and clear the selection, and leave an empty sketch'],
      ['Ctrl Enter', 'Finish the sketch'],
      ['Shift E, Shift W', 'Finish the sketch and extrude or revolve it'],
    ],
  },
  {
    title: 'View',
    keys: [
      ['F', 'Fit to window'],
      ['N', 'Normal to the sketch, plane or flat face'],
      ['P', 'Show or hide planes'],
      ['Shift H', 'Show or hide sketches'],
      ['Shift 1, 2', 'Front, back'],
      ['Shift 3, 4', 'Left, right'],
      ['Shift 5, 6', 'Top, bottom'],
      ['Shift 7', 'Isometric'],
      ['Arrows', 'Turn by 15°, with Ctrl by 5°, with Shift by 90°'],
      ['Ctrl Shift arrows', 'Move the view'],
      ['Z, Shift Z', 'Zoom out, zoom in'],
      ['Shift X', 'Section view, outside a sketch'],
      ['Y', 'Hide the selected parts'],
      ['Shift I', 'Hide the other parts'],
      ['Shift Y', 'Show all parts'],
    ],
  },
  {
    title: 'Variable studio',
    keys: [
      ['Arrows, Tab', 'Go from cell to cell'],
      ['Enter, F2', 'Edit a cell. Enter again takes it and goes down, Tab goes right'],
      ['Typing', 'Writes over a cell'],
      ['Up, Down', 'While typing an expression, choose one of the names offered'],
      ['Delete', 'Remove the variable whose name it is on, or empty a note'],
      ['Shift, Ctrl with a click', 'Select whole rows. Shift with the arrows and Ctrl A do too'],
      ['Ctrl C, Ctrl V', 'Copy the rows selected, or paste rows from a table'],
      ['Ctrl F', 'Search the variables'],
      ['Esc', 'Leave a cell as it was, or close the view'],
    ],
  },
  {
    title: 'App',
    keys: [
      ['Click, Shift click', 'In a list, select from one row to another'],
      ['Ctrl click', 'In a list, add a row or take it away'],
      ['Up, Down, Ctrl A', 'In a list, step through it, with Shift taking more along, or select all of it'],
      ['Ctrl K, Alt C', 'Search commands'],
      ['Ctrl Z', 'Undo'],
      ['Ctrl Shift Z', 'Redo'],
      ['Ctrl S', 'Save this Part Studio to a file'],
      ['Ctrl Shift S', 'Save the whole document to a file'],
      ['Shift D', 'Documents'],
      ['Ctrl Space', 'Go to a tab by its name. Enter alone goes back to the last one'],
      ['Alt T', 'Tabs of this document'],
      ['Ctrl O', 'Open file'],
      ['Ctrl ,', 'Settings'],
      ['Mouse back, forward', 'Go back to the tab shown before, and forward again'],
      ['?', 'This list'],
    ],
  },
];

export function Shortcuts() {
  closeOnEscape(shortcutsOpen, () => setShortcutsOpen(false));
  return (
    <Show when={shortcutsOpen()}>
      <div class="palette-scrim" onPointerDown={() => setShortcutsOpen(false)}>
        <div class="shortcuts" role="dialog" aria-label="Keyboard shortcuts" data-testid="shortcuts" onPointerDown={(e) => e.stopPropagation()}>
          <For each={GROUPS}>
            {(g) => (
              <div>
                <h3>{g.title}</h3>
                <For each={g.keys}>{([key, what]) => <div class="shortcut"><kbd>{key}</kbd><span>{what}</span></div>}</For>
              </div>
            )}
          </For>
        </div>
      </div>
    </Show>
  );
}
