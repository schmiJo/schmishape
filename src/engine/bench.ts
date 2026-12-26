import { Engine, EngineCrash } from './client';

/** An engine at work on a document. `again` puts a new one in its place, after a crash. */
export interface Place { engine: Engine; again: () => void }

/**
 * A few engines beside the page's own, for building documents that aren't the open one. A document goes to the engine
 * that had it last if that's free, as the kernel then builds only what's different, and engines stay until it's let go.
 */
export class Bench {
  private places: (Place & { key: string | null; free: boolean })[] = [];
  private waiting: { key: string; go: () => void }[] = [];
  private gone = false;
  constructor(private most: number) {}

  /** Runs `job` with an engine to itself. `key` says which document it is, whatever its values. */
  async use<T>(key: string, job: (p: Place) => Promise<T>): Promise<T> {
    const place = await this.take(key);
    try {
      return await job(place);
    } catch (e) {
      if (e instanceof EngineCrash && !this.gone) place.again();
      throw e;
    } finally {
      place.free = true;
      place.key = key;
      const next = this.waiting.findIndex((w) => w.key === key), [w] = this.waiting.splice(Math.max(0, next), 1);
      w?.go();
    }
  }
  private async take(key: string) {
    for (;;) {
      if (this.gone) throw new EngineCrash('Stopped');
      const free = this.places.filter((p) => p.free);
      let p = free.find((x) => x.key === key);
      if (!p && this.places.length < this.most) {
        const made: (typeof this.places)[number] = { engine: new Engine(), key: null, free: true, again: () => { made.engine.dispose(); made.engine = new Engine(); } };
        this.places.push(made);
        p = made;
      }
      p ??= free[0];
      if (p) {
        p.free = false;
        return p;
      }
      await new Promise<void>((go) => this.waiting.push({ key, go }));
    }
  }
  /** Ends them at once. What was waiting for one comes back as a crash. */
  dispose() {
    this.gone = true;
    for (const p of this.places) p.engine.dispose();
    for (const w of this.waiting.splice(0)) w.go();
  }
}
