// The search for variants, on functions whose best values are known, without a browser or kernel. Usage: node scripts/test-search.mjs
import { registerHooks } from 'node:module';

registerHooks({ resolve: (s, c, next) => next(/^\.\.?\//.test(s) && !/\.\w+$/.test(s) ? `${s}.ts` : s, c) });
const { Search, run, stepFor, nice, PICKS } = await import('../src/variants/search.ts');

let passed = 0;
const failures = [];
const check = (name, ok, detail = '') => {
  if (ok) { passed++; console.log(`  ok   ${name}${detail ? `  (${detail})` : ''}`); }
  else { failures.push(name); console.log(`  FAIL ${name}  ${detail}`); }
};
const dim = (least, most, whole) => ({ least, most, step: whole ? 1 : stepFor(least, most), whole });
/** `of` gives the number, and how far off each limit is, 0 or less where it holds. */
async function search(dims, of, { most = false, tries = 90, now = null, seed = 1, doubts = () => 0, numbers = true } = {}) {
  const s = new Search(dims, most, seed), calls = [];
  if (now) s.tell(now, { ...of(...now), off: 0, doubts: 0 });
  const end = await run(s, async (list) => list.map((at) => {
    calls.push(at.join());
    const { goal, limits = [], fails } = of(...at);
    return fails ? { goal: null, off: Infinity, doubts: 0 } : { goal, off: limits.reduce((t, x) => t + Math.max(0, x), 0), doubts: doubts(...at), room: limits.map((x) => (numbers ? -x : x > 0 ? -1 : 1)) };
  }), { tries, at_once: 3, over: () => false });
  return { s, calls, end, picks: s.picks(), best: s.picks()[0] };
}
const say = (p) => p.map((x) => `${x.at.join('/')} → ${Number(x.out.goal.toFixed(3))}`).join(', ');
const within = (v, to, share) => Math.abs(v - to) <= share * Math.max(1, Math.abs(to));

console.log('steps');
check('round, and fine enough', [[1, 5, 0.02], [0, 10, 0.05], [2, 3, 0.005], [10, 210, 1]].every(([a, b, s]) => Math.abs(stepFor(a, b) - s) < 1e-12) && nice(1) === 1 && nice(0.05) === 0.05, `${stepFor(1, 5)} ${stepFor(0, 10)} ${stepFor(2, 3)}`);

console.log('one value');
let r = await search([dim(0.4, 5)], (t) => ({ goal: 100 * t }));
check('with nothing in its way it goes to the end', r.best.at[0] === 0.4, say(r.picks));
r = await search([dim(0.4, 5)], (t) => ({ goal: 100 * t, limits: [1.2 - t] }), { tries: 40 });
check('a wall ends at the thinnest allowed, exactly', r.best.at[0] === 1.2, say(r.picks));
check('and what doesn’t hold is never an answer', r.picks.every((p) => p.out.off === 0 && p.at[0] >= 1.2));
check('there are three to five, clearly different', r.picks.length >= 3 && r.picks.length <= 5 && r.picks.every((a, i) => r.picks.slice(i + 1).every((b) => Math.abs(a.at[0] - b.at[0]) >= 0.12 * 4.6 - 1e-9)), say(r.picks));
r = await search([dim(0, 10)], (x) => ({ goal: -((x - 7.3) ** 2) }), { most: true, tries: 50 });
check('the most of something with its top in the middle', within(r.best.at[0], 7.3, 0.01), say(r.picks));

console.log('several');
r = await search([dim(1, 20), dim(1, 20)], (x, y) => ({ goal: x + y, limits: [(36 - x * y) / 36] }));
check('least x + y with x·y at least 36 is 12', within(r.best.out.goal, 12, 0.03), say(r.picks));
r = await search([dim(0, 10), dim(0, 10), dim(0, 10)], (x, y, z) => ({ goal: 3 * x + 2 * y + z, limits: [(8 - x - y - z) / 8, (z - 3) / 3, (y - 4) / 4] }));
check('three with three limits: 3x + 2y + z is 14 at 1, 4, 3', within(r.best.out.goal, 14, 0.06), say(r.picks));
r = await search([dim(-2, 2), dim(-2, 2)], (x, y) => ({ goal: (1 - x) ** 2 + 5 * (y - x * x) ** 2 }), { tries: 150 });
check('a bent valley', r.best.out.goal < 0.05, say(r.picks));
r = await search([dim(0, 10), dim(0, 10)], (x, y) => ({ goal: -Math.exp(-((x - 2) ** 2 + (y - 2) ** 2) / 2) - 0.8 * Math.exp(-((x - 8) ** 2 + (y - 8) ** 2) / 2) }), { tries: 120 });
check('of two hollows it takes the deeper one, and offers the other', r.best.out.goal < -0.97 && r.picks.some((p) => p.at.every((v) => Math.abs(v - 8) < 1)), say(r.picks));
r = await search(Array.from({ length: 6 }, () => dim(0, 1)), (...x) => ({ goal: x.reduce((a, b) => a + b, 0), limits: [2 - x.reduce((a, b) => a + b, 0)] }), { tries: 150 });
check('six at once', within(r.best.out.goal, 2, 0.05), say(r.picks.slice(0, 1)));

r = await search([dim(1, 20), dim(1, 20)], (x, y) => ({ goal: x + y, limits: [x * y < 36 ? 1 : 0] }), { numbers: false });
check('a limit that only says yes or no is found less closely', within(r.best.out.goal, 12, 0.15), say(r.picks));

console.log('whole numbers');
r = await search([dim(3, 12, true), dim(2, 8)], (n, t) => ({ goal: n * t, limits: [(24 - n * t * t) / 24] }));
check('counts stay whole', r.s.tried.every((x) => Number.isInteger(x.at[0])));
check('least n·t with n·t² at least 24 is few and thick', r.best.at[0] === 3 && within(r.best.at[1], Math.sqrt(8), 0.01), say(r.picks));
r = await search([dim(1, 4, true), dim(1, 3, true)], (a, b) => ({ goal: (a - 3) ** 2 + (b - 2) ** 2 }));
check('with twelve there are, twelve are tried, once each', r.end.ended === 'all' && r.s.tried.length === 12 && new Set(r.calls).size === 12, `${r.s.tried.length} ${r.end.ended}`);
check('and the best is found', r.best.at.join() === '3,2', say(r.picks));

console.log('when nothing holds');
r = await search([dim(1, 9)], (x) => ({ goal: x, limits: [x - 4, 6 - x] }), { tries: 40 });
const near = [...r.s.tried].sort((a, b) => r.s.order(a.out, b.out))[0];
check('there’s no answer', r.picks.length === 0);
check('and the nearest is between the two limits', near.out.off <= 2.0001 && near.at[0] >= 4 && near.at[0] <= 6, `${near.at} ${near.out.off}`);
r = await search([dim(1, 9)], () => ({ fails: true }), { tries: 40 });
check('if nothing can be built it ends all the same', r.picks.length === 0 && r.s.tried.length > 0, `${r.s.tried.length} ${r.end.ended}`);
r = await search([dim(1, 9), dim(1, 9)], (x, y) => (x + y > 5 ? { fails: true } : { goal: -x - y }), { tries: 60 });
check('where much can’t be built it goes up to there', r.best.out.goal < -4.9, say(r.picks));

console.log('what can’t be told');
r = await search([dim(0, 10)], (x) => ({ goal: x }), { doubts: (x) => (x < 4 ? 1 : 0), tries: 60 });
check('is no answer while enough hold for sure', r.picks.length >= 3 && r.picks.every((p) => p.out.doubts === 0) && r.best.at[0] === 4, say(r.picks));
r = await search([dim(0, 10)], (x) => ({ goal: x }), { doubts: () => 1, tries: 60 });
check('and fills up when none do, still saying so', r.picks.length >= 3 && r.picks.every((p) => p.out.doubts === 1), say(r.picks));

console.log('against what there is');
r = await search([dim(1, 9)], (x) => ({ goal: x }), { now: [5], tries: 40 });
check('what there is now isn’t tried again', !r.calls.includes('5') && r.s.tried[0].at[0] === 5);
check('and nothing worse is an answer', r.s.picks(5).length >= 3 && r.s.picks(5).every((p) => p.out.goal < 5) && r.s.picks(1).length === 0, say(r.s.picks(5)));

console.log('the same way every time');
const of = (x, y) => ({ goal: x * y, limits: [(10 - x - y) / 10] });
const [a, b, c] = [await search([dim(1, 20), dim(1, 20)], of), await search([dim(1, 20), dim(1, 20)], of), await search([dim(1, 20), dim(1, 20)], of, { seed: 2 })];
check('the same values in the same order', a.calls.join(' ') === b.calls.join(' ') && a.calls.length === 90);
check('another seed goes another way, to as good an end', a.calls.join(' ') !== c.calls.join(' ') && within(a.best.out.goal, c.best.out.goal, 0.05), `${a.best.out.goal} ${c.best.out.goal}`);
{
  // Stopped after a few, with one of three not ready, and then gone on with.
  const dims = [dim(1, 20), dim(1, 20)], s = new Search(dims, false), order = [];
  let n = 0, stopping = false;
  const judge = async (list) => list.map((at, i) => { if (stopping && i === 1) return null; order.push(at.join()); n++; const { goal, limits } = of(...at); return { goal, off: Math.max(0, limits[0]), doubts: 0 }; });
  const one = await run(s, async (l) => { stopping = n >= 27; return judge(l); }, { tries: 90, at_once: 3, over: () => stopping });
  check('stopped, it has the best so far', one.ended === 'stopped' && one.left.length === 1 && s.picks().length > 0 && s.tried.length === 29, `${s.tried.length} ${one.left.length}`);
  stopping = false;
  const two = await run(s, judge, { tries: 90, at_once: 3, over: () => false }, one.left);
  check('and goes on from there', two.ended === 'tries' && s.tried.length === 90 && new Set(order).size === 90 && within(s.picks()[0].out.goal, a.best.out.goal, 0.05), say(s.picks()));
}
const wide = await Promise.all([1, 2, 3, 4, 5, 6, 7, 8].map((seed) => search([dim(1, 20), dim(1, 20)], (x, y) => ({ goal: x + y, limits: [(36 - x * y) / 36] }), { seed })));
check('whatever the seed it comes within 3 %', wide.every((x) => within(x.best.out.goal, 12, 0.03)), wide.map((x) => x.best.out.goal.toFixed(2)).join(' '));
check('never more than five', wide.every((x) => x.picks.length <= PICKS.most));

console.log(`\n${passed} passed, ${failures.length} failed`);
if (failures.length) process.exit(1);
