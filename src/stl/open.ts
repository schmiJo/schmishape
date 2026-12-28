/** One STL file being opened, in a worker of its own that goes with it. */
import type { Look, Made } from './prepare';
import type { Ask } from './worker';

export class StlFile {
  private worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
  private failed: ((e: Error) => void) | null = null;

  private ask<T>(what: Ask, hand: Transferable[] = []): Promise<T> {
    return new Promise((done, failed) => {
      this.failed = failed;
      this.worker.onmessage = ({ data }) => { this.failed = null; if (data.error) failed(new Error(data.error)); else done(data.result); };
      this.worker.onerror = (e) => { e.preventDefault(); failed(new Error('There isn’t enough memory for a mesh this large.')); };
      this.worker.postMessage(what, hand);
    });
  }
  look = (bytes: Uint8Array) => this.ask<Look>({ do: 'look', bytes }, [bytes.buffer as ArrayBuffer]);
  put = (scale: number) => this.ask<{ faces: number; size: number }>({ do: 'put', scale });
  simpler = (most: number | null) => this.ask<{ faces: number; off?: number } | null>({ do: 'simpler', most });
  write = (name: string) => this.ask<Made>({ do: 'write', name });
  /** Ends it, whatever it's doing. What it was asked for fails. */
  end() {
    this.worker.terminate();
    this.failed?.(new Error('stopped'));
    this.failed = null;
  }
}
