// The working range of a variable, on functions whose limits are known, without a browser or kernel. Usage: node scripts/test-range-search.mjs
import { registerHooks } from 'node:module';

registerHooks({ resolve: (s, c, next) => next(/^\.\.?\//.test(s) && !/\.\w+$/.test(s) ? `${s}.ts` : s, c) });
const { nextValue, spanOf, spread, stretches } = await import('../src/preview/range.ts');

let passed = 0;
const failures = [];
const check = (name, ok, detail = '') => {
  if (ok) { passed++; console.log(`  ok   ${name}${detail ? `  (${detail})` : ''}`); }
  else { failures.push(name); console.log(`  FAIL ${name}  ${detail}`); }
};
/** Tries what's asked for until there's nothing left, or so many. */
function search(of, r, { most = 100, tried = [{ at: r.now, state: of(r.now) }] } = {}) {
  const order = [];
  for (let next = nextValue(tried, r); next.at !== null && order.length < most; next = nextValue(tried, r)) {
    order.push(next.at);
    tried.push({ at: next.at, state: of(next.at) });
  }
  return { order, tried, span: spanOf(tried, r.now), left: nextValue(tried, r).left };
}
const between = (lo, hi) => (v) => (v < lo || v > hi ? 'breaks' : 'works');
const said = (s) => `${s.span?.below?.at} | ${s.span?.low.at} … ${s.span?.high.at} | ${s.span?.above?.at}, ${s.order.length} tried`;
const wall = { lo: 0.5, hi: 5, step: 0.02, now: 2 };

console.log('two limits');
let s = search(between(1.234, 3.71), wall);
check('found to one step on both sides', s.span.low.at === 1.24 && s.span.below.at === 1.22 && s.span.high.at === 3.7 && s.span.above.at === 3.72, said(s));
check('in few tries, and none twice', s.order.length <= 20 && new Set(s.order).size === s.order.length && s.left === 0, s.order.join(' '));
check('from now outward, and those beyond the limits last', Math.abs(s.order[0] - 2) <= 0.5 && s.order.indexOf(5) > s.order.indexOf(3.72) && s.order.indexOf(0.5) > s.order.indexOf(1.22));
const early = search(between(1.234, 3.71), wall, { most: 8 });
check('cut short, it brackets the limits all the same', early.span.below?.at < 1.234 && early.span.low.at > 1.234 && early.span.above?.at > 3.71 && early.span.high.at < 3.71 && early.left > 0, said(early));

console.log('one limit, or none');
s = search(between(1.234, Infinity), wall);
check('with no upper limit it says none was found', s.span.above === null && s.span.high.at === 5 && s.span.low.at === 1.24, said(s));
s = search(() => 'works', wall);
check('where all works only the spread ones are tried', !s.span.below && !s.span.above && s.order.length === spread(wall).length - 1, said(s));
s = search(() => 'breaks', wall);
check('where nothing works there’s no range, and it ends', s.span === null && s.left === 0 && s.order.length <= 10, String(s.order.length));

console.log('now isn’t among those that work');
s = search(between(2.6, 4.1), wall);
check('it’s round the nearest that does', s.span.low.at === 2.6 && s.span.below.at === 2.58 && s.span.high.at === 4.1 && s.span.above.at === 4.12, said(s));

console.log('works again further out');
s = search((v) => (v > 2.9 && v < 3.6 ? 'breaks' : 'works'), wall);
check('it stops at the gap, and tells of what’s past it', s.span.high.at === 2.9 && s.span.above.at === 2.92 && s.span.again.length > 0 && s.span.again.every((x) => x.at >= 3.6), `${said(s)}, again ${s.span.again.map((x) => x.at)}`);
check('a stretch is only between neighbours that came out alike', stretches(s.tried).every(({ from, to }) => !s.tried.some((p) => p.at > from && p.at < to && p.state !== s.tried.find((q) => q.at === from).state)) && !stretches(s.tried).some((x) => x.from < 2.91 && x.to > 2.91));
const hidden = search((v) => (v > 3.05 && v < 3.09 ? 'breaks' : 'works'), wall);
check('a gap between two that were tried is missed, which is why nothing is claimed there', !hidden.span.above && !hidden.tried.some((p) => p.state === 'breaks'));

console.log('not sure');
s = search((v) => (v < 1 ? 'breaks' : v < 1.6 ? 'unsure' : 'works'), wall);
check('unsure ones aren’t limits, nor said to work', s.span.below.at === 0.98 && s.span.low.at === 1 && s.span.sure.low.at > 1.6 - 1e-9 && s.span.sure.high.at === 5, `${said(s)}, sure from ${s.span.sure.low.at}`);
s = search(() => 'unsure', wall);
check('where all are unsure nothing is sure', s.span.sure === null && !stretches(s.tried).length);

console.log('several at once');
/** The same with some under way beside one another, done in an order of their own. */
function beside(of, r, lanes, pick) {
  const tried = [{ at: r.now, state: of(r.now) }], out = [], order = [];
  for (;;) {
    while (out.length < lanes) { const { at } = nextValue(tried, r, out); if (at === null) break; if (out.includes(at) || tried.some((p) => p.at === at)) return { order, twice: true }; out.push(at); order.push(at); }
    if (!out.length) return { order, tried };
    const [at] = out.splice(pick(out.length), 1);
    tried.push({ at, state: of(at) });
  }
}
let seed = 7;
const random = (n) => { seed = (seed * 48271) % 2147483647; return seed % n; };
const kinds = { 'two limits': between(1.234, 3.71), 'one limit': between(1.234, Infinity), 'no limit': () => 'works', 'nothing works': () => 'breaks', 'works again': (v) => (v > 2.9 && v < 3.6 ? 'breaks' : 'works'), 'now breaks': between(2.6, 4.1), 'unsure': (v) => (v < 1 ? 'breaks' : v < 1.6 ? 'unsure' : 'works') };
for (const [name, of] of Object.entries(kinds)) {
  const alone = [...search(of, wall).order].sort((a, b) => a - b).join();
  let same = 0;
  for (let k = 0; k < 60; k++) { const b = beside(of, wall, 2 + (k % 5), random); if (!b.twice && [...b.order].sort((a, b) => a - b).join() === alone) same++; }
  check(`${name}: the very values that are tried one after the other`, same === 60, `${same} of 60`);
}
check('and never more than there are', nextValue([{ at: 2, state: 'works' }], { lo: 1, hi: 3, step: 1, now: 2 }, [1, 3]).at === null);

console.log('counting');
s = search(between(3, 9), { lo: 2, hi: 12, step: 1, now: 6 });
check('whole numbers stay whole', s.tried.every((x) => Number.isInteger(x.at)) && s.span.below.at === 2 && s.span.low.at === 3 && s.span.high.at === 9 && s.span.above.at === 10, said(s));
s = search(between(-4.4, -1.3), { lo: -8, hi: -1, step: 0.05, now: -3 });
check('below zero too', s.span.low.at === -4.4 && s.span.below.at === -4.45 && s.span.high.at === -1.3 && s.span.above.at === -1.25, said(s));

console.log(`\n${passed} passed, ${failures.length} failed`);
process.exit(failures.length ? 1 : 0);
