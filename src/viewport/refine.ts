import { engine, EngineCrash, holding, type FineMesh } from '../engine/client';
import { activeDef } from '../features/dialog';
import { previewOpen } from '../preview/store';
import { mesh, opens } from '../store/doc';
import { hiddenParts } from '../store/ui';
import { chordOf, levelFor, offIn, roughOf, spansOf, trianglesAt, type Rough } from './fine';
import type { Renderer } from './renderer';

/** How long the view has to stand still, in ms. */
const REST = 150;
/** How much of a pixel of the screen a mesh may be off by. */
const OFF = 0.5;
/** The finest there is, 0.000015 mm: past that a mesh's numbers, of seven digits, are what shows. */
const FINEST = 8;
/** The most triangles one body gets, all of them together, and those of bodies that aren't in the model any more. */
const MOST = 150_000, ALL = 1_200_000, OLD = 300_000;
/** What one body may take of the engine's time, in ms, as anything asked of it meanwhile has to wait. */
const PATIENT = 250;
/** Twice the triangles take more than three times as long. */
const GROWS = 1.7;
/** How long the page works out what's off in one go. */
const SLICE = 6;

/**
 * Gets finer meshes of what's in view when that has come to rest and shows its corners, one body after another. Nothing is
 * asked of the engine while it's at work, a button is held down, or a dialog or a preview is open. Zooming out keeps what
 * there is, so it's there at once for zooming back in. In an assembly the parts come from elsewhere, and stay as they are.
 */
export class Refiner {
  private timer: ReturnType<typeof setTimeout> | undefined;
  private seen = '';
  private asking = false;
  private over = false;
  /** One that came while something else was going on, to be shown once that's over. */
  private came: { shape: string; level: number; data: FineMesh } | null = null;
  /** The level that was more than a body could have, as the engine couldn't or it came out too large. */
  private refused = new Map<string, number>();
  private roughs = new Map<string, Rough>();
  private of: unknown = null;
  /** When each was last in view, in passes. */
  private used = new Map<string, number>();
  private passes = 0;
  /** What an engine took for a thousand triangles, in ms, as it went so far. More take more each. A native one starts out faster. */
  private pace = { native: 0.45, wasm: 1.2 };
  /** What a body really took, beside how many triangles it was thought to need. */
  private went = new Map<string, { thought: number; triangles: number; ms: number }>();
  /** Said to tests: how many were asked for, how many triangles there are, and whether there's nothing more to do for this view. */
  asked = 0;
  settled = true;

  constructor(private renderer: Renderer) {}

  get triangles() {
    let n = 0;
    for (const f of this.renderer.fine.values()) n += f.data.indices.length / 3;
    return n;
  }

  /** The view was drawn, maybe from somewhere else than before. */
  drawn() {
    const c = this.renderer.camera, now = `${c.target} ${c.rot} ${c.halfH} ${c.width} ${c.height} ${this.renderer.dpr}`;
    if (now === this.seen) return;
    this.seen = now;
    this.look();
  }

  /** Something changed that it goes by. */
  look(ms = REST) {
    this.settled = false;
    clearTimeout(this.timer);
    if (!this.over) this.timer = setTimeout(() => this.pass(), ms);
  }

  dispose() {
    this.over = true;
    clearTimeout(this.timer);
  }

  private pass() {
    const r = this.renderer, m = mesh();
    if (this.of !== m) {
      this.of = m;
      const now = new Set(m?.parts.map((p) => p.shape));
      this.roughs.clear();
      if (this.came && !now.has(this.came.shape)) this.came = null;
      this.makeRoom(ALL, now);
      for (const kept of [this.refused, this.went]) for (const s of kept.keys()) if (!now.has(s)) kept.delete(s);
    }
    // Opening or closing either is looked at anew.
    if (!m?.indices.length || activeDef() || previewOpen()) { this.settled = true; return; }
    // Its answer is what goes on.
    if (this.asking) return;
    if (holding() || opens() || engine.busy || r.camera.moving) return this.look();
    if (this.came) {
      const { shape, data, level } = this.came;
      this.came = null;
      r.setFine(shape, data, level);
      this.used.set(shape, this.passes);
    }
    const c = r.camera, off = (OFF * c.worldPerPixel) / r.dpr;
    // The engine makes a mesh as fine as the model's size asks for, so from far enough away there's nothing to look for.
    const size = Math.hypot(m.max[0] - m.min[0], m.max[1] - m.min[1], m.max[2] - m.min[2]);
    const spans = off < 1e-3 * size + 2e-4 && m.parts.some((p) => p.shape?.startsWith(`${engine.id}.`)) ? spansOf(m) : null;
    if (!spans) { this.settled = true; return; }
    this.passes++;
    const right = c.right(), up = c.up(), halfH = c.halfH, halfW = (halfH * c.width) / c.height;
    const hidden = hiddenParts(), until = performance.now() + SLICE;
    const wanted: { shape: string; level: number; triangles: number; off: number }[] = [], inView = new Set<string>();
    for (let i = 0; i < m.parts.length; i++) {
      const { shape } = m.parts[i];
      if (!shape || hidden.has(i) || !shape.startsWith(`${engine.id}.`)) continue;
      let rough = this.roughs.get(shape);
      if (!rough) {
        if (performance.now() > until) return this.look(0);
        this.roughs.set(shape, (rough = roughOf(m, spans[i])));
      }
      const has = r.fine.get(shape);
      if (rough.most <= off) continue;
      const by = offIn(rough, c.target, right, up, halfW, halfH);
      if (!by) continue;
      inView.add(shape);
      this.used.set(shape, this.passes);
      const now = has ? Math.min(by, chordOf(has.level)) : by;
      if (now <= off) continue;
      // As fine as the view shows, or else as it can be had.
      const least = Math.max(has ? has.level + 1 : 0, levelFor(now * 0.7));
      let level = Math.min(levelFor(off), FINEST, (this.refused.get(shape) ?? Infinity) - 1);
      let need = { triangles: 0, ms: 0 };
      while (level >= least && ((need = this.needs(shape, trianglesAt(rough, chordOf(level)))).triangles > MOST || need.ms > PATIENT)) level--;
      if (level >= least) wanted.push({ shape, level, triangles: need.triangles, off: now });
    }
    // What's farthest off first, and copies of a part one after another, which the engine makes only once.
    wanted.sort((a, b) => b.off - a.off || a.level - b.level);
    for (const w of wanted) {
      if (!this.makeRoom(ALL - w.triangles, new Set(m.parts.map((p) => p.shape)), inView)) continue;
      return void this.ask(w.shape, w.level);
    }
    this.settled = true;
  }

  /** How many triangles a body will have where it's thought to need so many, and how long they'll take. */
  private needs(shape: string, thought: number) {
    const w = this.went.get(shape);
    if (w) return { triangles: (w.triangles * thought) / w.thought, ms: w.ms * (thought / w.thought) ** GROWS };
    return { triangles: thought, ms: this.pace[engine.native ? 'native' : 'wasm'] * (thought / 1000) ** GROWS };
  }

  private async ask(shape: string, level: number) {
    const from = engine;
    this.asking = true;
    this.asked++;
    let got: Awaited<ReturnType<typeof from.finer>>;
    try {
      got = await from.finer(shape, level);
    } catch (e) {
      // The kernel is gone, and that's told and put right as ever. If this was why, it isn't tried again on this visit.
      if (!(e instanceof EngineCrash && e.message === 'Stopped')) this.dispose();
      got = 'gone';
    }
    this.asking = false;
    if (typeof got === 'string') this.refused.set(shape, got === 'gone' ? -Infinity : level);
    else {
      const triangles = got.mesh.indices.length / 3, { ms } = got, rough = this.roughs.get(shape), side = from.native ? 'native' : 'wasm';
      if (rough) this.went.set(shape, { thought: trianglesAt(rough, chordOf(level)), triangles, ms });
      // The small ones say little.
      if (triangles > 5000) this.pace[side] = (this.pace[side] + ms / (triangles / 1000) ** GROWS) / 2;
      if (triangles > 2 * MOST) this.refused.set(shape, level);
      else this.came = { shape, level, data: got.mesh };
    }
    this.look(0);
  }

  /** Lets go of finer meshes until there are no more triangles than this: those of bodies that are gone first, and never one in view. */
  private makeRoom(most: number, here: Set<string | undefined>, inView: Set<string> = here as Set<string>) {
    const { fine } = this.renderer, size = (s: string) => fine.get(s)!.data.indices.length / 3;
    const by = [...fine.keys()].sort((a, b) => (this.used.get(a) ?? 0) - (this.used.get(b) ?? 0));
    let all = this.triangles, old = 0;
    const gone = by.filter((s) => !here.has(s));
    for (const s of gone) old += size(s);
    for (const s of [...gone, ...by.filter((s) => here.has(s) && !inView.has(s))]) {
      if (all <= most && (here.has(s) || old <= OLD)) continue;
      all -= size(s);
      if (!here.has(s)) old -= size(s);
      this.renderer.setFine(s, null);
      this.used.delete(s);
    }
    return all <= most;
  }
}
