// Meshes for the tests of STL files, and the files of them. A mesh is its corners `p` and its triangles `t`.
const f32 = Math.fround;
export function box(x, y, z) {
  const p = [[0, 0, 0], [x, 0, 0], [x, y, 0], [0, y, 0], [0, 0, z], [x, 0, z], [x, y, z], [0, y, z]];
  return { p, t: [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4], [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7]] };
}
export function sphere(n, r) {
  const p = [], t = [], at = (i, j) => (i === 0 ? 0 : i === n ? 1 + (n - 1) * 2 * n : 1 + (i - 1) * 2 * n + (j % (2 * n)));
  for (let i = 0; i <= n; i++) for (let j = 0; j < (i === 0 || i === n ? 1 : 2 * n); j++) { const a = (Math.PI * i) / n, b = (Math.PI * j) / n; p.push([r * Math.sin(a) * Math.cos(b), r * Math.sin(a) * Math.sin(b), r * Math.cos(a)]); }
  for (let i = 0; i < n; i++) for (let j = 0; j < 2 * n; j++) { if (i > 0) t.push([at(i, j), at(i + 1, j), at(i, j + 1)]); if (i < n - 1) t.push([at(i, j + 1), at(i + 1, j), at(i + 1, j + 1)]); }
  return { p, t };
}
/** Each triangle in four, so many times over. */
export function grid({ p, t }, times) {
  p = p.map((q) => [...q]);
  for (; times > 0; times--) {
    const mid = new Map(), half = (a, b) => { const k = a < b ? `${a} ${b}` : `${b} ${a}`; if (!mid.has(k)) mid.set(k, p.push(p[a].map((x, i) => (x + p[b][i]) / 2)) - 1); return mid.get(k); };
    t = t.flatMap(([a, b, c]) => { const d = half(a, b), e = half(b, c), f = half(c, a); return [[a, d, f], [d, b, e], [f, e, c], [d, e, f]]; });
  }
  return { p, t };
}
export function turned({ p, t }, [a, b, c]) {
  const spin = (x, y, w) => [x * Math.cos(w) - y * Math.sin(w), x * Math.sin(w) + y * Math.cos(w)];
  return { t, p: p.map(([x, y, z]) => { [y, z] = spin(y, z, a); [z, x] = spin(z, x, b); [x, y] = spin(x, y, c); return [x, y, z]; }) };
}
export const shifted = ({ p, t }, by) => ({ t, p: p.map((q) => q.map((x, i) => x + by[i])) });
export const join = (a, b) => ({ p: [...a.p, ...b.p], t: [...a.t, ...b.t.map((x) => x.map((i) => i + a.p.length))] });
export const volumeOf = ({ p, t }) => t.reduce((n, [i, j, k]) => { const [a, b, c] = [p[i], p[j], p[k]]; return n + (a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6; }, 0);
/** `apart` shakes every corner of every triangle by as much, as a file that was rounded badly has them. */
export function binary({ p, t }, head = '', apart = 0) {
  const out = new Uint8Array(84 + t.length * 50), view = new DataView(out.buffer);
  out.set(new TextEncoder().encode(head).slice(0, 80));
  view.setUint32(80, t.length, true);
  let seed = 7;
  const shake = () => { seed = (seed * 48271) % 2147483647; return apart * (seed / 2147483647 - 0.5); };
  t.forEach((tri, i) => tri.forEach((c, k) => p[c].forEach((x, j) => view.setFloat32(84 + i * 50 + 12 + k * 12 + j * 4, f32(x + (apart ? shake() : 0)), true))));
  return out;
}
export const ascii = ({ p, t }, name = 'shape') => new TextEncoder().encode(`solid ${name}\n${t.map((tri) => `  facet normal 0 0 0\n    outer loop\n${tri.map((c) => `      vertex ${p[c].map((x) => f32(x).toExponential(6)).join(' ')}\n`).join('')}    endloop\n  endfacet\n`).join('')}endsolid ${name}\n`);
/** A round block with flat ends, its side in so many rows: a sharp edge round each end. */
export function drum(n, rows, r, h) {
  const p = [[0, 0, 0], [0, 0, h]], t = [], at = (i, j) => 2 + j * n + (i % n);
  for (let j = 0; j <= rows; j++) for (let i = 0; i < n; i++) p.push([r * Math.cos((2 * Math.PI * i) / n), r * Math.sin((2 * Math.PI * i) / n), (h * j) / rows]);
  for (let i = 0; i < n; i++) { t.push([0, at(i + 1, 0), at(i, 0)], [1, at(i, rows), at(i + 1, rows)]); for (let j = 0; j < rows; j++) t.push([at(i, j), at(i + 1, j), at(i + 1, j + 1)], [at(i, j), at(i + 1, j + 1), at(i, j + 1)]); }
  return { p, t };
}
