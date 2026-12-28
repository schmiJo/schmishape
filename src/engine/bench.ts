import { Engine, EngineCrash } from './client';

/** An engine at work on a document. `again` puts a new one in its place, after a crash. */
export interface Place { engine: Engine; again: () => void }
interface Held extends Place { key: string | null; free: boolean; /** Last used for what someone waits for, so it's kept for the next of that. */ main: boolean; /** It's being broken off, and free in a moment. */ ending: boolean }
export interface Use {
  /**
   * Ends the job, and leaves the engine with what it had built where it can be broken off, as in the desktop app. Elsewhere
   * a new one takes its place.
   */
  signal?: AbortSignal;
  /** Nobody is waiting for it: it lets others go first, and stays out of the engine they go on with. */
  side?: boolean;
}

/**
 * A few engines beside the page's own, for building documents that aren't the open one. A document goes to the engine
 * that had it last if that's free, as the kernel then builds only what's different, and engines stay until it's let go.
 */
export class Bench {
  private places: Held[] = [];
  private waiting: { side: boolean; go: () => void }[] = [];
  private gone = false;
  /** Jobs at work in engines of their own, which count as well. */
  private guests = 0;
  constructor(private most: number) {}

  /** Runs `job` with an engine to itself. `key` says which document it is, whatever its values. */
  async use<T>(key: string, job: (p: Place) => Promise<T>, { signal, side = false }: Use = {}): Promise<T> {
    const place = await this.take(key, side, signal);
    const end = () => {
      if (place.engine.native) {
        place.ending = true;
        place.engine.setUnwanted(true);
      } else this.drop(place);
    };
    signal?.addEventListener('abort', end);
    try {
      return await job(place);
    } catch (e) {
      if (e instanceof EngineCrash && !this.gone && this.places.includes(place)) place.again();
      throw e;
    } finally {
      signal?.removeEventListener('abort', end);
      if (place.ending) place.engine.setUnwanted(false);
      place.ending = false;
      place.free = true;
      this.call();
    }
  }
  /** Runs a job that brings an engine of its own once there's room for one more at work, and leaves those here with what they have built. */
  async room<T>(job: () => Promise<T>, { signal, side = false }: Use = {}): Promise<T> {
    while (this.full()) await this.turn(side, signal);
    signal?.throwIfAborted();
    if (this.gone) throw new EngineCrash('Stopped');
    this.guests++;
    try {
      return await job();
    } finally {
      this.guests--;
      this.call();
    }
  }
  private full() { return !this.gone && this.places.filter((p) => !p.free).length + this.guests >= this.most; }
  private async turn(side: boolean, signal?: AbortSignal) {
    signal?.throwIfAborted();
    await new Promise<void>((go) => {
      this.waiting.push({ side, go });
      signal?.addEventListener('abort', () => go(), { once: true });
    });
  }
  /** Those that wait look again, first the ones someone is waiting for. */
  private call() {
    for (const w of this.waiting.splice(0).sort((a, b) => Number(a.side) - Number(b.side))) w.go();
  }
  private drop(place: Held) {
    this.places = this.places.filter((p) => p !== place);
    place.engine.dispose();
  }
  private async take(key: string, side: boolean, signal?: AbortSignal): Promise<Held> {
    for (;;) {
      signal?.throwIfAborted();
      if (this.gone) throw new EngineCrash('Stopped');
      const p = this.find(key, side);
      if (p) {
        Object.assign(p, { free: false, key, main: !side });
        return p;
      }
      await this.turn(side, signal);
    }
  }
  private find(key: string, side: boolean): Held | null {
    if (this.full()) return null;
    const free = this.places.filter((p) => p.free), same = free.find((x) => x.key === key), more = this.places.length < this.most;
    if (same) return same;
    if (!side) {
      // It's done in a moment, and has nearly all of it built.
      if (this.places.some((p) => p.key === key && p.ending)) return null;
      return more ? this.make() : free.find((p) => !p.main) ?? free[0] ?? null;
    }
    const open = free.filter((p) => !p.main), tab = key.split(' ')[0];
    return open.find((p) => p.key?.split(' ')[0] === tab) ?? (more ? this.make() : open[0] ?? (this.places.every((p) => p.main) ? free[0] : null) ?? null);
  }
  private make(): Held {
    const made: Held = { engine: new Engine(), key: null, free: true, main: false, ending: false, again: () => { made.engine.dispose(); made.engine = new Engine(); } };
    this.places.push(made);
    return made;
  }
  /** From now on no more than this at once. Those there are stay until it's let go. */
  limit(most: number) { this.most = Math.min(this.most, most); }
  /** Ends them at once. What was waiting for one comes back as a crash. */
  dispose() {
    this.gone = true;
    for (const p of this.places) p.engine.dispose();
    this.call();
  }
}
