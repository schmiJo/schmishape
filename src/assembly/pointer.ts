import { chainsOf, mouthOf, stretches, type Mouth } from '../standard/site';
import { view } from '../viewport/instance';
import { add, cross, dot, normalize, quatRotate, scale, sub, type Quat, type V3 } from '../viewport/math';
import type { InstanceData } from './model';
import type { PartMesh } from './parts';
import { apply, type Pose } from './solver';
import { standing, standingOf } from './store';

// What's under the pointer in an assembly, past what the view tells of it.

const cam = () => view.renderer!.camera;

/**
 * The spot of a part that's seen under the pointer, in the part's own coordinates. It's what's taken hold of, so it's what
 * has to stay under the pointer when the part turns. Beside the faces, on an edge's line, it's as deep as the nearest corner.
 */
export function underPointer(part: PartMesh, pose: Pose, x: number, y: number): V3 {

  const [qx, qy, qz, w] = pose.q, back: Quat = [-qx, -qy, -qz, w], cut = view.renderer!.section;
  const o = quatRotate(back, sub(cam().unproject(x, y), pose.p)), toward = quatRotate(back, cam().back());
  const u = normalize(cross(Math.abs(toward[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0], toward)), v = cross(toward, u);
  const { positions: p, indices } = part, n = p.length / 3, flat = new Float64Array(n * 3);
  let corner = 0, least = Infinity;
  for (let i = 0; i < n; i++) {
    const at: V3 = [p[i * 3] - o[0], p[i * 3 + 1] - o[1], p[i * 3 + 2] - o[2]], a = dot(at, u), b = dot(at, v);
    flat[i * 3] = a; flat[i * 3 + 1] = b; flat[i * 3 + 2] = dot(at, toward);
    if (a * a + b * b < least) { least = a * a + b * b; corner = i; }
  }
  let best = -Infinity;
  for (let t = 0; t < indices.length; t += 3) {
    const i = indices[t] * 3, j = indices[t + 1] * 3, k = indices[t + 2] * 3;
    const a = flat[j] * flat[k + 1] - flat[k] * flat[j + 1], b = flat[k] * flat[i + 1] - flat[i] * flat[k + 1], c = flat[i] * flat[j + 1] - flat[j] * flat[i + 1], all = a + b + c;
    if (Math.abs(all) < 1e-12 || (a < 0 || b < 0 || c < 0) && (a > 0 || b > 0 || c > 0)) continue;
    const depth = (a * flat[i + 2] + b * flat[j + 2] + c * flat[k + 2]) / all;
    if (depth <= best) continue;
    // What a section view takes away isn't what was grabbed.
    if (cut && dot(apply(pose, add(o, scale(toward, depth))), cut.normal) > cut.offset) continue;
    best = depth;
  }
  return add(o, scale(toward, Number.isFinite(best) ? best : flat[corner * 3 + 2]));
}

/** A hole whose mouth the pointer is in: where its middle is, how wide, how far the pointer is off it, and how near it is to the person. */
export interface OpenMouth { instance: InstanceData; part: PartMesh; mouth: Mouth; o: V3; r: number; off: number; depth: number }
/**
 * The holes the pointer is in, with nothing before them. Looked straight into, a hole has nothing of its own under the
 * pointer, only what's behind it. The one that's meant is first: the nearest of those about as wide as the narrowest,
 * as others can be seen through a wide opening. With `each`, the holes in both sides of a fork are two, though they're on
 * one line, and the hollow between them is none.
 */
export function mouthsUnder(hit: { kind: string; id: number } | null, x: number, y: number, suits: (m: OpenMouth) => boolean = () => true, each = false): OpenMouth[] {
  const back = cam().back(), wpp = cam().worldPerPixel, cut = view.renderer!.section, at = standingOf(hit), found: OpenMouth[] = [];
  // Something else that's hit, such as a plane, isn't before anything.
  const seen = at ? dot(apply(at.instance.pose, underPointer(at.part, at.instance.pose, x, y)), back) : -Infinity;
  for (const { instance, part } of standing()) {
    const { pose } = instance, mid = cam().project(apply(pose, part.center));
    if (Math.hypot(mid[0] - x, mid[1] - y) * wpp > part.size) continue;
    const local = quatRotate([-pose.q[0], -pose.q[1], -pose.q[2], pose.q[3]] as Quat, back);
    for (const c of chainsOf(part).flatMap((c) => (each && c.hollow ? stretches(part, c) : [c]))) {
      const mouth = !c.hollow ? null : each && c.open[0] === c.open[1] && Math.abs(dot(c.axis, local)) > 1e-6 ? { chain: c, way: dot(c.axis, local) > 0 ? 1 as const : -1 as const } : each && c.open[0] !== c.open[1] ? { chain: c, way: c.open[1] ? 1 as const : -1 as const } : mouthOf(part, c.segments[0].face, local);
      if (!mouth) continue;
      const { way } = mouth, o = apply(pose, add(c.origin, scale(c.axis, way > 0 ? c.to : c.from))), z = quatRotate(pose.q, scale(c.axis, way));
      const on = dot(z, back) > 0.05 ? cam().onPlane(x, y, o, z) : null, r = way > 0 ? c.segments[c.segments.length - 1].r[1] : c.segments[0].r[0];
      if (!on || Math.hypot(...sub(on, o)) >= r || dot(on, back) < seen - 1e-3 || (cut && dot(on, cut.normal) > cut.offset)) continue;
      const m = { instance, part, mouth, o, r, off: Math.hypot(...sub(on, o)), depth: dot(on, back) };
      if (suits(m)) found.push(m);
    }
  }
  const least = Math.min(...found.map((m) => m.r));
  return found.filter((m) => m.r < ALIKE * least).sort((a, b) => b.depth - a.depth);
}
/** Holes on one line up to so many times as wide as another are for the same thing. */
export const ALIKE = 1.6;
