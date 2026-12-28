import { kernelModule, type MeshData } from '../engine/client';
import { nativePort } from '../engine/place';
import type { V3 } from '../viewport/math';

/** A part in a tab: how often it's there, and its size in its own Part Studio's directions. */
export interface ShownPart { name: string; count: number; size: V3; color?: string; /** Its size is its mesh's, which for a round part is a little less. */ about?: boolean }
/** What a tab shows. */
export type Shown =
  | { kind: 'model'; mesh: MeshData; colors: [number, V3][]; parts: ShownPart[]; notes: string[]; /** Why a feature in it can't be built, as the kernel says it. */ failed?: string; /** How large all of it is, `about` if only the mesh of some part tells. */ size: V3 | null; about: boolean }
  | { kind: 'sheet'; svg: string; width: number; height: number; scale: string };

export interface Start { entries: Record<string, string>; blobs: Record<string, string>; /** Null when it runs in a program of the desktop app. */ kernel: WebAssembly.Module | null }
export interface Ask { id: number; tab: string }
export type Answer = { id: number; said: string } | { id: number; shown: Shown } | { id: number; error: string };

/** It was ended, by choosing another document or closing the list. */
export class Ended extends Error {}
export class TookTooLong extends Error {}

/**
 * A document that isn't open, worked out in a frame of its own: see apart.ts. Taking the frame away ends whatever goes
 * on in it, its engines too, wherever they are.
 */
export class Apart {
  private frame = document.createElement('iframe');
  private channel = new MessageChannel();
  private waiting = new Map<number, { done: (s: Shown) => void; fail: (e: Error) => void; say?: (what: string) => void }>();
  private next = 1;
  gone = false;

  constructor(entries: Record<string, string>, blobs: Record<string, string>) {
    const { frame, channel } = this;
    frame.className = 'documents-apart';
    frame.tabIndex = -1;
    frame.setAttribute('aria-hidden', 'true');
    channel.port1.onmessage = ({ data }: MessageEvent<Answer>) => {
      const w = this.waiting.get(data.id);
      if (!w) return;
      if ('said' in data) return w.say?.(data.said);
      this.waiting.delete(data.id);
      if ('shown' in data) w.done(data.shown);
      else w.fail(new Error(data.error));
    };
    const failed = (e: Error) => this.end(e);
    frame.addEventListener('load', () => {
      (nativePort() ? Promise.resolve(null) : kernelModule()).then((kernel) => { if (!this.gone) frame.contentWindow!.postMessage({ entries, blobs, kernel } satisfies Start, location.origin, [channel.port2]); }).catch(failed);
    }, { once: true });
    frame.src = new URL('apart.html', document.baseURI).href;
    document.body.append(frame);
  }

  /** What a tab shows. It's given up after so many milliseconds, and the frame with it. */
  show(tab: string, most: number, say?: (what: string) => void): Promise<Shown> {
    if (this.gone) return Promise.reject(new Ended());
    return new Promise<Shown>((done, fail) => {
      const id = this.next++, late = setTimeout(() => this.end(new TookTooLong(`It took longer than ${Math.round(most / 1000)} s to build, so the preview was given up. Open it to see it.`)), most);
      this.waiting.set(id, { done: (s) => { clearTimeout(late); done(s); }, fail: (e) => { clearTimeout(late); fail(e); }, say });
      this.channel.port1.postMessage({ id, tab } satisfies Ask);
    });
  }

  end(why: Error = new Ended()) {
    if (this.gone) return;
    this.gone = true;
    this.frame.remove();
    this.channel.port1.close();
    for (const w of this.waiting.values()) w.fail(why);
    this.waiting.clear();
  }
}
