// The frame a document is previewed in. It runs the app's own code on another document, with a storage of its own that
// only lasts as long as the frame: nothing done here can reach the open document, or anything else that's kept. So this
// comes before all of the app's code, and imports none of it but by `import()`, which waits.
import type { Answer, Ask, Start } from './frame';

const kept = new Map<string, string>();
const memory: Storage = {
  get length() { return kept.size; },
  key: (i) => [...kept.keys()][i] ?? null,
  getItem: (k) => kept.get(k) ?? null,
  setItem: (k, v) => { kept.set(k, String(v)); },
  removeItem: (k) => { kept.delete(k); },
  clear: () => kept.clear(),
};
for (const [name, value] of [['localStorage', memory], ['sessionStorage', memory], ['indexedDB', undefined], ['caches', undefined]] as const) Object.defineProperty(window, name, { value });

window.addEventListener('message', (e: MessageEvent<Start>) => {
  const [port] = e.ports;
  if (e.source !== window.parent || !port) return;
  const { entries, blobs, kernel } = e.data;
  // If any of these is still the browser's own, nothing may run here.
  const apart = window.localStorage === memory && window.sessionStorage === memory && window.indexedDB === undefined;
  if (apart) for (const [k, v] of Object.entries(entries)) memory.setItem(k, v);
  if (kernel) (globalThis as any).schmishapeKernel = Promise.resolve(kernel);
  // Only the page can ask the desktop app for kernels. One of these is as empty as any new one.
  // Handed on within the frame it's the frame's own, and ends with it.
  else (globalThis as any).schmishapeKernelPort = async () => {
    const theirs: MessagePort = await (window.parent as any).schmishapeKernelPort(), own = new MessageChannel();
    return new Promise<MessagePort>((done) => {
      own.port2.onmessage = (e) => { done(e.ports[0]); own.port2.close(); };
      own.port1.postMessage(null, [theirs]);
    });
  };
  const ready = apart ? import('./inside').then(async (x) => { await x.start(blobs); return x; }) : Promise.reject(new Error('This browser can’t keep a preview apart from the open document.'));
  ready.catch(() => {});
  port.onmessage = async ({ data: { id, tab } }: MessageEvent<Ask>) => {
    let answer: Answer, transfer: Transferable[] = [];
    try {
      const { show } = await ready;
      const shown = await show(tab, (said) => port.postMessage({ id, said } satisfies Answer));
      answer = { id, shown };
      if (shown.kind === 'model') transfer = [shown.mesh.positions, shown.mesh.normals, shown.mesh.faceIds, shown.mesh.indices, shown.mesh.segments, shown.mesh.segmentIds].map((a) => a.buffer as ArrayBuffer);
    } catch (x) {
      answer = { id, error: (x as Error).message };
    }
    port.postMessage(answer, transfer);
  };
}, { once: true });
