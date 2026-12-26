import { checks } from '../checks/store';
import { findCheck } from '../checks/tool';
import { countsThings, documentSigned, searching } from '../preview/store';
import { activeTab, tabDocumentText, type Tab } from '../store/tabs';
import { copiesIn, sharedByName } from '../store/variables';
import { Finder, type Free, type Goal, type Judged } from './find';
import { atEnds, change, checksOf, inTheWay } from './store';

/** Finding variants for an AI. The last search is kept, so that one that ran out of time can go on. */
let last: { finder: Finder; free: Free[]; label: string; own: string[] } | null = null;

const r = (v: number | null) => (v === null ? null : Number(v.toPrecision(6)));
const LONGEST = 40;

/** The Part Studio's own variables among these, which are set another way than shared ones. */
function ownIn(of: Tab | undefined, names: string[]) {
  if (of?.kind !== 'part-studio') return [];
  const d = JSON.parse(tabDocumentText(of.id) || '{}'), copies = copiesIn(d);
  return names.filter((n) => (d.parameters ?? []).some((p: any) => p.name === n && !copies.includes(n)));
}

export async function findFor(a: any, of: Tab | undefined, goalTab: Tab | undefined): Promise<object> {
  if (searching()) throw new Error('The person is searching for variants in the app just now. Try again when that’s done.');
  const seconds = a.seconds ?? 30;
  if (!(Number.isFinite(seconds) && seconds >= 1 && seconds <= LONGEST)) throw new Error(`seconds is from 1 to ${LONGEST}. With go_on it goes on from there.`);
  if (a.go_on) {
    if (Object.keys(a).some((k) => k !== 'go_on' && k !== 'seconds')) throw new Error('go_on goes on with the last search as it was, so give nothing else with it but seconds.');
    if (!last) throw new Error('There’s no search that ran out of time to go on with.');
  } else {
    last = null;
    const { least, most } = a.make === 'most' ? { least: false, most: true } : { least: a.make === 'least', most: false };
    if (!least && !most) throw new Error('make is least or most.');
    if (!a.free || typeof a.free !== 'object' || Array.isArray(a.free) || !Object.keys(a.free).length) throw new Error('Give free, like {"wall": {"least": 1.2, "most": 4}}.');
    const here = of ?? activeTab(), own = ownIn(here, Object.keys(a.free)), d = here?.kind === 'part-studio' ? JSON.parse(tabDocumentText(here.id) || '{}') : {};
    const free = Object.entries(a.free as Record<string, any>).map(([name, v]): Free => {
      if (!own.includes(name) && !sharedByName(name)) throw new Error(`There’s no shared variable ${name}, nor one of ${here?.name ?? 'the open tab'}’s own.`);
      const typed = own.includes(name) ? (d.parameters ?? []).find((p: any) => p.name === name)?.value : sharedByName(name)!.now;
      return { name, least: Number(v?.least), most: Number(v?.most), whole: v?.whole ?? countsThings(name, Number(typed)) };
    });
    let goal: Goal, label: string;
    if (a.what === 'check') {
      const c = findCheck(a.check);
      goal = { make: a.make, what: 'check', check: c.key };
      label = `what ${c.check.name} measures`;
    } else {
      const along = ['size_x', 'size_y', 'size_z'].indexOf(a.what), what = along >= 0 ? 'size' : a.what, tab = goalTab ?? activeTab();
      if (!['volume', 'mass', 'size'].includes(what)) throw new Error('what is volume, mass, size_x, size_y, size_z or check.');
      if (tab?.kind !== 'part-studio' && tab?.kind !== 'assembly') throw new Error('Say in of which Part Studio or assembly it’s of.');
      if (a.body !== undefined && tab.kind === 'assembly') throw new Error('body is for a Part Studio’s part. For an assembly it’s of all of it.');
      goal = { make: a.make, what, tab: tab.id, ...(a.body !== undefined ? { body: a.body } : {}), ...(along >= 0 ? { along: along as 0 } : {}) };
      label = `${what === 'volume' ? 'volume in mm³' : what === 'mass' ? 'mass in grams' : `size along ${'XYZ'[along]} in mm`} of ${a.body !== undefined ? `${a.body} in ` : ''}${tab.name}`;
    }
    last = { finder: await Finder.start(goal, free, documentSigned, of), free, label: `${a.make} ${label}`, own };
  }
  const { finder, free, label, own } = last;
  try {
    await finder.go(seconds * 1000);
  } catch (e) {
    last = null;
    throw e;
  }
  const f = finder.answer(), more = f.ended === 'stopped', now = f.now;
  if (!more) last = null;
  const about = (j: Judged) => {
    const held = checksOf(j), not = j.checks.filter((c) => c.state !== 'holds');
    return { goal: r(j.goal), checks: held.state === 'holds' ? 'all hold' : held.state === null && !j.wrong ? 'there are none' : not.map((c) => `${c.key} ${c.name} ${c.state === 'broken' ? 'is broken' : 'isn’t known to hold'}${c.why ? `: ${c.why}` : ''}`), ...(j.wrong ? { fails: j.wrong } : {}) };
  };
  const later = now.checks.filter((c) => c.state === 'later').map((c) => `${c.key} ${c.name}, as a travel can’t be looked at beforehand`);
  const names = free.map((x) => x.name), sharedOnes = names.filter((n) => !own.includes(n)), typed = sharedOnes.filter((n) => typeof sharedByName(n)?.value === 'string');
  const n = f.picks.length, sure = f.picks.filter((p) => !p.doubts).length;
  return {
    result: n && sure && (now.off || now.wrong) ? `${sure === 1 ? 'One variant is' : `${sure} variants are`} known to hold, which what there is now doesn’t. Their numbers can be worse than now’s, as change says.` : !n ? (f.holding || f.unsure ? 'Nothing tried is better than what there is now.' : 'Nothing tried holds.') : sure ? `${n === 1 ? 'One variant' : `${n} variants`} better than now${sure < n ? `, of which ${sure} ${sure === 1 ? 'is' : 'are'} known to hold` : ''}.` : 'None is known to hold: these are the ones where nothing was seen to break.',
    goal: label,
    now: { values: Object.fromEntries(names.map((x) => [x, r(finder.valueNow(x))])), ...about(now) },
    ...(n ? { variants: f.picks.map((p) => ({ values: p.values, change: change(p.goal, now.goal) || undefined, ...about(p) })) } : {}),
    tried: { values: f.tried, hold: f.holding, ...(f.unsure ? { not_known: f.unsure } : {}), ...(f.failing ? { cant_be_built: f.failing } : {}) },
    ...(!n && !f.holding && !f.unsure ? { in_the_way: inTheWay(f), ...(f.nearest ? { nearest: { values: f.nearest.values, ...about(f.nearest) } } : {}) } : {}),
    ...(n && atEnds(f, free).length ? { ends: `In the first ${atEnds(f, free).join(' and ')}: only the range given keeps it from going further.` } : {}),
    not_looked_at: ['strength', 'drawings', ...(checks().some((c) => c.check.kind === 'collisions' && !c.check.over) ? [] : ['whether parts run into each other']), ...later],
    ...(n ? { to_set_one: [sharedOnes.length ? `shared_variables with set for ${sharedOnes.join(', ')}` : '', own.length ? `parameter_set with values for ${own.join(', ')}` : ''].filter(Boolean).join(' and ') } : {}),
    ...(typed.length ? { typed_now: Object.fromEntries(typed.map((x) => [x, sharedByName(x)!.value])) } : {}),
    ...(more ? { ran_out_of_time: 'It can get better: go_on searches further from here.' } : {}),
  };
}
