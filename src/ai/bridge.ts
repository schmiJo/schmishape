// The app's end of the Claude Code bridge. Claude Code starts scripts/claude-bridge.mjs, which listens on this computer
// only, and the app connects to it when the person turns that on. Tool calls come in and their results go back.
import { createSignal } from 'solid-js';
import { desktop } from '../desktop';
import { storage } from '../store/doc';
import { toast } from '../store/ui';
import { runTool } from './tools';

const KEY = 'schmishape.claude';
/** Set in a window Claude Code opened with app_open. It connects by itself, and only it: the switch of the others stays as it is. */
const asked = desktop?.claude ?? null;
/** In such a window: that the person turned it off there, and that the panel has been shown. Both outlive a reload. */
const OFF = 'schmishape.claude-off', SHOWN = 'schmishape.claude-shown', MET = 'schmishape.claude-met';
/** In such a window: whether Claude Code has been connected. If it isn't now, it has ended. */
const [met, setMet] = createSignal(!!asked && !!sessionStorage.getItem(MET));
export const openedByClaude = !!asked;
export const claudeLeft = () => met() && bridgeState() === 'waiting';
/** The bridge's own port, which SCHMISHAPE_PORT changes there. */
const BRIDGE = `http://127.0.0.1:${asked?.port || Number(storage.get('schmishape.claude-port')) || 47824}`;

export type BridgeState = 'off' | 'waiting' | 'connected';
export const [bridgeState, setBridgeState] = createSignal<BridgeState>('off');
export const [claudeOpen, setClaudeOpen] = createSignal(false);

/** What Claude did, newest first, for the panel. */
export interface Deed { id: number; tool: string; about: string; state: 'running' | 'done' | 'refused'; why?: string }
export const [deeds, setDeeds] = createSignal<Deed[]>([]);
export const working = () => deeds().some((d) => d.state === 'running');

/** The one thing about a call worth reading: what it named, or what kind of feature it made. */
function about(args: any): string {
  if (Array.isArray(args?.steps) && args.steps[0]?.tool) return `${args.steps.length} steps`;
  if (args?.values && typeof args.values === 'object') return Object.keys(args.values).join(', ');
  const v = args?.name ?? args?.feature?.type ?? args?.path ?? args?.kind ?? args?.tab ?? args?.type ?? args?.id ?? args?.instance ?? args?.body ?? '';
  return String(v).replaceAll('_', ' ');
}

/** "feature add: extrude" */
export const deedWords = (d: Deed) => `${d.tool.replaceAll('_', ' ')}${d.about ? `: ${d.about}` : ''}`;

let source: EventSource | null = null;
let again = 0;
let me = '';
/** Calls run one at a time, in the order they came. */
let tail: Promise<unknown> = Promise.resolve();
/** Waits for the calls that have come to be answered, so that the page doesn't go away in the middle of one. */
export const answered = () => tail;
/** Does something that opens the page anew, once the call that's being answered is. The bridge gives it no more calls then, until it's back, or connects again as it couldn't be done. */
export const afterAnswer = (f: () => Promise<unknown>) => { next = f; };
let next: (() => Promise<unknown>) | null = null;

async function answer(call: { id: number; name: string; args: unknown }, to: string) {
  const deed: Deed = { id: call.id, tool: call.name, about: about(call.args), state: 'running' };
  setDeeds([deed, ...deeds()].slice(0, 60));
  const result = await runTool(call.name, call.args);
  setDeeds(deeds().map((d) => (d === deed ? { ...d, state: result.isError ? 'refused' : 'done', why: result.isError ? result.content.map((c) => c.text ?? '').join(' ') : undefined } : d)));
  // Plain text, so the browser sends it without asking the bridge first.
  await fetch(`${BRIDGE}/answer?app=${to}`, { method: 'POST', headers: { 'content-type': 'text/plain' }, body: JSON.stringify({ id: call.id, result }) }).catch(() => {});
}

function connect() {
  clearTimeout(again);
  source?.close();
  const s = (source = new EventSource(`${BRIDGE}/app${asked ? `?window=${asked.window}` : ''}`));
  s.addEventListener('hello', (e) => {
    me = e.data;
    setBridgeState('connected');
    if (asked) { sessionStorage.setItem(MET, 'yes'); setMet(true); }
    front();
  });
  s.addEventListener('call', (e) => {
    const to = me, call = JSON.parse(e.data);
    // What it's to stop is what the others are waiting for.
    if (call.name === 'rebuild_stop') return void answer(call, to);
    tail = tail.then(() => answer(call, to)).then(async () => { const f = next; next = null; await f?.().catch((e: Error) => { toast(e.message, 'error'); connect(); }); });
  });
  s.onerror = () => {
    if (s !== source) return;
    setBridgeState('waiting');
    // It tries again by itself, also in a tab in the background, where the browser slows timers down. If it gave up, this does.
    if (s.readyState === EventSource.CLOSED) again = window.setTimeout(connect, 3000);
  };
}

/**
 * A browser holds only six connections to one place, so of many windows those used least lately let go of theirs, after
 * their last answer, and connect again when they're used. If one closes, the others are there again.
 */
const MOST = 4;
const others = 'BroadcastChannel' in window ? new BroadcastChannel('schmishape.windows') : null;
const self = crypto.randomUUID();
const since = new Set<string>();
if (others) {
  others.onmessage = ({ data }) => {
    if (data.gone) { since.delete(data.gone); if (bridgeState() === 'waiting' && !source) connect(); return; }
    // Claude Code is told of this one by name, and would take it for closed.
    if (asked) return;
    since.add(data.front);
    if (since.size < MOST || bridgeState() === 'off') return;
    void answered().then(() => {
      if (since.size < MOST || bridgeState() === 'off') return;
      clearTimeout(again);
      source?.close();
      source = null;
      setBridgeState('waiting');
    });
  };
  window.addEventListener('pagehide', () => others.postMessage({ gone: self }));
}

/** With several windows open, Claude works in the one used last. */
function front() {
  if (document.hasFocus()) { since.clear(); others?.postMessage({ front: self }); }
  if (bridgeState() === 'waiting') connect();
  if (bridgeState() === 'connected' && document.hasFocus()) void fetch(`${BRIDGE}/front?app=${me}`, { method: 'POST' }).catch(() => {});
}

export function turnBridge(on: boolean) {
  if (on) {
    if (asked) sessionStorage.removeItem(OFF);
    else storage.set(KEY, 'on');
    setBridgeState('waiting');
    connect();
    return;
  }
  if (asked) sessionStorage.setItem(OFF, 'yes');
  else storage.remove(KEY);
  clearTimeout(again);
  source?.close();
  source = null;
  setBridgeState('off');
}

export function bootBridge() {
  window.addEventListener('focus', front);
  if (asked && !sessionStorage.getItem(SHOWN)) {
    // So that it's plain from the start who works here, and where to turn it off.
    sessionStorage.setItem(SHOWN, 'yes');
    setClaudeOpen(true);
  }
  if (asked ? !sessionStorage.getItem(OFF) : storage.get(KEY) === 'on') turnBridge(true);
}
