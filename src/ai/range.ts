import { nextValue, snap, spanOf, type Reach, type Span } from '../preview/range';
import { documentSigned, reach } from '../preview/store';
import { breaksWords, judge, unseenOf, type Broken, type Judged } from '../preview/words';
import { checkNow, checks } from '../checks/store';
import { activeTab, tabDocumentText, type Tab } from '../store/tabs';
import { copiesIn, evaluate, sharedByName, type Value } from '../store/variables';
import { nice } from '../variants/search';
import { Kept, whatIf, type Watch } from './whatif';

/**
 * Between which values a variable works, for an AI: the same values are tried in the same order as under its slider in
 * Preview other values, by the same `whatIf`. What was worked out is kept until the document changes, so that asking
 * again goes on from there.
 */
const LONGEST = 40;
let known: { signature: string; of: string; name: string; tried: Map<number, { at: number; result: any; error?: string }> } | null = null;

/** How a variable is now: a Part Studio's own one wins over a shared one, as in what_if. */
async function nowOf(name: string, of: Tab | undefined): Promise<{ value: Value; now: number; own: boolean }> {
  const d = of?.kind === 'part-studio' ? JSON.parse(tabDocumentText(of.id) || '{}') : {}, p = (d.parameters ?? []).find((x: any) => x.name === name && !copiesIn(d).includes(name));
  if (p) return { value: p.value, now: typeof p.value === 'number' ? p.value : (await evaluate(d.parameters)).get(name)!, own: true };
  const v = sharedByName(name);
  if (!v) throw new Error(`There’s no shared variable ${name}${of?.kind === 'part-studio' ? `, and ${of.name} has none of its own by that name` : ', and no Part Studio is open that could have one of its own'}.`);
  return { value: v.value, now: v.now, own: false };
}

const things = (list: Broken[]) => list.slice(0, 5).map((b) => ({ [b.kind]: `${b.id ? `${b.id} ` : ''}${b.name}`, ...(b.where ? { in: b.where } : {}), why: b.why }));
/** One end of the range: the last that works, the first beyond it that doesn't and what breaks there, or that none was found. */
function endOf(s: Span<Judged>, side: 'low' | 'high', r: Reach) {
  const at = s[side], past = side === 'low' ? s.below : s.above;
  return past ? { nothing_breaks_at: at.at, breaks_at: past.at, what: things(past.broken), ...(past.broken.length > 5 ? { more: past.broken.length - 5 } : {}) }
    : { nothing_breaks_at: at.at, breaks_at: null, note: Math.abs(at.at - (side === 'low' ? r.lo : r.hi)) < r.step / 2 ? 'That’s as far as was looked, so its limit is further out, if it has one.' : 'It wasn’t looked at further out yet.' };
}

export async function rangeFor(a: any, tab: Tab | undefined): Promise<object> {
  const name = String(a.name ?? ''), seconds = a.seconds ?? 30;
  if (!name) throw new Error('Give name, the variable to look at.');
  if (!(Number.isFinite(seconds) && seconds >= 1 && seconds <= LONGEST)) throw new Error(`seconds is from 1 to ${LONGEST}. Asked again with the same variable, it goes on from there.`);
  const of = tab ?? activeTab(), { value, now, own } = await nowOf(name, of), usual = reach(name, now);
  for (const k of ['least', 'most'] as const) if (a[k] !== undefined && !Number.isFinite(a[k])) throw new Error(`${k} is a number.`);
  if (usual.whole && [a.least, a.most].some((v) => v !== undefined && !Number.isInteger(v))) throw new Error(`${name} counts something, so its least and most have to be whole.`);
  const lo = a.least ?? Math.min(usual.lo, a.most ?? Infinity), hi = a.most ?? Math.max(usual.hi, a.least ?? -Infinity);
  if (!(lo < hi)) throw new Error('least has to be below most.');
  const r: Reach = { lo, hi, now, step: usual.whole ? 1 : a.least === undefined && a.most === undefined ? usual.step : nice((hi - lo) / 100) };

  const signature = documentSigned();
  if (known?.signature !== signature || known.name !== name || known.of !== (of?.id ?? '')) known = { signature, of: of?.id ?? '', name, tried: new Map() };
  const { tried } = known, judged = () => judge(now, checks(), [...tried.values()]);
  await checkNow(Math.min(5000, seconds * 200), true);
  const until = performance.now() + seconds * 1000, kept = new Kept(), times: number[] = [];
  let short = false;
  try {
    for (;;) {
      const { at } = nextValue(judged().all, r), left = until - performance.now();
      if (at === null) break;
      // One that's as good as sure not to be done in time isn't started, but for the first.
      if (left <= 0 || (times.length && left < 0.7 * Math.min(...times))) { short = true; break; }
      const stop = new AbortController(), late = setTimeout(() => stop.abort(), left), since = performance.now();
      const watch: Watch = { signal: stop.signal, was: new Map(), now: new Map(), assemblies: new Map(), kept };
      const over = new Promise<never>((_, no) => stop.signal.addEventListener('abort', () => no(stop.signal.reason)));
      try {
        tried.set(at, { at, result: await Promise.race([whatIf({ [name]: at }, of, watch), over]) });
      } catch (e) {
        if (stop.signal.aborted) { short = true; break; }
        tried.set(at, { at, result: null, error: (e as Error).message });
      } finally {
        clearTimeout(late);
      }
      times.push(performance.now() - since);
      if (documentSigned() !== signature) { known = null; throw new Error('The document has changed, so the search was stopped. Ask again.'); }
    }
  } finally {
    kept.dispose();
  }
  const { all, already } = judged(), s = spanOf(all, now), { left } = nextValue(all, r), n = tried.size;
  if (!n && short) return { result: `One value takes longer than ${seconds} s to work out, so nothing is known.`, instead: `${seconds < LONGEST ? `Give more seconds, up to ${LONGEST}. ` : ''}In the app the person can have it worked out while they go on working, with Find the range in Preview other values.` };
  const say = (v: number) => snap(v, r.step / 1000), limits = s ? [s.below && `below ${say(s.low.at)} ${breaksWords(s.below.broken)}`, s.above && `above ${say(s.high.at)} ${breaksWords(s.above.broken)}`].filter(Boolean) : [];
  const unsure = s ? all.filter((x) => x.state === 'unsure' && x.at >= s.low.at && x.at <= s.high.at) : [];
  const not = [...new Set([...tried.values()].flatMap((t) => unseenOf(t.result)))];
  return {
    result: !s ? `${name} breaks something at every value tried.` : `${!s.sure ? `Nothing was seen to break with ${name} from ${say(s.low.at)} to ${say(s.high.at)}, but not everything can be told` : `${name} works at every value tried from ${say(s.sure.low.at)} to ${say(s.sure.high.at)}`}${limits.length ? `; ${limits.join(', and ')}` : ''}${not.length ? ', as far as is looked at: see not_looked_at' : ''}. Nothing has been changed.`,
    now,
    ...(typeof value === 'string' ? { typed_now: value } : {}),
    ...(s ? { below: endOf(s, 'low', r), above: endOf(s, 'high', r) } : { breaks: things(all.at(-1)!.broken) }),
    ...(s?.again.length ? { works_again_at: s.again.filter((x) => x.state === 'works').map((x) => x.at) } : {}),
    tried: Object.fromEntries((['works', 'breaks', 'unsure'] as const).flatMap((state) => { const at = all.filter((x) => x.state === state).map((x) => x.at); return at.length ? [[state, at]] : []; })),
    known_only_there: 'Only the values in tried were worked out. One between two that work isn’t proven to work, so ask what_if about the value you take, or have it built.',
    ...(unsure.length ? { not_sure_because: [...new Set(unsure.flatMap((x) => x.unsure))].slice(0, 6) } : {}),
    ...(already.length ? { broken_whatever_it_is: things(already) } : {}),
    ...(not.length ? { not_looked_at: not } : {}),
    ...(left ? { ran_out_of_time: `About ${left} values are left. Ask again the same way to go on from here.` } : { nearest: `Each limit is known to within ${r.step}.` }),
    to_set: own ? 'parameter_set' : 'shared_variables with set',
  };
}
