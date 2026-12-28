// The pictures behind a sketch, to draw over. They're no part of the sketch the kernel solves: where each lies is kept
// with the sketch's links in the app's own data, and its pixels apart, by their hash. Nothing snaps to one, and one is
// only taken hold of while the Picture tool is out.
import { createSignal } from 'solid-js';
import { toast } from '../store/ui';
import type { V2 } from './geometry';
import type { SketchPicture } from './links';
import { keepPicture } from './picture-file';
import type { SketchSession } from './session';

/** A place in a picture, in its pixels from its middle, with y up. */
type Spot = V2;
export const placeIn = (p: SketchPicture, [x, y]: Spot): V2 => {
  const c = Math.cos((p.angle * Math.PI) / 180) * p.scale, s = Math.sin((p.angle * Math.PI) / 180) * p.scale;
  return [p.at[0] + c * x - s * y, p.at[1] + s * x + c * y];
};
const spotAt = (p: SketchPicture, q: V2): Spot => {
  const c = Math.cos((p.angle * Math.PI) / 180) / p.scale, s = Math.sin((p.angle * Math.PI) / 180) / p.scale, dx = q[0] - p.at[0], dy = q[1] - p.at[1];
  return [c * dx + s * dy, -s * dx + c * dy];
};
/** Its corners: bottom left, bottom right, top right, top left. */
export const cornersOf = (p: SketchPicture): V2[] => ([[-1, -1], [1, -1], [1, 1], [-1, 1]] as V2[]).map(([x, y]) => placeIn(p, [(x * p.w) / 2, (y * p.h) / 2]));
/** An angle from above -180 up to 180. */
const turn = (deg: number) => { const a = ((deg % 360) + 360) % 360; return a > 180 ? a - 360 : a; };

const HANDLE = 9;
/** How far over its top edge a picture is turned by, in pixels on screen. */
const KNOB = 26;
/** No smaller than this on screen, or there's nothing left to take hold of. */
const LEAST = 12;

type Hold = { id: string; press: [number, number]; from: V2; was: SketchPicture; how: 'move' | 'turn' | number; moved: boolean };

export class PictureTool {
  /** Which one the tool is at. */
  readonly chosen = createSignal<string | null>(null);
  /** Two places a known distance apart, while they're being clicked. */
  readonly scaling = createSignal<Spot[] | null>(null);
  readonly reading = createSignal(false);
  private readonly count = createSignal(0);
  private hold: Hold | null = null;
  /** The sketch as it was before a slider was taken hold of. */
  private sliding: string | null = null;
  over: Hold['how'] | null = null;

  constructor(private s: SketchSession) {}

  list(): SketchPicture[] {
    this.count[0]();
    return this.s.links.pictures;
  }
  current = () => this.list().find((p) => p.id === this.chosen[0]());
  /** Told by the sketch when it goes a step back or forward, too. */
  changed() {
    this.count[1]((n) => n + 1);
    if (!this.s.links.pictures.some((p) => p.id === this.chosen[0]())) { this.chosen[1](null); this.scaling[1](null); }
    this.s.redraw();
  }
  private put(p: SketchPicture) {
    this.s.links.pictures = this.s.links.pictures.map((x) => (x.id === p.id ? p : x));
    this.changed();
  }
  /** One step to undo. */
  set(patch: Partial<SketchPicture>, id = this.chosen[0]()) {
    const p = this.s.links.pictures.find((x) => x.id === id);
    if (!p) return;
    this.s.remember(this.s.snapshot());
    this.put({ ...p, ...patch });
  }

  /** The tool was taken up. Without a picture there's nothing to do but choose one. */
  begin() {
    this.scaling[1](null);
    const list = this.s.links.pictures;
    if (!list.some((p) => p.id === this.chosen[0]())) this.chosen[1](list[list.length - 1]?.id ?? null);
    if (!list.length && !this.reading[0]()) void this.choose();
  }
  /** It was put away. */
  end() {
    this.hold = this.over = null;
    this.scaling[1](null);
  }
  /** Asks for a file. */
  async choose() {
    const { pickPicture } = await import('../files');
    const f = await pickPicture();
    if (f) await this.add(f);
    else if (!this.s.links.pictures.length && this.s.tool[0]() === 'picture') this.s.setTool('select');
  }

  /** Puts a picture in, over most of the view, or where it was dropped. */
  async add(f: File, at?: [number, number]) {
    if (this.reading[0]()) return;
    this.reading[1](true);
    const cam = this.s.camera, middle = this.s.local(...(at ?? [cam.width / 2, cam.height / 2]));
    const name = f.name.replace(/\.[^.]+$/, '').slice(0, 80) || 'Picture';
    try {
      const { hash, w, h } = await keepPicture(f);
      this.s.remember(this.s.snapshot());
      const id = `p${[...crypto.getRandomValues(new Uint8Array(4))].map((b) => b.toString(16).padStart(2, '0')).join('')}`;
      const scale = Math.min((cam.width * 0.6) / w, (cam.height * 0.6) / h) * cam.worldPerPixel;
      this.s.links.pictures = [...this.s.links.pictures, { id, name, picture_sha256: hash, w, h, at: middle, angle: 0, scale, opacity: 0.5 }];
      this.s.setTool('picture');
      this.chosen[1](id);
      this.changed();
    } catch (e) {
      toast(`${f.name} couldn’t be put in. ${(e as Error).message}`, 'error');
      if (!this.s.links.pictures.length && this.s.tool[0]() === 'picture') this.s.setTool('select');
    } finally {
      this.reading[1](false);
    }
  }
  remove(id = this.chosen[0]()) {
    if (!this.s.links.pictures.some((p) => p.id === id)) return;
    this.s.remember(this.s.snapshot());
    this.s.links.pictures = this.s.links.pictures.filter((p) => p.id !== id);
    this.changed();
  }

  /** While a slider moves it's all one step. */
  slide(patch: Partial<SketchPicture>) {
    const p = this.current();
    if (!p) return;
    this.sliding ??= this.s.snapshot();
    this.put({ ...p, ...patch });
  }
  slid() {
    if (this.sliding !== null) this.s.remember(this.sliding);
    this.sliding = null;
  }

  startScale() {
    this.scaling[1](this.scaling[0]() ? null : []);
    this.s.redraw();
  }
  /** How far apart the two places are now. */
  span(): number | null {
    const p = this.current(), at = this.scaling[0]();
    return p && at?.length === 2 ? Math.hypot(at[1][0] - at[0][0], at[1][1] - at[0][1]) * p.scale : null;
  }
  /** Makes the two places this far apart. The first one stays where it is. */
  scaleTo(length: number) {
    const p = this.current(), at = this.scaling[0](), now = this.span();
    if (!p || !at || !now || !(length > 0) || !Number.isFinite(length)) return false;
    const keep = placeIn(p, at[0]), next = { ...p, scale: (p.scale * length) / now }, off = placeIn({ ...next, at: [0, 0] }, at[0]);
    this.scaling[1](null);
    this.set({ scale: next.scale, at: [keep[0] - off[0], keep[1] - off[1]] });
    return true;
  }
  /** Leaves setting the scale. False if it wasn't on. */
  stop() {
    if (!this.scaling[0]()) return false;
    this.scaling[1](null);
    this.s.redraw();
    return true;
  }

  /** Where a picture is taken hold of to turn it, on screen, and the middle of its edge there. */
  knob(p: SketchPicture): { at: [number, number]; from: [number, number] } {
    const [mx, my] = this.s.screen(p.at), from = this.s.screen(placeIn(p, [0, p.h / 2])), d = Math.hypot(from[0] - mx, from[1] - my) || 1;
    return { from, at: [from[0] + ((from[0] - mx) / d) * KNOB, from[1] + ((from[1] - my) / d) * KNOB] };
  }
  private holdAt(sx: number, sy: number): { p: SketchPicture; how: Hold['how'] } | null {
    const near = ([x, y]: [number, number]) => Math.hypot(x - sx, y - sy) <= HANDLE, p = this.current();
    if (p && !p.hidden) {
      if (near(this.knob(p).at)) return { p, how: 'turn' };
      const corner = cornersOf(p).findIndex((c) => near(this.s.screen(c)));
      if (corner >= 0) return { p, how: corner };
    }
    const q = this.s.local(sx, sy), on = (x: SketchPicture) => { const [u, v] = spotAt(x, q); return !x.hidden && Math.abs(u) <= x.w / 2 && Math.abs(v) <= x.h / 2; };
    // The one it's at stays the one, also under another.
    const hit = p && on(p) ? p : [...this.s.links.pictures].reverse().find(on);
    return hit ? { p: hit, how: 'move' } : null;
  }

  down(sx: number, sy: number) {
    const marks = this.scaling[0](), now = this.current();
    if (marks && now) {
      const q = spotAt(now, this.s.local(sx, sy)), first = marks.length === 1 ? this.s.screen(placeIn(now, marks[0])) : null;
      // A second click on the first place says nothing about the size.
      if (first && Math.hypot(first[0] - sx, first[1] - sy) < 5) return;
      this.scaling[1](marks.length === 1 ? [marks[0], q] : [q]);
      return;
    }
    const h = this.holdAt(sx, sy);
    this.chosen[1](h?.p.id ?? null);
    if (h) this.hold = { id: h.p.id, press: [sx, sy], from: this.s.local(sx, sy), was: { ...h.p }, how: h.how, moved: false };
  }
  move(sx: number, sy: number) {
    const h = this.hold;
    if (!h) { this.over = this.scaling[0]() ? null : this.holdAt(sx, sy)?.how ?? null; return; }
    // A hand that shakes a little on a click doesn't move what it clicks.
    if (!h.moved && Math.hypot(sx - h.press[0], sy - h.press[1]) <= 3) return;
    if (!this.s.links.pictures.some((p) => p.id === h.id)) { this.hold = null; return; }
    if (!h.moved) this.s.remember(this.s.snapshot());
    h.moved = true;
    const { was, from } = h, q = this.s.local(sx, sy), to = (p: V2, c: V2) => Math.atan2(p[1] - c[1], p[0] - c[0]);
    if (h.how === 'move') return this.put({ ...was, at: [was.at[0] + q[0] - from[0], was.at[1] + q[1] - from[1]] });
    if (h.how === 'turn') return this.put({ ...was, angle: turn(was.angle + ((to(q, was.at) - to(from, was.at)) * 180) / Math.PI) });
    // By a corner, the one across from it stays.
    const all = cornersOf(was), mine = all[h.how], across = all[(h.how + 2) % 4], way: V2 = [mine[0] - across[0], mine[1] - across[1]], long = Math.hypot(...way);
    const along = ((mine[0] + q[0] - from[0] - across[0]) * way[0] + (mine[1] + q[1] - from[1] - across[1]) * way[1]) / long;
    const k = Math.max(along, LEAST * this.s.camera.worldPerPixel) / long;
    this.put({ ...was, scale: was.scale * k, at: [across[0] + (way[0] * k) / 2, across[1] + (way[1] * k) / 2] });
  }
  up() {
    this.hold = null;
  }
}
