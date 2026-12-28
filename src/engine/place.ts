import { createSignal } from 'solid-js';
import { desktop } from '../desktop';

/** What an engine's worker says, whether the kernel is in it or a program of the desktop app. */
export type Reply =
  | { ready: true }
  | { failed: string }
  | { progress: string }
  | { id: number; ok: true; result: unknown }
  | { id: number; ok: false; crash: string }
  /** There's no such program to be had, and why. `slow` if there is one, but the computer was too busy to start it. */
  | { unavailable: string; slow?: boolean }
  /** The program is gone, with its document, while nothing was asked of it, or for good. */
  | { lost: string };

/** Which build of the engine this page has, which is how it knows the program that belongs to it. */
declare const __ENGINE__: string;
export const ENGINE_BUILD = __ENGINE__;

type AskPort = () => Promise<MessagePort>;
/** A document's preview is in a frame, which gets its ports from the page. */
const given: AskPort | null = (globalThis as any).schmishapeKernelPort ?? null;

let next = 1;
const fromApp: AskPort = () => new Promise((resolve, reject) => {
  const key = `${Date.now()}-${next++}`;
  const hear = (e: MessageEvent) => {
    if (e.source !== window || e.data?.schmishapeKernel !== key) return;
    window.removeEventListener('message', hear);
    resolve(e.ports[0]);
  };
  window.addEventListener('message', hear);
  desktop!.kernel!(key).catch((e) => {
    window.removeEventListener('message', hear);
    reject(new Error((e as Error).message.replace(/^Error invoking remote method '[^']*': (\w*Error: )?/, '')));
  });
});
/** Asks for a native kernel's port, or null in a browser, and in an app from before it had one. */
const ask = given ?? (desktop?.kernel ? fromApp : null);
// For the frames of src/documents/apart.ts.
if (ask) (globalThis as any).schmishapeKernelPort = ask;

/** Whether this is an app that can have one. */
export const mayBeNative = ask !== null;

/** Why the kernel runs in WebAssembly though there could be a native one, or null. */
const [notNative, setNotNative] = createSignal<string | null>(null);
export { notNative };
let slow = false;
/** One that can't be had isn't tried again before the page is loaded anew, unless it was only `tooSlow`: see store/kernel.ts. */
export function giveUpNative(why: string, tooSlow: boolean) {
  slow = tooSlow;
  setNotNative(why);
}
/** Whether it's worth trying again. */
export const mayComeBack = () => notNative() === null || slow;
/** It's there after all, for every engine from now on. */
export const nativeIsBack = () => { setNotNative(null); };
/** Whether the engine in use is one in WebAssembly. */
export const [inWasm, setInWasm] = createSignal(false);
/** A port for trying whether it can be had again. */
export const portToTry = ask;
/** How a new engine gets its native kernel, or null if it runs in WebAssembly. */
export const nativePort = () => (notNative() === null ? ask : null);
