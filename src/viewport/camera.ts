import { add, cross, dot, normalize, quatAxis, quatFromBasis, quatMul, quatNormalize, quatRotate, quatSlerp, scale, sub, lerp3, type Quat, type V3 } from './math';

export const VIEWS: Record<string, { right: V3; up: V3; back: V3 }> = {
  top: { right: [1, 0, 0], up: [0, 1, 0], back: [0, 0, 1] },
  bottom: { right: [1, 0, 0], up: [0, -1, 0], back: [0, 0, -1] },
  front: { right: [1, 0, 0], up: [0, 0, 1], back: [0, -1, 0] },
  back: { right: [-1, 0, 0], up: [0, 0, 1], back: [0, 1, 0] },
  right: { right: [0, 1, 0], up: [0, 0, 1], back: [1, 0, 0] },
  left: { right: [0, -1, 0], up: [0, 0, 1], back: [-1, 0, 0] },
};

function isoRotation(): Quat {
  const back = normalize([1, -1, 0.8]);
  const right = normalize(cross([0, 0, 1], back));
  return quatFromBasis(right, cross(back, right), back);
}

const reducedMotion = () => globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

/** A Z-up orthographic camera, which is what you want for measuring by eye. */
export class Camera {
  target: V3 = [0, 0, 0];
  rot: Quat = isoRotation();
  halfH = 70;
  width = 1;
  height = 1;
  sceneRadius = 100;
  /** How much of each side is under panels: left, top, right, bottom, in pixels. Fitting centres in what's left. */
  margins: () => [number, number, number, number] = () => [0, 0, 0, 0];
  private jumped = false;
  private anim: { t0: number; ms: number; from: { target: V3; rot: Quat; halfH: number }; to: { target: V3; rot: Quat; halfH: number } } | null = null;

  right = () => quatRotate(this.rot, [1, 0, 0]);
  up = () => quatRotate(this.rot, [0, 1, 0]);
  back = () => quatRotate(this.rot, [0, 0, 1]);
  get worldPerPixel() {
    return (this.halfH * 2) / this.height;
  }

  depthRange() {
    const d = Math.hypot(this.target[0], this.target[1], this.target[2]);
    return Math.max(10, 4 * this.sceneRadius + 2 * d, 4 * this.halfH);
  }

  viewProj(): Float32Array {
    const r = this.right(), u = this.up(), b = this.back();
    const ax = 1 / (this.halfH * (this.width / this.height)), ay = 1 / this.halfH, az = -1 / this.depthRange();
    const t = this.target;
    const tx = -dot(r, t), ty = -dot(u, t), tz = -dot(b, t);
    return new Float32Array([
      ax * r[0], ay * u[0], az * b[0], 0,
      ax * r[1], ay * u[1], az * b[1], 0,
      ax * r[2], ay * u[2], az * b[2], 0,
      ax * tx, ay * ty, az * tz, 1,
    ]);
  }

  /** What it's looking at, or will be when it gets to where it's going. */
  get goal(): { target: V3; rot: Quat; halfH: number } {
    const { target, rot, halfH } = this.anim?.to ?? this;
    return { target, rot, halfH };
  }

  /** World point to CSS pixels. */
  project(p: V3): [number, number] {
    const d = sub(p, this.target);
    const k = this.height / (this.halfH * 2);
    return [this.width / 2 + dot(d, this.right()) * k, this.height / 2 - dot(d, this.up()) * k];
  }

  /** Whether all of a box is in view, or will be when the camera gets to where it's going. */
  holds(min: V3, max: V3) {
    const { target, rot, halfH } = this.anim?.to ?? this;
    const right = quatRotate(rot, [1, 0, 0]), up = quatRotate(rot, [0, 1, 0]);
    const halfW = halfH * (this.width / this.height);
    return [0, 1, 2, 3, 4, 5, 6, 7].every((k) => {
      const d = sub([k & 1 ? max[0] : min[0], k & 2 ? max[1] : min[1], k & 4 ? max[2] : min[2]], target);
      return Math.abs(dot(d, right)) <= halfW && Math.abs(dot(d, up)) <= halfH;
    });
  }

  /** The world point under a pixel, on the plane through the target facing the camera. */
  unproject(sx: number, sy: number): V3 {
    const k = this.worldPerPixel;
    return add(add(this.target, scale(this.right(), (sx - this.width / 2) * k)), scale(this.up(), (this.height / 2 - sy) * k));
  }

  /** Where the ray through a pixel meets a plane. */
  onPlane(sx: number, sy: number, origin: V3, normal: V3): V3 | null {
    const p = this.unproject(sx, sy);
    const dir = scale(this.back(), -1);
    const d = dot(dir, normal);
    if (Math.abs(d) < 1e-9) return null;
    return add(p, scale(dir, dot(sub(origin, p), normal) / d));
  }

  /**
   * Rotates the way Onshape does: freely about the screen's axes, or with Z kept upright, and around a pivot that
   * stays exactly where it is on screen.
   */
  orbit(dx: number, dy: number, pivot: V3 = this.target, upright = false) {
    this.anim = null;
    const k = 0.0062;
    const d = sub(pivot, this.target);
    const sx = dot(d, this.right()), sy = dot(d, this.up()), sz = dot(d, this.back());
    this.rot = upright
      ? quatNormalize(quatMul(quatMul(quatAxis([0, 0, 1], -dx * k), this.rot), quatAxis([1, 0, 0], -dy * k)))
      : quatNormalize(quatMul(quatMul(this.rot, quatAxis([0, 1, 0], -dx * k)), quatAxis([1, 0, 0], -dy * k)));
    this.target = sub(pivot, add(add(scale(this.right(), sx), scale(this.up(), sy)), scale(this.back(), sz)));
  }

  pan(dx: number, dy: number) {
    this.anim = null;
    const k = this.worldPerPixel;
    this.target = add(add(this.target, scale(this.right(), -dx * k)), scale(this.up(), dy * k));
  }

  zoomAt(factor: number, sx: number, sy: number) {
    this.anim = null;
    const before = this.unproject(sx, sy);
    this.halfH = Math.min(1e6, Math.max(1e-3, this.halfH * factor));
    const after = this.unproject(sx, sy);
    this.target = add(this.target, sub(before, after));
  }

  animateTo(to: { target?: V3; rot?: Quat; halfH?: number }, ms = 320) {
    const goal = { target: to.target ?? this.target, rot: to.rot ?? this.rot, halfH: to.halfH ?? this.halfH };
    if (reducedMotion() || ms <= 0) {
      Object.assign(this, goal);
      this.anim = null;
      this.jumped = true;
      return;
    }
    this.anim = { t0: performance.now(), ms, from: { target: this.target, rot: this.rot, halfH: this.halfH }, to: goal };
  }

  /** Advances an animation. True while one is running. */
  tick(now: number): boolean {
    if (this.jumped) {
      this.jumped = false;
      return true;
    }
    if (!this.anim) return false;
    const a = this.anim;
    const x = Math.min(1, (now - a.t0) / a.ms);
    const t = 1 - (1 - x) ** 3;
    this.target = lerp3(a.from.target, a.to.target, t);
    this.rot = quatSlerp(a.from.rot, a.to.rot, t);
    this.halfH = a.from.halfH + (a.to.halfH - a.from.halfH) * t;
    if (x >= 1) this.anim = null;
    return true;
  }

  get moving() {
    return !!this.anim;
  }

  /** Where the view is heading, so quick clicks add up instead of fighting the animation. */
  goalRot(): Quat {
    return this.anim?.to.rot ?? this.rot;
  }

  rotFromBasis(right: V3, up: V3, back: V3): Quat {
    return quatFromBasis(right, up, back);
  }

  viewRot(name: string): Quat {
    if (name === 'iso') return isoRotation();
    const v = VIEWS[name];
    return quatFromBasis(v.right, v.up, v.back);
  }

  /** Runs something with the view set some other way, and puts it back just as it was, on its way somewhere or not. */
  aside(run: () => void) {
    const { target, rot, halfH, width, height, anim, jumped } = this;
    this.anim = null;
    try {
      run();
    } finally {
      Object.assign(this, { target, rot, halfH, width, height, anim, jumped });
    }
  }

  /** Fills the view with points, x, y and z one after the other, but for a narrow margin. */
  fitPoints(points: Float32Array, rot: Quat = this.rot) {
    const { axes, lo, hi } = this.spread([points], rot);
    this.rot = rot;
    this.target = axes.reduce<V3>((sum, a, k) => add(sum, scale(a, (lo[k] + hi[k]) / 2)), [0, 0, 0]);
    this.halfH = Math.max((hi[1] - lo[1]) / 2, (hi[0] - lo[0]) / 2 / (this.width / this.height), 1e-2) * 1.08;
  }

  /** Frames a box with a margin, in the part of the view no panel covers. */
  fitBox(min: V3, max: V3, ms = 320, rot?: Quat) {
    const q = rot ?? this.goalRot(), half = scale(sub(max, min), 0.5);
    const extent = (axis: V3) => Math.abs(axis[0]) * half[0] + Math.abs(axis[1]) * half[1] + Math.abs(axis[2]) * half[2];
    this.frame(scale(add(min, max), 0.5), extent(quatRotate(q, [1, 0, 0])), extent(quatRotate(q, [0, 1, 0])), 1.45, ms, q);
  }

  /** The same for points, x, y and z one after the other, by how they look from there: the box round something seen askew is mostly empty. */
  fitShape(points: ArrayLike<number>[], ms = 320, rot?: Quat) {
    const q = rot ?? this.goalRot(), { axes, lo, hi } = this.spread(points, q);
    if (!(lo[0] <= hi[0])) return;
    this.frame(axes.reduce<V3>((sum, a, k) => add(sum, scale(a, (lo[k] + hi[k]) / 2)), [0, 0, 0]), (hi[0] - lo[0]) / 2, (hi[1] - lo[1]) / 2, 1.12, ms, q);
  }

  /** How far points go to the right, up and towards you, seen some way. */
  spread(points: ArrayLike<number>[], q: Quat) {
    const axes = [quatRotate(q, [1, 0, 0]), quatRotate(q, [0, 1, 0]), quatRotate(q, [0, 0, 1])], lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (const list of points) {
      for (let k = 0; k < 3; k++) {
        const [x, y, z] = axes[k];
        for (let i = 0; i < list.length; i += 3) {
          const d = list[i] * x + list[i + 1] * y + list[i + 2] * z;
          if (d < lo[k]) lo[k] = d;
          if (d > hi[k]) hi[k] = d;
        }
      }
    }
    return { axes, lo, hi };
  }

  private frame(middle: V3, wide: number, high: number, room: number, ms: number, rot: Quat) {
    const r = quatRotate(rot, [1, 0, 0]), u = quatRotate(rot, [0, 1, 0]);
    let [left, top, right, bottom] = this.margins();
    if (this.width - left - right < 120 || this.height - top - bottom < 120) left = top = right = bottom = 0;
    const w = this.width - left - right, h = Math.max(1, this.height - top - bottom);
    const halfH = Math.max(high, wide / (w / h), 1) * room * (this.height / h);
    const k = (halfH * 2) / this.height;
    this.animateTo({ target: add(add(middle, scale(r, ((right - left) / 2) * k)), scale(u, ((top - bottom) / 2) * k)), halfH, rot }, ms);
  }
}
