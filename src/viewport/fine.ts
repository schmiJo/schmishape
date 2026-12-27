// Finer meshes of single bodies, drawn in place of theirs in the whole model's mesh while the view is close to them. That
// mesh is made once, as fine as the model's size asks for, so close by its circles are seen to have corners. It stays what
// everything is measured from: only the drawing, and what's under the pointer, go by the finer ones.
import type { FineMesh, MeshData } from '../engine/client';
import type { V3 } from './math';

/** A finer mesh on the graphics card. Its faces and edges are numbered from the body's own first. */
export interface Fine { data: FineMesh; level: number; solid: WebGLVertexArrayObject; lines: WebGLVertexArrayObject; buffers: WebGLBuffer[] }

/** Each level is four times as fine as the one before: how far it may be off, in millimetres. The engine has the same. */
export const chordOf = (level: number) => 0.25 ** level;
/** The first level that's off by no more than this. */
export const levelFor = (off: number) => Math.max(0, Math.ceil(-Math.log(off) / Math.log(4) - 1e-9));

/** Lines from two buffers, with the points of each and what it belongs to, from one of them on. In a model with many parts a third has the size of each one's part. */
export function lineArray(gl: WebGL2RenderingContext, quad: WebGLBuffer, segments: WebGLBuffer, ids: WebGLBuffer, from = 0, sizes?: WebGLBuffer) {
  const vao = gl.createVertexArray()!;
  gl.bindVertexArray(vao);
  gl.bindBuffer(gl.ARRAY_BUFFER, quad);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  gl.bindBuffer(gl.ARRAY_BUFFER, segments);
  for (const [at, offset] of [[1, 0], [2, 12]]) {
    gl.enableVertexAttribArray(at);
    gl.vertexAttribPointer(at, 3, gl.FLOAT, false, 24, from * 24 + offset);
    gl.vertexAttribDivisor(at, 1);
  }
  gl.bindBuffer(gl.ARRAY_BUFFER, ids);
  gl.enableVertexAttribArray(3);
  gl.vertexAttribIPointer(3, 1, gl.UNSIGNED_INT, 0, from * 4);
  gl.vertexAttribDivisor(3, 1);
  if (sizes) {
    gl.bindBuffer(gl.ARRAY_BUFFER, sizes);
    gl.enableVertexAttribArray(4);
    gl.vertexAttribPointer(4, 1, gl.FLOAT, false, 0, from * 4);
    gl.vertexAttribDivisor(4, 1);
  }
  gl.bindVertexArray(null);
  return vao;
}

export function makeFine(gl: WebGL2RenderingContext, quad: WebGLBuffer, data: FineMesh, level: number): Fine {
  const put = (what: number, a: Float32Array | Uint32Array) => {
    const b = gl.createBuffer()!;
    gl.bindBuffer(what, b);
    gl.bufferData(what, a, gl.STATIC_DRAW);
    return b;
  };
  const solid = gl.createVertexArray()!;
  gl.bindVertexArray(solid);
  const buffers = [put(gl.ARRAY_BUFFER, data.positions)];
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
  buffers.push(put(gl.ARRAY_BUFFER, data.normals));
  gl.enableVertexAttribArray(1);
  gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 0, 0);
  buffers.push(put(gl.ARRAY_BUFFER, data.faceIds));
  gl.enableVertexAttribArray(2);
  gl.vertexAttribIPointer(2, 1, gl.UNSIGNED_INT, 0, 0);
  buffers.push(put(gl.ELEMENT_ARRAY_BUFFER, data.indices));
  gl.bindVertexArray(null);
  const segments = put(gl.ARRAY_BUFFER, data.segments), ids = put(gl.ARRAY_BUFFER, data.segmentIds);
  buffers.push(segments, ids);
  return { data, level, solid, lines: lineArray(gl, quad, segments, ids), buffers };
}

export function freeFine(gl: WebGL2RenderingContext, f: Fine) {
  gl.deleteVertexArray(f.solid);
  gl.deleteVertexArray(f.lines);
  f.buffers.forEach((b) => gl.deleteBuffer(b));
}

/** Where a part's corners are in the list of triangles, and its pieces of edges in theirs: the first, and how many. */
export interface Span { corners: [number, number]; lines: [number, number] }
const spans = new WeakMap<MeshData, Span[] | null>();
/** Each part's own stretch of a mesh, or null if they aren't one after another, as the engine puts them. */
export function spansOf(m: MeshData): Span[] | null {
  const known = spans.get(m);
  if (known !== undefined) return known;
  const out: Span[] = m.parts.map(() => ({ corners: [0, 0], lines: [0, 0] }));
  const owners = (of: 'faces' | 'edges') => {
    const a = new Int32Array(m[of]).fill(-1);
    m.parts.forEach((p, i) => { for (const f of p[of]) a[f] = i; });
    return a;
  };
  const runs = (key: keyof Span, owner: Int32Array, count: number, step: number, id: (i: number) => number) => {
    let now = -1;
    for (let i = 0; i < count; i += step) {
      const part = owner[id(i)] ?? -1;
      if (part < 0) return false;
      if (part !== now) {
        if (out[part][key][1]) return false;
        out[(now = part)][key][0] = i;
      }
      out[part][key][1] += step;
    }
    return true;
  };
  const fits = runs('corners', owners('faces'), m.indices.length, 3, (i) => m.faceIds[m.indices[i]]) && runs('lines', owners('edges'), m.segmentIds.length, 1, (i) => m.segmentIds[i]);
  spans.set(m, fits ? out : null);
  return fits ? out : null;
}

/** What a finer mesh is to be got for: where a part is off the shape it stands for, and by how much. */
export interface Rough {
  /** The farthest it's off anywhere. */
  most: number;
  /** Each triangle on a curved face, and each piece of a curved edge: its middle, how far it reaches from there along x, y and z, and how far it's off across its most and its least curved side. */
  curved: Float32Array;
  /** How many triangles are on flat faces. */
  flat: number;
}
const FIELDS = 8;

export function roughOf(m: MeshData, span: Span): Rough {
  const { positions: p, normals: n, indices, segments: s, segmentIds } = m, out: number[] = [];
  let most = 0, flat = 0;
  const size = Math.hypot(m.max[0] - m.min[0], m.max[1] - m.min[1], m.max[2] - m.min[2]), least = size * 1e-7;
  for (let t = span.corners[0]; t < span.corners[0] + span.corners[1]; t += 3) {
    let hi = 0, lo = Infinity;
    for (let k = 0; k < 3; k++) {
      const a = indices[t + k] * 3, b = indices[t + ((k + 1) % 3)] * 3;
      const x = p[b] - p[a], y = p[b + 1] - p[a + 1], z = p[b + 2] - p[a + 2];
      // On a round surface the normals turn along a side by its length over the radius, and its middle is off by an eighth of its length times that.
      const off = Math.abs(x * (n[b] - n[a]) + y * (n[b + 1] - n[a + 1]) + z * (n[b + 2] - n[a + 2])) / 8;
      if (off > hi) hi = off;
      if (off < lo) lo = off;
    }
    if (hi <= least) { flat++; continue; }
    if (hi > most) most = hi;
    const [a, b, c] = [indices[t] * 3, indices[t + 1] * 3, indices[t + 2] * 3];
    const box = [0, 1, 2].map((k) => [Math.min(p[a + k], p[b + k], p[c + k]), Math.max(p[a + k], p[b + k], p[c + k])]);
    out.push(...box.map(([from, to]) => (from + to) / 2), ...box.map(([from, to]) => (to - from) / 2), hi, lo);
  }
  const end = span.lines[0] + span.lines[1];
  let px = 0, py = 0, pz = 0;
  for (let i = span.lines[0]; i < end; i++) {
    const a = i * 6, x = s[a + 3] - s[a], y = s[a + 4] - s[a + 1], z = s[a + 5] - s[a + 2], long = Math.hypot(x, y, z) || 1;
    const ux = x / long, uy = y / long, uz = z / long;
    // The next piece of the same edge goes on where this one ends.
    if (i > span.lines[0] && segmentIds[i - 1] === segmentIds[i] && s[a - 3] === s[a] && s[a - 2] === s[a + 1] && s[a - 1] === s[a + 2]) {
      const off = (long * Math.hypot(ux - px, uy - py, uz - pz)) / 8;
      if (off > least) {
        if (off > most) most = off;
        out.push(s[a], s[a + 1], s[a + 2], Math.abs(x), Math.abs(y), Math.abs(z), off, 0);
      }
    }
    px = ux; py = uy; pz = uz;
  }
  return { most, curved: new Float32Array(out), flat };
}

/** About how many triangles a part has once it's off by no more than this. A face that's round one way needs more along that only. */
export function trianglesAt(r: Rough, chord: number) {
  let n = r.flat;
  for (let i = 0; i < r.curved.length; i += FIELDS) n += Math.sqrt(Math.max(1, r.curved[i + 6] / chord) * Math.max(1, r.curved[i + 7] / chord));
  return n;
}

/** The most a part is off within a view, looked at along `right` and `up` from its middle. */
export function offIn(r: Rough, at: V3, right: V3, up: V3, halfW: number, halfH: number) {
  let most = 0;
  const c = r.curved, ar = at[0] * right[0] + at[1] * right[1] + at[2] * right[2], au = at[0] * up[0] + at[1] * up[1] + at[2] * up[2];
  for (let i = 0; i < c.length; i += FIELDS) {
    if (c[i + 6] <= most) continue;
    const across = (d: V3, middle: number, half: number) =>
      Math.abs(c[i] * d[0] + c[i + 1] * d[1] + c[i + 2] * d[2] - middle) <= half + c[i + 3] * Math.abs(d[0]) + c[i + 4] * Math.abs(d[1]) + c[i + 5] * Math.abs(d[2]);
    if (across(right, ar, halfW) && across(up, au, halfH)) most = c[i + 6];
  }
  return most;
}
