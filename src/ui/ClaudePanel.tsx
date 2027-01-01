import { For, Show } from 'solid-js';
import { bridgeState, claudeLeft, deeds, deedWords, openedByClaude, setClaudeOpen, turnBridge } from '../ai/bridge';
import { desktop } from '../desktop';
import { toast } from '../store/ui';
import { Icon } from './icons';

/** Set by vite.config.ts. */
declare const __BRIDGE__: string;
const SCRIPT = desktop?.bridge || __BRIDGE__;
const COMMAND = `claude mcp add --scope user schmishape -- node ${/\s/.test(SCRIPT) ? `"${SCRIPT}"` : SCRIPT}`;

/** Lets Claude Code, running in a terminal on this computer, model in the open document, and says what it has done. */
export function ClaudePanel() {
  const copy = () => navigator.clipboard.writeText(COMMAND).then(() => toast('Copied'), () => toast('The browser didn’t allow copying. Select the command and copy it.', 'error'));
  return (
    <section class="mass-panel claude-panel" aria-label="Claude Code" data-testid="claude-panel" data-card="claude">
      <header class="flat-head">
        <h2>Claude Code</h2>
        <button class="mini" aria-label="Close Claude Code" data-tip="Close" onClick={() => setClaudeOpen(false)}><Icon name="close" /></button>
      </header>
      <div class="mass-body">
        <label class="claude-switch">
          <input type="checkbox" checked={bridgeState() !== 'off'} data-testid="claude-switch" onChange={(e) => turnBridge(e.currentTarget.checked)} />
          Let Claude Code work in this document
        </label>
        <Show when={bridgeState() === 'connected'} fallback={
          <Show when={!openedByClaude} fallback={
            <p data-testid="claude-left">{claudeLeft() ? 'Claude Code isn’t connected any more. The document stays as it is, and it’s yours to go on with.' : bridgeState() === 'waiting' ? 'Connecting to Claude Code.' : 'Claude Code is off in this window, and can’t change anything here. The document stays as it is.'}</p>
          }>
            <p>{bridgeState() === 'waiting' ? 'Waiting for Claude Code. If you haven’t added schmishape to it yet, run this in a terminal once, then start Claude Code:' : 'Ask Claude Code for a part and watch it being modelled here. Each thing it does is a step you can undo.'}</p>
            <Show when={bridgeState() === 'waiting'}>
              <div class="claude-command">
                <code data-testid="claude-command">{COMMAND}</code>
                <button class="btn" onClick={() => void copy()}>Copy</button>
              </div>
            </Show>
          </Show>
        }>
          <p data-testid="claude-connected">Connected. Ask for something in Claude Code.</p>
        </Show>
        <Show when={deeds().length}>
          <ol class="claude-deeds" data-testid="claude-deeds">
            <For each={deeds()}>
              {(d) => (
                <li classList={{ refused: d.state === 'refused' }} data-state={d.state}>
                  <Icon name={d.state === 'done' ? 'check' : d.state === 'refused' ? 'warn' : 'search'} size={12} />
                  <span>{deedWords(d)}<Show when={d.why}><span class="claude-why">{d.why}</span></Show></span>
                </li>
              )}
            </For>
          </ol>
        </Show>
      </div>
    </section>
  );
}
