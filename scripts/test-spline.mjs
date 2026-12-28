// Splines kept through their points with one control point to spare beside each tangent end, without the app: src/sketch/curves.ts.
import { registerHooks } from 'node:module';

registerHooks({ resolve: (s, c, next) => next(/^\.\.?\//.test(s) && !/\.\w+$/.test(s) ? `${s}.ts` : s, c) });
const C = await import('../src/sketch/curves.ts');
let failed = 0, n = 0;
const ok = (what, right, more = '') => { n++; if (!right) { failed++; console.log(`FAILED ${what} ${typeof more === 'string' ? more : JSON.stringify(more)}`); } };

/** The most the two are apart, at the same parameters. */
const apart = (a, b, u) => { let m = 0; for (let i = 0; i <= 200; i++) { const t = u[0] + ((u.at(-1) - u[0]) * i) / 200, p = C.splineAt(a, t).p, q = C.splineAt(b, t).p; m = Math.max(m, Math.hypot(p[0] - q[0], p[1] - q[1])); } return m; };
const length = (s, u) => { let l = 0, was = null; for (let i = 0; i <= 200; i++) { const p = C.splineAt(s, u[0] + ((u.at(-1) - u[0]) * i) / 200).p; if (was) l += Math.hypot(p[0] - was[0], p[1] - was[1]); was = p; } return l; };
const ENDS = [[true, false], [false, true], [true, true]], named = (w) => (w[0] && w[1] ? 'both ends' : w[0] ? 'the start' : 'the end');
// The same places in every run.
let seed = 7;
const random = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
const places = (count) => { let x = 0; return Array.from({ length: count }, () => [(x += 2 + random() * 15), random() * 20]); };

{ // The lamp's bell: tangent at the start, the second point dragged, the fourth free.
  const s = { degree: 3, points: [[14, 72.5], [14, 62.42922406080036], [31.534357417156983, 47.85381084788289], [44.866598746851466, 26.785064213412454], [54.347719876022566, 10.695385728064734], [55, 0]], knots: [0, 0, 0, 0, 33.86071812045912, 51.18201585601798, 83.92817037374792, 83.92817037374792, 83.92817037374792, 83.92817037374792] };
  const u = [0, 15.342165487530707, 33.73333222439388, 52.506656649452765, 67.30605869420732, 83.92817037374792], at = u.map((t) => C.splineAt(s, t).p), was = length(s, u);
  for (const want of ENDS) {
    const w = C.withSpares(s, u, want), more = want.filter(Boolean).length;
    ok(`the bell gets a control point more for ${named(want)}, and is drawn as it was`, w?.points.length === 6 + more && apart(s, w, u) < 1e-9, w && apart(s, w, u));
    ok('  and it’s known which end it’s for', String(C.sparesOf(w, u)) === String(want), C.sparesOf(w, u));
    const back = C.withSpares(w, u, [false, false]);
    ok('  taken off again, the curve is the one before', back?.points.length === 6 && apart(s, back, u) < 1e-9);
    for (const dx of [-12, -9, -4, 0.1, 4, 4.5, 9, 14, 20]) {
      const to = at.map((p) => [...p]); to[1] = [at[1][0] + dx, at[1][1] + 0.4];
      const holds = [...(want[0] ? [{ end: 'start', way: [0, -1] }] : []), ...(want[1] ? [{ end: 'end', way: [0, -1] }] : [])];
      const r = C.moveThrough(w, u, to, holds, new Set([0, 1, 2, 4, 5])), off = r && r.u.map((t, i) => { const p = C.splineAt(r.shape, t).p; return Math.hypot(p[0] - to[i][0], p[1] - to[i][1]); });
      ok(`  the second dragged by ${dx}, every point is where it belongs, the free fourth too`, r && Math.max(...off) < 1e-6, off);
      const ways = r && [C.splineAt(r.shape, r.u[0]).d, C.splineAt(r.shape, r.u.at(-1)).d];
      ok('  and tangent still', r && want.every((x, i) => !x || Math.abs(ways[i][0]) < 1e-6 * Math.hypot(...ways[i])), ways);
      ok('  without a loop', r && length(r.shape, r.u) < was + 3 * Math.abs(dx) + 5, r && length(r.shape, r.u) - was);
    }
  }
}
{ // As drawn through two to eight points.
  const wrong = [];
  for (let q = 0; q < 300; q++) {
    const P = places(2 + (q % 7)), s = C.splineThrough(P), u = C.chordSpots(P);
    for (const want of ENDS) {
      const w = C.withSpares(s, u, want), back = w && C.withSpares(w, u, [false, false]);
      if (!w || !back || apart(s, w, u) > 1e-9 || apart(s, back, u) > 1e-9 || !C.settles(w, u)) wrong.push(`${P.length} at ${named(want)}`);
    }
  }
  ok('any spline drawn takes one at either end or both, and gives it back', !wrong.length, wrong.slice(0, 5));
}
console.log(`  ${failed ? `${failed} FAILED, ` : ''}${n - failed} ok`);
process.exit(failed ? 1 : 0);
